// SPDX-License-Identifier: AGPL-3.0-only
// Made-up meshes whose true shape is known, for the edits that change a
// scan's shape: a block with its edges rounded, a sheet with a boss on it.
import type { Vec3 } from '../../../src/core/types'

export interface Made {
  positions: Float32Array
  indices: Uint32Array
}

/** Points nearer than a thousandth made one. */
export function welded(corners: Vec3[]): Made {
  const ids = new Map<string, number>()
  const positions: number[] = []
  const indices = corners.map((c) => {
    const key = c.map((v) => Math.round(v * 1e3) + 0).join()
    let id = ids.get(key)
    if (id === undefined) {
      ids.set(key, (id = ids.size))
      positions.push(...c)
    }
    return id
  })
  const tri: number[] = []
  for (let t = 0; t < indices.length; t += 3) {
    const [a, b, c] = indices.slice(t, t + 3)
    if (a !== b && b !== c && c !== a) tri.push(a, b, c)
  }
  return { positions: Float32Array.from(positions), indices: Uint32Array.from(tri) }
}

/** A closed box, half-sizes `half`, its faces cut into squares about `step`. */
export function blockMesh(half: Vec3, step: number, place: (p: Vec3) => Vec3 = (p) => p): Made {
  const out: Vec3[] = []
  for (let k = 0; k < 3; k++) {
    const [i, j] = [(k + 1) % 3, (k + 2) % 3]
    const ni = Math.round((2 * half[i]) / step)
    const nj = Math.round((2 * half[j]) / step)
    for (const side of [1, -1]) {
      const at = (a: number, b: number): Vec3 => {
        const p: Vec3 = [0, 0, 0]
        p[k] = side * half[k]
        p[i] = -half[i] + (2 * half[i] * a) / ni
        p[j] = -half[j] + (2 * half[j] * b) / nj
        return p
      }
      for (let a = 0; a < ni; a++) for (let b = 0; b < nj; b++) {
        const q = [at(a, b), at(a + 1, b), at(a + 1, b + 1), at(a, b), at(a + 1, b + 1), at(a, b + 1)]
        out.push(...(side > 0 ? q : [q[0], q[2], q[1], q[3], q[5], q[4]]))
      }
    }
  }
  const mesh = welded(out)
  for (let v = 0; v < mesh.positions.length; v += 3) mesh.positions.set(place([mesh.positions[v], mesh.positions[v + 1], mesh.positions[v + 2]]), v)
  return mesh
}

/** Each point put on the block with its edges rounded to `r`, and scattered
 *  by `noise` along the surface's normal. */
export const rounded = (half: Vec3, r: number, noise: () => number = () => 0) => (p: Vec3): Vec3 => {
  const core = p.map((v, k) => Math.max(-half[k] + r, Math.min(half[k] - r, v)))
  const d = p.map((v, k) => v - core[k])
  const l = Math.hypot(...d)
  return core.map((c, k) => c + ((r + noise()) * d[k]) / l) as Vec3
}

/** A sheet over [−w, w] × [−h, h], its height `z`; triangles `drop` says no
 *  to are left out. */
export function sheetMesh(w: number, h: number, step: number, z: (x: number, y: number) => number, drop: (x: number, y: number) => boolean = () => false): Made {
  const out: Vec3[] = []
  const ni = Math.round((2 * w) / step)
  const nj = Math.round((2 * h) / step)
  const at = (a: number, b: number): Vec3 => {
    const x = -w + (2 * w * a) / ni
    const y = -h + (2 * h * b) / nj
    return [x, y, z(x, y)]
  }
  for (let a = 0; a < ni; a++) for (let b = 0; b < nj; b++) {
    for (const t of [[at(a, b), at(a + 1, b), at(a + 1, b + 1)], [at(a, b), at(a + 1, b + 1), at(a, b + 1)]]) {
      if (!drop((t[0][0] + t[1][0] + t[2][0]) / 3, (t[0][1] + t[1][1] + t[2][1]) / 3)) out.push(...t)
    }
  }
  return welded(out)
}

export const verticesWhere = (m: Made, take: (p: Vec3) => boolean): Uint32Array =>
  Uint32Array.from({ length: m.positions.length / 3 }, (_, v) => v).filter((v) => take([m.positions[v * 3], m.positions[v * 3 + 1], m.positions[v * 3 + 2]]))

/** Edges by how many triangles have them, and the volume enclosed. */
export function figures(m: Made): { open: number; bad: number; volume: number; flipped: number } {
  const n = m.positions.length / 3
  const uses = new Map<number, number>()
  let volume = 0
  let flipped = 0
  const directed = new Set<number>()
  for (let t = 0; t < m.indices.length; t += 3) {
    const [a, b, c] = m.indices.slice(t, t + 3)
    for (const [p, q] of [[a, b], [b, c], [c, a]]) {
      const key = Math.min(p, q) * n + Math.max(p, q)
      uses.set(key, (uses.get(key) ?? 0) + 1)
      if (directed.has(p * n + q)) flipped++
      directed.add(p * n + q)
    }
    const p = (v: number, k: number) => m.positions[v * 3 + k]
    volume += (p(a, 0) * (p(b, 1) * p(c, 2) - p(b, 2) * p(c, 1)) - p(a, 1) * (p(b, 0) * p(c, 2) - p(b, 2) * p(c, 0)) + p(a, 2) * (p(b, 0) * p(c, 1) - p(b, 1) * p(c, 0))) / 6
  }
  const all = [...uses.values()]
  return { open: all.filter((u) => u === 1).length, bad: all.filter((u) => u > 2).length, volume, flipped }
}
