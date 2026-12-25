// SPDX-License-Identifier: AGPL-3.0-only
// A rim of a mesh closed with triangles between its own vertices, the way
// that bends least — the first step of Mesh Tools' Fill holes, and what closes
// a small opening of an exported mesh in STL to CAD.

import type { BoundaryLoop } from '../develop/boundary'

/** Rims up to this many edges are triangulated by the exact search — the
 *  cube of it in time, a few hundred milliseconds at the most. */
export const SEARCH_LIMIT = 500

/** Whether two of a rim's vertices (patch-local numbers) are joined already
 *  by an edge that is not a rim edge between them — through the scan, or
 *  by a patch laid on another rim. A patch may not join them again: the
 *  edge would have three or four triangles on it. */
export type Joined = (i: number, j: number) => boolean

/** The pairs of a rim's vertices joined other than along the rim. */
export function joinedAcross(
  rim: Uint32Array,
  adjacency: { offsets: Uint32Array; list: Uint32Array },
  laid: Map<number, number[]>,
): Joined {
  const n = rim.length
  const local = new Map<number, number>()
  for (let i = 0; i < n; i++) local.set(rim[i], i)
  const pairs = new Set<number>()
  const add = (i: number, j: number) => {
    if (i === j || j === (i + 1) % n || i === (j + 1) % n) return
    pairs.add(Math.min(i, j) * n + Math.max(i, j))
  }
  for (let i = 0; i < n; i++) {
    const v = rim[i]
    for (let k = adjacency.offsets[v]; k < adjacency.offsets[v + 1]; k++) {
      const j = local.get(adjacency.list[k])
      if (j !== undefined) add(i, j)
    }
    for (const u of laid.get(v) ?? []) {
      const j = local.get(u)
      if (j !== undefined) add(i, j)
    }
  }
  return (i, j) => i < n && j < n && pairs.has(Math.min(i, j) * n + Math.max(i, j))
}

/**
 * The triangulation of the rim that bends least (Liepa's min–max dihedral,
 * then least area), by dynamic programming over its sub-polygons. Triangles
 * come back as patch-local triples, each wound to walk the rim's edges the
 * other way from the scan's triangle on them, as a patch joined to the scan
 * must. A chord between two rim vertices joined already is ruled out;
 * with no way across that keeps clear of them all, none comes back.
 */
export function searchTriangulation(pos: number[], positions: Float32Array, loop: BoundaryLoop, joined: Joined): number[] {
  const n = loop.vertices.length
  // The scan's triangle on each rim edge i → i+1, by its unit normal.
  const rim = new Float64Array(n * 3)
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n
    const o = loop.opposite[i] * 3
    unitNormal(
      pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2],
      pos[j * 3], pos[j * 3 + 1], pos[j * 3 + 2],
      positions[o], positions[o + 1], positions[o + 2],
      rim, i * 3,
    )
  }
  const cell = (i: number, j: number) => i * n + j
  // The worst — smallest — cosine between neighbouring triangles inside the
  // best patch across i..j, its area, the vertex its top triangle takes, and
  // that triangle's unit normal.
  const worst = new Float64Array(n * n).fill(1)
  const area = new Float64Array(n * n)
  const best = new Int32Array(n * n).fill(-1)
  const normal = new Float64Array(n * n * 3)
  const nt = new Float64Array(3)
  const cosWith = (buf: Float64Array, at: number) =>
    buf[at] === 0 && buf[at + 1] === 0 && buf[at + 2] === 0 ? 1 : nt[0] * buf[at] + nt[1] * buf[at + 1] + nt[2] * buf[at + 2]

  for (let span = 2; span < n; span++) {
    for (let i = 0; i + span < n; i++) {
      const j = i + span
      let bestCos = -Infinity
      let bestArea = Infinity
      let bestK = -1
      let bx = 0, by = 0, bz = 0
      for (let k = i + 1; k < j; k++) {
        // The triangle (i, j, k), wound against the rim.
        const a2 = unitNormal(
          pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2],
          pos[j * 3], pos[j * 3 + 1], pos[j * 3 + 2],
          pos[k * 3], pos[k * 3 + 1], pos[k * 3 + 2],
          nt, 0,
        )
        let c = a2 > 0 ? 1 : -1
        if ((k > i + 1 && joined(i, k)) || (j > k + 1 && joined(k, j))) c = RULED_OUT
        c = Math.min(c, worst[cell(i, k)], worst[cell(k, j)])
        c = Math.min(c, k === i + 1 ? cosWith(rim, i * 3) : cosWith(normal, cell(i, k) * 3))
        c = Math.min(c, j === k + 1 ? cosWith(rim, k * 3) : cosWith(normal, cell(k, j) * 3))
        if (i === 0 && j === n - 1) c = Math.min(c, cosWith(rim, (n - 1) * 3))
        const ar = area[cell(i, k)] + area[cell(k, j)] + a2 / 2
        if (c > bestCos + 1e-12 || (c >= bestCos - 1e-12 && ar < bestArea)) {
          bestCos = c
          bestArea = ar
          bestK = k
          bx = nt[0]
          by = nt[1]
          bz = nt[2]
        }
      }
      const at = cell(i, j)
      worst[at] = bestCos
      area[at] = bestArea
      best[at] = bestK
      normal[at * 3] = bx
      normal[at * 3 + 1] = by
      normal[at * 3 + 2] = bz
    }
  }

  if (worst[cell(0, n - 1)] <= RULED_OUT) return []
  const tris: number[] = []
  const stack: [number, number][] = [[0, n - 1]]
  while (stack.length > 0) {
    const [i, j] = stack.pop()!
    if (j - i < 2) continue
    const k = best[cell(i, j)]
    tris.push(i, j, k)
    stack.push([i, k], [k, j])
  }
  return tris
}

/** Below any cosine: the score of a way across that joins two rim vertices
 *  joined already. */
const RULED_OUT = -3

/** The unit normal of triangle a, b, c into `out` at `at` — zeros for a
 *  degenerate one — and twice its area. */
export function unitNormal(
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  cx: number, cy: number, cz: number,
  out: Float64Array, at: number,
): number {
  const ux = bx - ax, uy = by - ay, uz = bz - az
  const vx = cx - ax, vy = cy - ay, vz = cz - az
  const nx = uy * vz - uz * vy
  const ny = uz * vx - ux * vz
  const nz = ux * vy - uy * vx
  const len = Math.hypot(nx, ny, nz)
  if (!(len > 1e-300)) {
    out[at] = out[at + 1] = out[at + 2] = 0
    return 0
  }
  out[at] = nx / len
  out[at + 1] = ny / len
  out[at + 2] = nz / len
  return len
}
