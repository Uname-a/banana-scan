// SPDX-License-Identifier: AGPL-3.0-only
// Comparing the mesh with the solid built from it: what the panel's buttons
// and the agent's command do.

import { wordsOf } from '../../../src/i18n'
import type { SceneManager } from '../../../src/viewer/SceneManager'
import { STANDARD_VIEWS, type StandardView } from '../../../src/viewer/orthoViewport'
import type { MapPlace, MapSide } from '../core/deviationMap'
import type { Opening } from '../core/openings'
import { mapOf, useCompare, type SideMap } from '../state/compareStore'
import { useStlCad } from '../state/stlCadStore'
import { stlCadClient } from '../worker/stlCadClient'
import { msg } from '../words'
import { workMesh } from './workMesh'

/** Paint how far mesh and solid lie apart on one of them, measuring it the
 *  first time. Null when there is no solid or it failed (the store's error
 *  says why). */
export async function compare(scene: SceneManager | null, side: MapSide): Promise<SideMap | null> {
  const st = useStlCad.getState()
  const mesh = workMesh(scene)
  const solid = st.solid
  if (!solid?.report.ok || !mesh || !st.found || mesh.indices !== st.found.of) {
    st.setError(msg('stl2cad.error.noSolid'))
    return null
  }
  const held = mapOf(useCompare.getState(), solid, side)
  if (held) {
    useCompare.getState().setSide(side)
    st.setShow('map')
    return held
  }
  st.setError(null)
  st.setRunning('compare')
  try {
    const answer = await stlCadClient().deviation(side)
    // Another solid may have been built, or this one dropped, meanwhile.
    if (useStlCad.getState().solid !== solid) return null
    const on = answer.solid ?? { positions: mesh.positions, indices: mesh.indices, normals: null }
    const map: SideMap = { side, ...on, values: answer.values, within: answer.within, size: answer.size, of: solid }
    useCompare.getState().setMap(map)
    useCompare.getState().setSide(side)
    useStlCad.getState().setShow('map')
    return map
  } catch (e) {
    useStlCad.getState().setError(wordsOf(e))
    return null
  } finally {
    useStlCad.getState().setRunning(null)
  }
}

/** The standard view that looks most squarely at a surface facing this way. */
export function viewOf(normal: readonly number[]): StandardView {
  let best: StandardView = 'iso', most = -Infinity
  for (const [name, { dir }] of Object.entries(STANDARD_VIEWS) as [StandardView, { dir: { x: number; y: number; z: number } }][]) {
    const facing = (dir.x * normal[0] + dir.y * normal[1] + dir.z * normal[2]) / Math.hypot(dir.x, dir.y, dir.z)
    if (facing > most + 1e-6) {
      most = facing
      best = name
    }
  }
  return best
}

/** Go and look at an opening of the mesh, from the side it faces. */
export function goToOpening(scene: SceneManager | null, { centre, across, facing }: Opening): void {
  if (!scene) return
  scene.viewFrom(viewOf(facing))
  const h = 0.8 * across
  scene.fitBox([centre[0] - h, centre[1] - h, centre[2] - h], [centre[0] + h, centre[1] + h, centre[2] + h])
}

/** Go and look at a place on the map: from the side it faces, close enough
 *  to see it and what is round it. */
export function goTo(scene: SceneManager | null, place: MapPlace, size: number): void {
  useCompare.getState().setLooked({ at: place.at, value: place.value })
  if (!scene) return
  scene.viewFrom(viewOf(place.normal))
  const h = 0.12 * size
  scene.fitBox([place.at[0] - h, place.at[1] - h, place.at[2] - h], [place.at[0] + h, place.at[1] + h, place.at[2] + h])
}
