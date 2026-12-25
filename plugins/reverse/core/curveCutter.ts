// SPDX-License-Identifier: AGPL-3.0-only
// The ribbon that cuts a surface along a curve lying on it: the curve
// carried out a little to both sides of the surface, square to it at every
// place, and run a little on past its two ends, so that it crosses the
// surface's edges it ends on.

import type { Vec3 } from '../../../src/core/types'
import { add, addScaled, len, normalize, sub } from '../../../src/core/vec'
import { type CurveGround, groundAt } from './curveScan'
import type { ReKernel } from './kernel'
import { mmWords } from './kernelSew'
import type { LoopPiece, Shape } from './kernelTypes'
import { curveOfPieces, type PathCurve } from './pathPlanes'
import { between, patchSurface, slopesThrough } from './skin'

/** The curve lies on the surface to this share of its size at least, or it
 *  is not its line. */
const OFF_SHARE = 0.02
/** Its ends are run on by this share of the surface's size. */
const ON_SHARE = 0.03
/** The ribbon reaches this share of the size to each side, at least. */
const WIDE_SHARE = 0.005
/** The stations a piece of the curve is read at: from the first of these up
 *  to the second, until the ribbon runs this near it between them, mm. */
const STATIONS = 48
const MOST_STATIONS = 1536
const RIBBON_MM = 1e-3

type Run = Pick<PathCurve['spans'][number], 'length' | 'at'>

/** The stations a piece is read at: twice as many again while the ribbon's
 *  spline through them strays from it. */
function stationsOf(r: Run): number {
  for (let n = STATIONS; ; n *= 2) {
    const at = Array.from({ length: n + 1 }, (_, j) => (r.length * j) / n)
    const values = at.map((s) => Float64Array.from(r.at(s).point))
    const slopes = slopesThrough(at, values)
    const off = Math.max(...at.slice(1).map((_, j) => {
      const q = between(values[j], slopes[j], values[j + 1], slopes[j + 1], r.length / n, 0.5)
      return len(sub([q[0], q[1], q[2]], r.at((r.length * (j + 0.5)) / n).point))
    }))
    if (off <= RIBBON_MM || 2 * n > MOST_STATIONS) return n
  }
}

/** The cutter of `ground` along a curve: a sheet, the caller's. `size`: the
 *  ground's diagonal. */
export function curveRibbon(k: ReKernel, curve: { name: string; pieces: readonly LoopPiece[] }, ground: CurveGround, size: number): Shape {
  const path = curveOfPieces(curve.pieces)
  if (typeof path === 'string') throw new Error(path)
  const on = ON_SHARE * size
  const first = path.spans[0]
  const last = path.spans[path.spans.length - 1]
  const straight = (from: Vec3, way: Vec3): Run => ({ length: on, at: (s) => ({ point: addScaled(from, way, s), tangent: way }) })
  const runs: Run[] = [...path.spans]
  if (!path.closed) {
    const way = first.at(0).tangent
    runs.unshift(straight(addScaled(first.start, way, -on), way))
    runs.push(straight(last.end, last.at(last.length).tangent))
  }
  let off = 0
  const read = runs.map((r, i) => {
    const beyond = !path.closed && (i === 0 || i === runs.length - 1)
    const last = stationsOf(r)
    const at = Array.from({ length: last + 1 }, (_, j) => (r.length * j) / last)
    const points = at.map((s) => r.at(s).point)
    const normals = points.map((p) => {
      const g = groundAt(ground, p)
      if (!beyond) off = Math.max(off, g.distance)
      return g.normal
    })
    return { at, points, normals, last }
  })
  // units-ok: build message, also the agent's answer
  if (off > OFF_SHARE * size) throw new Error(`${curve.name} lies up to ${mmWords(off)} mm off ${ground.name}, too far to be a line on it: drop it onto it first (a curve by project, on that body).`)
  const wide = Math.max(WIDE_SHARE * size, 2 * off)
  const faces: Shape[] = []
  try {
    // One normal where two pieces meet, for their ribbons to share an edge.
    const joint = (i: number) => normalize(add(read[i].normals[read[i].last], read[(i + 1) % read.length].normals[0])) ?? read[i].normals[read[i].last]
    const ends = read.map((r, i) => [i === 0 && !path.closed ? r.normals[0] : joint((i - 1 + read.length) % read.length), i === read.length - 1 && !path.closed ? r.normals[r.last] : joint(i)])
    read.forEach((r, i) => {
      // A facet's normal steps from one to the next: smoothed over three.
      const n = r.normals.map((_, j) => (j === 0 ? ends[i][0] : j === r.last ? ends[i][1] : (normalize(add(add(r.normals[j - 1], r.normals[j]), r.normals[j + 1])) ?? r.normals[j])))
      const rows = r.points.map((p, j): Vec3[] => [addScaled(p, n[j], -wide), addScaled(p, n[j], wide)])
      const slopes = slopesThrough(r.at, rows.map((x) => Float64Array.from(x.flat()))).map((s): Vec3[] => [[s[0], s[1], s[2]], [s[3], s[4], s[5]]])
      faces.push(k.nurbsFace(patchSurface({ degree: 1, knots: [0, 1], mults: [2, 2], rows }, r.at, slopes)))
    })
    return faces.length === 1 ? faces.pop()! : k.sewPatches(faces, 1e-3, false)
  } finally {
    k.release(...faces)
  }
}
