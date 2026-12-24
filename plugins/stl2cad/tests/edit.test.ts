// SPDX-License-Identifier: AGPL-3.0-only
// The faces changed by hand: made, merged, added to, taken from, given to
// the faces beside them — and built after it.

import { beforeAll, describe, expect, it } from 'vitest'
import { editFaces, editMesh, fitKind, grownOverSmooth, reachOf, type EditMesh, type EditResult, type FaceEdit } from '../core/edit'
import { findFaces, type FaceFinding } from '../core/faces'
import { buildSolid } from '../core/solid'
import { SURFACE_KINDS, maxDistance } from '../core/surfaces'
import { kernel, stlOf, type Kernel } from './kit'

let k: Kernel
let part: { mesh: EditMesh; found: FaceFinding; volume: number }
beforeAll(async () => {
  k = await kernel()
  // A plate with a boss: planes and one cylinder.
  const shape = k.fuse(k.makeBoxFromCorners({ x: -20, y: -20, z: -5 }, { x: 20, y: 20, z: 0 }), k.translate(k.makeCylinder(8, 12), 0, 0, -2))
  const stl = stlOf(k, shape)
  part = { mesh: editMesh(stl.positions, stl.indices), found: findFaces(stl.positions, stl.indices), volume: k.getVolume(shape) }
}, 120_000)

const done = (r: EditResult) => {
  if (!r.ok) throw new Error(r.fault)
  return r
}
const edit = (e: FaceEdit, found = part.found) => done(editFaces(part.mesh, found, e))
const cylinder = () => part.found.faces.find((f) => f.surface.kind === 'cylinder')!

/** A finding that agrees with itself: every triangle where its face says,
 *  ids in order, areas and errors its own. */
function whole(f: FaceFinding) {
  const seen = new Int32Array(f.faceOf.length).fill(-1)
  f.faces.forEach((x, id) => {
    expect(x.id).toBe(id)
    for (const t of x.triangles) {
      expect(seen[t]).toBe(-1)
      seen[t] = id
    }
  })
  expect([...seen]).toEqual([...f.faceOf])
}

