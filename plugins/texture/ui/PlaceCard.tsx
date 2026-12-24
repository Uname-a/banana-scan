// SPDX-License-Identifier: AGPL-3.0-only
// The Place tool's row in the panel: what the handle on the part does, and
// the texture put back as it was laid.

import { useStore } from '../../../src/state/store'
import { maskCount, useApply, type LayerState } from '../state/applyStore'
import { useTexture } from '../state/textureStore'
import { useT } from '../useT'

export function PlaceCard({ layer }: { layer: LayerState }) {
  const t = useT()
  const update = useApply((s) => s.updateLayer)
  const scanBusy = useStore((s) => s.busy)
  const busy = useTexture((s) => s.running) !== null || scanBusy
  const { placement: p } = layer
  const placed = p.rotationDeg !== 0 || p.offset[0] !== 0 || p.offset[1] !== 0
  return (
    <>
      <p className="hint" data-test="texture-place">{t(maskCount(layer.mask) > 0 ? 'texture.place.hint' : 'texture.place.empty')}</p>
      <div className="toolrow">
        <button disabled={busy || !placed} title={t('texture.place.reset.title')} onClick={() => update(layer.id, { placement: { ...p, rotationDeg: 0, offset: [0, 0] } })} data-test="texture-place-reset">
          {t('texture.place.reset')}
        </button>
      </div>
    </>
  )
}
