// SPDX-License-Identifier: AGPL-3.0-only
// A part fine enough to paint (T24). A CAD export has vertices only at its
// corners and rims, none inside its faces, and a mask is a mark per vertex:
// there is nothing on such a face to paint. So the layers of a coarse part
// go on a copy of it, its long edges cut (src/core/mesh/densify) with the
// surface unchanged. The scan itself is never touched.
//
// What is kept of the copy is how it was cut, not where it lies: every
// vertex it adds is the middle of two others. The recipe holds through an
// alignment and a change of scale, a project keeps it in a few bytes a
// vertex, and the scan's own vertices keep their numbers in it.

import type { Vec3 } from '../../../src/core/types'
import { densifyMesh } from '../../../src/core/mesh/densify'
import { estimateRefine } from './refine'

export interface PartCut {
  /** The longest edge asked for, mm, as the part was then. */
  edge: number
  /** The scan's own vertices, which come first, and a print of its
   *  triangles: the recipe is for this mesh and no other. */
  base: number
  print: number
  /** The two vertices each added one is the middle of, in order. */
  parents: Uint32Array
  indices: Uint32Array
}

/** What cutting a part would do, read off it before it is done. */
export interface CutPlan {
  /** The part's middle edge length, mm. */
  spacing: number
  /** The share of its area in triangles too long to paint on, 0 to 1. */
  coarse: number
  /** The edge it would be cut to — the one asked for or a fitting one,
   *  longer where that makes too many triangles — mm. */
  edge: number
  /** Whether the edge asked for had to be made longer. */
  held: boolean
  /** The triangles the copy would have. */
  triangles: number
}

/** The most triangles a copy is given, unasked and asked for. */
export const CUT_SUGGESTED = 250_000
export const CUT_MOST = 1_500_000
/** From this share of its area in long triangles a part counts as coarse. */
export const COARSE_SHARE = 0.05

/** A triangle is too long to paint on from this many times the spacing the
 *  part would be cut to: a scan somewhat coarser than that is left alone. */
const LONG = 4

export const cutVertices = (cut: PartCut) => cut.base + cut.parents.length / 2
export const cutTriangles = (cut: PartCut) => cut.indices.length / 3

/** A print of a mesh's triangles: a recipe is only for the mesh it was
 *  made on. */
export function meshPrint(indices: Uint32Array): number {
  let h = 2166136261
  for (let i = 0; i < indices.length; i++) h = Math.imul(h ^ indices[i], 16777619)
  return h >>> 0
}

const edgeOf = (p: Float32Array, a: number, b: number) =>
  Math.hypot(p[a * 3] - p[b * 3], p[a * 3 + 1] - p[b * 3 + 1], p[a * 3 + 2] - p[b * 3 + 2])

/** The spacing a part of this diagonal is painted at: a brush stroke a
 *  hundredth of the part wide is a few points across. */
export const paintEdge = (diagonal: number) => Math.min(2, Math.max(0.1, diagonal / 250))

/** Read how coarse a part is, and what cutting it to `edge` — left out, a
 *  spacing for its size — would make. */
export function planCut(positions: Float32Array, indices: Uint32Array, diagonal: number, edge?: number): CutPlan {
  const triangles = indices.length / 3
  const asked = edge ?? paintEdge(diagonal)
  let area = 0
  let long = 0
  const lengths: number[] = []
  const step = Math.max(1, Math.floor(triangles / 20_000))
  for (let t = 0; t < triangles; t++) {
    const a = indices[t * 3], b = indices[t * 3 + 1], c = indices[t * 3 + 2]
    const ab = edgeOf(positions, a, b), bc = edgeOf(positions, b, c), ca = edgeOf(positions, c, a)
    const s = (ab + bc + ca) / 2
    const f = Math.sqrt(Math.max(0, s * (s - ab) * (s - bc) * (s - ca)))
    area += f
    if (Math.max(ab, bc, ca) > LONG * asked) long += f
    if (t % step === 0) lengths.push(ab, bc, ca)
  }
  lengths.sort((x, y) => x - y)
  // The count goes about as the inverse square of the edge: made longer by
  // the root of what it is over until it fits.
  const most = Math.max(edge === undefined ? CUT_SUGGESTED : CUT_MOST, triangles)
  const all = new Uint8Array(triangles).fill(1)
  let fitted = asked
  let made = triangles > 0 ? estimateRefine(positions, indices, all, fitted) : 0
  for (let i = 0; i < 24 && made > most; i++) {
    fitted *= Math.max(1.02, Math.sqrt(made / most) * 1.01)
    made = estimateRefine(positions, indices, all, fitted)
  }
  return { spacing: lengths[lengths.length >> 1] ?? 0, coarse: area > 0 ? long / area : 0, edge: fitted, held: fitted > asked, triangles: made }
}

