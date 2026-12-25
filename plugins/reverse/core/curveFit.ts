// SPDX-License-Identifier: AGPL-3.0-only
// The curve a run of points in 3D is: lines, arcs and splines end to end, as
// a sweep's path takes them. A run read off a scan — along a crease, round a
// region, down a tube — carries the scan's scatter, so what is fitted is held
// to that scatter and not to every point: a straight stretch comes out a
// line, a round one an arc or a circle, anything else a cubic B-spline of as
// few spans as follow it. Where the run turns sharply it is cut, so that a
// corner stays one. Points given by hand are gone through instead
// (curveThrough). Pure numbers.

import { circleFromPoints } from '../../../src/core/fit/circle'
import { solveLinear } from '../../../src/core/fit/linalg'
import type { Vec3 } from '../../../src/core/types'
import { add, addScaled, cross, dot, len, normalize, scale, sub } from '../../../src/core/vec'
import type { LoopPiece } from './kernelTypes'
import { fitCurve, type CurveFit } from './networkCurve'
import { DEGREE } from './networkSpline'
import { bezierChainToBSpline } from './sketchSpline'

type SplinePiece = Extract<LoopPiece, { kind: 'spline' }>

/** Points nearer than this are one point, mm. */
const SAME_MM = 1e-6
/** A run turning by this much or more within a window is cut there, degrees. */
export const CORNER_DEG = 40
/** A corner comes within this many of the points' spacings of where its two
 *  sides meet, as one worn by a scan does: a turn that stays further off is
 *  a round, and stays one. */
const WORN_STEPS = 1
/** The window a corner is looked for over: this many of the points' own
 *  spacings either side. */
const CORNER_STEPS = 6
/** A turn between two chords of a body's own drawing that is a corner. */
const SHARP_DEG = 25
/** The most spans a fitted stretch takes. */
const MAX_SPANS = 96
/** A stretch is held to this many times the scatter read off it. */
const SCATTERS = 3
/** The RMS of a scatter square to a run by the middle one of its offsets. */
const MIDDLE_TO_RMS = 1.2
/** A round is taken as one only where it turns by this much, degrees: a
 *  hair of an arc is a line, or a spline's business. */
const MIN_ARC_DEG = 3

const distinct = (points: readonly Vec3[]): Vec3[] => {
  const out: Vec3[] = []
  for (const p of points) if (out.length === 0 || len(sub(p, out[out.length - 1])) > SAME_MM) out.push(p)
  return out
}

/** The arc length at each point. */
export function lengthsAlong(points: readonly Vec3[]): Float64Array {
  const at = new Float64Array(points.length)
  for (let i = 1; i < points.length; i++) at[i] = at[i - 1] + len(sub(points[i], points[i - 1]))
  return at
}

/**
 * The smooth curve through every point in order: a cubic spline whose
 * curvature runs on through each of them, by the chords between them. Two
 * points are a line. `closed` goes on from the last back to the first,
 * smoothly. Null where the points are all one.
 */
