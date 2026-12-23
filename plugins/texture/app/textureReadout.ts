// SPDX-License-Identifier: AGPL-3.0-only
// The Texture workspace's part of the session's readout, under
// plugins.texture: the half open and what it is busy with. Each half adds
// its own part as it is built.

import { useTexture } from '../state/textureStore'

export function describeTexture() {
  const { half, running } = useTexture.getState()
  return { half, running }
}
