// SPDX-License-Identifier: AGPL-3.0-only
// The triangle nearest a point, off the search tree's own buffers. It is the
// walk three-mesh-bvh's closestPointToPoint makes — the nearer child first, a
// box no nearer than the best triangle so far passed over, the first of two
// triangles equally near kept — and it names the same triangle, to the last
// tie; but the library makes it through callbacks and a box and a triangle
// object filled at every step, and a comparison of a scan makes it millions
// of times. Written out it takes about a third of the time.

import type { MeshBVH } from 'three-mesh-bvh'

/** A node is eight 32-bit words: its box, then for a leaf its first triangle
 *  and, in the last 32 bits, their count and the leaf's mark; for an inner
 *  node how many nodes on its right child is, the left one following it. */
const NODE = 8
const LEAF = 0xffff
/** Deeper than any tree is built (three-mesh-bvh's maxDepth is 40). */
const DEPTH = 64

/** The search on one tree: the nearest triangle's place in the index, or -1
 *  with none whose box lies within `maxDistance`. */
export type NearestFace = (x: number, y: number, z: number, maxDistance: number) => number

/** The same among the triangles whose normal turns from the one given by a
 *  cosine of `minDot` at least. */
export type FacingFace = (x: number, y: number, z: number, nx: number, ny: number, nz: number, minDot: number, maxDistance: number) => number

/** A tree's buffers — null for a tree laid out another way (several roots,
 *  or an order of its own beside the index): the caller asks the library. */
function buffersOf(bvh: MeshBVH) {
  const { _roots: roots, _indirectBuffer: indirect } = bvh as unknown as { _roots: ArrayBuffer[]; _indirectBuffer?: unknown }
  const index = bvh.geometry.getIndex()?.array
  if (!roots || roots.length !== 1 || indirect || !index) return null
  return { index, f: new Float32Array(roots[0]), u: new Uint32Array(roots[0]), s: new Uint16Array(roots[0]) }
}

/** The square of how far the point lies outside the box of node `n`. */
function boxSq(f: Float32Array, n: number, x: number, y: number, z: number): number {
  const dx = x < f[n] ? f[n] - x : x > f[n + 3] ? f[n + 3] - x : x - x
  const dy = y < f[n + 1] ? f[n + 1] - y : y > f[n + 4] ? f[n + 4] - y : y - y
  const dz = z < f[n + 2] ? f[n + 2] - z : z > f[n + 5] ? f[n + 5] - z : z - z
  return dx * dx + dy * dy + dz * dz
}

/** The search for the triangle facing a way, as the library's shapecast
 *  makes it for NominalSurface.closestFacing — which goes by the distance to
 *  a box, not its square, so that this one takes the root and squares it
 *  again: rounded alike, it opens the same boxes in the same order.
 *  `normals` are the triangles' own, three numbers each. */
export function facingFaceIn(bvh: MeshBVH, positions: Float32Array, normals: Float32Array): FacingFace | null {
  const tree = buffersOf(bvh)
  if (!tree) return null
  const { index, f, u, s } = tree
  const waiting = new Uint32Array(DEPTH)
  const waitingFar = new Float64Array(DEPTH)
  return (x, y, z, nx, ny, nz, minDot, maxDistance) => {
    let bestSq = maxDistance * maxDistance
    let best = -1
    let depth = 0
    let n = 0
    for (;;) {
      if (s[n * 2 + 15] !== LEAF) {
        let near = n + NODE
        let far = n + u[n + 6] * NODE
        let nearBy = Math.sqrt(boxSq(f, near, x, y, z))
        let farBy = Math.sqrt(boxSq(f, far, x, y, z))
        if (farBy < nearBy) {
          const at = near
          near = far
          far = at
          const by = nearBy
          nearBy = farBy
          farBy = by
        }
        waiting[depth] = far
        waitingFar[depth++] = farBy
        if (nearBy * nearBy < bestSq) {
          n = near
          continue
        }
      } else {
        const from = u[n + 6]
        const to = from + s[n * 2 + 14]
        for (let t = from; t < to; t++) {
          const i = t * 3
          if (normals[i] * nx + normals[i + 1] * ny + normals[i + 2] * nz < minDot) continue
          const sq = triangleSq(positions, index[i] * 3, index[i + 1] * 3, index[i + 2] * 3, x, y, z)
          if (sq < bestSq) {
            bestSq = sq
            best = t
          }
        }
      }
      do {
        if (depth === 0) return best
        depth--
      } while (!(waitingFar[depth] * waitingFar[depth] < bestSq))
      n = waiting[depth]
    }
  }
}

