// SPDX-License-Identifier: AGPL-3.0-only
// The PNG reader and writer (T19): round trips at 8 and 16 bits, images
// written here byte by byte with their filters, zlib stream and CRCs worked
// out by hand, so the reader is checked against the specification and not
// only against its own writer; bad files refused with their codes.

import { describe, expect, it } from 'vitest'
import { zlibSync } from 'fflate'
import { decodePng, encodePng, TextureFormatError, crc32, type PngImage } from '../core/png'

/** CRC-32 bit by bit, as the specification's appendix gives it, apart
 *  from the table the reader uses. */
function slowCrc(bytes: number[]): number {
  let c = 0xffffffff
  for (const b of bytes) {
    c ^= b
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1
  }
  return (c ^ 0xffffffff) >>> 0
}

function adler32(bytes: number[]): number {
  let a = 1
  let b = 0
  for (const x of bytes) {
    a = (a + x) % 65521
    b = (b + a) % 65521
  }
  return ((b << 16) | a) >>> 0
}

const u32 = (v: number) => [v >>> 24, (v >>> 16) & 255, (v >>> 8) & 255, v & 255]

function chunkBytes(type: string, data: number[]): number[] {
  const typed = [...type].map((ch) => ch.charCodeAt(0))
  return [...u32(data.length), ...typed, ...data, ...u32(slowCrc([...typed, ...data]))]
}

/** A zlib stream holding `raw` in one stored deflate block: header 78 01,
 *  block header 01 (last, stored), LEN and its complement little-endian,
 *  the bytes, Adler-32 big-endian. */
function storedZlib(raw: number[]): number[] {
  const n = raw.length
  return [0x78, 0x01, 0x01, n & 255, n >>> 8, ~n & 255, (~n >>> 8) & 255, ...raw, ...u32(adler32(raw))]
}

function png(chunks: [string, number[]][]): Uint8Array {
  return Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, ...chunks.flatMap(([t, d]) => chunkBytes(t, d))])
}

const ihdr = (w: number, h: number, depth: number, colorType: number, interlace = 0) =>
  [...u32(w), ...u32(h), depth, colorType, 0, 0, interlace]

function codeOf(fn: () => unknown): string {
  try {
    fn()
  } catch (e) {
    if (e instanceof TextureFormatError) return e.code
    throw e
  }
  return 'no error'
}

