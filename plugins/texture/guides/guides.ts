// SPDX-License-Identifier: AGPL-3.0-only
// The Texture workspace's guide, as guide.read serves it to an agent:
// loaded when first read, so the page carries none of it until asked.

import { registerGuide } from '../../../src/plugins/api'

export function registerTextureGuides(): void {
  registerGuide({
    id: 'texture',
    title: 'Textures: lifting one off a scan and putting it on a part',
    when: 'a texture lifted off a scanned surface and made to tile, or textures put on a part — a knurled handle, a grip, a leather grain — and the part exported textured: the base surface, the repeat, the cleanup, layers, the smart tool, the bucket, the bake’s checks',
    with: ['measure'],
    text: () => import('./texture.md?raw').then((m) => m.default),
  })
}