/** The search over a tree's buffers. */
export function nearestFaceIn(bvh: MeshBVH, positions: Float32Array): NearestFace | null {
  const tree = buffersOf(bvh)
  if (!tree) return null
  const { index, f, u, s } = tree
  const waiting = new Uint32Array(DEPTH)
  const waitingSq = new Float64Array(DEPTH)

  return (x, y, z, maxDistance) => {
    const maxSq = maxDistance * maxDistance
    let bestSq = Infinity
    let best = -1
    let depth = 0
    let n = 0
    for (;;) {
      if (s[n * 2 + 15] !== LEAF) {
        let near = n + NODE
        let far = n + u[n + 6] * NODE
        let nearSq = boxSq(f, near, x, y, z)
        let farSq = boxSq(f, far, x, y, z)
        if (farSq < nearSq) {
          const at = near
          near = far
          far = at
          const sq = nearSq
          nearSq = farSq
          farSq = sq
        }
        // The farther child waits; whether it is worth opening is asked when
        // its turn comes, against what the nearer one gave.
        waiting[depth] = far
        waitingSq[depth++] = farSq
        if (nearSq < bestSq && nearSq < maxSq) {
          n = near
          continue
        }
      } else {
        const from = u[n + 6]
        const to = from + s[n * 2 + 14]
        for (let t = from; t < to; t++) {
          const a = index[t * 3] * 3, b = index[t * 3 + 1] * 3, c = index[t * 3 + 2] * 3
          const sq = triangleSq(positions, a, b, c, x, y, z)
          if (sq < bestSq) {
            bestSq = sq
            best = t
          }
        }
      }
      do {
        if (depth === 0) return best
        depth--
      } while (!(waitingSq[depth] < bestSq && waitingSq[depth] < maxSq))
      n = waiting[depth]
    }
  }
}

/** The square of the distance from a point to a triangle (Ericson, Real-Time
 *  Collision Detection, 5.1.5), step for step as three's
 *  Triangle.closestPointToPoint works it out, so that two triangles that tie
 *  there tie here. */
function triangleSq(p: Float32Array, a: number, b: number, c: number, x: number, y: number, z: number): number {
  const ax = p[a], ay = p[a + 1], az = p[a + 2]
  const abx = p[b] - ax, aby = p[b + 1] - ay, abz = p[b + 2] - az
  const acx = p[c] - ax, acy = p[c + 1] - ay, acz = p[c + 2] - az
  const apx = x - ax, apy = y - ay, apz = z - az
  const d1 = abx * apx + aby * apy + abz * apz
  const d2 = acx * apx + acy * apy + acz * apz
  if (d1 <= 0 && d2 <= 0) return apx * apx + apy * apy + apz * apz

  const bpx = x - p[b], bpy = y - p[b + 1], bpz = z - p[b + 2]
  const d3 = abx * bpx + aby * bpy + abz * bpz
  const d4 = acx * bpx + acy * bpy + acz * bpz
  if (d3 >= 0 && d4 <= d3) return bpx * bpx + bpy * bpy + bpz * bpz

  let qx: number, qy: number, qz: number
  const vc = d1 * d4 - d3 * d2
  if (vc <= 0 && d1 >= 0 && d3 <= 0 && d1 - d3 > 0) {
    const v = d1 / (d1 - d3)
    qx = ax + abx * v
    qy = ay + aby * v
    qz = az + abz * v
  } else {
    const cpx = x - p[c], cpy = y - p[c + 1], cpz = z - p[c + 2]
    const d5 = abx * cpx + aby * cpy + abz * cpz
    const d6 = acx * cpx + acy * cpy + acz * cpz
    if (d6 >= 0 && d5 <= d6) return cpx * cpx + cpy * cpy + cpz * cpz
    const vb = d5 * d2 - d1 * d6
    const va = d3 * d6 - d5 * d4
    if (vb <= 0 && d2 >= 0 && d6 <= 0) {
      const w = d2 / (d2 - d6)
      qx = ax + acx * w
      qy = ay + acy * w
      qz = az + acz * w
    } else if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
      const w = (d4 - d3) / (d4 - d3 + (d5 - d6))
      qx = p[b] + (p[c] - p[b]) * w
      qy = p[b + 1] + (p[c + 1] - p[b + 1]) * w
      qz = p[b + 2] + (p[c + 2] - p[b + 2]) * w
    } else {
      const denom = 1 / (va + vb + vc)
      const v = vb * denom
      const w = vc * denom
      qx = ax + abx * v + acx * w
      qy = ay + aby * v + acy * w
      qz = az + abz * v + acz * w
    }
  }
  const dx = x - qx, dy = y - qy, dz = z - qz
  return dx * dx + dy * dy + dz * dz
}
