// SPDX-License-Identifier: AGPL-3.0-only
// Height map images (T21): levels to heights at 8 and 16 bits, luminance or
// one channel, inverted, the image's top row the tile's high v; a texture
// out to a bare PNG and back within one step.

import { describe, expect, it } from 'vitest'
import { decodePng } from '../core/png'
import { closesAcross, textureFromImage, textureToPng } from '../core/heightImage'

describe('height map images', () => {
  it('reads 16-bit grey levels as heights, the top row as the high v', () => {
    const samples = Uint16Array.from([0, 65535, 32768, 16384, 1000, 2000])
    const t = textureFromImage({ width: 3, height: 2, channels: 1, bitDepth: 16, samples }, { width: 1.5, depth: 0.4 })
    expect(t.field).toMatchObject({ cols: 3, rows: 2, cell: 0.5 })
    const h = t.field.heights
    // Field row 0 is the image's bottom row.
    expect(h[0]).toBeCloseTo((16384 / 65535) * 0.4, 6)
    expect(h[3]).toBeCloseTo(0, 9)
    expect(h[4]).toBeCloseTo(0.4, 6)
    const inv = textureFromImage({ width: 3, height: 2, channels: 1, bitDepth: 16, samples }, { width: 1.5, depth: 0.4, invert: true })
    expect(inv.field.heights[3]).toBeCloseTo(0.4, 6)
    expect(inv.field.heights[4]).toBeCloseTo(0, 6)
  })

  it('reads RGBA bytes from a canvas by luminance or by one channel', () => {
    // One pixel each: pure red, pure green, white, black with alpha 128.
    const rgba = Uint8Array.from([255, 0, 0, 255, 0, 255, 0, 255, 255, 255, 255, 255, 0, 0, 0, 128])
    const image = { width: 4, height: 1, channels: 4 as const, bitDepth: 8 as const, samples: rgba }
    const lum = textureFromImage(image, { width: 4, depth: 1 }).field.heights
    expect(lum[0]).toBeCloseTo(0.2126, 6)
    expect(lum[1]).toBeCloseTo(0.7152, 6)
    expect(lum[2]).toBeCloseTo(1, 6)
    expect(lum[3]).toBe(0)
    const green = textureFromImage(image, { width: 4, depth: 2, channel: 'g' }).field.heights
    expect([...green]).toEqual([0, 2, 2, 0])
    const alpha = textureFromImage(image, { width: 4, depth: 1, channel: 'a' }).field.heights
    expect(alpha[3]).toBeCloseTo(128 / 255, 6)
  })

  it('resamples the rows when the tile height gives the pixels another shape', () => {
    // A vertical ramp, 4 × 10 pixels, read as a tile 4 × 5 mm: 5 rows.
    const samples = Uint8Array.from({ length: 40 }, (_, i) => Math.floor(i / 4) * 25)
    const t = textureFromImage({ width: 4, height: 10, channels: 1, bitDepth: 8, samples }, { width: 4, height: 5, depth: 1, tiles: { u: true, v: false } })
    expect(t.field).toMatchObject({ cols: 4, rows: 5, cell: 1 })
    // Each new row is the mean of two image rows; the top image row (0) is the high v.
    for (let r = 0; r < 5; r++) {
      const imageRowMid = (5 - 1 - r) * 2 + 0.5
      expect(t.field.heights[r * 4]).toBeCloseTo((imageRowMid * 25) / 255, 6)
    }
  })

  it('finds from its edges whether an image tiles', () => {
    const cols = 32
    const rows = 16
    const wave = new Float64Array(cols * rows)
    const ramp = new Float64Array(cols * rows)
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        wave[r * cols + c] = Math.sin((2 * Math.PI * c) / cols)
        ramp[r * cols + c] = c + r
      }
    }
    expect(closesAcross(wave, cols, rows, false)).toBe(true)
    expect(closesAcross(ramp, cols, rows, false)).toBe(false)
    expect(closesAcross(ramp, cols, rows, true)).toBe(false)
  })

  it('writes a texture as a bare PNG and reads it back within one step', () => {
    const cols = 23
    const rows = 11
    const heights = Float32Array.from({ length: cols * rows }, (_, i) => 0.3 * Math.sin(i * 0.37) - 0.05)
    const texture = { name: 't', field: { cols, rows, cell: 0.1, heights }, tiles: { u: false, v: false } }
    for (const bitDepth of [16, 8] as const) {
      const out = textureToPng(texture, { bitDepth })
      expect(out.width).toBeCloseTo(2.3, 12)
      expect(out.height).toBeCloseTo(1.1, 12)
      const image = decodePng(out.bytes)
      expect(image).toMatchObject({ width: cols, height: rows, bitDepth, channels: 1 })
      const back = textureFromImage(image, { width: out.width, depth: out.max - out.min })
      const step = (out.max - out.min) / (bitDepth === 16 ? 65535 : 255)
      for (let i = 0; i < heights.length; i++) expect(Math.abs(back.field.heights[i] + out.min - heights[i])).toBeLessThanOrEqual(step * 0.5 + 1e-6)
    }
  })
})
