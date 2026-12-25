// SPDX-License-Identifier: AGPL-3.0-only
// The reference beside the part (app/besideWorkspace) where something goes
// wrong or comes between: a step of the history that fails half way, a part
// built again while it is read, a fit stopped or refused, an older version's
// move of the scan; files in other units, far off, turned over, open; and
// every other way to align the scan, with and without what is modelled.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { collectProject, prepareProjectState } from '../src/app/project'
import { registerPartMesh } from '../src/app/partMesh'
import { projectSections } from '../src/app/projectSections'
import { identityRigid, rigidApply, rigidCompose, rigidFromAxisAngle, rigidInvert, type Rigid } from '../src/core/deviation/rigid'
import { packProject, readMembers, unpackProject } from '../src/core/project/archive'
import { rigidToJson } from '../src/core/project/manifest'
import { useBeside } from '../src/state/besideStore'
import { useDeviation } from '../src/state/deviationStore'
import { clearHistory, redo, registerHistory, undo } from '../src/state/historyStore'
import { useStore } from '../src/state/store'
import { apart, bracketMesh, historyMovesScan, scanOf } from './besideKit'
import { refused, run, soupOf, startHeadless, stlBytes, undoLabels, type Headless } from './commandKit'

interface Stats { mean: number; sigma: number; min: number; max: number; measured: number; withinTolerance: number }
interface Matrix { rotation: number[]; translation: number[] }
interface Read { stats: Stats }
interface Aligned { applied: Matrix; beside: { fit: { rms: number; matched: number; sampled: number } | null } }

const AS_SCANNED: Rigid = { r: rigidFromAxisAngle([0.2, 0.3, 1], 0.42).r, t: Float64Array.from([31, -12, 8]) }
const rigidOf = (m: Matrix): Rigid => ({ r: Float64Array.from(m.rotation), t: Float64Array.from(m.translation) })
const FRAME = { origin: { point: [12, -7, 5] }, z: { direction: [0.3, -0.2, -1] }, x: { direction: [-0.5, 1, 0.1] } }
const SCAN = stlBytes(scanOf(bracketMesh(), AS_SCANNED))
const FILE = stlBytes(soupOf(bracketMesh()))
const TALLER = stlBytes(soupOf(bracketMesh(1)))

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

const session = () => headless.session
const at = () => useBeside.getState().beside!
const open = (bytes = FILE, name = 'as-built.stl', units?: string) => run('deviation.open_reference', { bytes, name, beside: true, ...(units ? { units } : {}) })
const align = (more: object = {}) => run<Aligned>('deviation.align', { onto: 'beside', ...more })
const measure = () => run<Read>('deviation.measure', { against: 'beside' })
/** How far off the bracket a scan that came back where the file has it is. */
const off = (a: Aligned) => apart(rigidCompose(rigidOf(a.applied), AS_SCANNED), identityRigid())

