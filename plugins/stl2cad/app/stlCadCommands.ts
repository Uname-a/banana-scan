// SPDX-License-Identifier: AGPL-3.0-only
// i18n-ok-file: an agent's words, in English for every language.
// The STL to CAD workspace's commands for an agent: what the panel's buttons
// do — find the faces, edit them by hand, build the solid, save it as STEP —
// and the workspace's part of session.state. Each goes through the panel's
// own functions.

import { CommandError, type Command } from '../../../src/plugins/api'
import { english } from '../../../src/i18n'
import { arr, bool, enumOf, int, num, obj, vec3 } from '../../../src/commands/schema'
import { requireScene } from '../../../src/commands/host'
import { requireScan } from '../../../src/commands/refs'
import type { SceneManager } from '../../../src/viewer/SceneManager'
import type { FaceEdit, PickUnit } from '../core/edit'
import { closestOnTriangle } from '../../../src/core/deviation/surface'
import { SURFACE_KINDS, type Surface, type SurfaceKind } from '../core/surfaces'
import { useStlCad, type FoundFaces } from '../state/stlCadStore'
import type { FaceSummary } from '../worker/stlCadWorker'
import { editFaces, growSelection, looseCount, reach, trianglesOf } from './faceEdit'
import { flankAngle } from './surfaceWords'
import type { MapSide } from '../core/deviationMap'
import { farthest, mapOf, readingOf, useCompare } from '../state/compareStore'
import { compare } from './compare'
import type { Opening } from '../core/openings'
import { closeOpenings, lookAtOpenings } from './workMesh'
import { buildSolid, findFaces, stepFile, stopWork } from './stlCadActions'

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
    case 'helix': {
      const h = s.helix
      return {
        kind: 'helix',
        point: v6(h.origin),
        axis: v6(h.axis),
        lead: r6(Math.abs(h.lead)),
        hand: h.lead < 0 ? 'left' : 'right',
        flankAngle: r6(flankAngle(h.slope)),
        diameters: v6([2 * h.r0, 2 * h.r1]),
        turns: r6((h.t1 - h.t0) / (2 * Math.PI)),
      }
    }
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
    openings: st.closed ? { closed: st.closed.closing.closed.length, patchTriangles: st.closed.closing.patches.length / 3, left: st.closed.closing.left.length } : null,
    faces: st.found ? { count: st.found.faces.length, byKind: counts, loose: looseCount(st.found), tolerance: r6(st.found.tolerance), smoothDeg: st.found.smoothDeg, editsByHand: st.found.edits } : null,
    selected: st.selected.length,
    solid: st.solid ? solidOut() : null,
    deviation: deviationOut(),
    shown: st.show,
    running: st.running,
    error: st.error && english(st.error),
  }
}

function solidOut() {
  const solid = useStlCad.getState().solid
  if (!solid) return null
  const r = solid.report, step = solid.step
  return {
    built: r.ok,
    why: r.why && english(r.why),
    valid: r.valid,
    bodies: r.solids,
    faces: r.faces,
    facets: r.facets,
    keptFaces: r.kept,
    volume: r6(r.volume),
    meshVolume: r6(r.meshVolume),
    route: r.route,
    pieces: r.route === 'cut' ? { inside: r.cellsInside, all: r.cells } : undefined,
    seconds: r6(r.seconds),
    step: step ? { readBack: step.ok, why: step.why && english(step.why), faces: step.faces, volumeOff: Number.isFinite(step.volumeOff) ? r6(step.volumeOff) : null } : null,
  }
}

