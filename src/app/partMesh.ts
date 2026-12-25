// SPDX-License-Identifier: AGPL-3.0-only
// The part modelled, for the app to read: the app has no solids of its own,
// so a plugin that builds them says what they are, as one mesh in the scan's
// frame (registerPartMesh). The deviation of the part against the reference
// beside it (app/besideWorkspace) is read off it.

import type { ReferenceMesh } from '../core/workerClient'

export interface PartMeshSource {
  /** The solids on show, meshed fine enough to be measured, in the scan's
   *  frame — null with none. Rejects where they could not be meshed. */
  mesh(): Promise<ReferenceMesh | null>
  /** Call `changed` whenever `mesh` would answer another; the returned
   *  function stops it. */
  watch?(changed: () => void): () => void
}

const sources: PartMeshSource[] = []
const listeners = new Set<() => void>()
let version = 0
const changed = () => {
  version++
  listeners.forEach((l) => l())
}

/** Moves on whenever the part is another: a mesh of it read before is then
 *  no longer the part's. */
export const partVersion = (): number => version

/** Say what the part is. The returned function takes it back. */
export function registerPartMesh(source: PartMeshSource): () => void {
  sources.push(source)
  const stop = source.watch?.(changed)
  return () => {
    stop?.()
    const i = sources.indexOf(source)
    if (i >= 0) sources.splice(i, 1)
  }
}

/** The part modelled, or null with nothing modelled. */
export async function partMesh(): Promise<ReferenceMesh | null> {
  for (const s of sources) {
    const mesh = await s.mesh()
    if (mesh && mesh.indices.length >= 3) return mesh
  }
  return null
}

/** Be told when the part is another; the returned function stops it. */
export function onPartMesh(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
