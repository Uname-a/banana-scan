// SPDX-License-Identifier: AGPL-3.0-only
// i18n-ok-file: English from before the workspace had a word list (../words), to be moved there.
// The Apply half's cards: the layers put on the part, each a texture of the
// library, and the tool that paints the active one — the brush (the app's
// marking tools), the bucket (by angle, or the whole fitted surface under
// the click) and the smart tool.

import type { ReactNode } from 'react'
import { useStore } from '../../../src/state/store'
import { InfoDot } from '../../../src/ui/InfoDot'
import { MarkTools } from '../../../src/ui/MarkTools'
import { NumberField } from '../../../src/ui/NumberField'
import { useLibrary } from '../state/libraryStore'
import { maskCount, useApply, type ApplyTool, type BucketMode } from '../state/applyStore'
import { useTexture } from '../state/textureStore'
import { usePreview } from '../app/applyPreview'
import type { FittedKind } from '../core/fitMapping'
import { useT } from '../useT'
import { LayerSettings } from './LayerSettings'
import { PlaceCard } from './PlaceCard'

const TOOLS: { id: ApplyTool; label: string; title: string }[] = [
  { id: 'brush', label: 'Brush', title: 'Paint where the layer goes with the marking tools: brush, window or lasso' },
  { id: 'bucket', label: 'Bucket', title: 'Fill a whole surface with one click' },
  { id: 'smart', label: 'Smart', title: 'Find the handles, knobs and faces of the part and put a texture on each' },
]

const BUCKET_MODES: { id: BucketMode; label: string; title: string }[] = [
  { id: 'surface', label: 'Whole surface', title: 'The plane, cylinder, cone or sphere under the click, however it is faceted' },
  { id: 'angle', label: 'By angle', title: 'Across the surface while it turns less than the angle from one point to the next' },
]

const count = (n: number) => n.toLocaleString('en-US')

/** One empty list for a selector to answer, so the store sees no change. */
const NONE: readonly string[] = []