/** The map shown, in figures; null while there is none. */
function deviationOut(places = 0) {
  const s = useCompare.getState()
  const map = mapOf(s, useStlCad.getState().solid)
  if (!map) return null
  const { stats, tolerance, scale, ...worst } = readingOf(map, s, places)
  return {
    on: map.side,
    points: stats.measured,
    tolerance: r6(tolerance),
    within: r6(stats.withinTolerance / Math.max(1, stats.measured)),
    outside: stats.measured - stats.withinTolerance,
    rms: r6(stats.rms),
    farthest: r6(farthest(stats)),
    mean: r6(stats.mean),
    scale: v6([scale.low, scale.high]),
    solidReadWithin: r6(map.within),
    ...(places > 0
      ? {
          patches: worst.found,
          places: worst.places.map((p) => ({ at: v6(p.at), value: r6(p.value), points: p.count, min: v6(p.min), max: v6(p.max) })),
        }
      : {}),
  }
}

/** What a picture of the workspace says of its colours. */
export function stlCadMapReport() {
  const st = useStlCad.getState()
  const map = st.show === 'map' ? deviationOut() : null
  return map ? { map: { kind: 'mesh against solid', ...map } } : { map: null, mapWhy: 'The colours are kinds of surface, not a measurement — stl2cad.deviation paints how far mesh and solid lie apart.' }
}

const openingOut = (o: Opening) => ({ across: r6(o.across), edges: o.edges, centre: v6(o.centre), flat: o.flat })

const closeCommand: Command<{ size?: number; preview?: boolean }> = {
  name: 'close_openings',
  title: 'Close the openings',
  description:
    'Close the openings of the mesh before its faces are found: a solid needs a mesh that closes. An opening whose rim lies in one plane is closed flat whatever its size, those in one plane together (a tube’s end as a ring); one that is not flat only up to size (mm across; a twentieth of the part’s size by default, and it stays as given), by the patch that bends least. No vertex is added, and the mesh loaded is not changed: the patches are kept beside it for this workspace. preview: true only shows them on the part, in orange, and changes nothing. Returns closed and left, each opening with how far across it is, its rim’s edges, centre and whether it is flat, triangles (how many the patches have) and stray (open edges that run round no opening). Faces found before go: find them on the closed mesh. One undo step, which opens them again.',
  input: obj({
    size: num('The largest opening closed that is not flat, mm across.', { exclusiveMinimum: 0 }),
    preview: bool('Show how they would be closed, and leave them.'),
  }),
  long: true,
  run: async ({ size, preview }) => {
    requireScan()
    if (useStlCad.getState().closed) throw new CommandError('invalid_state', 'The openings are closed already — history.undo opens them again.')
    if (size !== undefined) useStlCad.getState().setOpeningSize(size)
    const offer = await lookAtOpenings(requireScene('Closing the openings'))
    if (!offer) throw new CommandError('failed', failed('The openings could not be closed.'))
    const { closed, left, patches, stray } = offer.closing
    if (!preview && !closeOpenings()) useStlCad.getState().setOffer(null)
    return { [preview ? 'wouldClose' : 'closed']: closed.map(openingOut), left: left.map(openingOut), triangles: patches.length / 3, stray, size: r6(offer.closing.size) }
  },
}

const find: Command<{ smoothDeg?: number; tolerance?: number }> = {
  name: 'find_faces',
  title: 'Find the faces',
  description:
    'Split the open mesh — an STL exported from CAD, not a scan — into the faces of the part it came from, each named by its surface: plane, cylinder, cone, sphere, torus, helix (a thread’s flank), or freeform where none holds every vertex. smoothDeg (default 40) is the sharpest edge still read as one facet of a round running into the next; tolerance (mm, by default measured from the mesh: as far as the file’s rounding put its corners off flat, 0.00001 to 0.01) how far a vertex may lie off its face’s surface. Returns every face with its surface’s figures (mm, degrees), its triangle count, its area and how far its farthest vertex lies off. The faces show in the STL to CAD workspace; a solid built before goes, and so does what was edited by hand.',
  input: obj({
    smoothDeg: num('The sharpest edge still smooth, in degrees (5–80).', { minimum: 5, maximum: 80 }),
    tolerance: num('How far a vertex may lie off its surface, in mm.', { exclusiveMinimum: 0 }),
  }),
  long: true,
  run: async ({ smoothDeg, tolerance }) => {
    requireScan()
    const scene = requireScene('Finding the faces')
    const st = useStlCad.getState()
    if (smoothDeg !== undefined) st.setSmoothDeg(smoothDeg)
    if (tolerance !== undefined) st.setTolerance(tolerance)
    const found = await findFaces(scene)
    if (!found) throw new CommandError('failed', failed('The faces could not be found.'))
    return { tolerance: r6(found.tolerance), seconds: r6(found.seconds), faces: found.faces.map(faceOut) }
  },
}

