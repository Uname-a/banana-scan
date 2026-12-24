// SPDX-License-Identifier: AGPL-3.0-only
// Textures that follow the surface (T44), and turned and slid on it (T45).

import { describe, expect, it } from 'vitest'
import type { Vec3 } from '../../../src/core/types'
import { rigidApply, rigidFromAxisAngle } from '../../../src/core/deviation/rigid'
import { regionPatch } from '../../../src/core/develop/flatPattern'
import { unrollPatch } from '../../../src/core/develop/unroll'
import { mappingForRegion } from '../core/fitMapping'
import { flattenPainted, followLayers, FollowError, type Flattened } from '../core/follow'
import { mapPoint, prepareMapping } from '../core/mapping'
import { frameAt, movedMapping, slidBy, textureAxes, turnAlong, turnedAbout, uvAt } from '../core/place'
import type { Mapping, Placement } from '../core/types'
import { box, plate, type Mesh } from './applyShapes'
import { graphOf } from './workerKit'

const PLAIN: Placement = { scale: [1, 1], rotationDeg: 0, offset: [0, 0] }
const TILE = { width: 5, height: 5 }

/** A plate bent by a formula of (x, y). */
function bent(nx: number, ny: number, step: number, at: (x: number, y: number) => Vec3): Mesh {
  const m = plate(nx, ny, step)
  for (let v = 0; v < m.positions.length / 3; v++) m.positions.set(at(m.positions[v * 3], m.positions[v * 3 + 1]), v * 3)
  return m
}
const all = (m: Mesh) => new Float32Array(m.positions.length / 3).fill(1)
const uvOf = (mapping: Mapping, m: Mesh, v: number, placement = PLAIN) => {
  const ready = prepareMapping(mapping, placement, TILE, m.positions)
  const out = new Float64Array(6)
  mapPoint(ready, v, m.positions[v * 3], m.positions[v * 3 + 1], m.positions[v * 3 + 2], 0, 0, 1, out, new Float64Array(3))
  return [out[0], out[1]]
}
const dist = (m: Mesh, a: number, b: number) => Math.hypot(...[0, 1, 2].map((k) => m.positions[a * 3 + k] - m.positions[b * 3 + k]))
const R = 10
/** Two thirds of a tube of radius R about the x axis, seen from outside. */
const tube = bent(31, 43, 1, (x, y) => [x, R * Math.sin(y / R), -R * Math.cos(y / R)])

describe('unrolled', () => {
  it('lays a cylinder and a cone out as the flat pattern does', () => {
    const half = 20
    const [s, c] = [Math.sin((half * Math.PI) / 180), Math.cos((half * Math.PI) / 180)]
    const cone = bent(31, 31, 0.5, (x, y) => {
      const rho = 6 + x * s
      return [x * c, rho * Math.cos(y / 6), rho * Math.sin(y / 6)]
    })
    const cases: [Mesh, Mapping, Parameters<typeof unrollPatch>[1]][] = [
      [tube, { kind: 'unrolled', origin: [15, 0, 0], axis: [1, 0, 0], radius: R, halfAngle: 0, front: [0, 1, 1] }, { kind: 'cylinder', center: [15, 0, 0], axis: [1, 0, 0], radius: R }],
      [cone, { kind: 'unrolled', origin: [0, 0, 0], axis: [1, 0, 0], radius: 6, halfAngle: half, front: [0, 0, 1] }, { kind: 'cone', center: [0, 0, 0], axis: [1, 0, 0], radius: 6, halfAngle: half }],
    ]
    for (const [m, mapping, surface] of cases) {
      const g = graphOf(m)
      const patch = regionPatch(g.positions, g.indices, g.vertexCount, Uint32Array.from({ length: g.vertexCount }, (_, v) => v))
      const { uv } = unrollPatch(patch, surface)
      // The same layout but for where it is held and which way it is
      // turned: the same distance between any two points.
      const n = patch.vertexCount
      for (let i = 0; i < 60; i++) {
        const [a, b] = [(i * 37) % n, (i * 101 + 13) % n]
        const [ua, ub] = [a, b].map((v) => uvOf(mapping, { positions: g.positions, indices: g.indices }, patch.source[v]))
        expect(Math.hypot(ua[0] - ub[0], ua[1] - ub[1])).toBeCloseTo(Math.hypot(uv[a * 2] - uv[b * 2], uv[a * 2 + 1] - uv[b * 2 + 1]), 3)
      }
    }
  })

  it('is fitted to what is painted, the seam away from it', () => {
    const g = graphOf(tube)
    const { mapping, radius, sigma } = mappingForRegion(g, Uint32Array.from({ length: g.vertexCount }, (_, v) => v), 'unrolled')
    expect(mapping.kind).toBe('unrolled')
    expect(radius).toBeCloseTo(R, 2)
    expect(sigma).toBeLessThan(0.01)
    // No neighbour is torn from another by a seam.
    for (let t = 0; t < g.indices.length; t += 3) {
      const [a, b] = [g.indices[t], g.indices[t + 1]]
      const m = { positions: g.positions, indices: g.indices }
      const [ua, ub] = [uvOf(mapping, m, a), uvOf(mapping, m, b)]
      expect(Math.hypot(ua[0] - ub[0], ua[1] - ub[1])).toBeCloseTo(dist(m, a, b), 1)
    }
  })

  it('takes a cone for a cone', () => {
    const m = bent(31, 61, 0.5, (x, y) => [x * Math.cos(0.3), (6 + x * Math.sin(0.3)) * Math.cos(y / 6), (6 + x * Math.sin(0.3)) * Math.sin(y / 6)])
    const g = graphOf(m)
    const { mapping } = mappingForRegion(g, Uint32Array.from({ length: g.vertexCount }, (_, v) => v), 'unrolled')
    expect(mapping.kind === 'unrolled' && mapping.halfAngle).toBeCloseTo((0.3 * 180) / Math.PI, 1)
  })
})

