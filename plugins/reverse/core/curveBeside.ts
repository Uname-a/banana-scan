// SPDX-License-Identifier: AGPL-3.0-only
// A curve carried sideways along the surface it lies on. Each stretch of it
// between two corners is walked over by itself, square to it and on the
// ground all the way. At a corner the two beside it are made to meet, as a
// wall along a sketch's lines is (thinWall.ts): on the inside each is cut
// back to where they cross, on the outside each is run on to there — or,
// at a corner so sharp that this lies far off, rounded about the corner.

import type { Vec3 } from '../../../src/core/types'
import { add, addScaled, cross, dot, len, normalize, scale, sub } from '../../../src/core/vec'
import { type CurveGround, groundAt } from './curveScan'
import { type CurveShape, lengthsAlong, shapeOf } from './curveFit'
import type { LoopPiece } from './kernelTypes'
import type { PathCurve } from './pathPlanes'
import { checkTime } from './timeLimit'

const r3 = (x: number) => Math.round(x * 1000) / 1000 || 0
const atWords = (p: Vec3) => `(${p.map(r3).join(', ')})`

/** Two pieces meeting at more than this turn a corner, degrees. */
const CORNER_DEG = 2
/** A corner's outside runs on to a point no further than this many times the
 *  distance away; past it, it is rounded. */
const MITRE = 4
/** A corner's round is walked every this many degrees. */
const FAN_DEG = 5
/** The way a walk begins at a stretch's end is read this far inside it, mm:
 *  at the very corner of a body the surface faces three ways. */
const INSIDE_MM = 0.01
/** A place ahead this share of a step off a body is past an edge of it. */
const PAST_SHARE = 0.1
/** A scan's normals are read over a few of its triangles, and turn over an
 *  edge by degrees: its walk goes on over one by itself. It has lost the scan
 *  where a step gets it no further than this share of one, or this many
 *  in a row hang off the scan by that share. */
const STUCK_SHARE = 0.25
const DRIFT_SHARE = 0.3
const MOST_DRIFT = 8
/** Two runs that come within a distance of one another cross within this many
 *  times it further on, both ways together. */
const CROSSING_REACH = 8
/** The most edges of the surface one place is carried over. */
const MOST_FOLDS = 12

/** A way turned as the one normal is turned onto the other. */
function turnedOver(d: Vec3, from: Vec3, to: Vec3): Vec3 | null {
  const axis = normalize(cross(from, to))
  if (!axis) return null
  const c = Math.max(-1, Math.min(1, dot(from, to)))
  const s = Math.sqrt(1 - c * c)
  return normalize(add(add(scale(d, c), scale(cross(axis, d), s)), scale(axis, dot(axis, d) * (1 - c))))
}

/** How the ground faces beyond an edge of it, reached along `d` where it
 *  faced `normal`: looked for over and under the edge. */
function beyondEdge(g: CurveGround, p: Vec3, d: Vec3, normal: Vec3, h: number): Vec3 | null {
  let best: { normal: Vec3; off: number } | null = null
  for (let deg = 10; deg <= 170; deg += 10)
    for (const side of [-1, 1]) {
      const a = (deg * Math.PI) / 180
      const way = add(scale(d, Math.cos(a)), scale(normal, side * Math.sin(a)))
      const there = groundAt(g, addScaled(p, way, h))
      if (dot(sub(there.point, p), way) < 0.5 * h || dot(there.normal, normal) > 0.999) continue
      if (!best || there.distance < best.off) best = { normal: there.normal, off: there.distance }
    }
  return best && best.off < 0.2 * h ? best.normal : null
}

/** A place walked `far` over the ground from `from`, leaving along `way`,
 *  on over the edges of the surface as a string laid on it goes. The way it
 *  has come and how far off that length it may be, or how far the surface
 *  went. */
