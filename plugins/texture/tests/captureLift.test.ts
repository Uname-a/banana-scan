// SPDX-License-Identifier: AGPL-3.0-only
// Lifting a known texture off surfaces made by formula: a flat sheet, the
// same turned and tilted, a dome, a knurled cylinder and a cone, each bare
// and with a scanner's scatter. The relief must match the function the
// surface carries within a stated RMS for the base it is read off, the
// automatic pick must take the right base, and a cylinder must unroll true
// to size — the knurl's pitch in millimetres as it is on the part.

import { describe, expect, it } from 'vitest'
import { captureTexture, type CaptureResult } from '../core/capture'
import { framePoint } from '../core/extract'
import { fieldStats } from '../core/heightField'
import { dome, pyramidKnurl, revolve, rotation, sheet, sineBumps, type TestSurface } from './captureMeshes'

/** The RMS between the relief and the surface's own function under each
 *  read cell, both taken about their means (a base passes through the
 *  texture's mean, not its floor). Cells within `border` cells of the
 *  field's edge are left out when asked. */
function reliefError(res: CaptureResult, surf: TestSurface, border = 0): { rms: number; cells: number } {
  const { field, frame } = res
  const u0 = frame.u0
  const v0 = frame.v0
  const got: number[] = []
  const want: number[] = []
  for (let r = border; r < field.rows - border; r++) {
    for (let c = border; c < field.cols - border; c++) {
      const h = field.heights[r * field.cols + c]
      if (Number.isNaN(h)) continue
      const p = framePoint(frame, u0 + (c + 0.5) * field.cell, v0 + (r + 0.5) * field.cell, h)
      got.push(h)
      want.push(surf.heightAt(p))
    }
  }
  const mg = got.reduce((s, x) => s + x, 0) / got.length
  const mw = want.reduce((s, x) => s + x, 0) / want.length
  let ss = 0
  for (let i = 0; i < got.length; i++) ss += (got[i] - mg - (want[i] - mw)) ** 2
  return { rms: Math.sqrt(ss / got.length), cells: got.length }
}

/** The repeat along a field's rows (u) or columns (v), mm: the first peak
 *  of the relief's autocorrelation past its first trough, placed between
 *  cells by a parabola through it and its neighbours. Round the whole turn
 *  the rows wrap. */
function repeatAlong(res: CaptureResult, along: 'u' | 'v', wrap: boolean): number {
  const { cols, rows, cell, heights } = res.field
  const { mean } = fieldStats(res.field)
  const n = along === 'u' ? cols : rows
  const m = along === 'u' ? rows : cols
  const at = (i: number, j: number) => (along === 'u' ? heights[j * cols + i] : heights[i * cols + j]) - mean
  const corr = (lag: number) => {
    let s = 0
    let k = 0
    for (let j = 0; j < m; j++) {
      for (let i = 0; i < n; i++) {
        const i2 = i + lag
        if (i2 >= n && !wrap) break
        const a = at(i, j)
        const b = at(i2 % n, j)
        if (Number.isNaN(a) || Number.isNaN(b)) continue
        s += a * b
        k++
      }
    }
    return k ? s / k : Number.NaN
  }
  const c = Array.from({ length: Math.floor(n / 2) }, (_, lag) => corr(lag))
  let lag = 1
  while (lag + 1 < c.length && !(c[lag] < c[lag - 1] && c[lag] <= c[lag + 1])) lag++
  while (lag + 1 < c.length && !(c[lag] >= c[lag - 1] && c[lag] > c[lag + 1])) lag++
  const [a, b, d] = [c[lag - 1], c[lag], c[lag + 1]]
  const shift = (a - d) / (2 * (a - 2 * b + d))
  return (lag + shift) * cell
}

const A = 0.2
const P = 4
const NOISE = 0.02