export function curveThrough(given: readonly Vec3[], closed = false): LoopPiece | null {
  const points = distinct(given)
  if (closed && points.length > 2 && len(sub(points[0], points[points.length - 1])) <= SAME_MM) points.pop()
  const n = points.length
  if (n < 2) return null
  if (n === 2) return { kind: 'line', a: points[0], b: points[1] }
  const spans = closed ? n : n - 1
  const at = (i: number) => points[((i % n) + n) % n]
  const h = Array.from({ length: spans }, (_, i) => len(sub(at(i + 1), at(i))))
  const d = Array.from({ length: spans }, (_, i) => scale(sub(at(i + 1), at(i)), 1 / h[i]))
  // The way it runs through each point, from the curvature being the same
  // on both sides of it; an open end's first span has no change of it.
  const a = new Float64Array(n * n)
  const rhs = [0, 1, 2].map(() => new Float64Array(n))
  for (let i = 0; i < n; i++) {
    if (!closed && (i === 0 || i === n - 1)) {
      const j = i === 0 ? 1 : n - 2
      a[i * n + i] = 1
      a[i * n + j] = 1
      const chord = d[i === 0 ? 0 : spans - 1]
      for (let c = 0; c < 3; c++) rhs[c][i] = 2 * chord[c]
      continue
    }
    const before = (i - 1 + spans) % spans
    const here = i % spans
    a[i * n + ((i - 1 + n) % n)] += h[here]
    a[i * n + i] += 2 * (h[before] + h[here])
    a[i * n + ((i + 1) % n)] += h[before]
    for (let c = 0; c < 3; c++) rhs[c][i] = 3 * (h[here] * d[before][c] + h[before] * d[here][c])
  }
  const m = rhs.map((b) => solveLinear(n, Float64Array.from(a), b))
  if (m.some((x) => !x)) return null
  const slope = (i: number): Vec3 => [m[0]![((i % n) + n) % n], m[1]![((i % n) + n) % n], m[2]![((i % n) + n) % n]]
  const beziers = Array.from({ length: spans }, (_, i) => [at(i), addScaled(at(i), slope(i), h[i] / 3), addScaled(at(i + 1), slope(i + 1), -h[i] / 3), at(i + 1)])
  const s = bezierChainToBSpline(beziers, h)
  return { kind: 'spline', poles: s.poles as Vec3[], knots: s.knots, mults: s.mults }
}

const pieceOfFit = (fit: CurveFit): SplinePiece => {
  const poles: Vec3[] = []
  for (let i = 0; i < fit.poles.length; i += 3) poles.push([fit.poles[i], fit.poles[i + 1], fit.poles[i + 2]])
  const knots = Array.from({ length: fit.spans + 1 }, (_, i) => i / fit.spans)
  return { kind: 'spline', poles, knots, mults: knots.map((_, i) => (i === 0 || i === fit.spans ? DEGREE + 1 : 1)) }
}

/** What a run of points comes to. */
export interface CurveShape {
  pieces: LoopPiece[]
  /** The points' distances from it, mm. */
  rms: number
  max: number
  /** How many corners the run was cut at. */
  corners: number
}

interface Piece {
  piece: LoopPiece
  sq: number
  max: number
  count: number
}

/** How far the points lie off a line, an arc or a circle. */
function offPiece(points: readonly Vec3[], off: (p: Vec3) => number): { sq: number; max: number } {
  let sq = 0
  let max = 0
  for (const p of points) {
    const x = off(p)
    sq += x * x
    if (x > max) max = x
  }
  return { sq, max }
}

/** The line through a stretch's ends, where every point lies within
 *  `tolerance` of it. */
function lineOf(points: readonly Vec3[], tolerance: number): Piece | null {
  const [a, b] = [points[0], points[points.length - 1]]
  const d = normalize(sub(b, a))
  if (!d) return null
  const off = offPiece(points, (p) => len(sub(sub(p, a), scale(d, dot(sub(p, a), d)))))
  return off.max <= tolerance ? { piece: { kind: 'line', a, b }, ...off, count: points.length } : null
}

/** The arc from a stretch's one end to the other, or the circle it goes
 *  right round, where every point lies within `tolerance` of it. */
