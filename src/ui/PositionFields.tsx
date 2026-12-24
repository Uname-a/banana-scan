// SPDX-License-Identifier: AGPL-3.0-only
// The basic dimensions of a position tolerance: where the drawing puts the
// feature in the frame its datums make. A coordinate the zone is not held by
// stays empty — Z of a bore along Z, say — and the direction is the frame's
// nearest axis until one is asked for.

import type { TruePosition } from '../core/tolerances'
import type { Vec3 } from '../core/types'
import { useT } from '../i18n/react'
import { InfoDot } from './InfoDot'
import { OptionalNumber } from './LimitFields'

const COORDS = ['X', 'Y', 'Z'] as const

export function PositionFields({
  position,
  onChange,
}: {
  position: TruePosition | undefined
  onChange: (position: TruePosition | undefined) => void
}) {
  const t = useT()
  const at = position?.at ?? [null, null, null]
  const dir = position?.dir
  const set = (k: number, v: number | undefined) => {
    const next: TruePosition['at'] = [...at]
    next[k] = v ?? null
    onChange({ ...position, at: next })
  }
  const turn = (k: number, v: number | undefined) => {
    const next: Vec3 = [...(dir ?? [0, 0, 1])]
    next[k] = v ?? 0
    // Kept as typed, whatever its length: made a unit part way, the parts
    // still to come would be typed against changed ones.
    onChange({ at, dir: next })
  }
  return (
    <>
      {COORDS.map((axis, k) => (
        <label className="field" key={axis}>
          <span>
            {t('tol.position.coord', { axis })}
            {k === 0 && (
              <InfoDot title={t('tol.position')}>
                <p>{t('tol.position.info.frame')}</p>
                <p>{t('tol.position.info.held')}</p>
              </InfoDot>
            )}
          </span>
          <OptionalNumber
            value={at[k] ?? undefined}
            placeholder={t('limit.none')}
            step={0.001}
            min={-Infinity}
            kind="length"
            testId={`tol-position-${axis.toLowerCase()}`}
            onCommit={(v) => set(k, v)}
          />
        </label>
      ))}
      <label className="field">
        <span>{t('tol.position.dir')}</span>
        <select data-test="tol-position-dir" value={dir ? 'typed' : ''} onChange={(e) => onChange(e.target.value ? { at, dir: [0, 0, 1] } : { at })}>
          <option value="">{t('tol.position.dir.nearest')}</option>
          <option value="typed">{t('tol.position.dir.typed')}</option>
        </select>
      </label>
      {dir &&
        COORDS.map((axis, k) => (
          <label className="field" key={axis}>
            <span>{t('tol.position.dir.part', { axis })}</span>
            <OptionalNumber value={dir[k]} placeholder="0" step={0.01} min={-Infinity} unit="" testId={`tol-position-dir-${axis.toLowerCase()}`} onCommit={(v) => turn(k, v)} />
          </label>
        ))}
    </>
  )
}
