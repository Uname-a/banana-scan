// SPDX-License-Identifier: AGPL-3.0-only
// i18n-ok-file: English from before the workspace had a word list (../words), to be moved there.
// What the Capture half's buttons do: lift the marked region's relief off
// the scan in the worker, find its repeat, make the tile and clean it, and
// keep the texture in the library. The core's warnings are worded here.

import type { RefObject } from 'react'
import type { MeshWorkerClient } from '../../../src/core/workerClient'
import { useStore } from '../../../src/state/store'
import type { SceneManager } from '../../../src/viewer/SceneManager'
import type { WorldBox } from '../core/extract'
import { cropField } from '../core/heightField'
import { TEXTURE, type TextureOps } from '../core/protocol'
import type { CaptureWarning } from '../core/signal'
import type { Texture } from '../core/types'
import { recipeOf, useCapture } from '../state/captureStore'
import { useTexture } from '../state/textureStore'
import type { Crop } from '../ui/HeightView'
import { addTexture } from './libraryActions'

const rectOf = (c: Crop) => ({ centre: c.center, width: c.width, height: c.height, angleDeg: c.angle })

/** Run one step of the half, its name on the panel meanwhile; a failure is
 *  said on the status line. */
async function step<T>(what: string, job: (worker: MeshWorkerClient) => Promise<T>, client: RefObject<MeshWorkerClient | null>): Promise<T | null> {
  const worker = client.current
  const tex = useTexture.getState()
  if (!worker || tex.running) return null
  tex.setRunning(what)
  try {
    return await job(worker)
  } catch (e) {
    useStore.getState().setStatus(captureError(e))
    return null
  } finally {
    useTexture.getState().setRunning(null)
  }
}

function captureError(e: unknown): string {
  const code = (e as { code?: string })?.code
  if (code === 'noRegion') return 'Mark the textured surface first, with the brush, window or lasso.'
  if (code === 'empty') return 'The marked region gave nothing to read — mark more of the surface.'
  if (code === 'degenerate') return 'The marked region is too small or too thin to read a texture off.'
  return e instanceof Error ? e.message : String(e)
}

/** Lift the relief of the marked region, or of the scan inside a box. */
export async function liftTexture(client: RefObject<MeshWorkerClient | null>, scene: SceneManager | null, box?: WorldBox): Promise<void> {
  const region = box ? undefined : (scene?.paintedVertices() ?? new Uint32Array(0))
  if (region && region.length < 3) {
    useStore.getState().setStatus('Mark the textured surface first, with the brush, window or lasso.')
    return
  }
  const c = useCapture.getState()
  const r = await step(
    'lifting the texture',
    (w) => w.pluginCall<TextureOps['capture']['result']>(TEXTURE, 'capture', { region, box, base: c.base, cell: c.cell ?? undefined } satisfies TextureOps['capture']['payload']),
    client,
  )
  if (!r) return
  useCapture.getState().setRelief(r)
  // The worker's progress words would stay on the status line otherwise.
  useStore.getState().setStatus(
    r.warnings.length > 0
      ? 'Lifted, with a warning in the panel. Crop the relief beside the part, then make the tile.'
      : 'Lifted. Crop the relief beside the part, then make the tile.',
  )
}

/** Find the repeat of the cropped, cleaned relief. */
export async function findRepeat(client: RefObject<MeshWorkerClient | null>): Promise<void> {
  const c = useCapture.getState()
  if (!c.relief) return
  const field = c.crop ? cropField(c.relief.field, rectOf(c.crop)) : c.relief.field
  const p = await step('looking for the repeat', (w) => w.pluginCall<TextureOps['period']['result']>(TEXTURE, 'period', { field, recipe: recipeOf(c.cleanup) }, [field.heights.buffer]), client)
  if (p) {
    useCapture.getState().setPeriod(p)
    useStore.getState().setStatus(p.confidence < 0.5 ? 'No clear repeat found: the texture will be quilted into a tile instead.' : `Repeat found, ${Math.round(p.confidence * 100)} % sure.`)
  }
}

