// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest'
import {
  caliperBeam,
  caliperDirection,
  findFarSide,
  jawWidthFor,
  moveCaliper,
  readCaliper,
  scaleCaliper,
  type CaliperDef,
  type CaliperElements,
  type CaliperSurface,
} from '../src/core/caliper'
import { buildMeshGraph } from '../src/core/geometry/buildGraph'
import { caliperSurface } from '../src/core/mesh/caliperMesh'
import { buildSolidIndex } from '../src/core/thickness/thickness'
import type { CylinderFit, PlaneFit, Vec3 } from '../src/core/types'
import { english } from '../src/i18n'
import { boxMesh } from './helpers'

const surfaceOf = (soup: Float32Array): CaliperSurface => {
  const g = buildMeshGraph({ kind: 'soup', positions: soup })
  const index = Uint32Array.from(g.indices)
  return caliperSurface(buildSolidIndex(g.positions, index), g.positions, g.normals, index)
}

const quad = (out: number[], a: Vec3, b: Vec3, c: Vec3, d: Vec3) => out.push(...a, ...b, ...c, ...a, ...c, ...d)

/** A sheet of squares over x and y from −half to half, at `z(x, y)`, facing up
 *  or down. */
function sheet(out: number[], half: number, step: number, z: (x: number, y: number) => number, up: boolean, cx = 0) {
  const n = Math.round((2 * half) / step)
  const at = (i: number, j: number): Vec3 => {
    const x = -half + i * step
    const y = -half + j * step
    return [cx + x, y, z(x, y)]
  }
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      if (up) quad(out, at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1))
      else quad(out, at(i, j), at(i, j + 1), at(i + 1, j + 1), at(i + 1, j))
    }
  }
}

/** A wall between the two heights: its skins alone, which is all a caliper
 *  meets away from the edges. */
function wall(top: (x: number, y: number) => number, bottom: (x: number, y: number) => number = () => 0, step = 0.5): CaliperSurface {
  const out: number[] = []
  sheet(out, 10, step, top, true)
  sheet(out, 10, step, bottom, false)
  return surfaceOf(Float32Array.from(out))
}

/** The gap between a floor facing up at `low` and a ceiling facing down. */
function gap(low: (x: number, y: number) => number, high: (x: number, y: number) => number): CaliperSurface {
  const out: number[] = []
  sheet(out, 10, 0.5, low, true)
  sheet(out, 10, 0.5, high, false)
  return surfaceOf(Float32Array.from(out))
}

const on = (point: Vec3, normal: Vec3 = [0, 0, 1], more: Partial<CaliperDef> = {}): CaliperDef => ({
  mode: 'outside',
  direction: { kind: 'normal' },
  width: 6,
  a: { point, normal },
  b: null,
  ...more,
})

const words = (r: { warnings: Parameters<typeof english>[0][] }) => r.warnings.map((w) => english(w))

