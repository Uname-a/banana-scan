// SPDX-License-Identifier: AGPL-3.0-only
// Sweeps and lofts with sections, guides, ends, a stand and a twist, through
// the commands: a duct from a rectangle to a circle round a bend and a wing,
// each one feature held against its scan and read back from STEP; the
// numbers of each option; undo, a parameter and a project's round trip; and
// what does not go, refused in words.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Vec3 } from '../../../src/core/types'
import { refused, run, soupOf, startHeadless, stlBytes, type Headless } from '../../../tests/commandKit'
import { applyReversePart, collectReversePart, validateReversePart } from '../app/projectSection'
import { createReverseSession, installReverseSession, type ReverseSession } from '../app/reSession'
import { ReClient } from '../core/reClient'
import plugin from '../plugin'
import { useReverse } from '../state/reStore'
import { type Mesh, scatter } from './curveScans'
import { localKernel } from './reLocal'
import { resetReverse } from './reReset'

vi.setConfig({ testTimeout: 240_000 })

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
const sets = async (feature: string, set: Record<string, unknown>) => {
  const r = (await run<A>('reverse.feature.update', { feature, set })).result
  expect(r.status, r.message).toBe('ok')
  return r
}
const world = (axis: 'x' | 'y' | 'z', offset = 0) => ({ kind: 'world', axis, offset })
const sketch = (name: string, plane: unknown, shapes: unknown[], entities: unknown[] = []) => add({ kind: 'sketch', name, plane, sketch: { shapes, entities } })
const box = (w: number, h: number, u = 0, v = 0) => ({ kind: 'rectangle', from: [u - w / 2, v - h / 2], to: [u + w / 2, v + h / 2] })
const circle = (r: number, u = 0, v = 0) => ({ id: 1, kind: 'circle', c: [u, v], r })
const line = (...points: [number, number][]) => points.slice(1).map((b, i) => ({ id: i + 1, kind: 'line', a: points[i], b, fixed: true }))
const volume = async () => {
  const c = await run<A>('reverse.body.check')
  expect(c.bodies.every((b: A) => b.closed !== false)).toBe(true)
  return c.bodies.reduce((n: number, b: A) => n + b.volume, 0) as number
}
/** A closed mesh through rings of as many points each, its ends fanned. */
function skinned(rings: Vec3[][], noise = 0): Mesh {
  const jitter = scatter(7)
  const n = rings[0].length
  const positions = rings.flat().flatMap((p) => p.map((x) => x + noise * jitter()))
  const indices: number[] = []
  for (let i = 0; i + 1 < rings.length; i++)
    for (let j = 0; j < n; j++) {
      const [a, b, c, d] = [i * n + j, i * n + ((j + 1) % n), (i + 1) * n + j, (i + 1) * n + ((j + 1) % n)]
      indices.push(a, b, d, a, d, c)
    }
  for (const [ring, flip] of [[0, true], [rings.length - 1, false]] as const) {
    const m = positions.length / 3
    for (let k = 0; k < 3; k++) positions.push(rings[ring].reduce((s, p) => s + p[k], 0) / n)
    for (let j = 0; j < n; j++) {
      const [a, b] = [ring * n + j, ring * n + ((j + 1) % n)]
      indices.push(...(flip ? [m, b, a] : [m, a, b]))
    }
  }
  return { positions: Float32Array.from(positions), indices: Uint32Array.from(indices) } as Mesh
}
const open = (mesh: Mesh, name: string) => run('scan.open', { bytes: stlBytes(soupOf(mesh)), name: `${name}.stl`, discard: true })
/** Written to STEP and read back as it was. */
const stepBack = async () => expect((await run<A>('reverse.export.step', { verify: true })).verify).toMatchObject({ ok: true })

