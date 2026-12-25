// SPDX-License-Identifier: AGPL-3.0-only
// An open rim of the mesh put right: smoothed, carried on by a distance, or
// made the circle or the straight line it stands for.
//
// Smooth, circle and line each lay a curve along the rim. The mesh past it,
// and a last half triangle short of it, is trimmed off, and the gap between
// the ragged edge that leaves and the curve is closed with triangles between
// their own points: seen along the curve and square to it the two bound a
// plain polygon (or a ring), which is what is triangulated. So the rim lies
// on the curve itself, and nothing further in than an edge or two moves.
//
// Extend lays rows of quads out from the rim, straight on along the surface
// as it leaves it, the direction smoothed along the rim.
// i18n-ok-file: an agent's command reaches this — its refusals are English.

import { ShapeUtils, Vector2 } from 'three'
import type { Vec3 } from '../../../src/core/types'
import { add, cross, dot, len, normalize, scale, sub } from '../../../src/core/vec'
import { circleFromPoints } from '../../../src/core/fit/circle'
import { symmetricEigen3 } from '../../../src/core/fit/linalg'
import { makeUnionFind } from '../../../src/core/geometry/unionFind'
import { boundaryLoops, type BoundaryLoop } from './boundary'
import { compactEdit, type EditedMesh } from './edit'
import type { RimPlace } from './fillHoles'
import { vertexNormals } from './smooth'

export type RimShape = 'smooth' | 'extend' | 'circle' | 'line'
export const RIM_SHAPES: RimShape[] = ['smooth', 'extend', 'circle', 'line']

export interface RimSettings {
  /** The rim by its number (listRims), or the one nearest a point. */
  rim: RimPlace
  to: RimShape
  /** Smooth: the length along the rim wiggles are taken out under, mm. */
  size?: number
  /** Extend: how far, mm. */
  distance?: number
  /** Circle: the diameter it is to have; the fitted one without. */
  diameter?: number
  /** Smooth or line: only the stretch of the rim between these two points. */
  between?: [Vec3, Vec3]
}

export interface RimReport {
  to: RimShape
  /** The rim's length — the stretch's — before and after, mm. */
  lengthBefore: number
  length: number
  /** The furthest and the RMS the old rim stood off the new one, mm. */
  max: number
  rms: number
  trimmed: number
  added: number
  circle?: { center: Vec3; normal: Vec3; diameter: number }
  line?: { from: Vec3; to: Vec3 }
}

/** A smoothing's window without a size: this many of the rim's edges. */
const SMOOTH_EDGES = 12
/** Passes the way out of the surface is smoothed along the rim in. */
const DIRECTION_PASSES = 10

interface Work {
  p: number[]
  idx: number[]
  /** A normal for each vertex, those added given the surface's beside them. */
  n: number[]
  /** How many of the old mesh's triangles are left: the first in `idx`, in
   *  their old order, what was added after them — some of which a later
   *  curve may trim again. */
  kept: number
}

