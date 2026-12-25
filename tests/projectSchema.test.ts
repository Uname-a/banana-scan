// SPDX-License-Identifier: AGPL-3.0-only
// Which builds open which projects. A project is saved as schema 2, or as the
// one a part of it asks for, PROJECT_SCHEMA at most, and a build refuses a
// higher one than that. Past that, a project from a newer build is
// told by its names: an element kind, a way of making one or a dimension
// type this build does not know is refused with the reload that brings the
// newer build, instead of the project opening with that element failed and
// everything built on it. That only holds while no name is ever taken out —
// a project saved earlier would then be refused as newer — so the names a
// schema 2 project can hold are pinned here.
import { beforeEach, describe, expect, it } from 'vitest'
import { PROJECT_SCHEMA, validateManifest } from '../src/core/project/manifest'
import { NEWER_PROJECT, PROJECT_NAMES } from '../src/core/project/validation'
import { collectProject } from '../src/app/project'
import { forgetKeptParts, keepUnownedParts, registerProjectSection } from '../src/app/projectSections'
import { useStore } from '../src/state/store'
import { useFlat } from '../src/state/flatStore'
import { useDeviation } from '../src/state/deviationStore'
import { useThickness } from '../src/state/thicknessStore'
import { fresh, sources } from './projectKit'

/** Every name a schema 2 project can hold. Add to these freely; taking one
 *  out strands every project that uses it — map such a name to its new one
 *  on load instead. */
const SCHEMA_2_NAMES: Record<keyof typeof PROJECT_NAMES, string[]> = {
  elementKinds: ['circle', 'cone', 'cylinder', 'line', 'plane', 'point', 'slot', 'sphere', 'torus'],
  creationMethods: [
    'circle:circle-coords', 'circle:circle-plane-cylinder', 'circle:circle-plane-sphere', 'circle:circle-points',
    'cone:cone-coords', 'cone:fit', 'cylinder:cylinder-coords', 'cylinder:fit', 'plane:fit', 'slot:fit', 'slot:slot-coords', 'sphere:fit', 'sphere:sphere-coords', 'torus:fit',
    'line:line-axis', 'line:line-coords', 'line:line-plane-plane', 'line:line-plane-point', 'line:line-project', 'line:line-pull-direction', 'line:line-slot-length', 'line:line-turned-axis', 'line:line-two-points',
    'plane:plane-angle', 'plane:plane-coords', 'plane:plane-line-plane', 'plane:plane-line-point', 'plane:plane-midplane',
    'plane:plane-offset', 'plane:plane-offset-point', 'plane:plane-slot-middle', 'plane:plane-symmetry', 'plane:plane-tangent-cylinder',
    'plane:plane-tangent-sphere', 'plane:plane-three-points', 'plane:plane-two-lines', 'plane:plane-view-line',
    'point:pick', 'point:point-center', 'point:point-centroid', 'point:point-coords', 'point:point-line-line',
    'point:point-line-plane', 'point:point-midpoint', 'point:point-project', 'point:point-three-planes',
  ],
  fitMethods: ['gaussian'],
  dimensionTypes: [
    'angle-axis-axis', 'angle-axis-plane', 'angle-plane-plane', 'caliper',
    'dist-axis-axis', 'dist-axis-plane', 'dist-plane-plane', 'dist-point-axis', 'dist-point-plane', 'dist-point-point',
    'form-circularity', 'form-cylindricity', 'form-flatness', 'form-sphericity', 'form-straightness', 'form-straightness-axis',
    'loc-coaxiality', 'loc-position', 'runout-circular', 'runout-total', 'orient-angularity', 'orient-parallelism', 'orient-perpendicularity', 'size-diameter', 'size-slot-length', 'size-slot-width',
  ],
  flatKinds: ['arc', 'circle', 'line', 'point', 'spline'],
  flatMethods: [
    'flat-arc-edge', 'flat-arc-pick', 'flat-circle-centers', 'flat-circle-edge', 'flat-circle-pick', 'flat-circle-seed',
    'flat-line-edge', 'flat-line-pick', 'flat-line-seed', 'flat-point-center', 'flat-point-intersect',
    'flat-point-midpoint', 'flat-point-pick', 'flat-spline-pick',
  ],
  flatDimensionTypes: ['flat-angle-line-line', 'flat-dist-line-line', 'flat-dist-point-line', 'flat-dist-point-point'],
}

