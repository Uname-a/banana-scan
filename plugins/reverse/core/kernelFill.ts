// SPDX-License-Identifier: AGPL-3.0-only
// Openings of a sheet closed with patches (ReKernel.fillOpenings): each ring
// of open edges picked filled with one face — flat where the ring is, else
// the kernel's smooth filling — that meets the sheet along every edge, and
// on its tangent plane along those asked for. No scan is read.

import type { Vec3 } from '../../../src/core/types'
import { add, addScaled, cross, dot, len, normalize, scale, sub } from '../../../src/core/vec'
import { oddEdges } from './kernelEdges'
import { isTrap, KernelError, withSubShapes } from './kernelOps'
import { rawRefusal } from './kernelShell'
import type { RawEdge, Shape } from './kernelTypes'
import type { OcctLike } from './occtTypes'
import type { ReKernel } from './kernel'

/** Two ends this close are one corner, mm. */
const SAME_POINT = 0.01
/** A ring of points this near a plane is flat, mm. */
const FLAT_MM = 1e-5
/** A flat ring's patch is tangent to a face this near the ring's plane. */
const FLAT_COS = Math.cos((0.01 * Math.PI) / 180)
/** How far a patch may stand off an edge it is to meet, mm: what it is sewn
 *  within, the closest that holds taken first. */
const SEW_MM = [1e-3, 0.01, 0.05] as const
/** How far off the neighbour's tangent plane a patch held to it may come,
 *  degrees. */
const TANGENT_DEG = 1
/** And one worked out from a dome (domeOver), whose bend at a wall the
 *  kernel comes less near. */
const DOME_TANGENT_DEG = 2
/** Walls that leave the opening's plane at less than this are none of a
 *  dome's: the patch from the plane is as good as there is, degrees. */
const STEEP_DEG = 45
/** Two faces this far off one plane where their edges meet have no patch
 *  tangent to both, degrees. */
const CORNER_DEG = 5
/** Where along an edge a patch is held to what was asked. */
const READ_AT = [0.1, 0.3, 0.5, 0.7, 0.9]

/** A sheet with its openings filled. */
export interface Filled {
  shape: Shape
  /** How many rings were filled, each with one patch. */
  patches: number
  /** The widest a patch stands off an edge it meets, mm. */
  gap: number
  /** The most a patch leans off the sheet along an edge it is held tangent
   *  to, degrees; null where none is. */
  angle: number | null
  /** What it was sewn within, mm. */
  tolerance: number
  /** What the patch does that was not asked for in so many words. */
  notes: string[]
}

/** The edges in rings, each edge ending where the next begins. */
export function ringsOf(edges: readonly RawEdge[]): RawEdge[][] {
  const left = [...edges]
  const near = (a: Vec3, b: Vec3) => len(sub(a, b)) <= SAME_POINT
  const words = (p: Vec3) => `(${p.map((v) => (Number(v.toFixed(2)) + 0).toString()).join(', ')})`
  const rings: RawEdge[][] = []
  while (left.length > 0) {
    const first = left.shift()!
    const ring = [first]
    let at = first.ends[1]
    while (!near(at, first.ends[0])) {
      const i = left.findIndex((e) => near(e.ends[0], at) || near(e.ends[1], at))
      if (i < 0) throw new KernelError(`the edges picked close no ring: nothing picked goes on from ${words(at)}. Pick every edge round the opening, or join the sheets that border it first.`)
      const [next] = left.splice(i, 1)
      ring.push(next)
      at = near(next.ends[0], at) ? next.ends[1] : next.ends[0]
    }
    rings.push(ring)
  }
  return rings
}

/** The points of an edge, its ends and those between them. */
function pointsOf(e: RawEdge): Vec3[] {
  const p = e.path && e.path.length > 6 ? e.path : e.polyline
  return Array.from({ length: p.length / 3 }, (_, i) => [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]] as Vec3)
}

/** Points along an edge, off its ends. */
function readAt(e: RawEdge): Vec3[] {
  const p = pointsOf(e)
  if (p.length === 2) return READ_AT.map((t) => [0, 1, 2].map((k) => p[0][k] + (p[1][k] - p[0][k]) * t) as Vec3)
  return [...new Set(READ_AT.map((t) => Math.round(t * (p.length - 1))))].map((i) => p[i])
}

