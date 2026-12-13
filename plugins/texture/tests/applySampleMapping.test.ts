// SPDX-License-Identifier: AGPL-3.0-only
// Sampling a tile and mapping a part's vertices onto it (T29).

import { describe, expect, it } from 'vitest'
import { sampleTile, tileSampler } from '../core/sample'
import { layerHeightAt, mapVertices, prepareLayer } from '../core/mapping'
import { layerOf, textureOf } from './applyShapes'

describe('sampleTile', () => {
  const tex = textureOf(12, 8, 0.25, (u, v) => Math.sin(u * 3.1) * Math.cos(v * 1.7) + 0.1 * u)
  const s = tileSampler(tex)

  it('reads every cell centre at its own height', () => {
    for (let j = 0; j < 8; j++) {
      for (let i = 0; i < 12; i++) {
        expect(sampleTile(s, (i + 0.5) * 0.25, (j + 0.5) * 0.25)).toBeCloseTo(tex.field.heights[j * 12 + i], 6)
      }
    }
  })

  it('repeats across a tile that closes, both ways', () => {
    for (const [u, v] of [[0.13, 0.41], [2.9, 1.95], [1.01, 0.02]]) {
      const h = sampleTile(s, u, v)
      expect(sampleTile(s, u + 3, v)).toBeCloseTo(h, 6)
      expect(sampleTile(s, u - 6, v)).toBeCloseTo(h, 6)
      expect(sampleTile(s, u, v + 2)).toBeCloseTo(h, 6)
      expect(sampleTile(s, u + 3, v - 4)).toBeCloseTo(h, 6)
    }
  })

  it('mirrors a tile that does not close, so it stays continuous past its edge', () => {
    const open = tileSampler({ ...tex, tiles: { u: false, v: false } })
    // Mirrored about the tile's edge at u = 3.
    expect(sampleTile(open, 3 + 0.1, 1)).toBeCloseTo(sampleTile(open, 3 - 0.1, 1), 6)
    expect(Math.abs(sampleTile(open, 3 + 1e-4, 1) - sampleTile(open, 3 - 1e-4, 1))).toBeLessThan(1e-3)
  })

  it('averages detail finer than a coarse footprint instead of aliasing it', () => {
    const checker = textureOf(16, 16, 0.1, (u, v) => ((Math.floor(u / 0.1) + Math.floor(v / 0.1)) % 2 ? 1 : -1))
    const c = tileSampler(checker)
    expect(Math.abs(sampleTile(c, 0.05, 0.05))).toBeCloseTo(1, 6)
    // Spacing of four cells: the level that averages them away.
    for (const [u, v] of [[0.05, 0.05], [0.37, 0.81], [1.13, 0.52]]) expect(Math.abs(sampleTile(c, u, v, 0.4))).toBeLessThan(0.05)
  })
})

