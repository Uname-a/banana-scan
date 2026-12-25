// SPDX-License-Identifier: AGPL-3.0-only
// What the STL to CAD workspace knows: the faces found on the mesh, the solid
// built from them, what is selected of the faces, and how the part is shown.
// The faces are in the undo history (app/stlCadHistory.ts) and in a project's
// file (app/projectSection.ts); the solid is in neither — one click builds it
// again.

import { create } from 'zustand'
import type { Words } from '../../../src/i18n'
import type { FaceEdit, PickUnit } from '../core/edit'
import { DEFAULT_SMOOTH_DEG } from '../core/faces'
import type { Closing } from '../core/openings'
import type { SolidReport } from '../core/solid'
import type { StepCheck } from '../core/stepBack'
import type { SurfaceKind } from '../core/surfaces'
import type { FaceSummary, SolidMesh } from '../worker/stlCadWorker'
import { msg } from '../words'

export const STL_CAD_WORKSPACE = 'stl2cad'

export type StlCadShow = 'faces' | 'solid' | 'map' | 'mesh'
export type StlCadRunning = 'close' | 'find' | 'edit' | 'build' | 'step' | 'compare' | null

export interface FoundFaces {
  /** Each triangle's face, −1 for none. */
  faceOf: Int32Array
  faces: FaceSummary[]
  tolerance: number
  smoothDeg: number
  seconds: number
  /** How many times they were changed by hand since. */
  edits: number
  /** The mesh the faces were found on, by its index array: a mesh put in its
   *  place leaves them standing for another. With openings closed it is the
   *  closed mesh's (app/workMesh.ts). */
  of: Uint32Array
}

/** How the mesh's openings would be closed, shown and not yet taken. */
export interface ClosingOffer {
  /** The mesh, by its index array. */
  of: Uint32Array
  closing: Closing
}

/** The mesh with its openings closed. The one loaded stays as it is, for
 *  the other workspaces and the file; this workspace works on this one. */
export interface ClosedMesh extends ClosingOffer {
  /** The mesh's triangles, then the patches'. */
  indices: Uint32Array
}

/** The faces after an edit by hand, what it came to, and what is left
 *  selected. */
export interface EditedFaces {
  found: FoundFaces
  note: Words | null
  selected: Uint32Array
}

/** The store's action for each edit: four, so that the undo history can say
 *  which it was. */
export const EDIT_ACTION = { make: 'makeFace', add: 'addToFace', remove: 'removeFromFaces', absorb: 'absorbLoose' } as const satisfies Record<FaceEdit['op'], keyof StlCadState>

export interface BuiltSolid {
  report: SolidReport
  /** Its STEP file read back; null with no solid. */
  step: StepCheck | null
  mesh: SolidMesh | null
}

interface StlCadState {
  offer: ClosingOffer | null
  closed: ClosedMesh | null
  /** The largest opening closed that is not flat, mm, or null for the
   *  default share of the mesh's size. */
  openingSize: number | null
  found: FoundFaces | null
  solid: BuiltSolid | null
  show: StlCadShow
  running: StlCadRunning
  /** The last thing that went wrong, said in the panel. */
  error: Words | null
  /** What the last edit came to. */
  note: Words | null
  /** The sharpest edge still read as smooth, in degrees. */
  smoothDeg: number
  /** The tolerance asked for in mm, or null for the default share of the
   *  mesh's size. */
  tolerance: number | null
  /** The triangles selected, ascending. */
  selected: Uint32Array
  /** What a click in the viewport selects. */
  unit: PickUnit
  /** The kind of surface the next face made lies on. */
  makeKind: SurfaceKind | 'auto'
  /** Whether the next click names the face the selection is added to. */
  adding: boolean
  setShow(show: StlCadShow): void
  setSmoothDeg(deg: number): void
  setTolerance(mm: number | null): void
  setSelected(triangles: Uint32Array): void
  setUnit(unit: PickUnit): void
  setMakeKind(kind: SurfaceKind | 'auto'): void
  setAdding(adding: boolean): void
  setRunning(running: StlCadRunning): void
  setError(error: Words | null): void
  setOpeningSize(mm: number | null): void
  setOffer(offer: ClosingOffer | null): void
  closeMesh(closed: ClosedMesh): void
  reopenMesh(): void
  setFound(found: FoundFaces | null): void
  makeFace(edit: EditedFaces): void
  addToFace(edit: EditedFaces): void
  removeFromFaces(edit: EditedFaces): void
  absorbLoose(edit: EditedFaces): void
  setSolid(solid: BuiltSolid | null): void
  reset(): void
}

const NONE = new Uint32Array(0)
/** What an edit leaves standing: the solid was another part's. */
const edited = (e: EditedFaces) => ({ found: e.found, note: e.note, selected: e.selected, solid: null, adding: false, show: 'faces' as const })

/** Another mesh to work on: the faces were the last one's. */
const onAnother = (closed: ClosedMesh | null) => ({ closed, offer: null, found: null, solid: null, selected: NONE, adding: false, note: null, error: null, show: 'mesh' as const })

export const useStlCad = create<StlCadState>()((set) => ({
  offer: null,
  closed: null,
  openingSize: null,
  found: null,
  solid: null,
  show: 'faces',
  running: null,
  error: null,
  note: null,
  smoothDeg: DEFAULT_SMOOTH_DEG,
  tolerance: null,
  selected: NONE,
  unit: 'face',
  makeKind: 'auto',
  adding: false,
  setShow: (show) => set({ show }),
  setSmoothDeg: (smoothDeg) => set({ smoothDeg }),
  setTolerance: (tolerance) => set({ tolerance }),
  setSelected: (selected) => set({ selected, note: null, ...(selected.length === 0 ? { adding: false } : {}) }),
  setUnit: (unit) => set({ unit }),
  setMakeKind: (makeKind) => set({ makeKind }),
  setAdding: (adding) => set({ adding }),
  setRunning: (running) => set({ running }),
  setError: (error) => set({ error }),
  setOpeningSize: (openingSize) => set({ openingSize, offer: null }),
  setOffer: (offer) => set((s) => ({ offer, show: offer ? 'mesh' : s.show })),
  closeMesh: (closed) => set(onAnother(closed)),
  reopenMesh: () => set(onAnother(null)),
  setFound: (found) => set({ found, offer: null, solid: null, selected: NONE, adding: false, note: null, show: found ? 'faces' : 'mesh' }),
  makeFace: (e) => set(edited(e)),
  addToFace: (e) => set(edited(e)),
  removeFromFaces: (e) => set(edited(e)),
  absorbLoose: (e) => set(edited(e)),
  setSolid: (solid) => set((s) => ({ solid, show: solid?.mesh ? 'solid' : s.show })),
  reset: () => set({ offer: null, closed: null, found: null, solid: null, selected: NONE, adding: false, note: null, error: null, running: null, show: 'faces' }),
}))

/** What the workspace is busy with, for the commands' guard. */
export function stlCadBusy(): string | null {
  const r = useStlCad.getState().running
  return r === null ? null : { close: 'looking at the openings', find: 'finding the faces', edit: 'changing the faces', build: 'building the solid', step: 'writing the STEP file', compare: 'comparing the mesh with the solid' }[r] // i18n-ok: an agent's
}

/** The busy card's words. */
export const RUNNING_WORDS = {
  close: msg('stl2cad.busy.close'),
  find: msg('stl2cad.busy.find'),
  edit: msg('stl2cad.busy.edit'),
  build: msg('stl2cad.busy.build'),
  step: msg('stl2cad.busy.step'),
  compare: msg('stl2cad.busy.compare'),
}