export function ApplyCard({ onClearMask, onAdd, onFit, part, smart }: { onClearMask: () => void; onAdd: (textureId: string, name: string) => void; onFit: (kind: FittedKind) => void; part?: ReactNode; smart?: ReactNode }) {
  const words = useT()
  const a = useApply()
  const vertexCount = useStore((s) => s.vertexCount)
  const scanBusy = useStore((s) => s.busy)
  const running = useTexture((s) => s.running)
  const picked = useLibrary((s) => s.picked)
  const entries = useLibrary((s) => s.entries)
  const busy = scanBusy || running !== null
  const pickedEntry = entries.find((e) => e.id === picked) ?? null
  const active = a.layers.find((l) => l.id === a.active) ?? null
  const hasPart = vertexCount > 0
  const previewOn = usePreview((s) => s.on)
  const setPreview = usePreview((s) => s.setOn)
  const tooFine = usePreview((s) => s.read?.tooFine ?? NONE)

  return (
    <>
      <div className="group" data-test="texture-layers">
        <div className="sec-head">
          Layers
          <InfoDot title="Layers">
            <p>
              Each layer is one texture of the library and the part of the surface it covers. Pick a
              texture in the library below and <b>Add layer</b>; then paint where it goes. A later layer
              covers an earlier one where both are painted.
            </p>
          </InfoDot>
        </div>
        {a.layers.length === 0 ? (
          <p className="hint">{hasPart ? 'No layers yet: pick a texture in the library, then add a layer of it.' : 'Open a part first.'}</p>
        ) : (
          <ul className="texture-layers" role="listbox" aria-label="Layers">
            {a.layers.map((l, i) => (
              <li key={l.id} role="option" aria-selected={l.id === a.active} className={l.id === a.active ? 'on' : undefined} onClick={() => a.setActive(l.id)} data-test={`texture-layer-${i}`}>
                <span className="texture-swatch" style={{ background: l.color }} />
                <span className="texture-layer-name">{l.name}</span>
                <span className="texture-layer-count">{count(maskCount(l.mask))}</span>
                <button
                  title={l.visible ? 'Hide this layer' : 'Show this layer'}
                  aria-pressed={!l.visible}
                  onClick={(e) => {
                    e.stopPropagation()
                    a.updateLayer(l.id, { visible: !l.visible })
                  }}
                >
                  {l.visible ? 'Shown' : 'Hidden'}
                </button>
                <button title="Earlier" disabled={i === 0} onClick={(e) => (e.stopPropagation(), a.moveLayer(l.id, -1))}>
                  ↑
                </button>
                <button title="Later" disabled={i === a.layers.length - 1} onClick={(e) => (e.stopPropagation(), a.moveLayer(l.id, 1))}>
                  ↓
                </button>
              </li>
            ))}
          </ul>
        )}
        {a.layers.length > 0 && (
          <label className="checkrow" title="Colour the part by how far each point would move: the texture's look and reach, before it is baked">
            <input type="checkbox" checked={previewOn} data-test="texture-preview" onChange={(e) => setPreview(e.target.checked)} /> Show the texture by height
          </label>
        )}
        {a.layers.length > 0 && previewOn && a.tool !== 'place' && <div className="hint">Painting waits while the texture shows by height.</div>}
        {a.layers.length > 0 && previewOn && tooFine.length > 0 && (
          <div className="hint warn" data-test="texture-preview-fine">
            {tooFine.join(', ')} {tooFine.length > 1 ? 'are' : 'is'} finer than the part's points lie apart: the colours show only its average there. The export refines the part first, so it comes out true.
          </div>
        )}
        <div className="toolrow">
          <button
            className="primary"
            disabled={busy || !hasPart || !pickedEntry}
            title={pickedEntry ? `A layer of ${pickedEntry.name}` : 'Pick a texture in the library first'}
            data-test="texture-add-layer"
            onClick={() => pickedEntry && onAdd(pickedEntry.id, pickedEntry.name)}
          >
            Add layer
          </button>
          <button disabled={busy || !active} onClick={() => active && a.removeLayer(active.id)}>
            Remove
          </button>
        </div>
      </div>

      {hasPart && part}

      {active && (
        <div className="group" data-test="texture-paint">
          <div className="sec-head">
            Paint {active.name}
            <InfoDot title="Painting a layer">
              <p>
                <b>Brush</b> marks where the layer goes with the app's marking tools — brush, window or
                lasso, and erase. <b>Bucket</b> fills with a click: <b>Whole surface</b> takes the plane,
                cylinder, cone or sphere under it, so a round grip fills at once however coarse its
                facets; <b>By angle</b> spreads while the surface turns less than the angle, for freeform
                shapes. With erase on, the bucket takes away. <b>Smart</b> finds the part's handles,
                knobs and faces for you.
              </p>
            </InfoDot>
          </div>
          <div className="moderow" role="radiogroup" aria-label="Paint tool">
            {TOOLS.map((t) => (
              <button key={t.id} role="radio" aria-checked={a.tool === t.id} className={a.tool === t.id ? 'on' : undefined} title={t.title} disabled={busy} onClick={() => a.setTool(t.id)} data-test={`texture-tool-${t.id}`}>
                {t.label}
              </button>
            ))}
            <button role="radio" aria-checked={a.tool === 'place'} className={a.tool === 'place' ? 'on' : undefined} title={words('texture.place.title')} disabled={busy} onClick={() => a.setTool('place')} data-test="texture-tool-place">
              {words('texture.place.tool')}
            </button>
          </div>
          {a.tool === 'place' && <PlaceCard layer={active} />}
          {a.tool === 'brush' && <MarkTools escapeNote="Esc puts the brush away" showCount={false} onClear={onClearMask} />}
          {a.tool === 'bucket' && (
            <>
              <div className="moderow" role="radiogroup" aria-label="Bucket fills">
                {BUCKET_MODES.map((m) => (
                  <button key={m.id} role="radio" aria-checked={a.bucketMode === m.id} className={a.bucketMode === m.id ? 'on' : undefined} title={m.title} disabled={busy} onClick={() => a.setBucketMode(m.id)}>
                    {m.label}
                  </button>
                ))}
              </div>
              {a.bucketMode === 'angle' && (
                <NumberField label="Angle" value={a.bucketAngle} step={1} min={1} unit="°" disabled={busy} onCommit={a.setBucketAngle} hint="How far the surface may turn from one point to the next and still be filled." />
              )}
              <p className="hint">Click the part to fill.</p>
            </>
          )}
          {a.tool === 'smart' && smart}
        </div>
      )}
      {active && <LayerSettings layer={active} onFit={onFit} />}
    </>
  )
}