describe('png', () => {
  it('table CRC agrees with the bit-by-bit one', () => {
    const data = Array.from({ length: 300 }, (_, i) => (i * 37 + 11) & 255)
    expect(crc32(Uint8Array.from(data))).toBe(slowCrc(data))
    // The check value every CRC-32 is known by.
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926)
  })

  it('reads a 2×2 16-bit grey PNG written byte by byte', () => {
    // Row 0 unfiltered: 0x1234, 0xABCD. Row 1 Up: each byte the one above
    // plus 01 01 10 00, so 0x1335, 0xBBCD.
    const raw = [0, 0x12, 0x34, 0xab, 0xcd, 2, 0x01, 0x01, 0x10, 0x00]
    const bytes = png([['IHDR', ihdr(2, 2, 16, 0)], ['IDAT', storedZlib(raw)], ['IEND', []]])
    const image = decodePng(bytes)
    expect(image).toMatchObject({ width: 2, height: 2, channels: 1, bitDepth: 16, colorType: 0 })
    expect(image.samples).toBeInstanceOf(Uint16Array)
    expect([...image.samples]).toEqual([0x1234, 0xabcd, 0x1335, 0xbbcd])
  })

  it('undoes each of the five filters as the specification defines them', () => {
    // A 3×5 8-bit grey image, row r filtered with filter r; the filtered
    // bytes worked out by hand (Average and Paeth against the row above).
    const want = [10, 20, 30, 15, 25, 40, 20, 22, 50, 5, 100, 200, 7, 9, 250]
    const raw = [
      0, 10, 20, 30,
      1, 15, 10, 15,
      2, 5, 253, 10,
      3, 251, 87, 125,
      4, 2, 165, 150,
    ]
    const bytes = png([['IHDR', ihdr(3, 5, 8, 0)], ['IDAT', storedZlib(raw)], ['IEND', []]])
    expect([...decodePng(bytes).samples]).toEqual(want)
  })

  it('reads 1-bit grey scaled to 8 bits and a palette with transparency', () => {
    const grey = png([['IHDR', ihdr(3, 2, 1, 0)], ['IDAT', storedZlib([0, 0b10100000, 0, 0b01100000])], ['IEND', []]])
    const g = decodePng(grey)
    expect(g).toMatchObject({ bitDepth: 8, sourceBitDepth: 1, channels: 1 })
    expect([...g.samples]).toEqual([255, 0, 255, 0, 255, 255])

    // 2-bit palette indices 0 1 2 3 in one byte; two entries transparent-ish.
    const pal = png([
      ['IHDR', ihdr(4, 1, 2, 3)],
      ['PLTE', [0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 255]],
      ['tRNS', [10, 20]],
      ['IDAT', storedZlib([0, 0b00011011])],
      ['IEND', []],
    ])
    const p = decodePng(pal)
    expect(p.channels).toBe(4)
    expect([...p.samples]).toEqual([0, 0, 0, 10, 255, 0, 0, 20, 0, 255, 0, 255, 0, 0, 255, 255])
  })

  it('reads an Adam7 interlaced image', () => {
    const w = 5
    const h = 6
    const want = Array.from({ length: w * h }, (_, i) => (i * 7) & 255)
    const passes = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]]
    const raw: number[] = []
    for (const [x0, y0, dx, dy] of passes) {
      const cols: number[] = []
      for (let x = x0; x < w; x += dx) cols.push(x)
      if (cols.length === 0) continue
      for (let y = y0; y < h; y += dy) raw.push(0, ...cols.map((x) => want[y * w + x]))
    }
    const bytes = png([['IHDR', ihdr(w, h, 8, 0, 1)], ['IDAT', [...zlibSync(Uint8Array.from(raw))]], ['IEND', []]])
    expect([...decodePng(bytes).samples]).toEqual(want)
  })

  it('round-trips 16-bit and 8-bit images with every filter', () => {
    const w = 17
    const h = 9
    const grey16: PngImage = {
      width: w, height: h, channels: 1, bitDepth: 16,
      samples: Uint16Array.from({ length: w * h }, (_, i) => (i * 2654435761) % 65536),
    }
    const rgba8: PngImage = {
      width: w, height: h, channels: 4, bitDepth: 8,
      samples: Uint8Array.from({ length: w * h * 4 }, (_, i) => (i * 97 + (i >> 3)) & 255),
    }
    const grey8: PngImage = {
      width: w, height: h, channels: 1, bitDepth: 8,
      samples: Uint8Array.from({ length: w * h }, (_, i) => Math.round(127 + 120 * Math.sin(i / 5))),
    }
    for (const image of [grey16, rgba8, grey8]) {
      for (const filter of [0, 1, 2, 3, 4, 'adaptive'] as const) {
        const back = decodePng(encodePng(image, { filter }))
        expect(back).toMatchObject({ width: w, height: h, channels: image.channels, bitDepth: image.bitDepth })
        expect([...back.samples]).toEqual([...image.samples])
      }
    }
  })

  it('refuses a bad CRC, a header too large, an unknown critical chunk, a short stream', () => {
    const good = png([['IHDR', ihdr(2, 2, 16, 0)], ['IDAT', storedZlib([0, 1, 2, 3, 4, 0, 5, 6, 7, 8])], ['IEND', []]])
    expect(decodePng(good).width).toBe(2)
    const broken = good.slice()
    broken[8 + 25 + 10] ^= 0xff // a byte inside the IDAT's data
    expect(codeOf(() => decodePng(broken))).toBe('png-bad-crc')

    const huge = png([['IHDR', ihdr(100_000, 100_000, 16, 0)], ['IDAT', storedZlib([0])], ['IEND', []]])
    expect(codeOf(() => decodePng(huge))).toBe('png-too-large')
    const wide = png([['IHDR', ihdr(40_000, 1, 8, 0)], ['IDAT', storedZlib([0])], ['IEND', []]])
    expect(codeOf(() => decodePng(wide))).toBe('png-too-large')

    const odd = png([['IHDR', ihdr(1, 1, 8, 0)], ['ABCD', [1]], ['IDAT', storedZlib([0, 9])], ['IEND', []]])
    expect(codeOf(() => decodePng(odd))).toBe('png-unknown-critical-chunk')

    const short = png([['IHDR', ihdr(2, 2, 8, 0)], ['IDAT', storedZlib([0, 1, 2])], ['IEND', []]])
    expect(codeOf(() => decodePng(short))).toBe('png-short-data')

    const badFilter = png([['IHDR', ihdr(1, 1, 8, 0)], ['IDAT', storedZlib([7, 1])], ['IEND', []]])
    expect(codeOf(() => decodePng(badFilter))).toBe('png-bad-filter')

    expect(codeOf(() => decodePng(Uint8Array.from([1, 2, 3])))).toBe('png-not-png')
  })
})