/** A project as this build saves it, with a scan loaded: a JSON copy to edit. */
function project(): any {
  fresh()
  const manifest = JSON.parse(JSON.stringify(collectProject(sources(), null, 'test').manifest))
  expect(manifest.scan).not.toBeNull()
  return manifest
}

const constructed = (kind: string, method: string) => ({
  id: 1,
  kind,
  name: `${kind} 1`,
  color: '#123456',
  status: 'done',
  visible: true,
  source: { type: 'constructed', method, refs: [], params: [0, 0, 0] },
})

const flatElement = (kind: string, method: string) => ({
  id: 1,
  kind,
  name: `${kind} 1`,
  color: '#123456',
  visible: true,
  source: { type: 'picks', method, picks: [[1, 2]] },
  fit: null,
})

describe('project schema', () => {
  beforeEach(() => {
    useStore.setState(useStore.getInitialState(), true)
    useFlat.setState(useFlat.getInitialState(), true)
    useDeviation.setState(useDeviation.getInitialState(), true)
    useThickness.setState(useThickness.getInitialState(), true)
  })

  it('saves as schema 2, as 3 where a part asks for it, and opens 1 to 3', () => {
    const manifest = project()
    expect(PROJECT_SCHEMA).toBe(3)
    expect(manifest.schemaVersion).toBe(2)
    for (const schemaVersion of [1, 2, 3]) expect(() => validateManifest({ ...manifest, schemaVersion })).not.toThrow()
    expect(() => validateManifest({ ...manifest, schemaVersion: 4 })).toThrow(NEWER_PROJECT)
    const stop = registerProjectSection({ key: 'newer', collect: () => ({ held: true }), schema: (part) => ((part as { held: boolean }).held ? 3 : 0), prepare: () => () => {} })
    try {
      expect(project().schemaVersion).toBe(3)
    } finally {
      stop()
    }
    // A part carried for a plugin that is not here keeps its project's.
    keepUnownedParts({ ...manifest, schemaVersion: 3, newer: { held: true } }, new Map())
    try {
      expect(JSON.parse(JSON.stringify(collectProject(sources(), null, 'test').manifest))).toMatchObject({ schemaVersion: 3, newer: { held: true } })
    } finally {
      forgetKeptParts()
    }
  })

  it('still knows every name a schema 2 project can hold', () => {
    for (const [list, names] of Object.entries(SCHEMA_2_NAMES)) {
      const known = PROJECT_NAMES[list as keyof typeof PROJECT_NAMES]
      for (const name of names) expect(known.has(name), `${list}: ${name}`).toBe(true)
    }
  })

  it('holds the coordinate systems named, and refuses one whose axes are none', () => {
    const manifest: any = project()
    manifest.scan = { ...manifest.scan, systems: [{ name: 'Assembly', pose: [0, -1, 0, 5, 1, 0, 0, 0, 0, 0, 1, 0] }] }
    expect(() => validateManifest(structuredClone(manifest))).not.toThrow()
    const bent = structuredClone(manifest)
    bent.scan.systems[0].pose[1] = 1
    expect(() => validateManifest(bent)).toThrow(/systems/)
    const twice = structuredClone(manifest)
    twice.scan.systems.push(twice.scan.systems[0])
    expect(() => validateManifest(twice)).toThrow(/systems/)
  })

  it('holds the references an alignment was made on, and refuses ones it could not show', () => {
    const appliedReferences = {
      rms: 0.01,
      references: [{ name: 'Ball 1', nominal: [1, 2, 3], hold: 'dir', dir: [0, 0, 1], weight: 2, held: 0.01, off: [0, 0, 0.01] }],
    }
    const manifest: any = project()
    const align = { transform: { r: [1, 0, 0, 0, 1, 0, 0, 0, 1], t: [0, 0, 0] }, source: 'local', fittedOn: [{ name: 'Plane 1', points: 9, mean: 0, rms: 0.1 }] }
    manifest.scan = { ...manifest.scan, appliedReferences }
    manifest.deviation = { ...manifest.deviation, align }
    expect(() => validateManifest(structuredClone(manifest))).not.toThrow()
    const spoilt = structuredClone(manifest)
    spoilt.scan.appliedReferences.references[0].nominal = [1, 2]
    expect(() => validateManifest(spoilt)).toThrow(/appliedReferences/)
    const other = structuredClone(manifest)
    other.deviation.align.fittedOn[0].mean = 'none'
    expect(() => validateManifest(other)).toThrow(/fittedOn/)
  })

  it('opens a project made with every construction and dimension it knows', () => {
    const manifest = project()
    manifest.scan.elements = SCHEMA_2_NAMES.creationMethods
      .filter((m) => !m.endsWith(':fit') && !m.endsWith(':pick'))
      .map((m, i) => ({ ...constructed(...(m.split(':') as [string, string])), id: i + 1 }))
    manifest.scan.dimensions = SCHEMA_2_NAMES.dimensionTypes.map((type, i) => ({
      id: i + 1, type, name: `D${i + 1}`, refs: [1],
      ...(type === 'caliper' ? { caliper: { mode: 'outside', direction: { kind: 'normal' }, width: 2, a: { point: [0, 0, 0], normal: [0, 0, 1] }, b: null } } : {}),
    }))
    expect(() => validateManifest(manifest)).not.toThrow()
  })

  it('opens a caliper, its second jaw put or found, and no other shape of one', () => {
    const manifest = project()
    const jaw = { point: [1, 2, 3], normal: [0, 0, 1] }
    const caliper = { mode: 'inside', direction: { kind: 'element', id: 1, square: true }, width: 3, a: jaw, b: null }
    const saved = (c: unknown) => {
      manifest.scan.dimensions = [{ id: 1, type: 'caliper', name: 'Caliper 1', refs: [], caliper: c }]
      return () => validateManifest(manifest)
    }
    expect(saved(caliper)).not.toThrow()
    expect(saved({ ...caliper, b: jaw, direction: { kind: 'world', axis: 'y' } })).not.toThrow()
    for (const wrong of [
      undefined,
      { ...caliper, mode: 'sideways' },
      { ...caliper, width: 0 },
      { ...caliper, a: null },
      { ...caliper, b: { point: [1, 2], normal: [0, 0, 1] } },
      { ...caliper, direction: { kind: 'world', axis: 'w' } },
      { ...caliper, direction: { kind: 'element' } },
    ]) expect(saved(wrong), JSON.stringify(wrong)).toThrow()
  })

  it.each([
    ['an element kind', (m: any) => void (m.scan.elements = [constructed('ellipsoid', 'point-coords')]), 'element kind "ellipsoid"'],
    ['a construction', (m: any) => void (m.scan.elements = [constructed('plane', 'plane-bisector')]), 'construction "plane:plane-bisector"'],
    ['a construction of another kind', (m: any) => void (m.scan.elements = [constructed('line', 'point-coords')]), 'construction "line:point-coords"'],
    ['a dimension type', (m: any) => void (m.scan.dimensions = [{ id: 1, type: 'form-profile', name: 'S1', refs: [1] }]), 'dimension type "form-profile"'],
    ['a fit method', (m: any) => void (m.scan.settings.method = 'chebyshev'), 'fit method "chebyshev"'],
    ['a 2D element kind', (m: any) => void (m.flat.elements = [flatElement('ellipse', 'flat-point-pick')]), '2D element kind "ellipse"'],
    ['a 2D method', (m: any) => void (m.flat.elements = [flatElement('point', 'flat-point-tangent')]), '2D element method "flat-point-tangent"'],
    ['a 2D dimension type', (m: any) => void (m.flat.dimensions = [{ id: 1, type: 'flat-radius', name: 'R1', refs: [1], visible: true }]), '2D dimension type "flat-radius"'],
  ])('refuses %s it does not know as from a newer build', (_what, change, named) => {
    const manifest = project()
    change(manifest)
    expect(() => validateManifest(manifest)).toThrow(NEWER_PROJECT)
    expect(() => validateManifest(manifest)).toThrow(named)
  })

  it('takes a position’s basic dimensions as they are saved, and no others', () => {
    const position = (value: unknown) => () => {
      const manifest = project()
      manifest.scan.dimensions = [{ id: 1, type: 'loc-position', name: 'Position 1', refs: [1, 2], position: value }]
      validateManifest(manifest)
    }
    expect(position({ at: [10, null, 5.5] })).not.toThrow()
    expect(position({ at: [10, null, 5.5], dir: [0, 0, 1] })).not.toThrow()
    for (const bad of [null, { at: [1, 2] }, { at: [1, 2, 'x'] }, { at: [1, 2, 3], dir: [0, 1] }]) expect(position(bad)).toThrow('Malformed project')
  })

  it('still calls a name of the wrong type malformed', () => {
    const manifest = project()
    manifest.scan.dimensions = [{ id: 1, type: 7, name: 'D1', refs: [1] }]
    expect(() => validateManifest(manifest)).toThrow('Malformed project')
  })
})
