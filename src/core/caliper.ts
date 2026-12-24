// SPDX-License-Identifier: AGPL-3.0-only
// A virtual caliper: two flat jaws of a given width, square to a direction,
// closed onto the part at one spot — or opened against the walls of a gap —
// and read where each first touches. It is the two-point size a hand caliper
// gives, beside the averages everything else here is fitted to: a jaw rests
// on the highest of what lies under it, so on a scan it reads the scan's
// peaks the way a real one reads burrs.
//
// Pure: the mesh answers through CaliperSurface, which core/mesh/caliperMesh
// makes from a bounds tree. Nothing here is kept — a caliper is where its
// jaws were put, and it is read off the scan each time it is asked.

import { choleskySolve, orthoBasis } from './fit/linalg'
import { refAxis, refPlane } from './elements/refs'
import type { FitData, Vec3 } from './types'
import { add, addScaled, angleBetween, dot, len, mid, normalize, scale, sub } from './vec'
import { msg, type Message } from '../i18n'
import { fmtLen, type DisplayUnits } from './units'

/** Jaws closing onto the part from outside, or opening against the two walls
 *  of a gap. */
export type CaliperMode = 'outside' | 'inside'

/** What the jaws are square to. */
export type CaliperDirection =
  /** The surface under the jaws: how a caliper is held. */
  | { kind: 'normal' }
  /** An element: a plane's normal, or along an axis — or, with `square`,
   *  across the axis through the first jaw, which is how a bore's two-point
   *  diameter is taken. */
  | { kind: 'element'; id: number; square?: boolean }
  /** An axis of the scan's coordinates. */
  | { kind: 'world'; axis: 'x' | 'y' | 'z' }
  /** The line between the two jaws' spots. */
  | { kind: 'chord' }

export const CALIPER_MODES: readonly CaliperMode[] = ['outside', 'inside']
export const CALIPER_DIRECTIONS: readonly CaliperDirection['kind'][] = ['normal', 'element', 'world', 'chord']

/** Where a jaw was put: a spot on the scan and the way the surface faces
 *  there. */
export interface CaliperJaw {
  point: Vec3
  normal: Vec3
}

export interface CaliperDef {
  mode: CaliperMode
  direction: CaliperDirection
  /** The jaws' diameter, mm. */
  width: number
  a: CaliperJaw
  /** The second jaw where it was put by hand; null while it is found by
   *  itself, across the wall or the gap from the first. */
  b: CaliperJaw | null
}

/** Triangles of the scan: nine coordinates each, the normal at each of their
 *  corners the same way, and which vertex each corner is, so that a vertex
 *  shared by several triangles counts once. */
export interface CaliperTriangles {
  positions: ArrayLike<number>
  normals: ArrayLike<number>
  vertices: ArrayLike<number>
}

/** What the mesh has to answer. */
export interface CaliperSurface {
  /** The triangles that come within `radius` of the segment — some that do
   *  not may be among them. */
  trianglesNear(from: Vec3, to: Vec3, radius: number): CaliperTriangles
  /** The first surface along a ray that faces it, met from behind (`away`,
   *  through the material) or in front (`back`, through the air) — the far
   *  side the wall thickness takes. */
  farSide(origin: Vec3, dir: Vec3, facing: 'away' | 'back', maxDistance: number): CaliperJaw | null
  /** No two points of the part lie further apart than this, mm. */
  reach: number
}

/** What lies under one jaw. */
export interface CaliperFootprint {
  /** Where the jaw touches. */
  contact: Vec3
  /** Middle of the jaw's face where it touches, on the line through its spot. */
  centre: Vec3
  /** The vertices under the jaw. */
  count: number
  /** From the lowest to the highest of them along the direction, mm; null
   *  where there is no vertex under the jaw at all. */
  spread: number | null
  /** How far the surface under the jaw is off square to it, degrees. */
  tilt: number | null
}

export interface CaliperResult {
  /** Between the jaws, mm. Absent where nothing can be read. */
  reading?: number
  /** Between the averages of what lies under each jaw, mm. */
  mean?: number
  /** The way the jaws face: out of the material at the first. */
  direction?: Vec3
  jaws?: [CaliperFootprint, CaliperFootprint]
  /** The second spot, found or as put. */
  b?: CaliperJaw
  warnings: Message[]
  invalid?: Message
}

