// SPDX-License-Identifier: AGPL-3.0-only
// The Texture workspace's part in the app, for one render — see
// src/plugins/api.ts. Each half adds its stage, its marking and its
// colouring of the part as it is built.

import { useEffect, useRef } from 'react'
import type { PluginHost, PluginRuntime } from '../../../src/plugins/api'
import { useLength } from '../../../src/app/useUnits'
import { useStore } from '../../../src/state/store'
import { activeLayer, useApply } from '../state/applyStore'
import { useTexture } from '../state/textureStore'
import { ApplyCard } from '../ui/ApplyCard'
import { ExportCard } from '../ui/ExportCard'
import { TexturePanel } from '../ui/TexturePanel'
import { exportTextured } from './applyExport'
import { brushChanged, bucketClick, showActiveMask } from './applyPaint'
import { previewScale, readPreview, usePreview } from './applyPreview'

export function useTexturePlugin(host: PluginHost): PluginRuntime {
  const half = useTexture((s) => s.half)
  const vertexCount = useStore((s) => s.vertexCount)
  const tool = useApply((s) => s.tool)
  const activeId = useApply((s) => s.active)
  const activeColor = useApply((s) => s.layers.find((l) => l.id === s.active)?.color ?? null)
  const applying = half === 'apply'
  const len = useLength()
  const previewOn = usePreview((s) => s.on)
  const preview = usePreview((s) => s.read)
  const running = useTexture((s) => s.running)
  const previewRgb = useRef<Uint8Array | null>(null)
  const showPreview = applying && previewOn && preview !== null

  // The preview is read again whenever it is on and a change dropped it.
  useEffect(() => {
    if (applying && previewOn && preview === null && running === null) void readPreview(host.clientRef)
  }, [applying, previewOn, preview, running, host.clientRef])

  // A part of another size leaves the layers' masks meaningless.
  useEffect(() => {
    useApply.getState().partChanged(vertexCount)
  }, [vertexCount])

  // The marking shows the active layer's mask: put it there whenever the
  // layer changes, and take it away out of the Apply half.
  useEffect(() => {
    const scene = host.sceneRef.current
    if (!scene) return
    if (applying) showActiveMask(scene)
    else scene.clearPaint()
  }, [applying, activeId, vertexCount, host.sceneRef])

  const clearMask = () => {
    const layer = activeLayer()
    if (layer) useApply.getState().setMask(layer.id, new Uint32Array(0), vertexCount)
    host.sceneRef.current?.clearPaint()
  }

  return {
    startPane: {
      title: half === 'capture' ? 'Open a scan of a texture' : 'Open a part to put a texture on',
      blurb:
        half === 'capture'
          ? 'Lift the texture off a scanned surface — a knurled grip, a leather grain — make it tile, clean it up and keep it in the library.'
          : 'Paint textures from the library onto an STL or a scan with the brush, the bucket or the smart tool, and export it textured.',
    },
    panel: (
      <TexturePanel
        onOpenModel={(f) => void host.openScan(f)}
        apply={
          <>
            <ApplyCard onClearMask={clearMask} />
            <ExportCard onExport={(choices) => exportTextured(host.clientRef, choices, (mm) => len.fmt(mm, 3))} />
          </>
        }
      />
    ),
    marking: applying && activeColor ? { color: activeColor, gestures: tool === 'brush' } : null,
    field: showPreview ? { values: preview.values, rgb: previewRgb, scale: previewScale(preview.low, preview.high) } : null,
    fieldVersion: showPreview ? preview : null,
    paintChange: () => brushChanged(host.sceneRef.current),
    pick: (hit) => {
      if (applying && tool === 'bucket') void bucketClick(hit, host.clientRef, host.sceneRef)
    },
  }
}
