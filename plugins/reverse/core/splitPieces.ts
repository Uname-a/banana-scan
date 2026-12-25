// SPDX-License-Identifier: AGPL-3.0-only
// The pieces a split cuts a body into, read before one is kept: each one's
// size, the lines of its open edges, its triangles, and a point on it that
// lies on no other — what a click on the part, or a keep by points
// (features.ts SplitKeepAt), names it by.

import type { Vec3 } from '../../../src/core/types'
import type { ReKernel, Shape } from './kernel'

/** One piece of a cut — see Builder.splitPieces. */
export interface SplitPiece {
  /** A point on the piece, on a face of its own rather than on the cut it
   *  shares with its neighbours. */
  at: Vec3
  /** Whether the split keeps it as asked. */
  kept: boolean
  /** Its volume, mm³ — its area, mm², for a sheet's piece. */
  size: number
  faces: number
  box: { min: Vec3; max: Vec3 }
  /** The edges with one face to them: a sheet's rim. */
  openEdges: { length: number; line: Float32Array }[]
  positions: Float32Array
  indices: Uint32Array
}

/** What a split would cut a body into. */
export interface SplitPieces {
  /** The body cut is a sheet: the sizes are areas. */
  surface: boolean
  /** The largest first. */
  pieces: SplitPiece[]
  /** Why the split as asked would be refused, though it cuts. */
  refused?: string
}

/** How many of a piece's largest triangles are looked at for its point. */
const POINT_TRIES = 24

/** How far inside a box a point is still asked of the shape in it. */
const NEAR_MM = 1e-3

/** Two distances this near each other are one: the point lies on the cut. */
export const SAME_PIECE_MM = 1e-6

/** The pieces read, none of them kept yet: in the order given. */
export function readPieces(k: ReKernel, shapes: readonly Shape[], surface: boolean, chord: number): SplitPiece[] {
  const boxes = shapes.map((s) => k.extent(s))
  return shapes.map((shape, i) => {
    // On a copy: what is drawn of the body later is not what is read here.
    const mesh = k.mesh(shape, chord, undefined, { copy: true })
    const open = surface ? new Set(k.oddEdges(shape).edges.filter((e) => e.kind === 'free').map((e) => e.hash)) : new Set<number>()
    const openEdges = open.size > 0 ? k.edges(shape, chord).filter((e) => open.has(e.hash)).map((e) => ({ length: e.length, line: e.polyline })) : []
    return {
      at: pointOf(k, shapes, boxes, i, mesh.positions, mesh.indices),
      kept: false,
      size: surface ? k.surfaceArea(shape) : k.volume(shape),
      faces: k.faceCount(shape),
      box: { min: boxes[i].min, max: boxes[i].max },
      openEdges,
      positions: mesh.positions,
      indices: mesh.indices,
    }
  })
}

/** A point on piece `i` as far from the others as its large triangles have
 *  one: the first past a twentieth of its size, or the farthest. A cut's
 *  own face is on the piece beside it too. */
function pointOf(k: ReKernel, shapes: readonly Shape[], boxes: readonly { min: Vec3; max: Vec3 }[], i: number, p: ArrayLike<number>, tri: ArrayLike<number>): Vec3 {
  const box = boxes[i]
  const size = Math.hypot(...[0, 1, 2].map((a) => box.max[a] - box.min[a]))
  const list: { at: Vec3; area: number }[] = []
  for (let t = 0; t + 2 < tri.length; t += 3) {
    const [a, b, c] = [tri[t] * 3, tri[t + 1] * 3, tri[t + 2] * 3]
    const u = [p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]]
    const v = [p[c] - p[a], p[c + 1] - p[a + 1], p[c + 2] - p[a + 2]]
    const area = Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2
    list.push({ at: [0, 1, 2].map((n) => (p[a + n] + p[b + n] + p[c + n]) / 3) as Vec3, area })
  }
  list.sort((a, b) => b.area - a.area)
  let best: Vec3 = list[0]?.at ?? k.centroid(shapes[i])
  let most = -1
  for (const { at } of list.slice(0, POINT_TRIES)) {
    let gap = Infinity
    for (let j = 0; j < shapes.length && gap > most; j++) {
      if (j === i || outside(boxes[j], at) >= gap) continue
      gap = Math.min(gap, k.distanceToPoint(shapes[j], at))
    }
    if (gap > most) [best, most] = [at, gap]
    if (most >= 0.05 * size) break
  }
  return best
}

/** How far a point lies outside a box at least; nought inside it. */
function outside(box: { min: Vec3; max: Vec3 }, at: Vec3): number {
  return Math.max(0, Math.hypot(...[0, 1, 2].map((a) => Math.max(box.min[a] - at[a], at[a] - box.max[a], 0))) - NEAR_MM)
}

/**
 * The pieces some points name: each point's nearest, a point off them all
 * by a hair after a number changed still naming the one it was on. A point
 * as near one as another lies on the cut between them and names neither:
 * refused. `far` is told of a point further than `near` off its piece.
 */
export function piecesAt(k: ReKernel, shapes: readonly Shape[], points: readonly Vec3[], near: number, far: (at: Vec3, off: number) => void): Shape[] {
  const kept = new Set<Shape>()
  for (const at of points) {
    const off = shapes.map((s) => k.distanceToPoint(s, at))
    const first = off.indexOf(Math.min(...off))
    if (off.some((d, i) => i !== first && d - off[first] <= SAME_PIECE_MM)) throw new Error(`The point (${words(at)}) lies as near one piece of the cut as another, so it names neither — give one on a face of the piece away from the cut (preview: true answers a point on each).`)
    if (off[first] > near) far(at, off[first])
    kept.add(shapes[first])
  }
  return shapes.filter((s) => kept.has(s))
}

/** A point in words, to a hundredth. */
export const words = (at: Vec3): string => at.map((v) => (Math.round(v * 100) / 100).toString()).join(', ')