describe('flattened', () => {
  // A wave: it unrolls without stretch, and no plane or cylinder fits it.
  const wave = bent(41, 21, 0.5, (x, y) => [x, y, 2 * Math.sin(x / 3)])
  const g = graphOf(wave)
  const held = mappingForRegion(g, Uint32Array.from({ length: g.vertexCount }, (_, v) => v), 'flattened').mapping as Flattened

  it('keeps every edge its length over a surface that unrolls', () => {
    const r = flattenPainted(g, all(wave), held)
    expect(r.pieces).toBe(1)
    expect(r.stretch.mean).toBeLessThan(0.5)
    for (let t = 0; t < g.indices.length; t += 3) {
      const [a, b] = [g.indices[t], g.indices[t + 1]]
      const d = Math.hypot(r.uv[a * 2] - r.uv[b * 2], r.uv[a * 2 + 1] - r.uv[b * 2 + 1])
      expect(Math.abs(d - dist(wave, a, b))).toBeLessThan(0.01 * dist(wave, a, b) + 1e-3)
    }
  })

  it('stays put as more is painted, and is not mirrored', () => {
    const some = Float32Array.from({ length: g.vertexCount }, (_, v) => (g.positions[v * 3] > 6 && g.positions[v * 3] < 14 ? 1 : 0))
    const a = flattenPainted(g, some, held).uv
    const b = flattenPainted(g, all(wave), held).uv
    for (let v = 0; v < g.vertexCount; v++) {
      if (!some[v]) continue
      expect(a[v * 2]).toBeCloseTo(b[v * 2], 1)
      expect(a[v * 2 + 1]).toBeCloseTo(b[v * 2 + 1], 1)
    }
    const frame = frameAt(g, { kind: 'uv', uv: b }, all(wave), TILE)!
    const n = [0, 1, 2].map((k) => frame.u[(k + 1) % 3] * frame.v[(k + 2) % 3] - frame.u[(k + 2) % 3] * frame.v[(k + 1) % 3])
    expect(n[0] * frame.normal[0] + n[1] * frame.normal[1] + n[2] * frame.normal[2]).toBeGreaterThan(0.95)
  })

  it('says how far a dome had to stretch', () => {
    const dome = bent(25, 25, 1, (x, y) => [x, y, Math.sqrt(400 - (x - 12) ** 2 - (y - 12) ** 2)])
    const dg = graphOf(dome)
    const { mapping } = mappingForRegion(dg, Uint32Array.from({ length: dg.vertexCount }, (_, v) => v), 'flattened')
    const { stretch } = flattenPainted(dg, all(dome), mapping as Flattened)
    expect(stretch.max).toBeGreaterThan(1)
    expect(stretch.max).toBeLessThan(40)
  })

  it('folds the rim out flat, over a sharp edge too', () => {
    // A strip bent square at x = 5: painted up to the bend.
    const bend = graphOf(bent(21, 11, 0.5, (x, y) => (x <= 5 ? [x, y, 0] : [5, y, 5 - x])))
    const face = Float32Array.from({ length: bend.vertexCount }, (_, v) => (bend.positions[v * 3 + 2] > -1e-6 ? 1 : 0))
    const { mapping } = mappingForRegion(bend, Uint32Array.from({ length: bend.vertexCount }, (_, v) => v).filter((v) => face[v] > 0), 'flattened')
    const r = flattenPainted(bend, face, mapping as Flattened)
    expect(r.stretch.max).toBeLessThan(0.01)
    for (let t = 0; t < bend.indices.length; t += 3) {
      const [a, b] = [bend.indices[t], bend.indices[t + 1]]
      if (!face[a] && !face[b]) continue
      expect(Math.hypot(r.uv[a * 2] - r.uv[b * 2], r.uv[a * 2 + 1] - r.uv[b * 2 + 1])).toBeCloseTo(dist({ positions: bend.positions, indices: bend.indices }, a, b), 3)
    }
  })

  it('lays out patches apart from each other each on its own', () => {
    const two = Float32Array.from({ length: g.vertexCount }, (_, v) => (g.positions[v * 3] < 6 || g.positions[v * 3] > 14 ? 1 : 0))
    expect(flattenPainted(g, two, held).pieces).toBe(2)
  })

  it('refuses a closed surface, and nothing', () => {
    const cube = graphOf(box(0, 0, 0, 5, 5, 5))
    const code = (f: () => unknown) => {
      try {
        f()
      } catch (e) {
        return e instanceof FollowError ? e.code : e
      }
    }
    expect(code(() => flattenPainted(cube, new Float32Array(cube.vertexCount).fill(1), held))).toBe('closed')
    expect(code(() => flattenPainted(g, new Float32Array(g.vertexCount), held))).toBe('nothing')
  })

  it('is worked out for the layers that show', () => {
    const layer = { visible: true, mapping: held }
    const [on, off] = followLayers(g, [layer, { ...layer, visible: false }] as never, [all(wave), all(wave)])
    expect(on.mapping.kind).toBe('uv')
    expect(off.mapping.kind).toBe('flattened')
  })
})

