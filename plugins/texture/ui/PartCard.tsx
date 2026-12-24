// SPDX-License-Identifier: AGPL-3.0-only
// What the layers are painted on: the part itself, or the finer copy a
// coarse one is given — how fine it is, and the way back.

import { useLength } from '../../../src/app/useUnits'
import { useStore } from '../../../src/state/store'
import { InfoDot } from '../../../src/ui/InfoDot'
import { NumberField } from '../../../src/ui/NumberField'
import { cutTriangles } from '../core/partCut'
import { useApply } from '../state/applyStore'
import { useTexture } from '../state/textureStore'
import { useT } from '../useT'

export function PartCard({ onFiner, onAsIs }: { onFiner: (edge?: number) => void; onAsIs: () => void }) {
  const t = useT()
  const len = useLength()
  const cut = useApply((s) => s.cut)
  const scanBusy = useStore((s) => s.busy)
  const busy = useTexture((s) => s.running) !== null || scanBusy
  return (
    <div className="group" data-test="texture-part">
      <div className="sec-head">
        {t('texture.part.title')}
        <InfoDot title={t('texture.part.title')}>
          <p>{t('texture.part.info')}</p>
        </InfoDot>
      </div>
      <p className="hint" data-test="texture-part-on">
        {cut ? t('texture.part.on.copy', { triangles: t('number.count', { n: cutTriangles(cut) }), edge: len.fmt(cut.edge, 2) }) : t('texture.part.on.scan')}
      </p>
      {cut && (
        <NumberField label={t('texture.part.edge')} kind="length" value={Math.round(cut.edge * 1000) / 1000} step={0.05} min={0.02} disabled={busy} onCommit={onFiner} hint={t('texture.part.edge.hint')} />
      )}
      <div className="toolrow">
        {cut ? (
          <button disabled={busy} onClick={onAsIs} title={t('texture.part.asIs.title')} data-test="texture-part-as-is">
            {t('texture.part.asIs')}
          </button>
        ) : (
          <button disabled={busy} onClick={() => onFiner()} title={t('texture.part.make.title')} data-test="texture-part-finer">
            {t('texture.part.make')}
          </button>
        )}
      </div>
    </div>
  )
}
