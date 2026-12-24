// SPDX-License-Identifier: AGPL-3.0-only
// The two alignments of the Alignment group that start from numbers off a
// drawing: the part laid on reference points, each with the directions it is
// held along and its weight, and the part laid on a coordinate system made
// by hand. Both are the alignment box in another shape (state/alignModel):
// the viewport previews the pose live and nothing moves until it is
// confirmed.

import { HOLDS, type AppliedReferences, type HoldId } from '../core/alignment'
import type { RefRole } from '../core/elements/refs'
import type { Vec3 } from '../core/types'
import { useLength, type BoundLength } from '../app/useUnits'
import type { Words } from '../i18n'
import { useT } from '../i18n/react'
import { useStore, type AlignPreview, type Element, type FrameDraft, type FramePart, type ReferenceRow, freshReference } from '../state/store'
import { InfoDot } from './InfoDot'
import { OptionalNumber } from './LimitFields'
import { providersFor } from './RefSelect'

const COORDS = ['X', 'Y', 'Z'] as const
const OFF_DECIMALS = 3

/** Three fields for a direction's parts. */
function DirectionFields({ dir, testId, onChange }: { dir: Vec3; testId: string; onChange: (dir: Vec3) => void }) {
  const t = useT()
  return COORDS.map((axis, k) => (
    <label className="field" key={axis}>
      <span>{t('tol.position.dir.part', { axis })}</span>
      <OptionalNumber value={dir[k]} placeholder="0" step={0.01} min={-Infinity} unit="" testId={`${testId}-${axis.toLowerCase()}`} onCommit={(v) => onChange(dir.map((d, j) => (j === k ? (v ?? 0) : d)) as Vec3)} />
    </label>
  ))
}

/** How far a point stands off its nominal place, axis by axis. */
const offText = (off: Vec3, len: BoundLength): string =>
  // i18n-ok: axis letters and lengths, no words
  off.map((v, k) => `${COORDS[k]} ${len.fmt(v, OFF_DECIMALS, { bare: k < 2, signed: true })}`).join(' · ')

/** The rows of the reference-point box. */
export function ReferenceRows({ rows, pickRow, elements, came }: { rows: ReferenceRow[]; pickRow: number | undefined; elements: Element[]; came: AppliedReferences | undefined }) {
  const t = useT()
  const len = useLength()
  const setRows = useStore((s) => s.setAlignmentReferences)
  const pick = useStore((s) => s.beginReferencePick)
  const setRow = (i: number, part: Partial<ReferenceRow>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...part } : r)))
  const options = providersFor(['point'], elements)
  // Only the rows filled in have an answer, in their order.
  let answered = 0
  return (
    <>
      {rows.map((row, i) => {
        const filled = (row.ref !== null || row.pick !== null) && row.nominal.every((v) => v !== null)
        const out = filled ? came?.references[answered++] : undefined
        return (
          <div className="dro" key={i} data-test={`align-ref-${i}`}>
            <label className="field">
              <span>{t('align.refs.point', { no: i + 1 })}</span>
              <select
                data-test={`align-ref-${i}-what`}
                value={pickRow === i ? 'picking' : row.ref !== null ? String(row.ref) : row.pick ? 'picked' : ''}
                onChange={(e) => {
                  if (e.target.value === 'pick') pick(i)
                  else if (e.target.value !== 'picked' && e.target.value !== 'picking') setRow(i, { ref: e.target.value === '' ? null : Number(e.target.value), pick: null })
                }}
              >
                <option value="">{t('align.select')}</option>
                {pickRow === i && <option value="picking">{t('align.select.picking', { have: 0, need: 1 })}</option>}
                {row.pick && <option value="picked">{t('align.select.picked', { n: 1 })}</option>}
                {options.map((el) => (
                  <option key={el.id} value={el.id}>
                    {el.name}
                  </option>
                ))}
                <option value="pick">{t('align.select.pick', { n: 1 })}</option>
              </select>
            </label>
            {COORDS.map((axis, k) => (
              <label className="field" key={axis}>
                <span>{t('align.refs.nominal', { axis })}</span>
                <OptionalNumber
                  value={row.nominal[k] ?? undefined}
                  placeholder="?"
                  step={0.001}
                  min={-Infinity}
                  kind="length"
                  testId={`align-ref-${i}-${axis.toLowerCase()}`}
                  onCommit={(v) => setRow(i, { nominal: row.nominal.map((n, j) => (j === k ? (v ?? null) : n)) as ReferenceRow['nominal'] })}
                />
              </label>
            ))}
            <label className="field">
              <span>{t('align.refs.hold')}</span>
              <select data-test={`align-ref-${i}-hold`} value={row.hold} onChange={(e) => setRow(i, { hold: e.target.value as HoldId })}>
                {HOLDS.map((h) => (
                  <option key={h} value={h}>
                    {h === 'xyz' ? t('align.refs.hold.all') : h === 'dir' ? t('align.refs.hold.dir') : [...h.toUpperCase()].join(' · ')}
                  </option>
                ))}
              </select>
            </label>
            {row.hold === 'dir' && <DirectionFields dir={row.dir} testId={`align-ref-${i}-dir`} onChange={(dir) => setRow(i, { dir })} />}
            <label className="field">
              <span>{t('align.refs.weight')}</span>
              <OptionalNumber value={row.weight} placeholder="1" step={0.1} min={0} unit="" testId={`align-ref-${i}-weight`} onCommit={(v) => setRow(i, { weight: v ?? 1 })} />
            </label>
            {out && (
              <div className="dro-note" data-test={`align-ref-${i}-off`}>
                {t(out.weight > 0 ? 'align.refs.off' : 'align.refs.off.only', { held: len.fmt(out.held, OFF_DECIMALS), each: offText(out.off, len) })}
              </div>
            )}
            {rows.length > 1 && (
              <div className="toolrow">
                <button data-test={`align-ref-${i}-remove`} onClick={() => setRows(rows.filter((_, j) => j !== i))}>
                  {t('scale.ref.remove')}
                </button>
              </div>
            )}
          </div>
        )
      })}
      <div className="toolrow">
        <button data-test="align-ref-add" onClick={() => setRows([...rows, freshReference()])}>
          {t('align.refs.add')}
        </button>
      </div>
      {came && (
        <p className="hint" data-test="align-refs-rms">
          {t('align.refs.rms', { rms: len.fmt(came.rms, OFF_DECIMALS) })}
        </p>
      )}
    </>
  )
}

