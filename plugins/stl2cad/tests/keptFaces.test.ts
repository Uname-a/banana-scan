// SPDX-License-Identifier: AGPL-3.0-only
// The faces kept with a project and carried with the mesh: written and read
// back the same, held against the mesh they are opened on, moved with it.

import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { rigidApplyToPoints, rigidFromAxisAngle, type Rigid } from '../../../src/core/deviation/rigid'
import type { CollectContext, RestoreContext } from '../../../src/app/projectSections'
import type { ProjectManifest } from '../../../src/core/project/manifest'
import type { Vec3 } from '../../../src/core/types'
import type { SceneManager } from '../../../src/viewer/SceneManager'
import { DEFAULT_SMOOTH_DEG, findFaces, MOST_TRIANGLES } from '../core/faces'
import { facesFit, movedSurface } from '../core/keptFaces'
import { closeOpenings } from '../core/openings'
import { SURFACE_KINDS } from '../core/surfaces'
import type { FoundFaces } from '../state/stlCadStore'
import { groove, kernel, stlOf } from './kit'

type Mesh = { positions: Float32Array; indices: Uint32Array }
let onScreen: Mesh | null = null
const scene = { scanMesh: () => onScreen } as unknown as SceneManager
vi.mock('../../../src/commands/host', async (real) => ({ ...(await real<object>()), sceneOf: () => scene }))
vi.mock('../worker/stlCadClient', () => ({ stlCadClient: () => ({ forget: () => Promise.resolve() }) }))

const { stlCadSection } = await import('../app/projectSection')
const { findFaces: findFacesOf, meshMoved, meshPutInPlace } = await import('../app/stlCadActions')
const { withPatches, workMesh } = await import('../app/workMesh')
const { useStlCad } = await import('../state/stlCadStore')
const st = () => useStlCad.getState()

const copy = (m: Mesh): Mesh => ({ positions: m.positions.slice(), indices: m.indices.slice() })

/** Bodies side by side, with every kind of surface: a rounded box, a boss with
 *  a fillet, a cone, a threaded rod, and a block under a waved face. */
let part: Mesh
let found: FoundFaces
beforeAll(async () => {
  const k = await kernel()
  const box = k.makeBoxFromCorners({ x: 0, y: 0, z: 0 }, { x: 30, y: 20, z: 10 })
  const plate = k.getSubShapes(k.fuse(k.makeBoxFromCorners({ x: -20, y: -20, z: -5 }, { x: 20, y: 20, z: 0 }), k.makeCylinder(8, 10)), 'solid')[0]
  const foot = k.getSubShapes(plate, 'edge').filter((e) => {
    const c = (k as unknown as { getLinearCenterOfMass(s: number): { x: number; y: number; z: number } }).getLinearCenterOfMass(e)
    return Math.abs(c.z) < 1e-6 && Math.hypot(c.x, c.y) < 1e-6
  })
  const poles = [0, 1, 2, 3].map((i) => [0, 1, 2, 3].map((j) => ({ x: -9 + 6 * i, y: -9 + 6 * j, z: 5 + 2 * Math.sin(2 * i) * Math.cos(j) })))
  const wave = k.nurbsSurface({ degreeU: 3, degreeV: 3, poles, knotsU: [0, 1], knotsV: [0, 1], multiplicitiesU: [4, 4], multiplicitiesV: [4, 4] })
  const waved = k.getSubShapes(k.split(k.makeBoxFromCorners({ x: -6, y: -6, z: 0 }, { x: 6, y: 6, z: 12 }), [wave]), 'solid').sort((a, b) => k.getCenterOfMass(a).z - k.getCenterOfMass(b).z)[0]
  const bodies = [
    k.translate(waved, 0, 100, 0),
    k.fillet(box, k.getSubShapes(box, 'edge'), 3),
    k.translate(k.fillet(plate, foot, 2), 60, 0, 0),
    k.translate(k.makeCone(10, 4, 12), 0, 60, 0),
    k.translate(k.cut(k.makeCylinder(5, 10), groove(k, 5, 4.08, 10)), 60, 60, 0),
  ].map((s) => stlOf(k, s, 0.05, 0.35))
  const positions = new Float32Array(bodies.reduce((n, b) => n + b.positions.length, 0))
  const indices: number[] = []
  let at = 0
  for (const b of bodies) {
    positions.set(b.positions, at)
    for (const i of b.indices) indices.push(i + at / 3)
    at += b.positions.length
  }
  part = { positions, indices: Uint32Array.from(indices) }
  const f = findFaces(part.positions, part.indices)
  found = { faceOf: f.faceOf, faces: f.faces.map((x) => ({ ...x, triangles: x.triangles.length })), tolerance: f.tolerance, smoothDeg: f.smoothDeg, seconds: 0.5, edits: 2, of: part.indices }
}, 120_000)

