// SPDX-License-Identifier: AGPL-3.0-only
import { beforeEach, describe, expect, it } from 'vitest'
import {
  attachSurfaceScene,
  forgetAllSurfaces,
  forgetSurface,
  hasSurface,
  rememberSurface,
  surfaceOfElement,
  surfaceSource,
  surfacesMoved,
  useSurfaces,
} from '../src/app/surfaces'
import { useStore } from '../src/state/store'
import type { SceneManager } from '../src/viewer/SceneManager'
import { getSelectionFitter } from '../src/core/elements/registry'
import type { MeshGraph, PlaneFit } from '../src/core/types'

/** A stand-in for the viewport: just the scan's position buffer. */
function fakeScene(positions: Float32Array): SceneManager {
  const geometry = { getAttribute: () => ({ array: positions }) }
  return { scanGeometry: () => geometry } as unknown as SceneManager
}

const plane: PlaneFit = {
  kind: 'plane',
  center: [0, 0, 0],
  normal: [0, 0, 1],
  basisU: [1, 0, 0],
  basisV: [0, 1, 0],
  extentU: 5,
  extentV: 5,
  sigma: 0.01,
  usedPoints: 3,
  regionSize: 4,
  formError: 0.02,
}

// Four vertices: three on the plane within noise, one 1 mm off it.
const positions = Float32Array.from([
  0, 0, 0.005, //
  1, 0, -0.005, //
  9, 9, 9, // not in the region
  2, 2, 1, //
])

beforeEach(() => {
  forgetAllSurfaces()
  attachSurfaceScene(() => null)
  useStore.setState({
    elements: [
      {
        id: 1,
        name: 'Plane 1',
        kind: 'plane',
        color: '#000',
        status: 'done',
        visible: true,
        source: { type: 'fitted', seeds: [0], settings: { method: 'gaussian', sigma: 3 } },
        fit: plane,
      },
    ],
  })
})

/** One of each round kind, as pure points: a coarse grid with noise and a few
 *  points far out. */
const noisy = (f: (s: number, t: number, off: number) => [number, number, number]): Float32Array =>
  Float32Array.from(Array.from({ length: 600 }, (_, i) => f((i % 30) / 30, Math.floor(i / 30) / 19, i % 97 === 5 ? 1 : 0.02 * Math.sin(i * 2.3) * Math.cos(i * 0.7))).flat())

describe('surfaces', () => {
  it('reads nothing before the viewport is up or the fit has landed', () => {
    expect(surfaceSource(1)).toBeNull()
    attachSurfaceScene(() => fakeScene(positions))
    expect(surfaceSource(1)).toBeNull()
    rememberSurface(1, { region: Uint32Array.from([0, 1, 3]) })
    expect(hasSurface(1)).toBe(true)
    expect(surfaceSource(1)).not.toBeNull()
  })

  it('packs the coordinates of the points the fit used, and of its whole region where it used all', () => {
    attachSurfaceScene(() => fakeScene(positions))
    const region = Uint32Array.from([0, 1, 3])
    rememberSurface(1, { region, used: Uint32Array.from([0, 1]) })
    expect(Array.from(surfaceSource(1)!)).toEqual([0, 0, 0.005, 1, 0, -0.005].map((v) => Math.fround(v)))
    expect(Array.from(surfaceOfElement(1)!.vertices)).toEqual([0, 1])
    // A fit that kept a point far off, as one of very few points does, has it
    // in its sigma: it is not left out here either.
    rememberSurface(1, { region })
    expect(surfaceSource(1)!.length).toBe(9)
  })

  it('bumps the version as surfaces come, go and move', () => {
    const v0 = useSurfaces.getState().version
    rememberSurface(1, { region: Uint32Array.from([0]) })
    const v1 = useSurfaces.getState().version
    expect(v1).toBeGreaterThan(v0)
    surfacesMoved()
    const v2 = useSurfaces.getState().version
    expect(v2).toBeGreaterThan(v1)
    forgetSurface(1)
    expect(hasSurface(1)).toBe(false)
    expect(useSurfaces.getState().version).toBeGreaterThan(v2)
    // Forgetting what is not there changes nothing.
    const v3 = useSurfaces.getState().version
    forgetSurface(1)
    expect(useSurfaces.getState().version).toBe(v3)
  })

  it('is of as many points as every kind of fit says it used, at every cut-off', () => {
    const round = (r: number, a: number, z: number): [number, number, number] => [r * Math.cos(a), r * Math.sin(a), z]
    const soups = {
      plane: noisy((s, t, off) => [30 * s, 20 * t, off]),
      sphere: noisy((s, t, off) => round((10 + off) * Math.sin(0.2 + 2 * t), 2 * Math.PI * s, (10 + off) * Math.cos(0.2 + 2 * t))),
      cylinder: noisy((s, t, off) => round(10 + off, 2 * Math.PI * s, 20 * t)),
      cone: noisy((s, t, off) => round(6 + 6 * t + off, 2 * Math.PI * s, 20 * t)),
    }
    for (const [kind, soup] of Object.entries(soups)) {
      const all = Uint32Array.from({ length: soup.length / 3 }, (_, i) => i)
      const normals = new Float32Array(soup.length)
      const outward = (i: number) => (kind === 'plane' ? [0, 0, 1] : kind === 'sphere' ? [soup[i], soup[i + 1], soup[i + 2]] : [soup[i], soup[i + 1], 0])
      for (let i = 0; i < soup.length; i += 3) { const n = outward(i), l = Math.hypot(...n); for (let k = 0; k < 3; k++) normals[i + k] = n[k] / l }
      const graph = { positions: soup, normals, vertexCount: all.length, bboxDiag: 40 } as unknown as MeshGraph
      attachSurfaceScene(() => fakeScene(soup))
      for (const sigma of [0, 1, 2, 3] as const) {
        const fit = getSelectionFitter(kind)(graph, all, { method: 'gaussian', sigma })
        rememberSurface(1, fit)
        expect(surfaceSource(1)!.length / 3, `${kind} at ${sigma} sigma`).toBe(fit.usedPoints)
        if (sigma > 0) expect(fit.usedPoints).toBeLessThan(fit.regionSize)
      }
    }
  })
})