const PARTS: { part: FramePart; roles: readonly RefRole[] }[] = [
  { part: 'origin', roles: ['point'] },
  { part: 'z', roles: ['axis', 'plane'] },
  { part: 'x', roles: ['axis', 'plane'] },
]

/** The zero point, the Z and the X of a coordinate system made by hand. */
export function FrameFields({ frame, elements }: { frame: FrameDraft; elements: Element[] }) {
  const t = useT()
  const setFrame = useStore((s) => s.setAlignmentFrame)
  return PARTS.map(({ part, roles }) => {
    const slot = frame[part]
    const set = (next: FrameDraft[FramePart]) => setFrame({ ...frame, [part]: next } as FrameDraft)
    return (
      <div className="dro" key={part}>
        <label className="field">
          <span>{t(`align.frame.${part}`)}</span>
          <select
            data-test={`align-frame-${part}`}
            value={slot === null ? 'none' : slot.ref !== null ? String(slot.ref) : ''}
            onChange={(e) => {
              if (e.target.value === 'none') set(null)
              else set({ typed: slot?.typed ?? [1, 0, 0], ref: e.target.value === '' ? null : Number(e.target.value) })
            }}
          >
            <option value="">{t('align.frame.typed')}</option>
            {part === 'x' && <option value="none">{t('align.frame.x.none')}</option>}
            {providersFor(roles, elements).filter((e) => e.kind !== 'torus' || part === 'origin').map((el) => (
              <option key={el.id} value={el.id}>
                {el.name}
              </option>
            ))}
          </select>
        </label>
        {slot !== null &&
          slot.ref === null &&
          (part === 'origin' ? (
            COORDS.map((axis, k) => (
              <label className="field" key={axis}>
                <span>{axis}</span>
                <OptionalNumber
                  value={slot.typed[k]}
                  placeholder="0"
                  step={0.001}
                  min={-Infinity}
                  kind="length"
                  testId={`align-frame-origin-${axis.toLowerCase()}`}
                  onCommit={(v) => set({ ref: null, typed: slot.typed.map((n, j) => (j === k ? (v ?? 0) : n)) as Vec3 })}
                />
              </label>
            ))
          ) : (
            <DirectionFields dir={slot.typed} testId={`align-frame-${part}`} onChange={(typed) => set({ ref: null, typed })} />
          ))}
      </div>
    )
  })
}

/** The box round either: its title, what it asks, what is wrong, and the way
 *  out. */
export function NumbersBox({
  by,
  preview,
  error,
  busy,
  onApply,
  children,
}: {
  by: 'refs' | 'frame'
  preview: AlignPreview | null
  error: Words | null
  busy: boolean
  onApply: (preview: AlignPreview) => void
  children: React.ReactNode
}) {
  const t = useT()
  const cancel = useStore((s) => s.cancelAlignment)
  return (
    <div className="draftbox" data-test={`align-${by}-box`}>
      <div className="sec-head">
        {t(`align.${by}.title`)}
        <InfoDot title={t(`align.${by}.title`)}>
          <p>{t(`align.${by}.info.what`)}</p>
          <p>{t(`align.${by}.info.how`)}</p>
          <p>{t(`align.${by}.info.more`)}</p>
        </InfoDot>
      </div>
      {children}
      {error && (
        <p className="alarmtext" data-test="align-error">
          {t.words(error)}
        </p>
      )}
      <button className="primary block" data-test="apply-alignment" data-confirm={1} disabled={!preview || busy} onClick={() => preview && onApply(preview)}>
        {t('align.confirm')}
      </button>
      <div className="toolrow">
        <button data-test="cancel-alignment" onClick={cancel}>
          {t('common.cancel')}
        </button>
      </div>
    </div>
  )
}
