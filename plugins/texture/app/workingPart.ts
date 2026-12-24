// SPDX-License-Identifier: AGPL-3.0-only
// The finer copy of the part the Apply half's layers are on (T24), kept in
// three places in step: how it was cut in the layers' store — which undo and
// the project file hold — its mesh in the worker, and its picture in the
// viewport, in the scan's place while the half is open. The store leads. An
// op of the worker names the copy it wants, and the worker is handed it
// again wherever it has lost it: another scan put in place, a restart.

import type { RefObject } from 'react'
import { create } from 'zustand'
import { onScan } from '../../../src/app/scanEvents'
import { boundLength } from '../../../src/app/useUnits'
import { creaseSetting } from '../../../src/core/geometry/crease'
import type { MeshWorkerClient } from '../../../src/core/workerClient'
import { historyAction } from '../../../src/state/historyStore'
import { usePrefs } from '../../../src/state/prefsStore'
import { useStore } from '../../../src/state/store'
import type { SceneManager } from '../../../src/viewer/SceneManager'
import { COARSE_SHARE, cutTriangles, cutVertices, type PartCut } from '../core/partCut'
import { movedMapping } from '../core/place'
import { TEXTURE, type PartKey, type TextureOps } from '../core/protocol'
import { useApply } from '../state/applyStore'
import { useTexture } from '../state/textureStore'
import { msg } from '../words'

/** The copy's owner in the viewport — see SceneManager.setEditedMesh. */
const COPY = 'texture'

interface PartView {
  /** The copy on screen in the scan's place, or null for the scan. */
  shown: PartCut | null
  /** Moves on when the viewport's copies went with the scan they were of. */
  scans: number
}
export const usePartView = create<PartView>(() => ({ shown: null, scans: 0 }))

/** Whether what is on screen is what the layers' masks number. */
export const partInView = () => usePartView.getState().shown === useApply.getState().cut

const keys = new WeakMap<PartCut, number>()
let nextKey = 1
function keyOf(cut: PartCut): number {
  let key = keys.get(cut)
  if (key === undefined) keys.set(cut, (key = nextKey++))
  return key
}

const ask = <K extends keyof TextureOps>(worker: MeshWorkerClient, op: K, payload: TextureOps[K]['payload']) =>
  worker.pluginCall<TextureOps[K]['result']>(TEXTURE, op, payload)

/** The mesh the layers are on, held by the worker: what an op names it by.
 *  A copy that was cut from another mesh than the scan in hand is dropped —
 *  the layers keep what they covered of the scan's own vertices. */
export async function holdPart(worker: MeshWorkerClient): Promise<PartKey> {
  const { cut } = useApply.getState()
  if (!cut) return null
  const key = keyOf(cut)
  if (await ask(worker, 'partHeld', { key })) return key
  if (await ask(worker, 'partSet', { key, cut })) return key
  if (useApply.getState().cut === cut) offCopy()
  return null
}

/** The layers back on the scan itself. */
function offCopy(): void {
  const s = useApply.getState()
  const n = useStore.getState().vertexCount
  const carry = (mask: Uint8Array) => {
    const out = new Uint8Array(n)
    if (s.cut?.base === n) out.set(mask.subarray(0, n))
    return out
  }
  s.setPart(null, s.layers.map((l) => carry(l.mask)), n)
}

let showing: Promise<void> = Promise.resolve()

/** Put the copy the layers are on in the scan's place, or the scan back
 *  with `on` false or no copy. One after the other: the last asked wins. */
export function showPart(client: RefObject<MeshWorkerClient | null>, scene: RefObject<SceneManager | null>, on: boolean): Promise<void> {
  const next = showing.then(async () => {
    const view = scene.current
    const worker = client.current
    const { cut } = useApply.getState()
    if (!view || !worker || !on || !cut) {
      view?.setEditedMesh(null, COPY)
      if (usePartView.getState().shown) usePartView.setState({ shown: null })
      return
    }
    if (usePartView.getState().shown === cut) return
    const { scans } = usePartView.getState()
    const key = await holdPart(worker)
    if (key === null) return
    const mesh = await ask(worker, 'partRender', { key, crease: creaseSetting(useStore.getState()) })
    // The scan went, or the layers moved on, while it was made: whoever did
    // that asks again.
    if (scans !== usePartView.getState().scans || useApply.getState().cut !== cut) return
    view.setEditedMesh(mesh, COPY)
    view.showEdited(true, COPY)
    usePartView.setState({ shown: cut })
  })
  showing = next.catch(() => undefined)
  return next
}

/** The copy's sharp edges split again, after the setting for them changed. */
export async function recreasePart(client: RefObject<MeshWorkerClient | null>, scene: RefObject<SceneManager | null>): Promise<void> {
  const { shown } = usePartView.getState()
  if (!shown || !client.current) return
  const r = await ask(client.current, 'partRender', { key: keyOf(shown), crease: creaseSetting(useStore.getState()) })
  if (usePartView.getState().shown === shown) scene.current?.resplitEdited(r.positions, r.indices, r.normals, r.wireSlots, r.copyOf, COPY)
}

