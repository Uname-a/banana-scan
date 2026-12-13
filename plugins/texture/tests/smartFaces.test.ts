// SPDX-License-Identifier: AGPL-3.0-only
// T38: faces with the surface each is and its numbers — a CAD screwdriver
// densified into its cone, its cylinder and its flats; a scanned bore's
// strips joined into one inward cylinder.

import { describe, expect, it } from 'vitest'
import { findFaces } from '../core/faces'
import { smartMesh } from '../core/smartMesh'
import { lBracket, screwdriver } from './smartShapes'

describe('faces (T38)', () => {
  it('splits a CAD screwdriver into its tapered handle, its shaft and its flats, with their numbers', () => {
    const m = smartMesh(screwdriver())
    expect(m.densified).toBe(true)
    const { faces } = findFaces(m.graph)
    expect(faces.map((f) => f.kind)).toEqual(['cone', 'cylinder', 'plane', 'plane', 'plane'])
    const [handle, shaft, bottom, step, tip] = faces
    if (handle.shape.kind !== 'cone' || shaft.shape.kind !== 'cylinder') throw new Error('kinds')
    // 15 to 13.5 over 100: a half-angle of atan(1.5 / 100).
    expect(handle.shape.halfAngleDeg).toBeCloseTo((Math.atan(1.5 / 100) * 180) / Math.PI, 1)
    expect(handle.shape.inward).toBe(false)
    expect(shaft.shape.radius).toBeCloseTo(3, 1)
    expect(shaft.shape.arcDeg).toBe(360)
    expect(Math.abs(shaft.shape.axis[2])).toBeGreaterThan(0.999)
    expect(bottom.normal[2]).toBeLessThan(-0.999)
    // A 48-gon of circumradius 15.
    expect(bottom.area).toBeCloseTo(24 * 225 * Math.sin((2 * Math.PI) / 48), 0)
    expect(step.normal[2]).toBeGreaterThan(0.999)
    expect(tip.area).toBeLessThan(30)
    // Each face's neighbours: the shaft meets the step and the tip, the
    // step's edge with the shaft concave.
    const stepToShaft = step.neighbours.find((n) => n.id === shaft.id)!
    expect(stepToShaft.convex).toBe(false)
    expect(step.neighbours.find((n) => n.id === handle.id)!.convex).toBe(true)
  })

  it('joins the strips of a scanned bore into one inward cylinder', () => {
    const { faces } = findFaces(lBracket())
    const bores = faces.filter((f) => f.shape.kind === 'cylinder' && f.shape.inward)
    expect(bores).toHaveLength(2)
    for (const b of bores) {
      if (b.shape.kind !== 'cylinder') continue
      expect(b.shape.radius).toBeCloseTo(4, 1)
      expect(b.shape.arcDeg).toBe(360)
      expect(b.area).toBeGreaterThan(100)
      expect(b.area).toBeLessThan(130)
    }
  })
})