/** The plane a ring lies in, by its normal, or null. */
function planeOf(ring: readonly RawEdge[]): Vec3 | null {
  const points = ring.flatMap(pointsOf)
  const o = points[0]
  const far = points.reduce((a, b) => (len(sub(b, o)) > len(sub(a, o)) ? b : a))
  const u = normalize(sub(far, o))
  if (!u) return null
  let best: Vec3 = [0, 0, 0]
  for (const p of points) {
    const n = cross(u, sub(p, o))
    if (len(n) > len(best)) best = n
  }
  const n = normalize(best)
  return n && points.every((p) => Math.abs(dot(sub(p, o), n)) <= FLAT_MM) ? n : null
}

/** A ring this near a circle, mm, its walls all within this of one angle,
 *  radians, has a ball's piece go on from it. */
const BALL_MM = 1e-4
const BALL_RAD = 1e-3
/** A dome's net, this many poles each way, and how far past the rim it goes,
 *  as a share of the way there from its top. */
const DOME_NET = 21
const DOME_PAST = 1.2

const angleDeg = (a: Vec3, b: Vec3) => (Math.acos(Math.min(1, Math.abs(dot(a, b)))) * 180) / Math.PI

/** How the walls round an opening leave it: the opening's middle, the way
 *  they go on, its longest way and half its size along that and across, and
 *  the angle they stand to it, radians — the mean, and the least and most. */
interface Rise {
  centre: Vec3
  up: Vec3
  long: Vec3
  half: [number, number]
  angle: number
  range: [number, number]
}

/** A ring's points in order round it. */
function roundPoints(ring: readonly RawEdge[]): Vec3[] {
  const near = (a: Vec3, b: Vec3) => len(sub(a, b)) <= SAME_POINT
  let at = ring.length > 1 && !ring[1].ends.some((e) => near(e, ring[0].ends[1])) ? ring[0].ends[1] : ring[0].ends[0]
  return ring.flatMap((e) => {
    const own = pointsOf(e)
    const run = near(own[0], at) ? own : own.reverse()
    at = run[run.length - 1]
    return run.slice(0, -1)
  })
}

function riseOf(k: ReKernel, sheet: Shape, ring: readonly RawEdge[], smooth: readonly RawEdge[]): Rise | null {
  const points = roundPoints(ring)
  let area: Vec3 = [0, 0, 0]
  points.forEach((p, i) => (area = add(area, cross(sub(p, points[0]), sub(points[(i + 1) % points.length], points[0])))))
  let up = normalize(area)
  if (!up) return null
  const flat = (v: Vec3) => addScaled(v, up!, -dot(v, up!))
  const mean = scale(points.reduce((s, p) => add(s, p), [0, 0, 0] as Vec3), 1 / points.length)
  const far = points.map((p) => flat(sub(p, mean))).reduce((a, b) => (len(b) > len(a) ? b : a))
  const long = normalize(far)
  if (!long) return null
  const across = cross(up, long)
  const span = (way: Vec3): [number, number] => {
    const at = points.map((p) => dot(sub(p, mean), way))
    return [Math.min(...at), Math.max(...at)]
  }
  const [a, b] = [span(long), span(across)]
  const half: [number, number] = [(a[1] - a[0]) / 2, (b[1] - b[0]) / 2]
  const centre = addScaled(addScaled(mean, long, (a[0] + a[1]) / 2), across, (b[0] + b[1]) / 2)
  // The way the sheet would go on over each edge held: off the sheet, in its
  // tangent plane, square to the edge.
  const h = 0.02 * half[1]
  const on = smooth.flatMap((e) => {
    const p = pointsOf(e)
    const at = p.length === 2 ? readAt(e) : READ_AT.map((t) => p[Math.max(1, Math.min(p.length - 2, Math.round(t * (p.length - 1))))])
    const normals = k.faceNormals(sheet, e.faceHashes[0], at)
    return at.flatMap((q, i) => {
      const j = p.indexOf(q)
      const along = normalize(j < 0 ? sub(p[1], p[0]) : sub(p[j + 1], p[j - 1]))
      const out = along && normalize(cross(normals[i], along))
      if (!out) return []
      const goes = k.distanceToPoint(sheet, addScaled(q, out, h)) > h / 2 ? out : scale(out, -1)
      const inward = normalize(flat(cross(up!, along)))
      return inward ? [{ goes, inward: dot(inward, sub(centre, q)) < 0 ? scale(inward, -1) : inward }] : []
    })
  })
  if (on.length === 0) return null
  if (on.reduce((s, x) => s + dot(x.goes, up!), 0) < 0) up = scale(up, -1)
  const angles = on.map((x) => Math.atan2(dot(x.goes, up!), dot(x.goes, x.inward)))
  return { centre, up, long, half, angle: angles.reduce((s, x) => s + x, 0) / angles.length, range: [Math.min(...angles), Math.max(...angles)] }
}