describe('an outside caliper', () => {
  it('reads a flat wall as thick as it is, from either side', () => {
    const s = wall(() => 10)
    const down = readCaliper(on([0, 0, 10]), [], s)
    expect(down.reading).toBeCloseTo(10, 5)
    expect(down.mean).toBeCloseTo(10, 5)
    expect(down.warnings).toEqual([])
    expect(down.b?.point[2]).toBeCloseTo(0, 5)
    // 6 mm across on a half-millimetre grid.
    expect(down.jaws![0].count).toBe(113)
    expect(down.jaws![0].spread).toBeCloseTo(0, 5)
    const up = readCaliper(on([0, 0, 0], [0, 0, -1]), [], s)
    expect(up.reading).toBeCloseTo(10, 5)
    expect(up.direction).toEqual([0, 0, -1])
  })

  it('reads the tops of layer ridges with a wide jaw, and the surface with a narrow one', () => {
    // Ridges 0.1 mm high every 2 mm, the spot in a valley.
    const s = wall((x) => 10 + 0.1 * Math.max(0, Math.cos(Math.PI * (x - 1))), () => 0, 0.25)
    const wide = readCaliper(on([0, 0, 10]), [], s)
    expect(wide.reading).toBeCloseTo(10.1, 3)
    expect(wide.jaws![0].spread).toBeCloseTo(0.1, 3)
    expect(wide.mean!).toBeGreaterThan(10.02)
    expect(wide.mean!).toBeLessThan(10.05)
    const narrow = readCaliper(on([0, 0, 10], [0, 0, 1], { width: 0.8 }), [], s)
    expect(narrow.reading).toBeCloseTo(10, 2)
  })

  it('is pushed out by the height of one stray vertex, and shows it in the spread', () => {
    const s = wall((x, y) => (x === 1 && y === 1 ? 10.3 : 10))
    const r = readCaliper(on([0, 0, 10]), [], s)
    expect(r.reading).toBeCloseTo(10.3, 4)
    expect(r.jaws![0].spread).toBeCloseTo(0.3, 4)
    expect(r.jaws![0].contact[0]).toBeCloseTo(1, 4)
    expect(r.jaws![0].contact[1]).toBeCloseTo(1, 4)
    expect(r.mean! - 10).toBeLessThan(0.01)
  })

  it('warns when the jaws are not square to the surface', () => {
    const tan5 = Math.tan((5 * Math.PI) / 180)
    const s = wall((x) => 10 + tan5 * x, (x) => tan5 * x)
    const r = readCaliper(on([0, 0, 10], [0, 0, 1], { direction: { kind: 'world', axis: 'z' }, b: { point: [0, 0, 0], normal: [0, 0, -1] } }), [], s)
    // The jaw rests on the high side of its rim, on both faces.
    expect(r.reading).toBeCloseTo(10 + 2 * 3 * tan5, 4)
    expect(r.mean).toBeCloseTo(10, 4)
    expect(r.jaws![0].tilt).toBeCloseTo(5, 2)
    expect(words(r)).toEqual(['The surface under jaw A is 5.0° off square to it.', 'The surface under jaw B is 5.0° off square to it.'])
    // Held to the surface it is square, and reads the wall across.
    const held = readCaliper(on([0, 0, 10]), [], s)
    expect(held.reading).toBeCloseTo(10 * Math.cos((5 * Math.PI) / 180), 3)
    expect(held.warnings).toEqual([])
  })

  it('reads a part of large flat triangles, and says how few points it stands on', () => {
    // Twelve triangles, no vertex anywhere near the jaws.
    const s = surfaceOf(boxMesh(8, 1))
    const r = readCaliper(on([1, 2, 4]), [], s)
    expect(r.reading).toBeCloseTo(8, 5)
    expect(r.mean).toBeUndefined()
    expect(r.jaws![0]).toMatchObject({ count: 0, spread: null, tilt: null })
    expect(words(r)[0]).toBe('Only 0 points of the scan are under jaw A: take a wider jaw.')
  })

  it('stands in the gap over a wall rather than on the next wall', () => {
    const out: number[] = []
    for (const z of [0, 3]) {
      sheet(out, 10, 0.5, () => z + 2, true)
      sheet(out, 10, 0.5, () => z, false)
    }
    // Two walls 2 mm thick, 1 mm between them, under a jaw 6 mm wide.
    const r = readCaliper(on([0, 0, 2]), [], surfaceOf(Float32Array.from(out)))
    expect(r.reading).toBeCloseTo(2, 5)
  })

  it('has no reading where the wall has no far side, or both jaws are on one', () => {
    const out: number[] = []
    sheet(out, 10, 1, () => 0, true)
    const s = surfaceOf(Float32Array.from(out))
    expect(english(readCaliper(on([0, 0, 0]), [], s).invalid!)).toBe('There is no far side straight across from here.')
    const w = wall(() => 10)
    const same = readCaliper(on([0, 0, 10], [0, 0, 1], { direction: { kind: 'chord' }, b: { point: [0, 0, 10], normal: [0, 0, 1] } }), [], w)
    expect(same.invalid).toBeDefined()
    expect(english(readCaliper(on([0, 0, 10]), [], null).invalid!)).toBe('There is no scan to read.')
  })
})