export function editRim(
  positions: Float32Array,
  indices: Uint32Array,
  vertexCount: number,
  settings: RimSettings,
): EditedMesh & { report: RimReport; changed: Uint32Array } {
  const { loops } = boundaryLoops(indices, vertexCount)
  if (loops.length === 0) throw new Error('The mesh is closed: it has no open rim.')
  const loop = rimNamed(positions, loops, settings.rim)
  const normals = new Float32Array(vertexCount * 3)
  vertexNormals(positions, indices, normals)
  const w: Work = { p: Array.from(positions.subarray(0, vertexCount * 3)), idx: Array.from(indices), n: Array.from(normals), kept: indices.length / 3 }
  const points = [...loop.vertices].map((v) => at(w.p, v))
  const edge = around(points) / points.length

  if (settings.to === 'extend') {
    const { distance } = settings
    if (!(distance! > 0)) throw new Error('Say how far the rim is to be carried on, more than zero.')
    const rim = carriedOn(w, loop, distance!, edge)
    return finish(w, vertexCount, indices.length / 3, { to: 'extend', lengthBefore: around(points), length: around(rim.map((v) => at(w.p, v))), max: distance!, rms: distance! })
  }

  const report = { to: settings.to } as RimReport
  let rim = loop
  let target: Vec3[]
  /** Curves laid on the way to the last: a circle well past the rim is come
   *  to ring by ring. */
  let way: Vec3[][] = []
  let ends: [number, number] | null = null
  if (settings.to === 'circle') {
    const fit = circleFromPoints(points)
    const r = settings.diameter !== undefined ? settings.diameter / 2 : fit.radius
    if (!(r > 0)) throw new Error('The diameter must be more than zero.')
    const normal = turnOf(points, fit.center, fit.normal) > 0 ? fit.normal : scale(fit.normal, -1)
    const u = normalize(sub(points[0], add(fit.center, scale(normal, dot(sub(points[0], fit.center), normal)))))!
    const v = cross(normal, u)
    const ring = (radius: number) => {
      const n = Math.max(12, Math.round((2 * Math.PI * radius) / edge))
      return Array.from({ length: n }, (_, i) => {
        const a = (2 * Math.PI * i) / n
        return add(fit.center, add(scale(u, radius * Math.cos(a)), scale(v, radius * Math.sin(a))))
      })
    }
    target = ring(r)
    const steps = Math.round(Math.abs(r - fit.radius) / edge)
    way = Array.from({ length: Math.max(0, steps) }, (_, k) => ring(fit.radius + ((r - fit.radius) * k) / steps))
    report.circle = { center: fit.center, normal, diameter: 2 * r }
  } else {
    const size = settings.size ?? SMOOTH_EDGES * edge
    if (!(size > 0)) throw new Error('The size must be more than zero.')
    if (settings.to === 'line' && !settings.between) throw new Error('A straight line runs along a stretch of the rim: name its two ends (between).')
    if (settings.between) {
      ends = stretchOf(points, settings.between)
      const stretch = pathOf(points, ends)
      if (stretch.length < 4) throw new Error('The stretch between the two points is under four points of the rim long.')
      if (settings.to === 'line') {
        const { a, b } = lineThrough(stretch)
        target = resampled([a, b], edge, false)
        for (const [i, to] of [[ends[0], a], [ends[1], b]] as const) to.forEach((x, k) => (w.p[loop.vertices[i] * 3 + k] = x))
        report.line = { from: a, to: b }
      } else target = resampled(smoothed(stretch, size, false), edge, false)
    } else target = resampled(smoothed(points, size, true), edge, true)
  }

  const old = ends ? pathOf(points, ends) : points
  const facing = [...loop.vertices].map((v) => at(normals, v))
  const map = frameOf(target, facing, points, ends === null)
  const offs = old.map((q) => map(q))
  report.max = Math.max(...offs.map((o) => o.off))
  report.rms = Math.sqrt(offs.reduce((s, o) => s + o.off * o.off, 0) / offs.length)
  report.lengthBefore = ends ? along(old) : around(old)

  if (!ends) {
    // A curve well outside the rim: the surface is carried on past it first.
    const short = Math.max(...offs.map((o) => -o.s))
    if (short > 1.5 * edge && way.length > 0) {
      for (const curve of way) {
        rim = { vertices: Uint32Array.from(joinTo(w, rim, curve, frameOf(curve, facing, points, true), edge, null)), opposite: new Uint32Array(0) }
      }
    } else if (short > 1.5 * edge) {
      const out = carriedOn(w, loop, short + 1.5 * edge, edge)
      rim = { vertices: Uint32Array.from(out), opposite: new Uint32Array(0) }
    }
  }
  joinTo(w, rim, target, map, edge, ends && [loop.vertices[ends[0]], loop.vertices[ends[1]]])
  report.length = ends ? along(target) : around(target)
  return finish(w, vertexCount, indices.length / 3, report)
}

function finish(w: Work, vertexCount: number, before: number, report: Omit<RimReport, 'added' | 'trimmed'>): EditedMesh & { report: RimReport; changed: Uint32Array } {
  const { kept } = w
  const added = w.idx.length / 3 - kept
  const edited = compactEdit(Float32Array.from(w.p), Uint32Array.from(w.idx), vertexCount)
  return { ...edited, report: { ...report, trimmed: before - kept, added }, changed: Uint32Array.from({ length: added }, (_, i) => kept + i) }
}

