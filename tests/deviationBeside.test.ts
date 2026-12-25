// SPDX-License-Identifier: AGPL-3.0-only
// The reference beside the part (app/besideWorkspace), through the commands:
// opened next to the reference, the scan fitted onto it and read against it,
// and the comparison with the reference part the same numbers throughout;
// each a step of the history, kept in the project, and gone with one call.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { blankManifest, collectProject, prepareProjectState } from '../src/app/project'
import { projectSections } from '../src/app/projectSections'
import { packProject, readMembers, unpackProject } from '../src/core/project/archive'
import { identityRigid, rigidCompose, rigidFromAxisAngle, type Rigid } from '../src/core/deviation/rigid'
import { useBeside } from '../src/state/besideStore'
import { clearHistory, redo, undo } from '../src/state/historyStore'
import { useStore } from '../src/state/store'
import { apart, bracketMesh, historyMovesScan, scanOf } from './besideKit'
import { refused, run, soupOf, startHeadless, stlBytes, undoLabels, type Headless } from './commandKit'

interface Stats { mean: number; rms: number; sigma: number; min: number; max: number; measured: number }
interface Beside { shown: boolean; fit: { rms: number; source: string } | null; readings: object; painted: string | null }
interface Dev { deviation: { stats: Stats; align: { rms: number }; beside?: Beside } }
interface Matrix { rotation: number[]; translation: number[] }
type Aligned = Dev & { applied: Matrix; beside: Beside }
type Read = { stats: Stats; beside: Beside; map?: { on: string } }

/** Where the scan stands to the bracket's own coordinates. */
const AS_SCANNED: Rigid = { r: rigidFromAxisAngle([0.2, 0.3, 1], 0.42).r, t: Float64Array.from([31, -12, 8]) }
const rigidOf = (m: Matrix): Rigid => ({ r: Float64Array.from(m.rotation), t: Float64Array.from(m.translation) })
const FRAME = { origin: { point: [12, -7, 5] }, z: { direction: [0.3, -0.2, -1] }, x: { direction: [-0.5, 1, 0.1] } }

const SCAN = stlBytes(scanOf(bracketMesh(), AS_SCANNED))
/** The reference the part is read against: a tenth taller than it is. */
const TALLER = stlBytes(soupOf(bracketMesh(0.1)))
const FILE = stlBytes(soupOf(bracketMesh()))

let headless: Headless
let unhook: () => void
beforeAll(async () => {
  headless = await startHeadless()
  unhook = historyMovesScan(headless.session)
}, 60_000)
afterAll(() => {
  unhook()
  headless.stop()
})

const state = async () => (await run<Dev>('session.state')).deviation
const openBeside = () => run<{ beside: Beside }>('deviation.open_reference', { bytes: FILE, name: 'as-built.stl', beside: true })
const measure = () => run<Read>('deviation.measure', { against: 'beside' })
const near = (a: Stats, b: Stats, mm: number) => {
  expect(a.measured).toBe(b.measured)
  for (const k of ['mean', 'sigma', 'min', 'max'] as const) expect(Math.abs(a[k] - b[k]), k).toBeLessThan(mm)
}