function walked(g: CurveGround, from: { point: Vec3; normal: Vec3 }, way: Vec3, far: number, h: number): { way: Vec3[]; off: number } | { ended: number } {
  let p = from.point
  let normal = from.normal
  let d = way
  let left = far
  let folds = 0
  let drift = 0
  let off = 0
  const out = [p]
  while (left > 1e-9 * far) {
    const step = Math.min(h, left)
    let there = groundAt(g, addScaled(p, d, step))
    if (g.exact && there.distance > PAST_SHARE * step) {
      // Past an edge: to the edge, and on over it the way the next face runs.
      if (++folds > MOST_FOLDS) return { ended: far - left }
      let [on, off] = [0, step]
      for (let i = 0; i < 16; i++) {
        const mid = (on + off) / 2
        if (groundAt(g, addScaled(p, d, mid)).distance > 0.002 * step) off = mid
        else on = mid
      }
      there = groundAt(g, addScaled(p, d, on))
      const next = beyondEdge(g, there.point, d, normal, Math.min(h, Math.max(0.2 * h, 1e-3)))
      const over = next ? turnedOver(d, normal, next) : null
      if (!next || !over) return { ended: far - left + on }
      p = there.point
      left -= on
      ;[normal, d] = [next, over]
      out.push(p)
      continue
    }
    const moved = len(sub(there.point, p))
    // The last hair of the way is less than a scan's scatter, and no sign.
    const tells = !g.exact && step > 0.2 * h
    drift = tells && there.distance > DRIFT_SHARE * step ? drift + 1 : 0
    if (tells && (moved < STUCK_SHARE * step || drift > MOST_DRIFT)) return { ended: far - left }
    p = there.point
    // A scan's scatter lengthens no walk; what an edge cut short does.
    const fold = !g.exact && (moved < 0.95 * step || dot(there.normal, normal) < FOLD_COS)
    const over = fold ? overFold(g, out[out.length - 1], p) : null
    const gone = over ? over.gone : g.exact ? moved : step
    if (over) off += over.off
    d = turnedOver(d, normal, there.normal) ?? d
    normal = there.normal
    left -= Math.max(gone, 0.05 * step)
    out.push(p)
  }
  return { way: out, off }
}

/** A scan taken by its triangles as they stand, as a body's mesh is: where it
 *  has a sharp edge and large triangles beside it, how it faces read over a
 *  few of them is neither side's, and leads off it. */
const byFacets = (g: CurveGround): CurveGround => ({ ...g, exact: true })

/** On a scan, a step past which the surface has turned by more than this
 *  went over an edge, and is measured along its triangles; degrees, and how
 *  finely. */
const FOLD_DEG = 8
const FOLD_COS = Math.cos((FOLD_DEG * Math.PI) / 180)
const FOLD_PARTS = 8

/** How far a step over an edge of a scan went along its triangles: over the
 *  edge between two of them and not across it, as a string laid there does.
 *  And how far off that may be: what it says measured half as finely. */
function overFold(g: CurveGround, a: Vec3, b: Vec3): { gone: number; off: number } {
  const fine = overParts(g, a, b, FOLD_PARTS)
  return { gone: fine, off: Math.abs(fine - overParts(g, a, b, FOLD_PARTS / 2)) }
}

function overParts(g: CurveGround, a: Vec3, b: Vec3, parts: number): number {
  const f = byFacets(g)
  let gone = 0
  let last = groundAt(f, a)
  for (let k = 1; k <= parts; k++) {
    const next = groundAt(f, addScaled(a, sub(b, a), k / parts))
    const c = sub(next.point, last.point)
    const l = len(c)
    if (l > 1e-9) {
      const [p, q] = [last.normal, next.normal].map((n) => Math.asin(Math.min(1, Math.abs(dot(c, n)) / l)))
      gone += p + q > 1e-3 ? (l * (Math.sin(p) + Math.sin(q))) / Math.sin(p + q) : l
      last = next
    }
  }
  return gone
}

