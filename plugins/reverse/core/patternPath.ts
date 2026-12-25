// SPDX-License-Identifier: AGPL-3.0-only
// The motions of a pattern along a path: a curve read off the scan, or a
// sketch's chain. The original keeps its place; the path is taken from where
// it lies nearest, the way more of it is left, and each copy stands so much
// further along — moved by as much as the path has moved, and, turned with
// it, by as much as its way has turned, with no roll of its own: or about one
// direction alone, by as much as its way turns seen along that, so that a
// curve read off a rough flat leans no copy.

import type { Rigid } from '../../../src/core/deviation/rigid'
import type { Vec3 } from '../../../src/core/types'
import { addScaled, cross, dot, len, normalize, sub } from '../../../src/core/vec'
import { mmWords } from './kernelSew'
import type { LoopPiece } from './kernelTypes'
import { nearestOnPath, reversedPieces, splitPath } from './pathPieces'
import { curveLength, curveOfPieces, planesAlong } from './pathPlanes'

/** A pattern's path, and how its copies stand on it: `step` mm between
 *  them, or none — evenly to the path's end. */
export interface PatternAlong {
  what: string
  pieces: readonly LoopPiece[]
  turn: boolean
  /** The one direction copies turn about. */
  about?: Vec3
  /** From the original the other way along: where less of the path is left,
   *  or a closed one the other way round. */
  back?: boolean
}

/** A path within this of the direction its copies turn about has no way seen
 *  along that, as the sine of the angle: 2°. */
const NO_WAY = 0.035

const r3 = (x: number) => Math.round(x * 1000) / 1000 || 0

/** Two frames that share `up`, the one looking along `to` and the other
 *  along `was`, both square to it. */
function framesAbout(up: Vec3, to: Vec3, was: Vec3): [Vec3, Vec3][] {
  const [a, b] = [normalize(to)!, normalize(was)!]
  return [[a, b], [cross(up, a), cross(up, b)], [up, up]]
}

/** Each copy's motion by its number, the original first, or why the path
 *  does not take them. `middle`: the original's. */
export function motionsAlong(a: PatternAlong, count: number, step: number, middle: Vec3): { motions: Rigid[]; step: number } | string {
  const path = curveOfPieces(a.pieces)
  if (typeof path === 'string') return path
  const total = curveLength(path)
  const near = nearestOnPath(path, middle)
  let run: LoopPiece[]
  let left = total
  if (path.closed) {
    const [before, after] = splitPath(a.pieces, near.s)
    run = near.s < 1e-6 || total - near.s < 1e-6 ? [...a.pieces] : [...after, ...before]
    if (a.back) run = reversedPieces(run)
  } else {
    const back = near.s > total / 2 !== Boolean(a.back)
    left = back ? near.s : total - near.s
    run = back ? reversedPieces(a.pieces) : [...a.pieces]
  }
  const from = path.closed ? 0 : total - left
  const each = step > 0 ? step : left / (path.closed ? count : count - 1)
  const last = each * (count - 1)
  // units-ok: build message, also the agent's answer
  const mm = (d: number) => `${mmWords(d)} mm`
  if (last > left + 1e-4) return `${count} copies every ${mm(each)} take ${mm(last)} of ${a.what}, and from where the original lies nearest it, (${near.point.map(r3).join(', ')}), ${mm(left)} of it is left: at most ${Math.floor((left + 1e-4) / each) + 1} copies, or ${mm(left / (count - 1))} apart.`
  if (path.closed && total - last < 1e-6 * total) return `The last of ${count} copies every ${mm(each)} comes back onto the first round ${a.what}: one less, or no step, which spreads them evenly round.`
  const at = Array.from({ length: count }, (_, i) => Math.min(total, from + i * each))
  const own = curveOfPieces(run)
  if (typeof own === 'string') return own
  const planes = planesAlong(own, at)
  const f0 = planes[0]
  const up = a.turn && a.about ? normalize(a.about) : null
  /** The way a place of the path runs, seen along the one direction. */
  const seen = up ? planes.map((p) => addScaled(p.normal, up, -dot(p.normal, up))) : []
  const lost = seen.findIndex((v) => len(v) < NO_WAY)
  if (lost >= 0) return `At copy ${lost}, (${planes[lost].origin.map(r3).join(', ')}), ${a.what} runs along the direction its copies are to turn about, so nothing says which way that copy faces: give another direction (turnAbout), or none.`
  return {
    step: each,
    motions: planes.map((p, k) => {
      const r = new Float64Array(9)
      // What takes the first frame to this one: every row the sum over the
      // three ways of theirs times ours.
      const ways: [Vec3, Vec3][] = up ? framesAbout(up, seen[k], seen[0]) : a.turn ? [[p.basisU, f0.basisU], [p.basisV, f0.basisV], [p.normal, f0.normal]] : [[[1, 0, 0], [1, 0, 0]], [[0, 1, 0], [0, 1, 0]], [[0, 0, 1], [0, 0, 1]]]
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) r[i * 3 + j] = ways.reduce((s, [to, was]) => s + to[i] * was[j], 0)
      const o = f0.origin
      const t = sub(p.origin, [0, 1, 2].map((i) => dot([r[i * 3], r[i * 3 + 1], r[i * 3 + 2]], o)) as unknown as Vec3)
      return { r, t: Float64Array.from(t) } as Rigid
    }),
  }
}
