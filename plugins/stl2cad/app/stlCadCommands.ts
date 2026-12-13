// SPDX-License-Identifier: AGPL-3.0-only
// The STL to CAD workspace's commands for an agent: the panel's three buttons
// — find the faces, build the solid, save it as STEP — and the workspace's
// part of session.state. Each goes through the panel's own functions.

import { CommandError, type Command } from '../../../src/plugins/api'
import { num, obj } from '../../../src/commands/schema'
import { requireScene } from '../../../src/commands/host'
import { requireScan } from '../../../src/commands/refs'
import { SURFACE_KINDS, type Surface } from '../core/surfaces'
import { useStlCad } from '../state/stlCadStore'
import { buildSolid, findFaces, stepFile } from './stlCadActions'

const r6 = (v: number) => Number(v.toPrecision(6))
const v6 = (v: readonly number[]) => v.map(r6)

/** A surface's figures, in millimetres and degrees. */
export function surfaceOut(s: Surface): Record<string, unknown> {
  switch (s.kind) {
    case 'plane':
      return { kind: 'plane', normal: v6([s.plane.nx, s.plane.ny, s.plane.nz]), offset: r6(s.plane.d) }
    case 'cylinder':
      return { kind: 'cylinder', point: v6([s.cylinder.px, s.cylinder.py, s.cylinder.pz]), axis: v6([s.cylinder.ax, s.cylinder.ay, s.cylinder.az]), diameter: r6(2 * s.cylinder.r) }
    case 'cone':
      return { kind: 'cone', apex: v6(s.cone.apex), axis: v6(s.cone.axis), includedAngle: r6((2 * s.cone.half * 180) / Math.PI) }
    case 'sphere':
      return { kind: 'sphere', center: v6([s.sphere.cx, s.sphere.cy, s.sphere.cz]), diameter: r6(2 * s.sphere.r) }
    case 'torus':
      return { kind: 'torus', center: v6([s.torus.cx, s.torus.cy, s.torus.cz]), axis: v6([s.torus.ax, s.torus.ay, s.torus.az]), majorRadius: r6(s.torus.R), minorRadius: r6(s.torus.r) }
    case 'freeform':
      return { kind: 'freeform' }
  }
}

/** The workspace's part of session.state. */
export function describeStlCad(): unknown {
  const st = useStlCad.getState()
  const counts: Record<string, number> = {}
  for (const k of SURFACE_KINDS) counts[k] = 0
  for (const f of st.found?.faces ?? []) counts[f.surface.kind]++
  return {
    faces: st.found ? { count: st.found.faces.length, byKind: counts, tolerance: r6(st.found.tolerance), smoothDeg: st.found.smoothDeg } : null,
    solid: st.solid ? solidOut() : null,
    shown: st.show,
    running: st.running,
    error: st.error,
  }
}

function solidOut() {
  const r = useStlCad.getState().solid?.report
  if (!r) return null
  return {
    built: r.ok,
    why: r.why,
    valid: r.valid,
    bodies: r.solids,
    faces: r.faces,
    volume: r6(r.volume),
    meshVolume: r6(r.meshVolume),
    route: r.route,
    pieces: r.route === 'cut' ? { inside: r.cellsInside, all: r.cells } : undefined,
    seconds: r6(r.seconds),
  }
}

const find: Command<{ smoothDeg?: number; tolerance?: number }> = {
  name: 'find_faces',
  title: 'Find the faces',
  description:
    'Split the open mesh — an STL exported from CAD, not a scan — into the faces of the part it came from, each named by its surface: plane, cylinder, cone, sphere, torus, or freeform where none holds every vertex. smoothDeg (default 40) is the sharpest edge still read as one facet of a round running into the next; tolerance (mm, default a fifty-thousandth of the mesh’s size) how far a vertex may lie off its face’s surface. Returns every face with its surface’s figures (mm, degrees), its triangle count, its area and how far its farthest vertex lies off. The faces show in the STL to CAD workspace; a solid built before goes.',
  input: obj({
    smoothDeg: num('The sharpest edge still smooth, in degrees (5–80).', { minimum: 5, maximum: 80 }),
    tolerance: num('How far a vertex may lie off its surface, in mm.', { exclusiveMinimum: 0 }),
  }),
  history: false,
  long: true,
  run: async ({ smoothDeg, tolerance }) => {
    requireScan()
    const scene = requireScene('Finding the faces')
    const st = useStlCad.getState()
    if (smoothDeg !== undefined) st.setSmoothDeg(smoothDeg)
    if (tolerance !== undefined) st.setTolerance(tolerance)
    const found = await findFaces(scene)
    if (!found) throw new CommandError('failed', useStlCad.getState().error ?? 'The faces could not be found.')
    return {
      tolerance: r6(found.tolerance),
      seconds: r6(found.seconds),
      faces: found.faces.map((f) => ({ id: f.id, surface: surfaceOut(f.surface), triangles: f.triangles, area: r6(f.area), farthest: r6(f.error) })),
    }
  },
}

const build: Command = {
  name: 'build_solid',
  title: 'Build the solid',
  description:
    'Build the faces stl2cad.find_faces found into one closed solid, every face on its exact surface. Refused (built: false, with why) while any face is freeform. Returns whether it is valid, its bodies, its faces per surface kind as the CAD kernel reads them, its volume beside the mesh’s (mm³), how it was built — route sewn: its faces trimmed on their surfaces and sewn together; cut: the space round it cut up by the surfaces, with how many pieces were inside — and the time taken.',
  input: obj({}),
  history: false,
  long: true,
  run: async () => {
    requireScan()
    if (!useStlCad.getState().found) throw new CommandError('invalid_state', 'No faces have been found — stl2cad.find_faces first.')
    const report = await buildSolid()
    if (!report) throw new CommandError('failed', useStlCad.getState().error ?? 'The solid could not be built.')
    return solidOut()
  },
}

const exportStep: Command = {
  name: 'export_step',
  title: 'Export the solid as STEP',
  description: 'The solid stl2cad.build_solid built, as a STEP file (AP214, millimetres). Returns the file’s bytes and the name the panel would save it under.',
  input: obj({}),
  readOnly: true,
  returnsFile: true,
  run: async () => {
    if (!useStlCad.getState().solid?.report.ok) throw new CommandError('invalid_state', 'No solid has been built — stl2cad.build_solid first.')
    const file = await stepFile()
    if (!file) throw new CommandError('failed', useStlCad.getState().error ?? 'The STEP file could not be written.')
    return { file: { name: file.name, mimeType: file.mimeType, bytes: file.bytes } }
  },
}

export const stlCadCommands: readonly Command<never>[] = [find, build, exportStep] as unknown as readonly Command<never>[]