describe('a duct round a bend', () => {
  const R = 60
  // From a 40 × 30 rectangle on the ground to a circle of 18 a quarter turn
  // on, the one becoming the other evenly.
  const rings = Array.from({ length: 61 }, (_, i) => {
    const t = i / 60
    const a = (t * Math.PI) / 2
    return Array.from({ length: 160 }, (_, j): Vec3 => {
      const side = Math.floor(j / 40)
      const u = (j % 40) / 20 - 1
      const corner = Math.atan2(15, 20)
      const spans = [2 * corner, Math.PI - 2 * corner]
      const [x, y] = [[20, 15 * u], [-20 * u, 15], [-20, -15 * u], [20 * u, -15]][side]
      const from = [-corner, corner, Math.PI - corner, Math.PI + corner][side]
      const th = from + ((u + 1) / 2) * spans[side % 2]
      const [p, q] = [x + t * (18 * Math.cos(th) - x), y + t * (18 * Math.sin(th) - y)]
      return [R - (R - p) * Math.cos(a), q, (R - p) * Math.sin(a)]
    })
  })
  it('is one sweep with two sections, on its scan and through STEP', async () => {
    await open(skinned(rings, 0.02), 'duct')
    await sketch('Inlet', world('z'), [box(40, 30)])
    await sketch('Way', world('y'), [], [{ id: 1, kind: 'arc', c: [0, R], r: R, start: -Math.PI / 2, sweep: Math.PI / 2, fixed: true }])
    // Its far end lies on the plane x = 60, 60 up.
    await sketch('Outlet', world('x', R), [], [circle(18, 0, R)])
    const r = await add({ kind: 'sweep', name: 'Duct', profile: 'Inlet', path: 'Way', sections: ['Outlet'], op: 'new' })
    expect(r.status).toBe('ok')
    const c = await run<A>('reverse.body.compare', { bodies: ['Duct'] })
    // No further off it than its scatter: 0.02 either way.
    expect(c.rms).toBeLessThan(0.025)
    expect(c.p95).toBeLessThan(0.05)
    await stepBack()
  })
})

describe('options by numbers', () => {
  it('sweeps twisted, its own way, led by a guide', async () => {
    await sketch('S', world('z'), [box(10, 6)])
    await sketch('P', world('y'), [], line([0, 0], [50, 0]))
    await sketch('G', world('y'), [], line([0, 5], [50, 10]))
    await add({ kind: 'sweep', name: 'Twisted', profile: 'S', path: 'P', twistDeg: 90, op: 'new' })
    expect(await volume()).toBeCloseTo(3000, 0)
    await run('reverse.feature.update', { feature: 'Twisted', set: { exprs: { twistDeg: '45 * 1' } } })
    expect(await volume()).toBeCloseTo(3000, 0)
    await run('history.undo')
    expect((await run<A>('reverse.feature.list', { feature: 'Twisted' })).twistDeg).toBe(90)
    await sets('Twisted', { twistDeg: 0, guides: ['G'] })
    // From 10 × 6 to 20 × 12: a slice of a pyramid.
    expect(await volume()).toBeCloseTo((50 / 3) * (60 + 240 + 120), 0)
    const part = JSON.parse(JSON.stringify(collectReversePart()!))
    resetReverse()
    validateReversePart(part)
    applyReversePart(part)
    await run('reverse.build')
    expect(await volume()).toBeCloseTo(7000, 0)
  })
  it('lofts square to its ends, on from a body, and round', async () => {
    await sketch('Low', world('z'), [box(40, 30)])
    await add({ kind: 'extrude', name: 'Foot', sketchId: 'Low', extent: { kind: 'distance', from: 0, to: 10 }, op: 'new' })
    await sketch('Mid', world('z', 10), [box(40, 30)])
    await sketch('Top', world('z', 50), [box(20, 15)])
    await add({ kind: 'loft', name: 'Neck', sketches: ['Mid', 'Top'], start: 'tangent', end: { way: 'square', weight: 1 }, op: 'join' })
    // Its sides a cubic of f level at both ends: w = 1 − (3f² − 2f³)/2.
    let v = 0
    for (let i = 0; i < 2000; i++) {
      const f = (i + 0.5) / 2000
      v += (1200 * (1 - (3 * f * f - 2 * f * f * f) / 2) ** 2 * 40) / 2000
    }
    expect(await volume()).toBeCloseTo(12000 + v, -1)
    await sketch('Off', world('z', 60), [box(20, 15, 100)])
    await sketch('Off2', world('z', 90), [box(20, 15, 100)])
    const alone = await tried({ kind: 'loft', name: 'Alone', sketches: ['Off', 'Off2'], start: 'tangent', op: 'new' })
    expect(alone.message).toMatch(/No face of a body lies at Off’s outline/)
    await refused('reverse.feature.add', { feature: { kind: 'loft', sketches: ['Off', 'Off2'], ruled: true, even: true } })
  })
})

