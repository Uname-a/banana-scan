// SPDX-License-Identifier: AGPL-3.0-only
// A height map image to a texture and back. An image says nothing of its
// size or depth, so both are given; its levels are read as linear heights,
// black lowest, as height maps for texturing are made (no gamma is taken
// off: the levels were never light). Luminance uses the ITU-R BT.709
// weights. An image's top row is the tile's high v, so the picture reads
// the right way up in any viewer.

import type { HeightField, Texture } from './types'
import { encodePng, TextureFormatError } from './png'

/** Pixels as png.ts decodes them or as a canvas gives them (RGBA, 8 bits),
 *  row by row from the top. */
export interface ImageSamples {
  width: number
  height: number
  channels: 1 | 2 | 3 | 4
  bitDepth: 8 | 16
  samples: Uint8Array | Uint8ClampedArray | Uint16Array
}

export type HeightChannel = 'luminance' | 'r' | 'g' | 'b' | 'a'

export interface HeightImageOptions {
  /** The tile's width, mm. */
  width: number
  /** The tile's height, mm; absent, the pixels are square. */
  height?: number
  /** The height of white above black, mm. */
  depth: number
  /** What is read as height: luminance, or one channel. */
  channel?: HeightChannel
  /** White lowest instead of black. */
  invert?: boolean
  name?: string
  /** Whether the image closes on itself across u, across v; absent, found
   *  from its edges. */
  tiles?: { u: boolean; v: boolean }
}

/** The fraction of full scale (0–1) each pixel stands for, row by row from
 *  the top. */
function levels(image: ImageSamples, channel: HeightChannel): Float64Array {
  const { width, height, channels, bitDepth, samples } = image
  const count = width * height
  if (samples.length !== count * channels) {
    throw new TextureFormatError('image-sample-count', { expected: count * channels, found: samples.length })
  }
  const full = bitDepth === 16 ? 65535 : 255
  const out = new Float64Array(count)
  const colour = channels >= 3
  const alphaAt = channels === 2 ? 1 : channels === 4 ? 3 : -1
  let pick = -1
  if (channel === 'r') pick = 0
  else if (channel === 'g') pick = colour ? 1 : 0
  else if (channel === 'b') pick = colour ? 2 : 0
  else if (channel === 'a') {
    if (alphaAt < 0) throw new TextureFormatError('image-no-alpha', { channels })
    pick = alphaAt
  }
  for (let i = 0; i < count; i++) {
    const at = i * channels
    let v: number
    if (pick >= 0) v = samples[at + pick]
    else if (colour) v = 0.2126 * samples[at] + 0.7152 * samples[at + 1] + 0.0722 * samples[at + 2]
    else v = samples[at]
    out[i] = v / full
  }
  return out
}

/** Whether a grid's last column runs on into its first about as smoothly as
 *  its columns run into each other: the step across the seam, on average,
 *  no more than twice the step between neighbours. Along v when `alongV`. */
export function closesAcross(values: ArrayLike<number>, cols: number, rows: number, alongV: boolean): boolean {
  const n = alongV ? rows : cols
  const m = alongV ? cols : rows
  if (n < 3) return false
  const at = (i: number, j: number) => (alongV ? values[i * cols + j] : values[j * cols + i])
  let seam = 0
  let inner = 0
  for (let j = 0; j < m; j++) {
    seam += Math.abs(at(0, j) - at(n - 1, j))
    for (let i = 0; i + 1 < n; i++) inner += Math.abs(at(i + 1, j) - at(i, j))
  }
  seam /= m
  inner /= m * (n - 1)
  return seam <= 2 * inner + 1e-12
}

/** A height map image as a texture: the tile `width` × `height` mm with
 *  square cells of width / image width, the image's rows resampled
 *  (linearly) when the height asked for gives the pixels another shape.
 *  Heights run from 0 (black) to `depth` (white). */