/** Walked from a place on the ground, the scan's own way or its triangles'. */
function walkedOn(g: CurveGround, from: Vec3, way: Vec3, far: number, h: number): { way: Vec3[]; off: number } | { ended: number } {
  const come = walked(g, groundAt(g, from), way, far, h)
  return 'ended' in come && !g.exact ? walked(byFacets(g), groundAt(byFacets(g), from), way, far, stepOf(byFacets(g), far)) : come
}

/** The step a walk of that length takes. */
const stepOf = (g: CurveGround, far: number) => far / Math.max(4, Math.min(400, Math.ceil(far / Math.max(g.exact ? far / 64 : g.paths.edge, 1e-3))))

/** A place of the curve carried sideways, and how far off the distance it
 *  came: to its left seen from outside, to its right for `way` -1. `inside`: how far on along the curve the surface is
 *  read. */
function besideOne(g: CurveGround, p: Vec3, tangent: Vec3, far: number, way: 1 | -1, h: number, inside = 0): { at: Vec3; off: number } | string {
  const start = groundAt(g, addScaled(p, tangent, inside))
  const d = normalize(scale(cross(start.normal, tangent), way))
  if (!d) return `The curve stands square to the surface at ${atWords(p)}: it has no side to be offset to.`
  const come = walked(g, start, d, far, h)
  if ('ended' in come && !g.exact) return besideOne(byFacets(g), p, tangent, far, way, stepOf(byFacets(g), far), inside)
  if ('ended' in come) return `The surface ends ${r3(come.ended)} mm from the curve at ${atWords(p)}: there is nothing to carry it on over.` // units-ok: build message, also the agent's answer
  return { at: addScaled(come.way[come.way.length - 1], tangent, -inside), off: come.off }
}

/** One stretch between two corners, or the whole of a curve with none. */
interface Stretch {
  points: Vec3[]
  ways: Vec3[]
  /** Where its pieces meet, by index. */
  joints: number[]
}

const turnOf = (a: Vec3, b: Vec3) => (Math.acos(Math.max(-1, Math.min(1, dot(a, b)))) * 180) / Math.PI

function stretchesOf(path: PathCurve, count: number): { stretches: Stretch[]; round: boolean } {
  const total = path.spans.reduce((s, x) => s + x.length, 0)
  const read = path.spans.map((x) => {
    const n = Math.max(8, Math.ceil((count * x.length) / total))
    return Array.from({ length: n + 1 }, (_, i) => x.at((x.length * i) / n))
  })
  const corner = (i: number) => {
    const next = read[(i + 1) % read.length]
    return turnOf(read[i][read[i].length - 1].tangent, next[0].tangent) > CORNER_DEG
  }
  const last = read.length - 1
  const first = path.closed ? read.findIndex((_, i) => corner((i + last) % read.length)) : 0
  const round = path.closed && first < 0
  const out: Stretch[] = []
  for (let k = 0; k < read.length; k++) {
    const i = (Math.max(0, first) + k) % read.length
    const own = read[i]
    if (k === 0 || corner((i + last) % read.length)) out.push({ points: own.map((x) => x.point), ways: own.map((x) => x.tangent), joints: [] })
    else {
      const s = out[out.length - 1]
      s.joints.push(s.points.length - 1)
      s.points.push(...own.slice(1).map((x) => x.point))
      s.ways.push(...own.slice(1).map((x) => x.tangent))
    }
  }
  return { stretches: out, round }
}

/** Where two runs cross: how far along each, by step and share of it, the
 *  crossing nearest the end of the one and the start of the other. Two on a
 *  scan pass one another by a hair: they cross where they come nearest, and
 *  not where they first come `within`. */