/** Whether a warning says a jaw has too few points of the scan under it. */
export const isFewPoints = (w: Message): boolean => w.key === 'caliper.warn.few'

/** What stands before a reading that is only a bound, for too few points
 *  under a jaw: the part is at least so wide, a gap at most. */
export const caliperBound = (mode: CaliperMode, r: CaliperResult): '' | '≥ ' | '≤ ' =>
  !r.warnings.some(isFewPoints) ? '' : mode === 'outside' ? '≥ ' : '≤ '

/** A direction's element, by its id. */
export type CaliperElements = readonly { id: number; name: string; fit?: FitData }[]

/** How squarely a surface has to face a jaw to be counted under it: the wall
 *  thickness's own allowance for the far side of a wall, 60°. */
export const JAW_FACING = Math.cos(Math.PI / 3)
/** Beyond this the surface under a jaw is said to be off square, degrees. */
export const JAW_SQUARE_WARN_DEG = 2
/** Fewer vertices than this under a jaw and the reading rests on too little
 *  of the scan to say so without a word. */
export const JAW_FEW_POINTS = 12
/** The two spots' surfaces may be this far off facing each other, degrees,
 *  before their normals no longer give the caliper its direction. */
export const JAW_NORMALS_MAX_DEG = 20

/** Whether an element gives a direction with two readings, along it and
 *  across it. */
export const isAxisLike = (fit: FitData | undefined): boolean => fit !== undefined && refAxis(fit) !== null

/** The direction as the definition alone gives it, not yet signed: null for
 *  the two kinds that need the spots, and for an element that is gone. */
function namedDirection(def: CaliperDef, elements: CaliperElements): Vec3 | null {
  const { direction } = def
  if (direction.kind === 'world') return direction.axis === 'x' ? [1, 0, 0] : direction.axis === 'y' ? [0, 1, 0] : [0, 0, 1]
  if (direction.kind !== 'element') return null
  const fit = elements.find((e) => e.id === direction.id)?.fit
  if (!fit) return null
  const plane = refPlane(fit)
  if (plane) return normalize(plane.normal)
  const axis = refAxis(fit)
  if (!axis) return null
  if (!direction.square) return normalize(axis.dir)
  // Across the axis, from it to the first spot: the two jaws then stand on
  // the diameter through that spot.
  const out = sub(def.a.point, axis.origin)
  return normalize(addScaled(out, axis.dir, -dot(out, axis.dir)))
}

/** `d`, turned to the side `towards` lies on. */
const signed = (d: Vec3, towards: Vec3): Vec3 => (dot(d, towards) < 0 ? scale(d, -1) : d)

/**
 * The way the jaws face, out of the material at the first — or null where the
 * definition gives none: an element gone, spots that coincide.
 *
 * `b` is the second spot, put by hand or found; without one the direction is
 * the one it is looked for along. `offFacing` is set where the two surfaces
 * are too far off facing each other for their normals to say, and the line
 * between the spots is taken in their place.
 */
export function caliperDirection(
  def: CaliperDef,
  elements: CaliperElements,
  b: CaliperJaw | null = def.b,
): { dir: Vec3; offFacing?: number } | null {
  const na = normalize(def.a.normal)
  if (!na) return null
  // From the far spot to the near one for a wall, and the other way across a
  // gap: either is out of the material at the first.
  const chord = b ? normalize(def.mode === 'outside' ? sub(def.a.point, b.point) : sub(b.point, def.a.point)) : null
  const out = chord ?? na
  switch (def.direction.kind) {
    case 'world':
    case 'element': {
      const d = namedDirection(def, elements)
      return d && { dir: signed(d, out) }
    }
    case 'chord':
      return b && !chord ? null : { dir: out }
    case 'normal': {
      const nb = b && normalize(b.normal)
      if (!nb) return { dir: na }
      const off = angleBetween(na, scale(nb, -1))
      const both = normalize(sub(na, nb))
      if (off > JAW_NORMALS_MAX_DEG || !both) return chord ? { dir: chord, offFacing: off } : null
      return { dir: both }
    }
  }
}

