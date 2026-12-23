// SPDX-License-Identifier: AGPL-3.0-only
// The Capture half's last stretch, from the relief lifted off the scan to a
// texture: the part of it kept (a turned crop), the cleanup recipe run on
// it, then the tile made — by stacking every repeat of a regular texture
// into the smallest rectangle its lattice closes, or by quilting the edges
// of an irregular one so it closes on itself — and its readouts.

import { runRecipe } from './clean'
import { cropField, type CropRect } from './heightField'
import { findPeriod, type PeriodFound } from './period'
import { quiltTile, type SeamReport } from './quilt'
import { surfaceStats } from './stats'
import { makeTile } from './tile'
import type { CleanStep, HeightField, Period, SurfaceStats } from './types'

export type TileMode = 'repeat' | 'quilt' | 'none'

export interface FinishOptions {
  /** The part of the relief kept; all of it when absent. */
  crop?: CropRect
  /** The cleanup, run on the crop before the tile is made. */
  recipe: readonly CleanStep[]
  /** repeat: one tile of a regular texture's lattice; quilt: the whole
   *  crop with its edges closed; none: the crop as it is, not tiling. */
  mode: TileMode
  /** The repeat, as found or set; found again on the cleaned crop when absent. */
  period?: Period & { oneWay?: boolean }
  /** The quilt's overlap, mm; a tenth of the shorter side when absent. */
  quiltWidth?: number
}

export interface Finished {
  field: HeightField
  tiles: { u: boolean; v: boolean }
  period?: Period
  stats: SurfaceStats
  /** How well the quilt closed the edges. */
  seam?: { u: SeamReport; v: SeamReport }
  /** The tile's turn from the crop's u, degrees, when stacked. */
  angleDeg?: number
  /** Repeats stacked into the tile. */
  repeats?: number
  /** Asked for repeat and found no lattice that closes: quilted instead. */
  fellBack?: boolean
}

/** Fewer lattice cells than this in the crop and stacking has too little
 *  to take a median of. */
const LEAST_CONFIDENCE = 0.5

/** The repeat of a relief, cleaned as the recipe says first. */
export function periodOf(field: HeightField, recipe: readonly CleanStep[] = []): PeriodFound {
  return findPeriod(recipe.length ? runRecipe(field, recipe).field : field)
}

export function finishTexture(relief: HeightField, opts: FinishOptions): Finished {
  const crop = opts.crop ? cropField(relief, opts.crop) : relief
  // A crop that reaches past the scan leaves empty cells: the tile and the
  // quilt both want them filled, so holes go first unless asked for.
  const steps = opts.recipe.some((s) => s.step === 'holes') ? opts.recipe : [{ step: 'holes' } as CleanStep, ...opts.recipe]
  const cleaned = runRecipe(crop, steps).field

  const quilt = (fellBack: boolean): Finished => {
    const shorter = Math.min(cleaned.cols, cleaned.rows) * cleaned.cell
    const width = opts.quiltWidth ?? shorter / 10
    const q = quiltTile(cleaned, { width })
    return { field: q.field, tiles: { u: true, v: true }, stats: surfaceStats(q.field), seam: { u: q.u, v: q.v }, fellBack }
  }

  if (opts.mode === 'none') return { field: cleaned, tiles: { u: false, v: false }, stats: surfaceStats(cleaned) }
  if (opts.mode === 'quilt') return quilt(false)

  const period = opts.period ?? findPeriod(cleaned)
  if (!opts.period && period.confidence < LEAST_CONFIDENCE) return quilt(true)
  try {
    const t = makeTile(cleaned, period)
    // Cells no repeat reached are filled from their rim.
    const field = t.empty > 0 ? runRecipe(t.field, [{ step: 'holes' } as CleanStep]).field : t.field
    return { field, tiles: { u: true, v: true }, period, stats: surfaceStats(field), angleDeg: t.angleDeg, repeats: t.repeats }
  } catch {
    return quilt(true)
  }
}