function roundOf(points: readonly Vec3[], closed: boolean, tolerance: number): Piece | null {
  if (points.length < 5) return null
  let fit: ReturnType<typeof circleFromPoints>
  try {
    fit = circleFromPoints([...points])
  } catch {
    return null
  }
  const normal = normalize(fit.normal)
  if (!normal || !(fit.radius > 0) || !Number.isFinite(fit.radius)) return null
  const offCircle = (center: Vec3, axis: Vec3, r: number) => (p: Vec3) => {
    const v = sub(p, center)
    const h = dot(v, axis)
    return Math.hypot(h, len(addScaled(v, axis, -h)) - r)
  }
  if (closed) {
    const off = offPiece(points, offCircle(fit.center, normal, fit.radius))
    return off.max <= tolerance ? { piece: { kind: 'circle', center: fit.center, normal, radius: fit.radius }, ...off, count: points.length } : null
  }
  const [a, b] = [points[0], points[points.length - 1]]
  // The middle of the way round, on the circle fitted; the arc through it
  // and the two ends is the piece, and what is held to the points.
  const at = lengthsAlong(points)
  const half = at[points.length - 1] / 2
  let i = 0
  while (i < points.length - 1 && at[i] < half) i++
  const v = sub(points[i], fit.center)
  const out = normalize(addScaled(v, normal, -dot(v, normal)))
  if (!out) return null
  const m = addScaled(fit.center, out, fit.radius)
  const n = cross(sub(m, a), sub(b, a))
  const nn = dot(n, n)
  if (!(nn > 1e-18)) return null
  const ab = sub(m, a)
  const ac = sub(b, a)
  const center = add(a, scale(add(scale(cross(n, ab), dot(ac, ac)), scale(cross(ac, n), dot(ab, ab))), 1 / (2 * nn)))
  const r = len(sub(a, center))
  if ((at[points.length - 1] / r) * (180 / Math.PI) < MIN_ARC_DEG) return null
  const off = offPiece(points, offCircle(center, normalize(n)!, r))
  return off.max <= tolerance ? { piece: { kind: 'arc', a, m, b }, ...off, count: points.length } : null
}

/** The spline of as few spans as follow the stretch. */
function splineOf(points: readonly Vec3[], closed: boolean, tolerance: number, most: number): Piece {
  const flat = new Float32Array(points.length * 3)
  points.forEach((p, i) => flat.set(p, i * 3))
  const at = lengthsAlong(points)
  const trace = { points: flat, at, length: at[at.length - 1] }
  const fitted = (spans: number): CurveFit => {
    const free = fitCurve(trace, spans)
    if (!closed) return free
    // Closed: it leaves its seam the way it comes into it.
    const n = free.poles.length
    const out = (i: number, j: number): Vec3 => [free.poles[j] - free.poles[i], free.poles[j + 1] - free.poles[i + 1], free.poles[j + 2] - free.poles[i + 2]]
    const one = normalize(out(0, 3))
    const two = normalize(out(n - 6, n - 3))
    const way = one && two ? normalize(add(one, two)) : null
    return way ? fitCurve(trace, spans, { startTangent: way, endTangent: way }) : free
  }
  let best = fitted(2)
  for (let spans = 3; spans <= most && best.max > tolerance; spans = Math.max(spans + 1, Math.round(spans * 1.4))) {
    const next = fitted(spans)
    if (next.max < best.max) best = next
  }
  const piece = pieceOfFit(best)
  // The very ends given, not the ends as single floats.
  piece.poles[0] = points[0]
  piece.poles[piece.poles.length - 1] = closed ? points[0] : points[points.length - 1]
  return { piece, sq: best.rms * best.rms * points.length, max: best.max, count: points.length }
}

/** The scatter of a run about the smooth course of it: how far each point
 *  lies off the cubic through the two before and the two after it, the
 *  middle one of them all — so that a corner, or a bend's end, is no
 *  scatter — set right for the scatter of those four. */
export function scatterOf(points: readonly Vec3[]): number {
  if (points.length < 12) return 0
  const at = lengthsAlong(points)
  const offs: number[] = []
  for (let i = 2; i + 2 < points.length; i++) {
    const near = [i - 2, i - 1, i + 1, i + 2]
    let sq = 1
    let guess: Vec3 = [0, 0, 0]
    for (const j of near) {
      let w = 1
      for (const k of near) if (k !== j) w *= (at[i] - at[k]) / (at[j] - at[k])
      sq += w * w
      guess = addScaled(guess, points[j], w)
    }
    offs.push(len(sub(points[i], guess)) / Math.sqrt(sq))
  }
  offs.sort((a, b) => a - b)
  return MIDDLE_TO_RMS * (offs[offs.length >> 1] ?? 0)
}

