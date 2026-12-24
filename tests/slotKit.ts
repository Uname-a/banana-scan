// SPDX-License-Identifier: AGPL-3.0-only
// A slot as a scan has it: a mesh of the face round it, its wall, and its
// floor or the open far side, evenly sampled and noisy, its edges rounded over
// the little a scan rounds them.
import { buildMeshGraph } from '../src/core/geometry/buildGraph'
import { mulberry32 } from '../src/core/fit/ransac'
import type { MeshGraph, Vec3 } from '../src/core/types'
import { gaussian, unit } from './helpers'

export interface SlotPart {
  length: number
  width: number
  depth: number
  /** The middle of the mouth, the depth's way out of the part, the length's. */
  mouth: Vec3
  out: Vec3
  along: Vec3
  step?: number
  noise?: number
  /** Standing proud instead of cut in. */
  key?: boolean
  /** Its ends square instead of round. */
  square?: boolean
  /** Only this much of the way round, 0 to 1, starting on a flat side. */
  round?: number
}

const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]

export function slotPart(p: SlotPart): MeshGraph {
  const { length, width, depth, step = 0.4, noise = 0, key, square } = p
  const r = width / 2, h = length / 2 - r
  const z = unit(p.out), x = unit(p.along), y = cross(z, x)
  // Once round the outline: a place on it and the way out of the slot there.
  const outline: { a: number; b: number; na: number; nb: number }[] = []
  const flat = Math.max(2, Math.round((2 * h) / step)), arc = Math.max(4, Math.round((Math.PI * r) / step))
  const side = (s: number) => {
    for (let i = 0; i < flat; i++) outline.push({ a: s * (-h + (2 * h * i) / flat), b: -s * r, na: 0, nb: -s })
    if (square) {
      const n = Math.max(2, Math.round(r / step))
      for (let i = 0; i < n; i++) outline.push({ a: s * (h + (r * i) / n), b: -s * r, na: 0, nb: -s })
      for (let i = 0; i < 2 * n; i++) outline.push({ a: s * (h + r), b: s * (-r + (r * i) / n), na: s, nb: 0 })
      for (let i = 0; i < n; i++) outline.push({ a: s * (h + r - (r * i) / n), b: s * r, na: 0, nb: s })
    } else {
      for (let i = 0; i < arc; i++) {
        const t = -Math.PI / 2 + (Math.PI * i) / arc
        outline.push({ a: s * (h + r * Math.cos(t)), b: s * r * Math.sin(t), na: s * Math.cos(t), nb: s * Math.sin(t) })
      }
    }
  }
  side(1)
  side(-1)
  // The section through the wall: over the face, round the edge, down the
  // wall, and in over the floor — how far out from the wall, how deep.
  const rows: [number, number][] = []
  const s = key ? -1 : 1
  for (let i = 12; i >= 1; i--) rows.push([s * (0.3 + i * step), 0])
  rows.push([s * 0.09, -0.09])
  const down = Math.max(2, Math.round((depth - 0.3) / step))
  for (let i = 0; i <= down; i++) rows.push([0, -0.3 - ((depth - 0.3) * i) / down])
  if (key) for (let i = 1; i <= 12; i++) rows.push([i * step, -depth])
  else for (let i = 1; i * step < 0.8 * r; i++) rows.push([-i * step, -depth])
  const rand = mulberry32(11)
  const n = outline.length
  const turns = Math.max(3, Math.floor(n * (p.round ?? 1)))
  const grid = rows.map(([off, dz]) =>
    outline.map((o) => {
      const a = o.a + off * o.na, b = o.b + off * o.nb
      const e = () => gaussian(rand) * noise
      return [0, 1, 2].map((k) => p.mouth[k] + a * x[k] + b * y[k] + dz * z[k] + e()) as Vec3
    }),
  )
  const tris: number[] = []
  for (let j = 0; j + 1 < rows.length; j++) {
    for (let i = 0; i < (turns < n ? turns - 1 : n); i++) {
      const a = grid[j][i], b = grid[j][(i + 1) % n], c = grid[j + 1][(i + 1) % n], d = grid[j + 1][i]
      // The normals out of the part: into a slot, away from a key.
      tris.push(...(key ? [a, c, b, a, d, c] : [a, b, c, a, c, d]).flat())
    }
  }
  return buildMeshGraph({ kind: 'soup', positions: Float32Array.from(tris) })
}

/** The scan vertex nearest a place given along the length, across and down
 *  from the middle of the mouth. */
export function slotVertex(g: MeshGraph, p: SlotPart, a: number, b: number, down: number): number {
  const z = unit(p.out), x = unit(p.along), y = cross(z, x)
  const at = [0, 1, 2].map((k) => p.mouth[k] + a * x[k] + b * y[k] - down * z[k])
  let best = 0, bestD = Infinity
  for (let v = 0; v < g.vertexCount; v++) {
    const d = (g.positions[v * 3] - at[0]) ** 2 + (g.positions[v * 3 + 1] - at[1]) ** 2 + (g.positions[v * 3 + 2] - at[2]) ** 2
    if (d < bestD) {
      bestD = d
      best = v
    }
  }
  return best
}
