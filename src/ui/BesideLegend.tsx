// SPDX-License-Identifier: AGPL-3.0-only
// The scale of a reading against the reference beside the part, in the place
// of the main map's while its colours are shown.

import type { AppSession } from '../app/session'
import { useT } from '../i18n/react'
import { useBeside } from '../state/besideStore'
import { useDeviation } from '../state/deviationStore'
import { useLength } from '../app/useUnits'
import { formatSigned } from './format'
import { MapLegend } from './MapLegend'

export function BesideLegend({ beside, onLimit }: { beside: AppSession['beside']; onLimit: (end: 'high' | 'low', value: number) => void }) {
  const painted = useBeside((s) => s.painted)
  const name = useBeside((s) => s.beside?.source.name)
  useBeside((s) => s.version)
  // The scale and the figures are read by the main map's settings.
  useDeviation((s) => [s.range, s.rangeLow, s.rangeAuto, s.maxDistance, s.maxDistanceAuto, s.bands, s.tolerance].join())
  const showHistogram = useDeviation((s) => s.showHistogram)
  const len = useLength()
  const t = useT()
  const signed = (v: number) => formatSigned(v, len.units)
  const plain = (v: number) => len.fmt(v, 3, { bare: true })
  const shown = painted && beside.legend(painted)
  if (!shown || !name) return null
  const { scale, stats, histogram } = shown
  return (
    <MapLegend
      id="beside"
      title={t(painted === 'scan' ? 'beside.legend.scan' : 'beside.legend.part', { name })}
      kind="length"
      scale={scale}
      stats={[
        { label: t('deviation.app.legend.min'), value: signed(stats.min) },
        { label: t('deviation.app.legend.max'), value: signed(stats.max) },
        { label: t('deviation.app.legend.mean'), value: signed(stats.mean) },
        { label: t('deviation.app.legend.rms'), value: plain(stats.rms) },
        { label: t('deviation.app.legend.sigma'), value: plain(stats.sigma) },
        { label: `±${plain(stats.tolerance)}`, value: stats.measured ? `${((stats.withinTolerance / stats.measured) * 100).toFixed(1)} %` : '—' },
      ]}
      format={signed}
      histogram={histogram}
      showHistogram={showHistogram}
      zeroAt={0}
      ends={{ high: t('deviation.app.ends.reference.high'), low: t('deviation.app.ends.reference.low') }}
      onLimit={onLimit}
    />
  )
}
