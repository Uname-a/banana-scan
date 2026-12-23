// SPDX-License-Identifier: AGPL-3.0-only
// The texture file (T19): a texture written and read back keeps every
// height to within one 16-bit step and its manifest unchanged, with and
// without the raw grid; a file that lies about its members is refused
// before anything is inflated.

import { describe, expect, it } from 'vitest'
import { strToU8, unzipSync, zipSync } from 'fflate'
import type { Texture } from '../core/types'
import { decodePng, encodePng, TextureFormatError } from '../core/png'
import { readTextureFile, readTextureSummary, TEXTURE_FILE_LIMITS, textureManifest, writeTextureFile } from '../core/textureFile'

function codeOf(fn: () => unknown): string {
  try {
    fn()
  } catch (e) {
    if (e instanceof TextureFormatError) return e.code
    throw e
  }
  return 'no error'
}

/** A wavy tile, `cols` × `rows` cells of 0.05 mm, heights about ±0.15 mm. */
function wavy(cols: number, rows: number): Texture {
  const heights = new Float32Array(cols * rows)
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      heights[r * cols + c] = 0.1 * Math.sin((2 * Math.PI * c) / cols) * Math.cos((4 * Math.PI * r) / rows) + 0.05 * Math.sin(c * 0.7 + r * 0.3)
    }
  }
  return {
    name: 'Wavy',
    field: { cols, rows, cell: 0.05, heights },
    tiles: { u: true, v: false },
    period: { a: [2, 0], b: [0.5, 1.5], confidence: 0.9 },
    stats: { sa: 0.07, sq: 0.08, sz: 0.3, maxSlopeDeg: 40, narrowest: 0.3 },
    source: { scan: 'grip.ply', base: 'cylinder', cell: 0.05, noise: 0.01, app: '0.12.0', made: '2026-12-12' },
    recipe: [{ step: 'level', order: 2 }, { step: 'denoise', kind: 'gaussian', width: 0.08 }, { step: 'depth', clamp: [-0.1, 0.1] }],
    credit: { author: 'Someone', licence: 'CC0-1.0' },
  }
}

function withRaw(t: Texture, cols: number, rows: number): Texture {
  const heights = new Float32Array(cols * rows)
  for (let i = 0; i < heights.length; i++) heights[i] = i % 11 === 0 ? NaN : Math.fround(Math.sin(i) * 0.2)
  return { ...t, raw: { cols, rows, cell: 0.04, heights } }
}

function expectWithinStep(a: Texture, b: Texture): void {
  const ha = a.field.heights
  const hb = b.field.heights
  let min = Infinity
  let max = -Infinity
  for (const h of ha) {
    min = Math.min(min, h)
    max = Math.max(max, h)
  }
  const step = (max - min) / 65535
  expect(hb.length).toBe(ha.length)
  let worst = 0
  for (let i = 0; i < ha.length; i++) worst = Math.max(worst, Math.abs(ha[i] - hb[i]))
  expect(worst).toBeLessThanOrEqual(step)
}

/** The bytes of a zip with the central directory's uncompressed size of
 *  `member` set to `size`. */
function claimSize(zip: Uint8Array, member: string, size: number): Uint8Array {
  const out = zip.slice()
  const name = strToU8(member)
  for (let i = 0; i + 46 < out.length; i++) {
    if (out[i] !== 0x50 || out[i + 1] !== 0x4b || out[i + 2] !== 0x01 || out[i + 3] !== 0x02) continue
    const n = out[i + 28] | (out[i + 29] << 8)
    if (n === name.length && name.every((b, k) => out[i + 46 + k] === b)) {
      new DataView(out.buffer).setUint32(i + 24, size, true)
      return out
    }
  }
  throw new Error(`no ${member} in the directory`)
}

