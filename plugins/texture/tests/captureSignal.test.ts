// SPDX-License-Identifier: AGPL-3.0-only
// Whether there is a texture to lift: the shallow warning when the texture
// is under about twice the scan's scatter deep, noisy above it, nothing for
// a clear texture; holes inside the outline; too few cells or scan edges per
// repeat; and shape left in a relief a base did not take away.

import { describe, expect, it } from 'vitest'
import { captureTexture } from '../core/capture'
import { makeField } from '../core/heightField'
import { CUTOFF_SIGMA, highPass, shapeLeft, textureSignal } from '../core/signal'
import { reliefGrid } from '../../../src/core/geometry/heightGrid'
import type { HeightField } from '../core/types'
import { sheet, sineBumps, stream } from './captureMeshes'

const NOISE = 0.02
const codes = (w: { code: string }[]) => w.map((x) => x.code)

function fieldOf(cols: number, rows: number, cell: number, f: (u: number, v: number) => number): HeightField {
  const out = makeField(cols, rows, cell)
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) out.heights[r * cols + c] = f((c + 0.5) * cell, (r + 0.5) * cell)
  return out
}

describe('depth against the scatter, on a scanned sheet', () => {
  it('warns of a shallow texture: bumps 0.02 deep in 0.02 of scatter', () => {
    const res = captureTexture(sheet({ size: 16, step: 0.3, h: sineBumps(0.01, 4), noise: NOISE }).graph, { base: 'plane' })
    expect(codes(res.warnings)).toContain('shallow')
    const w = res.warnings.find((x) => x.code === 'shallow')!
    if (w.code !== 'shallow') return
    expect(w.textureDepth).toBeLessThan(2 * w.noise)
    // The scatter read off the scan's vertices is the scatter put in, give
    // or take what the bumps' own bend adds.
    expect(res.noise).toBeGreaterThan(0.6 * NOISE)
    expect(res.noise).toBeLessThan(1.6 * NOISE)
  })

  it('warns of a shallow texture where there is only scatter', () => {
    const res = captureTexture(sheet({ size: 16, step: 0.3, h: () => 0, noise: NOISE }).graph, { base: 'plane' })
    expect(codes(res.warnings)).toContain('shallow')
  })

  it('says noisy, not shallow, at five times the scatter deep', () => {
    const res = captureTexture(sheet({ size: 16, step: 0.3, h: sineBumps(0.05, 4), noise: NOISE }).graph, { base: 'plane' })
    expect(codes(res.warnings)).not.toContain('shallow')
    expect(codes(res.warnings)).toContain('noisy')
  })

  it('says nothing of depth for bumps 0.4 deep in 0.02 of scatter', () => {
    const res = captureTexture(sheet({ size: 16, step: 0.3, h: sineBumps(0.2, 4), noise: NOISE }).graph, { base: 'plane' })
    expect(codes(res.warnings)).not.toContain('shallow')
    expect(codes(res.warnings)).not.toContain('noisy')
    expect(res.depth).toBeGreaterThan(0.35)
    expect(res.depth).toBeLessThan(0.5)
  })
})

describe('holes and repeats, on a scanned sheet', () => {
  const surf = sheet({ size: 16, step: 0.3, h: sineBumps(0.2, 4) })

  it('tells a hole inside the region from the outside round it', () => {
    const p = surf.graph.positions
    const marked: number[] = []
    // A round region with a round hole: the corners outside the circle are
    // no holes; the middle is.
    for (let v = 0; v < surf.graph.vertexCount; v++) {
      const r = Math.hypot(p[v * 3], p[v * 3 + 1])
      if (r < 7.5 && r > 2) marked.push(v)
    }
    const res = captureTexture(surf.graph, { region: Uint32Array.from(marked), base: 'plane' })
    const w = res.warnings.find((x) => x.code === 'holes')
    expect(w).toBeTruthy()
    if (w?.code !== 'holes') return
    // The hole is about (2 / 7.5)² of the disc, the rim's triangles
    // dropped round it widening it a little.
    expect(w.share).toBeGreaterThan(0.05)
    expect(w.share).toBeLessThan(0.15)
    expect(res.emptyShare).toBeGreaterThan(w.share)
  })

  it('counts cells and scan edges across a repeat, and repeats across the region', () => {
    const fine = captureTexture(surf.graph, { base: 'plane', period: 4, cell: 0.1 })
    expect(fine.signal.cellsPerRepeat).toBeCloseTo(40, 6)
    expect(codes(fine.warnings)).not.toContain('coarse')
    expect(codes(fine.warnings)).not.toContain('sparseScan')
    expect(codes(fine.warnings)).not.toContain('fewRepeats')
    const coarse = captureTexture(surf.graph, { base: 'plane', period: 1, cell: 0.2 })
    expect(codes(coarse.warnings)).toContain('coarse')
    expect(codes(coarse.warnings)).toContain('sparseScan')
    const few = captureTexture(surf.graph, { base: 'plane', period: { a: [10, 0], b: [0, 12], confidence: 1 } })
    expect(codes(few.warnings)).toContain('fewRepeats')
  })
})

