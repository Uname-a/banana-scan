// SPDX-License-Identifier: AGPL-3.0-only
// i18n-ok-file: English from before the workspace had a word list (../words), to be moved there.
// The smart tool (T41): the part read in the worker for its handles, knobs,
// levers, faces and what to keep clear; a part found put on the active
// layer with the mapping that suits it — a handle wrapped about its own
// axis in whole repeats — and the parts to keep clear kept out of every
// layer at the export and in the preview.

import type { RefObject } from 'react'
import { create } from 'zustand'
import type { MeshWorkerClient } from '../../../src/core/workerClient'
import { useStore } from '../../../src/state/store'
import type { SceneManager } from '../../../src/viewer/SceneManager'
import { TEXTURE, type TextureOps } from '../core/protocol'
import { KEEP_CLEAR, type PartKind, type SmartPart } from '../core/types'
import { activeLayer, maskVertices, useApply } from '../state/applyStore'
import { useTexture } from '../state/textureStore'
import { showActiveMask } from './applyPaint'
import { textureOf } from './libraryActions'
import { historyAction } from '../../../src/state/historyStore'
import { cutVertices, maskOntoCut } from '../core/partCut'
import { movedMapping } from '../core/place'
import { onScan } from '../../../src/app/scanEvents'
import { msg } from '../words'
import { holdPart, partInView } from './workingPart'

interface SmartState {
  parts: SmartPart[] | null
  /** The vertex count the parts were found on. */
  vertexCount: number
  picked: number | null
  /** Keep the bores, threads, details, mating faces and the bed out of
   *  every layer. */
  keepClear: boolean
  setParts: (parts: SmartPart[] | null, vertexCount: number) => void
  pick: (id: number | null) => void
  setKeepClear: (on: boolean) => void
}

export const useSmart = create<SmartState>((set) => ({
  parts: null,
  vertexCount: 0,
  picked: null,
  keepClear: true,
  setParts: (parts, vertexCount) => set({ parts, vertexCount, picked: null }),
  pick: (picked) => set({ picked }),
  setKeepClear: (keepClear) => set({ keepClear }),
}))

/** What each kind is called, as a person says it. */
/** "2 handles and 6 faces": each kind counted once, in the order found. */
function countKinds(parts: { kind: PartKind }[]): string {
  const counts = new Map<PartKind, number>()
  for (const p of parts) counts.set(p.kind, (counts.get(p.kind) ?? 0) + 1)
  const said = [...counts].map(([kind, n]) => (n === 1 ? `a ${KIND_NAMES[kind].toLowerCase()}` : `${n} ${KIND_NAMES[kind].toLowerCase()}s`))
  return said.length > 1 ? `${said.slice(0, -1).join(', ')} and ${said[said.length - 1]}` : said[0]
}

export const KIND_NAMES: Record<PartKind, string> = {
  handle: 'Handle',
  knob: 'Knob',
  lever: 'Lever',
  face: 'Face',
  bed: 'Bed',
  bore: 'Bore',
  thread: 'Thread',
  detail: 'Detail',
  mating: 'Mating face',
  other: 'Other',
}

/** How many vertices the mesh the layers go on has: the part's finer copy
 *  when there is one, else the scan. */
export const partVertices = () => {
  const { cut } = useApply.getState()
  return cut ? cutVertices(cut) : useStore.getState().vertexCount
}

// The parts found are vertices of the mesh the layers are on: they go along
// onto a finer copy of it and back, and are found again on another copy.
useApply.subscribe((s, was) => {
  if (s.cut === was.cut) return
  const { parts, vertexCount } = useSmart.getState()
  if (!parts) return
  const { cut } = s
  let carried: SmartPart[] | null = null
  if (cut && !was.cut && vertexCount === cut.base) {
    carried = parts.map((p) => {
      const mask = new Uint8Array(cut.base)
      for (const v of p.vertices) mask[v] = 1
      return { ...p, vertices: maskVertices(maskOntoCut(mask, cut)) }
    })
  } else if (!cut && was.cut && vertexCount === cutVertices(was.cut)) {
    const { base } = was.cut
    carried = parts.map((p) => ({ ...p, vertices: p.vertices.filter((v) => v < base) }))
  }
  useSmart.setState({ parts: carried, vertexCount: cut ? cutVertices(cut) : (was.cut?.base ?? 0) })
})