describe('a wing', () => {
  // A thick aerofoil of 90 at the root, 40 at the tip, swept back and set
  // down, its trailing edge blunt.
  const half = (x: number) => 0.6 * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x * x + 0.2843 * x ** 3 - 0.1015 * x ** 4)
  const at = (s: number) => ({ chord: 90 - 50 * s, back: 30 * s * s, drop: -6 * s })
  const outline = (s: number, n: number): [number, number][] => {
    const { chord, back, drop } = at(s)
    const xs = Array.from({ length: n + 1 }, (_, i) => (1 - Math.cos((i / n) * Math.PI)) / 2)
    const p = (x: number, side: number): [number, number] => [back + chord * x, drop + side * chord * half(x)]
    return [...xs.slice().reverse().map((x) => p(x, 1)), ...xs.slice(1).map((x) => p(x, -1))]
  }
  it('is one smooth loft, on its scan and through STEP', async () => {
    const SPAN = 200
    await open(skinned(Array.from({ length: 101 }, (_, i) => outline(i / 100, 80).map(([x, y]): Vec3 => [x, y, (SPAN * i) / 100])), 0.02), 'wing')
    const names: string[] = []
    for (const s of [0, 0.25, 0.5, 0.75, 1]) {
      const points = outline(s, 24)
      const name = `Rib ${names.length + 1}`
      await sketch(name, world('z', SPAN * s), [], [{ id: 1, kind: 'spline', pts: points, fixed: true }, { id: 2, kind: 'line', a: points[points.length - 1], b: points[0], fixed: true }])
      names.push(name)
    }
    const r = await tried({ kind: 'loft', name: 'Wing', sketches: names, even: true, op: 'new' })
    expect(r.status, r.message).toBe('ok')
    const c = await run<A>('reverse.body.compare', { bodies: ['Wing'] })
    expect(c.rms).toBeLessThan(0.035)
    expect(c.p95).toBeLessThan(0.07)
    // Leaving its root square to the ground, as it does.
    await sets('Wing', { even: false, start: { way: 'square', weight: 1 } })
    await stepBack()
  })
})