describe('a flat sheet carrying sine bumps', () => {
  for (const noise of [0, NOISE]) {
    it(`comes off a plane, the bumps within ${noise ? 'the scatter and ' : ''}0.01 RMS (scatter ${noise})`, () => {
      const surf = sheet({ size: 24, step: 0.3, h: sineBumps(A, P), noise })
      const res = captureTexture(surf.graph)
      expect(res.base.kind).toBe('plane')
      expect(res.auto?.picked).toBe('plane')
      expect(res.auto?.reason).toBe('simplestHolds')
      const err = reliefError(res, surf)
      expect(err.cells).toBeGreaterThan(0.9 * res.field.cols * res.field.rows)
      expect(err.rms).toBeLessThan(0.01 + noise)
      // About A/2, the RMS of the pattern.
      expect(res.signal.signal).toBeGreaterThan(0.09)
      expect(res.signal.signal).toBeLessThan(0.11)
      expect(res.warnings.map((w) => w.code)).not.toContain('shallow')
      expect(res.warnings.map((w) => w.code)).not.toContain('shapeLeft')
    })
  }

  it('reads the cell off the scan: half its mean edge, rounded down', () => {
    const surf = sheet({ size: 12, step: 0.3, h: sineBumps(A, P) })
    const res = captureTexture(surf.graph)
    expect(res.edge).toBeGreaterThan(0.3)
    expect(res.field.cell).toBeLessThanOrEqual(res.edge / 2)
    expect(res.field.cell).toBeGreaterThan(res.edge / 2 / 1.5)
  })

  it('reads only the marked region, or the box', () => {
    const surf = sheet({ size: 24, step: 0.3, h: sineBumps(A, P) })
    const p = surf.graph.positions
    const marked: number[] = []
    for (let v = 0; v < surf.graph.vertexCount; v++) if (p[v * 3] < 0) marked.push(v)
    const half = captureTexture(surf.graph, { region: Uint32Array.from(marked), base: 'plane', cell: 0.2 })
    const whole = captureTexture(surf.graph, { base: 'plane', cell: 0.2 })
    const span = (r: CaptureResult) => r.field.cols * r.field.cell * r.field.rows * r.field.cell
    expect(span(half)).toBeGreaterThan(0.4 * span(whole))
    expect(span(half)).toBeLessThan(0.6 * span(whole))
    expect(reliefError(half, surf).rms).toBeLessThan(0.01)
    const boxed = captureTexture(surf.graph, { box: { min: [-6, -6, -1], max: [6, 6, 1] }, base: 'plane', cell: 0.2 })
    expect(boxed.field.cols * boxed.field.cell).toBeGreaterThan(11)
    expect(boxed.field.cols * boxed.field.cell).toBeLessThan(13)
  })

  it('keeps to the most cells, widening the cell and saying so', () => {
    const surf = sheet({ size: 12, step: 0.3, h: sineBumps(A, P) })
    const res = captureTexture(surf.graph, { cell: 0.05, maxCells: 10_000, base: 'plane' })
    expect(res.field.cols * res.field.rows).toBeLessThanOrEqual(10_000)
    expect(res.warnings.find((w) => w.code === 'widened')).toBeTruthy()
  })
})

describe('the sheet turned and tilted', () => {
  const rot = rotation([0.6, 0.8, 0], 35)
  for (const noise of [0, NOISE]) {
    it(`comes off a plane square to the tilt, the bumps within ${noise ? 'the scatter and ' : ''}0.01 RMS (scatter ${noise})`, () => {
      const surf = sheet({ size: 24, step: 0.3, h: sineBumps(A, P), noise, rot, shift: [5, -3, 12] })
      const res = captureTexture(surf.graph)
      expect(res.base.kind).toBe('plane')
      if (res.base.kind !== 'plane') return
      // The plane's normal is the sheet's, out of it.
      const n = [rot[2], rot[5], rot[8]]
      expect(res.base.normal[0] * n[0] + res.base.normal[1] * n[1] + res.base.normal[2] * n[2]).toBeGreaterThan(Math.cos((0.2 * Math.PI) / 180))
      expect(reliefError(res, surf).rms).toBeLessThan(0.01 + noise)
    })
  }
})

describe('a dome carrying sine bumps', () => {
  for (const noise of [0, NOISE]) {
    it(`comes off the curved base, the bumps within ${noise ? 'the scatter and ' : ''}0.015 RMS (scatter ${noise})`, () => {
      const surf = dome({ R: 50, half: 12, step: 0.3, h: sineBumps(A, P), noise })
      const res = captureTexture(surf.graph)
      expect(res.auto?.picked).toBe('curved')
      expect(res.base.kind).toBe('curved')
      expect(reliefError(res, surf).rms).toBeLessThan(0.015 + noise)
      // A plane leaves the dome's sag in the relief, and says so.
      const flat = captureTexture(surf.graph, { base: 'plane' })
      expect(flat.warnings.map((w) => w.code)).toContain('shapeLeft')
    })
  }

  it('comes off by following the shape, the bumps within 0.015 RMS away from the border', () => {
    const surf = dome({ R: 50, half: 12, step: 0.3, h: sineBumps(A, P) })
    const res = captureTexture(surf.graph, { base: 'follow', followWidth: 12 })
    expect(res.base.kind).toBe('follow')
    // The Gaussian reaches about a third of the cutoff, and is one-sided
    // within it of the border.
    const border = Math.ceil(4 / res.field.cell)
    expect(reliefError(res, surf, border).rms).toBeLessThan(0.015)
  })
})

describe('a free-form hill carrying sine bumps', () => {
  it('follows the shape when no simple base holds, the bumps within 0.015 RMS away from the border', () => {
    const tex = sineBumps(A, P)
    const surf = sheet({ size: 24, step: 0.3, h: (x, y) => 2 * Math.exp(-(x * x + y * y) / 200) + tex(x, y) })
    // The texture alone, for the error: the hill is shape.
    const res = captureTexture(surf.graph)
    expect(res.auto?.candidates.find((c) => c.kind === 'curved')?.holds).toBe(true)
    expect(res.auto?.reason).toBe('shapeLeft')
    expect(res.base.kind).toBe('follow')
    if (res.base.kind !== 'follow') return
    expect(res.base.on).toBe('plane')
    const border = Math.ceil(4 / res.field.cell)
    expect(reliefError(res, { graph: surf.graph, heightAt: (p) => tex(p[0], p[1]) }, border).rms).toBeLessThan(0.015)
  })
})