beforeEach(() => {
  onScreen = part
  st().reset()
  useStlCad.setState({ found, smoothDeg: 35, tolerance: 0.004 })
})

/** The session saved, as the file has it: JSON and the archive's files. */
function saved() {
  const members = new Map<string, Uint8Array>()
  const part = stlCadSection.collect({ scanSaved: true, addMember: (name, bytes) => void members.set(name, bytes) } as CollectContext)
  return { value: part && JSON.parse(JSON.stringify(part)), members }
}
async function openedIn({ value, members }: ReturnType<typeof saved>) {
  const ctx: RestoreContext = { manifest: { scan: {} } as ProjectManifest, members }
  stlCadSection.prepare(value, ctx)()
  if (value !== undefined) await stlCadSection.restore!(value, ctx)
}

describe('the faces in a project', () => {
  it('come back as they were, with the settings', async () => {
    expect(new Set(found.faces.map((f) => f.surface.kind))).toEqual(new Set(SURFACE_KINDS))
    const file = saved()
    expect(stlCadSection.members!(file.value)).toEqual([...file.members.keys()])
    st().reset()
    // The mesh as another session reads it: the same numbers, other arrays.
    onScreen = copy(part)
    await openedIn(file)
    // JSON has no −0; every other number comes back to its last digit.
    expect(st().found!.faces).toEqual(JSON.parse(JSON.stringify(found.faces)))
    expect(st().found!.faceOf).toEqual(found.faceOf)
    expect(st().found!.edits).toBe(2)
    expect(st().found!.of).toBe(onScreen.indices)
    expect([st().smoothDeg, st().tolerance]).toEqual([35, 0.004])
    expect(st().error).toBeNull()
    expect(stlCadSection.holdsWork!()).toBe(true)
  })

  it('are not shown on a mesh that is another now, and it says so', async () => {
    const file = saved()
    const longer = copy(part)
    // One corner region moved by a tenth of a millimetre.
    for (let v = 0; v < longer.positions.length; v += 3) if (longer.positions[v] < 1 && longer.positions[v + 1] < 30) longer.positions[v] -= 0.1
    const fewer = { positions: part.positions, indices: part.indices.slice(3) }
    const turned = { positions: part.positions, indices: part.indices.slice() }
    turned.indices.copyWithin(0, 3, 6)
    for (const mesh of [longer, fewer, turned]) {
      onScreen = mesh
      await openedIn(file)
      expect(st().found).toBeNull()
      expect(st().error).toMatchObject({ key: 'stl2cad.project.noLongerFit' })
      expect(st().show).toBe('mesh')
    }
  })

  it('leave a project saved before them as it was, and one with nothing to keep without a part', async () => {
    await openedIn({ value: undefined, members: new Map() })
    expect(st()).toMatchObject({ found: null, error: null, smoothDeg: DEFAULT_SMOOTH_DEG, tolerance: null })
    expect(saved().value).toBeUndefined()
  })

  it('are not looked for on a mesh too large, and the page says so at once', async () => {
    onScreen = { positions: part.positions, indices: new Uint32Array(3 * MOST_TRIANGLES + 3) }
    expect(await findFacesOf(scene)).toBeNull()
    expect(st().error).toMatchObject({ key: 'stl2cad.error.large', params: { n: MOST_TRIANGLES + 1, most: MOST_TRIANGLES } })
    expect(st().running).toBeNull()
  })

  it('refuse a damaged file before anything is replaced', () => {
    const file = saved()
    const broken = (change: (v: { found: { faces: { surface: { kind: string } }[]; faceOf: string; tolerance: unknown } }) => void, members = file.members) => {
      const value = JSON.parse(JSON.stringify(file.value))
      change(value)
      return () => stlCadSection.prepare(value, { manifest: {} as ProjectManifest, members })
    }
    expect(broken(() => {})).not.toThrow()
    expect(broken((v) => (v.found.faces[0].surface.kind = 'blob'))).toThrow()
    expect(broken((v) => (v.found.tolerance = '1'))).toThrow()
    expect(broken((v) => v.found.faces.pop())).toThrow()
    expect(broken(() => {}, new Map())).toThrow()
    expect(st().found).toBe(found)
  })
})

