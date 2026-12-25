// SPDX-License-Identifier: AGPL-3.0-only
// The mesh the workspace works on: the one on screen, or that one with its
// openings closed. The mesh loaded is never changed — it is the user's, and
// the other workspaces' too — so the patches are held here, beside it.

import { wordsOf } from '../../../src/i18n'
import type { SceneManager } from '../../../src/viewer/SceneManager'
import type { Closing, Opening } from '../core/openings'
import { useStlCad, type ClosedMesh, type ClosingOffer } from '../state/stlCadStore'
import { stlCadClient } from '../worker/stlCadClient'
import { msg } from '../words'

export interface WorkMesh {
  positions: Float32Array
  /** The same array for as long as it is the same mesh. */
  indices: Uint32Array
}

export function workMesh(scene: SceneManager | null | undefined): WorkMesh | null {
  const mesh = scene?.scanMesh() ?? null
  const { closed } = useStlCad.getState()
  return mesh && closed && closed.of === mesh.indices ? { positions: mesh.positions, indices: closed.indices } : mesh
}

/** The mesh with these patches laid on it. */
export function withPatches(of: Uint32Array, closing: Closing): ClosedMesh {
  const indices = new Uint32Array(of.length + closing.patches.length)
  indices.set(of)
  indices.set(closing.patches, of.length)
  return { of, closing, indices }
}

/** See how the openings of the mesh on screen would be closed, and show it.
 *  Null when there is no mesh or it failed (the store's error says why). */
export async function lookAtOpenings(scene: SceneManager | null): Promise<ClosingOffer | null> {
  const st = useStlCad.getState()
  const mesh = scene?.scanMesh()
  if (!mesh) {
    st.setError(msg('stl2cad.error.noMesh'))
    return null
  }
  st.setError(null)
  st.setRunning('close')
  try {
    const { closing } = await stlCadClient().openings(mesh.positions, mesh.indices, { size: st.openingSize ?? undefined })
    const offer = { of: mesh.indices, closing }
    useStlCad.getState().setOffer(offer)
    return offer
  } catch (e) {
    useStlCad.getState().setError(wordsOf(e))
    return null
  } finally {
    useStlCad.getState().setRunning(null)
  }
}

/** Take what is shown: from here on the workspace works on the closed mesh.
 *  One step of the undo history. */
export function closeOpenings(): boolean {
  const { offer, closeMesh } = useStlCad.getState()
  if (!offer || offer.closing.patches.length === 0) return false
  closeMesh(withPatches(offer.of, offer.closing))
  return true
}

/** Bring an opening left open into view. */
export function goToOpening(scene: SceneManager | null, { centre, across }: Opening): void {
  const h = 0.8 * across
  scene?.fitBox([centre[0] - h, centre[1] - h, centre[2] - h], [centre[0] + h, centre[1] + h, centre[2] + h])
}