/** The far side of the wall, or of the gap, from the first spot — or null
 *  where there is none within the part. */
export function findFarSide(def: CaliperDef, elements: CaliperElements, surface: CaliperSurface): CaliperJaw | null {
  const d = caliperDirection(def, elements, null)
  if (!d) return null
  return def.mode === 'outside'
    ? surface.farSide(def.a.point, scale(d.dir, -1), 'away', surface.reach)
    : surface.farSide(def.a.point, d.dir, 'back', surface.reach)
}

/** A vertex under a jaw: across the jaw, and along the way it faces. */
interface Under {
  x: number
  y: number
  h: number
}

interface Side extends CaliperFootprint {
  /** The surface's highest point under the jaw, over the spot, mm. */
  high: number
  /** Its average there; null with no vertex to average. */
  mean: number | null
  /** How much higher the surface lies at the jaw's edge than in its middle
   *  where it curves in — a bore's wall — and what it strays from that. */
  hollow: number
}

/**
 * What one jaw rests on: a disc of radius `r` square to `u` — the way it
 * faces off the material — over the spot, and the surface facing it between
 * `low` and `high` along `u` from the spot.
 *
 * The highest point is the surface's own and not only its vertices': where a
 * triangle runs past the edge of the jaw the highest it reaches under it is
 * worked out, so a part of large flat triangles is read as it stands.
 */
function underJaw(spot: Vec3, u: Vec3, r: number, low: number, high: number, near: CaliperTriangles): Side | null {
  const [e1, e2] = orthoBasis(u)
  const { positions: p, normals: n, vertices } = near
  const seen = new Set<number>()
  const under: Under[] = []
  const touch: Under[] = []
  let best = -Infinity
  let middle: number | null = null
  const x = [0, 0, 0]
  const y = [0, 0, 0]
  const h = [0, 0, 0]
  const offer = (px: number, py: number, ph: number) => {
    if (ph < low || ph > high) return
    if (ph > best) best = ph
    touch.push({ x: px, y: py, h: ph })
  }
  for (let t = 0; t * 9 < p.length; t++) {
    for (let c = 0; c < 3; c++) {
      const i = t * 9 + c * 3
      const rel: Vec3 = [p[i] - spot[0], p[i + 1] - spot[1], p[i + 2] - spot[2]]
      x[c] = dot(rel, e1)
      y[c] = dot(rel, e2)
      h[c] = dot(rel, u)
      const id = vertices[t * 3 + c]
      if (x[c] ** 2 + y[c] ** 2 <= r * r && h[c] >= low && h[c] <= high && !seen.has(id)) {
        const facing = n[i] * u[0] + n[i + 1] * u[1] + n[i + 2] * u[2]
        if (facing >= JAW_FACING) {
          seen.add(id)
          under.push({ x: x[c], y: y[c], h: h[c] })
        }
      }
    }
    // Twice the triangle's area as the jaw sees it: negative from behind,
    // and nothing for a wall standing along the direction.
    const area = (x[1] - x[0]) * (y[2] - y[0]) - (x[2] - x[0]) * (y[1] - y[0])
    if (!(area > 0)) continue
    if (Math.min(x[0], x[1], x[2]) > r || Math.max(x[0], x[1], x[2]) < -r || Math.min(y[0], y[1], y[2]) > r || Math.max(y[0], y[1], y[2]) < -r) continue
    for (let c = 0; c < 3; c++) {
      if (x[c] ** 2 + y[c] ** 2 <= r * r) offer(x[c], y[c], h[c])
      // Where its edge crosses the rim of the jaw.
      const d = (c + 1) % 3
      const dx = x[d] - x[c]
      const dy = y[d] - y[c]
      const aa = dx * dx + dy * dy
      const bb = x[c] * dx + y[c] * dy
      const disc = bb * bb - aa * (x[c] ** 2 + y[c] ** 2 - r * r)
      if (aa === 0 || disc < 0) continue
      for (const s of [(-bb - Math.sqrt(disc)) / aa, (-bb + Math.sqrt(disc)) / aa]) {
        if (s > 0 && s < 1) offer(x[c] + dx * s, y[c] + dy * s, h[c] + (h[d] - h[c]) * s)
      }
    }
    // Its slope, and with that where it is highest on the rim; and its height
    // on the jaw's own line, should it pass through the triangle.
    const gx = ((h[1] - h[0]) * (y[2] - y[0]) - (h[2] - h[0]) * (y[1] - y[0])) / area
    const gy = ((x[1] - x[0]) * (h[2] - h[0]) - (x[2] - x[0]) * (h[1] - h[0])) / area
    const inside = (qx: number, qy: number) => {
      for (let c = 0; c < 3; c++) {
        const d = (c + 1) % 3
        if ((x[d] - x[c]) * (qy - y[c]) - (y[d] - y[c]) * (qx - x[c]) < 0) return false
      }
      return true
    }
    const at = (qx: number, qy: number) => h[0] + gx * (qx - x[0]) + gy * (qy - y[0])
    if (inside(0, 0)) {
      offer(0, 0, at(0, 0))
      if (at(0, 0) >= low && at(0, 0) <= high && (middle === null || at(0, 0) > middle)) middle = at(0, 0)
    }
    const g = Math.hypot(gx, gy)
    if (g > 0) {
      const qx = (gx / g) * r
      const qy = (gy / g) * r
      if (inside(qx, qy)) offer(qx, qy, at(qx, qy))
    }
  }
  if (best === -Infinity) return null
  // Of the points as good as the highest — a flat face has many — the one
  // nearest the middle of the jaw.
  const near0 = touch.filter((q) => q.h >= best - r * 1e-4).sort((a, b) => a.x ** 2 + a.y ** 2 - (b.x ** 2 + b.y ** 2))[0]
  const place = (q: Under): Vec3 => addScaled(addScaled(addScaled(spot, e1, q.x), e2, q.y), u, q.h)
  let lowest = Infinity
  let highest = -Infinity
  let sum = 0
  for (const q of under) {
    lowest = Math.min(lowest, q.h)
    highest = Math.max(highest, q.h)
    sum += q.h
  }
  return {
    contact: place(near0),
    centre: addScaled(spot, u, best),
    count: under.length,
    spread: under.length ? highest - lowest : null,
    tilt: tiltOf(under),
    high: best,
    mean: under.length ? sum / under.length : null,
    hollow: hollowOf(under, r),
  }
}