function rimNamed(positions: Float32Array, loops: BoundaryLoop[], rim: RimPlace): BoundaryLoop {
  if (typeof rim === 'number') {
    const l = loops[rim - 1]
    if (!l) throw new Error(`The mesh has no rim ${rim} — it has ${loops.length}, numbered from 1 (mesh.fill_holes_preview lists them).`)
    return l
  }
  let best = Infinity
  let found = loops[0]
  for (const l of loops) for (const v of l.vertices) {
    const d = Math.hypot(positions[v * 3] - rim[0], positions[v * 3 + 1] - rim[1], positions[v * 3 + 2] - rim[2])
    if (d < best) (best = d), (found = l)
  }
  return found
}

// ---- curves ------------------------------------------------------------------------

const at = (p: ArrayLike<number>, v: number): Vec3 => [p[v * 3], p[v * 3 + 1], p[v * 3 + 2]]
const along = (q: Vec3[]) => q.slice(1).reduce((s, x, i) => s + len(sub(x, q[i])), 0)
const around = (q: Vec3[]) => along(q) + len(sub(q[0], q.at(-1)!))

/** Which way round the points go about an axis: positive, right-handed. */
function turnOf(points: Vec3[], center: Vec3, axis: Vec3): number {
  return points.reduce((s, q, i) => s + dot(cross(sub(q, center), sub(points[(i + 1) % points.length], center)), axis), 0)
}

/** The rim's points between the two nearest to those given, by the shorter
 *  way round: the first and the last, in the rim's own direction. */
function stretchOf(points: Vec3[], [a, b]: [Vec3, Vec3]): [number, number] {
  const near = (q: Vec3) => points.reduce((best, x, i) => (len(sub(x, q)) < len(sub(points[best], q)) ? i : best), 0)
  const i = near(a)
  const j = near(b)
  if (i === j) throw new Error('The two ends of the stretch fall on one point of the rim.')
  return along(pathOf(points, [i, j])) <= along(pathOf(points, [j, i])) ? [i, j] : [j, i]
}

const pathOf = (points: Vec3[], [i, j]: [number, number]): Vec3[] =>
  Array.from({ length: ((j - i + points.length) % points.length) + 1 }, (_, k) => points[(i + k) % points.length])

/** The straight line nearest the points, from its foot of the first to that
 *  of the last. */
function lineThrough(points: Vec3[]): { a: Vec3; b: Vec3 } {
  const c = scale(points.reduce(add, [0, 0, 0] as Vec3), 1 / points.length)
  const m = new Float64Array(9)
  for (const q of points) for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) m[i * 3 + j] += (q[i] - c[i]) * (q[j] - c[j])
  const { values, vectors } = symmetricEigen3(m)
  const most = [0, 1, 2].reduce((b, k) => (values[k] > values[b] ? k : b), 0)
  const d = vectors[most] as Vec3
  const foot = (q: Vec3) => add(c, scale(d, dot(sub(q, c), d)))
  return { a: foot(points[0]), b: foot(points.at(-1)!) }
}

/** Each point put on the parabola nearest the points within `size` of it
 *  along the curve, the nearer ones counting more: wiggles shorter than that
 *  go, and a bend wider than it is not drawn in. An open one's ends stay. */
function smoothed(points: Vec3[], size: number, closed: boolean): Vec3[] {
  const n = points.length
  const run = [0]
  for (let i = 1; i <= n; i++) run.push(run[i - 1] + len(sub(points[i % n], points[i - 1])))
  const whole = run[n]
  const reach = closed ? Math.min(size, whole / 4) : size
  const fit = (i: number): Vec3 => {
    const m = new Float64Array(9)
    const b = [new Float64Array(3), new Float64Array(3), new Float64Array(3)]
    const take = (j: number, s: number) => {
      const q = 1 - (s / reach) ** 2
      const w = q * q
      const row = [1, s / reach, (s / reach) ** 2]
      for (let r = 0; r < 3; r++) {
        for (let c = 0; c < 3; c++) m[r * 3 + c] += w * row[r] * row[c]
        for (let k = 0; k < 3; k++) b[k][r] += w * row[r] * points[j][k]
      }
    }
    let count = 0
    for (const way of [1, -1]) {
      for (let k = way > 0 ? 0 : 1; k < n; k++) {
        const j = i + way * k
        if (!closed && (j < 0 || j >= n)) break
        const at = ((j % n) + n) % n
        const s = run[at] + (j - at) / n * whole - run[i]
        if (Math.abs(s) >= reach) break
        take(at, s)
        count++
      }
    }
    if (count < 4) return points[i]
    return b.map((rhs) => solve3(m, rhs)) as Vec3
  }
  const out = points.map((_, i) => fit(i))
  if (closed) return out
  // The ends stay where they are, what they were moved by let go of over the
  // window.
  for (const [end, way] of [[0, 1], [n - 1, -1]] as const) {
    const d = sub(points[end], out[end])
    for (let i = end; i >= 0 && i < n; i += way) {
      const share = 1 - Math.abs(run[i] - run[end]) / reach
      if (share <= 0) break
      out[i] = add(out[i], scale(d, share))
    }
  }
  return out
}