describe('a reference beside the part', () => {
  beforeEach(async () => {
    await run('session.reset', { discard: true })
    await run('scan.open', { bytes: SCAN, name: 'scan.stl', discard: true })
    await run('deviation.open_reference', { bytes: TALLER, name: 'nominal.stl' })
    await run('deviation.align')
    clearHistory()
  }, 60_000)

  it('opens in one step, the comparison with the reference as it was', async () => {
    const before = await state()
    expect(before.stats.measured).toBeGreaterThan(3000)
    const r = await openBeside()
    expect(r.beside).toMatchObject({ fileName: 'as-built.stl', triangles: 20, shown: true, fit: null, readings: {}, painted: null })
    expect(undoLabels()).toEqual(['Agent: open the reference beside the part'])
    const { beside, ...after } = await state()
    expect(beside).toEqual(r.beside)
    expect(after).toEqual(before)
    await undo()
    expect(await state()).toEqual(before)
    await redo()
    expect(useBeside.getState().beside?.source.name).toBe('as-built.stl')
    // The worker has it again too.
    await measure()
  }, 60_000)

  it('has the scan aligned onto it, the comparison with the reference keeping its numbers', async () => {
    const before = await state()
    await openBeside()
    const a = await run<Aligned>('deviation.align', { onto: 'beside' })
    expect(apart(rigidCompose(rigidOf(a.applied), AS_SCANNED), identityRigid())).toBeLessThan(0.02)
    expect(a.beside.fit!.rms).toBeLessThan(0.03)
    // Nothing measured again, nothing moved in it.
    expect(a.deviation.stats).toEqual(before.stats)
    expect(a.deviation.align.rms).toBe(before.align.rms)
    expect(undoLabels()).toEqual(['Agent: open the reference beside the part', 'Agent: align onto the reference beside the part'])
    const read = await measure()
    // The noise, and a few of the scan's edge vertices read against the
    // face they turn to rather than the nearest.
    expect(read.stats.sigma).toBeGreaterThan(0.015)
    expect(read.stats.sigma).toBeLessThan(0.035)
    expect(Math.abs(read.stats.mean)).toBeLessThan(0.005)
    // No step of its own, and the main map none of it.
    expect(undoLabels()).toHaveLength(2)
    expect((await state()).stats).toEqual(before.stats)
    // And measured again it reads the same: the pose on it is the same one.
    near((await run<Dev>('deviation.measure')).deviation.stats, before.stats, 1e-4)
    // Measuring is no step: one undo takes the alignment back.
    expect(undoLabels()).toHaveLength(2)
    await undo()
    expect(useStore.getState().appliedAlignment).toBeNull()
    expect(useBeside.getState().beside).toMatchObject({ fit: null })
    near((await state()).stats, before.stats, 1e-4)
    // Read against the file where the scan stood: far off it.
    expect((await measure()).stats.max).toBeGreaterThan(0.5)
  }, 120_000)

  it('goes along with an alignment that carries, and stays for one that does not', async () => {
    await openBeside()
    await run('deviation.align', { onto: 'beside' })
    const was = (await measure()).stats
    const m = rigidOf((await run<Aligned>('align.frame', { ...FRAME, carry: true })).applied)
    const at = () => useBeside.getState().beside!
    expect(apart(at().pose, m)).toBeLessThan(1e-9)
    expect(at().fit).not.toBeNull()
    near((await measure()).stats, was, 1e-4)
    await undo()
    expect(apart(at().pose, identityRigid())).toBeLessThan(1e-9)

    await run('align.frame', FRAME)
    expect(apart(at().pose, identityRigid())).toBeLessThan(1e-9)
    expect(at().fit).toBeNull()
    await run('deviation.align', { onto: 'beside' })
    near((await measure()).stats, was, 5e-3)
  }, 120_000)

  it('is fitted from pairs, and refined on a marked surface', async () => {
    await openBeside()
    const { r, t } = AS_SCANNED
    const scanned = (p: number[]) => [0, 1, 2].map((i) => r[i * 3] * p[0] + r[i * 3 + 1] * p[1] + r[i * 3 + 2] * p[2] + t[i])
    const corners = [[0, 0, 0], [60, 0, 0], [0, 40, 0], [0, 0, 12]]
    const p = await run<Aligned>('deviation.align', { onto: 'beside', mode: 'points', pairs: corners.map((c) => ({ scan: scanned(c), reference: c })) })
    expect(p.beside.fit).toMatchObject({ source: 'points' })
    const vertices = Array.from({ length: useStore.getState().vertexCount }, (_, i) => i)
    const l = await run<Aligned>('deviation.align', { onto: 'beside', mode: 'local', vertices, searchDistance: 1 })
    expect(l.beside.fit).toMatchObject({ source: 'local' })
    expect(apart(rigidOf(l.applied), identityRigid())).toBeLessThan(0.02)
  }, 120_000)

  it('is taken away in one step, and refused what it cannot do', async () => {
    for (const [name, input] of [['deviation.align', { onto: 'beside' }], ['deviation.measure', { against: 'beside' }], ['deviation.remove_beside', {}]] as const) {
      expect((await refused(name, input)).code, name).toBe('invalid_state')
    }
    expect((await refused('deviation.align', { carry: true })).message).toMatch(/onto: "beside"/)
    expect((await refused('deviation.measure', { of: 'part' })).message).toMatch(/against: "beside"/)
    await openBeside()
    expect((await refused('deviation.align', { onto: 'beside', mode: 'placed' })).code).toBe('invalid_input')
    expect((await refused('deviation.measure', { against: 'beside', of: 'part' })).message).toMatch(/no part to measure/)
    expect((await refused('deviation.open_reference', { bytes: new Uint8Array([1, 2, 3]), name: 'broken.stl', beside: true })).code).toBe('failed')
    expect(useBeside.getState().beside?.source.name).toBe('as-built.stl')

    const before = await state()
    await run('deviation.remove_beside')
    expect(undoLabels().at(-1)).toBe('Agent: remove the reference beside the part')
    expect((await state()).beside).toBeUndefined()
    await undo()
    expect(await state()).toEqual(before)
  }, 60_000)

  it('shows a reading’s colours when told, and gives the main map back', async () => {
    await openBeside()
    await run('deviation.align', { onto: 'beside' })
    const shown = await run<Read>('deviation.measure', { against: 'beside', show: true })
    expect(shown.beside.painted).toBe('scan')
    expect(shown.map!.on).toBe('scan')
    expect((await run<Read>('deviation.measure', { against: 'beside', show: false })).beside.painted).toBeNull()
  }, 60_000)

  it('is in the project with where it stands, and an older project has none', async () => {
    await openBeside()
    await run('deviation.align', { onto: 'beside' })
    await run('align.frame', { ...FRAME, carry: true })
    useBeside.getState().setBesideShown(false)
    const was = useBeside.getState().beside!
    const { stats } = await measure()
    const { manifest, members } = collectProject(headless.session.sources.current, null, 'test')
    expect(members.map((m) => m.name)).toContain('beside.stl')
    const saved = unpackProject(packProject(manifest, await readMembers(members)))

    const open = async (m: typeof saved.manifest, files: ReadonlyMap<string, Uint8Array> = saved.members) => {
      prepareProjectState(m, files)()
      for (const s of projectSections()) if (m[s.key] !== undefined) await s.restore?.(m[s.key], { manifest: m, members: files })
    }
    // From before there was one.
    const older = JSON.parse(JSON.stringify(saved.manifest))
    delete older.beside
    await open(older)
    expect(useBeside.getState()).toMatchObject({ beside: null, shown: true })
    expect((await refused('deviation.measure', { against: 'beside' })).code).toBe('invalid_state')

    await open(saved.manifest)
    const back = useBeside.getState()
    expect(back.shown).toBe(false)
    expect(back.beside).toMatchObject({ vertices: was.vertices, triangles: was.triangles, fit: was.fit })
    expect(back.beside!.source.name).toBe('as-built.stl')
    expect(apart(back.beside!.pose, was.pose)).toBeLessThan(1e-12)
    expect((await measure()).stats).toEqual(stats)
    await open(blankManifest('test'), new Map())
    expect(useBeside.getState().beside).toBeNull()

    // One that is damaged is refused before anything is put in its place.
    const damaged = { ...(saved.manifest.beside as object), pose: { r: [1], t: [0, 0, 0] } }
    expect(() => prepareProjectState({ ...saved.manifest, beside: damaged }, saved.members)).toThrow(/beside\.pose/)
    expect(() => prepareProjectState(saved.manifest, new Map([...saved.members].filter(([name]) => name !== 'beside.stl')))).toThrow(/missing beside\.stl/)
  }, 60_000)
})
