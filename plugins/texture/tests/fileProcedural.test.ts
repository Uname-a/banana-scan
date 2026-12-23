// SPDX-License-Identifier: AGPL-3.0-only
// The generated starter set (T22): each texture tiles exactly — its height
// function repeats over the tile, and the grid's first column runs on from
// its last and its first row from its last as smoothly as neighbours do —
// and has the depth asked for.

import { describe, expect, it } from 'vitest'
import { makeProcedural, proceduralSampler, PROCEDURAL_TEXTURES, resolveParams, type ProceduralSpec } from '../core/procedural'
import { readTextureFile, writeTextureFile } from '../core/textureFile'

const SPECS: ProceduralSpec[] = [
  { kind: 'knurl', params: { width: 12, height: 10, depth: 0.5, pitch: 1.5, angle: 30 } },
  { kind: 'knurl', params: { width: 10, height: 10, depth: 0.3, pitch: 1.2, angle: 45 } },
  { kind: 'ribs', params: { width: 10, height: 6, depth: 0.4, pitch: 2, profile: 'round' } },
  { kind: 'ribs', params: { width: 10, height: 6, depth: 0.4, pitch: 2, profile: 'v', fill: 0.8 } },
  { kind: 'ribs', params: { width: 10, height: 6, depth: 0.4, pitch: 2, profile: 'square' } },
  { kind: 'hexagons', params: { width: 12, height: 10, depth: 0.6, size: 3, wall: 0.5 } },
  { kind: 'dots', params: { width: 10, height: 10, depth: 0.3, pitch: 2, diameter: 1.2, shape: 'dome' } },
  { kind: 'dots', params: { width: 10, height: 10, depth: 0.3, pitch: 2, diameter: 1, shape: 'flat', staggered: true } },
  { kind: 'pyramids', params: { width: 10, height: 8, depth: 0.8, pitch: 2, top: 0.3 } },
  { kind: 'stipple', params: { width: 8, height: 8, depth: 0.2, spacing: 1, diameter: 0.7, seed: 7 } },
  { kind: 'leather', params: { width: 8, height: 8, depth: 0.25, grain: 2, crease: 0.3, seed: 3 } },
]

function label(s: ProceduralSpec): string {
  return `${s.kind} ${JSON.stringify(s.params)}`
}

describe('generated textures', () => {
  it('lists every kind with defaults that resolve', () => {
    expect(PROCEDURAL_TEXTURES.map((t) => t.kind).sort()).toEqual(['dots', 'hexagons', 'knurl', 'leather', 'pyramids', 'ribs', 'stipple'])
    for (const info of PROCEDURAL_TEXTURES) {
      const p = resolveParams(info.kind)
      for (const param of info.params) expect(p[param.key]).toBe(param.default)
    }
    expect(resolveParams('knurl', { angle: 200 }).angle).toBe(80)
  })

  for (const spec of SPECS) {
    it(`${label(spec)} repeats over its tile and has its depth`, () => {
      const s = proceduralSampler(spec)
      const W = s.cols * s.cell
      const H = s.rows * s.cell
      // The function itself repeats over the tile, to float error.
      for (let k = 0; k < 200; k++) {
        const x = ((k * 0.6180339887) % 1) * W
        const y = ((k * 0.7548776662) % 1) * H
        const v = s.at(x, y)
        expect(Math.abs(s.at(x + W, y) - v)).toBeLessThan(1e-9)
        expect(Math.abs(s.at(x, y + H) - v)).toBeLessThan(1e-9)
        expect(Math.abs(s.at(x - 3 * W, y + 2 * H) - v)).toBeLessThan(1e-9)
      }

      const t = makeProcedural(spec)
      expect(t.tiles).toEqual({ u: true, v: true })
      expect(t.credit?.author).toBe('Banana Scan')
      const { cols, rows, heights } = t.field
      expect(cols).toBe(s.cols)
      expect(rows).toBe(s.rows)
      // Whole repeats near the size asked for.
      expect(Math.abs(W - (spec.params!.width as number))).toBeLessThanOrEqual(W / 2)
      let min = Infinity
      let max = -Infinity
      for (const h of heights) {
        min = Math.min(min, h)
        max = Math.max(max, h)
      }
      const depth = spec.params!.depth as number
      expect(min).toBe(0)
      expect(Math.abs(max - depth)).toBeLessThan(depth * 1e-6)

      // The grid's seams: across the wrap, no bigger a step than the
      // biggest between neighbouring cells inside the tile, that way.
      const at = (c: number, r: number) => heights[r * cols + c]
      let innerU = 0
      let innerV = 0
      for (let r = 0; r < rows; r++) for (let c = 0; c + 1 < cols; c++) innerU = Math.max(innerU, Math.abs(at(c + 1, r) - at(c, r)))
      for (let c = 0; c < cols; c++) for (let r = 0; r + 1 < rows; r++) innerV = Math.max(innerV, Math.abs(at(c, r + 1) - at(c, r)))
      for (let r = 0; r < rows; r++) expect(Math.abs(at(0, r) - at(cols - 1, r))).toBeLessThanOrEqual(innerU + depth * 1e-6)
      for (let c = 0; c < cols; c++) expect(Math.abs(at(c, 0) - at(c, rows - 1))).toBeLessThanOrEqual(innerV + depth * 1e-6)
      // And the first column is the one that would follow the last: the
      // shape one cell past the tile's end is the shape at its start.
      for (let r = 0; r < rows; r += Math.max(1, rows >> 3)) {
        const y = (r + 0.5) * s.cell
        expect(Math.abs(s.at((cols + 0.5) * s.cell, y) - s.at(0.5 * s.cell, y))).toBeLessThan(1e-9)
      }
    })
  }

  it('gives a regular pattern its repeat vectors, and the seed changes a random one', () => {
    const knurl = makeProcedural({ kind: 'knurl', params: { pitch: 1, angle: 45 } })
    const p = knurl.period!
    expect(p.a[0]).toBeCloseTo(1 / Math.SQRT2, 9)
    // The sampler repeats by the period vectors too.
    const s = proceduralSampler({ kind: 'knurl', params: { pitch: 1, angle: 45 } })
    for (const [x, y] of [[0.3, 0.7], [1.1, 2.9]]) {
      expect(s.at(x + p.a[0], y + p.a[1])).toBeCloseTo(s.at(x, y), 9)
      expect(s.at(x + p.b[0], y + p.b[1])).toBeCloseTo(s.at(x, y), 9)
    }
    const a = makeProcedural({ kind: 'stipple', params: { width: 5, height: 5, seed: 1 } }).field.heights
    const b = makeProcedural({ kind: 'stipple', params: { width: 5, height: 5, seed: 2 } }).field.heights
    const again = makeProcedural({ kind: 'stipple', params: { width: 5, height: 5, seed: 1 } }).field.heights
    expect([...again]).toEqual([...a])
    expect([...b]).not.toEqual([...a])
  })

  it('saves to a texture file and reads back', () => {
    const t = makeProcedural({ kind: 'hexagons', params: { width: 8, height: 8 } })
    const { texture, manifest } = readTextureFile(writeTextureFile(t))
    expect(manifest.tiles).toEqual({ u: true, v: true })
    expect(manifest.depth).toEqual({ min: 0, max: Math.fround(0.4), zero: 'floor' })
    expect(texture.period).toEqual(t.period)
  })
})