/** The first unknown of a symmetric system of three: the parabola's height
 *  at its middle. */
function solve3(m: Float64Array, b: Float64Array): number {
  const det = (a: number[]) => a[0] * (a[4] * a[8] - a[5] * a[7]) - a[1] * (a[3] * a[8] - a[5] * a[6]) + a[2] * (a[3] * a[7] - a[4] * a[6])
  const of = Array.from(m)
  const d = det(of)
  if (Math.abs(d) < 1e-12) return b[0] / m[0]
  return det([b[0], of[1], of[2], b[1], of[4], of[5], b[2], of[7], of[8]]) / d
}

function resampled(q: Vec3[], step: number, closed: boolean): Vec3[] {
  const path = closed ? [...q, q[0]] : q
  const whole = along(path)
  const n = Math.max(closed ? 6 : 1, Math.round(whole / step))
  const out: Vec3[] = []
  let i = 0
  let gone = 0
  for (let k = 0; k <= n - (closed ? 1 : 0); k++) {
    const want = (whole * k) / n
    while (i < path.length - 2 && gone + len(sub(path[i + 1], path[i])) < want) gone += len(sub(path[i + 1], path[i++]))
    const l = len(sub(path[i + 1], path[i])) || 1
    out.push(add(path[i], scale(sub(path[i + 1], path[i]), Math.min(1, (want - gone) / l))))
  }
  return out
}

/** Where a point lies beside a curve: how far along it, how far out past it
 *  (off the mesh, positive) along the surface, and how far off it in all. */
interface Beside {
  (q: Vec3): { u: number; s: number; off: number }
  /** The curve goes round a hole: out past it is in towards its middle. */
  hole: boolean
}

function frameOf(target: Vec3[], normals: Vec3[], rim: Vec3[], closed: boolean): Beside {
  const n = closed ? target.length : target.length - 1
  const smoothNormals = passes(normals, DIRECTION_PASSES)
  const out: Vec3[] = []
  const run = [0]
  for (let i = 0; i < n; i++) {
    const a = target[i]
    const d = sub(target[(i + 1) % target.length], a)
    run.push(run[i] + len(d))
    const m = add(a, scale(d, 0.5))
    const near = rim.reduce((b, x, k) => (len(sub(x, m)) < len(sub(rim[b], m)) ? k : b), 0)
    out.push(normalize(cross(d, smoothNormals[near])) ?? [0, 0, 0])
  }
  const middle = scale(target.reduce(add, [0, 0, 0] as Vec3), 1 / target.length)
  const hole = out.reduce((s, o, i) => s + dot(o, sub(middle, target[i])), 0) > 0
  const beside = (q: Vec3) => {
    let best = Infinity
    let found = { u: 0, s: 0, off: 0 }
    for (let i = 0; i < n; i++) {
      const a = target[i]
      const d = sub(target[(i + 1) % target.length], a)
      const l = len(d) || 1
      const t = Math.max(0, Math.min(1, dot(sub(q, a), d) / (l * l)))
      const r = sub(q, add(a, scale(d, t)))
      const off = len(r)
      if (off >= best) continue
      best = off
      let o = out[i]
      if ((t === 0 && (closed || i > 0)) || (t === 1 && (closed || i < n - 1))) o = add(o, out[(i + (t === 0 ? n - 1 : 1)) % n])
      const side = dot(r, o)
      // Past an open stretch's ends the point lies beyond it, not beside it.
      found = { u: run[i] + t * l, s: Math.abs(side) < 1e-12 ? 0 : Math.sign(side) * off, off }
    }
    return found
  }
  return Object.assign(beside, { hole })
}

