// SPDX-License-Identifier: AGPL-3.0-only
// Limits and tolerances in the copied summary: every judged value gets its
// verdict line, and the tally at the end counts them.
import { describe, expect, it } from 'vitest'
import { buildSummary } from '../src/core/summary'
import { evaluateDimensions } from '../src/core/dimensions'
import type { CylinderFit, PlaneFit, SlotFit, SphereFit } from '../src/core/types'

const measured = { sigma: 0.002, usedPoints: 1000, regionSize: 1100 }

const base: PlaneFit = {
  kind: 'plane',
  center: [0, 0, 0],
  normal: [0, 0, 1],
  basisU: [1, 0, 0],
  basisV: [0, 1, 0],
  extentU: 10,
  extentV: 10,
  ...measured,
  formError: 0.031,
}
const ball: SphereFit = { kind: 'sphere', center: [0, 0, 20], radius: 6.01, ...measured, formError: 0.004 }

const fitted = { type: 'fitted' as const, seeds: [], settings: { method: 'gaussian' as const, sigma: 3 as const } }
const elements = [
  { id: 1, name: 'Base', kind: 'plane' as const, source: fitted, fit: base },
  { id: 2, name: 'Ball', kind: 'sphere' as const, source: fitted, fit: ball },
]

describe('the summary with limits', () => {
  it('judges each limited value and tallies them', () => {
    const rows = evaluateDimensions(
      [
        { id: 1, type: 'form-flatness', name: 'Flatness 1', refs: [1], limit: { kind: 'max', max: 0.05 } },
        { id: 2, type: 'form-sphericity', name: 'Sphericity 1', refs: [2] },
        {
          id: 3,
          type: 'size-diameter',
          name: 'Diameter 1',
          refs: [2],
          limit: { kind: 'band', nominal: 12, plus: 0.01, minus: 0.01 },
        },
        { id: 4, type: 'dist-point-plane', name: 'Distance 1', refs: [2, 1] },
      ],
      elements,
    )
    const text = buildSummary('scan.stl', elements, rows)
    expect(text).toContain('Flatness 1 (Base) — Flatness: 0.031 mm\n  limit 0.050 mm · Δ -0.019 mm · PASS')
    expect(text).toContain('Sphericity 1 (Ball) — Sphericity: 0.004 mm\n  Peak to peak')
    expect(text).toContain(
      'Diameter 1 (Ball) — Diameter: 12.020 mm\n  nominal 12.000 mm +0.010 mm / −0.010 mm · Δ +0.020 mm · 0.010 mm over the upper limit · FAIL',
    )
    expect(text).toContain('Distance 1 (Ball → Base) — Distance to plane: +20.000 mm')
    expect(text.trimEnd().endsWith('Checked against limits: 2 — 1 pass, 1 fail')).toBe(true)
  })

  it('says the excess past a ceiling once', () => {
    const rows = evaluateDimensions(
      [{ id: 1, type: 'form-flatness', name: 'Flatness 1', refs: [1], limit: { kind: 'max', max: 0.02 } }],
      elements,
    )
    const text = buildSummary('scan.stl', elements, rows)
    expect(text).toContain('Flatness: 0.031 mm\n  limit 0.020 mm · 0.011 mm over the limit · FAIL')
    expect(text).not.toContain('Δ +0.011')
  })

  it('counts a value that cannot be told apart from the passes and the fails', () => {
    const pin: CylinderFit = { kind: 'cylinder', center: [0, 0, 0], axis: [0, 0, 1], radius: 10, length: 40, coverage: 360, ...measured, formError: 0.01 }
    // Seen all round below z = 5 and from one side above it.
    const wall: number[] = []
    for (let z = -20; z <= 20; z += 0.5) for (let deg = 0; deg < (z < 5 ? 360 : 200); deg += 3) wall.push(10 * Math.cos((deg * Math.PI) / 180), 10 * Math.sin((deg * Math.PI) / 180), z)
    const parts = [...elements, { id: 3, name: 'Pin', kind: 'cylinder' as const, source: fitted, fit: pin }]
    const rows = evaluateDimensions(
      [
        { id: 1, type: 'form-flatness', name: 'Flatness 1', refs: [1], limit: { kind: 'max', max: 0.05 } },
        { id: 2, type: 'form-straightness', name: 'Straightness 1', refs: [3], limit: { kind: 'max', max: 0.05 } },
      ],
      parts,
      (id) => (id === 3 ? Float32Array.from(wall) : null),
    )
    const text = buildSummary('scan.stl', parts, rows)
    expect(text).toMatch(/Straightness 1 \(Pin\) — Straightness of lines: ≥ 0\.000 mm\n {2}limit 0\.050 mm .*CANNOT BE TOLD/)
    expect(text.trimEnd().endsWith('Checked against limits: 2 — 1 pass, 0 fail, 1 cannot be told')).toBe(true)
  })

  it('tells a slot’s limits, and a run-out about a slot that was not seen whole', () => {
    const slot: SlotFit = { kind: 'slot', center: [0, 0, 0], axis: [0, 0, 1], dir: [1, 0, 0], length: 24, width: 8, depth: 6, endCoverage: [170, 170], ...measured, formError: 0.01 }
    const pin: CylinderFit = { kind: 'cylinder', center: [0, 0, 0], axis: [0, 0, 1], radius: 20, length: 6, coverage: 360, ...measured, formError: 0.01 }
    const wall: number[] = []
    for (let z = -3; z <= 3; z += 0.5) for (let deg = 0; deg < (z < 1 ? 360 : 200); deg += 2) wall.push(20 * Math.cos((deg * Math.PI) / 180), 20 * Math.sin((deg * Math.PI) / 180), z)
    const parts = [{ id: 1, name: 'Slot 1', kind: 'slot' as const, source: fitted, fit: slot }, { id: 2, name: 'Rim', kind: 'cylinder' as const, source: fitted, fit: pin }]
    const rows = evaluateDimensions(
      [
        { id: 1, type: 'loc-position', name: 'Position 1', refs: [1], position: { at: [0, 0, null] }, limit: { kind: 'max', max: 0.1 } },
        { id: 2, type: 'size-slot-width', name: 'Width 1', refs: [1], limit: { kind: 'max', max: 7.9 } },
        { id: 3, type: 'runout-circular', name: 'Run-out 1', refs: [2, 1], limit: { kind: 'max', max: 0.05 } },
      ],
      parts,
      (id) => (id === 2 ? Float32Array.from(wall) : null),
    )
    const text = buildSummary('scan.stl', parts, rows)
    expect(text).toMatch(/Run-out 1 \(Rim → Slot 1\).*≥ .*\n.*CANNOT BE TOLD/)
    expect(text.trimEnd().endsWith('Checked against limits: 3 — 1 pass, 1 fail, 1 cannot be told')).toBe(true)
  })

  it('has no tally when nothing was held to a limit', () => {
    const rows = evaluateDimensions(
      [{ id: 1, type: 'form-flatness', name: 'Flatness 1', refs: [1] }],
      elements,
    )
    const text = buildSummary('scan.stl', elements, rows)
    expect(text).not.toContain('Checked against limits')
    expect(text).not.toContain('PASS')
  })
})
