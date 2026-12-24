// SPDX-License-Identifier: AGPL-3.0-only
// The plugin's part of the mesh worker without the worker: its ops on a
// mesh in hand, asked through what the app's client looks like to it.

import type { RefObject } from 'react'
import type { MeshWorkerClient } from '../../../src/core/workerClient'
import { buildMeshGraph } from '../../../src/core/geometry/buildGraph'
import type { MeshGraph } from '../../../src/core/types'
import type { WorkerContext } from '../../../src/core/workerPluginApi'
import type { SceneManager } from '../../../src/viewer/SceneManager'
import plugin from '../worker'
import type { Mesh } from './applyShapes'

export const graphOf = (m: Mesh): MeshGraph =>
  buildMeshGraph({ kind: 'indexed', positions: m.positions.slice(), indices: m.indices.slice(), keepWinding: true })

export function workerOn(first: Mesh) {
  let scan = graphOf(first)
  const asked: string[] = []
  const ctx: WorkerContext = {
    scan: () => scan,
    takeStaged: () => undefined,
    progress: () => undefined,
    surfaceOf: () => {
      throw new Error('not used here')
    },
  }
  plugin.scanReplaced?.()
  const client = {
    pluginCall: async (_plugin: string, op: string, payload: unknown) => {
      asked.push(op)
      return (await plugin.handle(op, structuredClone(payload), ctx)).result
    },
  } as unknown as MeshWorkerClient
  return {
    ref: { current: client } as RefObject<MeshWorkerClient | null>,
    asked,
    scan: () => scan,
    replace(m: Mesh) {
      scan = graphOf(m)
      plugin.scanReplaced?.()
    },
  }
}

/** A viewport that notes what is put in the scan's place and marked. */
export function sceneNoting() {
  const s = { copy: null as { vertexCount: number } | null, shown: false, marked: new Uint32Array(0) as Uint32Array }
  const scene = {
    setEditedMesh: (mesh: { vertexCount: number } | null) => {
      s.copy = mesh
      if (!mesh) s.shown = false
    },
    showEdited: (on: boolean) => (s.shown = on),
    setPaintedVertices: (v: Uint32Array) => (s.marked = v),
    paintedVertices: () => s.marked,
    clearPaint: () => (s.marked = new Uint32Array(0)),
  } as unknown as SceneManager
  return { ref: { current: scene } as RefObject<SceneManager | null>, state: s }
}