function crossingOf(a: readonly Vec3[], b: readonly Vec3[], within: number, same: boolean): { a: number; b: number; at: Vec3 } | null {
  const la = lengthsAlong(a)
  const lb = lengthsAlong(b)
  const near: { a: number; b: number; at: Vec3; cost: number; off: number }[] = []
  let first = Infinity
  for (let i = a.length - 2; i >= 0; i--)
    for (let j = 0; j + 1 < b.length; j++) {
      if (same && j + 1 >= i) break
      const cost = la[la.length - 1] - la[i + 1] + lb[j]
      if (cost >= first + CROSSING_REACH * within) break
      const c = nearestOfTwo(a[i], a[i + 1], b[j], b[j + 1])
      if (c.off > within) continue
      near.push({ a: i + c.s, b: j + c.t, at: c.at, cost, off: c.off })
      first = Math.min(first, cost)
    }
  return near.filter((x) => x.cost <= first + CROSSING_REACH * within).reduce<(typeof near)[number] | null>((a, x) => (!a || x.off < a.off || (x.off === a.off && x.cost < a.cost) ? x : a), null)
}

/** Where two steps come nearest, by their shares. */
function nearestOfTwo(p: Vec3, p1: Vec3, q: Vec3, q1: Vec3): { s: number; t: number; off: number; at: Vec3 } {
  const [u, v, w] = [sub(p1, p), sub(q1, q), sub(p, q)]
  const [a, b, c, d, e] = [dot(u, u), dot(u, v), dot(v, v), dot(u, w), dot(v, w)]
  const den = a * c - b * b
  const hold = (x: number) => Math.max(0, Math.min(1, x))
  let s = den > 1e-12 * a * c ? hold((b * e - c * d) / den) : 0
  const t = hold(c > 0 ? (b * s + e) / c : 0)
  s = hold(a > 0 ? (b * t - d) / a : 0)
  const [x, y] = [addScaled(p, u, s), addScaled(q, v, t)]
  return { s, t, off: len(sub(x, y)), at: scale(add(x, y), 0.5) }
}

/** What runs beside a curve, ready to be made a curve of: a run for each
 *  stretch between corners, end to end, with where the pieces met in it. */
