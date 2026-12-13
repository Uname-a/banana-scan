// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest'
import { floodByNormal } from '../../../src/core/fit/regionGrow'
import { buildMeshGraph } from '../../../src/core/geometry/buildGraph'
import type { MeshGraph } from '../../../src/core/types'
import { bucketSurface } from '../core/bucket'

/** A closed tube of radius `r` and length `h` along z, `seg` facets round
 *  and `rings` rows up, capped flat at both ends. */
function cappedTube(r: number, h: number, seg: number, rings: number): MeshGraph {
  const p: number[] = []
  const t: number[] = []
  for (let j = 0; j <= rings; j++) {
    for (let i = 0; i < seg; i++) {
      const a = (2 * Math.PI * i) / seg
      p.push(r * Math.cos(a), r * Math.sin(a), (h * j) / rings)
    }
  }
  for (let j = 0; j < rings; j++) {
    for (let i = 0; i < seg; i++) {
      const a = j * seg + i
      const b = j * seg + ((i + 1) % seg)
      t.push(a, b, b + seg, a, b + seg, a + seg)
    }
  }
  // Each cap a fan round a middle point, wound to face out.
  const bottom = p.length / 3
  p.push(0, 0, 0)
  const top = p.length / 3
  p.push(0, 0, h)
  for (let i = 0; i < seg; i++) {
    t.push(bottom, (i + 1) % seg, i)
    t.push(top, rings * seg + i, rings * seg + ((i + 1) % seg))
  }
  return buildMeshGraph({ kind: 'indexed', positions: new Float32Array(p), indices: new Uint32Array(t) })
}

describe('the bucket', () => {
  // Facets 15° apart: a fill by a 10° angle stops at the first facet edge.
  const g = cappedTube(15, 60, 24, 20)
  const side = 5 * 24 + 3

  it('by angle stops at a facet edge steeper than its limit', () => {
    const narrow = floodByNormal(g, side, 10)
    expect(narrow.length).toBeLessThan(g.vertexCount / 4)
  })

  it('by surface fills the whole round wall in one click, and not the caps', () => {
    const found = bucketSurface(g, side)
    expect(found).not.toBeNull()
    expect(found!.kind).toBe('cylinder')
    const set = new Set(found!.vertices)
    // Every wall vertex is in; the caps' middle points are not.
    for (let v = 0; v < 21 * 24; v++) expect(set.has(v)).toBe(true)
    expect(set.has(g.vertexCount - 1)).toBe(false)
    expect(set.has(g.vertexCount - 2)).toBe(false)
  })

  it('by surface fills a flat cap cut as a fan, too coarse to fit, as a face', () => {
    const found = bucketSurface(g, g.vertexCount - 1)
    expect(found?.kind).toBe('face')
    expect(found!.vertices.length).toBeGreaterThanOrEqual(25)
    expect(found!.vertices.length).toBeLessThan(60)
  })
})
