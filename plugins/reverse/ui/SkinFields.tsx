// SPDX-License-Identifier: AGPL-3.0-only
// What the Loft and the Sweep box have in common past their sketches: the
// curves or sketches beside them their skin is stretched to, and each one's
// own — how a loft leaves its ends, closes or is held even; the sections, the
// stand and the twist of a sweep.

import type { ReactNode } from 'react'
import { InfoDot } from '../../../src/ui/InfoDot'
import type { LoftEndWay } from '../core/features'
import type { LoftSkinFields, SweepSkinFields } from '../state/skinFields'
import { Num } from './featureFields'

type Named = { id: number; name: string }

function Ticks({ label, testId, of, picked, onChange, children }: { label: string; testId: string; of: readonly Named[]; picked: readonly number[]; onChange: (ids: number[]) => void; children?: ReactNode }) {
  if (of.length === 0) return null
  return (
    <div className="field">
      <span>
        {label}
        {children}
      </span>
      <span className="picked" data-test={testId}>
        {of.map((s) => (
          <label key={s.id} className="checkrow">
            <input type="checkbox" data-test={`${testId}-one`} checked={picked.includes(s.id)} onChange={(e) => onChange(e.target.checked ? [...picked, s.id] : picked.filter((t) => t !== s.id))} />
            <span>{s.name}</span>
          </label>
        ))}
      </span>
    </div>
  )
}

function Guides({ of, d, onChange, test }: { of: readonly Named[]; d: Pick<LoftSkinFields, 'guides' | 'stretch'>; onChange: (patch: Pick<LoftSkinFields, 'guides' | 'stretch'>) => void; test: string }) {
  return (
    <>
      <Ticks label="Guides" testId={`${test}-guides`} of={of} picked={d.guides ?? []} onChange={(guides) => onChange({ guides })}>
        <InfoDot title="Guides">
          <p>One or two curves or sketches running beside it, touching the section: the skin is stretched between the sections so that it follows them. One stretches the section evenly; two along the line between them.</p>
        </InfoDot>
      </Ticks>
      {(d.guides?.length ?? 0) === 2 && (
        <label className="checkrow">
          <input type="checkbox" data-test={`${test}-stretch`} checked={d.stretch === 'both'} onChange={(e) => onChange({ stretch: e.target.checked ? 'both' : 'along' })} />
          <span>Stretched across the guides too</span>
        </label>
      )}
    </>
  )
}

function End({ label, testId, value, onChange }: { label: string; testId: string; value: LoftEndWay | undefined; onChange: (e: LoftEndWay | undefined) => void }) {
  return (
    <>
      <label className="field">
        <span>{label}</span>
        <select data-test={testId} value={value?.way ?? ''} onChange={(e) => onChange(e.target.value === '' ? undefined : { ...value, way: e.target.value as LoftEndWay['way'] })}>
          <option value="">Free</option>
          <option value="square">Square to its sketch</option>
          <option value="tangent">On from the faces beside it</option>
        </select>
      </label>
      {value && <Num label="Weight" kind="number" unit="" testId={`${testId}-weight`} value={value.weight ?? 1} onCommit={(v) => onChange({ ...value, weight: Math.abs(v) || 1 })} hint="How far the loft keeps to that way: 1 leaves the end as fast as the loft goes." />}
    </>
  )
}

export function LoftSkinBox({ d, guides, onChange }: { d: LoftSkinFields; guides: readonly Named[]; onChange: (patch: LoftSkinFields) => void }) {
  return (
    <>
      <label className="checkrow">
        <input type="checkbox" data-test="loft-even" checked={Boolean(d.even)} onChange={(e) => onChange({ even: e.target.checked || undefined })} />
        <span>Held even between the sections</span>
      </label>
      <label className="checkrow">
        <input type="checkbox" data-test="loft-closed" checked={Boolean(d.closed)} onChange={(e) => onChange({ closed: e.target.checked || undefined, ...(e.target.checked ? { start: undefined, end: undefined, guides: undefined } : {}) })} />
        <span>The last joined to the first</span>
      </label>
      {!d.closed && (
        <>
          <End label="Start" testId="loft-start" value={d.start} onChange={(start) => onChange({ start })} />
          <End label="End" testId="loft-end" value={d.end} onChange={(end) => onChange({ end })} />
          <Guides of={guides} d={d} test="loft" onChange={onChange} />
        </>
      )}
    </>
  )
}

export function SweepSkinBox({ d, sections, guides, onChange }: { d: SweepSkinFields; sections: readonly Named[]; guides: readonly Named[]; onChange: (patch: SweepSkinFields) => void }) {
  const stand = typeof d.stand === 'object' ? 'up' : (d.stand ?? 'square')
  return (
    <>
      <label className="field">
        <span>Stands</span>
        <select data-test="sweep-stand" value={stand} onChange={(e) => onChange({ stand: e.target.value === 'up' ? { up: [0, 0, 1] } : e.target.value === 'parallel' ? 'parallel' : undefined })}>
          <option value="square">Square to the path</option>
          <option value="up">Square, one side towards Z</option>
          <option value="parallel">Its own way all along</option>
        </select>
      </label>
      <Num label="Twist" testId="sweep-twist" slot="twistDeg" value={d.twistDeg ?? 0} nominal="angle" unit="°" onCommit={(v) => onChange({ twistDeg: v || undefined })} hint="Turned evenly by this much from the start of the path to its end" />
      <Ticks label="Becomes" testId="sweep-sections" of={sections} picked={d.sections ?? []} onChange={(ids) => onChange({ sections: ids })}>
        <InfoDot title="More sections">
          <p>Further profiles, each sketched square to the path where it lies: the section goes from one into the next along the path.</p>
        </InfoDot>
      </Ticks>
      <Guides of={guides} d={d} test="sweep" onChange={onChange} />
    </>
  )
}