/** Crop, clean and make the tile. */
export async function makeTexture(client: RefObject<MeshWorkerClient | null>): Promise<void> {
  const c = useCapture.getState()
  if (!c.relief) return
  // The relief is sent as a copy: the store keeps its own.
  const field = { ...c.relief.field, heights: c.relief.field.heights.slice() }
  const f = await step(
    'making the tile',
    (w) =>
      w.pluginCall<TextureOps['finish']['result']>(
        TEXTURE,
        'finish',
        {
          field,
          options: { crop: c.crop ? rectOf(c.crop) : undefined, recipe: recipeOf(c.cleanup), mode: c.mode, period: c.period && c.period.confidence >= 0.5 ? c.period : undefined },
        } satisfies TextureOps['finish']['payload'],
        [field.heights.buffer],
      ),
    client,
  )
  if (!f) return
  useCapture.getState().setFinished(f)
  useStore
    .getState()
    .setStatus(f.fellBack ? 'No lattice closes in the crop: the tile was quilted instead.' : 'The tile is made: see it beside the part, then add it to the library.')
}

/** Keep the tile made in the library. */
export async function keepTexture(): Promise<void> {
  const c = useCapture.getState()
  const f = c.finished
  if (!f || !c.relief) return
  const texture: Texture = {
    name: c.name.trim() || 'Texture',
    field: f.field,
    tiles: f.tiles,
    period: f.period,
    stats: f.stats,
    source: { base: c.relief.base.kind, cell: c.relief.field.cell, noise: c.relief.noise, app: 'Banana Scan', made: new Date().toISOString() },
    recipe: recipeOf(c.cleanup),
  }
  try {
    const entry = await addTexture(texture)
    useStore.getState().setStatus(`${entry.name} is in the library.`)
  } catch (e) {
    useStore.getState().setStatus(e instanceof Error ? e.message : String(e))
  }
}

/** The core's warnings about a lift, as a person reads them. `len` writes a
 *  length in the display units. */
export function describeWarnings(warnings: CaptureWarning[], len: (mm: number) => string): string[] {
  const pct = (x: number) => `${Math.round(x * 100)} %`
  return warnings.map((w) => {
    switch (w.code) {
      case 'shallow':
        return `The texture is about as deep as the scan's own scatter (${len(w.noise)}): there is next to nothing to lift. Scan finer, or mark a deeper texture.`
      case 'noisy':
        return `The scan's scatter (${len(w.noise)}) is a fair share of the texture's depth: smooth it in the cleanup.`
      case 'holes':
        return `${pct(w.share)} of the region has no scan: the holes are filled from their rims.`
      case 'coarse':
        return `Only ${w.cellsPerRepeat.toFixed(1)} cells per repeat: make the cell finer than ${len(w.cell)}.`
      case 'sparseScan':
        return `The scan has about ${w.edgesPerRepeat.toFixed(1)} triangle edges per repeat: too coarse to carry this texture well.`
      case 'fewRepeats':
        return `Only ${w.repeats.toFixed(1)} repeats in the region: mark more of it for a cleaner tile.`
      case 'shapeLeft':
        return `Some of the part's shape is left in the relief (${len(w.shape)}): try another base, or take the waviness out in the cleanup.`
      case 'tiny':
        return `The region gave only ${w.cells} cells: mark more of the surface.`
      case 'steep':
        return `${pct(w.share)} of the region slopes more than ${w.limitDeg}° off the base (up to ${Math.round(w.maxDeg)}°): the texture is read foreshortened there.`
      case 'stretched':
        return `The cone is unrolled true only at its middle: its ends are up to ${pct(w.most)} off.`
      case 'baseFailed':
        return `The ${w.asked} would not fit the region: the ${w.used} was used.`
      case 'widened':
        return `The cell was widened from ${len(w.asked)} to ${len(w.cell)} to keep the grid to a size the browser can hold.`
      default:
        return String((w as { code: string }).code)
    }
  })
}