/** The corners of a run drawn on a body, its points few and exact: those at
 *  which it turns by more than a round edge's drawing does from one chord to
 *  the next. */
export function sharpTurns(run: readonly Vec3[], closed: boolean): number[] {
  const least = Math.cos((SHARP_DEG * Math.PI) / 180)
  const out: number[] = []
  const last = run.length - 1
  for (let i = closed ? 0 : 1; i < last; i++) {
    const into = normalize(sub(run[i], run[i === 0 ? last - 1 : i - 1]))
    const on = normalize(sub(run[i + 1], run[i]))
    if (into && on && dot(into, on) < least) out.push(i)
  }
  return out
}

/** Where a run turns a corner: the points at which the way it goes over a
 *  window before and over one after differ by CORNER_DEG or more, each the
 *  sharpest of its window. */
export function cornersOf(points: readonly Vec3[], closed: boolean, window: number): number[] {
  const n = points.length
  if (n < 5) return []
  const at = lengthsAlong(points)
  const total = at[n - 1]
  if (!(total > 3 * window)) return []
  /** The point `s` along, round a closed run and held to an open one's ends. */
  const place = (s: number): Vec3 => {
    let x = s
    if (closed) x = ((x % total) + total) % total
    x = Math.max(0, Math.min(total, x))
    let lo = 0
    let hi = n - 1
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1
      if (at[mid] <= x) lo = mid
      else hi = mid
    }
    const f = at[hi] > at[lo] ? (x - at[lo]) / (at[hi] - at[lo]) : 0
    return addScaled(points[lo], sub(points[hi], points[lo]), f)
  }
  const turn = new Float64Array(n)
  const last = closed ? n - 1 : n
  for (let i = 0; i < last; i++) {
    if (!closed && (at[i] < window || at[i] > total - window)) continue
    const into = normalize(sub(points[i], place(at[i] - window)))
    const out = normalize(sub(place(at[i] + window), points[i]))
    if (into && out) turn[i] = (Math.acos(Math.max(-1, Math.min(1, dot(into, out)))) * 180) / Math.PI
  }
  const found: number[] = []
  for (let i = 0; i < last; i++) {
    if (turn[i] < CORNER_DEG) continue
    let sharpest = true
    for (let j = 0; j < last && sharpest; j++) {
      if (j === i) continue
      const apart = Math.abs(at[j] - at[i])
      if (Math.min(apart, closed ? total - apart : Infinity) > window) continue
      if (turn[j] > turn[i] || (turn[j] === turn[i] && j < i)) sharpest = false
    }
    if (sharpest) found.push(i)
  }
  return found
}

/** Where the two courses either side of a corner would meet carried on: a
 *  scan's corner is worn, and its run cuts across. */
function cornerPoint(points: readonly Vec3[], i: number, closed: boolean, window: number): Vec3 {
  const n = points.length
  const side = (way: 1 | -1): { at: Vec3; dir: Vec3 } | null => {
    // The run from half a window off the corner to two of them.
    const kept: Vec3[] = []
    let s = 0
    let was = points[i]
    for (let k = 1; k < n; k++) {
      let j = i + way * k
      if (closed) j = ((j % (n - 1)) + (n - 1)) % (n - 1)
      else if (j < 0 || j >= n) break
      s += len(sub(points[j], was))
      was = points[j]
      if (s > 2 * window) break
      if (s >= window / 2) kept.push(points[j])
    }
    if (kept.length < 2) return null
    const dir = normalize(sub(kept[0], kept[kept.length - 1]))
    const mean = scale(kept.reduce((a, b) => add(a, b), [0, 0, 0] as Vec3), 1 / kept.length)
    return dir ? { at: mean, dir } : null
  }
  const a = side(-1)
  const b = side(1)
  if (!a || !b) return points[i]
  // The nearest points of the two lines, and the middle between them.
  const w = sub(a.at, b.at)
  const ab = dot(a.dir, b.dir)
  const den = 1 - ab * ab
  if (den < 0.05) return points[i]
  const s = (ab * dot(b.dir, w) - dot(a.dir, w)) / den
  const t = (dot(b.dir, w) - ab * dot(a.dir, w)) / den
  const p = addScaled(a.at, a.dir, s)
  const q = addScaled(b.at, b.dir, t)
  const at = scale(add(p, q), 0.5)
  return len(sub(at, points[i])) <= 2 * window && len(sub(p, q)) <= window ? at : points[i]
}