function runsBeside(g: CurveGround, path: PathCurve, count: number, distance: number): { run: Vec3[]; joints: number[]; off: number }[] | string {
  const way = distance < 0 ? -1 : 1
  const far = Math.abs(distance)
  const h = stepOf(g, far)
  const { stretches, round } = stretchesOf(path, count)
  const made: { run: Vec3[]; joints: number[]; offs: number[] }[] = []
  // units-ok: build message, also the agent's answer
  const offset = `Offset ${r3(far)} mm`
  for (const s of stretches) {
    const out: Vec3[] = []
    const offs: number[] = []
    const last = s.points.length - 1
    for (let i = 0; i <= last; i++) {
      checkTime()
      const inside = round ? 0 : i === 0 ? Math.min(INSIDE_MM, len(sub(s.points[1], s.points[0])) / 4) : i === last ? -Math.min(INSIDE_MM, len(sub(s.points[last], s.points[last - 1])) / 4) : 0
      const p = besideOne(g, s.points[i], s.ways[i], far, way, h, inside)
      if (typeof p === 'string') return p
      out.push(p.at)
      offs.push(p.off)
    }
    for (let i = 1; i < out.length; i++) {
      const went = sub(out[i], out[i - 1])
      if (len(went) > 1e-9 && dot(went, s.ways[i]) < 0 && dot(went, s.ways[i - 1]) < 0) return `${offset} the curve folds over itself near ${atWords(s.points[i])}, where it bends tighter than that: a smaller distance, or the other side.`
    }
    made.push({ run: out, joints: s.joints, offs })
  }
  if (round) return made.map(({ run, joints, offs }) => ({ run, joints, off: Math.max(...offs) }))
  const within = g.exact ? Math.max(0.01, 0.01 * far) : Math.max(0.5 * g.paths.edge, 0.02 * far)
  /** What is cut off the start and the end of each run, by index and share. */
  const from = made.map(() => 0)
  const to = made.map((m) => m.run.length - 1)
  const begins = made.map((m) => m.run[0])
  const ends = made.map((m) => m.run[m.run.length - 1])
  const fans: (Vec3[] | null)[] = made.map(() => null)
  const more = made.map(() => ({ before: [] as Vec3[], after: [] as Vec3[] }))
  for (let i = 0; i < (path.closed ? made.length : made.length - 1); i++) {
    const j = (i + 1) % made.length
    const [a, b] = [stretches[i], stretches[j]]
    const c = a.points[a.points.length - 1]
    const [into, out] = [a.ways[a.ways.length - 1], b.ways[0]]
    const [p, q] = [made[i].run[made[i].run.length - 1], made[j].run[0]]
    if (len(sub(p, q)) <= within / 10) {
      ends[i] = begins[j] = scale(add(p, q), 0.5)
      continue
    }
    const turn = turnOf(into, out)
    const near = groundAt(g, addScaled(c, into, -INSIDE_MM))
    const turns = dot(cross(into, out), near.normal)
    if (turns * way > 0) {
      const x = crossingOf(made[i].run, made[j].run, within, i === j)
      if (!x) return `${offset} the two sides at the corner at ${atWords(c)} do not reach one another: one of them is shorter than that takes away. A smaller distance, or the other side.`
      to[i] = x.a
      from[j] = x.b
      ends[i] = begins[j] = x.at
      continue
    }
    if (1 / Math.cos((turn * Math.PI) / 360) <= MITRE) {
      // Each run on, a little past where on a flat they would meet.
      const on = 1.2 * far * Math.tan((turn * Math.PI) / 360) + 2 * h
      const [one, two] = [walkedOn(g, p, into, on, h), walkedOn(g, q, scale(out, -1), on, h)].map((x) => ('ended' in x ? x : x.way))
      const x = 'ended' in one || 'ended' in two ? null : crossingOf([...one].reverse(), two, within, false)
      if (!x && len(sub(p, q)) <= 2 * within) {
        // Carried over an edge of the ground they come out as good as one.
        ends[i] = begins[j] = scale(add(p, q), 0.5)
        continue
      }
      if (!x || 'ended' in one || 'ended' in two) return `${offset} the two sides at the corner at ${atWords(c)} do not meet on ${g.name.toLowerCase() === 'the scan' ? 'the scan' : g.name}: the surface ends, or bends away, before they do. A smaller distance, or the other side.`
      const k = one.length - 1 - x.a
      more[i].after = one.slice(1, Math.floor(k) + 1)
      more[j].before = two.slice(1, Math.floor(x.b) + 1).reverse()
      ends[i] = begins[j] = x.at
      continue
    }
    // Rounded about the corner, from the one to the other.
    const start = normalize(scale(cross(near.normal, into), way))
    const steps = Math.ceil(turn / FAN_DEG)
    const fan: Vec3[] = [p]
    for (let s = 1; s < steps && start; s++) {
      const angle = ((turn * Math.PI) / 180) * (s / steps) * (turns < 0 ? -1 : 1)
      const d = add(scale(start, Math.cos(angle)), scale(cross(near.normal, start), Math.sin(angle)))
      const come = walked(g, { point: c, normal: near.normal }, d, far, h)
      if ('ended' in come) return `The surface ends ${r3(come.ended)} mm from the corner at ${atWords(c)}: there is nothing to carry the curve round it over.` // units-ok: build message, also the agent's answer
      fan.push(come.way[come.way.length - 1])
    }
    fans[i] = [...fan, q]
  }
  const out: { run: Vec3[]; joints: number[]; off: number }[] = []
  for (const [i, m] of made.entries()) {
    if (!(to[i] > from[i] + 1e-6)) return `${offset} nothing is left of the side between ${atWords(stretches[i].points[0])} and ${atWords(stretches[i].points[stretches[i].points.length - 1])}: the corners at its two ends take more than its length. A smaller distance, or the other side.`
    const kept = m.run.map((p, k) => ({ p, k })).filter(({ k }) => k > from[i] + 1e-6 && k < to[i] - 1e-6)
    const before = from[i] > 0 ? [] : [...more[i].before, ...(more[i].before.length > 0 || len(sub(begins[i], m.run[0])) > 1e-9 ? [m.run[0]] : [])]
    const after = to[i] < m.run.length - 1 ? [] : [...(more[i].after.length > 0 || len(sub(ends[i], m.run[m.run.length - 1])) > 1e-9 ? [m.run[m.run.length - 1]] : []), ...more[i].after]
    const run = [begins[i], ...before, ...kept.map((x) => x.p), ...after, ends[i]]
    const lead = 1 + before.length
    out.push({ run, joints: m.joints.map((j) => lead + kept.findIndex((x) => x.k === j)).filter((j) => j >= lead), off: Math.max(0, ...kept.map(({ k }) => m.offs[k])) })
    if (fans[i]) out.push({ run: fans[i]!, joints: [], off: 0 })
  }
  return out
}