describe('the openings closed', () => {
  /** The part without its first flat face, its opening closed. */
  function shut() {
    const flat = found.faces.findIndex((f) => f.surface.kind === 'plane')
    const indices = part.indices.filter((_, i) => found.faceOf[Math.floor(i / 3)] !== flat)
    onScreen = { positions: part.positions, indices }
    const closing = closeOpenings(onScreen.positions, indices)
    expect(closing.closed.map((o) => o.flat)).toEqual([true])
    st().closeMesh(withPatches(indices, closing))
    const mesh = workMesh(scene)!
    expect(mesh.indices.length).toBe(part.indices.length)
    const f = findFaces(mesh.positions, mesh.indices)
    st().setFound({ faceOf: f.faceOf, faces: f.faces.map((x) => ({ ...x, triangles: x.triangles.length })), tolerance: f.tolerance, smoothDeg: f.smoothDeg, seconds: 0, edits: 0, of: mesh.indices })
    return { closing, scan: onScreen }
  }

  it('come back with the project, the faces found on them', async () => {
    const { closing, scan } = shut()
    const file = saved()
    expect([...file.members.keys()].sort()).toEqual(['stl2cad-faces.i32', 'stl2cad-patches.u32'])
    expect(stlCadSection.members!(file.value).sort()).toEqual([...file.members.keys()].sort())
    onScreen = copy(scan)
    await openedIn(file)
    expect(st().error).toBeNull()
    expect(st().closed!.of).toBe(onScreen.indices)
    expect(st().closed!.closing).toEqual(closing)
    expect(st().found!.of).toBe(workMesh(scene)!.indices)
    // On another mesh neither is there.
    onScreen = copy(part)
    await openedIn(file)
    expect([st().closed, st().found]).toEqual([null, null])
    expect(st().error).toMatchObject({ key: 'stl2cad.project.noLongerFit' })
    delete file.value.found
    await openedIn(file)
    expect(st().error).toMatchObject({ key: 'stl2cad.project.patchesGone' })
  })

  it('stay with the mesh read again or moved, and never touch the one loaded', () => {
    const { scan } = shut()
    const before = scan.indices.slice()
    onScreen = copy(scan)
    meshPutInPlace(scene)
    expect(st().closed!.of).toBe(onScreen.indices)
    expect(st().found!.of).toBe(workMesh(scene)!.indices)
    const by = rigidFromAxisAngle([0, 0, 1], 1)
    onScreen = copy(scan)
    rigidApplyToPoints(by, onScreen.positions)
    meshMoved(scene, by)
    const mesh = workMesh(scene)!
    expect(mesh.indices.length).toBe(part.indices.length)
    expect(st().found!.of).toBe(mesh.indices)
    expect(facesFit(st().found!, mesh.positions, mesh.indices)).toBe(true)
    expect(scan.indices).toEqual(before)
    st().reopenMesh()
    expect(workMesh(scene)!.indices).toBe(onScreen.indices)
    expect(st().found).toBeNull()
  })
})

describe('the faces with the mesh', () => {
  const by: Rigid = rigidFromAxisAngle([2 / 7, 3 / 7, 6 / 7], 0.7)
  by.t.set([12, -30, 44])

  it('move with it, each surface to where its vertices went', () => {
    const moved = copy(part)
    rigidApplyToPoints(by, moved.positions)
    expect(facesFit(found, moved.positions, moved.indices)).toBe(false)
    onScreen = moved
    meshMoved(scene, by)
    const now = st().found!
    expect(now.of).toBe(moved.indices)
    expect(facesFit(now, moved.positions, moved.indices)).toBe(true)
    // There and back, a surface is what it was.
    const helix = found.faces.find((f) => f.surface.kind === 'helix')!.surface as { helix: { origin: Vec3 } }
    const back = rigidFromAxisAngle([2 / 7, 3 / 7, 6 / 7], -0.7)
    const spun = movedSurface(movedSurface(helix as never, { ...by, t: new Float64Array(3) as never }), back) as unknown as typeof helix
    spun.helix.origin.forEach((x, i) => expect(x).toBeCloseTo(helix.helix.origin[i], 9))
  })

  it('stay on the same mesh read again, and go with another', () => {
    onScreen = copy(part)
    meshPutInPlace(scene)
    expect(st().found!.of).toBe(onScreen.indices)
    expect(st().found!.faces).toBe(found.faces)
    onScreen = { positions: part.positions.map((x) => 1.01 * x), indices: part.indices.slice() }
    meshPutInPlace(scene)
    expect(st().found).toBeNull()
  })
})