describe('editing the faces', () => {
  it('leaves the finding it was given as it was', () => {
    const before = part.found.faceOf.slice()
    edit({ op: 'remove', triangles: cylinder().triangles })
    expect(part.found.faceOf).toEqual(before)
  })

  it('takes triangles out, refuses the build, and gives them back to the neighbour that holds them', () => {
    const cyl = cylinder()
    const some = cyl.triangles.slice(0, 6)
    const out = edit({ op: 'remove', triangles: some })
    whole(out.finding)
    expect(out.note.loose).toBe(6)
    const refused = buildSolid(k, part.mesh.positions, part.mesh.indices, out.finding)
    expect(refused.report.ok).toBe(false)
    expect(refused.report.why?.key).toBe('stl2cad.solid.why.loose')

    const back = edit({ op: 'absorb' }, out.finding)
    whole(back.finding)
    expect(back.note.loose).toBe(0)
    for (const t of some) expect(back.finding.faces[back.finding.faceOf[t]].surface.kind).toBe('cylinder')
  })

  it('splits a face and merges the halves again on their one surface', () => {
    const cyl = cylinder()
    const { positions, indices } = part.mesh
    const half = cyl.triangles.filter((t) => positions[3 * indices[3 * t]] + positions[3 * indices[3 * t + 1]] + positions[3 * indices[3 * t + 2]] > 0)
    const split = edit({ op: 'make', triangles: half, kind: 'auto' })
    whole(split.finding)
    const cylinders = split.finding.faces.filter((f) => f.surface.kind === 'cylinder')
    expect(cylinders.length).toBe(2)
    const merged = edit({ op: 'make', triangles: Uint32Array.from(cylinders.flatMap((f) => [...f.triangles])).sort(), kind: 'auto' }, split.finding)
    whole(merged.finding)
    expect(merged.finding.faces.length).toBe(part.found.faces.length)
    const [id] = merged.note.touched
    const face = merged.finding.faces[id]
    expect(face.triangles).toEqual(cyl.triangles)
    expect(face.surface.kind === 'cylinder' && face.surface.cylinder.r).toBeCloseTo(8, 5)
    expect(face.area).toBeCloseTo(cyl.area, 6)

    const built = buildSolid(k, positions, indices, merged.finding)
    expect(built.report.why).toBeNull()
    expect(built.report.valid).toBe(true)
    expect(Math.abs(built.report.volume / part.volume - 1)).toBeLessThan(1e-5)
    k.release(built.shape!)
  }, 60_000)

  it('makes a freeform face of what no surface holds, and says the nearest', () => {
    const plane = part.found.faces.find((f) => f.surface.kind === 'plane')!
    const both = Uint32Array.from([...cylinder().triangles, ...plane.triangles]).sort()
    const got = edit({ op: 'make', triangles: both, kind: 'auto' })
    expect(got.finding.faces[got.note.touched[0]].surface.kind).toBe('freeform')
    if (got.note.nearest) expect(got.note.nearest.off).toBeGreaterThan(part.found.tolerance)
  })

  it('takes a named kind however far off, and says how far', () => {
    const got = edit({ op: 'make', triangles: cylinder().triangles, kind: 'plane' })
    const face = got.finding.faces[got.note.touched[0]]
    expect(face.surface.kind).toBe('plane')
    // Half the boss's ten millimetres either side of its middle.
    expect(face.error).toBeCloseTo(5, 5)
  })

  it('adds triangles to a face, which keeps its kind, and drops a face left empty', () => {
    const cyl = cylinder()
    const made = edit({ op: 'make', triangles: cyl.triangles.slice(0, 2), kind: 'auto' })
    const to = made.finding.faces.find((f) => f.surface.kind === 'cylinder' && f.triangles.length > 2)!
    const got = edit({ op: 'add', triangles: cyl.triangles.slice(0, 2), face: to.id }, made.finding)
    whole(got.finding)
    expect(got.finding.faces.length).toBe(part.found.faces.length)
    expect(got.finding.faces[got.note.touched[0]].triangles).toEqual(cyl.triangles)
  })

  it('makes a face for each part of a selection that does not touch', () => {
    const walls = part.found.faces.filter((f) => f.surface.kind === 'plane' && Math.abs(f.surface.plane.nx) > 0.99)
    expect(walls.length).toBe(2)
    const got = edit({ op: 'make', triangles: Uint32Array.from(walls.flatMap((f) => [...f.triangles])).sort(), kind: 'freeform' })
    expect(got.note.touched.length).toBe(2)
    whole(got.finding)
  })

  it('refuses an edit that changes nothing, and a face that is not there', () => {
    const none = new Uint32Array(0)
    expect(editFaces(part.mesh, part.found, { op: 'make', triangles: none, kind: 'auto' })).toEqual({ ok: false, fault: 'nothing' })
    expect(editFaces(part.mesh, part.found, { op: 'absorb' })).toEqual({ ok: false, fault: 'nothing' })
    expect(editFaces(part.mesh, part.found, { op: 'add', triangles: Uint32Array.of(0), face: 99 })).toEqual({ ok: false, fault: 'noFace' })
  })
})

describe('selecting', () => {
  it('takes a face, a flat patch or a triangle, and grows over smooth edges', () => {
    const cyl = cylinder()
    const t = cyl.triangles[0]
    expect(reachOf(part.mesh, part.found, t, 'face')).toEqual(cyl.triangles)
    expect(reachOf(part.mesh, part.found, t, 'triangle')).toEqual(Uint32Array.of(t))
    const flat = reachOf(part.mesh, part.found, t, 'flat')
    expect(flat.length).toBeGreaterThan(0)
    expect(flat.length).toBeLessThan(cyl.triangles.length)
    expect(grownOverSmooth(part.mesh, flat, 40)).toEqual(cyl.triangles)
  })
})

describe('a kind fitted because it was asked for', () => {
  it('is that kind, through the vertices it is given', () => {
    const cyl = cylinder()
    const verts = Uint32Array.from(new Set([...cyl.triangles].flatMap((t) => [0, 1, 2].map((c) => part.mesh.indices[3 * t + c]))))
    for (const kind of SURFACE_KINDS) {
      const s = fitKind(kind, part.mesh, cyl.triangles)
      if (s) expect(s.kind).toBe(kind)
    }
    expect(maxDistance(fitKind('cylinder', part.mesh, cyl.triangles)!, part.mesh.positions, verts)).toBeLessThan(1e-5)
  })
})
