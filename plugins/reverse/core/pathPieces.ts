// SPDX-License-Identifier: AGPL-3.0-only
// A path's pieces cut, turned round and begun elsewhere, each piece staying
// what it is: a line a line, an arc an arc, a spline the very same spline
// over part of its length (its knot raised until it comes apart there). What
// a sweep needs of a curve read off the scan, which starts where it was read
// from and not where the profile stands. Pure numbers.

import type { Vec3 } from '../../../src/core/types'
import { add, addScaled, cross, dot, len, normalize, scale, sub } from '../../../src/core/vec'
import type { LoopPiece } from './kernelTypes'
import { curveOfPieces, type PathCurve } from './pathPlanes'
import { bsplineAt } from './sketchSpline'

type SplinePiece = Extract<LoopPiece, { kind: 'spline' }>

/** A cut nearer an end than this is no cut, mm. */
const END_MM = 1e-4

/** A piece run the other way. */
export function reversedPiece(p: LoopPiece): LoopPiece {
  switch (p.kind) {
    case 'line':
      return { ...p, a: p.b, b: p.a }
    case 'arc':
      return { ...p, a: p.b, b: p.a }
    case 'circle':
      return { ...p, normal: scale(p.normal, -1) }
    case 'spline': {
      const sum = p.knots[0] + p.knots[p.knots.length - 1]
      return { ...p, poles: [...p.poles].reverse(), knots: p.knots.map((k) => sum - k).reverse(), mults: [...p.mults].reverse() }
    }
  }
}

/** A path run the other way. */
export const reversedPieces = (pieces: readonly LoopPiece[]): LoopPiece[] => [...pieces].reverse().map(reversedPiece)

/** A cubic spline cut in two at a parameter inside it. */
function splitSpline(p: SplinePiece, t: number): [SplinePiece, SplinePiece] {
  const degree = p.mults[0] - 1
  let flat = p.knots.flatMap((k, i) => Array<number>(p.mults[i]).fill(k))
  let poles = p.poles
  let there = flat.filter((k) => k === t).length
  for (; there < degree; there++) {
    let k = degree
    while (k < flat.length - degree - 2 && flat[k + 1] <= t) k++
    const next: Vec3[] = []
    for (let i = 0; i <= poles.length; i++) {
      if (i <= k - degree) next.push(poles[i])
      else if (i > k - there) next.push(poles[i - 1])
      else {
        const f = (t - flat[i]) / (flat[i + degree] - flat[i])
        next.push(add(scale(poles[i - 1], 1 - f), scale(poles[i], f)))
      }
    }
    poles = next
    flat = [...flat.slice(0, k + 1), t, ...flat.slice(k + 1)]
  }
  // The pole on the curve at `t`: as many before it as knots below.
  const below = flat.filter((k) => k < t).length
  const packed = (own: Vec3[], knots: number[]): SplinePiece => {
    const distinct = [...new Set(knots)]
    return { kind: 'spline', poles: own, knots: distinct, mults: distinct.map((k) => knots.filter((x) => x === k).length) }
  }
  return [packed(poles.slice(0, below), [...flat.filter((k) => k < t), ...Array<number>(degree + 1).fill(t)]), packed(poles.slice(below - 1), [...Array<number>(degree + 1).fill(t), ...flat.filter((k) => k > t)])]
}

/** The parameter of a spline at a length along it, and its place there. */
function parameterAt(p: SplinePiece, s: number): number {
  const lo = p.knots[0]
  const hi = p.knots[p.knots.length - 1]
  const n = 256 * Math.max(1, p.knots.length - 1)
  let was = bsplineAt(p, lo) as Vec3
  let run = 0
  for (let i = 1; i <= n; i++) {
    const t = lo + ((hi - lo) * i) / n
    const q = bsplineAt(p, t) as Vec3
    const step = len(sub(q, was))
    if (run + step >= s) return t - ((hi - lo) / n) * (1 - (step > 0 ? (s - run) / step : 0))
    run += step
    was = q
  }
  return hi
}

/** One piece cut in two at a length along it; a circle comes apart from its
 *  own seam to there and on round. */
function splitPiece(p: LoopPiece, s: number): [LoopPiece, LoopPiece] {
  const path = curveOfPieces([p]) as PathCurve
  const span = path.spans[0]
  const at = span.at(s).point
  switch (p.kind) {
    case 'line':
      return [{ ...p, b: at }, { ...p, a: at }]
    case 'arc':
      return [{ kind: 'arc', a: p.a, m: span.at(s / 2).point, b: at }, { kind: 'arc', a: at, m: span.at((s + span.length) / 2).point, b: p.b }]
    case 'circle':
      return [{ kind: 'arc', a: span.start, m: span.at(s / 2).point, b: at }, { kind: 'arc', a: at, m: span.at((s + span.length) / 2).point, b: span.start }]
    case 'spline':
      return splitSpline(p, parameterAt(p, s))
  }
}

/** The path with a joint at a length along it: its pieces before, and after. */
export function splitPath(pieces: readonly LoopPiece[], s: number): [LoopPiece[], LoopPiece[]] {
  let left = s
  for (let i = 0; i < pieces.length; i++) {
    const length = (curveOfPieces([pieces[i]]) as PathCurve).spans[0]?.length ?? 0
    if (left < END_MM) return [pieces.slice(0, i), pieces.slice(i)]
    if (left <= length - END_MM) {
      const [a, b] = splitPiece(pieces[i], left)
      return [[...pieces.slice(0, i), a], [b, ...pieces.slice(i + 1)]]
    }
    left -= length
  }
  return [[...pieces], []]
}

/** Where on a path a point lies nearest: the length along it, and how far
 *  off. */
export function nearestOnPath(path: PathCurve, p: Vec3): { s: number; off: number; point: Vec3; tangent: Vec3 } {
  let best = { s: 0, off: Infinity, point: path.spans[0].start, tangent: path.spans[0].at(0).tangent }
  let before = 0
  for (const span of path.spans) {
    const read = (s: number) => len(sub(span.at(s).point, p))
    const n = 64
    let lo = 0
    let least = Infinity
    for (let i = 0; i <= n; i++) {
      const d = read((span.length * i) / n)
      if (d < least) [least, lo] = [d, i]
    }
    let [a, b] = [(span.length * Math.max(0, lo - 1)) / n, (span.length * Math.min(n, lo + 1)) / n]
    for (let k = 0; k < 40; k++) {
      const [x, y] = [a + (b - a) / 3, b - (b - a) / 3]
      if (read(x) < read(y)) b = y
      else a = x
    }
    const s = (a + b) / 2
    const there = span.at(s)
    const off = len(sub(there.point, p))
    if (off < best.off) best = { s: before + s, off, ...there }
    before += span.length
  }
  return best
}

/** The rigid turn that takes unit `from` onto unit `to` the short way about
 *  a point, and carries that point to another. */
export function turnedOnto(from: Vec3, to: Vec3, about: Vec3, onto: Vec3): { point: (p: Vec3) => Vec3; dir: (d: Vec3) => Vec3 } {
  const c = dot(from, to)
  const axis = normalize(cross(from, to))
  const s = Math.sqrt(Math.max(0, 1 - c * c))
  const dir = (d: Vec3): Vec3 => (axis ? add(add(scale(d, c), scale(cross(axis, d), s)), scale(axis, dot(axis, d) * (1 - c))) : c < 0 ? scale(d, -1) : d)
  return { dir, point: (p) => addScaled(dir(sub(p, about)), onto, 1) }
}