/** How far the surface's best plane is off square, degrees: null for fewer
 *  than three vertices, or vertices all on one line. */
function tiltOf(under: readonly Under[]): number | null {
  if (under.length < 3) return null
  const n = under.length
  let mx = 0, my = 0, mh = 0
  for (const q of under) { mx += q.x; my += q.y; mh += q.h }
  mx /= n; my /= n; mh /= n
  let xx = 0, xy = 0, yy = 0, xh = 0, yh = 0
  for (const q of under) {
    const a = q.x - mx, b = q.y - my, c = q.h - mh
    xx += a * a; xy += a * b; yy += b * b; xh += a * c; yh += b * c
  }
  const det = xx * yy - xy * xy
  if (!(det > 1e-9 * (xx + yy) ** 2)) return null
  return (Math.atan(Math.hypot((xh * yy - yh * xy) / det, (yh * xx - xh * xy) / det)) * 180) / Math.PI
}

/** How much higher the surface stands at the jaw's rim than in its middle,
 *  where it curves in under the jaw the way a bore's wall does; 0 where it
 *  does not, or no more than it strays anyway. */
function hollowOf(under: readonly Under[], r: number): number {
  if (under.length < JAW_FEW_POINTS) return 0
  const m = 6
  const normal = new Float64Array(m * m)
  const right = new Float64Array(m)
  const row = (q: Under) => {
    const a = q.x / r, b = q.y / r
    return [1, a, b, a * a, a * b, b * b]
  }
  for (const q of under) {
    const f = row(q)
    for (let i = 0; i < m; i++) {
      right[i] += f[i] * q.h
      for (let j = 0; j < m; j++) normal[i * m + j] += f[i] * f[j]
    }
  }
  const k = choleskySolve(m, normal, right)
  if (!k) return 0
  let rest = 0
  for (const q of under) {
    const f = row(q)
    let v = -q.h
    for (let i = 0; i < m; i++) v += f[i] * k[i]
    rest += v * v
  }
  // The stronger of the two curvatures of a x² + b x y + c y², at the rim.
  const [a, b, c] = [k[3], k[4], k[5]]
  const rise = (a + c) / 2 + Math.hypot((a - c) / 2, b / 2)
  return rise > 2 * Math.sqrt(rest / under.length) ? rise : 0
}