export interface ShapeOptions {
  closed?: boolean
  /** How near the points the curve is held, mm, where their scatter lets it. */
  tolerance: number
  /** Cut at the corners the run turns; without, it is smooth all along. */
  corners?: boolean
  /** Corners given instead, by index. */
  cutAt?: readonly number[]
  /** Smooth splines only: no line or arc is read into it. */
  plain?: boolean
}

/** The lines, arcs and splines a run of points is — see the top. A closed
 *  run ends on the point it starts from. */
export function shapeOf(given: readonly Vec3[], opts: ShapeOptions): CurveShape | null {
  let points = distinct(given)
  const closed = Boolean(opts.closed)
  if (closed && points.length > 2 && len(sub(points[0], points[points.length - 1])) > SAME_MM) points.push(points[0])
  if (points.length < 2) return null
  const total = lengthsAlong(points)[points.length - 1]
  const spacing = total / (points.length - 1)
  const window = CORNER_STEPS * spacing
  let cuts = opts.cutAt ? [...opts.cutAt] : opts.corners ? cornersOf(points, closed, window) : []
  if (opts.corners && !opts.cutAt && cuts.length > 0) {
    const worn = Math.max(WORN_STEPS * spacing, opts.tolerance)
    const moved = cuts.map((i) => cornerPoint(points, i, closed, window)).map((p) => (points.some((q) => len(sub(p, q)) <= worn) ? p : null))
    cuts.forEach((i, k) => {
      const p = moved[k]
      if (p) points[i] = p
    })
    cuts = cuts.filter((_, k) => moved[k])
  }
  const cornered = cuts.length > 0
  if (closed && cornered) {
    // From its first corner round.
    const first = cuts[0]
    const ring = points.slice(0, -1)
    points = [...ring.slice(first), ...ring.slice(0, first), ring[first]]
    cuts = cuts.map((i) => i - first).filter((i) => i > 0)
  }
  /** Right round with no corner in it: it runs through its seam smoothly. */
  const loop = closed && !cornered
  const bounds = [0, ...cuts.filter((i) => i > 0 && i < points.length - 1), points.length - 1]
  const made: Piece[] = []
  for (let k = 0; k + 1 < bounds.length; k++) {
    let run = points.slice(bounds[k], bounds[k + 1] + 1)
    // Beside a corner put where the two courses meet, the points that cut
    // across it are left out.
    if (cornered && opts.corners && !opts.cutAt && run.length > 4 * CORNER_STEPS) {
      const from = k > 0 || closed ? CORNER_STEPS / 2 : 0
      const to = k + 2 < bounds.length || closed ? CORNER_STEPS / 2 : 0
      run = [run[0], ...run.slice(1 + from, run.length - 1 - to), run[run.length - 1]]
    }
    const limit = Math.max(opts.tolerance, SCATTERS * scatterOf(run))
    const most = Math.max(2, Math.min(MAX_SPANS, Math.floor(run.length / 3)))
    made.push((opts.plain ? null : ((loop ? null : lineOf(run, limit)) ?? roundOf(run, loop, limit))) ?? splineOf(run, loop, limit, most))
  }
  const count = made.reduce((s, m) => s + m.count, 0)
  return { pieces: made.map((m) => m.piece), rms: Math.sqrt(made.reduce((s, m) => s + m.sq, 0) / Math.max(1, count)), max: Math.max(...made.map((m) => m.max)), corners: bounds.length - (closed && cornered ? 1 : 2) }
}
