// SPDX-License-Identifier: AGPL-3.0-only
// A run along a body's mesh told by the body's own edges. The mesh draws a
// straight edge by its two ends and a round by a few points of it: what a
// rim is lies in the edges, not in those points. Each edge whose two ends
// the run goes through, and which lies on the run between them, is that
// stretch of it exactly: its line, its arc, or a spline held to it all
// along. What runs over no edge — across a round face the rim was cut in —
// keeps its points. Pure numbers.

import type { Vec3 } from '../../../src/core/types'
import { add, addScaled, cross, dot, len, normalize, scale, sub } from '../../../src/core/vec'
import { type CurveShape, edgeSpline, shapeOf, sharpTurns } from './curveFit'
import { circleThrough } from './kernelMath'
import type { LoopPiece } from './kernelTypes'
import type { EdgeKind } from './topo'

/** An edge of a body, as its topology reads it. */
export interface BodyEdge {
  kind: EdgeKind
  mid: Vec3
  ends: readonly [Vec3, Vec3]
  /** The ways it leaves its start and comes into its end. */
  ways: readonly [Vec3, Vec3]
  radius?: number
  /** One neither straight nor round, sampled to a micron. */
  path?: ArrayLike<number>
}

/** The mesh's points are rounded to a tenth of a micron, and a line or a
 *  round goes through them to a few of those, mm. */
const ON_EDGE_MM = 1e-3
/** Two lines, or two arcs, that are one: their ends within this of it, mm. */
const ONE_MM = 1e-5
/** A freeform edge is known by chords of its own, a micron off it, mm. */
const ON_PATH_MM = 2e-3

const nearestOf = (p: Vec3, a: Vec3, b: Vec3) => {
  const d = sub(b, a)
  const f = Math.max(0, Math.min(1, dot(sub(p, a), d) / (dot(d, d) || 1)))
  return len(sub(p, addScaled(a, d, f)))
}
const pointsOf = (flat: ArrayLike<number>): Vec3[] => Array.from({ length: flat.length / 3 }, (_, i): Vec3 => [flat[i * 3], flat[i * 3 + 1], flat[i * 3 + 2]])

/** How far a point lies off an edge's line, circle or path. */
function offEdge(e: BodyEdge): (p: Vec3) => number {
  if (e.kind === 'line') return (p) => nearestOf(p, e.ends[0], e.ends[1])
  if (e.kind === 'circle') {
    const c = circleOf(e)
    if (!c) return () => Infinity
    return (p) => {
      const v = sub(p, c.center)
      const h = dot(v, c.axis)
      return Math.hypot(h, len(addScaled(v, c.axis, -h)) - c.radius)
    }
  }
  const path = pointsOf(e.path ?? [])
  return (p) => path.slice(1).reduce((least, q, i) => Math.min(least, nearestOf(p, path[i], q)), Infinity)
}

/** A round edge's circle: by its two ends and its middle, or — one that goes
 *  right round, its ends one point — by that, the middle and the way it
 *  leaves. */
function circleOf(e: BodyEdge): { center: Vec3; radius: number; axis: Vec3 } | null {
  const [a, b] = e.ends
  if (len(sub(a, b)) > ON_EDGE_MM) return circleThrough(a, e.mid, b)
  const axis = normalize(cross(e.ways[0], sub(e.mid, a)))
  return axis ? { center: scale(add(a, e.mid), 0.5), radius: len(sub(e.mid, a)) / 2, axis } : null
}

/** An edge found on the run: from point `from` to point `to` of it, on past
 *  the run's seam where `to` is beyond its last. */
interface Found {
  edge: BodyEdge
  from: number
  to: number
  back: boolean
}

/** The edges the run goes along. `sag`: how far the mesh's own sides stand
 *  off a round edge at most. */
function edgesOn(run: readonly Vec3[], closed: boolean, edges: readonly BodyEdge[], sag: number): Found[] {
  const n = closed ? run.length - 1 : run.length
  const at = (i: number) => run[closed ? i % n : i]
  const cell = (p: Vec3) => p.map((x) => Math.floor(x / ON_EDGE_MM))
  const cells = new Map<string, number[]>()
  for (let i = 0; i < n; i++) {
    const key = cell(run[i]).join()
    cells.set(key, [...(cells.get(key) ?? []), i])
  }
  const placesOf = (p: Vec3): number[] => {
    const [x, y, z] = cell(p)
    const out: number[] = []
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) out.push(...(cells.get([x + i, y + j, z + k].join()) ?? []).filter((q) => len(sub(run[q], p)) <= ON_EDGE_MM))
    return out
  }
  const found: Found[] = []
  for (const edge of edges) {
    const starts = placesOf(edge.ends[0])
    if (starts.length === 0) continue
    const ends = placesOf(edge.ends[1])
    const off = offEdge(edge)
    const within = edge.kind === 'other' ? ON_PATH_MM : ON_EDGE_MM
    const lies = (from: number, to: number) => {
      let near = Infinity
      for (let i = from; i < to; i++) {
        if (i > from && off(at(i)) > within) return false
        near = Math.min(near, nearestOf(edge.mid, at(i), at(i + 1)))
      }
      // Its middle lies on the run too: the line across a round shares its
      // ends with it.
      return near <= sag
    }
    for (const a of starts)
      for (const b of ends)
        for (const [from, to, back] of [[a, b, false], [b, a, true]] as const) {
          const until = to > from ? to : closed ? to + n : -1
          if (until > from && lies(from, until)) found.push({ edge, from, to: until, back })
        }
  }
  // Each step of the run is one edge's: the shortest stretch that has it.
  const taken = new Set<number>()
  return found
    .sort((a, b) => a.to - a.from - (b.to - b.from))
    .filter((f) => {
      const steps = Array.from({ length: f.to - f.from }, (_, i) => (f.from + i) % n)
      if (steps.some((s) => taken.has(s))) return false
      for (const s of steps) taken.add(s)
      return true
    })
    .sort((a, b) => a.from - b.from)
}

