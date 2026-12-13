// SPDX-License-Identifier: AGPL-3.0-only
// The Capture half's state: how the relief is lifted (the base surface, the
// cell), the relief lifted, the part of it kept, the repeat found, the
// cleanup and the tile made of it — up to the texture kept in the library.

import { create } from 'zustand'
import type { BaseChoice, BaseSurface } from '../core/baseSurface'
import type { Finished, TileMode } from '../core/finish'
import type { PeriodFound } from '../core/period'
import type { CaptureWarning } from '../core/signal'
import type { CleanStep, HeightField } from '../core/types'
import type { Crop } from '../ui/HeightView'

export interface Relief {
  field: HeightField
  base: BaseSurface
  warnings: CaptureWarning[]
  noise: number
  depth: number
  emptyShare: number
  edge: number
}

/** The cleanup as the panel sets it: each step on or off with its values.
 *  recipeOf turns it into the core's recipe. */
export interface Cleanup {
  /** 0 leaves the relief as lifted; 1 takes out a tilt, 2 a bow too. */
  level: 0 | 1 | 2
  /** Take out every wave wider than this, mm; 0 none. */
  waviness: number
  denoise: 'none' | 'gaussian' | 'median' | 'bilateral'
  /** What is finer than this is smoothed, mm. */
  denoiseWidth: number
  /** Clip the highest and lowest half percent. */
  spikes: boolean
  /** Peak to valley the texture is set to, mm; 0 keeps its own. */
  depth: number
  invert: boolean
}

export const DEFAULT_CLEANUP: Cleanup = { level: 1, waviness: 0, denoise: 'none', denoiseWidth: 0.2, spikes: true, depth: 0, invert: false }

/** The core's recipe for a cleanup. */
export function recipeOf(c: Cleanup): CleanStep[] {
  const steps: CleanStep[] = []
  if (c.level > 0) steps.push({ step: 'level', order: c.level as 1 | 2 })
  if (c.waviness > 0) steps.push({ step: 'level', cutoff: c.waviness })
  if (c.spikes) steps.push({ step: 'spikes', low: 0.5, high: 99.5 })
  steps.push({ step: 'holes' })
  if (c.denoise !== 'none' && c.denoiseWidth > 0) steps.push({ step: 'denoise', kind: c.denoise, width: c.denoiseWidth })
  if (c.depth > 0 || c.invert) steps.push({ step: 'depth', peakToValley: c.depth > 0 ? c.depth : undefined, invert: c.invert || undefined, zero: 'floor' })
  return steps
}

interface CaptureState {
  base: BaseChoice
  /** The grid's cell, mm; null for one suggested from the scan. */
  cell: number | null
  relief: Relief | null
  crop: Crop | null
  period: PeriodFound | null
  mode: TileMode
  cleanup: Cleanup
  finished: Finished | null
  /** What the view shows: the relief with the crop, or the tile made. */
  view: 'relief' | 'tile'
  name: string

  setBase: (base: BaseChoice) => void
  setCell: (cell: number | null) => void
  setRelief: (relief: Relief | null) => void
  setCrop: (crop: Crop | null) => void
  setPeriod: (period: PeriodFound | null) => void
  setMode: (mode: TileMode) => void
  setCleanup: (patch: Partial<Cleanup>) => void
  setFinished: (finished: Finished | null) => void
  setView: (view: 'relief' | 'tile') => void
  setName: (name: string) => void
  reset: () => void
}

const INITIAL = {
  base: 'auto' as BaseChoice,
  cell: null as number | null,
  relief: null as Relief | null,
  crop: null as Crop | null,
  period: null as PeriodFound | null,
  mode: 'repeat' as TileMode,
  cleanup: DEFAULT_CLEANUP,
  finished: null as Finished | null,
  view: 'relief' as 'relief' | 'tile',
  name: 'Texture',
}

/** The crop of a whole relief: nine tenths of it, centred, square on. */
export function wholeCrop(f: HeightField): Crop {
  const w = f.cols * f.cell
  const h = f.rows * f.cell
  return { center: [w / 2, h / 2], width: 0.9 * w, height: 0.9 * h, angle: 0 }
}

export const useCapture = create<CaptureState>((set) => ({
  ...INITIAL,
  setBase: (base) => set({ base }),
  setCell: (cell) => set({ cell }),
  // A new relief starts over from it: crop, repeat and tile are its own.
  setRelief: (relief) => set({ relief, crop: relief ? wholeCrop(relief.field) : null, period: null, finished: null, view: 'relief' }),
  // Anything that changes what the tile is made of drops the tile.
  setCrop: (crop) => set({ crop, period: null, finished: null }),
  setPeriod: (period) => set({ period, finished: null }),
  setMode: (mode) => set({ mode, finished: null }),
  setCleanup: (patch) => set((s) => ({ cleanup: { ...s.cleanup, ...patch }, finished: null })),
  setFinished: (finished) => set({ finished, view: finished ? 'tile' : 'relief' }),
  setView: (view) => set({ view }),
  setName: (name) => set({ name }),
  reset: () => set({ ...INITIAL }),
}))
