// SPDX-License-Identifier: AGPL-3.0-only
// i18n-ok-file: English from before the workspace had a word list (../words), to be moved there.
// The Texture workspace's part in the app, for one render — see
// src/plugins/api.ts. Each half adds its stage, its marking and its
// colouring of the part as it is built.

import { useEffect, useRef } from 'react'
import type { PluginHost, PluginRuntime } from '../../../src/plugins/api'
import { useLength } from '../../../src/app/useUnits'
import { useStore } from '../../../src/state/store'
import { activeLayer, useApply } from '../state/applyStore'
import { TEXTURE_WORKSPACE, useTexture } from '../state/textureStore'
import { ApplyCard } from '../ui/ApplyCard'
import { CaptureCard } from '../ui/CaptureCard'
import { HeightView } from '../ui/HeightView'
import { useCapture } from '../state/captureStore'
import { findRepeat, keepTexture, liftTexture, makeTexture } from './captureActions'
import { wordsOf } from '../../../src/i18n'
import { useHistory } from '../../../src/state/historyStore'
import { useShell } from '../../../src/state/shellStore'
import { cutVertices } from '../core/partCut'
import { PartCard } from '../ui/PartCard'
import { ExportCard } from '../ui/ExportCard'
import { SmartCard } from '../ui/SmartCard'
import { TexturePanel } from '../ui/TexturePanel'
import { exportTextured } from './applyExport'
import { textureOf } from './libraryActions'
import { applySmartPart, findSmartParts, showSmartPart } from './smartActions'
import { brushChanged, bucketClick, showActiveMask } from './applyPaint'
import { previewScale, readPreview, usePreview } from './applyPreview'
import { fitLayerMapping } from './applyMapping'
import { drawHandle, holdLayer, letGo, usePlace } from './placeTexture'
import { addTextureLayer, finer, partAsItIs, recreasePart, showPart, usePartView } from './workingPart'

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
  const partCount = useApply((s) => (s.cut ? cutVertices(s.cut) : vertexCount))
  const showPreview = applying && previewOn && preview !== null && preview.values.length === partCount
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

  // The part's finer copy, when the layers are on one, stands in the scan's
  // place while the half is open.
  const cut = useApply((s) => s.cut)
  const shown = usePartView((s) => s.shown)
  const scans = usePartView((s) => s.scans)
  const onScreen = useShell((s) => s.workspace) === TEXTURE_WORKSPACE && applying
  const inView = shown === cut
  useEffect(() => {
    void showPart(host.clientRef, host.sceneRef, onScreen).catch((e: unknown) => useStore.getState().setStatus(wordsOf(e)))
  }, [onScreen, cut, scans, host.clientRef, host.sceneRef])
  const creaseMode = useStore((s) => s.creaseMode)
  const creaseAngle = useStore((s) => s.creaseAngle)
  const creased = useRef(`${creaseMode}:${creaseAngle}`)
  useEffect(() => {
    const key = `${creaseMode}:${creaseAngle}`
    if (key === creased.current) return
    creased.current = key
    const timer = setTimeout(() => void recreasePart(host.clientRef, host.sceneRef).catch(() => undefined), 250)
    return () => clearTimeout(timer)
  }, [creaseMode, creaseAngle, host.clientRef, host.sceneRef])

  // A part of another size leaves the layers' masks meaningless.
  useEffect(() => {
    useApply.getState().partChanged(vertexCount)
  }, [vertexCount])

  // The marking shows the active layer's mask: put it there whenever the
  // layer changes or a step of the history went by, and take it away out of the Apply half and while the
  // preview shows, whose colours the mask's paint would cover.
  const revision = useHistory((s) => s.revision)
  useEffect(() => {
    const scene = host.sceneRef.current
    if (!scene) return
    if (applying && !showPreview) showActiveMask(scene)
    else scene.clearPaint()
  }, [applying, showPreview, activeId, vertexCount, inView, revision, host.sceneRef])

  // The Place tool's handle: the layer taken hold of whenever the tool, the
  // layer, what it covers or its mapping changes, and drawn as it lies.
  const placing = onScreen && tool === 'place' && inView && vertexCount > 0
  const placed = useApply((s) => s.layers.find((l) => l.id === s.active) ?? null)
  const held = usePlace((s) => s.held)
  const { mask, mapping, textureId } = placed ?? {}
  useEffect(() => {
    if (!placing) return letGo()
    const { held: was } = usePlace.getState()
    void holdLayer(host.clientRef, was?.layer === activeId ? was?.frame.at : undefined).catch(letGo)
  }, [placing, activeId, mask, mapping, textureId, scans, host.clientRef])
  useEffect(() => drawHandle(host.clientRef, host.sceneRef.current, placing), [placing, placed, held, host.clientRef, host.sceneRef])

  const failed = (e: unknown) => useStore.getState().setStatus(wordsOf(e))
  const clearMask = () => {
    const layer = activeLayer()
    if (layer) useApply.getState().setMask(layer.id, new Uint32Array(0), useApply.getState().vertexCount)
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
              onAdd={(id, name) => void addTextureLayer(host.clientRef, id, name).catch(failed)}
              part={
                <PartCard
                  onFiner={(edge) => void finer(host.clientRef, edge).catch(failed)}
                  onAsIs={partAsItIs}
                />
              }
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
      : applying && activeColor && !showPreview && inView
        ? { color: activeColor, gestures: tool === 'brush' }
        : null,
    field: showPreview && inView ? { values: preview.values, rgb: previewRgb, scale: previewScale(preview.low, preview.high) } : null,
    fieldVersion: showPreview && inView ? preview : null,
    paintChange: () => capturing || brushChanged(host.sceneRef.current),
    pick: (hit) => {
      if (applying && tool === 'bucket' && !showPreview && inView) void bucketClick(hit, host.clientRef, host.sceneRef)
    },
  }
}