describe('on fields made by formula', () => {
  it('reads the texture’s own RMS from under the scatter', () => {
    const rand = stream(3)
    const gauss = () => (rand() + rand() + rand() + rand() - 2) * Math.sqrt(3)
    const f = fieldOf(200, 200, 0.1, (u) => 0.1 * Math.sin((2 * Math.PI * u) / 2) + 0.05 * gauss())
    const s = textureSignal(f, { noise: 0.05 })
    // A sine of 0.1 has an RMS of 0.1/√2, and a peak to valley of 0.2.
    expect(s.signal).toBeCloseTo(0.1 / Math.SQRT2, 2)
    expect(s.textureDepth).toBeCloseTo(0.2, 1)
    expect(codes(s.warnings)).toContain('noisy')
  })

  it('finds shape left in a relief, and none in a texture alone', () => {
    const tex = (u: number, v: number) => 0.1 * Math.sin((2 * Math.PI * u) / 1.5) * Math.sin((2 * Math.PI * v) / 1.5)
    const flat = fieldOf(150, 150, 0.1, tex)
    const bowl = fieldOf(150, 150, 0.1, (u, v) => tex(u, v) + 0.01 * ((u - 7.5) ** 2 + (v - 7.5) ** 2))
    expect(shapeLeft(flat)).toBeLessThan(0.01)
    expect(shapeLeft(bowl)).toBeGreaterThan(0.1)
    expect(codes(textureSignal(flat, { noise: 0.005 }).warnings)).not.toContain('shapeLeft')
    expect(codes(textureSignal(bowl, { noise: 0.005 }).warnings)).toContain('shapeLeft')
  })

  describe('a wide cutoff read on a coarser copy', () => {
    const width = 8
    const tex = (u: number, v: number) => 0.1 * Math.sin((2 * Math.PI * u) / 1.5) * Math.sin((2 * Math.PI * v) / 1.5)
    const shaped = () => fieldOf(200, 160, 0.1, (u, v) => tex(u, v) + 0.01 * ((u - 7) ** 2 + 0.5 * (v - 9) ** 2) + 0.3 * Math.sin(u / 4))
    /** RMS of a relief off the texture, both about their means. */
    const offTexture = (relief: Float32Array, f: HeightField) => {
      let n = 0, mr = 0, mt = 0
      for (let i = 0; i < relief.length; i++) {
        if (Number.isNaN(relief[i])) continue
        const c = i % f.cols
        mr += relief[i]
        mt += tex((c + 0.5) * f.cell, ((i - c) / f.cols + 0.5) * f.cell)
        n++
      }
      mr /= n
      mt /= n
      let ss = 0
      for (let i = 0; i < relief.length; i++) {
        if (Number.isNaN(relief[i])) continue
        const c = i % f.cols
        ss += (relief[i] - mr - (tex((c + 0.5) * f.cell, ((i - c) / f.cols + 0.5) * f.cell) - mt)) ** 2
      }
      return Math.sqrt(ss / n)
    }

    it('agrees with the full filter over a whole field', () => {
      const f = shaped()
      const fast = highPass(f, width)
      const full = reliefGrid(f.heights, f.cols, f.rows, (CUTOFF_SIGMA * width) / f.cell)
      let ss = 0
      for (let i = 0; i < fast.length; i++) ss += (fast[i] - full[i]) ** 2
      // On a shape over a millimetre high carrying a texture of 0.05 RMS:
      // within a fiftieth of the texture.
      expect(Math.sqrt(ss / fast.length)).toBeLessThan(0.001)
    })

    it('lifts the texture as near as the full filter does beside a hole and a cut corner', () => {
      const f = shaped()
      for (let r = 70; r < 80; r++) for (let c = 90; c < 104; c++) f.heights[r * 200 + c] = Number.NaN
      for (let r = 0; r < 30; r++) for (let c = 0; c < 30 - r; c++) f.heights[r * 200 + c] = Number.NaN
      const fast = highPass(f, width)
      const full = reliefGrid(f.heights, f.cols, f.rows, (CUTOFF_SIGMA * width) / f.cell)
      for (let i = 0; i < fast.length; i++) expect(Number.isNaN(fast[i])).toBe(Number.isNaN(full[i]))
      // A block cut by the outline averages a few cells of texture, which
      // the full filter weighs one by one: off the true texture by no more
      // than a tenth over what the full filter is.
      expect(offTexture(fast, f)).toBeLessThan(1.1 * offTexture(full, f))
    })
  })

  it('says a field too small to judge is tiny', () => {
    expect(codes(textureSignal(fieldOf(5, 5, 0.1, () => 0), { noise: 0.01 }).warnings)).toEqual(['tiny'])
  })
})
