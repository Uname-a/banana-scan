// SPDX-License-Identifier: AGPL-3.0-only
// Rounds told by faces (core/faceRound.ts), through the commands: a ribbed
// cover's tops rounded from side to side and its base rounded across split
// walls, each by the volume it has to leave; a leaning, a round and a
// tapering wall; a round where an old chamfer lay; and what does not go,
// with what would.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { refused, run, startHeadless, type Headless } from '../../../tests/commandKit'
import { applyReversePart, collectReversePart, validateReversePart } from '../app/projectSection'
import { createReverseSession, installReverseSession, type ReverseSession } from '../app/reSession'
import { ReClient } from '../core/reClient'
import plugin from '../plugin'
import { localKernel } from './reLocal'
import { resetReverse } from './reReset'

vi.setConfig({ testTimeout: 180_000 })

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type A = any

let headless: Headless
let session: ReverseSession
const stops: (() => void)[] = []

beforeAll(async () => {
  plugin.install?.()
  headless = await startHeadless()
  session = createReverseSession({ sceneRef: { current: null }, kernel: () => new ReClient(localKernel()) })
  stops.push(installReverseSession(session), session.watch())
}, 120_000)
afterAll(() => {
  for (const stop of stops) stop()
  headless.stop()
})
beforeEach(resetReverse)

const tried = async (feature: Record<string, unknown>) => (await run<A>('reverse.feature.add', { feature })).result as A
const add = async (feature: Record<string, unknown>) => {
  const r = await tried(feature)
  if (feature.kind !== 'sketch') expect(r.status, r.message).toBe('ok')
  return r
}
const solid = async (name: string, shapes: Record<string, unknown>[], z: [number, number], more: Record<string, unknown> = {}) => {
  await add({ kind: 'sketch', name: `${name} outline`, plane: { kind: 'world', axis: 'z', offset: 0 }, sketch: { shapes } })
  return add({ kind: 'extrude', name, sketchId: `${name} outline`, extent: { kind: 'distance', from: z[0], to: z[1] }, op: 'join', ...more })
}
const rect = (from: number[], to: number[]) => ({ kind: 'rectangle', from, to })
const volume = async () => {
  const c = await run<A>('reverse.body.check')
  for (const b of c.bodies) expect(b, JSON.stringify(b)).toMatchObject({ closed: true })
  return c.bodies.reduce((n: number, b: A) => n + b.volume, 0) as number
}
const at = (x: number, y: number, z: number) => ({ near: { at: [x, y, z], radius: 1.2 } })
const verified = async () => expect((await run<A>('reverse.export.step', { verify: true })).verify).toMatchObject({ ok: true })
/** What a full round takes off a wall `w` wide, a millimetre of it. */
const OFF = (w: number) => w * w * (0.5 - Math.PI / 8)

/** A plate 80 × 60 × 4 with three ribs across it, 3 wide and 12 high. */
async function cover() {
  await solid('Plate', [rect([0, 0], [80, 60])], [0, 4], { op: 'new' })
  await solid('Ribs', [10, 28, 46].map((y) => rect([0, y], [80, y + 3])), [4, 16], { regions: 'all' })
}

