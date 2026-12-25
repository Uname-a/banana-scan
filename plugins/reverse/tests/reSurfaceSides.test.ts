// SPDX-License-Identifier: AGPL-3.0-only
// A fitted surface's edges held to the faces beside it (fit.sides): tangent
// to a wall's round where the scan runs off it a little askew, on an upright
// wall it stops short of; what such an edge refuses; and an agent's way to it,
// the faces picked on a body, answered with how each edge came out.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Vec3 } from '../../../src/core/types'
import type { SceneManager } from '../../../src/viewer/SceneManager'
import { refused, run, soupOf, startHeadless, stlBytes, type Headless } from '../../../tests/commandKit'
import { applyReversePart, collectReversePart, validateReversePart } from '../app/projectSection'
import { createReverseSession, installReverseSession } from '../app/reSession'
import type { SurfaceFeature } from '../core/features'
import { ReClient } from '../core/reClient'
import { DEFAULT_SURFACE_FIT, fitSurfaceReported } from '../core/surfaceFit'
import { type HeldFace, heldSides, holdOn } from '../core/surfaceSides'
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
  })
})

describe('fit.sides as an agent gives it', () => {
  const scene = { scanPositions: () => mesh.positions, scanIndices: () => Uint32Array.from(mesh.indices) } as unknown as SceneManager
  let headless: Headless
  const stops: (() => void)[] = []
  beforeAll(async () => {
    plugin.install?.()
    headless = await startHeadless()
    const session = createReverseSession({ sceneRef: { current: scene }, kernel: () => new ReClient(localKernel()) })
    stops.push(installReverseSession(session), session.watch())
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
    // The round moved, the surface goes with it.
    await run('reverse.feature.update', { feature: 'Post', set: { extent: { kind: 'distance', from: 0, to: 24 } } })
    const { features, results } = useReverse.getState()
    const skin = features.find((f) => f.name === 'Skin')!
    expect(results[skin.id].status, results[skin.id].message).toBe('ok')
    // Kept by a project, and one with an edge there is not is refused.
    const saved = JSON.parse(JSON.stringify(collectReversePart()))
    resetReverse()
    applyReversePart(saved)
    expect(useReverse.getState().features.find((f) => f.name === 'Skin')).toMatchObject({ fit: { sides: (skin as SurfaceFeature).fit.sides } })
    expect(() => validateReversePart(JSON.parse(JSON.stringify(saved).replace('"edge":"u0"', '"edge":"w0"')))).toThrow(/surface\.fit\.side\.edge/)
  }, 120_000)
})