describe('bananatex file', () => {
  it('round-trips without the raw grid: heights within one step, manifest unchanged', () => {
    const t = wavy(40, 30)
    const bytes = writeTextureFile(t)
    const { texture, manifest } = readTextureFile(bytes)
    expectWithinStep(t, texture)
    expect(manifest).toStrictEqual(textureManifest(t))
    expect(manifest).toMatchObject({ format: 'bananatex', version: 1, tile: { width: 2, height: 1.5, cols: 40, rows: 30 } })
    expect(manifest.raw).toBeUndefined()
    expect(texture.raw).toBeUndefined()
    expect(texture.field.cell).toBeCloseTo(0.05, 12)
    expect(texture.tiles).toEqual(t.tiles)
    expect(texture.period).toEqual(t.period)
    expect(texture.stats).toEqual(t.stats)
    expect(texture.source).toEqual(t.source)
    expect(texture.recipe).toEqual(t.recipe)
    expect(texture.credit).toEqual(t.credit)
    // Written again from what was read, it reads the same.
    expect(readTextureFile(writeTextureFile(texture)).manifest).toStrictEqual(manifest)
    // Lowest and highest come back exactly: they are the manifest's range.
    expect(Math.min(...texture.field.heights)).toBe(manifest.depth.min)
    expect(Math.max(...texture.field.heights)).toBe(manifest.depth.max)
  })

  it('round-trips the raw grid bit for bit, its empty cells kept', () => {
    const t = withRaw(wavy(24, 20), 33, 21)
    const bytes = writeTextureFile(t)
    const { texture, manifest } = readTextureFile(bytes)
    expect(manifest.raw).toEqual({ file: 'raw.f32', cols: 33, rows: 21, cell: 0.04 })
    expectWithinStep(t, texture)
    const a = t.raw!.heights
    const b = texture.raw!.heights
    expect(b.length).toBe(a.length)
    for (let i = 0; i < a.length; i++) expect(Object.is(a[i], b[i]) || (Number.isNaN(a[i]) && Number.isNaN(b[i]))).toBe(true)
    expect(readTextureFile(writeTextureFile(texture)).manifest).toStrictEqual(manifest)
    // Left out when asked.
    expect(readTextureFile(writeTextureFile(t, { raw: false })).manifest.raw).toBeUndefined()
  })

  it('holds a 16-bit grey height map with the high v at the top, and a small preview', () => {
    const t = wavy(300, 120)
    const bytes = writeTextureFile(t)
    const members = unzipSync(bytes)
    expect(Object.keys(members).sort()).toEqual(['height.png', 'preview.png', 'texture.json'])
    const height = decodePng(members['height.png'])
    expect(height).toMatchObject({ width: 300, height: 120, channels: 1, bitDepth: 16 })
    // The image's top row is the field's last.
    const top = t.field.heights.subarray(119 * 300, 120 * 300)
    const { min, max } = JSON.parse(new TextDecoder().decode(members['texture.json'])).depth
    for (let c = 0; c < 300; c += 37) expect(Math.abs(min + (height.samples[c] / 65535) * (max - min) - top[c])).toBeLessThanOrEqual((max - min) / 65535)
    const { manifest, preview } = readTextureSummary(bytes)
    expect(manifest.name).toBe('Wavy')
    const shade = decodePng(preview!)
    expect(shade).toMatchObject({ width: 256, height: 102, channels: 1, bitDepth: 8 })
    // Shaded, not flat.
    expect(Math.max(...shade.samples) - Math.min(...shade.samples)).toBeGreaterThan(50)
  })

  it('refuses a zip claiming huge members before inflating them', () => {
    const bytes = writeTextureFile(withRaw(wavy(20, 10), 20, 10))
    expect(codeOf(() => readTextureFile(claimSize(bytes, 'height.png', 0xfffffff0)))).toBe('texture-member-too-large')
    // A deflated member claiming more than deflate can pack into its bytes
    // (1032 to one) is refused by the zip reader itself, since fflate 0.8.4.
    expect(codeOf(() => readTextureFile(claimSize(bytes, 'texture.json', 0x40000000)))).toBe('texture-not-a-zip')
    // One that is as large as it says, a byte over the limit, is refused here.
    const huge = zipSync({ ...unzipSync(bytes), 'texture.json': new Uint8Array(TEXTURE_FILE_LIMITS.manifestBytes + 1) })
    expect(codeOf(() => readTextureFile(huge))).toBe('texture-member-too-large')
    // raw.f32 is held to exactly the size the manifest gives it.
    expect(codeOf(() => readTextureFile(claimSize(bytes, 'raw.f32', 20 * 10 * 4 + 1)))).toBe('texture-member-too-large')
    // So is a manifest claiming a grid beyond the limits.
    const members = unzipSync(bytes)
    const manifest = JSON.parse(new TextDecoder().decode(members['texture.json']))
    manifest.tile = { width: 100000, height: 100000, cols: 100000, rows: 100000 }
    const big = zipSync({ ...members, 'texture.json': strToU8(JSON.stringify(manifest)) })
    expect(codeOf(() => readTextureFile(big))).toBe('texture-too-large')
  })

  it('refuses what is not a version-1 texture file, or disagrees with itself', () => {
    const bytes = writeTextureFile(wavy(20, 10))
    const members = unzipSync(bytes)
    const manifest = JSON.parse(new TextDecoder().decode(members['texture.json']))
    const remade = (m: object, extra: Record<string, Uint8Array> = {}, drop: string[] = []) => {
      const files: Record<string, Uint8Array> = { ...members, 'texture.json': strToU8(JSON.stringify(m)), ...extra }
      for (const d of drop) delete files[d]
      return zipSync(files)
    }
    expect(codeOf(() => readTextureFile(Uint8Array.from([1, 2, 3, 4])))).toBe('texture-not-a-zip')
    expect(codeOf(() => readTextureFile(remade({ ...manifest, version: 2 })))).toBe('texture-unknown-version')
    expect(codeOf(() => readTextureFile(remade({ ...manifest, format: 'other' })))).toBe('texture-not-bananatex')
    expect(codeOf(() => readTextureFile(remade(manifest, {}, ['height.png'])))).toBe('texture-missing-member')
    expect(codeOf(() => readTextureFile(remade(manifest, {}, ['texture.json'])))).toBe('texture-missing-member')
    expect(codeOf(() => readTextureFile(remade({ ...manifest, tile: { ...manifest.tile, cols: 21, width: 1.05 } })))).toBe('texture-size-mismatch')
    expect(codeOf(() => readTextureFile(remade({ ...manifest, tile: { ...manifest.tile, height: 0.7 } })))).toBe('texture-cells-not-square')
    expect(codeOf(() => readTextureFile(remade({ ...manifest, depth: { ...manifest.depth, zero: 'middle' } })))).toBe('texture-bad-manifest')
    expect(codeOf(() => readTextureFile(remade({ ...manifest, raw: { file: 'raw.f32', cols: 5, rows: 5, cell: 0.1 } })))).toBe('texture-missing-member')
    expect(codeOf(() => readTextureFile(remade({ ...manifest, recipe: [{ step: 'explode' }] })))).toBe('texture-bad-manifest')
    const colour = encodePng({ width: 20, height: 10, channels: 3, bitDepth: 8, samples: new Uint8Array(600) })
    expect(codeOf(() => readTextureFile(remade(manifest, { 'height.png': colour })))).toBe('texture-height-not-grey')
    const shortRaw = remade({ ...manifest, raw: { file: 'raw.f32', cols: 5, rows: 5, cell: 0.1 } }, { 'raw.f32': new Uint8Array(96) })
    expect(codeOf(() => readTextureFile(shortRaw))).toBe('texture-size-mismatch')
  })

  it('will not write a texture with an empty cell', () => {
    const t = wavy(10, 10)
    t.field.heights[5] = NaN
    expect(codeOf(() => writeTextureFile(t))).toBe('texture-empty-cell')
  })
})
