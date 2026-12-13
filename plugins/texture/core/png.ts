// SPDX-License-Identifier: AGPL-3.0-only
// A PNG reader and writer, for the 16-bit height maps a browser's canvas
// cannot read or write (it gives and takes 8 bits a channel only). Written
// from the W3C PNG specification (Portable Network Graphics, Third Edition):
// the chunk layout and CRC-32 of its section 5, the scanline filters of
// section 9 with the Paeth predictor, Adam7 interlacing of section 8, and
// the filter choice its section 12.7 suggests for writers (the row whose
// filtered bytes have the least sum of absolute values). The zlib stream
// itself is fflate's.

import { unzlibSync, zlibSync } from 'fflate'

/** A file that could not be read or written, with a short code the UI words
 *  and the facts behind it (sizes, names, the version found). */
export class TextureFormatError extends Error {
  readonly code: string
  readonly facts: Record<string, string | number>
  constructor(code: string, facts: Record<string, string | number> = {}) {
    const detail = Object.entries(facts).map(([k, v]) => `${k}=${v}`).join(', ')
    super(detail ? `${code} (${detail})` : code)
    this.name = 'TextureFormatError'
    this.code = code
    this.facts = facts
  }
}

/** An image as decoded or to be encoded: `channels` samples a pixel (1 grey,
 *  2 grey and alpha, 3 RGB, 4 RGBA), row by row from the top, at 8 or 16
 *  bits a sample. */
export interface PngImage {
  width: number
  height: number
  channels: 1 | 2 | 3 | 4
  bitDepth: 8 | 16
  samples: Uint8Array | Uint16Array
}

/** A decoded image, with what the file held: grey of 1, 2 or 4 bits comes
 *  out scaled to 8 (every level lands on a whole 8-bit value, so the
 *  fraction of full scale is unchanged) and a palette comes out as RGB, or
 *  RGBA where the file gave the palette transparency. */
export interface DecodedPng extends PngImage {
  colorType: number
  sourceBitDepth: number
}

export interface PngLimits {
  /** The longest side, pixels. */
  side: number
  /** Width × height. */
  pixels: number
  /** The filtered image data once inflated, bytes. */
  inflatedBytes: number
}

/** A 2000 × 2000 tile is 4 M pixels; these leave room for a large scan's
 *  texture and stop a header that claims a gigapixel before anything is
 *  allocated for it. */
export const PNG_LIMITS: PngLimits = {
  side: 32_768,
  pixels: 64 * 1024 * 1024,
  inflatedBytes: 512 * 1024 * 1024,
}

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10]

let crcTable: Uint32Array | null = null

/** The CRC-32 of the PNG specification (the reflected polynomial
 *  0xEDB88320, the one zip and Ethernet use) over the chunk's type and
 *  data. */