const failed = (otherwise: string): string => {
  const e = useStlCad.getState().error
  return e ? english(e) : otherwise
}

const faceOut = (f: FaceSummary) => ({ id: f.id, surface: surfaceOut(f.surface), triangles: f.triangles, area: r6(f.area), farthest: r6(f.error) })

function requireFaces(): FoundFaces {
  requireScan()
  const found = useStlCad.getState().found
  if (!found) throw new CommandError('invalid_state', 'No faces have been found — stl2cad.find_faces first.')
  return found
}

/** What an edit works on: whole faces by id, and patches by a place on them. */
interface Where {
  faces?: number[]
  at?: [number, number, number][]
  unit?: PickUnit
  grow?: boolean
}

const WHERE = {
  faces: arr(int('A face’s id.', { minimum: 0 }), 'Whole faces, by their ids.'),
  at: arr(vec3('A point on the part, [x, y, z] in mm.'), 'Points on the part; what lies at each is taken by unit.'),
  unit: enumOf(['face', 'flat', 'triangle'], 'What is taken at each point of at: its whole face (default), the flat patch, or the one triangle. A triangle on no face counts with the loose ones it touches.'),
  grow: bool('Take, too, all that is reached over edges no sharper than smoothDeg.'),
} as const

/** The triangle nearest a point of the part. */
function triangleAt(scene: SceneManager, p: readonly number[]): number {
  const mesh = scene.scanMesh()
  if (!mesh) throw new CommandError('invalid_state', 'No mesh is open.')
  const { positions, indices } = mesh
  let best = -1, least = Infinity
  const near = new Float64Array(4)
  for (let t = 0; 3 * t < indices.length; t++) {
    const a = 3 * indices[3 * t], b = 3 * indices[3 * t + 1], c = 3 * indices[3 * t + 2]
    closestOnTriangle(
      p[0], p[1], p[2],
      positions[a], positions[a + 1], positions[a + 2],
      positions[b], positions[b + 1], positions[b + 2],
      positions[c], positions[c + 1], positions[c + 2],
      near,
    )
    const d = (near[0] - p[0]) ** 2 + (near[1] - p[1]) ** 2 + (near[2] - p[2]) ** 2
    if (d < least) {
      least = d
      best = t
    }
  }
  return best
}

/** The triangles meant, selected in the viewport as they are taken. */
async function taken(where: Where, scene: SceneManager): Promise<Uint32Array> {
  const found = requireFaces()
  for (const f of where.faces ?? []) if (!found.faces[f]) throw new CommandError('not_found', `There is no face ${f}: the ids run from 0 to ${found.faces.length - 1}.`)
  const all = new Set<number>(where.faces?.length ? trianglesOf(found, where.faces) : [])
  for (const p of where.at ?? []) {
    const got = await reach(scene, triangleAt(scene, p), where.unit ?? 'face')
    for (const t of got ?? []) all.add(t)
  }
  if (all.size === 0) throw new CommandError('invalid_input', 'Say what to take: faces by id, or points at which something lies.')
  useStlCad.getState().setSelected(Uint32Array.from(all).sort())
  if (where.grow) await growSelection(scene)
  return useStlCad.getState().selected
}

async function edited(scene: SceneManager, edit: FaceEdit) {
  const done = await editFaces(scene, edit)
  if (!done) throw new CommandError('failed', failed('The faces could not be changed.'))
  const { found, note } = done
  return {
    count: found.faces.length,
    loose: note.loose,
    changed: note.touched.map((f) => faceOut(found.faces[f])),
    nearest: note.nearest ? { kind: note.nearest.kind, farthest: r6(note.nearest.off) } : undefined,
  }
}