describe('a sweep round sharp corners', () => {
  const swept = async (path: unknown[], profile: unknown[], at = 20) => {
    resetReverse()
    await sketch('Path', world('z'), [], path)
    await sketch('Section', world('x', at), [], profile)
    return tried({ kind: 'sweep', name: 'Frame', profile: 'Section', path: 'Path', op: 'new' })
  }
  const pipe = (r: number) => [circle(r)]
  it('is mitred round a rectangle, a triangle, a bore in it, and into a round', async () => {
    // Drawn half way along a side, and closed: 4 × 4 round 160.
    await sketch('Path', world('z'), [box(40, 40, 20, 20)])
    await sketch('Section', world('x', 20), [box(4, 4)])
    await add({ kind: 'sweep', name: 'Frame', profile: 'Section', path: 'Path', op: 'new' })
    expect(await volume()).toBeCloseTo(16 * 160, 6)
    const square = line([0, 0], [40, 0], [40, 40], [0, 40], [0, 0])
    expect((await swept(square, [circle(3), { ...circle(2), id: 2 }])).status).toBe('ok')
    expect(await volume()).toBeCloseTo(5 * Math.PI * 160, 3)
    // A sharp turn at each end of a side: the kernel's own skin came out
    // closed and empty.
    expect((await swept(line([0, 0], [60, 0], [20, 50], [0, 0]), pipe(3))).status).toBe('ok')
    expect(await volume()).toBeCloseTo(9 * Math.PI * (60 + Math.hypot(40, 50) + Math.hypot(20, 50)), 3)
    // One corner, the rest round: two tangents from it to a circle.
    const turn = 2 * Math.atan2(20, 40)
    const drop = [...line([0, 0], [40, 0]), { id: 8, kind: 'arc', c: [40, 20], r: 20, start: -Math.PI / 2, sweep: Math.PI + turn, fixed: true }, { id: 9, kind: 'line', a: [24, 32], b: [0, 0], fixed: true }]
    expect((await swept(drop, pipe(3))).status).toBe('ok')
    expect(await volume()).toBeCloseTo(9 * Math.PI * (80 + 20 * (Math.PI + turn)), 1)
  })
  it('is as thick past a slight corner as before it, however slight, and on short sides', async () => {
    // The kernel's own skin is closed there, and thinner by the cosine of the turn.
    const bar = async (path: unknown[]) => {
      resetReverse()
      await sketch('Path', world('z'), [], path)
      await sketch('Section', world('x'), [box(4, 4)])
      return tried({ kind: 'sweep', name: 'Bar', profile: 'Section', path: 'Path', op: 'new' })
    }
    for (const deg of [0.5, 5, 30, 60]) {
      const a = (deg * Math.PI) / 180
      expect((await bar(line([0, 0], [60, 0], [60 + 60 * Math.cos(a), 60 * Math.sin(a)]))).status, `${deg}°`).toBe('ok')
      expect(await volume(), `${deg}°`).toBeCloseTo(16 * 120, 3)
    }
    expect((await swept(line([0, 0], [2.1, 0], [2.1, 2.1]), pipe(2), 0)).status).toBe('ok')
    expect(await volume()).toBeCloseTo(4 * Math.PI * 4.2, 3)
    // A round drawn as many short lines, 20 of 0.9° each — the section
    // half of that off square to the first.
    const round = Array.from({ length: 21 }, (_, i): [number, number] => [100 * Math.sin((i * Math.PI) / 200), 100 - 100 * Math.cos((i * Math.PI) / 200)])
    expect((await swept(line(...round), pipe(2), 0)).status).toBe('ok')
    expect(await volume()).toBeCloseTo(4 * Math.PI * Math.cos(Math.PI / 400) * 20 * 200 * Math.sin(Math.PI / 400), 2)
    // An arc 3° off its line has no straight to cut a mitre from, and needs none.
    const off = (3 * Math.PI) / 180
    const kinked = [...line([0, 0], [40, 0]), { id: 8, kind: 'arc', c: [40 - 30 * Math.sin(off), 30 * Math.cos(off)], r: 30, start: off - Math.PI / 2, sweep: Math.PI / 2, fixed: true }]
    expect((await swept(kinked, pipe(2), 0)).status).toBe('ok')
    expect(Math.abs((await volume()) / (4 * Math.PI * (40 + 15 * Math.PI)) - 1)).toBeLessThan(0.004)
  })
  it('is cut whole at a sharp corner its section lies inside of', async () => {
    // An angle of 10 by 5, a millimetre thick, both legs on the inner side.
    const angle = line([0, 0], [10, 0], [10, 1], [1, 1], [1, 5], [0, 5], [0, 0])
    const a = (135 * Math.PI) / 180
    const r = await swept(line([0, 0], [60, 0], [60 + 60 * Math.cos(a), 60 * Math.sin(a)]), angle, 0)
    expect(r.status, r.message).toBe('ok')
    // Its middle runs that much shorter at the corner, on each side of it.
    const middle = (10 * 5 + 4 * 0.5) / 14
    expect(await volume()).toBeCloseTo(14 * (120 - 2 * middle * Math.tan(a / 2)), 3)
  })
  it('starts where its section stands on a path of two pieces, whichever is first', async () => {
    const half = (id: number) => ({ id, kind: 'arc', c: [0, 0], r: 20, start: 0, sweep: Math.PI, fixed: true })
    const flat = (id: number) => ({ id, kind: 'line', a: [-20, 0], b: [20, 0], fixed: true })
    // The path leaves along the piece drawn first, and the section, three
    // outside of it, stands square to that one.
    for (const first of ['half', 'flat'])
      for (const at of [-20, 20]) {
        resetReverse()
        await sketch('Path', world('z'), [], first === 'half' ? [half(1), flat(2)] : [flat(1), half(2)])
        if (first === 'half') await sketch('Section', world('y'), [], [{ ...circle(1), c: [0, (at / 20) * 23] }])
        else await sketch('Section', world('x', at), [], [{ ...circle(1), c: [-3, 0] }])
        const r = await tried({ kind: 'sweep', name: 'Dee', profile: 'Section', path: 'Path', op: 'new' })
        expect(r.status, `${first} ${at}: ${r.message}`).toBe('ok')
        // Three outside of it all along: 40, a half round of 23, and three on at
        // each side of a corner.
        expect(await volume()).toBeCloseTo(Math.PI * (40 + 12 + 23 * Math.PI), 2)
      }
  })
  it('says which corner does not go, and what it would take', async () => {
    const low = await swept(line([0, 0], [40, 0], [40, 8], [0, 8], [0, 0]), pipe(5))
    expect(low.status).toBe('failed')
    expect(low.message).toMatch(/^The path turns a corner at \(40, [08], 0\) and the section reaches 5\.00 mm from it: on the inside the mitre takes 5\.00 mm of the side beside it, which is straight for 3\.00 mm there\./)
    const back = await swept(line([0, 0], [40, 0], [0, 3]), pipe(1), 0)
    expect(back.message).toMatch(/^The path turns back by 176° at \(40, 0, 0\)/)
  })
})

