// SPDX-License-Identifier: AGPL-3.0-only
// The reference beside the part: a second nominal file, open while the
// reference part (deviationStore) stays what the deviation is read against.
// It stands in the scan's own frame, at a pose of its own, so that a scan
// aligned with what is modelled carried takes it along and the three stay
// together. Only what the panel draws and the history keeps is here; the
// readings, a float a point, are in the workspace (app/besideWorkspace).

import { create } from 'zustand'
import type { AlignSource } from '../core/deviation/align'
import { identityRigid, rigidCompose, type Rigid } from '../core/deviation/rigid'
import type { MeshUnits } from '../core/meshUnits'
import type { CutFile } from '../core/parsers/cut'
import type { StepInfo } from '../core/parsers/step'

/** What is read against it: the scan, or the part modelled. */
export type BesideOf = 'scan' | 'part'

/** How the scan was fitted onto it, for as long as the two lie as they did. */
export interface BesideFit {
  source: AlignSource
  rms: number
  matched: number
  sampled: number
  iterations: number
  ambiguous?: boolean
  underconstrained?: boolean
  little?: boolean
  far?: boolean
}

export interface BesideReference {
  /** The file as it was opened, by identity what tells one from another. */
  source: { name: string; file: Blob; units?: MeshUnits }
  vertices: number
  triangles: number
  /** How a STEP file was converted; null for a mesh. */
  step: StepInfo | null
  /** Its file was cut short: what it promised and what came. */
  cut?: CutFile
  /** Takes the file's coordinates into the scan's frame. */
  pose: Rigid
  fit: BesideFit | null
}

/** Its part of the undo history. */
export interface BesideKept {
  beside: BesideReference | null
  shown: boolean
}

interface BesideState extends BesideKept {
  /** Which reading's colours the Deviation workspace shows in place of its
   *  own map; null for none. */
  painted: BesideOf | null
  /** Moves on with every reading taken or let go. */
  version: number
  /** The eye: a step of the history, as the reference's is. */
  setBesideShown(on: boolean): void
  put(beside: BesideReference | null): void
  /** The scan was moved by `by`: with what is modelled carried it goes
   *  along; without, it stands where it was, and a fit onto it is gone. */
  scanAligned(by: Rigid, carried: boolean): void
  setPainted(of: BesideOf | null): void
  readingsChanged(): void
}

export const useBeside = create<BesideState>((set) => ({
  beside: null,
  shown: true,
  painted: null,
  version: 0,
  setBesideShown: (shown) => set({ shown }),
  put: (beside) => set({ beside }),
  scanAligned: (by, carried) =>
    set((s) => {
      if (!s.beside) return {}
      if (carried) return { beside: { ...s.beside, pose: rigidCompose(by, s.beside.pose) } }
      return s.beside.fit ? { beside: { ...s.beside, fit: null } } : {}
    }),
  setPainted: (painted) => set({ painted }),
  readingsChanged: () => set((s) => ({ version: s.version + 1 })),
}))

/** A file just opened stands where its own coordinates say. */
export const besideAt = (made: Omit<BesideReference, 'pose' | 'fit'>, pose: Rigid = identityRigid(), fit: BesideFit | null = null): BesideReference => ({ ...made, pose, fit })