/** A line and the line after it, or an arc and the arc after it, as the one
 *  they are, where they are one. */
function asOne(a: LoopPiece, b: LoopPiece): LoopPiece | null {
  if (a.kind === 'line' && b.kind === 'line') return nearestOf(a.b, a.a, b.b) <= ONE_MM && len(sub(b.b, a.a)) > len(sub(a.b, a.a)) ? { kind: 'line', a: a.a, b: b.b } : null
  if (a.kind !== 'arc' || b.kind !== 'arc') return null
  const [c, d] = [circleThrough(a.a, a.m, a.b), circleThrough(b.a, b.m, b.b)]
  if (!c || !d || len(sub(c.center, d.center)) > ONE_MM || Math.abs(c.radius - d.radius) > ONE_MM || dot(c.axis, d.axis) < 1 - 1e-9) return null
  // Right round, the two are a circle.
  if (len(sub(a.a, b.b)) <= ON_EDGE_MM) return { kind: 'circle', center: c.center, normal: c.axis, radius: c.radius }
  return { kind: 'arc', a: a.a, m: a.b, b: b.b }
}

/** A run along a body's mesh as the lines, arcs and splines its edges are,
 *  and how far the points it was read by lie off them. */
export function shapeAlongEdges(run: readonly Vec3[], closed: boolean, edges: readonly BodyEdge[], tolerance: number, sag: number): CurveShape {
  const byPoints = (points: readonly Vec3[], round: boolean) => shapeOf(points, { closed: round, tolerance, cutAt: sharpTurns(points, round) })!
  const found = edgesOn(run, closed, edges, sag)
  if (found.length === 0) return byPoints(run, closed)
  const n = closed ? run.length - 1 : run.length
  const place = (i: number) => run[closed ? i % n : i]
  const pieces: LoopPiece[] = []
  let sq = 0
  let max = 0
  let count = 0
  const take = (s: CurveShape, points: number) => {
    pieces.push(...s.pieces)
    sq += s.rms * s.rms * points
    max = Math.max(max, s.max)
    count += points
  }
  const stretch = (from: number, to: number, a: Vec3, b: Vec3) => {
    if (to <= from) return
    take(byPoints([a, ...Array.from({ length: to - from - 1 }, (_, i) => place(from + 1 + i)), b], false), to - from + 1)
  }
  /** Where a stretch over no edge ends: on the edge beside it. */
  const startOf = (f: Found) => f.edge.ends[f.back ? 1 : 0]
  const endOf = (f: Found) => f.edge.ends[f.back ? 0 : 1]
  if (!closed && found[0].from > 0) stretch(0, found[0].from, run[0], startOf(found[0]))
  found.forEach((f, i) => {
    const { edge } = f
    const [a, b] = [startOf(f), endOf(f)]
    const points = f.to - f.from + 1
    const off = offEdge(edge)
    const offs = Array.from({ length: points }, (_, k) => off(place(f.from + k)))
    const read = { rms: Math.sqrt(offs.reduce((s, d) => s + d * d, 0) / points), max: Math.max(...offs), corners: 0 }
    const c = edge.kind === 'circle' ? circleOf(edge) : null
    if (edge.kind === 'line') take({ pieces: [{ kind: 'line', a, b }], ...read }, points)
    else if (c && len(sub(a, b)) <= ON_EDGE_MM) take({ pieces: [{ kind: 'circle', center: c.center, normal: f.back ? scale(c.axis, -1) : c.axis, radius: c.radius }], ...read }, points)
    else if (c) take({ pieces: [{ kind: 'arc', a, m: edge.mid, b }], ...read }, points)
    else {
      const path = pointsOf(edge.path!)
      const [start, end] = f.back ? [scale(edge.ways[1], -1), scale(edge.ways[0], -1)] : [edge.ways[0], edge.ways[1]]
      const made = edgeSpline([a, ...(f.back ? path.reverse() : path).slice(1, -1), b], tolerance, start, end)
      take({ ...made, max: Math.max(made.max, read.max) }, points)
    }
    const next = found[i + 1]
    if (next) stretch(f.to, next.from, b, startOf(next))
    else if (closed) stretch(f.to, found[0].from + n, b, startOf(found[0]))
    else stretch(f.to, run.length - 1, b, run[run.length - 1])
  })
  const joined: LoopPiece[] = []
  for (const p of pieces) {
    const one = joined.length > 0 ? asOne(joined[joined.length - 1], p) : null
    if (one) joined[joined.length - 1] = one
    else joined.push(p)
  }
  if (closed && joined.length > 1) {
    const one = asOne(joined[joined.length - 1], joined[0])
    if (one && one.kind !== 'circle') joined.splice(0, joined.length, one, ...joined.slice(1, -1))
    else if (one) joined.splice(0, joined.length, one)
  }
  return { pieces: joined, rms: Math.sqrt(sq / count), max, corners: 0 }
}
