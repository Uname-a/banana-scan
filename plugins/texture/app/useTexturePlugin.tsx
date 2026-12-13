// SPDX-License-Identifier: AGPL-3.0-only
// The Texture workspace's part in the app, for one render — see
// src/plugins/api.ts. Each half adds its stage, its marking and its
// colouring of the part as it is built.

import type { PluginHost, PluginRuntime } from '../../../src/plugins/api'
import { useTexture } from '../state/textureStore'
import { TexturePanel } from '../ui/TexturePanel'

export function useTexturePlugin(host: PluginHost): PluginRuntime {
  const half = useTexture((s) => s.half)
  return {
    startPane: {
      title: half === 'capture' ? 'Open a scan of a texture' : 'Open a part to put a texture on',
      blurb:
        half === 'capture'
          ? 'Lift the texture off a scanned surface — a knurled grip, a leather grain — make it tile, clean it up and keep it in the library.'
          : 'Paint textures from the library onto an STL or a scan with the brush, the bucket or the smart tool, and export it textured.',
    },
    panel: <TexturePanel onOpenModel={(f) => void host.openScan(f)} />,
  }
}