function passes(values: Vec3[], count: number): Vec3[] {
  let v = values
  for (let i = 0; i < count; i++) v = v.map((x, k) => add(scale(x, 0.5), scale(add(v[(k + 1) % v.length], v[(k + v.length - 1) % v.length]), 0.25)))
  return v.map((x) => normalize(x) ?? [0, 0, 0])
}

// ---- the surface carried on ---------------------------------------------------------

/** Rows of quads laid out from the rim, `distance` in all. The new rim. */
function carriedOn(w: Work, loop: BoundaryLoop, distance: number, edge: number): number[] {
  const rim = [...loop.vertices]
  const n = rim.length
  const outs: Vec3[] = []
  const ups: Vec3[] = []
  for (let i = 0; i < n; i++) {
    const a = at(w.p, rim[i])
    const b = at(w.p, rim[(i + 1) % n])
    const up = cross(sub(b, a), sub(at(w.p, loop.opposite[i]), a))
    ups.push(normalize(up) ?? [0, 0, 0])
    outs.push(normalize(cross(sub(b, a), up)) ?? [0, 0, 0])
  }
  // Read on the edges, wanted at the points between them.
  const onPoints = (v: Vec3[]) => v.map((x, i) => add(x, v[(i + n - 1) % n]))
  const up = passes(onPoints(ups), DIRECTION_PASSES)
  const out = passes(onPoints(outs), DIRECTION_PASSES).map((o, i) => normalize(sub(o, scale(up[i], dot(o, up[i])))) ?? o)
  const rows = Math.max(1, Math.round(distance / edge))
  let last = rim
  for (let r = 1; r <= rows; r++) {
    const next = rim.map((v, i) => {
      const q = add(at(w.p, v), scale(out[i], (distance * r) / rows))
      w.p.push(...q)
      w.n.push(...up[i])
      return w.p.length / 3 - 1
    })
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n
      const quad = [[last[j], last[i], next[i]], [last[j], next[i], next[j]]]
      for (const t of quad) {
        const [a, b, c] = t.map((v) => at(w.p, v))
        if (dot(cross(sub(b, a), sub(c, a)), up[i]) <= 0) {
          throw new Error(`Carried on ${Number(distance.toPrecision(4))} mm the rim runs into itself where it bends inwards — take less, or smooth it first.`) // units-ok: an agent's answer, in mm
        }
        w.idx.push(...t)
      }
    }
    last = next
  }
  return last
}

// ---- trimmed to a curve, and joined to it --------------------------------------------

/** The mesh trimmed to a curve and a strip laid from there out to it. The
 *  curve's points, now the rim. */