describe('a round told by faces', () => {
  it('closes a ribbed cover’s tops, and rounds its base across split walls', async () => {
    await cover()
    const bare = 80 * 60 * 4 + 3 * 3 * 12 * 80
    expect(await volume()).toBeCloseTo(bare, 4)
    await add({ kind: 'fillet', name: 'Tops', body: 'Plate', full: [at(40, 11.5, 16), at(40, 29.5, 16), at(40, 47.5, 16)] })
    expect(await volume()).toBeCloseTo(bare - 3 * 80 * OFF(3), 2)
    // The first rib's wall in two faces, the base round across both.
    await add({ kind: 'splitFace', name: 'Parted', body: 'Plate', faces: [at(40, 10, 9)], plane: { kind: 'world', axis: 'x', offset: 30 } })
    await add({ kind: 'fillet', name: 'Base', body: 'Plate', between: [[at(40, 5, 4), at(40, 20, 4)], [at(15, 10, 9), at(55, 10, 9), at(40, 13, 9)]], radius: 2 })
    const wanted = bare - 3 * 80 * OFF(3) + 2 * 80 * (4 - Math.PI)
    expect(await volume()).toBeCloseTo(wanted, 2)
    await verified()
    const part = JSON.parse(JSON.stringify(collectReversePart()!))
    resetReverse()
    validateReversePart(part)
    applyReversePart(part)
    await run('reverse.build')
    expect(await volume()).toBeCloseTo(wanted, 2)
    // Wider ribs: the radius follows.
    await run('reverse.feature.update', { feature: 'Base', set: { radius: 3 } })
    expect(await volume()).toBeCloseTo(bare - 3 * 80 * OFF(3) + 2 * 80 * 9 * (1 - Math.PI / 4), 2)
  })

  it('closes a wall that leans, one that goes round and one that tapers', async () => {
    await solid('Leaning', [rect([0, 0], [60, 10])], [0, 40], { op: 'new', draftDeg: 5 })
    const lean = await volume()
    const w = 10 - 2 * 40 * Math.tan((5 * Math.PI) / 180)
    await add({ kind: 'fillet', name: 'Top', body: 'Leaning', full: [at(30, 5, 40)] })
    // Its ends lean too: near enough by the length at the top.
    const turn = (85 * Math.PI) / 180
    const r = w / (2 * Math.tan(turn / 2))
    const off = 2 * (r * r * Math.tan(turn / 2) - (r * r * turn) / 2)
    const length = 60 - 2 * 40 * Math.tan((5 * Math.PI) / 180)
    expect((lean - (await volume())) / (off * length)).toBeCloseTo(1, 1)
    resetReverse()
    await solid('Ring', [{ kind: 'circle', center: [0, 0], radius: 24 }, { kind: 'circle', center: [0, 0], radius: 20 }], [0, 10], { op: 'new', regions: [{ at: [22, 0] }] })
    const ring = await volume()
    await add({ kind: 'fillet', name: 'Lip', body: 'Ring', full: [at(0, 0, 10)] })
    expect(ring - (await volume())).toBeCloseTo(OFF(4) * 2 * Math.PI * 22, 1)
    await verified()
    resetReverse()
    await add({ kind: 'sketch', name: 'Wedge outline', plane: { kind: 'world', axis: 'z', offset: 0 }, sketch: { entities: [[[0, 0], [60, 0]], [[60, 0], [60, 5]], [[60, 5], [0, 3]], [[0, 3], [0, 0]]].map(([a, b], i) => ({ id: i + 1, kind: 'line', a, b })) } })
    await add({ kind: 'extrude', name: 'Wedge', sketchId: 'Wedge outline', extent: { kind: 'distance', from: 0, to: 12 }, op: 'new' })
    const wedge = await tried({ kind: 'fillet', name: 'Edge', body: 'Wedge', full: [at(32, 2, 12)] })
    // One that tapers the kernel does not close; what would is named, and goes.
    expect(wedge.status).toBe('failed')
    const near = /its top tapers, from (\d\S*) to (\d\S*) mm across.* round from R(\S+) to R(\S+) along them/.exec(wedge.message)!
    expect(near.slice(1, 3).map(Number).sort()).toEqual([3, 5])
    const [narrow, wide] = near.slice(3, 5).map(Number).sort()
    expect(narrow).toBeGreaterThan(1.4)
    await run('reverse.feature.remove', { feature: 'Edge' })
    const edges = [at(30, 0, 12), at(30, 4, 12)].map((edge) => ({ edge, radius: [narrow, wide] }))
    const b = (await run<A>('reverse.body.describe', { body: 'Wedge', where: { kind: 'line', near: { at: [30, 2, 12], radius: 3 } } })).bodies[0].edgeList.filter((e: A) => e.length > 50)
    expect(b).toHaveLength(2)
    for (const [i, e] of b.entries()) edges[i] = { edge: e.index, radius: (e.ends[0][0] < 30 ? [narrow, wide] : [wide, narrow]) } as A
    await add({ kind: 'fillet', name: 'Edge', body: 'Wedge', edges })
    expect(await volume()).toBeLessThan(60 * 4 * 12 - 60 * 14 * OFF(1))
    await verified()
  })

  it('takes an old chamfer off that lay between', async () => {
    await cover()
    await add({ kind: 'chamfer', name: 'Old', body: 'Plate', edges: [{ near: { at: [40, 10, 4], radius: 0.4 } }], distance: 1 })
    const bare = 80 * 60 * 4 + 3 * 3 * 12 * 80
    expect(await volume()).toBeCloseTo(bare + 40, 3)
    const r = await add({ kind: 'fillet', name: 'Base', body: 'Plate', between: [[at(40, 5, 4)], [at(40, 10, 10)]], radius: 3 })
    expect(r.warning).toMatch(/Taken off first, as it lay between the two sets/)
    expect(await volume()).toBeCloseTo(bare + 80 * 9 * (1 - Math.PI / 4), 2)
  })

  it('says why not, and what would go', async () => {
    await solid('Plate', [rect([0, 0], [80, 60])], [0, 4], { op: 'new' })
    await solid('Low', [rect([0, 20], [80, 30])], [4, 6])
    const low = await tried({ kind: 'fillet', name: 'Tops', body: 'Plate', full: [at(40, 25, 6)] })
    expect(low.status).toBe('failed')
    expect(low.message).toMatch(/^The full round over .* does not build at R5\. Its two edges round up to R(1\.\d+|2), a flat left between them/)
    const apart = await tried({ kind: 'fillet', name: 'None', body: 'Plate', between: [[at(40, 25, 6)], [at(40, 10, 4)]], radius: 1 })
    expect(apart.message).toMatch(/does not come off for the round to run there/)
    const large = await tried({ kind: 'fillet', name: 'Large', body: 'Plate', between: [[at(40, 10, 4)], [at(40, 20, 5)]], radius: 9 })
    expect(large.message).toMatch(/^The round of R9 between the two sets does not build along their 1 edge\. The largest that does is R(1\.9\d*|2(\.0\d*)?)\./)
    // An ordinary round says it too.
    const plain = await tried({ kind: 'fillet', name: 'Plain', body: 'Plate', edges: [at(40, 20, 4)], radius: 9 })
    expect(plain.status).toBe('failed')
    expect(plain.message).toMatch(/R(1\.9\d*|2(\.0\d*)?)\b|(1\.9\d*|2(\.0\d*)?) mm/)
    expect((await refused('reverse.feature.add', { feature: { kind: 'fillet', body: 'Plate', full: [at(40, 25, 6)], edges: [at(40, 20, 4)], radius: 1 } })).message).toMatch(/told by one of edges, full and between/)
  })
})
