// SPDX-License-Identifier: AGPL-3.0-only
// Selecting and editing the faces as the panel does it, each edit one step of
// the undo history, the worker's part done here by the core it runs.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '../../../src/commands/core'
import { english } from '../../../src/i18n'
import { clearHistory, configureHistory, installHistory, redo, registerHistory, undo, useHistory } from '../../../src/state/historyStore'
import { useShell } from '../../../src/state/shellStore'
import type { SceneManager } from '../../../src/viewer/SceneManager'
import { clickTriangle, editFaces, growSelection, looseCount, readsAsCad, toggled, wholeFace } from '../app/faceEdit'
import { stlCadHistory } from '../app/stlCadHistory'
import { editFaces as coreEdit, editMesh, grownOverSmooth, reachOf, type FaceEdit, type PickUnit } from '../core/edit'
import { findFaces, type FaceFinding } from '../core/faces'
import { useStlCad, type FoundFaces } from '../state/stlCadStore'

// A box: twelve triangles, six faces of two.
const positions = Float32Array.from([0, 1].flatMap((k) => [[0, 0], [60, 0], [60, 40], [0, 40]].flatMap(([x, y]) => [x, y, k * 12])))
const indices = Uint32Array.from([0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 2, 3, 7, 2, 7, 6, 1, 2, 6, 1, 6, 5, 3, 0, 4, 3, 4, 7])
const mesh = editMesh(positions, indices)
const summaries = (f: FaceFinding) => f.faces.map((x) => ({ id: x.id, surface: x.surface, triangles: x.triangles.length, area: x.area, error: x.error }))

let finding: FaceFinding
let handed = 0
let holds: unknown = null
const client = {
  hold: async (_: unknown, found: FoundFaces) => {
    if (holds === found) return
    handed++
    holds = found
    finding = { ...finding, faceOf: found.faceOf, faces: found.faces.map((f, id) => ({ ...f, triangles: Uint32Array.from([...found.faceOf.keys()].filter((t) => found.faceOf[t] === id)) })) }
  },
  nowHolds: (found: FoundFaces) => void (holds = found),
  edit: async (edit: FaceEdit) => {
    const got = coreEdit(mesh, finding, edit)
    if (!got.ok) return { fault: got.fault }
    finding = got.finding
    return { fault: null, faceOf: finding.faceOf.slice(), faces: summaries(finding), note: got.note }
  },
  reach: async (from: { triangle: number; unit: PickUnit } | { triangles: Uint32Array; smoothDeg: number }) =>
    'triangle' in from ? reachOf(mesh, finding, from.triangle, from.unit) : grownOverSmooth(mesh, from.triangles, from.smoothDeg),
}
vi.mock('../worker/stlCadClient', () => ({ stlCadClient: () => client }))

const scene = { scanMesh: () => ({ positions, indices }) } as unknown as SceneManager
const st = () => useStlCad.getState()
const steps = () => useHistory.getState().past.map((e) => english(e.label))

let stops: (() => void)[] = []
beforeEach(() => {
  finding = findFaces(positions, indices)
  handed = 0
  holds = null
  st().reset()
  st().setUnit('face')
  useShell.getState().setWorkspace('stl2cad')
  clearHistory()
  stops = [configureHistory({}), registerHistory(stlCadHistory), installHistory()]
  st().setFound({ faceOf: finding.faceOf, faces: summaries(finding), tolerance: finding.tolerance, smoothDeg: finding.smoothDeg, seconds: 0, edits: 0, of: indices })
})
afterEach(() => stops.reverse().forEach((stop) => stop()))