export function crc32(bytes: Uint8Array, start = 0, end = bytes.length): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256)
    for (let n = 0; n < 256; n++) {
      let c = n
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
      crcTable[n] = c >>> 0
    }
  }
  let c = 0xffffffff
  for (let i = start; i < end; i++) c = crcTable[(c ^ bytes[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function colorTypeOf(channels: number): number {
  return channels === 1 ? 0 : channels === 2 ? 4 : channels === 3 ? 2 : 6
}

function channelsOf(colorType: number): number {
  switch (colorType) {
    case 0: return 1
    case 2: return 3
    case 3: return 1
    case 4: return 2
    case 6: return 4
    default: return 0
  }
}

const ALLOWED_DEPTHS: Record<number, number[]> = {
  0: [1, 2, 4, 8, 16],
  2: [8, 16],
  3: [1, 2, 4, 8],
  4: [8, 16],
  6: [8, 16],
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c
  const pa = Math.abs(p - a)
  const pb = Math.abs(p - b)
  const pc = Math.abs(p - c)
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c
}

function writeU32(out: Uint8Array, at: number, value: number): void {
  out[at] = value >>> 24
  out[at + 1] = (value >>> 16) & 0xff
  out[at + 2] = (value >>> 8) & 0xff
  out[at + 3] = value & 0xff
}

function readU32(bytes: Uint8Array, at: number): number {
  return ((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) >>> 0
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length)
  writeU32(out, 0, data.length)
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i)
  out.set(data, 8)
  writeU32(out, 8 + data.length, crc32(out, 4, 8 + data.length))
  return out
}

export interface PngEncodeOptions {
  /** One filter for every row (0 none, 1 Sub, 2 Up, 3 Average, 4 Paeth),
   *  or 'adaptive' to choose per row. */
  filter?: 0 | 1 | 2 | 3 | 4 | 'adaptive'
  /** zlib level, 0–9. */
  level?: number
}

/** The image as PNG bytes, not interlaced. Height maps compress best with a
 *  filter chosen row by row: a smooth relief is nearly all small
 *  differences once Up or Paeth has taken the neighbour off. */
export function encodePng(image: PngImage, options: PngEncodeOptions = {}): Uint8Array {
  const { width, height, channels, bitDepth, samples } = image
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    throw new TextureFormatError('png-bad-size', { width, height })
  }
  if (bitDepth !== 8 && bitDepth !== 16) throw new TextureFormatError('png-bad-depth', { bitDepth })
  if (![1, 2, 3, 4].includes(channels)) throw new TextureFormatError('png-bad-channels', { channels })
  if (samples.length !== width * height * channels) {
    throw new TextureFormatError('png-sample-count', { expected: width * height * channels, found: samples.length })
  }
  const bpp = channels * (bitDepth / 8)
  const rowBytes = width * bpp
  // The raw rows, big-endian as the specification stores 16-bit samples.
  const raw = new Uint8Array(rowBytes * height)
  if (bitDepth === 8) {
    for (let i = 0; i < samples.length; i++) raw[i] = samples[i]
  } else {
    for (let i = 0; i < samples.length; i++) {
      const v = samples[i]
      raw[2 * i] = v >>> 8
      raw[2 * i + 1] = v & 0xff
    }
  }
  const filtered = new Uint8Array((rowBytes + 1) * height)
  const trial = new Uint8Array(rowBytes)
  const choice = options.filter ?? 'adaptive'
  for (let y = 0; y < height; y++) {
    const row = y * rowBytes
    const prev = row - rowBytes
    const outAt = y * (rowBytes + 1)
    let bestFilter = 0
    let bestSum = Infinity
    const types = choice === 'adaptive' ? [0, 1, 2, 3, 4] : [choice]
    for (const type of types) {
      let sum = 0
      for (let i = 0; i < rowBytes; i++) {
        const x = raw[row + i]
        const a = i >= bpp ? raw[row + i - bpp] : 0
        const b = y > 0 ? raw[prev + i] : 0
        const c = y > 0 && i >= bpp ? raw[prev + i - bpp] : 0
        let v: number
        switch (type) {
          case 0: v = x; break
          case 1: v = x - a; break
          case 2: v = x - b; break
          case 3: v = x - ((a + b) >> 1); break
          default: v = x - paeth(a, b, c)
        }
        v &= 0xff
        trial[i] = v
        sum += v < 128 ? v : 256 - v
      }
      if (sum < bestSum) {
        bestSum = sum
        bestFilter = type
        filtered[outAt] = type
        filtered.set(trial, outAt + 1)
      }
    }
    filtered[outAt] = bestFilter
  }
  const ihdr = new Uint8Array(13)
  writeU32(ihdr, 0, width)
  writeU32(ihdr, 4, height)
  ihdr[8] = bitDepth
  ihdr[9] = colorTypeOf(channels)
  // Compression 0, filter method 0, no interlace.
  const idat = zlibSync(filtered, { level: (options.level ?? 6) as 6 })
  const parts = [Uint8Array.from(SIGNATURE), chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', new Uint8Array(0))]
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

/** Adam7's seven passes: the first column and row each starts at, and the
 *  step between the pixels it holds. */
const ADAM7 = [
  [0, 0, 8, 8],
  [4, 0, 8, 8],
  [0, 4, 4, 8],
  [2, 0, 4, 4],
  [0, 2, 2, 4],
  [1, 0, 2, 2],
  [0, 1, 1, 2],
] as const

interface SubImage { x0: number; y0: number; dx: number; dy: number; w: number; h: number }

function passes(width: number, height: number, interlaced: boolean): SubImage[] {
  if (!interlaced) return [{ x0: 0, y0: 0, dx: 1, dy: 1, w: width, h: height }]
  return ADAM7.map(([x0, y0, dx, dy]) => ({
    x0, y0, dx, dy,
    w: width > x0 ? Math.ceil((width - x0) / dx) : 0,
    h: height > y0 ? Math.ceil((height - y0) / dy) : 0,
  }))
}

/** Read a PNG: every colour type at every bit depth the specification
 *  allows, interlaced or not, every chunk's CRC checked. The size the
 *  header claims is checked against `limits` before any image memory is
 *  allocated or anything inflated. */
export function decodePng(bytes: Uint8Array, limits: PngLimits = PNG_LIMITS): DecodedPng {
  if (bytes.length < 8 || SIGNATURE.some((v, i) => bytes[i] !== v)) throw new TextureFormatError('png-not-png')
  let at = 8
  let header: { width: number; height: number; bitDepth: number; colorType: number; interlace: number } | null = null
  let palette: Uint8Array | null = null
  let paletteAlpha: Uint8Array | null = null
  const idat: Uint8Array[] = []
  let idatBytes = 0
  let ended = false
  while (!ended) {
    if (at + 12 > bytes.length) throw new TextureFormatError('png-truncated', { at })
    const length = readU32(bytes, at)
    if (length > 0x7fffffff || at + 12 + length > bytes.length) throw new TextureFormatError('png-truncated', { at, length })
    const type = String.fromCharCode(bytes[at + 4], bytes[at + 5], bytes[at + 6], bytes[at + 7])
    const dataAt = at + 8
    const stored = readU32(bytes, dataAt + length)
    const actual = crc32(bytes, at + 4, dataAt + length)
    if (stored !== actual) throw new TextureFormatError('png-bad-crc', { chunk: type, stored, actual })
    const data = bytes.subarray(dataAt, dataAt + length)
    if (!header && type !== 'IHDR') throw new TextureFormatError('png-no-header')
    switch (type) {
      case 'IHDR': {
        if (header || length !== 13) throw new TextureFormatError('png-bad-header')
        const width = readU32(data, 0)
        const height = readU32(data, 4)
        const bitDepth = data[8]
        const colorType = data[9]
        if (!(colorType in ALLOWED_DEPTHS) || !ALLOWED_DEPTHS[colorType].includes(bitDepth)) {
          throw new TextureFormatError('png-unsupported-format', { colorType, bitDepth })
        }
        if (data[10] !== 0 || data[11] !== 0 || data[12] > 1) {
          throw new TextureFormatError('png-unsupported-method', { compression: data[10], filter: data[11], interlace: data[12] })
        }
        if (width < 1 || height < 1) throw new TextureFormatError('png-bad-size', { width, height })
        if (width > limits.side || height > limits.side || width * height > limits.pixels) {
          throw new TextureFormatError('png-too-large', { width, height, side: limits.side, pixels: limits.pixels })
        }
        header = { width, height, bitDepth, colorType, interlace: data[12] }
        break
      }
      case 'PLTE':
        if (length % 3 !== 0 || length === 0 || length > 768) throw new TextureFormatError('png-bad-palette', { length })
        palette = data
        break
      case 'tRNS':
        if (header!.colorType === 3) paletteAlpha = data
        break
      case 'IDAT':
        idat.push(data)
        idatBytes += length
        break
      case 'IEND':
        ended = true
        break
      default:
        // An ancillary chunk (lower-case first letter) may be skipped; a
        // critical one this reader does not know changes what the image is.
        if (!(bytes[at + 4] & 0x20)) throw new TextureFormatError('png-unknown-critical-chunk', { chunk: type })
    }
    at = dataAt + length + 4
  }
  if (!header) throw new TextureFormatError('png-no-header')
  const { width, height, bitDepth, colorType, interlace } = header
  if (colorType === 3 && !palette) throw new TextureFormatError('png-no-palette')
  if (idat.length === 0) throw new TextureFormatError('png-no-data')

  const sourceChannels = channelsOf(colorType)
  const bitsPerPixel = sourceChannels * bitDepth
  const bpp = Math.max(1, bitsPerPixel >> 3)
  const subs = passes(width, height, interlace === 1)
  let expected = 0
  for (const s of subs) if (s.w > 0 && s.h > 0) expected += s.h * (1 + Math.ceil((s.w * bitsPerPixel) / 8))
  if (expected > limits.inflatedBytes) throw new TextureFormatError('png-too-large', { inflated: expected, limit: limits.inflatedBytes })

  const compressed = idat.length === 1 ? idat[0] : new Uint8Array(idatBytes)
  if (idat.length > 1) {
    let o = 0
    for (const part of idat) {
      compressed.set(part, o)
      o += part.length
    }
  }
  // Inflated into a buffer of exactly the size the header implies: fflate
  // stops at its end, so a stream that would inflate to more costs nothing.
  let inflated: Uint8Array
  try {
    inflated = unzlibSync(compressed, { out: new Uint8Array(expected) })
  } catch {
    throw new TextureFormatError('png-bad-data')
  }
  if (inflated.length < expected) throw new TextureFormatError('png-short-data', { expected, found: inflated.length })

  // Samples as the file holds them (grey, grey-alpha, RGB, RGBA or palette
  // index), unfiltered and unpacked, then placed pass by pass.
  const sampleCount = width * height * sourceChannels
  const wide = bitDepth === 16
  const plain: Uint8Array | Uint16Array = wide ? new Uint16Array(sampleCount) : new Uint8Array(sampleCount)
  let offset = 0
  for (const s of subs) {
    if (s.w === 0 || s.h === 0) continue
    const rowBytes = Math.ceil((s.w * bitsPerPixel) / 8)
    let prev: Uint8Array | null = null
    for (let y = 0; y < s.h; y++) {
      const filter = inflated[offset]
      const row = inflated.subarray(offset + 1, offset + 1 + rowBytes)
      offset += rowBytes + 1
      unfilter(filter, row, prev, bpp)
      prev = row
      const py = s.y0 + y * s.dy
      for (let x = 0; x < s.w; x++) {
        const px = s.x0 + x * s.dx
        const base = (py * width + px) * sourceChannels
        for (let ch = 0; ch < sourceChannels; ch++) {
          const k = x * sourceChannels + ch
          let v: number
          if (bitDepth === 16) v = (row[2 * k] << 8) | row[2 * k + 1]
          else if (bitDepth === 8) v = row[k]
          else {
            const bit = k * bitDepth
            v = (row[bit >> 3] >> (8 - bitDepth - (bit & 7))) & ((1 << bitDepth) - 1)
          }
          plain[base + ch] = v
        }
      }
    }
  }

  if (colorType === 3) {
    const entries = palette!.length / 3
    const channels = paletteAlpha ? 4 : 3
    const out = new Uint8Array(width * height * channels)
    for (let i = 0; i < width * height; i++) {
      const index = plain[i]
      if (index >= entries) throw new TextureFormatError('png-bad-palette-index', { index, entries })
      out[i * channels] = palette![3 * index]
      out[i * channels + 1] = palette![3 * index + 1]
      out[i * channels + 2] = palette![3 * index + 2]
      if (channels === 4) out[i * channels + 3] = index < paletteAlpha!.length ? paletteAlpha![index] : 255
    }
    return { width, height, channels, bitDepth: 8, samples: out, colorType, sourceBitDepth: bitDepth }
  }
  if (bitDepth < 8) {
    const scale = 255 / ((1 << bitDepth) - 1)
    for (let i = 0; i < plain.length; i++) plain[i] = plain[i] * scale
  }
  return {
    width,
    height,
    channels: sourceChannels as 1 | 2 | 3 | 4,
    bitDepth: wide ? 16 : 8,
    samples: plain,
    colorType,
    sourceBitDepth: bitDepth,
  }
}

/** Undo one row's filter in place, against the row above as already
 *  unfiltered (none for a pass's first row). */
function unfilter(filter: number, row: Uint8Array, prev: Uint8Array | null, bpp: number): void {
  const n = row.length
  switch (filter) {
    case 0:
      return
    case 1:
      for (let i = bpp; i < n; i++) row[i] = (row[i] + row[i - bpp]) & 0xff
      return
    case 2:
      if (prev) for (let i = 0; i < n; i++) row[i] = (row[i] + prev[i]) & 0xff
      return
    case 3:
      for (let i = 0; i < n; i++) {
        const a = i >= bpp ? row[i - bpp] : 0
        const b = prev ? prev[i] : 0
        row[i] = (row[i] + ((a + b) >> 1)) & 0xff
      }
      return
    case 4:
      for (let i = 0; i < n; i++) {
        const a = i >= bpp ? row[i - bpp] : 0
        const b = prev ? prev[i] : 0
        const c = prev && i >= bpp ? prev[i - bpp] : 0
        row[i] = (row[i] + paeth(a, b, c)) & 0xff
      }
      return
    default:
      throw new TextureFormatError('png-bad-filter', { filter })
  }
}
