// SPDX-License-Identifier: AGPL-3.0-only
// The Texture workspace's part of the session's readout, under
// plugins.texture: the half open, what it is busy with, and how many layers
// lie on the part or its finer copy.

import { useApply } from '../state/applyStore'
import { describePart } from './workingPart'
import { useTexture } from '../state/textureStore'

export function describeTexture() {
  const { half, running } = useTexture.getState()
  return { half, running, layers: useApply.getState().layers.length, part: describePart() }
}
