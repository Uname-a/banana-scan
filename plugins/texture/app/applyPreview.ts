// SPDX-License-Identifier: AGPL-3.0-only
// i18n-ok-file: English from before the workspace had a word list (../words), to be moved there.
// The Apply half's preview (T30): the part coloured by the height each
// vertex would be moved by, read in the worker from the painted layers.
// It is dropped whenever a layer changes — painted, moved, hidden, placed
// differently — and read again while the preview is on.

import type { RefObject } from 'react'
import { create } from 'zustand'
import type { FieldScale } from '../../../src/core/field/colormap'
import type { MeshWorkerClient } from '../../../src/core/workerClient'
import { useStore } from '../../../src/state/store'
import { TEXTURE, type TextureOps } from '../core/protocol'
import { useApply } from '../state/applyStore'
import { useTexture } from '../state/textureStore'
import { bakeInputs, paintedLayers } from './applyExport'
import { useSmart } from './smartActions'
import { holdPart } from './workingPart'

interface PreviewState {
  on: boolean
  /** The heights read, with their range; null until read, or once a layer
   *  changed. */
  read: { values: Float32Array; low: number; high: number; spacing: number; tooFine: string[] } | null
  setOn: (on: boolean) => void
  setRead: (read: PreviewState['read']) => void
}

export const usePreview = create<PreviewState>((set) => ({
  on: false,
  read: null,
  setOn: (on) => set({ on }),
  setRead: (read) => set({ read }),
}))

// Any change to the layers, or to what is kept clear of them, drops what
// was read.
useApply.subscribe((s, was) => {
  if (s.layers !== was.layers) usePreview.getState().setRead(null)
})
useSmart.subscribe((s, was) => {
  if (s.parts !== was.parts || s.keepClear !== was.keepClear) usePreview.getState().setRead(null)
})

/** The scale the preview is coloured through: the heights' own range,
 *  with nothing outside it — uncovered vertices are NaN, bare. */
export function previewScale(low: number, high: number): FieldScale {
  const span = high > low ? 0 : Math.max(Math.abs(low), 1e-3)
  return { low: low - span, high: high + span, bands: null, validMin: -Infinity, validMax: Infinity }
}

/** Read the heights again for the layers as they stand; `len` writes a
 *  length in the display units for the status line. */
export async function readPreview(client: RefObject<MeshWorkerClient | null>, len: (mm: number) => string): Promise<void> {
  const worker = client.current
  const tex = useTexture.getState()
  if (!worker || tex.running) return
  const asked = useApply.getState().layers
  const layers = paintedLayers()
  if (layers.length === 0) {
    usePreview.getState().setRead(null)
    return
  }
  tex.setRunning('reading the textures onto the part')
  try {
    const part = await holdPart(worker)
    const { layers: full, weights } = await bakeInputs(layers)
    const r = await worker.pluginCall<TextureOps['heights']['result']>(TEXTURE, 'heights', { part, layers: full, weights } satisfies TextureOps['heights']['payload'], weights.map((w) => w.buffer))
    // Turned or slid by hand meanwhile: read again as it stands now.
    if (useApply.getState().layers !== asked) return
    usePreview.getState().setRead({ values: r.heights, low: r.low, high: r.high, spacing: r.spacing, tooFine: r.tooFine })
    // The spacing always, since detail near it shows faintly before it
    // vanishes: what the colours can carry, whatever the note says.
    const apart = `the part's points lie ${len(r.spacing)} apart`
    useStore.getState().setStatus(
      r.tooFine.length > 0
        ? `Shown by height. ${r.tooFine.join(', ')} is finer than ${apart.replace("the part's points lie", 'the points lie')}, so the colours show its average there; the export refines the part first.`
        : `Shown by height, blue low, red high: ${apart}, so finer detail shows only in the export.`,
    )
  } catch (e) {
    useStore.getState().setStatus(e instanceof Error ? e.message : String(e))
  } finally {
    useTexture.getState().setRunning(null)
  }
}
