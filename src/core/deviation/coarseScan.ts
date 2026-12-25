// SPDX-License-Identifier: AGPL-3.0-only
// Points to fit a scan by where its vertices do not tile its surface: a CAD
// file's STL opened as the scan, or a mesh reduced to a few triangles. Its
// flats have no vertex but those on their rims, and a bore's crowd in it, so
// that a fit on the vertices weighs the edges alone and can come to rest the
// part turned over. Such a mesh is sampled over its triangles, each by its
// area; a scan as it came from the scanner is sampled at its vertices, which
// are what was measured (sampleScan in icp.ts).

import { mulberry32 } from '../fit/ransac'
import { sampleScan, type ScanSamples } from './icp'

/** A triangle with a side longer than this share of the mesh's diagonal
 *  leaves bare what it covers. */
const LONG = 1 / 20
/** With this share of the area under such triangles the vertices do not tile it. */
const BARE = 0.1

export interface ScanMesh {
  positions: Float32Array
  normals: Float32Array | null
  /** The triangles, where there are any to sample. */
  indices?: Uint32Array | null
}

/** The mesh's area up to each of its triangles, where its vertices do not
 *  tile it; null where they do. */
function areasIfCoarse({ positions: p, indices }: ScanMesh): Float64Array | null {
  if (!indices || indices.length < 12) return null
  const lo = [Infinity, Infinity, Infinity]
  const hi = [-Infinity, -Infinity, -Infinity]
  for (const v of indices) for (let k = 0; k < 3; k++) {
    const c = p[v * 3 + k]
    if (c < lo[k]) lo[k] = c
    if (c > hi[k]) hi[k] = c
  }
  const long2 = ((hi[0] - lo[0]) ** 2 + (hi[1] - lo[1]) ** 2 + (hi[2] - lo[2]) ** 2) * LONG * LONG
  const upTo = new Float64Array(indices.length / 3)
  let sum = 0
  let bare = 0
  for (let t = 0; t < upTo.length; t++) {
    const a = indices[t * 3] * 3, b = indices[t * 3 + 1] * 3, c = indices[t * 3 + 2] * 3
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2]
    const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2]
    const area = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx)
    if (Math.max(ux * ux + uy * uy + uz * uz, vx * vx + vy * vy + vz * vz, (vx - ux) ** 2 + (vy - uy) ** 2 + (vz - uz) ** 2) > long2) bare += area
    upTo[t] = sum += area
  }
  return bare > BARE * sum ? upTo : null
}

/** How a mesh is sampled for a fit: at its vertices, or, where they do not
 *  tile it, over its triangles. Asked once, for the counts wanted of it. */
export function scanSampler(mesh: ScanMesh): (wanted: number) => ScanSamples {
  const upTo = areasIfCoarse(mesh)
  if (!upTo) return (wanted) => sampleScan(mesh.positions, mesh.normals, wanted)
  const { positions: p, normals: n } = mesh
  const indices = mesh.indices!
  const total = upTo[upTo.length - 1]
  return (count) => {
    const rand = mulberry32(0x5eed)
    const xyz = new Float64Array(count * 3)
    const normals = n ? new Float64Array(count * 3) : null
    // Even steps along the area, a triangle after its neighbour as the file
    // has them, and a place on it at random.
    for (let i = 0, t = 0; i < count; i++) {
      const at = ((i + rand()) / count) * total
      while (t < upTo.length - 1 && upTo[t] < at) t++
      const a = indices[t * 3] * 3, b = indices[t * 3 + 1] * 3, c = indices[t * 3 + 2] * 3
      let u = rand()
      let v = rand()
      if (u + v > 1) { u = 1 - u; v = 1 - v }
      for (let k = 0; k < 3; k++) xyz[i * 3 + k] = p[a + k] + u * (p[b + k] - p[a + k]) + v * (p[c + k] - p[a + k])
      if (!normals || !n) continue
      // The triangle's own normal: a corner's is the mean of the faces that
      // meet there. The way out is the corners' own.
      const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2]
      const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2]
      const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx
      const out = x * (n[a] + n[b] + n[c]) + y * (n[a + 1] + n[b + 1] + n[c + 1]) + z * (n[a + 2] + n[b + 2] + n[c + 2])
      const l = (out < 0 ? -1 : 1) * (Math.hypot(x, y, z) || 1)
      normals[i * 3] = x / l
      normals[i * 3 + 1] = y / l
      normals[i * 3 + 2] = z / l
    }
    return { xyz, normals, count }
  }
}

/** The triangles that lie whole on the chosen vertices, renumbered to them. */
export function trianglesOn(indices: Uint32Array, vertices: Uint32Array, vertexCount: number): Uint32Array {
  const at = new Int32Array(vertexCount).fill(-1)
  for (let i = 0; i < vertices.length; i++) at[vertices[i]] = i
  const out: number[] = []
  for (let t = 0; t < indices.length; t += 3) {
    const a = at[indices[t]], b = at[indices[t + 1]], c = at[indices[t + 2]]
    if (a >= 0 && b >= 0 && c >= 0) out.push(a, b, c)
  }
  return Uint32Array.from(out)
}