/** The piece of a ball that goes on from walls round a circle, each leaving
 *  it at one angle: tangent to them exactly. None where the ring is no such
 *  circle. A face for each edge of it, each on the one ball. */
function ballPatch(o: OcctLike, ring: readonly RawEdge[], rise: Rise): Shape[] | null {
  const r = rise.half[0]
  const points = ring.flatMap(pointsOf)
  if (points.some((p) => Math.abs(len(sub(p, rise.centre)) - r) > BALL_MM || Math.abs(dot(sub(p, rise.centre), rise.up)) > BALL_MM)) return null
  if (rise.range[1] - rise.range[0] > BALL_RAD || !(Math.sin(rise.angle) > 0.1)) return null
  const xyz = (p: Vec3) => ({ x: p[0], y: p[1], z: p[2] })
  const big = r / Math.sin(rise.angle)
  const middle = addScaled(rise.centre, rise.up, -big * Math.cos(rise.angle))
  const made: Shape[] = []
  try {
    for (const e of ring) {
      const p = pointsOf(e)
      const from = normalize(sub(p[0], rise.centre))!
      const side = cross(rise.up, from)
      // How far round it goes, by its points: past half a turn too.
      let turn = 0
      for (let i = 1; i < p.length; i++) {
        const [a, b] = [sub(p[i - 1], rise.centre), sub(p[i], rise.centre)]
        turn += Math.atan2(dot(cross(a, b), rise.up), dot(a, b))
      }
      if (!(Math.abs(turn) > 1e-6) || dot(side, side) === 0) throw new Error('an edge with no way round')
      const half = rise.angle / 2
      // From the pole down: run up to it, a STEP reader loses the face.
      const arc = o.makeArcEdge(xyz(addScaled(middle, rise.up, big)), xyz(addScaled(addScaled(middle, rise.up, big * Math.cos(half)), from, big * Math.sin(half))), xyz(p[0]))
      try {
        const whole = Math.abs(Math.abs(turn) - 2 * Math.PI) < 1e-3
        made.push(o.revolve(arc, { point: xyz(rise.centre), direction: xyz(rise.up) }, whole ? 2 * Math.PI : turn) as Shape)
      } finally {
        o.release(arc)
      }
    }
    return made
  } catch (e) {
    for (const s of made) o.release(s)
    if (isTrap(e)) throw e
    return null
  }
}

/** A dome over an opening for the kernel to work a patch out from: a ball
 *  stretched to the opening's length and breadth, cut where it leaves the
 *  rim at the angle the walls do, and going on past there. Laid out from its
 *  top as a map of the pole is, so that it has none of its own near. */
function domeOver(o: OcctLike, rise: Rise): Shape {
  const { angle, half, long, up } = rise
  const across = cross(up, long)
  const big = 1 / Math.sin(angle)
  const tall = Math.sqrt(half[0] * half[1])
  const reach = DOME_PAST * Math.tan(angle / 2)
  const net = Array.from({ length: DOME_NET * DOME_NET }, (_, i) => {
    const [u, v] = [Math.floor(i / DOME_NET), i % DOME_NET].map((x) => reach * ((2 * x) / (DOME_NET - 1) - 1))
    const q = 1 + u * u + v * v
    const p = addScaled(addScaled(addScaled(rise.centre, long, (half[0] * big * 2 * u) / q), across, (half[1] * big * 2 * v) / q), up, tall * big * ((2 - q) / q - Math.cos(angle)))
    return { x: p[0], y: p[1], z: p[2] }
  })
  return o.bsplineSurface(net, DOME_NET, DOME_NET) as Shape
}

/** Where two edges held tangent meet with their faces off one plane: no
 *  patch is tangent to both. */
