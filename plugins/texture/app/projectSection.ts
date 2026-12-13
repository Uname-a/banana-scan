// SPDX-License-Identifier: AGPL-3.0-only
// The Texture workspace's part of a project file, under the key `texture`:
// which half was open. Each half adds what it keeps as it is built — the
// textures the layers use go into the archive as .bananatex members of
// their own. Absent in projects saved before the workspace existed, and in
// one saved with nothing of it worth keeping.

import type { ProjectSection } from '../../../src/app/projectSections'
import { fields, invalid, object } from '../../../src/core/project/validation'
import { TEXTURE_HALVES, useTexture, type TextureHalf } from '../state/textureStore'

export interface TexturePart {
  half: TextureHalf
}

export const textureSection: ProjectSection<TexturePart> = {
  key: 'texture',
  collect() {
    const { half } = useTexture.getState()
    // The half open is not work: a project holds the section only once a
    // half has something of its own to keep.
    return half === 'capture' ? undefined : { half }
  },
  prepare(value) {
    if (value === undefined) return () => useTexture.setState({ half: 'capture' })
    const part = object(value, 'texture')
    fields(part, 'half', 'string', 'texture')
    const half = part.half
    if (!TEXTURE_HALVES.includes(half as TextureHalf)) invalid('texture.half')
    return () => useTexture.setState({ half: half as TextureHalf })
  },
  hasContent: () => false,
  watch(changed) {
    return useTexture.subscribe((s, prev) => {
      if (s.half !== prev.half) changed()
    })
  },
}
