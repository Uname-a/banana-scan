// SPDX-License-Identifier: AGPL-3.0-only
// i18n-ok-file: English from before the workspace had a word list (../words), to be moved there.
// The Apply half's export: the visible layers that cover anything baked
// into the part in the worker, and the result saved as a binary STL. The
// worker's report — what was refined, what the checks found — is worded
// here, for the panel.

import type { RefObject } from 'react'
import { saveBuilt, type BuiltFile } from '../../../src/app/exports'
import type { MeshWorkerClient } from '../../../src/core/workerClient'
import { useStore } from '../../../src/state/store'
import type { BakeReport } from '../core/bake'
import { TEXTURE, type TextureOps } from '../core/protocol'
import type { Layer } from '../core/types'
import { maskCount, useApply, type LayerState } from '../state/applyStore'
import { useTexture } from '../state/textureStore'
import { textureOf } from './libraryActions'
import { holdPart } from './workingPart'
import { keepClearMask } from './smartActions'

export interface ExportChoices {
  /** Keep the face the part stands on flat and out of every layer. */
  bed: boolean
  /** Keep the layers this far off sharp edges and open rims, mm; 0 none. */
  edgeGuard: number
  /** Reduce the flat areas after, to keep the file small. */
  reduce: boolean
}

/** What the checks found, in words. `len` writes a length in the
 *  display units. */
export function describeFindings(report: BakeReport, len: (mm: number) => string): string[] {
  return report.findings.map((f) => {
    const n = f.count.toLocaleString('en-US')
    switch (f.code) {
      case 'thin-wall':
        return `${n} places where the texture leaves a wall as thin as ${len(f.worst)} — make it shallower there, or keep it off.`
      case 'tight-round':
        return `${n} places on a round tighter than the texture is deep (${len(f.worst)} radius): the texture folds into itself there.`
      case 'flipped':
        return `${n} triangles turned over by the texture — they were backed off; the texture is shallower there.`
      case 'opened':
        return 'The part was closed, and the baked part is not: it may not print.'
      default:
        return String(f.code)
    }
  })
}

/** The layers as the worker takes them — each texture read whole — and a
 *  weight per vertex from each mask, nothing where the smart tool keeps
 *  clear. */
export async function bakeInputs(layers: LayerState[]): Promise<{ layers: Layer[]; weights: Float32Array[] }> {
  const full: Layer[] = []
  const weights: Float32Array[] = []
  const clear = keepClearMask()
  for (const l of layers) {
    const { textureId: _t, color: _c, mask, ...rest } = l
    full.push({ ...rest, texture: await textureOf(l.textureId) })
    const w = Float32Array.from(mask)
    if (clear) for (let v = 0; v < w.length && v < clear.length; v++) if (clear[v]) w[v] = 0
    weights.push(w)
  }
  return { layers: full, weights }
}

/** The visible layers that cover anything. */
export const paintedLayers = () => useApply.getState().layers.filter((l) => l.visible && maskCount(l.mask) > 0)

/** The visible layers baked into the part, as an STL file not yet saved.
 *  `len` writes a length in the display units. Answers the file (null
 *  when nothing was baked — the status line says why) and the report
 *  (null when nothing was run). Failures throw. */
export async function bakeFile(client: RefObject<MeshWorkerClient | null>, choices: ExportChoices, len: (mm: number) => string): Promise<{ file: BuiltFile | null; report: BakeReport | null; triangles: number }> {
  const worker = client.current
  const store = useStore.getState()
  const tex = useTexture.getState()
  if (!worker) throw new Error('The mesh worker is not running.')
  if (tex.running) throw new Error(`The Texture workspace is busy ${tex.running}.`)
  const layers = paintedLayers()
  if (layers.length === 0) {
    store.setStatus('No layer covers any of the part: paint a layer first.')
    return { file: null, report: null, triangles: 0 }
  }
  tex.setRunning('baking the textures')
  try {
    const part = await holdPart(worker)
    const { layers: full, weights } = await bakeInputs(layers)
    const stem = (store.fileName ?? 'part').replace(/\.[^.]+$/, '')
    const payload: TextureOps['bake']['payload'] = {
      part,
      layers: full,
      weights,
      title: `${stem} textured`,
      options: {
        bed: choices.bed ? {} : undefined,
        edgeGuard: choices.edgeGuard > 0 ? { distance: choices.edgeGuard } : undefined,
        reduce: choices.reduce ? {} : undefined,
      },
    }
    const r = await worker.pluginCall<TextureOps['bake']['result']>(TEXTURE, 'bake', payload, weights.map((w) => w.buffer))
    if (!r.stl) {
      const st = r.report.stopped
      store.setStatus(
        st
          ? `Baking would make ${st.estimate.toLocaleString('en-US')} triangles, over the ${st.budget.toLocaleString('en-US')} allowed — paint less, or make the texture larger.`
          : 'Nothing was baked.',
      )
      return { file: null, report: r.report, triangles: 0 }
    }
    const name = `${stem} textured.stl`
    const status = `Saved ${name} — ${r.triangles.toLocaleString('en-US')} triangles, edges of ${len(r.report.targetEdge)} where textured.`
    return { file: { name, mimeType: 'model/stl', bytes: r.stl, status }, report: r.report, triangles: r.triangles }
  } finally {
    useTexture.getState().setRunning(null)
  }
}

/** Bake the visible layers and save the part. Answers the report, or null
 *  when nothing was run. */
export async function exportTextured(client: RefObject<MeshWorkerClient | null>, choices: ExportChoices, len: (mm: number) => string): Promise<BakeReport | null> {
  try {
    const { file, report } = await bakeFile(client, choices, len)
    if (file) saveBuilt(file)
    return report
  } catch (e) {
    useStore.getState().setStatus(e instanceof Error ? e.message : String(e))
    return null
  }
}