describe('selecting by clicks', () => {
  it('takes the face, adds with Ctrl, and takes from it again', async () => {
    await clickTriangle(scene, 0, false)
    expect([...st().selected]).toEqual([0, 1])
    expect(wholeFace(st().found, st().selected)).toBe(st().found!.faceOf[0])
    await clickTriangle(scene, 2, true)
    expect([...st().selected]).toEqual([0, 1, 2, 3])
    expect(wholeFace(st().found, st().selected)).toBeNull()
    await clickTriangle(scene, 1, true)
    expect([...st().selected]).toEqual([2, 3])
    await clickTriangle(scene, 5, false)
    expect([...st().selected]).toEqual([4, 5])
  })

  it('takes one triangle or a flat patch, and grows', async () => {
    st().setUnit('triangle')
    await clickTriangle(scene, 6, false)
    expect([...st().selected]).toEqual([6])
    st().setUnit('flat')
    await clickTriangle(scene, 6, false)
    expect([...st().selected]).toEqual([6, 7])
    await growSelection(scene)
    // A box's edges are all sharper than the 40° still read as smooth.
    expect([...st().selected]).toEqual([6, 7])
  })

  it('toggles only when all of it is in', () => {
    expect([...toggled(Uint32Array.of(1, 2), Uint32Array.of(2, 3))]).toEqual([1, 2, 3])
    expect([...toggled(Uint32Array.of(1, 2, 3), Uint32Array.of(2, 3))]).toEqual([1])
  })
})

it('takes few faces of many triangles for a CAD part, and slivers or freeform faces not', () => {
  const plane = st().found!.faces[0]
  const of = (triangles: number, faces: FoundFaces['faces']): FoundFaces => ({ ...st().found!, faceOf: new Int32Array(triangles), faces })
  expect(readsAsCad(of(4000, [plane, plane]))).toBe(true)
  expect(readsAsCad(of(30, [plane, plane]))).toBe(false)
  expect(readsAsCad(of(4000, [plane, { ...plane, surface: { kind: 'freeform' } }]))).toBe(false)
  expect(readsAsCad(of(4000, []))).toBe(false)
  // A part that is mostly one freeform face still has exact ones beside it; a
  // scan cut flat at its foot has that one.
  const freeform = { ...plane, surface: { kind: 'freeform' as const }, triangles: 3800 }
  const exact = { ...plane, triangles: 40 }
  expect(readsAsCad(of(4000, [freeform, exact, exact, exact]))).toBe(true)
  expect(readsAsCad(of(4000, [freeform, exact, plane, plane]))).toBe(false)
})

describe('editing', () => {
  it('is a step each, undone and redone with the worker handed the faces of the step', async () => {
    expect(steps()).toEqual(['STL to CAD: find the faces'])
    const first = st().found!
    st().setUnit('triangle')
    await clickTriangle(scene, 0, false)
    await editFaces(scene, { op: 'remove', triangles: st().selected })
    expect(looseCount(st().found!)).toBe(1)
    expect(st().selected.length).toBe(0)
    await editFaces(scene, { op: 'absorb' })
    expect(looseCount(st().found!)).toBe(0)
    expect(steps().slice(1)).toEqual(['STL to CAD: take triangles out of their face', 'STL to CAD: give loose triangles to the faces beside them'])

    handed = 0
    await undo()
    await undo()
    expect(st().found).toBe(first)
    await redo()
    expect(looseCount(st().found!)).toBe(1)
    expect(handed).toBe(0)
    // The worker's faces are the last edit's until it is asked again.
    await editFaces(scene, { op: 'absorb' })
    expect(handed).toBe(1)
    expect(looseCount(st().found!)).toBe(0)
  })

  it('adds the selection to the face clicked next', async () => {
    st().setUnit('triangle')
    await clickTriangle(scene, 0, false)
    st().setAdding(true)
    await clickTriangle(scene, 4, false)
    expect(st().adding).toBe(false)
    expect(st().found!.faceOf[0]).toBe(st().found!.faceOf[4])
    expect(st().found!.faceOf[1]).not.toBe(st().found!.faceOf[4])
    // A triangle of the bottom on the plane of a side: said, and how far.
    expect(english(st().note!)).toMatch(/a plane, but its farthest vertex is .* off/)
  })

  it('takes the solid away, and says why an edit was not made', async () => {
    st().setSolid({ report: { ok: true } as never, step: null, mesh: null })
    await editFaces(scene, { op: 'absorb' })
    expect(english(st().error!)).toBe('There is nothing in the selection this would change.')
    expect(st().solid).not.toBeNull()
    await editFaces(scene, { op: 'make', triangles: Uint32Array.of(0), kind: 'plane' })
    expect(st().solid).toBeNull()
    expect([...st().selected]).toEqual([0])
    expect(steps().at(-1)).toBe('STL to CAD: make a face')
  })
})