/** The recipe of a part cut to `edge`, or null when nothing on it is
 *  longer. */
export function makeCut(positions: Float32Array, indices: Uint32Array, edge: number): PartCut | null {
  const base = positions.length / 3
  const cut = densifyMesh(positions, indices, base, edge)
  if (cut.parents.length === 0) return null
  return { edge, base, print: meshPrint(indices), parents: cut.parents, indices: cut.indices }
}

/** The copy's vertices, from the scan's as they lie now. */
export function cutPositions(cut: PartCut, scan: Float32Array): Float32Array {
  const out = new Float32Array(cutVertices(cut) * 3)
  out.set(scan.subarray(0, cut.base * 3))
  for (let i = 0; i < cut.parents.length / 2; i++) {
    const a = cut.parents[i * 2] * 3, b = cut.parents[i * 2 + 1] * 3, o = (cut.base + i) * 3
    for (let k = 0; k < 3; k++) out[o + k] = (out[a + k] + out[b + k]) / 2
  }
  return out
}

/** Whether a recipe is one: its parents before their children, its
 *  triangles on vertices there are. A file may hold anything. */
export function soundCut(cut: PartCut): boolean {
  if (!Number.isInteger(cut.base) || cut.base < 3 || cut.parents.length % 2 !== 0 || cut.indices.length % 3 !== 0 || cut.indices.length === 0) return false
  for (let i = 0; i < cut.parents.length; i++) if (cut.parents[i] >= cut.base + (i >> 1)) return false
  const n = cutVertices(cut)
  for (let i = 0; i < cut.indices.length; i++) if (cut.indices[i] >= n) return false
  return true
}

/** A mask of the scan's vertices on the copy's: a vertex added between two
 *  that are in is in. */
export function maskOntoCut(mask: Uint8Array, cut: PartCut): Uint8Array {
  const out = new Uint8Array(cutVertices(cut))
  out.set(mask.subarray(0, cut.base))
  for (let i = 0; i < cut.parents.length / 2; i++) out[cut.base + i] = out[cut.parents[i * 2]] & out[cut.parents[i * 2 + 1]]
  return out
}

/** For each of these points the nearest of `from` within `reach`, or −1:
 *  what carries a mask from one copy of a part to another. */
export function nearestOf(from: Float32Array, points: Float32Array, reach: number): Int32Array {
  const n = from.length / 3
  const low: Vec3 = [Infinity, Infinity, Infinity]
  for (let i = 0; i < from.length; i++) if (from[i] < low[i % 3]) low[i % 3] = from[i]
  const cellOf = (x: number, k: number) => Math.floor((x - low[k]) / reach)
  const key = (x: number, y: number, z: number) => (x * 73856093) ^ (y * 19349663) ^ (z * 83492791)
  const bits = 2 ** Math.ceil(Math.log2(Math.max(16, n)))
  const head = new Int32Array(bits).fill(-1)
  const next = new Int32Array(n)
  for (let v = 0; v < n; v++) {
    const h = key(cellOf(from[v * 3], 0), cellOf(from[v * 3 + 1], 1), cellOf(from[v * 3 + 2], 2)) & (bits - 1)
    next[v] = head[h]
    head[h] = v
  }
  const out = new Int32Array(points.length / 3).fill(-1)
  for (let p = 0; p < out.length; p++) {
    const x = points[p * 3], y = points[p * 3 + 1], z = points[p * 3 + 2]
    const cx = cellOf(x, 0), cy = cellOf(y, 1), cz = cellOf(z, 2)
    let best = reach * reach
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) {
      for (let v = head[key(cx + i, cy + j, cz + k) & (bits - 1)]; v >= 0; v = next[v]) {
        const d = (from[v * 3] - x) ** 2 + (from[v * 3 + 1] - y) ** 2 + (from[v * 3 + 2] - z) ** 2
        if (d <= best) {
          best = d
          out[p] = v
        }
      }
    }
  }
  return out
}
