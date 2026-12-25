// SPDX-License-Identifier: AGPL-3.0-only
// A fitted surface's edges held to the faces beside it (fit.sides): tangent
// to a wall's round where the scan runs off it a little askew, on an upright
// wall it stops short of; what such an edge refuses; and an agent's way to it,
// the faces picked on a body, answered with how each edge came out.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Vec3 } from '../../../src/core/types'
import type { SceneManager } from '../../../src/viewer/SceneManager'
import { refused, run, soupOf, startHeadless, stlBytes, type Headless } from '../../../tests/commandKit'
import { collectProject } from '../../../src/app/project'
import { applyReversePart, collectReversePart, reverseSection, validateReversePart } from '../app/projectSection'
import { followAlignment } from '../app/alignFollow'
import { useStore } from '../../../src/state/store'
import { createReverseSession, installReverseSession } from '../app/reSession'
import type { SurfaceFeature } from '../core/features'
import { ReClient } from '../core/reClient'
import { DEFAULT_SURFACE_FIT, evalSurface, fitSurfaceReported } from '../core/surfaceFit'
import { type HeldFace, heldSides, holdOn, sidesSaid } from '../core/surfaceSides'
import plugin from '../plugin'
import { useReverse } from '../state/reStore'
import { gridScan } from './networkMeshes'
import { localKernel } from './reLocal'
import { resetReverse } from './reReset'

/** The skin that runs off a round of radius 10 about the z axis at its top,
 *  x from 1 to 19, bending less than it: y over x. Read 0.05 mm high. */
const skin = (x: number) => 10.05 - 0.03 * x * x
const mesh = gridScan(60, 40, (u, v): Vec3 => [1 + 18 * u, skin(1 + 18 * u), 20 * v], { noise: 0.02 })

const round = (edge: HeldFace['edge'], mode: HeldFace['mode']): HeldFace => ({
  edge,
  mode,
  closest: (points) => points.map(([x, y, z]) => {
    const r = Math.hypot(x, y)
    return { at: [(10 * x) / r, (10 * y) / r, z], normal: [x / r, y / r, 0] }
  }),
})
/** The wall x = 20. */
const wall = (edge: HeldFace['edge'], mode: HeldFace['mode']): HeldFace => ({ edge, mode, closest: (points) => points.map(([, y, z]) => ({ at: [20, y, z], normal: [1, 0, 0] })) })

const params = { ...DEFAULT_SURFACE_FIT, normal: [0, 1, 0] as Vec3, along: [1, 0, 0] as Vec3 }
const fitted = (faces: HeldFace[]) => fitSurfaceReported(mesh.positions, params, undefined, faces.length > 0 ? (free, reach) => holdOn(free, faces, reach) : undefined).fit

