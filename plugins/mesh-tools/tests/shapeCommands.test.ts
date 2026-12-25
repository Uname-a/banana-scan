// SPDX-License-Identifier: AGPL-3.0-only
// The edits that change a scan's shape through their commands: each looked
// at first, made as one undo step, walked back, and saved with a project.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Vec3 } from '../../../src/core/types'
import { refused, run, startHeadless, stlBytes, undoLabels, type Headless } from '../../../tests/commandKit'
import { meshSection } from '../app/projectSection'
import { createMeshToolsSession, installMeshToolsSession } from '../app/meshToolsSession'
import plugin from '../plugin'
import { useMeshTools } from '../state/meshStore'
import { blockMesh, rounded, sheetMesh, type Made } from './shapeMeshes'

vi.setConfig({ testTimeout: 120_000 })

interface Answer { preview?: boolean; edit: { kind: string; tool: string; text: string }; report: Record<string, number>; triangles: number; changed: { count: number; positions?: number[] }; mesh: { working: string; triangles: number; open: number; bad: number; edits: string[] } }

let headless: Headless
let stop: () => void
const soup = (m: Made) => Float32Array.from([...m.indices].flatMap((v) => [m.positions[v * 3], m.positions[v * 3 + 1], m.positions[v * 3 + 2]]))
const open = (m: Made) => run('scan.open', { bytes: stlBytes(soup(m)), name: 'part.stl', discard: true })

beforeAll(async () => {
  plugin.install?.()
  headless = await startHeadless()
  const s = headless.session
  const session = createMeshToolsSession({
    clientRef: s.clientRef,
    sceneRef: { current: null },
    sources: s.sources,
    imports: s.imports,
    swapScan: s.swap.swapScan,
    remapScan: s.swap.remapScan,
    remeasureScan: s.swap.remeasureScan,
  })
  const stops = [installMeshToolsSession(session), session.watch()]
  stop = () => stops.forEach((f) => f())
})
afterAll(() => {
  stop()
  headless.stop()
})
beforeEach(() => useMeshTools.setState({ pending: [], edits: [] }))

const HALF: Vec3 = [12, 8, 5]
const box = (min: Vec3, max: Vec3) => ({ box: { min, max } })

describe('the commands that change a scan’s shape', () => {
  it('sharpen an edge: looked at, made, walked back', async () => {
    await open(blockMesh(HALF, 0.5, rounded(HALF, 1)))
    const sides = { a: box([11.9, -5, -3], [12.1, 5, 3]), b: box([-9, -5, 4.9], [9, 5, 5.1]) }
    const steps = undoLabels().length
    const look = await run<Answer>('mesh.sharpen', { ...sides, preview: true })
    expect(look).toMatchObject({ preview: true, report: { turnDeg: expect.closeTo(90, 1), convex: true } })
    expect(look.changed.positions).toHaveLength(9 * look.changed.count)
    expect((await run<Answer>('mesh.sharpen', { ...sides, preview: 'brief' })).changed).toEqual({ count: look.changed.count })
    expect(undoLabels()).toHaveLength(steps)
    const made = await run<Answer>('mesh.sharpen', sides)
    expect(made.edit).toMatchObject({ kind: 'shape', tool: 'sharpen', text: 'Edge made sharp' })
    expect(made.report).toEqual(look.report)
    expect(made.mesh).toMatchObject({ working: 'edited copy', triangles: look.triangles, open: 0, bad: 0, edits: ['Edge made sharp'] })
    expect(undoLabels()[0]).toContain('sharpen an edge')
    await run('history.undo')
    expect(useMeshTools.getState().pending).toEqual([])
    expect((await refused('mesh.sharpen', { a: sides.a, b: sides.a })).message).toMatch(/do not meet|no rounded edge/)
  })

  it('take a feature off, put a rim right, remesh and part a sheet, one after another', async () => {
    await open(sheetMesh(15, 10, 0.5, (x, y) => (Math.hypot(x, y) < 2 ? 1 : 0), (x, y) => Math.hypot(x - 9, y) < 3))
    const off = await run<Answer>('mesh.defeature', { region: { sphere: { center: [0, 0, 0], radius: 3 } } })
    expect(off.report).toMatchObject({ patches: 1, stood: expect.closeTo(1, 5) })
    const rim = await run<Answer>('mesh.edit_rim', { rim: [9, 3, 0], to: 'circle', diameter: 7 })
    expect(rim.report).toMatchObject({ circle: { diameter: 7 } })
    const even = await run<Answer>('mesh.remesh', { size: 1 })
    expect(even.mesh.triangles).toBeLessThan(rim.mesh.triangles)
    const two = await run<Answer>('mesh.split', { plane: 'YZ', offset: 4, keep: [-5, 0, 0] })
    expect(two.report).toMatchObject({ length: expect.closeTo(20, 3) })
    expect(two.mesh.edits).toEqual(['Feature taken off, the surface carried across', 'Rim put right', 'Remeshed evenly', 'Mesh parted'])
    // The list of edits as a project's file keeps it.
    const { pending: _, copy: __, ...part } = meshSection.collect({ sources: headless.session.sources, addMember: () => {} } as never) as unknown as Record<string, unknown>
    const kept = JSON.parse(JSON.stringify({ ...part, edits: useMeshTools.getState().pending })) as { edits: { tool: string }[] }
    expect(kept.edits.map((e) => e.tool)).toEqual(['defeature', 'rim', 'remesh', 'split'])
    meshSection.prepare(kept, {} as never)()
    expect(useMeshTools.getState().edits).toEqual(kept.edits)
    kept.edits[0].tool = 'bend'
    expect(() => meshSection.prepare(kept, {} as never)).toThrow(/tool/)
    expect((await refused('mesh.edit_rim', { rim: 1, to: 'circle', distance: 2 })).message).toContain('distance does not go with')
    expect((await refused('mesh.split', { keep: [0, 0, 0] })).message).toContain('one of the two')
  })
})