/** The way the surface faces under a jaw: the normals under it averaged, as a
 *  jaw squares itself on what it rests on, or the spot's own with too little
 *  under it to average. */
function settled(jaw: CaliperJaw, width: number, surface: CaliperSurface): CaliperJaw {
  const u = normalize(jaw.normal)
  if (!u) return jaw
  const r = width / 2
  const near = surface.trianglesNear(jaw.point, jaw.point, r)
  const seen = new Set<number>()
  let sum: Vec3 = [0, 0, 0]
  for (let c = 0; c * 3 < near.positions.length; c++) {
    const id = near.vertices[c]
    if (seen.has(id)) continue
    const at: Vec3 = [near.positions[c * 3], near.positions[c * 3 + 1], near.positions[c * 3 + 2]]
    const n: Vec3 = [near.normals[c * 3], near.normals[c * 3 + 1], near.normals[c * 3 + 2]]
    if (len(sub(at, jaw.point)) > r || dot(n, u) < JAW_FACING) continue
    seen.add(id)
    sum = add(sum, n)
  }
  const mean = seen.size >= JAW_FEW_POINTS ? normalize(sum) : null
  return mean ? { point: jaw.point, normal: mean } : jaw
}

/**
 * Close the jaws along `dir` — the way the surface faces at the first — and
 * read them. Each jaw takes the surface that faces it within half its width
 * of the line through its spot, no further from the spot along the direction
 * than its width, and never past the middle between the two or past the next
 * wall over the spot.
 */
export function measureCaliper(
  def: CaliperDef & { b: CaliperJaw },
  dir: Vec3,
  surface: CaliperSurface,
  units: DisplayUnits = 'mm', // units-ok: the default units, an id
): CaliperResult {
  const r = def.width / 2
  const outside = def.mode === 'outside'
  const apart = outside ? dot(sub(def.a.point, def.b.point), dir) : dot(sub(def.b.point, def.a.point), dir)
  if (!(apart > 0)) return { warnings: [], invalid: msg('caliper.invalid.sameSide') }
  const side = (jaw: CaliperJaw, u: Vec3): Side | null => {
    let high = def.width
    let low = -def.width
    if (outside) {
      low = -Math.min(def.width, apart / 2)
      // A wall over the spot, across a gap narrower than the jaw is wide, is
      // not what the jaw rests on: the jaw stands in the gap.
      const over = surface.farSide(jaw.point, u, 'back', def.width)
      if (over) high = dot(sub(over.point, jaw.point), u) / 2
    } else {
      high = Math.min(def.width, apart / 2)
    }
    return underJaw(jaw.point, u, r, low, high, surface.trianglesNear(addScaled(jaw.point, u, low), addScaled(jaw.point, u, high), r))
  }
  const a = side(def.a, dir)
  const b = side(def.b, scale(dir, -1))
  if (!a || !b) return { warnings: [], invalid: msg('caliper.invalid.nothing', { jaw: a ? 'B' : 'A' }) }
  const between = (ha: number, hb: number) => (outside ? apart + ha + hb : apart - ha - hb)
  const reading = between(a.high, b.high)
  if (!(reading > 0)) return { warnings: [], invalid: msg('caliper.invalid.sameSide') }
  const warnings: Message[] = []
  const mm = (v: number) => fmtLen(v, units, 3)
  for (const [jaw, s] of [['A', a], ['B', b]] as const) {
    if (s.count < JAW_FEW_POINTS) warnings.push(msg('caliper.warn.few', { jaw, n: s.count }))
    else if (s.tilt !== null && s.tilt > JAW_SQUARE_WARN_DEG) warnings.push(msg('caliper.warn.tilt', { jaw, angle: `${s.tilt.toFixed(1)}°` }))
    // Only where it is worth something: on a jaw of its width, and on the
    // reading.
    if (s.hollow > 0.01 * def.width && s.hollow > 0.002 * reading) warnings.push(msg('caliper.warn.hollow', { jaw, by: mm(s.hollow) }))
  }
  const footprint = ({ contact, centre, count, spread, tilt }: Side): CaliperFootprint => ({ contact, centre, count, spread, tilt })
  return {
    reading,
    mean: a.mean !== null && b.mean !== null ? between(a.mean, b.mean) : undefined,
    direction: dir,
    jaws: [footprint(a), footprint(b)],
    b: def.b,
    warnings,
  }
}

