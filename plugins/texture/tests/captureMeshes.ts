// SPDX-License-Identifier: AGPL-3.0-only
// Textured test surfaces made by formula, as a scanner would hand them over:
// a flat sheet, the same turned and tilted, a dome and a cylinder or cone,
// each carrying a height function along its normal, the vertices scattered a
// little across the surface and, when asked, along it by the scanner's
// noise. Each keeps how to read its own function back at any world point,
// so a test can say what the relief should have been under each cell.

import { buildMeshGraph } from '../../../src/core/geometry/buildGraph'
import type { MeshGraph, Vec3 } from '../../../src/core/types'

/** A deterministic random stream (as mesh-tools' scanLike has it). */
export function stream(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 0x100000000
  }
}

/** About a standard normal draw, from the stream. */
function gaussOf(rand: () => number): () => number {
  return () => (rand() + rand() + rand() + rand() - 2) * Math.sqrt(3)
}

/** A sine bump pattern: A·sin(2πx/p)·sin(2πy/p). */
export const sineBumps = (amplitude: number, period: number) => (x: number, y: number) =>
  amplitude * Math.sin((2 * Math.PI * x) / period) * Math.sin((2 * Math.PI * y) / period)

/** 0 at whole numbers, 1 half way between. */
const tri = (x: number) => 1 - Math.abs(2 * (x - Math.floor(x)) - 1)

/** A pyramid knurl: square pyramids `depth` tall, `pu` by `pv` mm. */
export const pyramidKnurl = (depth: number, pu: number, pv: number) => (u: number, v: number) => depth * Math.min(tri(u / pu), tri(v / pv))

/** A rotation by `deg` about a unit axis, as a 3 × 3 row-major matrix. */
export function rotation(axis: Vec3, deg: number): number[] {
  const a = (deg * Math.PI) / 180
  const c = Math.cos(a)
  const s = Math.sin(a)
  const [x, y, z] = axis
  const t = 1 - c
  return [t * x * x + c, t * x * y - s * z, t * x * z + s * y, t * x * y + s * z, t * y * y + c, t * y * z - s * x, t * x * z - s * y, t * y * z + s * x, t * z * z + c]
}

/** A test surface: the mesh, and the height function read at a world
 *  point. */
export interface TestSurface {
  graph: MeshGraph
  /** The texture's height under a world point, by the surface's own
   *  coordinates. */
  heightAt: (p: Vec3) => number
}

/** Built from local points: turned by `rot` (row-major) and moved by
 *  `shift` into the world. */
function place(local: number[], indices: number[], rot: number[], shift: Vec3): MeshGraph {
  const pos = new Float32Array(local.length)
  for (let i = 0; i < local.length; i += 3) {
    const x = local[i], y = local[i + 1], z = local[i + 2]
    for (let k = 0; k < 3; k++) pos[i + k] = rot[k * 3] * x + rot[k * 3 + 1] * y + rot[k * 3 + 2] * z + shift[k]
  }
  return buildMeshGraph({ kind: 'indexed', positions: pos, indices: Uint32Array.from(indices), keepWinding: true })
}

/** A world point back in local terms. */
function unplace(p: Vec3, rot: number[], shift: Vec3): Vec3 {
  const d = [p[0] - shift[0], p[1] - shift[1], p[2] - shift[2]]
  // The transpose undoes a rotation.
  return [0, 1, 2].map((k) => rot[k] * d[0] + rot[3 + k] * d[1] + rot[6 + k] * d[2]) as Vec3
}

const IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1]

/** Triangles over a (cols + 1) × (rows + 1) lattice of vertices, each quad
 *  split one way or the other at random, wound so the normal is +z for a
 *  lattice laid along +x and +y. With `wrap`, the last column joins the
 *  first. */
function lattice(cols: number, rows: number, rand: () => number, wrap = false): number[] {
  const across = wrap ? cols : cols + 1
  const at = (i: number, j: number) => j * across + (wrap ? i % cols : i)
  const idx: number[] = []
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const a = at(i, j), b = at(i + 1, j), c = at(i + 1, j + 1), d = at(i, j + 1)
      if (rand() < 0.5) idx.push(a, b, c, a, c, d)
      else idx.push(a, b, d, b, c, d)
    }
  }
  return idx
}

/** A square sheet `size` mm across in the local XY plane, facing +z,
 *  carrying `h(x, y)` along z, its vertices `step` apart scattered across
 *  it by a quarter step and along z by `noise` (an RMS); turned by `rot`
 *  and moved by `shift` into the world. */