/** Where a run comes across itself, away from where it is one with itself. */
function crossesItself(run: readonly Vec3[], closed: boolean, within: number): Vec3 | null {
  const at = lengthsAlong(run)
  const total = at[at.length - 1]
  const n = run.length - 1
  for (let i = 0; i < n; i++)
    for (let j = i + 2; j < n; j++) {
      const apart = at[j] - at[i + 1]
      if (Math.min(apart, closed ? total - at[j + 1] + at[i] : Infinity) <= 4 * within) continue
      const c = nearestOfTwo(run[i], run[i + 1], run[j], run[j + 1])
      // Across, not beside: two that come near one another run on apart.
      if (c.off <= within && c.s > 0 && c.s < 1 && c.t > 0 && c.t < 1) return c.at
    }
  return null
}

/** The curve `distance` beside another along the ground — to its left seen
 *  from outside, to its right for a distance below zero — a corner of it a
 *  corner still; or why there is none. `count`: the places it is read at. */
export function curveBeside(g: CurveGround, path: PathCurve, distance: number, count: number, tolerance: number, smooth: boolean): CurveShape | string {
  const runs = runsBeside(g, path, count, distance)
  if (typeof runs === 'string') return runs
  const whole = runs.flatMap((r, i) => (i === 0 ? r.run : r.run.slice(1)))
  const hit = crossesItself(whole, path.closed, g.exact ? 1e-3 : 0.1 * g.paths.edge)
  // units-ok: build message, also the agent's answer
  /** How far off the distance it came: no curve through the places is truer. */
  const off = Math.max(...runs.map((r) => r.off))
  // units-ok: build message, also the agent's answer
  if (hit) return `Offset ${r3(Math.abs(distance))} mm the curve comes across itself at ${atWords(hit)}: a smaller distance, or the other side.`
  const nothing = 'What was found is a point, not a curve.'
  if (smooth) {
    const shape = shapeOf(whole, { closed: path.closed, tolerance })
    return shape ? { ...shape, max: Math.max(shape.max, off) } : nothing
  }
  const round = path.closed && runs.length === 1 && len(sub(runs[0].run[0], runs[0].run[runs[0].run.length - 1])) <= 1e-6
  const pieces: LoopPiece[] = []
  let sq = 0
  let count2 = 0
  let max = 0
  for (const r of runs) {
    // Beside a line and an arc run a line and an arc, where the ground lets
    // them; the stretch is one spline where it does not.
    const bounds = [0, ...r.joints.filter((j) => j > 0 && j < r.run.length - 1), r.run.length - 1]
    const parts = bounds.length > 2 ? bounds.slice(1).map((b, i) => shapeOf(r.run.slice(bounds[i], b + 1), { tolerance })) : []
    const plain = parts.length > 0 && parts.every((x) => x !== null && x.pieces.every((p) => p.kind !== 'spline'))
    for (const s of plain ? parts : [shapeOf(r.run, { closed: round, tolerance })]) {
      if (!s) continue
      pieces.push(...s.pieces)
      sq += s.rms * s.rms * r.run.length
      count2 += r.run.length
      max = Math.max(max, s.max)
    }
  }
  return pieces.length > 0 ? { pieces, rms: Math.sqrt(sq / count2), max: Math.max(max, off), corners: runs.length } : nothing
}