describe('turned and slid on the part', () => {
  const g = graphOf(tube)
  const cylinder: Mapping = { kind: 'unrolled', origin: [15, 0, 0], axis: [1, 0, 0], radius: R, halfAngle: 0, front: [0, 1, 1] }
  const weights = new Float32Array(g.vertexCount).fill(1)

  it('reads which way the texture runs at a place', () => {
    const f = frameAt(g, cylinder, weights, TILE, [15, R, 0])!
    expect(f.at).toEqual([15, R, 0])
    // v runs up the axis, u round it.
    expect(f.v[0]).toBeCloseTo(1, 2)
    expect(Math.abs(f.u[2])).toBeCloseTo(1, 1)
  })

  it('turns about the place: the tile’s point there stays', () => {
    const f = frameAt(g, cylinder, weights, TILE)!
    const v = Array.from({ length: g.vertexCount }, (_, i) => i).find((i) => Math.hypot(...[0, 1, 2].map((k) => g.positions[i * 3 + k] - f.at[k])) < 1e-6)!
    const start: Placement = { scale: [1, 1], rotationDeg: 10, offset: [1, 2] }
    const was = uvOf(cylinder, tubeOf(g), v, start)
    const deg = turnAlong(f, [1, 0, 0])!
    const now = turnedAbout(start, f.uv, deg)
    const is = uvOf(cylinder, tubeOf(g), v, now)
    expect(is[0]).toBeCloseTo(was[0], 3)
    expect(is[1]).toBeCloseTo(was[1], 3)
    const along = textureAxes(f, now.rotationDeg).u
    expect(along[0]).toBeCloseTo(1, 2)
    expect(turnAlong(f, f.normal)).toBeNull()
  })

  it('slides by a step on the part', () => {
    const f = frameAt(g, cylinder, weights, TILE)!
    const p = slidBy(PLAIN, f, [3, 0, 0])
    // Up the axis is v.
    expect(p.offset[0]).toBeCloseTo(0, 2)
    expect(Math.abs(p.offset[1])).toBeCloseTo(3, 2)
    const to = frameAt(g, cylinder, weights, TILE, [f.at[0] + 3, f.at[1], f.at[2]])!
    const uv = uvAt(f, to.at)
    expect(uv[0]).toBeCloseTo(to.uv[0], 2)
    expect(uv[1]).toBeCloseTo(to.uv[1], 2)
  })

  it('goes with the part when it is moved', () => {
    const by = { ...rigidFromAxisAngle([0.6, 0, 0.8], 1.1), t: new Float64Array([5, -3, 2]) }
    const m = tubeOf(g)
    const moved: Mesh = { positions: m.positions.slice(), indices: m.indices }
    const out = new Float64Array(3)
    for (let v = 0; v < g.vertexCount; v++) {
      rigidApply(by, m.positions[v * 3], m.positions[v * 3 + 1], m.positions[v * 3 + 2], out)
      moved.positions.set(out, v * 3)
    }
    const mappings: Mapping[] = [
      { kind: 'planar', origin: [1, 2, 3], normal: [0, 0, 1] },
      { kind: 'cylindrical', origin: [15, 0, 0], axis: [1, 0, 0], repeats: 7 },
      { kind: 'cylindrical', origin: [15, 0, 0], axis: [1, 0, 0] },
      { kind: 'wrapped', origin: [15, 0, 0], axis: [1, 0, 0], repeats: 7 },
      cylinder,
    ]
    for (const mapping of mappings) {
      for (const v of [0, 200, 777]) {
        const a = uvOf(mapping, m, v), b = uvOf(movedMapping(mapping, by), moved, v)
        expect(b[0]).toBeCloseTo(a[0], 2)
        expect(b[1]).toBeCloseTo(a[1], 2)
      }
    }
  })
})

function tubeOf(g: { positions: Float32Array; indices: Uint32Array }): Mesh {
  return { positions: g.positions, indices: g.indices }
}
