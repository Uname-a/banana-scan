// SPDX-License-Identifier: AGPL-3.0-only
// A mesh's typical edge length, read off a sample of its triangles: the
// scale a smoothing, a move or a refinement is sized against.

/** The mesh's mean edge length, from an even sample of its triangles. */
export function meanEdgeLength(positions: Float32Array, indices: Uint32Array, samples = 4096): number {
  const triangles = indices.length / 3
  if (triangles === 0) return 0
  const stride = Math.max(1, Math.floor(triangles / samples))
  let sum = 0
  let n = 0
  for (let t = 0; t < triangles; t += stride) {
    for (let k = 0; k < 3; k++) {
      const a = indices[t * 3 + k] * 3
      const b = indices[t * 3 + ((k + 1) % 3)] * 3
      sum += Math.hypot(positions[a] - positions[b], positions[a + 1] - positions[b + 1], positions[a + 2] - positions[b + 2])
      n++
    }
  }
  return sum / n
}
