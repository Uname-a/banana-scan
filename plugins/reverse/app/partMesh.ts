// SPDX-License-Identifier: AGPL-3.0-only
// The part modelled, as the app reads it (src/app/partMesh): the visible
// solids, meshed as finely as they are for a comparison in Deviation. The
// build they stand on is waited for, a held one let go (a batch that builds
// at its end), so what is read is the part as it is now — after an alignment
// that carried it, say — and not as it was last built.

import type { PartMeshSource } from '../../../src/plugins/api'
import { COMPARE_CHORD_MM, mergeMeshes } from '../core/compare'
import { useReverse } from '../state/reStore'
import { ready } from './reCommandCore'

const mesh: PartMeshSource['mesh'] = async () => {
  if (useReverse.getState().features.length === 0) return null
  const session = await ready()
  if (session.held()) await session.settled()
  const client = session.client()
  const { bodies, bodiesVersion } = useReverse.getState()
  const ids = bodies.filter((b) => b.visible && !b.surface).map((b) => b.id)
  if (!client || ids.length === 0) return null
  const meshes = await client.referenceMeshes(ids, COMPARE_CHORD_MM)
  // Built again while they were meshed: some may be of the part before.
  return useReverse.getState().bodiesVersion === bodiesVersion ? mergeMeshes(meshes) : mesh()
}

export const reversePartMesh: PartMeshSource = {
  mesh,
  watch: (changed) =>
    useReverse.subscribe((s, was) => {
      const shown = (bodies: typeof s.bodies) => bodies.filter((b) => b.visible && !b.surface).map((b) => b.id).join()
      if (s.bodiesVersion !== was.bodiesVersion || (s.bodies !== was.bodies && shown(s.bodies) !== shown(was.bodies))) changed()
    }),
}
