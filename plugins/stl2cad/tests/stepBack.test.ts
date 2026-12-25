// SPDX-License-Identifier: AGPL-3.0-only
// The STEP file read back: held to the solid it was written from, on parts
// built from their meshes, and refused when what comes back is another.

import { beforeAll, describe, expect, it } from 'vitest'
import { english } from '../../../src/i18n'
import { findFaces } from '../core/faces'
import { buildSolid, type SolidReport } from '../core/solid'
import { checkedStep, STEP_VOLUME_SHARE, type StepKernel } from '../core/stepBack'
import { groove, kernel, stlOf, type Kernel } from './kit'

let k: Kernel & StepKernel
beforeAll(async () => {
  k = (await kernel()) as Kernel & StepKernel
}, 120_000)

const built = (part: number) => {
  const mesh = stlOf(k, part)
  const { report, shape } = buildSolid(k, mesh.positions, mesh.indices, findFaces(mesh.positions, mesh.indices))
  expect(report.why).toBeNull()
  return { report, shape: shape! }
}
const box = (x: number, y: number, z: number) => k.makeBoxFromCorners({ x: 0, y: 0, z: 0 }, { x, y, z })
/** The kernel, but for what it reads back. */
const reading = (over: Partial<StepKernel>): StepKernel => new Proxy(k, { get: (o, key) => (key in over ? over[key as keyof StepKernel] : (o[key as keyof typeof o] as unknown as () => void).bind(o)) }) as StepKernel
const whyOf = (kernel: StepKernel, shape: number, report: SolidReport) => {
  const { text, check } = checkedStep(kernel, shape, report)
  expect(text).toBeNull()
  expect(check.ok).toBe(false)
  return english(check.why!)
}

describe('the STEP file read back', () => {
  it('holds the same solid: a box, a rounded one, a threaded rod', { timeout: 120_000 }, () => {
    const plain = box(40, 30, 20)
    const rounded = k.fillet(plain, k.getSubShapes(plain, 'edge'), 4)
    const rod = k.cut(k.makeCylinder(5, 10), groove(k, 5, 4.08, 10))
    for (const [part, faces] of [[plain, 6], [rounded, 26], [rod, 6]] as const) {
      const { report, shape } = built(part)
      const { text, check } = checkedStep(k, shape, report)
      expect(check.why).toBeNull()
      expect(check.ok).toBe(true)
      expect(text).toMatch(/^ISO-10303-21/)
      expect(check.length).toBe(text!.length)
      expect(check.faces).toBeGreaterThanOrEqual(faces)
      // The kernel's sum over a flank depends a little on where it starts.
      expect(check.volumeOff).toBeLessThan(part === rod ? STEP_VOLUME_SHARE / 2 : STEP_VOLUME_SHARE / 100)
    }
  })

  it('refuses a file that comes back as something else, and says what', () => {
    const { report, shape } = built(box(40, 30, 20))
    const as = (other: () => number) => whyOf(reading({ importStep: other }), shape, report)
    expect(as(() => { throw new Error('no roots') })).toBe('The CAD kernel could not read it back: no roots')
    // A face gone: five faces sewn into a shell, no body.
    expect(as(() => (k as unknown as { makeCompound(s: number[]): number }).makeCompound(k.getSubShapes(box(40, 30, 20), 'face').slice(1)))).toMatch(/0 closed bodies, not the 1/)
    expect(as(() => k.makeCylinder(10, 20))).toMatch(/3 faces, not the 6/)
    expect(as(() => box(40, 30, 20.01))).toBe('Read back, its volume is 0.050 % off the solid’s.')
    expect(whyOf(reading({ isValid: () => false }), shape, report)).toBe('Read back, its solid is not valid.')
    // An edge left out of a face's outline.
    const open = reading({ iterShapes: (s) => k.iterShapes(s).slice(1) })
    expect(whyOf(open, shape, report)).toBe('Read back, its solid is not closed.')
  })
})