describe('an inside caliper', () => {
  it('reads a slot at its narrowest under the jaws', () => {
    const s = gap(() => 0, (x) => 5 + 0.02 * x * x)
    const r = readCaliper(on([0, 0, 0], [0, 0, 1], { mode: 'inside' }), [], s)
    expect(r.reading).toBeCloseTo(5, 4)
    expect(r.mean!).toBeGreaterThan(5)
  })

  it('never takes the outside of a thin wall across the gap', () => {
    // The upper wall is 1 mm thick, its far face well within a jaw's width.
    const out: number[] = []
    sheet(out, 10, 0.5, () => 0, true)
    sheet(out, 10, 0.5, () => 2, false)
    sheet(out, 10, 0.5, () => 3, true)
    const r = readCaliper(on([0, 0, 0], [0, 0, 1], { mode: 'inside' }), [], surfaceOf(Float32Array.from(out)))
    expect(r.reading).toBeCloseTo(2, 5)
  })

  it('reads a bore across its axis with a narrow jaw, and says so of a wide one', () => {
    // A Ø28 ring with a Ø20 bore, 24 long, along z.
    const out: number[] = []
    const at = (r: number, i: number, z: number): Vec3 => [r * Math.cos((i * Math.PI) / 180), r * Math.sin((i * Math.PI) / 180), z]
    for (let i = 0; i < 360; i++) {
      for (let z = -12; z < 12; z += 0.5) {
        quad(out, at(10, i, z), at(10, i, z + 0.5), at(10, i + 1, z + 0.5), at(10, i + 1, z))
        quad(out, at(14, i, z), at(14, i + 1, z), at(14, i + 1, z + 0.5), at(14, i, z + 0.5))
      }
      quad(out, at(10, i, 12), at(14, i, 12), at(14, i + 1, 12), at(10, i + 1, 12))
      quad(out, at(10, i, -12), at(10, i + 1, -12), at(14, i + 1, -12), at(14, i, -12))
    }
    const s = surfaceOf(Float32Array.from(out))
    const bore: CylinderFit = {
      kind: 'cylinder', center: [0, 0, 0], axis: [0, 0, 1], radius: 10, length: 24, sigma: 0, usedPoints: 1, regionSize: 1, coverage: 360,
    } as unknown as CylinderFit
    const els: CaliperElements = [{ id: 7, name: 'Bore', fit: bore }]
    const def = on([10, 0, 0], [-1, 0, 0], { mode: 'inside', width: 1.4, direction: { kind: 'element', id: 7, square: true } })
    const narrow = readCaliper(def, els, s)
    expect(narrow.invalid && english(narrow.invalid)).toBeUndefined()
    expect(narrow.reading).toBeCloseTo(20 - 2 * (10 - Math.sqrt(100 - 0.49)), 2)
    expect(narrow.direction![0]).toBeCloseTo(-1, 6)
    expect(words(narrow)).toEqual([])
    const wide = readCaliper({ ...def, width: 6 }, els, s)
    // A flat jaw touches a hollow wall at its edges: 0.46 mm in on each side.
    expect(wide.reading).toBeCloseTo(20 - 2 * (10 - Math.sqrt(91)), 2)
    expect(words(wide)[0]).toMatch(/^The wall curves in under jaw A/)
  })

  it('has no reading on a face with nothing opposite', () => {
    const r = readCaliper(on([0, 0, 10], [0, 0, 1], { mode: 'inside' }), [], wall(() => 10))
    expect(english(r.invalid!)).toBe('There is no wall opposite this one: the inside jaws need a gap.')
  })
})

