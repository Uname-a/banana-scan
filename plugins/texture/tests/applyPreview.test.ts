// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest'
import { makeProcedural } from '../core/procedural'
import { previewHeights, previewRead } from '../core/preview'
import type { Layer } from '../core/types'

/** A flat square of n × n cells, 1 mm each, facing +z. */
function plate(n: number) {
  const p: number[] = []
  const nrm: number[] = []
  const t: number[] = []
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) p.push(i, j, 0), nrm.push(0, 0, 1)
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const a = j * (n + 1) + i
      t.push(a, a + 1, a + n + 2, a, a + n + 2, a + n + 1)
    }
  }
  return { positions: new Float32Array(p), normals: new Float32Array(nrm), indices: new Uint32Array(t) }
}

const layer = (id: number, depth: number, blend: 'cover' | 'add'): Layer => ({
  id,
  name: `l${id}`,
  texture: makeProcedural({ kind: 'ribs', params: { width: 4, height: 4, depth } }),
  mapping: { kind: 'planar', origin: [0, 0, 0], normal: [0, 0, 1] },
  placement: { scale: [1, 1], rotationDeg: 0, offset: [0, 0] },
  direction: 'out',
  blend,
  falloff: { distance: 0, curve: 'smooth' },
  visible: true,
})

describe('the preview', () => {
  const m = plate(20)
  const n = m.positions.length / 3
  const left = new Float32Array(n)
  const all = new Float32Array(n).fill(1)
  for (let v = 0; v < n; v++) if (m.positions[v * 3] < 10) left[v] = 1

  it('is bare where no layer goes, and within the layer depth where one does', () => {
    const h = previewHeights(m.positions, m.indices, m.normals, [layer(1, 0.5, 'cover')], [left])
    for (let v = 0; v < n; v++) {
      if (left[v]) expect(h[v]).toBeGreaterThanOrEqual(-1e-6), expect(h[v]).toBeLessThanOrEqual(0.5 + 1e-6)
      else expect(Number.isNaN(h[v])).toBe(true)
    }
  })

  it('a later layer covers an earlier one, or adds to it', () => {
    const one = previewHeights(m.positions, m.indices, m.normals, [layer(1, 0.5, 'cover')], [all])
    const two = previewHeights(m.positions, m.indices, m.normals, [layer(2, 0.2, 'cover')], [all])
    const covered = previewHeights(m.positions, m.indices, m.normals, [layer(1, 0.5, 'cover'), layer(2, 0.2, 'cover')], [all, all])
    const added = previewHeights(m.positions, m.indices, m.normals, [layer(1, 0.5, 'cover'), layer(2, 0.2, 'add')], [all, all])
    for (let v = 0; v < n; v++) {
      expect(covered[v]).toBeCloseTo(two[v], 6)
      expect(added[v]).toBeCloseTo(one[v] + two[v], 6)
    }
  })

  it('names a layer finer than the points lie apart, and not one they carry', () => {
    const ribs = (pitch: number, width: number): Layer => ({ ...layer(3, 0.5, 'cover'), name: `ribs ${pitch}`, texture: makeProcedural({ kind: 'ribs', params: { width, height: width, depth: 0.5, pitch } }) })
    // 0.7 mm, not 0.5: ribs of half the grid's step would be read at the
    // same phase at every point, and look flat read sharp as well.
    const fine = previewRead(m.positions, m.indices, m.normals, [ribs(0.7, 4.2)], [all])
    expect(fine.tooFine).toEqual(['ribs 0.7'])
    expect(fine.spacing).toBeGreaterThan(1)
    expect(fine.spacing).toBeLessThan(1.3)
    expect(previewRead(m.positions, m.indices, m.normals, [ribs(8, 16)], [all]).tooFine).toEqual([])
  })
})
