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
import { CaptureCard } from '../ui/CaptureCard'
import { HeightView } from '../ui/HeightView'
import { useCapture } from '../state/captureStore'
import { findRepeat, keepTexture, liftTexture, makeTexture } from './captureActions'
import { ExportCard } from '../ui/ExportCard'
import { SmartCard } from '../ui/SmartCard'
import { TexturePanel } from '../ui/TexturePanel'
import { exportTextured } from './applyExport'
import { textureOf } from './libraryActions'
import { applySmartPart, findSmartParts, showSmartPart } from './smartActions'
import { brushChanged, bucketClick, showActiveMask } from './applyPaint'
import { previewScale, readPreview, usePreview } from './applyPreview'
import { fitLayerMapping } from './applyMapping'

/** The colour the textured surface is marked in, in Capture. */
const CAPTURE_MARK = '#e0a526'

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
  const relief = useCapture((s) => s.relief)
  const crop = useCapture((s) => s.crop)
  const period = useCapture((s) => s.period)
  const finished = useCapture((s) => s.finished)
  const view = useCapture((s) => s.view)
  const setCrop = useCapture((s) => s.setCrop)
  const capturing = half === 'capture' && vertexCount > 0
  const showTile = view === 'tile' && finished !== null

  // The preview is read again whenever it is on and a change dropped it.
  useEffect(() => {
    if (applying && previewOn && preview === null && running === null) void readPreview(host.clientRef, (mm) => len.fmt(mm, 2))
  }, [applying, previewOn, preview, running, host.clientRef, len])

  // Every layer's texture read into memory, for the project's save to find.
  const textureIds = useApply((s) => s.layers.map((l) => l.textureId).join('|'))
  useEffect(() => {
    for (const id of new Set(textureIds.split('|').filter(Boolean))) void textureOf(id).catch(() => undefined)
  }, [textureIds])

  // A part of another size leaves the layers' masks meaningless.
  useEffect(() => {
    useApply.getState().partChanged(vertexCount)
  }, [vertexCount])

  // The marking shows the active layer's mask: put it there whenever the
  // layer changes, and take it away out of the Apply half and while the
  // preview shows, whose colours the mask's paint would cover.
  useEffect(() => {
    const scene = host.sceneRef.current
    if (!scene) return
    if (applying && !showPreview) showActiveMask(scene)
    else scene.clearPaint()
  }, [applying, showPreview, activeId, vertexCount, host.sceneRef])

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
        capture={
          <CaptureCard
            onLift={() => void liftTexture(host.clientRef, host.sceneRef.current)}
            onFindRepeat={() => void findRepeat(host.clientRef)}
            onMake={() => void makeTexture(host.clientRef)}
            onKeep={() => void keepTexture()}
            onClearMark={() => host.sceneRef.current?.clearPaint()}
          />
        }
        apply={
          <>
            <ApplyCard
              onClearMask={clearMask}
              onFit={(kind) => void fitLayerMapping(kind, host.clientRef)}
              smart={
                <SmartCard
                  onFind={() => void findSmartParts(host.clientRef)}
                  onApply={(id) => applySmartPart(id, host.sceneRef.current)}
                  onShow={(id) => showSmartPart(id, host.sceneRef.current)}
                />
              }
            />
            <ExportCard onExport={(choices) => exportTextured(host.clientRef, choices, (mm) => len.fmt(mm, 3))} />
          </>
        }
      />
    ),
    split:
      half === 'capture' && relief ? (
        <div className="texture-split">
          {finished && (
            <div className="moderow" role="radiogroup" aria-label="Shown">
              <button role="radio" aria-checked={!showTile} className={!showTile ? 'on' : undefined} onClick={() => useCapture.getState().setView('relief')}>
                Lifted
              </button>
              <button role="radio" aria-checked={showTile} className={showTile ? 'on' : undefined} onClick={() => useCapture.getState().setView('tile')}>
                Tile
              </button>
            </div>
          )}
          {showTile ? (
            <HeightView field={finished.field} period={finished.period ?? null} repeat />
          ) : (
            <HeightView field={relief.field} crop={crop} onCrop={setCrop} period={period && period.confidence >= 0.5 ? period : null} />
          )}
        </div>
      ) : null,
    marking: capturing
      ? { color: CAPTURE_MARK, gestures: true }
      : applying && activeColor && !showPreview
        ? { color: activeColor, gestures: tool === 'brush' }
        : null,
    field: showPreview ? { values: preview.values, rgb: previewRgb, scale: previewScale(preview.low, preview.high) } : null,
    fieldVersion: showPreview ? preview : null,
    paintChange: () => capturing || brushChanged(host.sceneRef.current),
    pick: (hit) => {
      if (applying && tool === 'bucket' && !showPreview) void bucketClick(hit, host.clientRef, host.sceneRef)
    },
  }
}
