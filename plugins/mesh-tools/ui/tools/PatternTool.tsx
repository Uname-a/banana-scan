// SPDX-License-Identifier: AGPL-3.0-only
// Unroll / flatten: a flat pattern of a region of the scan, beside it —
// a cylinder or cone unrolled by the element fitted to it, or a bent sheet
// flattened with the least distortion — drawn here and saved as a DXF or an
// SVG. See core/unroll, core/flatten.

import { useShallow } from 'zustand/react/shallow'
import { useLength } from '../../../../src/app/useUnits'
import { useMark } from '../../../../src/state/markStore'
import { useStore } from '../../../../src/state/store'
import { InfoDot } from '../../../../src/ui/InfoDot'
import { MarkTools } from '../../../../src/ui/MarkTools'
import { NumberField } from '../../../../src/ui/NumberField'
import { pct, unrollable } from '../../app/flatPatterns'
import { patternMarks, usePattern, type PatternMade, type PatternMode, type PatternScope } from '../../state/patternStore'
import { count } from '../meshFormat'
import { useT } from '../../useT'
import { msg } from '../../words'

/** The pattern drawn small: its outline filled, the holes cut out of it. */
function PatternPreview({ made }: { made: PatternMade }) {
  const { points, offsets } = made
  const f = made.report.figures
  const pad = 0.03 * Math.max(f.width, f.height, 1e-6)
  const t = useT()
  const d: string[] = []
  for (let k = 0; k + 1 < offsets.length; k++) {
    const parts: string[] = []
    for (let i = offsets[k]; i < offsets[k + 1]; i++) {
      // y up on the pattern, down in the picture.
      parts.push(`${(points[i * 2]).toFixed(3)},${(f.height - points[i * 2 + 1]).toFixed(3)}`)
    }
    d.push(`M${parts.join('L')}Z`)
  }
  return (
    <svg
      className="pattern-preview"
      data-test="pattern-preview"
      viewBox={`${-pad} ${-pad} ${f.width + 2 * pad} ${f.height + 2 * pad}`}
      preserveAspectRatio="xMidYMid meet" // i18n-ok: an SVG attribute's own words
      role="img"
      aria-label={t('mesh.flat.preview')}
    >
      <path d={d.join('')} fillRule="evenodd" vectorEffect="non-scaling-stroke" />
    </svg>
  )
}

