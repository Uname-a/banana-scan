// SPDX-License-Identifier: AGPL-3.0-only
// The deviation between the mesh and the solid: whose surface it is painted
// on, its figures against a tolerance, and the worst places, each a click
// away. The scale beside the map is the Deviation workspace's.

import { useMemo } from 'react'
import { useLength } from '../../../src/app/useUnits'
import { fieldHistogram } from '../../../src/core/field/stats'
import { InfoDot } from '../../../src/ui/InfoDot'
import { MapLegend } from '../../../src/ui/MapLegend'
import { NumberField } from '../../../src/ui/NumberField'
import { ScaleControls } from '../../../src/ui/ScaleControls'
import type { MapPlace, MapSide } from '../core/deviationMap'
import { farthest, mapOf, readingOf, useCompare, type MapReading, type SideMap } from '../state/compareStore'
import { useStlCad } from '../state/stlCadStore'
import { useT } from '../useT'

const SIDES = [
  { id: 'mesh', label: 'stl2cad.map.on.mesh', title: 'stl2cad.map.on.mesh.title' },
  { id: 'solid', label: 'stl2cad.map.on.solid', title: 'stl2cad.map.on.solid.title' },
] as const satisfies readonly { id: MapSide; label: string; title: string }[]

/** The map shown and what it comes to, worked out again only when one of
 *  them changes: the figures are a pass over every point. */
function useReading(): { map: SideMap; reading: MapReading } | null {
  const solid = useStlCad((s) => s.solid)
  const maps = useCompare((s) => s.maps)
  const side = useCompare((s) => s.side)
  const tolerance = useCompare((s) => s.tolerance)
  const range = useCompare((s) => s.range)
  const bands = useCompare((s) => s.bands)
  const map = mapOf({ maps, side }, solid)
  return useMemo(() => (map ? { map, reading: readingOf(map, { tolerance, range, bands }) } : null), [map, tolerance, range, bands])
}

export function Compare({ busy, onCompare, onGo }: { busy: boolean; onCompare: (side: MapSide) => void; onGo: (place: MapPlace, size: number) => void }) {
  const t = useT()
  const len = useLength()
  const show = useStlCad((s) => s.show)
  const side = useCompare((s) => s.side)
  const bands = useCompare((s) => s.bands)
  const histogram = useCompare((s) => s.histogram)
  const looked = useCompare((s) => s.looked)
  const got = useReading()
  const signed = (mm: number) => len.fmt(mm, 4, { signed: true })
  const count = (n: number) => t('number.count', { n })
  const share = (r: MapReading) => ((100 * r.stats.withinTolerance) / Math.max(1, r.stats.measured)).toFixed(1)
  return (
    <div className="group" data-test="stl2cad-compare">
      <div className="sec-head">
        {t('stl2cad.map.title')}
        <InfoDot title={t('stl2cad.map.info.title')}>
          <p>{t.rich('stl2cad.map.info.sides')}</p>
          <p>{t('stl2cad.map.info.sign')}</p>
        </InfoDot>
      </div>
      <div className="sourcerow" role="radiogroup" aria-label={t('stl2cad.map.on')}>
        {SIDES.map((s) => {
          const on = show === 'map' && side === s.id && got !== null
          return (
            <button key={s.id} role="radio" aria-checked={on} className={on ? 'on' : undefined} title={t(s.title)} disabled={busy} onClick={() => onCompare(s.id)} data-test={`stl2cad-map-${s.id}`}>
              {t(s.label)}
            </button>
          )
        })}
      </div>
      {got && (
        <>
          <NumberField label={t('stl2cad.map.tolerance')} value={got.reading.tolerance} step={0.01} min={0} kind="length" disabled={busy} testId="stl2cad-map-tolerance" onCommit={(v) => useCompare.getState().setTolerance(v > 0 ? v : null)} />
          <p className={got.reading.stats.withinTolerance === got.reading.stats.measured ? 'hint' : 'hint warn'} data-test="stl2cad-map-summary">
            {t(got.map.side === 'mesh' ? 'stl2cad.map.summary.mesh' : 'stl2cad.map.summary.solid', {
              percent: share(got.reading),
              n: got.reading.stats.measured,
              tolerance: len.fmt(got.reading.tolerance, 4),
              rms: len.fmt(got.reading.stats.rms, 4),
              max: signed(farthest(got.reading.stats)),
            })}
          </p>
          <p className="hint">{t('stl2cad.map.within', { within: len.fmt(got.map.within, 4) })}</p>
          <div className="g-label">
            <span>{t(got.reading.found > 0 ? 'stl2cad.map.places' : 'stl2cad.map.farthest')}</span>
            {got.reading.found > 0 && <b>{count(got.reading.found)}</b>}
          </div>
          <div className="stl2cad-places">
            {got.reading.places.map((p, i) => (
              <button
                key={i}
                className={looked?.at.every((x, k) => x === p.at[k]) ? 'on' : undefined}
                title={t('stl2cad.map.go')}
                onClick={() => onGo(p, got.map.size)}
                data-test="stl2cad-map-place"
              >
                <b>{signed(p.value)}</b>
                <span>{p.at.map((x) => len.fmt(x, 1, { bare: true })).join(' · ')}</span>
                {p.count > 0 && <span>{t('stl2cad.map.points', { n: p.count })}</span>}
              </button>
            ))}
          </div>
          {looked && (
            <p className="hint" role="status" data-test="stl2cad-map-looked">
              {t('stl2cad.map.looked', { value: signed(looked.value), at: looked.at.map((x) => len.fmt(x, 2, { bare: true })).join(' · ') })}
            </p>
          )}
          <ScaleControls bands={bands} onBands={(b) => useCompare.getState().setBands(b)} showHistogram={histogram} onShowHistogram={(v) => useCompare.getState().setHistogram(v)} histogramTestId="stl2cad-map-histogram" />
        </>
      )}
    </div>
  )
}

/** The scale beside the map, on the stage. */
export function CompareLegend() {
  const t = useT()
  const len = useLength()
  const show = useStlCad((s) => s.show)
  const showHistogram = useCompare((s) => s.histogram)
  const got = useReading()
  const histogram = useMemo(() => (got && showHistogram ? fieldHistogram(got.map.values, got.reading.scale.low, got.reading.scale.high, -Infinity, Infinity) : null), [got, showHistogram])
  if (!got || show !== 'map') return null
  const { stats, tolerance, scale } = got.reading
  const plain = (mm: number) => len.fmt(mm, 4, { bare: true })
  const signed = (mm: number) => len.fmt(mm, 4, { signed: true, bare: true })
  return (
    <MapLegend
      id="stl2cad-map"
      kind="length"
      scale={scale}
      stats={[
        { label: t('deviation.app.legend.min'), value: signed(stats.min) },
        { label: t('deviation.app.legend.max'), value: signed(stats.max) },
        { label: t('deviation.app.legend.mean'), value: signed(stats.mean) },
        { label: t('deviation.app.legend.rms'), value: plain(stats.rms) },
        { label: t('deviation.app.legend.sigma'), value: plain(stats.sigma) },
        { label: `±${plain(tolerance)}`, value: `${((100 * stats.withinTolerance) / Math.max(1, stats.measured)).toFixed(1)} %` },
      ]}
      format={signed}
      histogram={histogram}
      showHistogram={showHistogram}
      zeroAt={0}
      ends={{ high: t('stl2cad.map.end.high'), low: t('stl2cad.map.end.low') }}
      onLimit={(_, v) => useCompare.getState().setRange(Math.abs(v) || null)}
    />
  )
}
