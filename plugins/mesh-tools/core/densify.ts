// SPDX-License-Identifier: AGPL-3.0-only
// Densify in Mesh Tools' words: the app's densify (src/core/mesh/densify,
// shared with the Texture workspace) with its refusals and its progress said
// in the plugin's translated words, which the core may not reach.

import { MessageError, type Words } from '../../../src/i18n'
import { DENSIFY_MAX_TRIANGLES, DensifyError, densifyMesh as densifyCore } from '../../../src/core/mesh/densify'
import { msg } from '../words'

export type { DensifyReport } from '../../../src/core/mesh/densify'

export function densifyMesh(
  positions: Float32Array,
  indices: Uint32Array,
  vertexCount: number,
  maxEdge: number,
  progress?: (text: Words) => void,
): ReturnType<typeof densifyCore> {
  try {
    return densifyCore(positions, indices, vertexCount, maxEdge, progress && ((pass, n) => progress(msg('mesh.densify.progress', { pass, n }))))
  } catch (e) {
    if (!(e instanceof DensifyError)) throw e
    throw new MessageError(
      e.code === 'edge' ? msg('mesh.densify.error.edge') : msg('mesh.densify.error.tooMany', { millions: (DENSIFY_MAX_TRIANGLES / 1e6).toFixed(0) }),
    )
  }
}
