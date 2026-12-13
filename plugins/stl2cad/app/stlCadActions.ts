// SPDX-License-Identifier: AGPL-3.0-only
// What the STL to CAD panel's buttons and the agent's commands do: find the
// faces of the mesh on screen, build the solid, save it as STEP. The panel
// and the commands go through the same functions, so an agent sees what a
// person would.

import { saveBuilt, textBytes, type BuiltFile } from '../../../src/app/exports'
import type { SceneManager } from '../../../src/viewer/SceneManager'
import { useStore } from '../../../src/state/store'
import { stlCadClient } from '../worker/stlCadClient'
import { useStlCad, type FoundFaces } from '../state/stlCadStore'

/** The error a worker answered with, said plainly. */
function said(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

/** Find the faces of the mesh on screen. Resolves to the faces, or null when
 *  there was no mesh or it failed (the store's error says why). */
export async function findFaces(scene: SceneManager | null): Promise<FoundFaces | null> {
  const st = useStlCad.getState()
  const mesh = scene?.scanMesh()
  if (!mesh) {
    st.setError('Open an STL first.')
    return null
  }
  st.setError(null)
  st.setRunning('find')
  try {
    const answer = await stlCadClient().find(mesh.positions, mesh.indices, { smoothDeg: st.smoothDeg, tolerance: st.tolerance ?? undefined })
    const found: FoundFaces = { faceOf: answer.faceOf, faces: answer.faces, tolerance: answer.tolerance, smoothDeg: answer.smoothDeg, seconds: answer.seconds, of: mesh.indices }
    useStlCad.getState().setFound(found)
    return found
  } catch (e) {
    useStlCad.getState().setError(said(e))
    return null
  } finally {
    useStlCad.getState().setRunning(null)
  }
}

/** Build the solid from the faces found. Resolves to the report, or null. */
export async function buildSolid() {
  const st = useStlCad.getState()
  if (!st.found) {
    st.setError('Find the faces first.')
    return null
  }
  st.setError(null)
  st.setRunning('build')
  try {
    const answer = await stlCadClient().build()
    useStlCad.getState().setSolid({ report: answer.report, mesh: answer.mesh })
    return answer.report
  } catch (e) {
    useStlCad.getState().setError(said(e))
    return null
  } finally {
    useStlCad.getState().setRunning(null)
  }
}

/** The file's name without its extension, for the STEP's. */
function baseName(): string {
  const name = useStore.getState().fileName ?? 'part'
  return name.replace(/\.[^.]+$/, '') || 'part'
}

/** The solid as a STEP file, not yet saved; null with no solid. */
export async function stepFile(): Promise<BuiltFile | null> {
  const st = useStlCad.getState()
  if (!st.solid?.report.ok) {
    st.setError('Build the solid first.')
    return null
  }
  st.setRunning('step')
  try {
    const answer = await stlCadClient().step()
    if (answer.text === null) {
      useStlCad.getState().setError('The solid is gone — build it again.')
      return null
    }
    const name = `${baseName()}.step`
    return { name, mimeType: 'model/step', bytes: textBytes(answer.text), status: `Saved ${name}.` }
  } catch (e) {
    useStlCad.getState().setError(said(e))
    return null
  } finally {
    useStlCad.getState().setRunning(null)
  }
}

export async function saveStep(): Promise<void> {
  const file = await stepFile()
  if (file) saveBuilt(file)
}

/** The mesh went: what was found on it goes too. */
export function meshGone(): void {
  useStlCad.getState().reset()
  void stlCadClient().forget().catch(() => undefined)
}
