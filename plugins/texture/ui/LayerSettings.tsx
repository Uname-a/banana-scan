// SPDX-License-Identifier: AGPL-3.0-only
// i18n-ok-file: English from before the workspace had a word list (../words), to be moved there.
// How the active layer's texture is laid on: the mapping (triplanar, or
// square onto a plane or round an axis fitted to where it is painted), its
// size, turn and depth, which way it goes and how it meets the layers below.

import { useStore } from '../../../src/state/store'
import { InfoDot } from '../../../src/ui/InfoDot'
import { NumberField } from '../../../src/ui/NumberField'
import type { FittedKind } from '../core/fitMapping'
import type { Layer } from '../core/types'
import { useApply, type LayerState } from '../state/applyStore'
import { useTexture } from '../state/textureStore'
import { cachedTexture } from '../app/libraryActions'
import { mappingWords } from '../app/applyMapping'

const DIRECTIONS: { id: Layer['direction']; label: string; title: string }[] = [
  { id: 'out', label: 'Out', title: 'Raised out of the surface' },
  { id: 'in', label: 'In', title: 'Cut into the surface' },
  { id: 'both', label: 'Both', title: 'Half out, half in, about the surface' },
]

const BLENDS: { id: Layer['blend']; label: string; title: string }[] = [
  { id: 'cover', label: 'Cover', title: 'Where this layer goes, the layers before it do not' },
  { id: 'add', label: 'Add', title: 'Added on top of the layers before it' },
]

/** The texture's own peak to valley, mm, or null before it is read. */
function ownDepth(layer: LayerState): number | null {
  const t = cachedTexture(layer.textureId)
  if (!t) return null
  let lo = Infinity
  let hi = -Infinity
  for (const v of t.field.heights) {
    if (v < lo) lo = v
    if (v > hi) hi = v
  }
  return hi > lo ? hi - lo : 0
}

export function LayerSettings({ layer, onFit }: { layer: LayerState; onFit: (kind: FittedKind) => void }) {
  const update = useApply((s) => s.updateLayer)
  const scanBusy = useStore((s) => s.busy)
  const running = useTexture((s) => s.running)
  const busy = scanBusy || running !== null
  const m = layer.mapping
  const p = layer.placement
  const own = layer.depth ?? ownDepth(layer)
  // Float32 heights read 0.4 as 0.40000000596: shown to a ten-thousandth.
  const depth = own === null ? null : Math.round(own * 1e4) / 1e4
  const set = (patch: Partial<Omit<LayerState, 'id' | 'mask'>>) => update(layer.id, patch)

  return (
    <div className="group" data-test="texture-layer-settings">
      <div className="sec-head">
        Lay {layer.name}
        <InfoDot title="Laying a texture on">
          <p>
            <b>Triplanar</b> suits any shape: the texture is projected along the three axes and
            blended by the surface's direction, which blurs it on a face that is not square to an axis.
            <b> Flat</b> lays it square onto a plane and <b>Round</b> round an axis, each fitted to
            where the layer is painted; a round one fits a whole number of repeats round, so it closes
            with no seam. The bucket's first fill of a layer lays it onto the surface it filled.
          </p>
        </InfoDot>
      </div>
      <div className="moderow" role="radiogroup" aria-label="Mapping">
        <button role="radio" aria-checked={m.kind === 'triplanar'} className={m.kind === 'triplanar' ? 'on' : undefined} disabled={busy} title="Projected along the three axes and blended: any shape" onClick={() => set({ mapping: { kind: 'triplanar' } })}>
          Triplanar
        </button>
        <button role="radio" aria-checked={m.kind === 'planar'} className={m.kind === 'planar' ? 'on' : undefined} disabled={busy} title="Square onto a plane fitted to where the layer is painted" onClick={() => onFit('planar')}>
          Flat
        </button>
        <button role="radio" aria-checked={m.kind === 'cylindrical'} className={m.kind === 'cylindrical' ? 'on' : undefined} disabled={busy} title="Round the axis of a cylinder fitted to where the layer is painted" onClick={() => onFit('cylindrical')}>
          Round
        </button>
      </div>
      <p className="hint">Laid {mappingWords(m)}.</p>
      {m.kind === 'cylindrical' && (
        <NumberField label="Repeats round" value={m.repeats ?? 1} step={1} min={1} disabled={busy} onCommit={(n) => set({ mapping: { ...m, repeats: Math.max(1, Math.round(n)) } })} hint="A whole number, so the texture closes on itself round the axis." />
      )}
      {m.kind === 'wrapped' && (
        <NumberField label="Repeats round" value={m.repeats} step={1} min={1} disabled={busy} onCommit={(n) => set({ mapping: { ...m, repeats: Math.max(1, Math.round(n)) } })} hint="A whole number, so the texture closes on itself round the part." />
      )}
      <NumberField label="Size" value={Math.round(p.scale[0] * 1000) / 10} step={5} min={1} unit="%" disabled={busy} onCommit={(n) => set({ placement: { ...p, scale: [n / 100, n / 100] } })} hint="The texture's size on the part, against its own." />
      <NumberField label="Turn" value={p.rotationDeg} step={5} min={-360} unit="°" disabled={busy} onCommit={(n) => set({ placement: { ...p, rotationDeg: n } })} hint="Turns the texture on the surface." />
      {depth !== null && <NumberField label="Depth" value={depth} step={0.05} min={0} kind="length" disabled={busy} onCommit={(n) => set({ depth: n })} hint="Peak to valley as it goes on." />}
      <div className="moderow" role="radiogroup" aria-label="Direction">
        {DIRECTIONS.map((d) => (
          <button key={d.id} role="radio" aria-checked={layer.direction === d.id} className={layer.direction === d.id ? 'on' : undefined} title={d.title} disabled={busy} onClick={() => set({ direction: d.id })}>
            {d.label}
          </button>
        ))}
      </div>
      <div className="moderow" role="radiogroup" aria-label="Blend">
        {BLENDS.map((b) => (
          <button key={b.id} role="radio" aria-checked={layer.blend === b.id} className={layer.blend === b.id ? 'on' : undefined} title={b.title} disabled={busy} onClick={() => set({ blend: b.id })}>
            {b.label}
          </button>
        ))}
      </div>
    </div>
  )
}