const EDIT_ANSWER =
  ' Returns count (the faces there are now), loose (triangles on no face), and changed: the faces made or changed. The other faces’ ids may have moved: read stl2cad.faces.'

const listFaces: Command<{ at?: [number, number, number] }> = {
  name: 'faces',
  title: 'List the faces',
  description: 'The faces as they stand, after any edit by hand: every face with its id, its surface’s figures (mm, degrees), triangles, area and farthest vertex, and how many triangles are on none (loose). With at — a point on the part — only the face there; face is null where the triangle is on none.',
  input: obj({ at: vec3('A point on the part, [x, y, z] in mm.') }),
  readOnly: true,
  run: async ({ at }) => {
    const found = requireFaces()
    if (!at) return { count: found.faces.length, loose: looseCount(found), tolerance: r6(found.tolerance), faces: found.faces.map(faceOut) }
    const f = found.faceOf[triangleAt(requireScene('Reading a face'), at)]
    return { face: f >= 0 ? faceOut(found.faces[f]) : null }
  },
}

const makeFace: Command<Where & { kind?: SurfaceKind | 'auto' }> = {
  name: 'make_face',
  title: 'Make a face',
  description:
    'Put triangles on one new face, taken from the faces they were on: whole faces by id — two or more are merged — or what lies at points. kind auto (default) takes the simplest surface that holds every vertex within the tolerance, else freeform, and nearest then says which came closest; a named kind is fitted however far off its vertices are: read farthest.' + EDIT_ANSWER,
  input: obj({ ...WHERE, kind: enumOf(['auto', ...SURFACE_KINDS], 'The kind of surface the face lies on.') }),
  run: async ({ kind, ...where }) => {
    const scene = requireScene('Editing the faces')
    return edited(scene, { op: 'make', triangles: await taken(where, scene), kind: kind ?? 'auto' })
  },
}

const addToFace: Command<Where & { to: number }> = {
  name: 'add_to_face',
  title: 'Add to a face',
  description: 'Give triangles to a face that stands: it keeps its kind and is fitted again on all it has.' + EDIT_ANSWER,
  input: obj({ to: int('The id of the face they go to.', { minimum: 0 }), ...WHERE }, ['to']),
  run: async ({ to, ...where }) => {
    const scene = requireScene('Editing the faces')
    return edited(scene, { op: 'add', triangles: await taken(where, scene), face: to })
  },
}

const removeFromFace: Command<Where> = {
  name: 'remove_from_face',
  title: 'Take out of a face',
  description: 'Take triangles out of the faces they are on and leave them on none. No solid is built while any is left so: put them on a face with stl2cad.make_face or stl2cad.add_to_face, or stl2cad.absorb_loose.' + EDIT_ANSWER,
  input: obj({ ...WHERE }),
  run: async (where) => {
    const scene = requireScene('Editing the faces')
    return edited(scene, { op: 'remove', triangles: await taken(where, scene) })
  },
}

const absorbLoose: Command = {
  name: 'absorb_loose',
  title: 'Give loose triangles to the faces beside them',
  description: 'Give every triangle on no face to the face beside it whose surface holds it best.' + EDIT_ANSWER,
  input: obj({}),
  run: async () => {
    requireFaces()
    return edited(requireScene('Editing the faces'), { op: 'absorb' })
  },
}