describe('the caliper’s direction', () => {
  const plane = { kind: 'plane', center: [0, 0, 0], normal: [0, 0, -1] } as unknown as PlaneFit
  const els: CaliperElements = [{ id: 1, name: 'Plane 1', fit: plane }]
  const a: Vec3 = [0, 0, 10]
  const opposite = { point: [1, 0, 0] as Vec3, normal: [0, 0, -1] as Vec3 }

  it('is the two surfaces’ between them, turned out of the first', () => {
    const lean = Math.sin((4 * Math.PI) / 180)
    const n: Vec3 = [lean, 0, Math.cos((4 * Math.PI) / 180)]
    const { dir } = caliperDirection(on(a, n, { b: opposite }), [])!
    expect((Math.asin(dir[0]) * 180) / Math.PI).toBeCloseTo(2, 6)
  })

  it('is an element’s, a coordinate axis, or the line between the spots, signed out of the first', () => {
    const at = (direction: CaliperDef['direction']) => caliperDirection(on(a, [0, 0, 1], { direction, b: opposite }), els)!.dir
    expect(at({ kind: 'element', id: 1 }).map((v) => v + 0)).toEqual([0, 0, 1])
    expect(at({ kind: 'world', axis: 'z' })).toEqual([0, 0, 1])
    const chord = at({ kind: 'chord' })
    expect(chord[0]).toBeCloseTo(-1 / Math.sqrt(101), 9)
    expect(caliperDirection(on(a, [0, 0, 1], { direction: { kind: 'element', id: 9 } }), els)).toBeNull()
  })

  it('falls back to the line between the spots where the surfaces face apart, and says so', () => {
    const s = wall((x) => 10 + 0.5 * x)
    const n: Vec3 = [-0.5 / Math.hypot(0.5, 1), 0, 1 / Math.hypot(0.5, 1)]
    const r = readCaliper(on([0, 0, 10], n, { b: { point: [0, 0, 0], normal: [0, 0, -1] } }), [], s)
    expect(r.direction![2]).toBeCloseTo(1, 9)
    expect(words(r)[0]).toBe('The two spots face 27° away from each other, so the caliper stands along the line between them.')
  })
})

describe('around the reading', () => {
  it('finds the far side through a wall and across a gap', () => {
    const through = findFarSide(on([2, 1, 10]), [], wall(() => 10))!
    expect(through.point.map((v) => +v.toFixed(5) + 0)).toEqual([2, 1, 0])
    expect(through.normal[2]).toBeCloseTo(-1, 6)
    const across = findFarSide(on([2, 1, 0], [0, 0, 1], { mode: 'inside' }), [], gap(() => 0, () => 5))!
    expect(across.point.map((v) => +v.toFixed(5) + 0)).toEqual([2, 1, 5])
  })

  it('draws its beam square to the jaws, as long as the reading', () => {
    const r = readCaliper(on([0, 0, 10], [0, 0, 1], { direction: { kind: 'world', axis: 'z' }, b: { point: [2, 0, 0], normal: [0, 0, -1] } }), [], wall(() => 10))
    const [p, q] = caliperBeam(r.jaws!, r.direction!)
    expect(p).toEqual([1, 0, 10])
    expect(q).toEqual([1, 0, 0])
  })

  it('goes with the part when that is moved or scaled', () => {
    const def = on([1, 2, 3], [0, 0, 1], { b: { point: [1, 2, 0], normal: [0, 0, -1] } })
    const moved = moveCaliper(def, (p) => [p[2], p[0], p[1]], (v) => [v[2], v[0], v[1]])
    expect(moved.a).toEqual({ point: [3, 1, 2], normal: [1, 0, 0] })
    expect(moved.b!.normal).toEqual([-1, 0, 0])
    expect(scaleCaliper(def, 25.4)).toMatchObject({ width: 6 * 25.4, a: { point: [25.4, 50.8, 3 * 25.4], normal: [0, 0, 1] } })
  })

  it('starts with jaws sized to the part, at a round figure', () => {
    expect(jawWidthFor(50)).toBe(4)
    expect(jawWidthFor(0.7)).toBe(0.06)
    expect(jawWidthFor(1200)).toBe(100)
  })
})