/** Read a caliper off the scan: the way its jaws face, its second spot where
 *  none was put, and the jaws closed. */
export function readCaliper(
  def: CaliperDef,
  elements: CaliperElements,
  surface: CaliperSurface | null,
  units: DisplayUnits = 'mm', // units-ok: the default units, an id
): CaliperResult {
  if (!surface) return { warnings: [], invalid: msg('caliper.invalid.noScan') }
  if (!(def.width > 0)) return { warnings: [], invalid: msg('caliper.invalid.width') }
  const from: CaliperDef = { ...def, a: settled(def.a, def.width, surface), b: def.b && settled(def.b, def.width, surface) }
  const { direction } = def
  if (direction.kind === 'element' && !elements.find((e) => e.id === direction.id)?.fit) {
    return { warnings: [], invalid: msg('caliper.invalid.element') }
  }
  let b = from.b
  if (!b) {
    const found = findFarSide(from, elements, surface)
    if (!found) return { warnings: [], invalid: msg(def.mode === 'outside' ? 'caliper.invalid.noFarSide' : 'caliper.invalid.noGap') }
    b = settled(found, def.width, surface)
  }
  const d = caliperDirection(from, elements, b)
  if (!d) return { warnings: [], invalid: msg('caliper.invalid.direction') }
  const out = measureCaliper({ ...from, b }, d.dir, surface, units)
  if (d.offFacing !== undefined && !out.invalid) {
    out.warnings.unshift(msg('caliper.warn.offFacing', { angle: `${d.offFacing.toFixed(0)}°` }))
  }
  return out
}

/** The line the caliper is drawn along, from one jaw's face to the other's:
 *  through the middle of the two spots, square to both jaws. */
export function caliperBeam(jaws: readonly [CaliperFootprint, CaliperFootprint], dir: Vec3): [Vec3, Vec3] {
  const [a, b] = jaws
  const m = mid(a.centre, b.centre)
  return [addScaled(m, dir, dot(sub(a.centre, m), dir)), addScaled(m, dir, dot(sub(b.centre, m), dir))]
}

/** A jaw's spot carried by a motion of the scan. */
export const moveJaw = (jaw: CaliperJaw, point: (p: Vec3) => Vec3, turn: (v: Vec3) => Vec3): CaliperJaw => ({
  point: point(jaw.point),
  normal: turn(jaw.normal),
})

/** A caliper carried by a motion of the scan: its spots go with the part. A
 *  direction along a coordinate axis stays that axis, as it is the frame's
 *  and not the part's. */
export const moveCaliper = <T extends { a: CaliperJaw | null; b: CaliperJaw | null }>(def: T, point: (p: Vec3) => Vec3, turn: (v: Vec3) => Vec3): T => ({
  ...def,
  a: def.a && moveJaw(def.a, point, turn),
  b: def.b && moveJaw(def.b, point, turn),
})

/** A caliper on the scan scaled by `k`: its spots and the width of its jaws. */
export const scaleCaliper = (def: CaliperDef, k: number): CaliperDef => ({
  ...moveCaliper(def, (p) => scale(p, k), (v) => v),
  width: def.width * k,
})

/** How wide the jaws are to begin with on a part of this size (half its
 *  diagonal): the brush's own share of it, to one figure. */
export function jawWidthFor(modelSize: number): number {
  const v = modelSize * 0.08
  if (!(v > 0)) return 5
  const step = 10 ** Math.floor(Math.log10(v))
  return Number((Math.max(1, Math.round(v / step)) * step).toPrecision(1))
}
