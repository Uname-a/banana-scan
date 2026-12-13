// SPDX-License-Identifier: AGPL-3.0-only
// What the STL to CAD workspace knows: the faces found on the mesh, the solid
// built from them, and how the part is shown. None of it is an undo step —
// both are read off the mesh again with one click — and none of it is saved
// in a project: the STEP file is what the workspace makes.

import { create } from 'zustand'
import { DEFAULT_SMOOTH_DEG } from '../core/faces'
import type { SolidReport } from '../core/solid'
import type { FaceSummary, SolidMesh } from '../worker/stlCadWorker'

export const STL_CAD_WORKSPACE = 'stl2cad'

export type StlCadShow = 'faces' | 'solid' | 'mesh'
export type StlCadRunning = 'find' | 'build' | 'step' | null

export interface FoundFaces {
  /** Each triangle's face, −1 for none. */
  faceOf: Int32Array
  faces: FaceSummary[]
  tolerance: number
  smoothDeg: number
  seconds: number
  /** The mesh the faces were found on, by its index array: a mesh put in its
   *  place leaves them standing for another. */
  of: Uint32Array
}

export interface BuiltSolid {
  report: SolidReport
  mesh: SolidMesh | null
}

interface StlCadState {
  found: FoundFaces | null
  solid: BuiltSolid | null
  show: StlCadShow
  running: StlCadRunning
  /** The last thing that went wrong, said in the panel. */
  error: string | null
  /** The sharpest edge still read as smooth, in degrees. */
  smoothDeg: number
  /** The tolerance asked for in mm, or null for the default share of the
   *  mesh's size. */
  tolerance: number | null
  /** The face picked in the viewport, or null. */
  picked: number | null
  setShow(show: StlCadShow): void
  setSmoothDeg(deg: number): void
  setTolerance(mm: number | null): void
  setPicked(id: number | null): void
  setRunning(running: StlCadRunning): void
  setError(error: string | null): void
  setFound(found: FoundFaces | null): void
  setSolid(solid: BuiltSolid | null): void
  reset(): void
}

export const useStlCad = create<StlCadState>()((set) => ({
  found: null,
  solid: null,
  show: 'faces',
  running: null,
  error: null,
  smoothDeg: DEFAULT_SMOOTH_DEG,
  tolerance: null,
  picked: null,
  setShow: (show) => set({ show }),
  setSmoothDeg: (smoothDeg) => set({ smoothDeg }),
  setTolerance: (tolerance) => set({ tolerance }),
  setPicked: (picked) => set({ picked }),
  setRunning: (running) => set({ running }),
  setError: (error) => set({ error }),
  setFound: (found) => set({ found, solid: null, picked: null, show: found ? 'faces' : 'mesh' }),
  setSolid: (solid) => set((s) => ({ solid, show: solid?.mesh ? 'solid' : s.show })),
  reset: () => set({ found: null, solid: null, picked: null, error: null, running: null, show: 'faces' }),
}))

/** What the workspace is busy with, for the commands' guard. */
export function stlCadBusy(): string | null {
  const r = useStlCad.getState().running
  if (r === 'find') return 'finding the faces'
  if (r === 'build') return 'building the solid'
  if (r === 'step') return 'writing the STEP file'
  return null
}