describe('a surface’s edges held to the faces beside it', () => {
  it('ends tangent on a round, the rest of it on the scan as before', () => {
    const free = fitted([])
    const held = [round('u0', 'tangent')]
    const fit = fitted(held)
    const [side] = heldSides(fit, held)
    expect(side.gap).toBeLessThan(0.001)
    expect(side.angle).toBeLessThan(0.1)
    // It ends there, where the free one goes on past the region.
    expect(heldSides(free, held)[0].angle).toBeGreaterThan(1)
    // 0.05 mm of what the scan reads is given up at the edge, no more.
    expect(fit.rms).toBeLessThan(free.rms + 0.03)
    expect(fit.max).toBeLessThan(0.15)
  })

  it('reaches an upright wall it stopped short of, both ends held at once', () => {
    const held = [round('u0', 'tangent'), wall('u1', 'contact')]
    const fit = fitted(held)
    const sides = heldSides(fit, held)
    expect(sides.map((s) => s.edge)).toEqual(['u0', 'u1'])
    for (const s of sides) expect(s.gap).toBeLessThan(0.001)
    expect(sides[0].angle).toBeLessThan(0.1)
    // The wall's own height is the scan's: carried on 1 mm as it bends.
    expect(fit.max).toBeLessThan(0.15)
  })

  it('says what it cannot hold', () => {
    expect(() => fitted([wall('u1', 'tangent')])).toThrow(/height direction/)
    expect(() => fitted([wall('u0', 'contact')])).toThrow(/name the edge that is beside it/)
    // The corner of two edges at two heights: the round's and a slope's, 3 mm
    // lower there.
    const slope: HeldFace = { edge: 'v0', mode: 'contact', closest: (points) => points.map(([x, y, z]) => {
      const off = 0.6 * (y - 7) + 0.8 * (z - 20)
      return { at: [x, y - 0.6 * off, z - 0.8 * off], normal: [0, 0.6, 0.8] }
    }) }
    expect(() => fitted([round('u0', 'tangent'), slope])).toThrow(/u0 and v0 are held to do not meet at the corner.* mm apart there/)
  })

  it('goes on to a face that begins a hair past the region', () => {
    // The round ends at x = 0.8, askew by 0.1 over its length; the region at 1.
    const rim = (z: number) => 0.8 - 0.005 * z
    const past = (p: Vec3) => Math.max(0, p[0] - rim(p[2]))
    const begun: HeldFace = { ...round('u0', 'tangent'), off: (points) => points.map(past), trimmed: (points) => points.map((p): Vec3 => [p[0] - past(p), p[1], p[2]]) }
    let own: Parameters<typeof heldSides>[2]
    const { fit } = fitSurfaceReported(mesh.positions, params, undefined, (free, reach) => holdOn(free, [begun], (own = reach)))
    const sides = heldSides(fit, [begun], own)
    expect(sidesSaid(sides)).toEqual([])
    expect(sides[0].gap).toBeLessThan(0.001)
    expect(sides[0].angle).toBeLessThan(0.1)
    expect(evalSurface(fit, fit.uRange[0], 0.5 * (fit.vRange[0] + fit.vRange[1]))[0]).toBeCloseTo(0.7, 1)
    // Further than half the region it is another face.
    const far: HeldFace = { ...begun, off: (points) => points.map((p) => p[0] + 11), trimmed: (points) => points.map((p): Vec3 => [-11, p[1], p[2]]) }
    expect(() => fitSurfaceReported(mesh.positions, params, undefined, (free, reach) => holdOn(free, [far], reach))).toThrow(/lies 12\.\d mm from that edge/)
  })

  it('tells an edge a face is not beside, or that is not on it', () => {
    // The face ends at z = 2, and at z = 15: its surface goes on.
    const ended = (z: number): HeldFace => ({ ...round('u0', 'tangent'), off: (points) => points.map((p) => Math.max(0, p[2] - z)) })
    const sides = (f: HeldFace) => {
      let own: Parameters<typeof heldSides>[2]
      const { fit } = fitSurfaceReported(mesh.positions, params, undefined, (free, reach) => holdOn(free, [f], (own = reach)))
      return heldSides(fit, [f], own)
    }
    expect(sides(ended(20.1))[0].beyond).toBeUndefined()
    expect(sidesSaid(sides(ended(20.1)))).toEqual([])
    expect(() => sidesSaid(sides(ended(2)))).toThrow(/ends before it: (8\d|9\d) % of the edge/)
    expect(sidesSaid(sides(ended(15)))[0]).toMatch(/2\d % of the edge u0 runs past the end of the face/)
    // An upright round wall: the edge is straight there, the wall is not.
    const post: HeldFace = { edge: 'u1', mode: 'contact', closest: (points) => points.map(([x, y, z]) => {
      const [dx, dz] = [x - 32, z - 10]
      const r = Math.hypot(dx, dz)
      return { at: [32 + (12 * dx) / r, y, 10 + (12 * dz) / r], normal: [dx / r, 0, dz / r] }
    }) }
    expect(() => sidesSaid(sides(post))).toThrow(/u1 cannot be held on that face: it came out up to [\d.]+ mm off it/)
    expect(sidesSaid([{ edge: 'v0', mode: 'tangent', gap: 0.2, angle: 8 }])).toEqual([expect.stringMatching(/up to 0\.20 mm off/), expect.stringMatching(/turns by up to 8\.0°/)])
  })
})

