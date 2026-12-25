// SPDX-License-Identifier: AGPL-3.0-only
// The mesh's openings: how many it has, how they would be closed — shown on
// the part before it is taken — and what was closed. Not there for a mesh
// that has none.

import { useLength } from '../../../src/app/useUnits'
import { InfoDot } from '../../../src/ui/InfoDot'
import { NumberField } from '../../../src/ui/NumberField'
import type { Opening } from '../core/openings'
import { useStlCad } from '../state/stlCadStore'
import { useT } from '../useT'

/** The openings left that are named, each a click away. */
const NAMED = 5

export interface OpeningsProps {
  /** The openings of the mesh loaded. */
  count: number
  busy: boolean
  onLook(): void
  onClose(): void
  onGo(opening: Opening): void
}

export function Openings({ count, busy, onLook, onClose, onGo }: OpeningsProps) {
  const t = useT()
  const len = useLength()
  const offer = useStlCad((s) => s.offer)
  const closed = useStlCad((s) => s.closed)
  const size = useStlCad((s) => s.openingSize)
  if (count === 0 && !closed) return null
  const closing = offer?.closing ?? closed?.closing ?? null
  const flat = closing?.closed.filter((o) => o.flat).length ?? 0
  const numbers = closing && {
    openings: t('stl2cad.open.count', { n: closing.closed.length }),
    flat: t('number.count', { n: flat }),
    small: t('number.count', { n: closing.closed.length - flat }),
    triangles: t('stl2cad.mesh.triangles', { n: closing.patches.length / 3 }),
  }
  return (
    <div className="group" data-test="stl2cad-openings">
      <div className="sec-head">
        {t('stl2cad.open.title')}
        <InfoDot title={t('stl2cad.open.info.title')}>
          <p>{t('stl2cad.open.info.which')}</p>
          <p>{t('stl2cad.open.info.mesh')}</p>
        </InfoDot>
      </div>
      {!closed && !offer && (
        <p className="hint warn" data-test="stl2cad-open">
          {t('stl2cad.open.has', { openings: t('stl2cad.open.count', { n: count }) })}
        </p>
      )}
      {!closed && (
        <NumberField label={t('stl2cad.open.size')} value={size ?? closing?.size ?? 0} step={1} min={0} kind="length" disabled={busy} onCommit={(v) => useStlCad.getState().setOpeningSize(v > 0 ? v : null)} />
      )}
      {numbers && closing.closed.length > 0 && (
        <p className="hint" role="status" data-test="stl2cad-closing">
          {t(offer ? 'stl2cad.open.would' : 'stl2cad.open.are', numbers)}
        </p>
      )}
      {closing && closing.left.length > 0 && (
        <>
          <p className="hint warn" data-test="stl2cad-left">
            {t('stl2cad.open.left', { openings: t('stl2cad.open.count', { n: closing.left.length }) })}
          </p>
          <div className="stl2cad-places">
            {closing.left.slice(0, NAMED).map((o, i) => (
              <button key={i} title={t('stl2cad.map.go')} onClick={() => onGo(o)} data-test="stl2cad-opening">
                <b>{t('stl2cad.open.across', { across: len.fmt(o.across, 2) })}</b>
                <span>{o.centre.map((x) => len.fmt(x, 1, { bare: true })).join(' · ')}</span>
              </button>
            ))}
          </div>
        </>
      )}
      <div className="toolrow">
        {offer && offer.closing.closed.length > 0 && (
          <button className="primary" disabled={busy} onClick={onClose} data-test="stl2cad-close">
            {t('stl2cad.open.close')}
          </button>
        )}
        {!closed && (
          <button className={offer ? undefined : 'primary'} disabled={busy} onClick={onLook} data-test="stl2cad-look">
            {t(offer ? 'stl2cad.open.again' : 'stl2cad.open.look')}
          </button>
        )}
        {offer && (
          <button disabled={busy} onClick={() => useStlCad.getState().setOffer(null)} data-test="stl2cad-leave">
            {t('stl2cad.open.leave')}
          </button>
        )}
        {closed && (
          <button disabled={busy} onClick={() => useStlCad.getState().reopenMesh()} data-test="stl2cad-reopen">
            {t('stl2cad.open.reopen')}
          </button>
        )}
      </div>
    </div>
  )
}