function joinTo(
  w: Work,
  rim: BoundaryLoop,
  target: Vec3[],
  beside: Beside,
  edge: number,
  ends: [number, number] | null,
): number[] {
  const closed = ends === null
  const count = w.p.length / 3
  const ring: number[][] = Array.from({ length: count }, () => [])
  for (let t = 0; t < w.idx.length / 3; t++) for (let k = 0; k < 3; k++) ring[w.idx[t * 3 + k]].push(t)
  const whole = along(closed ? [...target, target[0]] : target)
  const seen = new Map<number, { u: number; s: number }>()
  const read = (v: number) => {
    let r = seen.get(v)
    if (!r) seen.set(v, (r = beside(at(w.p, v))))
    return r
  }
  // The triangles at a stretch's ends that the rest of the rim hangs on.
  const spare = new Set<number>()
  if (ends) {
    const i = rim.vertices.indexOf(ends[0])
    const j = rim.vertices.indexOf(ends[1])
    const n = rim.vertices.length
    const has = (t: number, v: number) => w.idx[t * 3] === v || w.idx[t * 3 + 1] === v || w.idx[t * 3 + 2] === v
    for (const [a, b] of [[rim.vertices[(i + n - 1) % n], ends[0]], [ends[1], rim.vertices[(j + 1) % n]]]) for (const t of ring[a]) if (has(t, b)) spare.add(t)
  }
  const past = (v: number) => {
    if (ends && (v === ends[0] || v === ends[1])) return false
    const { u, s } = read(v)
    return s > -0.5 * edge && (closed || (u > 0 && u < whole))
  }
  const gone = new Set<number>()
  const front = [...rim.vertices].filter(past)
  const reached = new Set(front)
  const near = new Set<number>(rim.vertices)
  while (front.length > 0) {
    const v = front.pop()!
    for (const t of ring[v]) {
      if (spare.has(t)) continue
      gone.add(t)
      for (let k = 0; k < 3; k++) {
        const u = w.idx[t * 3 + k]
        near.add(u)
        if (!reached.has(u) && past(u)) reached.add(u), front.push(u)
      }
    }
  }

  // ---- one clean rim left ------------------------------------------------------------
  let left: Uint32Array
  let main: BoundaryLoop | undefined
  for (let tries = 0; ; tries++) {
    left = Uint32Array.from(w.idx.filter((_, i) => !gone.has(Math.floor(i / 3))))
    const loops = boundaryLoops(left, count).loops.filter((l) => l.vertices.some((v) => near.has(v)))
    main = loops.sort((a, b) => b.vertices.length - a.vertices.length)[0]
    if (!main || tries > 20) throw new Error('Trimmed to the curve, nothing whole is left of the rim — the curve lies too far in, or the rim is too ragged; mesh.smooth or mesh.delete_marked first.')
    if (loops.length === 1) break
    // Bits hanging on by a point, or cut loose, go too.
    const sets = makeUnionFind(count)
    for (let t = 0; t < left.length; t += 3) {
      sets.union(left[t], left[t + 1])
      sets.union(left[t], left[t + 2])
    }
    const root = sets.find(main.vertices[0])
    const drop = new Set<number>()
    for (const l of loops.slice(1)) for (const v of l.vertices) if (sets.find(v) !== root || main.vertices.includes(v)) drop.add(sets.find(v) !== root ? sets.find(v) : v)
    if (drop.size === 0) throw new Error('A hole in the mesh lies beside the rim, in the way of the curve — close it first (mesh.fill_holes).')
    for (let t = 0; t < w.idx.length / 3; t++) {
      if (gone.has(t) || spare.has(t)) continue
      for (let k = 0; k < 3; k++) {
        const v = w.idx[t * 3 + k]
        if (!drop.has(v) && !(sets.find(v) !== root && drop.has(sets.find(v)))) continue
        gone.add(t)
        for (let j = 0; j < 3; j++) near.add(w.idx[t * 3 + j])
        break
      }
    }
  }

  // ---- the strip ----------------------------------------------------------------------
  const base = w.p.length / 3
  for (const q of target) {
    w.p.push(...q)
    w.n.push(...normalNear(w.n, main.vertices, w.p, q))
  }
  const curve = target.map((_, i) => base + i)
  const run = [0]
  for (let i = 1; i < target.length; i++) run.push(run[i - 1] + len(sub(target[i], target[i - 1])))
  let ids: number[]
  let flat: number[][]
  let shape: Vector2[]
  let turn: number
  if (closed) {
    // A ring: the way round it as the angle, the way out as the radius —
    // the way in, round a hole, whose curve the mesh lies outside of.
    const ragged = [...main.vertices]
    const deep = Math.max(...ragged.map((v) => -read(v).s))
    const r0 = Math.max(whole / (2 * Math.PI), beside.hole ? 0 : 1.5 * deep)
    const way = beside.hole ? -1 : 1
    const put = (u: number, s: number) => {
      const a = (way * 2 * Math.PI * u) / whole
      return new Vector2((r0 + way * s) * Math.cos(a), (r0 + way * s) * Math.sin(a))
    }
    const line = { ids: curve, at: run.map((u) => put(u, 0)) }
    const edgeOf = { ids: ragged, at: ragged.map((v) => put(read(v).u, read(v).s)) }
    const [outer, inner] = beside.hole ? [edgeOf, line] : [line, edgeOf]
    ids = [...outer.ids, ...inner.ids]
    shape = [...outer.at, ...inner.at]
    flat = ShapeUtils.triangulateShape(outer.at, [inner.at])
    turn = 1
  } else {
    const i = main.vertices.indexOf(ends![0])
    const j = main.vertices.indexOf(ends![1])
    if (i < 0 || j < 0) throw new Error('The rim comes apart at an end of the stretch — take the ends a few triangles further on.')
    const n = main.vertices.length
    const path = Array.from({ length: ((j - i + n) % n) + 1 }, (_, k) => main!.vertices[(i + k) % n])
    // The curve's own first and last points are the stretch's ends.
    const back = curve.slice(1, -1).reverse()
    ids = [...path, ...back]
    shape = [...path.map((v, k) => (k === 0 ? new Vector2(0, 0) : k === path.length - 1 ? new Vector2(whole, 0) : new Vector2(read(v).u, read(v).s))), ...back.map((v) => new Vector2(run[v - base], 0))]
    flat = ShapeUtils.triangulateShape(shape, [])
    turn = -1
  }
  w.idx = Array.from(left)
  const { kept } = w
  for (const t of gone) if (t < kept) w.kept--
  const area = (a: Vector2, b: Vector2, c: Vector2) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
  const ups = new Map(ids.map((v) => [v, at(w.n, v)]))
  const strip = flat.map(([a, b, c]) => (area(shape[a], shape[b], shape[c]) * turn >= 0 ? [a, b, c] : [a, c, b]).map((k) => ids[k]))
  /** How well shaped a triangle is, 1 for an even one — below zero turned over. */
  const quality = ([a, b, c]: number[]): number => {
    const [x, y, z] = [a, b, c].map((v) => at(w.p, v))
    const n = cross(sub(y, x), sub(z, x))
    const sides = dot(sub(y, x), sub(y, x)) + dot(sub(z, y), sub(z, y)) + dot(sub(x, z), sub(x, z))
    return (Math.sign(dot(n, ups.get(a)!)) * 2 * Math.sqrt(3) * len(n)) / (sides || 1)
  }
  evened(strip, quality, left, new Set(main.vertices))
  if (strip.some((t) => quality(t) <= 1e-6)) throw new Error('The strip out to the curve would fold over — the rim is too ragged there, or the surface too bent; mesh.smooth its surroundings first.')
  for (const t of strip) w.idx.push(...t)
  // Every edge of the ragged rim taken up, or the strip has a gap.
  const rims = boundaryLoops(Uint32Array.from(w.idx), w.p.length / 3).loops.filter((l) => l.vertices.some((v) => v >= base))
  if (rims.length !== 1) throw new Error('The strip out to the curve does not close up — the rim is too ragged there; mesh.smooth its surroundings first.')
  return curve
}