const build: Command = {
  name: 'build_solid',
  title: 'Build the solid',
  description:
    'Build the faces stl2cad.find_faces found, as edited, into one closed solid, every face on its exact surface. A freeform face is not exact: its triangles are kept as the mesh has them, each a flat face — facets says how many of the planes are such — and past 5,000 of them the solid is refused. A face the kernel could not trim on its surface is kept as its triangles too, and named by id in keptFaces. Refused too (built: false, with why) while a triangle is on no face. A thread’s flank is a spline surface (bspline in the faces it answers). Returns whether it is valid, its bodies, its faces per surface kind as the CAD kernel reads them, its volume beside the mesh’s (mm³), how it was built — route sewn: its faces trimmed on their surfaces and sewn together; cut: the space round it cut up by the surfaces, with how many pieces were inside — and the time taken. step: its STEP file, written and read back by the kernel at once — readBack true when it holds the same solid, closed and valid, with the same faces per kind and volumeOff (a share of the volume) no more than 0.00001; else why, and stl2cad.export_step gives no file.',
  input: obj({}),
  history: false,
  long: true,
  run: async () => {
    requireFaces()
    const report = await buildSolid(requireScene('Building the solid'))
    if (!report) throw new CommandError('failed', failed('The solid could not be built.'))
    return solidOut()
  },
}

const deviation: Command<{ on?: MapSide; tolerance?: number; patches?: number }> = {
  name: 'deviation',
  title: 'Mesh against solid',
  description:
    'Measure how far the mesh and the solid built from it lie apart, and paint it. on mesh (default): every vertex of the mesh to the solid — next to nothing where every face lies on its right surface. on solid: the solid’s own surface to the mesh, which a round stands off by the chord height the export cut it with; more than that is a face bulging where the mesh has no vertex. Positive is the mesh outside the solid, on both. Returns points, within (the share of them inside ±tolerance) and outside (how many are not), rms, farthest (signed), mean, solidReadWithin (how closely the solid was turned into triangles to be measured: no reading is better), patches (how many places lie past the tolerance) and places, the worst of them first, each with its farthest point, value and box — with none past it, the farthest point there is. mm.',
  input: obj({
    on: enumOf(['mesh', 'solid'], 'Whose surface is measured and painted.'),
    tolerance: num('± mm; a ten-thousandth of the part’s size by default. It stays as given.', { exclusiveMinimum: 0 }),
    patches: int('How many places to name; 8 by default.', { minimum: 1, maximum: 50 }),
  }),
  history: false,
  long: true,
  run: async ({ on, tolerance, patches }) => {
    requireFaces()
    if (!useStlCad.getState().solid?.report.ok) throw new CommandError('invalid_state', 'No solid has been built — stl2cad.build_solid first.')
    if (tolerance !== undefined) useCompare.getState().setTolerance(tolerance)
    if (!(await compare(requireScene('Comparing mesh and solid'), on ?? 'mesh'))) throw new CommandError('failed', failed('Mesh and solid could not be compared.'))
    return deviationOut(patches ?? 8)
  },
}

const exportStep: Command = {
  name: 'export_step',
  title: 'Export the solid as STEP',
  description: 'The solid stl2cad.build_solid built, as a STEP file (AP214, millimetres) that has been read back as the same solid; refused, with why, when it was not. Returns the file’s bytes and the name the panel would save it under.',
  input: obj({}),
  readOnly: true,
  returnsFile: true,
  run: async () => {
    if (!useStlCad.getState().solid?.report.ok) throw new CommandError('invalid_state', 'No solid has been built — stl2cad.build_solid first.')
    const file = await stepFile()
    if (!file) throw new CommandError('failed', failed('The STEP file could not be written.'))
    return { file: { name: file.name, mimeType: file.mimeType, bytes: file.bytes } }
  },
}

const stop: Command = {
  name: 'stop',
  title: 'Stop',
  description:
    'Stop what the STL to CAD workspace is at: closing openings, finding faces, building the solid or measuring it. Runs at once, while the session is busy; the call it stops then fails saying so. The faces and openings stay as they were before it; a solid built before has to be built again. Returns stopped: whether there was anything to stop.',
  input: obj({}),
  interrupts: true,
  run: () => Promise.resolve({ stopped: stopWork() }),
}

export const stlCadCommands: readonly Command<never>[] = [closeCommand, find, stop, listFaces, makeFace, addToFace, removeFromFace, absorbLoose, build, deviation, exportStep] as unknown as readonly Command<never>[]