/** What became of asking for a finer copy. */
export type Refined = 'made' | 'fine' | 'busy'

/**
 * Put the layers on a copy of the part cut to \`edge\` — left out, to an edge
 * that suits its size, and only when the part is coarse. `then` runs in the
 * same step of the undo history, whether a copy was made or not.
 */
export async function refinePart(client: RefObject<MeshWorkerClient | null>, edge: number | undefined, label: Parameters<typeof historyAction>[0], then?: () => void): Promise<Refined> {
  const worker = client.current
  const tex = useTexture.getState()
  if (!worker || tex.running) return 'busy'
  tex.setRunning('making a finer copy of the part') // i18n-ok: read by an agent's busy guard, in English
  try {
    const plan = await ask(worker, 'partPlan', { edge })
    if (edge === undefined && plan.coarse < COARSE_SHARE) {
      if (then) historyAction(label, then)
      return 'fine'
    }
    const before = useApply.getState()
    const from = await holdPart(worker)
    const key = nextKey++
    const made = await ask(worker, 'partMake', { edge: plan.edge, key, from, masks: before.layers.map((l) => l.mask) })
    historyAction(label, () => {
      const s = useApply.getState()
      if (made) {
        keys.set(made.cut, key)
        s.setPart(made.cut, made.masks, made.cut.base)
        s.setAsIs(false)
      } else if (edge !== undefined && s.cut) offCopy()
      then?.()
    })
    if (made) useStore.getState().setStatus(msg(plan.held ? 'texture.part.status.held' : 'texture.part.status.made', { edge: boundLength(usePrefs.getState().units).fmt(plan.edge, 2), triangles: msg('number.count', { n: cutTriangles(made.cut) }) }))
    return made ? 'made' : 'fine'
  } finally {
    useTexture.getState().setRunning(null)
  }
}

/** What the layers are on, for a command's answer: the copy, or the scan
 *  with `copy` null. */
export function describePart() {
  const { cut } = useApply.getState()
  return { vertices: cut ? cutVertices(cut) : useStore.getState().vertexCount, copy: cut ? { edge: cut.edge, triangles: cutTriangles(cut) } : null }
}

/** The panel's button and field: a finer copy, or a word that none is
 *  needed. */
export async function finer(client: RefObject<MeshWorkerClient | null>, edge?: number): Promise<void> {
  const r = await refinePart(client, edge, msg('texture.part.step.finer'))
  if (r === 'fine') useStore.getState().setStatus(msg('texture.part.status.fine'))
}

/** Paint the part as it is: the layers off the finer copy. */
export function partAsItIs(): void {
  historyAction(msg('texture.part.step.asIs'), () => {
    if (useApply.getState().cut) offCopy()
    useApply.getState().setAsIs(true)
  })
}

/** A new layer on the part, which is given a finer copy to paint on first
 *  when it is too coarse and nothing was painted on it yet. */
export async function addTextureLayer(client: RefObject<MeshWorkerClient | null>, textureId: string, name: string): Promise<number | null> {
  let id: number | null = null
  const add = () => {
    const s = useApply.getState()
    id = s.addLayer(textureId, name, s.cut ? s.vertexCount : useStore.getState().vertexCount)
  }
  const label = msg('texture.step.addLayer', { name })
  const { cut, asIs, layers } = useApply.getState()
  if (cut || asIs || layers.length > 0) historyAction(label, add)
  else if ((await refinePart(client, undefined, label, add)) === 'busy') return null
  return id
}

/** Follow the scan: another version of it takes the layers along, by the
 *  scan's own vertices — one put in with the same vertices keeps the copy,
 *  which is cut by their numbers. */
export function followScan(): () => void {
  let marked: Uint32Array[] | null = null
  const gone = () => usePartView.setState((s) => ({ shown: null, scans: s.scans + 1 }))
  return onScan({
    loaded: gone,
    // The textures stay where they lie on the part.
    moved: (by) => {
      const s = useApply.getState()
      if (s.layers.some((l) => l.mapping.kind !== 'triplanar')) useApply.setState({ layers: s.layers.map((l) => ({ ...l, mapping: movedMapping(l.mapping, by) })) })
    },
    swapping: () => {
      const { layers, cut } = useApply.getState()
      const n = cut?.base ?? useStore.getState().vertexCount
      marked = layers.map((l) => {
        const out: number[] = []
        for (let v = 0; v < n && v < l.mask.length; v++) if (l.mask[v]) out.push(v)
        return Uint32Array.from(out)
      })
    },
    swapped: () => {
      gone()
      useApply.getState().partChanged(useStore.getState().vertexCount)
    },
    remapped: (remap) => {
      const s = useApply.getState()
      if (!marked || marked.length !== s.layers.length) return
      const n = useStore.getState().vertexCount
      const masks = marked.map((ids) => {
        const mask = new Uint8Array(n)
        for (const v of remap(ids)) mask[v] = 1
        return mask
      })
      marked = null
      s.setPart(null, masks, n)
    },
  })
}