describe('fit.sides as an agent gives it', () => {
  /** The scan as the viewport has it, laid where it was last aligned. */
  const placed = () => {
    const to = useStore.getState().appliedAlignment
    if (!to) return mesh.positions
    return mesh.positions.map((_, i) => {
      const [k, at] = [i % 3, i - (i % 3)]
      return [0, 1, 2].reduce((sum, c) => sum + to.r[k * 3 + c] * mesh.positions[at + c], to.t[k])
    })
  }
  let laid: { by: unknown; positions: Float32Array } | null = null
  const scene = { scanPositions: () => {
    const by = useStore.getState().appliedAlignment
    if (laid?.by !== by) laid = { by, positions: placed() }
    return laid!.positions
  }, scanIndices: () => Uint32Array.from(mesh.indices) } as unknown as SceneManager
  let headless: Headless
  const stops: (() => void)[] = []
  beforeAll(async () => {
    plugin.install?.()
    headless = await startHeadless()
    const session = createReverseSession({ sceneRef: { current: scene }, kernel: () => new ReClient(localKernel()) })
    stops.push(installReverseSession(session), session.watch(), followAlignment())
  }, 120_000)
  afterAll(() => {
    for (const stop of stops) stop()
    headless.stop()
  })
  beforeEach(resetReverse)

  it('holds a surface tangent to the round of a body and answers how near', async () => {
    await run('scan.open', { bytes: stlBytes(soupOf(mesh)), name: 'skin.stl', discard: true })
    await run('reverse.feature.add', { feature: { kind: 'sketch', name: 'Round', plane: { kind: 'world', axis: 'z' }, sketch: { shapes: [{ kind: 'circle', id: 1, center: [0, 0], radius: 10 }] } } })
    await run('reverse.feature.add', { feature: { kind: 'extrude', name: 'Post', sketchId: 'Round', regions: 'all', extent: { kind: 'distance', from: 0, to: 20 }, op: 'new' } })
    const surface = (sides: unknown[], more = {}) => ({ feature: { kind: 'surface', name: 'Skin', region: { box: { min: [0, -10, -1], max: [20, 11, 21] } }, fit: { normal: [0, 1, 0], along: [1, 0, 0], sides }, ...more } })
    const side = { edge: 'u0', body: 'Post', face: { kind: 'cylinder' }, mode: 'tangent' }
    expect((await refused('reverse.feature.add', surface([side, side]))).message).toMatch(/u0 is given twice/)
    expect((await refused('reverse.feature.add', surface([side], { shape: 'plane' }))).message).toMatch(/not held by its edges/)
    const made = (await run('reverse.feature.add', surface([side]))) as { result: { status: string; message?: string; surface: { sides: { edge: string; mode: string; gap: number; angle: number }[] } } }
    expect(made.result.status, made.result.message).toBe('ok')
    expect(made.result.surface.sides).toHaveLength(1)
    expect(made.result.surface.sides[0]).toMatchObject({ edge: 'u0', mode: 'tangent' })
    expect(made.result.surface.sides[0].gap).toBeLessThan(0.001)
    expect(made.result.surface.sides[0].angle).toBeLessThan(0.5)
    // The post cut to 2 mm: its round's surface goes on, the round does not.
    await run('reverse.feature.update', { feature: 'Post', set: { extent: { kind: 'distance', from: 0, to: 2 } } })
    const cut = Object.values(useReverse.getState().results).find((r) => r.status === 'failed')
    expect(cut?.message).toMatch(/The face the edge u0 is held to ends before it: 9\d % of the edge has no face beside it/)
    // The round moved, the surface goes with it.
    await run('reverse.feature.update', { feature: 'Post', set: { extent: { kind: 'distance', from: 0, to: 24 } } })
    const { features, results } = useReverse.getState()
    const skin = features.find((f) => f.name === 'Skin')!
    expect(results[skin.id].status, results[skin.id].message).toBe('ok')
    // Kept by a project, and one with an edge there is not is refused; saved
    // as the schema an older build refuses, which would leave the edges free.
    const saved = JSON.parse(JSON.stringify(collectReversePart()))
    expect(collectProject(headless.session.sources.current, null, 'test').manifest.schemaVersion).toBe(3)
    expect(reverseSection.schema!({ ...saved, features: saved.features.filter((f: { kind: string }) => f.kind !== 'surface') })).toBeLessThan(3)
    resetReverse()
    applyReversePart(saved)
    expect(useReverse.getState().features.find((f) => f.name === 'Skin')).toMatchObject({ fit: { sides: (skin as SurfaceFeature).fit.sides } })
    expect(() => validateReversePart(JSON.parse(JSON.stringify(saved).replace('"edge":"u0"', '"edge":"w0"')))).toThrow(/surface\.fit\.side\.edge/)
  }, 120_000)

  it('holds an edge on a body’s face that begins 0.2 mm past the region', async () => {
    await run('scan.open', { bytes: stlBytes(soupOf(mesh)), name: 'skin.stl', discard: true })
    await run('reverse.feature.add', { feature: { kind: 'sketch', name: 'Plan', plane: { kind: 'world', axis: 'z' }, sketch: { shapes: [{ kind: 'rectangle', id: 1, from: [-10, 0], to: [0.8, 10.02], fixed: true }] } } })
    await run('reverse.feature.add', { feature: { kind: 'extrude', name: 'Block', sketchId: 'Plan', regions: 'all', extent: { kind: 'distance', from: -1, to: 21 }, op: 'new' } })
    const made = (await run('reverse.feature.add', { feature: { kind: 'surface', name: 'Skin', region: { box: { min: [0, -10, -1], max: [20, 11, 21] } }, fit: { normal: [0, 1, 0], along: [1, 0, 0], sides: [{ edge: 'u0', body: 'Block', face: { kind: 'plane', near: { at: [-4.6, 10.02, 10], radius: 2 } }, mode: 'tangent' }] } } })) as { result: { status: string; message?: string; warning?: string; surface: { sides: { gap: number; angle: number; beyond?: number }[] } } }
    expect(made.result.status, made.result.message).toBe('ok')
    expect(made.result.warning ?? '').not.toMatch(/edge u0/)
    expect(made.result.surface.sides[0].beyond).toBeUndefined()
    expect(made.result.surface.sides[0].gap).toBeLessThan(0.001)
    expect(made.result.surface.sides[0].angle).toBeLessThan(0.2)
  })

  it('keeps the same edges held where the scan is laid another way and the part goes with it', async () => {
    for (const fit of [{ normal: [0, 1, 0], along: [1, 0, 0] }, { normal: [0, 1, 0] }, {}]) {
      resetReverse()
      await run('align.clear', {}).catch(() => {})
      await run('scan.open', { bytes: stlBytes(soupOf(mesh)), name: 'skin.stl', discard: true })
      await run('reverse.feature.add', { feature: { kind: 'sketch', name: 'Round', plane: { kind: 'world', axis: 'z' }, sketch: { shapes: [{ kind: 'circle', id: 1, center: [0, 0], radius: 10 }] } } })
      await run('reverse.feature.add', { feature: { kind: 'extrude', name: 'Post', sketchId: 'Round', regions: 'all', extent: { kind: 'distance', from: 0, to: 20 }, op: 'new' } })
      type Made = { result: { status: string; message?: string; surface: { sides: { gap: number; angle: number }[] } } }
      let held: string | null = null
      for (const edge of ['u0', 'u1', 'v0', 'v1']) {
        const made = await run<Made>('reverse.feature.add', { feature: { kind: 'surface', name: 'Skin', region: { box: { min: [0, -10, -1], max: [20, 11, 21] } }, fit: { ...fit, sides: [{ edge, body: 'Post', face: { kind: 'cylinder' }, mode: 'tangent' }] } } }).catch(() => null)
        if (made?.result.status === 'ok' && made.result.surface.sides[0].gap < 0.05) {
          held = edge
          break
        }
        if (useReverse.getState().features.some((f) => f.name === 'Skin')) await run('reverse.feature.remove', { feature: 'Skin' })
      }
      expect(held).not.toBeNull()
      // Turned half round about Y, about Z, and stood on end.
      for (const [z, x] of [[[0, 0, -1], [-1, 0, 0]], [[0, 0, 1], [-1, 0, 0]], [[1, 0, 0], [0, 1, 0]]]) {
        await run('align.frame', { origin: { point: [0, 0, 0] }, z: { direction: z }, x: { direction: x }, carry: true })
        await run('reverse.build', {})
        const { features, results } = useReverse.getState()
        const r = results[features.find((f) => f.name === 'Skin')!.id]
        expect(r.status, `${JSON.stringify(fit)} ${held} ${z}: ${r.message}`).toBe('ok')
        expect(r.surface!.sides![0].gap).toBeLessThan(0.05)
        expect(r.surface!.sides![0].angle).toBeLessThan(1)
      }
    }
  }, 240_000)
})