describe('what was not meant', () => {
  it('says where a loft goes back on itself, and a guide that passes the section by', async () => {
    await sketch('Low', world('z'), [box(40, 30)])
    await sketch('High', world('z', 40), [box(20, 15)])
    await sketch('Between', world('z', 15), [box(8, 6)])
    const back = await add({ kind: 'loft', name: 'Cup', sketches: ['Low', 'High', 'Between'], ruled: true, op: 'new' })
    expect(back.warning).toMatch(/goes back on itself at High: Low and Between/)
    await run('reverse.feature.update', { feature: 'Cup', set: { sketches: ['Low', 'Between', 'High'] } })
    const { features, results } = useReverse.getState()
    expect(results[features.find((f) => f.name === 'Cup')!.id].warning ?? '').not.toMatch(/back on itself/)
    resetReverse()
    await sketch('S', world('z'), [box(10, 6)])
    await sketch('P', world('y'), [], line([0, 0], [50, 0]))
    await sketch('G', world('y'), [], line([0, 8], [50, 16]))
    const off = await add({ kind: 'sweep', name: 'Led', profile: 'S', path: 'P', guides: ['G'], op: 'new' })
    expect(off.note).toMatch(/^G passes 3\.00 mm off the profile at \(8, 0, 0\)/)
    // Twice as wide at its end all the same, in the guide's proportion.
    expect(await volume()).toBeCloseTo((50 / 3) * (60 + 240 + 120), 0)
  })
})

describe('an empty list', () => {
  it('of guides asks a ruled loft for nothing, and one of faces is refused a fillet', async () => {
    await sketch('Low', world('z'), [box(40, 30)])
    await sketch('Mid', world('z', 20), [box(20, 15)])
    await sketch('Top', world('z', 40), [box(40, 30)])
    await add({ kind: 'loft', name: 'Waist', sketches: ['Low', 'Mid', 'Top'], op: 'new' })
    const ruled = await volume()
    await sets('Waist', { guides: [] })
    expect(await volume()).toBeCloseTo(ruled, 6)
    await run('reverse.feature.remove', { feature: 'Waist' })
    await add({ kind: 'loft', name: 'Second', sketches: ['Low', 'Mid', 'Top'], ruled: true, guides: [], op: 'new' })
    expect(await volume()).toBeCloseTo(ruled, 6)
    expect((await run<A>('reverse.feature.list', { feature: 'Second' })).ruled).toBe(true)
    await sets('Second', { even: true })
    expect((await run<A>('reverse.feature.list', { feature: 'Second' })).ruled).toBe(false)
    resetReverse()
    await sketch('Base', world('z'), [box(40, 30)])
    await add({ kind: 'extrude', name: 'Block', sketchId: 'Base', extent: { kind: 'distance', from: 0, to: 10 }, op: 'new' })
    await expect(run('reverse.feature.add', { feature: { kind: 'fillet', name: 'Round', body: 'Block', edges: [{ near: { at: [20, 15, 5], radius: 1 } }], radius: 2, full: [] } })).rejects.toThrow(/full: expected at least 1 item/)
  })
})