/** Edges of the strip turned wherever that makes the worse of its two
 *  triangles better: what triangulates the outline need not be well shaped,
 *  and where the surface bends, points in a line on it can come out turned
 *  over. */
function evened(strip: number[][], quality: (t: number[]) => number, mesh: Uint32Array, ragged: Set<number>): void {
  const key = (a: number, b: number) => (a < b ? `${a},${b}` : `${b},${a}`)
  const joined = new Set<string>()
  for (let i = 0; i < mesh.length; i++) {
    const a = mesh[i]
    const b = mesh[i % 3 === 2 ? i - 2 : i + 1]
    if (ragged.has(a) && ragged.has(b)) joined.add(key(a, b))
  }
  for (let pass = 0; pass < 50; pass++) {
    const on = new Map<string, number[]>()
    strip.forEach((t, i) => t.forEach((a, k) => {
      const e = key(a, t[(k + 1) % 3])
      on.set(e, [...(on.get(e) ?? []), i])
    }))
    const done = new Set<number>()
    let turned = false
    for (const [e, pair] of on) {
      if (pair.length !== 2 || pair.some((i) => done.has(i))) continue
      const [t, u] = pair.map((i) => strip[i])
      const k = t.findIndex((a, i) => key(a, t[(i + 1) % 3]) === e)
      const [a, b, c] = [t[k], t[(k + 1) % 3], t[(k + 2) % 3]]
      const d = u.find((v) => v !== a && v !== b)!
      if (c === d || on.has(key(c, d)) || joined.has(key(c, d))) continue
      const now = [[a, d, c], [b, c, d]]
      if (Math.min(...now.map(quality)) <= Math.min(quality(t), quality(u)) + 1e-9) continue
      strip[pair[0]] = now[0]
      strip[pair[1]] = now[1]
      pair.forEach((i) => done.add(i))
      // Now an edge there is: no other turned onto it before the next pass.
      on.set(key(c, d), [])
      turned = true
    }
    if (!turned) return
  }
}

function normalNear(normals: number[], among: Uint32Array, p: number[], q: Vec3): Vec3 {
  let best = Infinity
  let found: Vec3 = [0, 0, 1]
  for (const v of among) {
    const d = len(sub(at(p, v), q))
    if (d < best) (best = d), (found = at(normals, v))
  }
  return found
}
