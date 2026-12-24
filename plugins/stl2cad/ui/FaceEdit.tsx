// SPDX-License-Identifier: AGPL-3.0-only
// The faces edited by hand: what a click selects, what is selected, and what
// can be made of it.

import { useMemo } from 'react'
import { InfoDot } from '../../../src/ui/InfoDot'
import { facesOf, looseCount } from '../app/faceEdit'
import type { FaceEdit as Edit, PickUnit } from '../core/edit'
import { SURFACE_KINDS, type SurfaceKind } from '../core/surfaces'
import { useStlCad } from '../state/stlCadStore'
import { useT } from '../useT'

const UNITS: readonly PickUnit[] = ['face', 'flat', 'triangle']
const MAKE_KINDS: readonly (SurfaceKind | 'auto')[] = ['auto', ...SURFACE_KINDS]

export function FaceEdit({ busy, onEdit, onGrow }: { busy: boolean; onEdit: (edit: Edit) => void; onGrow: () => void }) {
  const t = useT()
  const found = useStlCad((s) => s.found)
  const selected = useStlCad((s) => s.selected)
  const unit = useStlCad((s) => s.unit)
  const makeKind = useStlCad((s) => s.makeKind)
  const adding = useStlCad((s) => s.adding)
  const note = useStlCad((s) => s.note)
  const on = useMemo(() => (found ? facesOf(found, selected) : []), [found, selected])
  if (!found) return null
  const loose = looseCount(found)
  const faces = on.filter((f) => f >= 0).length
  const none = busy || selected.length === 0
  // Whole faces and nothing else: making one of them merges them.
  const merges = faces > 1 && !on.includes(-1) && on.reduce((n, f) => n + found.faces[f].triangles, 0) === selected.length
  const triangles = t('stl2cad.mesh.triangles', { n: selected.length })
  return (
    <div className="group" data-test="stl2cad-edit">
      <div className="sec-head">
        {t('stl2cad.edit.title')}
        <InfoDot title={t('stl2cad.edit.title')}>
          <p>{t.rich('stl2cad.edit.info.select')}</p>
          <p>{t.rich('stl2cad.edit.info.make')}</p>
        </InfoDot>
      </div>
      <div className="kindrow" role="radiogroup" aria-label={t('stl2cad.edit.pick')}>
        {UNITS.map((u) => (
          <button key={u} role="radio" aria-checked={unit === u} className={unit === u ? 'on' : undefined} disabled={busy} onClick={() => useStlCad.getState().setUnit(u)} data-test={`stl2cad-pick-${u}`}>
            {t(`stl2cad.edit.pick.${u}`)}
          </button>
        ))}
      </div>
      <p className="hint" data-test="stl2cad-selected">
        {selected.length === 0
          ? t('stl2cad.edit.none')
          : faces === 0
            ? t('stl2cad.edit.selected.loose', { triangles })
            : t('stl2cad.edit.selected', { triangles, faces: t('stl2cad.edit.of', { n: faces }) })}
      </p>
      <div className="toolrow">
        <button disabled={none} onClick={onGrow} title={t('stl2cad.edit.grow.title')} data-test="stl2cad-grow">
          {t('stl2cad.edit.grow')}
        </button>
        <button disabled={none} onClick={() => useStlCad.getState().setSelected(new Uint32Array(0))} data-test="stl2cad-select-none">
          {t('stl2cad.edit.clear')}
        </button>
      </div>
      <label className="field">
        <span>{t('stl2cad.edit.kind')}</span>
        <select value={makeKind} disabled={busy} onChange={(e) => useStlCad.getState().setMakeKind(e.target.value as SurfaceKind | 'auto')} data-test="stl2cad-make-kind">
          {MAKE_KINDS.map((k) => (
            <option key={k} value={k}>
              {t(`stl2cad.edit.kind.${k}`)}
            </option>
          ))}
        </select>
      </label>
      <div className="toolrow">
        <button className="primary" disabled={none} onClick={() => onEdit({ op: 'make', triangles: selected, kind: makeKind })} title={t('stl2cad.edit.make.title')} data-test="stl2cad-make">
          {t(merges ? 'stl2cad.edit.merge' : 'stl2cad.edit.make')}
        </button>
        <button
          className={adding ? 'on' : undefined}
          aria-pressed={adding}
          disabled={none}
          onClick={() => useStlCad.getState().setAdding(!adding)}
          title={t('stl2cad.edit.add.title')}
          data-test="stl2cad-add"
        >
          {t('stl2cad.edit.add')}
        </button>
        <button disabled={none || faces === 0} onClick={() => onEdit({ op: 'remove', triangles: selected })} title={t('stl2cad.edit.remove.title')} data-test="stl2cad-remove">
          {t('stl2cad.edit.remove')}
        </button>
      </div>
      {adding && (
        <p className="hint" role="status">
          {t('stl2cad.edit.add.now')}
        </p>
      )}
      {note && (
        <p className="hint" role="status" data-test="stl2cad-edit-note">
          {t.words(note)}
        </p>
      )}
      {loose > 0 && (
        <>
          <p className="hint warn" data-test="stl2cad-loose">
            {t('stl2cad.edit.loose', { n: loose })}
          </p>
          <div className="toolrow">
            <button disabled={busy} onClick={() => onEdit({ op: 'absorb' })} title={t('stl2cad.edit.absorb.title')} data-test="stl2cad-absorb">
              {t('stl2cad.edit.absorb')}
            </button>
          </div>
        </>
      )}
    </div>
  )
}