export function textureFromImage(image: ImageSamples, options: HeightImageOptions): Texture {
  const { width: cols, height: imageRows } = image
  if (!(options.width > 0) || !Number.isFinite(options.width)) throw new TextureFormatError('image-bad-width', { width: options.width })
  if (!Number.isFinite(options.depth)) throw new TextureFormatError('image-bad-depth', { depth: options.depth })
  if (options.height !== undefined && !(options.height > 0 && Number.isFinite(options.height))) {
    throw new TextureFormatError('image-bad-height', { height: options.height })
  }
  const level = levels(image, options.channel ?? 'luminance')
  const cell = options.width / cols
  const rows = options.height === undefined ? imageRows : Math.max(1, Math.round(options.height / cell))
  const guess = {
    u: closesAcross(level, cols, imageRows, false),
    v: closesAcross(level, cols, imageRows, true),
  }
  const tiles = options.tiles ?? guess
  const heights = new Float32Array(cols * rows)
  const depth = options.depth
  const invert = options.invert ?? false
  for (let r = 0; r < rows; r++) {
    // Field row r (from the low v) is image row imageRows-1-r when no
    // resampling is asked; otherwise the image is read between its rows,
    // across the seam when it tiles in v.
    let a: number
    let b: number
    let t: number
    if (rows === imageRows) {
      a = b = imageRows - 1 - r
      t = 0
    } else {
      const y = (rows - 1 - r + 0.5) * (imageRows / rows) - 0.5
      let y0 = Math.floor(y)
      t = y - y0
      let y1 = y0 + 1
      if (tiles.v) {
        y0 = ((y0 % imageRows) + imageRows) % imageRows
        y1 = ((y1 % imageRows) + imageRows) % imageRows
      } else {
        y0 = Math.min(imageRows - 1, Math.max(0, y0))
        y1 = Math.min(imageRows - 1, Math.max(0, y1))
      }
      a = y0
      b = y1
    }
    for (let c = 0; c < cols; c++) {
      let f = level[a * cols + c] * (1 - t) + level[b * cols + c] * t
      if (invert) f = 1 - f
      heights[r * cols + c] = f * depth
    }
  }
  return {
    name: options.name ?? '',
    field: { cols, rows, cell, heights },
    tiles: { u: tiles.u, v: tiles.v },
    credit: { author: '', licence: '' },
  }
}

/** The field's heights as whole levels of `bitDepth` bits, min to 0 and max
 *  to full scale, row by row from the high v (an image's top). Every height
 *  must be a number: a texture has no empty cells. */
export function quantiseField(field: HeightField, bitDepth: 8 | 16): { samples: Uint8Array | Uint16Array; min: number; max: number } {
  const { cols, rows, heights } = field
  let min = Infinity
  let max = -Infinity
  for (let i = 0; i < heights.length; i++) {
    const h = heights[i]
    if (!Number.isFinite(h)) throw new TextureFormatError('texture-empty-cell', { cell: i, cols, rows })
    if (h < min) min = h
    if (h > max) max = h
  }
  const full = bitDepth === 16 ? 65535 : 255
  const samples = bitDepth === 16 ? new Uint16Array(cols * rows) : new Uint8Array(cols * rows)
  const span = max - min
  const scale = span > 0 ? full / span : 0
  for (let r = 0; r < rows; r++) {
    const from = r * cols
    const to = (rows - 1 - r) * cols
    for (let c = 0; c < cols; c++) samples[to + c] = Math.round((heights[from + c] - min) * scale)
  }
  return { samples, min, max }
}

/** Heights back from whole levels (row by row from the top), level 0 at
 *  `min`, full scale at `max`. */
export function fieldFromLevels(samples: ArrayLike<number>, cols: number, rows: number, cell: number, min: number, max: number, full: number): HeightField {
  const heights = new Float32Array(cols * rows)
  const span = max - min
  for (let r = 0; r < rows; r++) {
    const from = (rows - 1 - r) * cols
    const to = r * cols
    for (let c = 0; c < cols; c++) {
      const t = samples[from + c] / full
      // Written as a blend so full scale gives `max` itself, not a hair off it.
      heights[to + c] = t === 1 ? max : min + t * span
    }
  }
  return { cols, rows, cell, heights }
}

export interface PngOutOptions {
  bitDepth?: 8 | 16
  /** Highest heights black instead of white. */
  invert?: boolean
}

/** The texture as a bare greyscale PNG for other texturing tools: its
 *  lowest height black, its highest white. A PNG cannot say the tile's size
 *  or depth, so they are handed back with it for the UI to tell. */
export function textureToPng(texture: Texture, options: PngOutOptions = {}): { bytes: Uint8Array; min: number; max: number; width: number; height: number } {
  const bitDepth = options.bitDepth ?? 16
  const { samples, min, max } = quantiseField(texture.field, bitDepth)
  if (options.invert) {
    const full = bitDepth === 16 ? 65535 : 255
    for (let i = 0; i < samples.length; i++) samples[i] = full - samples[i]
  }
  const { cols, rows, cell } = texture.field
  const bytes = encodePng({ width: cols, height: rows, channels: 1, bitDepth, samples })
  return { bytes, min, max, width: cols * cell, height: rows * cell }
}