describe('the reference beside the part, held', () => {
  beforeEach(async () => {
    await run('session.reset', { discard: true })
    await run('scan.open', { bytes: SCAN, name: 'scan.stl', discard: true })
    clearHistory()
  }, 60_000)

  it('is the one the stores say after a step of the history that failed', async () => {
    await open()
    await align()
    const was = await measure()
    await open(TALLER, 'taller.stl')
    // Someone else's part of the step cannot be put back.
    const stop = registerHistory({ beforeRestore: async () => { throw new Error('no room') } })
    try {
      await undo()
    } finally {
      stop()
    }
    expect(useStore.getState().errorText).not.toBeNull()
    expect(at().source.name).toBe('taller.stl')
    // Read against the file it says, not the one the step would have put back.
    const read = (await measure()).stats
    expect(read.withinTolerance).toBeLessThan(0.9 * read.measured)
    await undo()
    expect(at().source.name).toBe('as-built.stl')
    expect((await measure()).stats).toEqual(was.stats)
  }, 120_000)

  it('keeps no reading of a part that was built again meanwhile', async () => {
    await open()
    let changed = () => {}
    const part = bracketMesh()
    const stop = registerPartMesh({ mesh: async () => part, watch: (tell) => ((changed = tell), () => {}) })
    try {
      const read = session().beside.measure('part')
      setTimeout(changed, 0)
      expect(await read).toBeNull()
      expect(session().beside.readings.part).toBeNull()
      expect(await session().beside.measure('part')).not.toBeNull()
    } finally {
      stop()
    }
  }, 60_000)

  it('leaves all as it was when the fit is stopped, or the scan cannot be moved', async () => {
    await open()
    await align()
    const was = await measure()
    const steps = undoLabels()
    const pose = useStore.getState().appliedAlignment
    const status = useStore.getState().statusText
    const fit = session().beside.align({})
    setTimeout(() => session().clientRef.current!.abortAlign(), 5)
    await expect(fit).rejects.toThrow()
    expect(useStore.getState().busy).toBe(false)
    expect(useStore.getState().statusText).toEqual(status)
    const client = session().clientRef.current!
    const { transform } = client
    client.transform = () => Promise.reject(new Error('the worker went'))
    try {
      expect((await refused('deviation.align', { onto: 'beside' })).message).toMatch(/worker went/)
    } finally {
      client.transform = transform
    }
    expect(useStore.getState().busy).toBe(false)
    expect(useStore.getState().appliedAlignment).toBe(pose)
    expect(undoLabels()).toEqual(steps)
    expect((await measure()).stats).toEqual(was.stats)
  }, 120_000)

  it('does not move a scan opened while the last one was fitted', async () => {
    await open()
    const fit = session().beside.align({})
    const next = session().scan.openScan(new File([SCAN as BlobPart], 'next.stl'), 'mm')
    await expect(fit).rejects.toThrow()
    await next
    expect(useStore.getState().fileName).toBe('next.stl')
    expect(useStore.getState().appliedAlignment).toBeNull()
    expect(at().fit).toBeNull()
  }, 60_000)

  it('says no fit of a project whose scan an earlier version moved since', async () => {
    await open()
    await align()
    const { manifest, members } = collectProject(session().sources.current, null, 'test')
    const saved = unpackProject(packProject(manifest, await readMembers(members)))
    const load = async (m: typeof saved.manifest) => {
      prepareProjectState(m, saved.members)()
      for (const s of projectSections()) if (m[s.key] !== undefined) await s.restore?.(m[s.key], { manifest: m, members: saved.members })
    }
    await load(saved.manifest)
    expect(at().fit).not.toBeNull()
    // It keeps this part of the project as it was, the scan elsewhere.
    const pose = rigidCompose({ r: identityRigid().r, t: Float64Array.from([0, 0, 3]) }, useStore.getState().appliedAlignment!)
    await load({ ...saved.manifest, scan: { ...saved.manifest.scan!, appliedAlignment: rigidToJson(pose) } } as typeof saved.manifest)
    expect(at().fit).toBeNull()
  }, 60_000)

  it('is read in the file’s own units', async () => {
    const scaled = (by: number) => stlBytes(soupOf(bracketMesh()).map((v) => v / by))
    for (const [units, by] of [['in', 25.4], ['m', 1000], ['cm', 10]] as const) {
      await open(scaled(by), `as-built-${units}.stl`, units)
      expect(off(await align()), units).toBeLessThan(0.02)
      const { manifest } = collectProject(session().sources.current, null, 'test')
      expect((manifest.beside as { units?: string }).units).toBe(units)
      await undo()
      await redo()
      expect(Math.abs((await measure()).stats.mean), units).toBeLessThan(0.005)
      await undo()
    }
  }, 180_000)

  it('is fitted far off and turned over, and a mirror image is no fit', async () => {
    const moved = (r: Rigid) => stlBytes(scanOf(bracketMesh(), r, 0, 100))
    const far: Rigid = { r: rigidFromAxisAngle([1, 0.1, 0], Math.PI).r, t: Float64Array.from([4000, -2500, 900]) }
    await open(moved(far), 'far.stl')
    const a = await align()
    expect(apart(rigidCompose(rigidInvert(far), rigidCompose(rigidOf(a.applied), AS_SCANNED)), identityRigid())).toBeLessThan(0.02)
    await undo()
    const { positions, indices } = bracketMesh()
    for (let i = 0; i < positions.length; i += 3) positions[i] *= -1
    const swapped = indices.map((_, i) => indices[i % 3 === 0 ? i : i % 3 === 1 ? i + 1 : i - 1])
    await open(stlBytes(soupOf({ positions, indices: swapped })), 'mirrored.stl')
    const m = await align()
    // An L with square ends turns over onto its mirror image.
    expect(m.beside.fit!.rms).toBeLessThan(0.05)
  }, 180_000)

  it('goes along with, or stays for, every other way to align', async () => {
    await open()
    await align()
    const ways: [string, object][] = [
      ['align.frame', FRAME],
      ['align.datum', { origin: { point: [5, 6, 7] } }],
      ['align.auto', {}],
      ['align.clear', {}],
    ]
    const was = (await measure()).stats
    for (const [name, input] of ways) {
      const pose = at().pose
      const fit = at().fit
      const before = useStore.getState().appliedAlignment
      await run(name, { ...input, carry: true })
      const by = rigidCompose(useStore.getState().appliedAlignment ?? identityRigid(), rigidInvert(before ?? identityRigid()))
      expect(apart(at().pose, rigidCompose(by, pose)), name).toBeLessThan(1e-6)
      expect(at().fit, name).toEqual(fit)
      const now = (await measure()).stats
      expect(Math.abs(now.mean - was.mean), name).toBeLessThan(1e-4)
      await undo()
      expect(apart(at().pose, pose), name).toBeLessThan(1e-9)
      expect(Math.abs((await measure()).stats.mean - was.mean), name).toBeLessThan(1e-4)
      await run(name, input)
      expect(apart(at().pose, pose), name).toBeLessThan(1e-9)
      expect(at().fit, name).toBeNull()
      expect(session().beside.readings.scan, name).toBeNull()
      await undo()
      expect(at().fit, name).toEqual(fit)
      await redo()
      expect(at().fit, name).toBeNull()
      await undo()
    }
  }, 240_000)

  it('stands where its own file says again under a new scan, no fit or reading of the last one kept', async () => {
    await open()
    await align()
    await measure()
    await run('align.frame', { ...FRAME, carry: true })
    expect(apart(at().pose, identityRigid())).toBeGreaterThan(1)
    await run('scan.open', { bytes: SCAN, name: 'next.stl', discard: true })
    expect(at().source.name).toBe('as-built.stl')
    expect(apart(at().pose, identityRigid())).toBe(0)
    expect(at().fit).toBeNull()
    expect(session().beside.readings.scan).toBeNull()
    expect(off(await align())).toBeLessThan(0.02)
  }, 120_000)

  it('may be open, or two bodies', async () => {
    const { positions, indices } = bracketMesh()
    // Without its underside, and with a second bracket the scan has nothing of.
    const n = positions.length / 3
    const under = [...indices].filter((_, i) => { const t = i - (i % 3); return ![0, 1, 2].every((k) => positions[indices[t + k] * 3 + 2] === 0) })
    await open(stlBytes(soupOf({ positions, indices: Uint32Array.from(under) })), 'open.stl')
    expect(off(await align())).toBeLessThan(0.02)
    await undo()
    const two = Float32Array.from([...positions, ...positions.map((v, i) => (i % 3 === 0 ? v + 90 : v))])
    await open(stlBytes(soupOf({ positions: two, indices: Uint32Array.from([...indices, ...indices.map((i) => i + n)]) })), 'two.stl')
    // From points picked on the body the scan is of: the automatic fit has two alike to choose from.
    const p = [[60, 0, 0], [0, 40, 12], [60, 14, 12], [0, 0, 0]]
    const from = (q: number[]) => { const o = new Float64Array(3); rigidApply(AS_SCANNED, q[0], q[1], q[2], o); return [...o] }
    const a = await run<Aligned>('deviation.align', { onto: 'beside', mode: 'points', pairs: p.map((q) => ({ scan: from(q), reference: q })) })
    expect(off(a)).toBeLessThan(0.02)
    expect(Math.abs((await measure()).stats.mean)).toBeLessThan(0.005)
  }, 180_000)

  it('takes a point picked on the scan along, waiting for its other half or not', async () => {
    await open()
    const [a, b] = [[10, 5, 12], [40, 7, 0]].map((q) => { const o = new Float64Array(3); rigidApply(AS_SCANNED, q[0], q[1], q[2], o); return [o[0], o[1], o[2]] as [number, number, number] })
    useDeviation.setState({ pairs: [{ scan: a, nominal: [0, 0, 0] }], pendingScan: b })
    await align()
    const { pairs, pendingScan } = useDeviation.getState()
    useDeviation.setState({ pairs: [], pendingScan: null })
    for (const [p, q] of [[pairs[0].scan, [10, 5, 12]], [pendingScan!, [40, 7, 0]]]) expect(Math.hypot(...p.map((v, i) => v - q[i]))).toBeLessThan(0.02)
  }, 60_000)

  it('is let go of with the session, the worker’s too', async () => {
    await open()
    await run('session.reset', { discard: true })
    expect(useBeside.getState().beside).toBeNull()
    await expect(session().clientRef.current!.deviateBeside(identityRigid(), null, { ...bracketMesh(), spacing: 1 })).rejects.toThrow()
  }, 60_000)

  it('goes back to a mark, and is no longer fitted under a scan scaled', async () => {
    await open()
    await align()
    const was = await measure()
    const fit = at().fit
    const { checkpoint } = await run<{ checkpoint: string }>('history.checkpoint')
    await open(TALLER, 'taller.stl')
    await align()
    await run('deviation.remove_beside')
    await run('history.restore', { checkpoint })
    expect(at().source.name).toBe('as-built.stl')
    expect(at().fit).toEqual(fit)
    expect(Math.abs((await measure()).stats.mean - was.stats.mean)).toBeLessThan(1e-4)
    await run('scan.scale', { factor: 1.01 })
    expect(at().fit).toBeNull()
    expect((await measure()).stats.max).toBeGreaterThan(0.2)
  }, 120_000)
})
