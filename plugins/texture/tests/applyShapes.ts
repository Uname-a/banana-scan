// SPDX-License-Identifier: AGPL-3.0-only
// Shapes made by formula for the Apply tests: a cube, a box, a flat plate,
// a trough, textures from a function, a layer around one.

import type { Layer, Mapping, Texture } from '../core/types'

export interface Mesh {
  positions: Float32Array
  indices: Uint32Array
}

/** A box from (x0, y0, z0) to (x1, y1, z1): 8 vertices, 12 triangles wound
 *  outward. */
export function box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): Mesh {
  const positions = new Float32Array([
    x0, y0, z0, x1, y0, z0, x1, y1, z0, x0, y1, z0,
    x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1,
  ])
  const indices = new Uint32Array([
    0, 2, 1, 0, 3, 2, // bottom, −z
    4, 5, 6, 4, 6, 7, // top, +z
    0, 1, 5, 0, 5, 4, // −y
    2, 3, 7, 2, 7, 6, // +y
    1, 2, 6, 1, 6, 5, // +x
    3, 0, 4, 3, 4, 7, // −x
  ])
  return { positions, indices }
}

/** A cube of edge `size` about the origin. */
export const cube = (size: number) => box(-size / 2, -size / 2, -size / 2, size / 2, size / 2, size / 2)

/** A flat open plate in z = 0: `nx` × `ny` vertices `spacing` apart from
 *  (x0, y0), wound to face +z. */
export function plate(nx: number, ny: number, spacing: number, x0 = 0, y0 = 0): Mesh {
  const positions = new Float32Array(nx * ny * 3)
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const v = j * nx + i
      positions[v * 3] = x0 + i * spacing
      positions[v * 3 + 1] = y0 + j * spacing
    }
  }
  const tris: number[] = []
  for (let j = 0; j + 1 < ny; j++) {
    for (let i = 0; i + 1 < nx; i++) {
      const a = j * nx + i, b = a + 1, c = a + nx, d = c + 1
      tris.push(a, b, d, a, d, c)
    }
  }
  return { positions, indices: Uint32Array.from(tris) }
}

/** An open concave trough of radius `r` along y: the arc from −`deg` to
 *  +`deg` about its bottom, `around` steps across and `along` vertices from
 *  y = 0 to `length`, facing in towards the axis (up at the bottom). */
export function trough(r: number, deg: number, around: number, length: number, along: number): Mesh {
  const positions: number[] = []
  for (let j = 0; j < along; j++) {
    for (let i = 0; i <= around; i++) {
      const t = ((-deg + (2 * deg * i) / around) * Math.PI) / 180
      positions.push(r * Math.sin(t), (length * j) / (along - 1), r - r * Math.cos(t))
    }
  }
  const row = around + 1
  const tris: number[] = []
  for (let j = 0; j + 1 < along; j++) {
    for (let i = 0; i < around; i++) {
      const a = j * row + i, b = a + 1, c = a + row, d = c + 1
      tris.push(a, b, d, a, d, c)
    }
  }
  return { positions: Float32Array.from(positions), indices: Uint32Array.from(tris) }
}

/** A texture whose cell (i, j) holds f at its centre, mm. */
export function textureOf(cols: number, rows: number, cell: number, f: (u: number, v: number) => number, tiles = { u: true, v: true }): Texture {
  const heights = new Float32Array(cols * rows)
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) heights[j * cols + i] = f((i + 0.5) * cell, (j + 0.5) * cell)
  return { name: 'test', field: { cols, rows, cell, heights }, tiles }
}

export function layerOf(texture: Texture, mapping: Mapping, extra: Partial<Layer> = {}): Layer {
  return {
    id: 1, name: 'layer', texture, mapping,
    placement: { scale: [1, 1], rotationDeg: 0, offset: [0, 0] },
    direction: 'out', blend: 'cover', falloff: { distance: 0, curve: 'linear' }, visible: true,
    ...extra,
  }
}

/** Open edges: those with one triangle alone. */
export function openEdges(indices: Uint32Array): number {
  const seen = new Map<string, number>()
  for (let t = 0; t < indices.length; t += 3) {
    for (let k = 0; k < 3; k++) {
      const a = indices[t + k], b = indices[t + ((k + 1) % 3)]
      const key = a < b ? `${a},${b}` : `${b},${a}`
      seen.set(key, (seen.get(key) ?? 0) + 1)
    }
  }
  let open = 0
  for (const c of seen.values()) if (c === 1) open++
  return open
}

/** The volume a closed mesh holds, by the divergence theorem. */
export function volume(positions: Float32Array, indices: Uint32Array): number {
  let v = 0
  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t] * 3, b = indices[t + 1] * 3, c = indices[t + 2] * 3
    v += positions[a] * (positions[b + 1] * positions[c + 2] - positions[b + 2] * positions[c + 1])
      - positions[a + 1] * (positions[b] * positions[c + 2] - positions[b + 2] * positions[c])
      + positions[a + 2] * (positions[b] * positions[c + 1] - positions[b + 1] * positions[c])
  }
  return v / 6
}

/** Every triangle of a mesh, marked. */
export const all = (indices: Uint32Array) => new Uint8Array(indices.length / 3).fill(1)