/** The found parts' mappings carried along when the part is moved. */
export const followMoves = () =>
  onScan({
    moved: (by) => {
      const { parts } = useSmart.getState()
      if (parts) useSmart.setState({ parts: parts.map((p) => (p.mapping ? { ...p, mapping: movedMapping(p.mapping, by) } : p)) })
    },
  })

export const keepsClear = (kind: PartKind) => (KEEP_CLEAR as readonly PartKind[]).includes(kind)

/** The vertices kept out of every layer, one byte each, or null for none:
 *  the keep-clear parts when that is on and they were found on this part. */
export function keepClearMask(): Uint8Array | null {
  const s = useSmart.getState()
  const n = partVertices()
  if (!s.keepClear || !s.parts || s.vertexCount !== n) return null
  const mask = new Uint8Array(n)
  let any = false
  for (const p of s.parts) {
    if (!keepsClear(p.kind)) continue
    for (const v of p.vertices) if (v < n) (mask[v] = 1), (any = true)
  }
  return any ? mask : null
}

/** Read the part for its handles, knobs and faces. The tile width the
 *  wrapped mappings close on is the active layer's texture's. */
export async function findSmartParts(client: RefObject<MeshWorkerClient | null>): Promise<SmartPart[] | null> {
  const worker = client.current
  const tex = useTexture.getState()
  if (!worker || tex.running) return null
  const layer = activeLayer()
  let tileWidth = 10
  if (layer) {
    const t = await textureOf(layer.textureId).catch(() => null)
    if (t) tileWidth = t.field.cols * t.field.cell
  }
  tex.setRunning('finding the parts')
  try {
    const parts = await worker.pluginCall<TextureOps['smart']['result']>(TEXTURE, 'smart', { part: await holdPart(worker), tileWidth } satisfies TextureOps['smart']['payload'])
    useSmart.getState().setParts(parts, partVertices())
    const kinds = parts.filter((p) => !keepsClear(p.kind) && p.kind !== 'other')
    useStore.getState().setStatus(
      kinds.length
        ? `Found ${countKinds(kinds)}${parts.length > kinds.length ? `, and ${parts.length - kinds.length} ${parts.length - kinds.length === 1 ? 'part' : 'parts'} to keep clear or left over` : ''}.`
        : 'No handle, knob or face found to put a texture on.',
    )
    return parts
  } catch (e) {
    useStore.getState().setStatus(e instanceof Error ? e.message : String(e))
    return null
  } finally {
    useTexture.getState().setRunning(null)
  }
}

/** Put the active layer on a part found: its vertices into the mask, its
 *  mapping and its fade off the ends onto the layer. */
export function applySmartPart(id: number, scene: SceneManager | null): boolean {
  const s = useSmart.getState()
  const part = s.parts?.find((p) => p.id === id)
  const layer = activeLayer()
  if (!part || !layer) return false
  historyAction(msg('texture.step.smart', { name: layer.name }), () => {
    const a = useApply.getState()
    a.fill(layer.id, part.vertices)
    if (part.mapping) a.updateLayer(layer.id, { mapping: part.mapping })
    if (part.fadeEnds) a.updateLayer(layer.id, { falloff: { distance: part.fadeEnds, curve: 'smooth' } })
  })
  showActiveMask(scene)
  useStore.getState().setStatus(`${layer.name} is on the ${KIND_NAMES[part.kind].toLowerCase()}${part.mapping?.kind === 'wrapped' ? `, wrapped round it ${part.mapping.repeats} times` : ''}.`)
  return true
}

/** Show a part found in the marking, in the active layer's colour, without
 *  putting it on the layer; null shows the layer again. */
export function showSmartPart(id: number | null, scene: SceneManager | null): void {
  if (!scene || !partInView()) return
  const part = id === null ? null : useSmart.getState().parts?.find((p) => p.id === id)
  if (!part) return showActiveMask(scene)
  const layer = activeLayer()
  const mask = new Uint8Array(partVertices())
  if (layer) mask.set(layer.mask.subarray(0, mask.length))
  for (const v of part.vertices) if (v < mask.length) mask[v] = 1
  scene.setPaintedVertices(maskVertices(mask), keepsClear(part.kind) ? '#8b9099' : (layer?.color ?? '#e0a526'))
}