export function PatternTool({
  ready,
  busy,
  onMake,
  onExport,
  onClear,
}: {
  ready: boolean
  busy: boolean
  onMake: () => void
  onExport: (format: 'dxf' | 'svg') => void
  onClear: () => void
}) {
  const p = usePattern(
    useShallow((s) => ({
      mode: s.mode,
      scope: s.scope,
      element: s.element,
      offset: s.offset,
      running: s.running,
      message: s.message,
      made: s.made,
      setMode: s.setMode,
      setScope: s.setScope,
      setElement: s.setElement,
      setOffset: s.setOffset,
    })),
  )
  const elements = useStore((s) => s.elements)
  const marked = useMark((s) => s.count)
  const len = useLength()
  const t = useT()
  const options = unrollable(elements)
  const chosen = options.find((e) => e.id === p.element) ?? (options.length === 1 ? options[0] : undefined)
  const marks = patternMarks(p)
  const unroll = p.mode === 'unroll'
  const blocked = !ready || busy || (unroll && !chosen) || (marks && marked === 0)
  const made = p.made

  return (
    <div className="group" data-test="pattern-tool">
      <div className="sec-head">
        {t('mesh.flat.name')}
        <InfoDot title={t('mesh.flat.info.title')}>
          <p>{t('mesh.flat.info.what')}</p>
          <p>{t.rich('mesh.flat.info.unroll')}</p>
          <p>{t.rich('mesh.flat.info.flatten')}</p>
        </InfoDot>
      </div>

      <div className="field">
        <span>{t('mesh.flat.make')}</span>
        <div className="moderow" role="radiogroup" aria-label={t('mesh.flat.make.label')}>
          {(['unroll', 'flatten'] as PatternMode[]).map((mode) => (
            <button
              key={mode}
              role="radio"
              aria-checked={p.mode === mode}
              className={p.mode === mode ? 'on' : undefined}
              data-test={`pattern-mode-${mode}`}
              disabled={busy}
              onClick={() => p.setMode(mode)}
              title={t(`mesh.flat.mode.${mode}.title`)}
            >
              {t(`mesh.flat.mode.${mode}`)}
            </button>
          ))}
        </div>
      </div>

      {unroll && (
        <>
          <label className="field">
            <span>{t('mesh.flat.by')}</span>
            <select
              data-test="pattern-element"
              disabled={busy || options.length === 0}
              value={chosen ? String(chosen.id) : ''}
              onChange={(e) => p.setElement(e.target.value ? Number(e.target.value) : null)}
            >
              {!chosen && <option value="">{t(options.length === 0 ? 'mesh.flat.by.none' : 'mesh.flat.by.pick')}</option>}
              {options.map((el) => (
                <option key={el.id} value={String(el.id)}>
                  {el.name}
                </option>
              ))}
            </select>
          </label>
          {options.length === 0 && <p className="hint">{t('mesh.flat.by.hint')}</p>}
          <div className="field">
            <span>{t('mesh.flat.region')}</span>
            <div className="moderow" role="radiogroup" aria-label={t('mesh.flat.region.label')}>
              {(['surface', 'marked'] as PatternScope[]).map((scope) => (
                <button
                  key={scope}
                  role="radio"
                  aria-checked={p.scope === scope}
                  className={p.scope === scope ? 'on' : undefined}
                  data-test={`pattern-scope-${scope}`}
                  disabled={busy}
                  onClick={() => p.setScope(scope)}
                  title={t(`mesh.flat.scope.${scope}.title`)}
                >
                  {t(`mesh.flat.scope.${scope}`)}
                </button>
              ))}
            </div>
          </div>
          <NumberField
            label={t('mesh.flat.offset')}
            testId="pattern-offset"
            value={p.offset}
            step={0.1}
            min={-1000}
            kind="length"
            disabled={busy}
            onCommit={p.setOffset}
            hint={t('mesh.flat.offset.hint')}
          />
        </>
      )}
      {marks && <MarkTools escapeNote={msg('mesh.flat.mark.escape')} onClear={onClear} />}

      <button className="primary block" data-test="pattern-run" disabled={blocked} onClick={onMake}>
        {p.running ? (
          <>
            <span className="spinner" />
            {t(unroll ? 'mesh.flat.unrolling' : 'mesh.flat.flattening')}
          </>
        ) : !unroll ? (
          t('mesh.flat.run.flatten')
        ) : !chosen ? (
          t('mesh.flat.run.unroll.none')
        ) : (
          t(marks ? 'mesh.flat.run.unroll.marked' : 'mesh.flat.run.unroll', { name: chosen.name })
        )}
      </button>
      {marks && marked === 0 && <p className="hint">{t('mesh.flat.mark.hint')}</p>}
      {p.message && (
        <p className="alarmtext" data-test="pattern-message">
          {t.words(p.message)}
        </p>
      )}

      {made && (
        <div className="group" data-test="pattern-result">
          <PatternPreview made={made} />
          <div className="kv" data-test="pattern-size">
            <span className="name">{made.mode === 'unroll' ? t('mesh.flat.result.unrolled', { name: made.source }) : t('mesh.flat.result.flattened')}</span>
            <b>
              {len.fmt(made.report.figures.width, 2)} × {len.fmt(made.report.figures.height, 2)}
            </b>
          </div>
          <div className="kv">
            <span className="name">{t('mesh.flat.area')}</span>
            <b>{len.area(made.report.figures.area, 1)}</b>
          </div>
          <div className="kv">
            <span className="name">{t('mesh.flat.holes')}</span>
            <b>{count(made.report.figures.holes.length)}</b>
          </div>
          {made.report.figures.holes.slice(0, 8).map((h, i) => (
            <div key={i} className="kv">
              <span className="name dim">{t('mesh.flat.hole.at', { x: len.fmt(h.center[0], 1, { bare: true }), y: len.fmt(h.center[1], 1, { bare: true }) })}</span>
              <b>
                {len.fmt(h.width, 2, { bare: true })} × {len.fmt(h.height, 2)}
              </b>
            </div>
          ))}
          {made.mode === 'unroll' && made.report.sector && (
            <div className="kv">
              <span className="name">{t('mesh.flat.sector')}</span>
              <b>
                {made.report.sector.angle.toFixed(2)}° · {len.fmt(made.report.sector.innerRadius, 2, { bare: true })}–{len.fmt(made.report.sector.outerRadius, 2)}
              </b>
            </div>
          )}
          {made.mode === 'unroll' && made.report.radius !== undefined && (
            <div className="kv">
              <span className="name">{t('mesh.flat.radius')}</span>
              <b>{len.fmt(made.report.radius, 3)}</b>
            </div>
          )}
          {made.mode === 'unroll' && (
            <div className="kv">
              <span className="name" title={t('mesh.flat.off.title', { surface: made.report.surface })}>
                {t('mesh.flat.off')}
              </span>
              <b>
                {len.fmt(made.report.residual.rms, 3, { bare: true })} <span className="dim">{t('mesh.flat.off.most', { max: len.fmt(made.report.residual.max, 3) })}</span>
              </b>
            </div>
          )}
          <div className="kv" data-test="pattern-stretch">
            <span className="name">
              {t('mesh.flat.stretch.mean')}
              <InfoDot title={t('mesh.flat.stretch.info.title')}>
                <p>
                  {t(made.report.distortion.totalArea >= 0 ? 'mesh.flat.stretch.info.more' : 'mesh.flat.stretch.info.less', {
                    mean: pct(made.report.distortion.area.mean),
                    max: pct(made.report.distortion.area.max),
                    total: pct(Math.abs(made.report.distortion.totalArea)),
                  })}
                </p>
              </InfoDot>
            </span>
            <b>{pct(made.report.distortion.length.mean)}</b>
          </div>
          <div className="kv">
            <span className="name">{t('mesh.flat.stretch.most')}</span>
            <b>{pct(made.report.distortion.length.max)}</b>
          </div>
          {made.report.distortion.flipped > 0 && <p className="warnnote">{t('mesh.flat.flipped', { n: made.report.distortion.flipped })}</p>}
          {made.report.leftOut.triangles > 0 && (
            <p className="hint">{t('mesh.flat.leftOut', { n: made.report.leftOut.pieces, triangles: count(made.report.leftOut.triangles) })}</p>
          )}
          <div className="toolrow">
            <button data-test="pattern-export-dxf" disabled={busy} onClick={() => onExport('dxf')} title={t('mesh.flat.export.dxf.title')}>
              {t('mesh.flat.export.dxf')}
            </button>
            <button data-test="pattern-export-svg" disabled={busy} onClick={() => onExport('svg')} title={t('mesh.flat.export.svg.title')}>
              {t('mesh.flat.export.svg')}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
