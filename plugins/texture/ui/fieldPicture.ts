// SPDX-License-Identifier: AGPL-3.0-only
// A height field as a picture: shaded as if lit from the upper left, which is
// how a relief reads at a glance — a knurl's pyramids, a grain's pits — or
// coloured by height on one of the app's colour ramps, which is how its depth
// is read. Pure pixels, no canvas, so the library's thumbnails and the height
// view draw alike and a test can look at them.

import { colormapById, rampColor } from '../../../src/core/field/colormap'
import type { HeightField } from '../core/types'

export type FieldLook = 'shade' | 'ramp'

/** Grey for a cell with nothing in it, as the app's unmeasured surface. */
const EMPTY = [126, 131, 138] as const

/** The field's valid heights' low and high ends, a few per mille in from the
 *  extremes so one spike does not wash the rest out. */
export function fieldRange(field: HeightField): [number, number] {
  const valid: number[] = []
  const h = field.heights
  const step = Math.max(1, Math.floor(h.length / 200_000))
  for (let i = 0; i < h.length; i += step) if (!Number.isNaN(h[i])) valid.push(h[i])
  if (valid.length === 0) return [0, 0]
  valid.sort((a, b) => a - b)
  const at = (q: number) => valid[Math.min(valid.length - 1, Math.max(0, Math.round(q * (valid.length - 1))))]
  return [at(0.002), at(0.998)]
}

/**
 * RGBA, four bytes a pixel, rows from the top — the field's high v at the
 * top, as a map is read. `width` × `height` pixels sample the field (or the
 * part of it from `from` mm in u and v, `span` mm across) nearest-cell; a
 * tile is drawn `repeat` times each way, for the look of it repeated.
 */
export function fieldRgba(
  field: HeightField,
  width: number,
  height: number,
  look: FieldLook,
  { from = [0, 0], span, repeat = 1, colormap = 'viridis', range }: { from?: [number, number]; span?: [number, number]; repeat?: number; colormap?: string; range?: [number, number] } = {},
): Uint8ClampedArray {
  const { cols, rows, cell, heights } = field
  const out = new Uint8ClampedArray(width * height * 4)
  const spanU = span?.[0] ?? cols * cell * repeat
  const spanV = span?.[1] ?? rows * cell * repeat
  const [lo, hi] = range ?? fieldRange(field)
  const map = colormapById(colormap)
  const rgb: [number, number, number] = [0, 0, 0]
  // The shading's slope is exaggerated so a relief a few hundredths deep on
  // a tile tens of millimetres wide still shows: scaled to the field's own
  // depth against its cell.
  const depth = Math.max(hi - lo, 1e-9)
  const gain = (2 * cell) / depth
  const wrap = (i: number, n: number) => ((i % n) + n) % n
  const at = (c: number, r: number) => heights[wrap(r, rows) * cols + wrap(c, cols)]
  for (let y = 0; y < height; y++) {
    const v = from[1] + ((height - 1 - y + 0.5) / height) * spanV
    const r = Math.floor(v / cell)
    for (let x = 0; x < width; x++) {
      const u = from[0] + ((x + 0.5) / width) * spanU
      const c = Math.floor(u / cell)
      const o = (y * width + x) * 4
      out[o + 3] = 255
      const inside = repeat > 1 || (c >= 0 && c < cols && r >= 0 && r < rows)
      const z = inside ? at(c, r) : NaN
      if (Number.isNaN(z)) {
        out[o] = EMPTY[0]
        out[o + 1] = EMPTY[1]
        out[o + 2] = EMPTY[2]
        continue
      }
      if (look === 'ramp') {
        rampColor(map, Math.min(1, Math.max(0, (z - lo) / depth)), rgb)
        out[o] = rgb[0]
        out[o + 1] = rgb[1]
        out[o + 2] = rgb[2]
        continue
      }
      const zl = at(c - 1, r), zr = at(c + 1, r), zd = at(c, r - 1), zu = at(c, r + 1)
      const dx = (Number.isNaN(zr) ? z : zr) - (Number.isNaN(zl) ? z : zl)
      const dy = (Number.isNaN(zu) ? z : zu) - (Number.isNaN(zd) ? z : zd)
      const nx = -dx * gain, ny = -dy * gain
      // Lit from the upper left and a little in front.
      const lambert = (nx * -0.55 + ny * 0.55 + 0.63) / Math.hypot(nx, ny, 1)
      const shade = Math.min(255, Math.max(0, 40 + 205 * lambert))
      out[o] = shade
      out[o + 1] = shade
      out[o + 2] = shade
    }
  }
  return out
}