function cornerOf(k: ReKernel, sheet: Shape, ring: readonly RawEdge[], tangent: ReadonlySet<number>): Vec3 | null {
  if (ring.length < 2) return null
  for (const [i, e] of ring.entries()) {
    const next = ring[(i + 1) % ring.length]
    if (!tangent.has(e.hash) || !tangent.has(next.hash)) continue
    const at = e.ends.find((p) => next.ends.some((q) => len(sub(p, q)) <= SAME_POINT))
    if (!at) continue
    const [a] = k.faceNormals(sheet, e.faceHashes[0], [at])
    const [b] = k.faceNormals(sheet, next.faceHashes[0], [at])
    if (angleDeg(a, b) > CORNER_DEG) return at
  }
  return null
}

/**
 * `sheet` with every ring its open edges `picked` make filled, and sewn. A
 * patch follows the edges; along those in `tangent` it leaves on the
 * sheet's tangent plane too. Refused where the edges close no ring, where
 * the kernel fills none, or where the patch it makes stands off an edge or
 * leans off the sheet it was to be tangent to. The sheet stays the
 * caller's.
 */
export function fillOpenings(o: OcctLike, k: ReKernel, sheet: Shape, picked: readonly number[], tangent: ReadonlySet<number>, chord: number): Filled {
  const wanted = new Set(picked)
  const edges = k.edges(sheet, chord).filter((e) => wanted.has(e.hash))
  const rings = ringsOf(edges)
  const patches: Shape[] = []
  const notes: string[] = []
  let gap = 0
  let off = 0
  let held = 0
  /** How far patches stand off a ring, and lean off the sheet along it. */
  const measured = (of: readonly Shape[], ring: readonly RawEdge[], smooth: readonly RawEdge[]) => {
    const nearest = (p: Vec3) => of.map((s) => ({ s, d: k.distanceToPoint(s, p) })).reduce((a, b) => (b.d < a.d ? b : a))
    let [far, lean] = [0, 0]
    for (const e of ring) for (const p of readAt(e)) far = Math.max(far, nearest(p).d)
    for (const e of smooth) {
      const at = readAt(e)
      const own = at.map((p) => k.sheetNormals(of.length === 1 ? of[0] : nearest(p).s, [p])[0])
      k.faceNormals(sheet, e.faceHashes[0], at).forEach((n, i) => (lean = Math.max(lean, angleDeg(n, own[i]))))
    }
    return { far, lean }
  }
  const most = SEW_MM[SEW_MM.length - 1]
  const kept = (of: Shape[], m: { far: number; lean: number }) => {
    patches.push(...of)
    gap = Math.max(gap, m.far)
    off = Math.max(off, m.lean)
  }
  /** Over steep walls, where the patch from the plane fails: a ball's piece,
   *  or one worked out from a dome. Whether there was one. */
  const domed = (ring: readonly RawEdge[], smooth: readonly RawEdge[], rise: Rise): boolean => {
    const ways = [() => (smooth.length === ring.length ? ballPatch(o, ring, rise) : null), () => {
      const dome = domeOver(o, rise)
      try {
        return [smoothPatch(o, sheet, ring, tangent, dome)]
      } finally {
        o.release(dome)
      }
    }]
    for (const [i, way] of ways.entries()) {
      let made: Shape[] | null
      try {
        made = way()
      } catch (e) {
        if (isTrap(e)) throw e
        continue
      }
      if (!made) continue
      const m = measured(made, ring, smooth)
      if (m.far <= most && m.lean <= (i === 0 ? TANGENT_DEG : DOME_TANGENT_DEG)) {
        kept(made, m)
        if (m.lean > TANGENT_DEG) notes.push(`The walls stand steep to the opening: the patch over it leaves them up to ${m.lean.toFixed(1)}° off tangent.`)
        return true
      }
      for (const s of made) o.release(s)
    }
    return false
  }
  try {
    for (const ring of rings) {
      const smooth = ring.filter((e) => tangent.has(e.hash))
      held += smooth.length
      const normal = planeOf(ring)
      const flat = normal !== null && smooth.every((e) => k.faceNormals(sheet, e.faceHashes[0], readAt(e)).every((n) => Math.abs(dot(n, normal)) >= FLAT_COS))
      let patch: Shape
      const rise = smooth.length > 0 && !flat && !cornerOf(k, sheet, ring, tangent) ? riseOf(k, sheet, ring, smooth) : null
      const steep = rise && rise.angle >= (STEEP_DEG * Math.PI) / 180 && Math.sin(rise.angle) > 0.1 ? rise : null
      // units-ok: build message, also the agent's answer
      const instead = steep ? ` Its walls stand ${Math.round((steep.angle * 180) / Math.PI)}° to the opening, and a patch tangent to them all round has to turn as far within it: hold it in contact (hold: "contact") and round the edge after, with a fillet; or hold tangent only the edges that need it (except).` : ' Hold it in contact where it need not be tangent.'
      try {
        patch = flat ? flatPatch(o, sheet, ring) : smoothPatch(o, sheet, ring, tangent)
      } catch (e) {
        if (isTrap(e)) throw e
        if (steep && domed(ring, smooth, steep)) continue
        throw new KernelError(`the kernel lays no patch over the opening of ${ring.length} edge${ring.length === 1 ? '' : 's'} (${rawRefusal(e)}).${smooth.length > 0 ? instead : ''}`)
      }
      const m = measured([patch], ring, smooth)
      if (steep && (m.far > most || m.lean > TANGENT_DEG)) {
        o.release(patch)
        if (domed(ring, smooth, steep)) continue
        throw new KernelError(`no patch over the opening of ${ring.length} edge${ring.length === 1 ? '' : 's'} is tangent to the sheet all along.${instead}`)
      }
      kept([patch], m)
      // units-ok: build message, also the agent's answer
      if (gap > most) throw new KernelError(`the patch the kernel lays over the opening stands ${gap.toFixed(3)} mm off its edges, more than the ${most} mm it can be sewn within.${smooth.length > 0 ? ' Hold it in contact where it need not be tangent, or fill a smaller opening.' : ' Fill a smaller opening.'}`)
      if (off > TANGENT_DEG) throw new KernelError(`the patch the kernel lays over the opening leaves the sheet ${off.toFixed(1)}° off tangent, where ${TANGENT_DEG}° is taken. Two edges that meet at a corner on faces of different slope cannot both be tangent: hold one of them in contact.`)
    }
    for (const tolerance of SEW_MM) {
      const sewn = k.sewSheet([sheet, ...patches], tolerance)
      const open = sewn.pieces === 1 ? oddEdges(o, sewn.shape).edges.filter((e) => e.kind === 'free').map((e) => e.hash) : []
      // Every edge filled has the patch on its other side now.
      const still = sewn.pieces !== 1 || stillOpen(k, sewn.shape, open, edges, chord)
      if (!still) return { shape: sewn.shape, patches: rings.length, gap, angle: held > 0 ? off : null, tolerance, notes }
      o.release(sewn.shape)
    }
    throw new KernelError('the patch does not sew to the edges of the opening.')
  } finally {
    for (const p of patches) o.release(p)
  }
}

