// SPDX-License-Identifier: AGPL-3.0-only
// How the active layer's texture is laid on: the mapping (triplanar, or
// fitted to where it is painted — square onto a plane, round an axis,
// unrolled, or over any surface), its size, turn and depth, which way it
// goes and how it meets the layers below.

import { useStore } from '../../../src/state/store'
import { InfoDot } from '../../../src/ui/InfoDot'
import { NumberField } from '../../../src/ui/NumberField'
import type { FittedKind } from '../core/fitMapping'
import { useApply, type LayerState } from '../state/applyStore'
import { useTexture } from '../state/textureStore'
import { cachedTexture } from '../app/libraryActions'
import { mappingWords } from '../app/applyMapping'
import { useT } from '../useT'

const FITTED = ['planar', 'cylindrical', 'unrolled', 'flattened'] as const satisfies readonly FittedKind[]
const DIRECTIONS = ['out', 'in', 'both'] as const
const BLENDS = ['cover', 'add'] as const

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
  const t = useT()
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
  const on = (yes: boolean) => ({ role: 'radio', 'aria-checked': yes, className: yes ? 'on' : undefined, disabled: busy })
  const repeats = (n: number) => Math.max(1, Math.round(n))

  return (
    <div className="group" data-test="texture-layer-settings">
      <div className="sec-head">
        {t('texture.lay.title', { name: layer.name })}
        <InfoDot title={t('texture.lay.info.title')}>
          <p>{t('texture.lay.info.triplanar')}</p>
          <p>{t('texture.lay.info.fitted')}</p>
          <p>{t('texture.lay.info.follow')}</p>
        </InfoDot>
      </div>
      <div className="moderow texture-mappings" role="radiogroup" aria-label={t('texture.lay.mapping')}>
        <button {...on(m.kind === 'triplanar')} title={t('texture.lay.triplanar.title')} onClick={() => set({ mapping: { kind: 'triplanar' } })}>
          {t('texture.lay.triplanar')}
        </button>
        {FITTED.map((kind) => (
          <button key={kind} {...on(m.kind === kind)} title={t(`texture.lay.${kind}.title`)} onClick={() => onFit(kind)} data-test={`texture-lay-${kind}`}>
            {t(`texture.lay.${kind}`)}
          </button>
        ))}
      </div>
      <p className="hint" data-test="texture-laid">{t.words(mappingWords(m))}</p>
      {(m.kind === 'cylindrical' || m.kind === 'wrapped') && (
        <NumberField label={t('texture.lay.repeats')} value={m.repeats ?? 1} step={1} min={1} disabled={busy} onCommit={(n) => set({ mapping: { ...m, repeats: repeats(n) } })} hint={t('texture.lay.repeats.hint')} />
      )}
      <NumberField label={t('texture.lay.size')} value={Math.round(p.scale[0] * 1000) / 10} step={5} min={1} unit="%" disabled={busy} onCommit={(n) => set({ placement: { ...p, scale: [n / 100, n / 100] } })} hint={t('texture.lay.size.hint')} />
      <NumberField label={t('texture.lay.turn')} value={Math.round(p.rotationDeg * 10) / 10} step={5} min={-360} unit="°" disabled={busy} onCommit={(n) => set({ placement: { ...p, rotationDeg: n } })} hint={t('texture.lay.turn.hint')} />
      {depth !== null && <NumberField label={t('texture.lay.depth')} value={depth} step={0.05} min={0} kind="length" disabled={busy} onCommit={(n) => set({ depth: n })} hint={t('texture.lay.depth.hint')} />}
      <div className="moderow" role="radiogroup" aria-label={t('texture.lay.direction')}>
        {DIRECTIONS.map((d) => (
          <button key={d} {...on(layer.direction === d)} title={t(`texture.lay.${d}.title`)} onClick={() => set({ direction: d })}>
            {t(`texture.lay.${d}`)}
          </button>
        ))}
      </div>
      <div className="moderow" role="radiogroup" aria-label={t('texture.lay.blend')}>
        {BLENDS.map((b) => (
          <button key={b} {...on(layer.blend === b)} title={t(`texture.lay.${b}.title`)} onClick={() => set({ blend: b })}>
            {t(`texture.lay.${b}`)}
          </button>
        ))}
      </div>
    </div>
  )
}