export function sheet(opts: { size: number; step: number; h: (x: number, y: number) => number; noise?: number; seed?: number; rot?: number[]; shift?: Vec3 }): TestSurface {
  const { size, step, h, noise = 0, seed = 7, rot = IDENTITY, shift = [0, 0, 0] } = opts
  const rand = stream(seed)
  const gauss = gaussOf(rand)
  const n = Math.round(size / step)
  const local: number[] = []
  for (let j = 0; j <= n; j++) {
    for (let i = 0; i <= n; i++) {
      const edge = i === 0 || j === 0 || i === n || j === n
      const x = -size / 2 + i * step + (edge ? 0 : (rand() - 0.5) * 0.5 * step)
      const y = -size / 2 + j * step + (edge ? 0 : (rand() - 0.5) * 0.5 * step)
      local.push(x, y, h(x, y) + noise * gauss())
    }
  }
  const graph = place(local, lattice(n, n, rand), rot, shift)
  return { graph, heightAt: (p) => {
    const q = unplace(p, rot, shift)
    return h(q[0], q[1])
  } }
}

/** A cap of a sphere of radius `R` about the origin, over the square
 *  [-half, half]² seen from +z, carrying `h(x, y)` along the sphere's
 *  normal. */
export function dome(opts: { R: number; half: number; step: number; h: (x: number, y: number) => number; noise?: number; seed?: number }): TestSurface {
  const { R, half, step, h, noise = 0, seed = 11 } = opts
  const rand = stream(seed)
  const gauss = gaussOf(rand)
  const n = Math.round((2 * half) / step)
  const local: number[] = []
  for (let j = 0; j <= n; j++) {
    for (let i = 0; i <= n; i++) {
      const edge = i === 0 || j === 0 || i === n || j === n
      const x = -half + i * step + (edge ? 0 : (rand() - 0.5) * 0.5 * step)
      const y = -half + j * step + (edge ? 0 : (rand() - 0.5) * 0.5 * step)
      const z = Math.sqrt(R * R - x * x - y * y)
      const off = h(x, y) + noise * gauss()
      local.push(x + (off * x) / R, y + (off * y) / R, z + (off * z) / R)
    }
  }
  const graph = place(local, lattice(n, n, rand), IDENTITY, [0, 0, 0])
  // Seen from +z, a point over (x, y) stands on the texture laid off the
  // sphere's point a little nearer the middle: a few steps back along the
  // normal it was moved out by find it.
  return { graph, heightAt: (p) => {
    let x = p[0]
    let y = p[1]
    for (let k = 0; k < 3; k++) {
      const off = h(x, y)
      x = p[0] / (1 + off / R)
      y = p[1] / (1 + off / R)
    }
    return h(x, y)
  } }
}

/** The outside of a cylinder or cone round the local z axis, from z = 0 to
 *  `length`: radius `r0` at z = 0 and `r1` at the far end (r1 = r0 for a
 *  cylinder), all round, carrying `h(arc, z)` along the radius — arc the
 *  length round at `r0`. Vertices `step` apart round and along; turned by
 *  `rot` and moved by `shift`. */
export function revolve(opts: { r0: number; r1?: number; length: number; step: number; h: (arc: number, z: number) => number; noise?: number; seed?: number; rot?: number[]; shift?: Vec3 }): TestSurface {
  const { r0, length, step, h, noise = 0, seed = 13, rot = IDENTITY, shift = [0, 0, 0] } = opts
  const r1 = opts.r1 ?? r0
  const rand = stream(seed)
  const gauss = gaussOf(rand)
  const around = Math.round((2 * Math.PI * r0) / step)
  const rows = Math.round(length / step)
  const local: number[] = []
  for (let j = 0; j <= rows; j++) {
    for (let i = 0; i < around; i++) {
      const edge = j === 0 || j === rows
      const theta = ((i + (edge ? 0 : (rand() - 0.5) * 0.5)) / around) * 2 * Math.PI
      const z = Math.min(length, Math.max(0, j * step + (edge ? 0 : (rand() - 0.5) * 0.5 * step)))
      const rho = r0 + ((r1 - r0) * z) / length
      const off = h(theta * r0, z) + noise * gauss()
      local.push((rho + off) * Math.cos(theta), (rho + off) * Math.sin(theta), z)
    }
  }
  const graph = place(local, lattice(around, rows, rand, true), rot, shift)
  return { graph, heightAt: (p) => {
    const q = unplace(p, rot, shift)
    const theta = ((Math.atan2(q[1], q[0]) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)
    return h(theta * r0, q[2])
  } }
}