/** Whether an edge filled is an open one still. */
function stillOpen(k: ReKernel, shape: Shape, open: readonly number[], filled: readonly RawEdge[], chord: number): boolean {
  if (open.length === 0) return false
  const mids = k.edges(shape, chord).filter((e) => open.includes(e.hash)).map((e) => e.mid)
  return filled.some((e) => mids.some((m) => len(sub(m, e.mid)) <= SAME_POINT))
}

function flatPatch(o: OcctLike, sheet: Shape, ring: readonly RawEdge[]): Shape {
  return withSubShapes(o, sheet, 'edge', ring.map((e) => e.hash), (handles) => {
    const wire = o.makeWire(handles)
    try {
      return o.makeFace(wire) as Shape
    } finally {
      o.release(wire)
    }
  })
}

function smoothPatch(o: OcctLike, sheet: Shape, ring: readonly RawEdge[], tangent: ReadonlySet<number>, from?: Shape): Shape {
  return withSubShapes(o, sheet, 'edge', ring.map((e) => e.hash), (handles) => {
    const held = ring.flatMap((e, i) => (tangent.has(e.hash) ? [{ i, face: e.faceHashes[0] }] : []))
    const fill = (supports: Map<number, number>) =>
      o.fillSurface(
        handles.map((edge, i) => (supports.has(i) ? { edge, support: supports.get(i)!, continuity: 'G1' as const } : edge)),
        // A ring of one or two edges, a hole's, bends too much for the few
        // points an edge has by default.
        { ...(from !== undefined ? { initSurface: from as number } : {}), pointsOnCurve: ring.length <= 2 ? 40 : 20, iterations: 3, tolerance3d: 1e-4, maxDegree: 8, maxSegments: 25 },
      ) as Shape
    if (held.length === 0) return fill(new Map())
    return withSubShapes(o, sheet, 'face', held.map((h) => h.face), (faces) => fill(new Map(held.map((h, j) => [h.i, faces[j]]))))
  })
}