describe('mapping', () => {
  const tile = { width: 4, height: 2 }
  const plain = { scale: [1, 1] as [number, number], rotationDeg: 0, offset: [0, 0] as [number, number] }

  it('planar: a point on the plane reads its coordinates in the plane’s frame, then the placement', () => {
    const p = new Float32Array([4, 6, 3, 1, 2, 3])
    const m = { kind: 'planar' as const, origin: [1, 2, 3] as [number, number, number], normal: [0, 0, 1] as [number, number, number], u: [1, 0, 0] as [number, number, number] }
    const a = mapVertices(p, null, m, plain, tile)
    expect([...a.uv.slice(0, 4)]).toEqual([3, 4, 0, 0])
    const scaled = mapVertices(p, null, m, { scale: [2, 4], rotationDeg: 0, offset: [1, 0] }, tile)
    expect(scaled.uv[0]).toBeCloseTo(1, 6)
    expect(scaled.uv[1]).toBeCloseTo(1, 6)
    // Turned 90°: the part's +v is the tile's +u turned back.
    const turned = mapVertices(p, null, m, { scale: [1, 1], rotationDeg: 90, offset: [0, 0] }, tile)
    expect(turned.uv[0]).toBeCloseTo(4, 5)
    expect(turned.uv[1]).toBeCloseTo(-3, 5)
  })

  it('cylindrical: the arc round the axis and the height along it', () => {
    const r = 3
    const p = new Float32Array([r, 0, 1, 0, r, 2, -r, 0, 0.5])
    const m = { kind: 'cylindrical' as const, origin: [0, 0, 0] as [number, number, number], axis: [0, 0, 1] as [number, number, number], seam: [1, 0, 0] as [number, number, number] }
    const a = mapVertices(p, null, m, plain, tile)
    expect(a.uv[0]).toBeCloseTo(0, 6)
    expect(a.uv[1]).toBeCloseTo(1, 6)
    expect(a.uv[2]).toBeCloseTo((Math.PI / 2) * r, 5)
    expect(a.uv[3]).toBeCloseTo(2, 6)
    expect(a.uv[4]).toBeCloseTo(Math.PI * r, 5)
    // Three whole repeats: a quarter turn is three quarters of a tile.
    const whole = mapVertices(p, null, { ...m, repeats: 3 }, plain, tile)
    expect(whole.uv[2]).toBeCloseTo(3, 5)
    expect(whole.uv[4]).toBeCloseTo(6, 5)
  })

  it('cylindrical with whole repeats closes: the height either side of the seam meets', () => {
    const tex = textureOf(16, 8, 0.25, (u, v) => Math.sin((2 * Math.PI * u) / 4) * 0.2 + u * 0.01 + Math.cos(v * 3) * 0.05)
    const r = 7.3
    const eps = 1e-5
    const p = new Float32Array([r * Math.cos(eps), r * Math.sin(eps), 0.7, r * Math.cos(-eps), r * Math.sin(-eps), 0.7])
    const layer = layerOf(tex, { kind: 'cylindrical', origin: [0, 0, 0], axis: [0, 0, 1], repeats: 5, seam: [1, 0, 0] }, { placement: { scale: [1.3, 1], rotationDeg: 0, offset: [0.4, 0] } })
    const f = prepareLayer(layer, p)
    const a = layerHeightAt(f, 0, p[0], p[1], p[2], 1, 0, 0, 0)
    const b = layerHeightAt(f, 1, p[3], p[4], p[5], 1, 0, 0, 0)
    expect(Math.abs(a - b)).toBeLessThan(1e-4)
    // Without whole repeats the seam shows.
    const open = prepareLayer({ ...layer, mapping: { kind: 'cylindrical', origin: [0, 0, 0], axis: [0, 0, 1], seam: [1, 0, 0] } }, p)
    expect(Math.abs(layerHeightAt(open, 0, p[0], p[1], p[2], 1, 0, 0, 0) - layerHeightAt(open, 1, p[3], p[4], p[5], 1, 0, 0, 0))).toBeGreaterThan(1e-3)
  })

  it('triplanar: a face square to an axis reads that projection alone', () => {
    const p = new Float32Array([5, 1, 2, 1, -5, 2, 1, 2, 5])
    const n = new Float32Array([1, 0, 0, 0, -1, 0, 0, 0, 1])
    const a = mapVertices(p, n, { kind: 'triplanar' }, plain, tile)
    expect(a.projections).toBe(3)
    expect([...a.weights.slice(0, 3)]).toEqual([1, 0, 0])
    expect([...a.weights.slice(3, 6)]).toEqual([0, 1, 0])
    expect([...a.weights.slice(6, 9)]).toEqual([0, 0, 1])
    // +x face: (y, z); −y face: (x, z); +z face: (x, y).
    expect([a.uv[0], a.uv[1]]).toEqual([1, 2])
    expect([a.uv[6 + 2], a.uv[6 + 3]]).toEqual([1, 2])
    expect([a.uv[12 + 4], a.uv[12 + 5]]).toEqual([1, 2])
    // A 45° bevel between +x and +z blends the two evenly.
    const b = mapVertices(new Float32Array([1, 1, 1]), new Float32Array([Math.SQRT1_2, 0, Math.SQRT1_2]), { kind: 'triplanar' }, plain, tile)
    expect(b.weights[0]).toBeCloseTo(0.5, 6)
    expect(b.weights[2]).toBeCloseTo(0.5, 6)
  })

  it('wrapped: u is the share of the way round each section by arc length, times whole repeats', () => {
    // An elliptical tube, 2 by 1, the seam on the long axis.
    const pts: number[] = []
    const around = 64, rows = 12
    for (let j = 0; j < rows; j++) for (let i = 0; i < around; i++) {
      const t = (2 * Math.PI * i) / around
      pts.push(2 * Math.cos(t), Math.sin(t), j * 0.5)
    }
    const p = Float32Array.from(pts)
    const a = mapVertices(p, null, { kind: 'wrapped', origin: [0, 0, 0], axis: [0, 0, 1], repeats: 2, seam: [1, 0, 0] }, plain, tile)
    // A quarter of the way round (by symmetry, the end of the short axis)
    // is a quarter of two tiles of 4: 2.
    const quarter = 5 * around + around / 4
    expect(a.uv[quarter * 2]).toBeCloseTo(2, 1)
    expect(a.uv[quarter * 2 + 1]).toBeCloseTo(2.5, 5)
    // An eighth of the angle is less than an eighth of the arc on this
    // ellipse — the arc runs slow near the long axis's end.
    let arc = 0, total = 0
    const steps = 4000
    for (let k = 0; k < steps; k++) {
      const t0 = (2 * Math.PI * k) / steps, t1 = (2 * Math.PI * (k + 1)) / steps
      const d = Math.hypot(2 * Math.cos(t1) - 2 * Math.cos(t0), Math.sin(t1) - Math.sin(t0))
      total += d
      if (k < steps / 8) arc += d
    }
    const eighth = 5 * around + around / 8
    expect(a.uv[eighth * 2]).toBeCloseTo((arc / total) * 8, 1)
  })
})
