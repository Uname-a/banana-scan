// SPDX-License-Identifier: AGPL-3.0-only
// What a caliper is set up with, in the dimension box where another type has
// its slots: the way its jaws go, what they are square to, how wide they are
// and where each stands on the scan.

import { CALIPER_MODES, isAxisLike, type CaliperDirection } from '../core/caliper'
import { refAxis, refPlane } from '../core/elements/refs'
import type { FitData } from '../core/types'
import { useT } from '../i18n/react'
import type { CaliperDraft } from '../state/elementModel'
import { usePrefs } from '../state/prefsStore'
import { useStore } from '../state/store'
import { NumberField } from './NumberField'

const WORLD = ['x', 'y', 'z'] as const

/** A direction as the select's value, and back. */
const valueOf = (d: CaliperDirection): string =>
  d.kind === 'element' ? `${d.square ? 'square' : 'along'}:${d.id}` : d.kind === 'world' ? d.axis : d.kind
const directionOf = (v: string): CaliperDirection => {
  if (v === 'normal' || v === 'chord') return { kind: v }
  const axis = WORLD.find((a) => a === v)
  if (axis) return { kind: 'world', axis }
  const [way, id] = v.split(':')
  return { kind: 'element', id: Number(id), ...(way === 'square' ? { square: true } : {}) }
}

export function CaliperFields({
  caliper,
  elements,
}: {
  caliper: CaliperDraft
  /** What a direction can be taken from: the elements, and the sections as
   *  the planes they were cut on. */
  elements: readonly { id: number; name: string; fit?: FitData }[]
}) {
  const t = useT()
  const setCaliper = useStore((s) => s.setCaliper)
  const setCaliperWidth = usePrefs((s) => s.setCaliperWidth)
  const directed = elements.filter((e) => e.fit && (refPlane(e.fit) || refAxis(e.fit)))
  const { a, b, pick } = caliper
  return (
    <>
      <div className="field">
        <span id="caliper-mode-label">{t('caliper.mode')}</span>
        <div className="keys" role="radiogroup" aria-labelledby="caliper-mode-label">
          {CALIPER_MODES.map((m) => (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={caliper.mode === m}
              className={caliper.mode === m ? 'on' : undefined}
              data-test={`caliper-mode-${m}`}
              title={t(`caliper.mode.${m}.title`)}
              // The far side of a wall is not the one across a gap: a second
              // jaw put by hand for the one is let go for the other.
              onClick={() => setCaliper(caliper.mode === m ? {} : { mode: m, b: null })}
            >
              {t(`caliper.mode.${m}`)}
            </button>
          ))}
        </div>
      </div>
      <label className="field">
        <span>{t('caliper.direction')}</span>
        <select data-test="caliper-direction" value={valueOf(caliper.direction)} onChange={(e) => setCaliper({ direction: directionOf(e.target.value) })}>
          <option value="normal">{t('caliper.direction.normal')}</option>
          {directed.flatMap((e) => [
            <option key={`along:${e.id}`} value={`along:${e.id}`}>
              {t('caliper.direction.along', { name: e.name })}
            </option>,
            ...(isAxisLike(e.fit)
              ? [
                  <option key={`square:${e.id}`} value={`square:${e.id}`}>
                    {t('caliper.direction.square', { name: e.name })}
                  </option>,
                ]
              : []),
          ])}
          {WORLD.map((axis) => (
            <option key={axis} value={axis}>
              {t('caliper.direction.world', { axis: axis.toUpperCase() })}
            </option>
          ))}
          <option value="chord">{t('caliper.direction.chord')}</option>
        </select>
      </label>
      <NumberField
        label={t('caliper.width')}
        kind="length"
        value={caliper.width}
        step={0.5}
        min={0}
        testId="caliper-width"
        hint={t('caliper.width.title')}
        onCommit={(width) => {
          if (!(width > 0)) return
          setCaliper({ width })
          setCaliperWidth(width)
        }}
      />
      {(['a', 'b'] as const).map((jaw) => {
        const picking = pick === jaw || (jaw === 'a' && !a)
        return (
          <div className="field" key={jaw}>
            <span>{t(`caliper.jaw.${jaw}`)}</span>
            <div className="toolrow">
              <span className="dro-note" data-test={`caliper-jaw-${jaw}`}>
                {jaw === 'a' ? t(a ? 'caliper.jaw.put' : 'caliper.jaw.none') : a ? t(b ? 'caliper.jaw.byHand' : 'caliper.jaw.found') : '–'}
              </span>
              <button
                type="button"
                data-test={`caliper-pick-${jaw}`}
                className={picking ? 'on' : undefined}
                disabled={!a}
                onClick={() => setCaliper({ pick: pick === jaw ? null : jaw })}
              >
                {t(picking ? 'caliper.jaw.picking' : 'caliper.jaw.pick')}
              </button>
              {jaw === 'b' && b && (
                <button type="button" data-test="caliper-find-b" onClick={() => setCaliper({ b: null, pick: null })}>
                  {t('caliper.jaw.find')}
                </button>
              )}
            </div>
          </div>
        )
      })}
    </>
  )
}