describe('a cylinder carrying a pyramid knurl', () => {
  const R = 10
  const N = 24
  const pu = (2 * Math.PI * R) / N
  const pv = 2.4
  const D = 0.4
  const rot = rotation([1, 0, 0], 60)
  for (const noise of [0, NOISE]) {
    it(`unrolls true to size, the knurl within ${noise ? 'the scatter and ' : ''}0.02 RMS and its pitch within 1 % (scatter ${noise})`, () => {
      const surf = revolve({ r0: R, length: 24, step: 0.25, h: pyramidKnurl(D, pu, pv), noise, rot, shift: [2, 3, 4] })
      const res = captureTexture(surf.graph)
      expect(res.auto?.picked).toBe('cylinder')
      expect(res.base.kind).toBe('cylinder')
      if (res.base.kind !== 'cylinder' || res.frame.kind !== 'revolve') return
      // Round the outside, along the axis the sheet was turned to.
      expect(res.base.inner).toBe(false)
      const axis = [rot[2], rot[5], rot[8]]
      expect(Math.abs(res.base.axis[0] * axis[0] + res.base.axis[1] * axis[1] + res.base.axis[2] * axis[2])).toBeGreaterThan(Math.cos((0.2 * Math.PI) / 180))
      const radius = res.base.radius
      expect(Math.abs(radius - (R + D / 3))).toBeLessThan(0.05)
      // The whole turn, 2πr wide to within half a cell.
      expect(Math.abs(res.field.cols * res.field.cell - 2 * Math.PI * radius)).toBeLessThanOrEqual(res.field.cell / 2 + 1e-9)
      expect(reliefError(res, surf).rms).toBeLessThan(0.02 + noise)
      // The pitch round is the knurl's 1/N of a turn at the radius read.
      expect(Math.abs(repeatAlong(res, 'u', true) / ((2 * Math.PI * radius) / N) - 1)).toBeLessThan(0.01)
      expect(Math.abs(repeatAlong(res, 'v', false) / pv - 1)).toBeLessThan(0.01)
    })
  }

  it('unrolls a part of the round in one piece, seam in the gap', () => {
    const surf = revolve({ r0: R, length: 24, step: 0.25, h: pyramidKnurl(D, pu, pv), rot, shift: [2, 3, 4] })
    // The vertices within 70° either side of the local +x.
    const p = surf.graph.positions
    const marked: number[] = []
    const inv = (v: number) => {
      const d = [p[v * 3] - 2, p[v * 3 + 1] - 3, p[v * 3 + 2] - 4]
      return [rot[0] * d[0] + rot[3] * d[1] + rot[6] * d[2], rot[1] * d[0] + rot[4] * d[1] + rot[7] * d[2]]
    }
    for (let v = 0; v < surf.graph.vertexCount; v++) {
      const [x, y] = inv(v)
      if (Math.abs(Math.atan2(y, x)) < (70 * Math.PI) / 180) marked.push(v)
    }
    const res = captureTexture(surf.graph, { region: Uint32Array.from(marked), base: 'cylinder' })
    expect(res.base.kind).toBe('cylinder')
    if (res.base.kind !== 'cylinder') return
    const arc = ((140 * Math.PI) / 180) * res.base.radius
    expect(res.field.cols * res.field.cell).toBeGreaterThan(arc - 1)
    expect(res.field.cols * res.field.cell).toBeLessThan(arc + 3 * res.field.cell + 1)
    expect(reliefError(res, surf).rms).toBeLessThan(0.02)
  })
})

describe('a cone carrying sine bumps', () => {
  it('comes off the cone, picked over the cylinder, within 0.02 RMS', () => {
    const surf = revolve({ r0: 8, r1: 12, length: 24, step: 0.25, h: (arc, z) => A * Math.sin((arc / 8) * 12) * Math.sin((2 * Math.PI * z) / P) })
    const res = captureTexture(surf.graph)
    expect(res.auto?.picked).toBe('cone')
    expect(res.base.kind).toBe('cone')
    if (res.base.kind !== 'cone') return
    expect(res.base.halfAngleDeg).toBeCloseTo((Math.atan(4 / 24) * 180) / Math.PI, 0)
    // Read along the cone's normal, the texture laid along the radius is
    // cos φ of itself: within a percent or so here.
    expect(reliefError(res, surf).rms).toBeLessThan(0.02)
    expect(res.warnings.map((w) => w.code)).toContain('stretched')
  })
})
