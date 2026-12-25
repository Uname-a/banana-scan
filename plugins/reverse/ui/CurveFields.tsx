// SPDX-License-Identifier: AGPL-3.0-only
// The Curve box's own fields: where the curve comes from, what is clicked
// for it, and how near the scan the last one built runs.

import { useLength } from '../../../src/app/useUnits'
import { InfoDot } from '../../../src/ui/InfoDot'
import type { BuiltCurve } from '../core/curveBuild'
import type { CurveFeature, CurveSource, SketchFeature } from '../core/features'
import { emptySource, nextClick, spotRemoved } from '../state/reCurveDraft'
import { useReverse } from '../state/reStore'
import { Num } from './featureFields'
import { PlaneSelect } from './PlaneSelect'

const WAYS: { by: CurveSource['by']; label: string }[] = [
  { by: 'points', label: 'Through points' },
  { by: 'crease', label: 'Along a sharp edge' },
  { by: 'rim', label: 'Round a face’s rim' },
  { by: 'meet', label: 'Where two faces would meet' },
  { by: 'project', label: 'A sketch dropped on the scan' },
  { by: 'tube', label: 'Down a tube’s middle' },
  { by: 'offset', label: 'Beside another curve' },
]

export function CurveFields({ source: s, smooth, sketches, curves, curve, onChange, onSmooth }: { source: CurveSource; smooth: boolean; sketches: readonly SketchFeature[]; curves: readonly CurveFeature[]; curve: BuiltCurve | undefined; onChange: (s: CurveSource) => void; onSmooth: (on: boolean) => void }) {
  const len = useLength()
  const set = (by: CurveSource['by']) => {
    // The points clicked stay where the next way takes them too.
    const next = emptySource(by, { sketch: sketches[sketches.length - 1]?.id, curve: curves[curves.length - 1]?.id })
    useReverse.getState().setFeatureDraft({ exprs: undefined })
    onChange(s.by === 'points' && next.by === 'crease' ? { ...next, points: s.points } : s.by === 'crease' && next.by === 'points' ? { ...next, points: s.points } : next)
  }
  const check = (label: string, testId: string, on: boolean, to: (on: boolean) => void, hint: string) => (
    <label className="checkrow">
      <input type="checkbox" data-test={testId} checked={on} onChange={(e) => to(e.target.checked)} />
      <span>
        {label}
        <InfoDot title={label}>
          <p>{hint}</p>
        </InfoDot>
      </span>
    </label>
  )
  const pickOf = (label: string, testId: string, value: number, of: readonly { id: number; name: string }[], to: (id: number) => void) => (
    <label className="field">
      <span>{label}</span>
      <select data-test={testId} value={value || ''} onChange={(e) => to(Number(e.target.value))}>
        <option value="">Select…</option>
        {of.map((x) => (
          <option key={x.id} value={x.id}>
            {x.name}
          </option>
        ))}
      </select>
    </label>
  )
  const next = nextClick(s)
  return (
    <>
      <label className="field">
        <span>Curve</span>
        <select data-test="curve-by" value={s.by} onChange={(e) => set(e.target.value as CurveSource['by'])}>
          {WAYS.filter((w) => w.by === s.by || ((w.by !== 'project' || sketches.length > 0) && (w.by !== 'offset' || curves.length > 0))).map((w) => (
            <option key={w.by} value={w.by}>
              {w.label}
            </option>
          ))}
        </select>
      </label>
      {s.by === 'points' && (
        <>
          <label className="field">
            <span>Points lie</span>
            <select data-test="curve-on" value={typeof s.on === 'number' ? 'body' : s.on} onChange={(e) => onChange({ ...s, on: e.target.value as 'scan' | 'middle' | 'free' })}>
              <option value="scan">On the scan</option>
              <option value="middle">In the middle of the tube clicked</option>
              <option value="free">Where they are</option>
              {typeof s.on === 'number' && <option value="body">On a body</option>}
            </select>
          </label>
          {s.on !== 'free' && check(s.on === 'middle' ? 'Follow the tube between them' : 'Follow the surface between them', 'curve-follow', s.follow === true, (follow) => onChange({ ...s, follow }), 'Off, the curve is the smooth one through the points; on, it is held to the scan between them too.')}
          {check('Closed', 'curve-closed', s.closed === true, (closed) => onChange({ ...s, closed }), 'From the last point back to the first, smoothly.')}
        </>
      )}
      {(s.by === 'points' || s.by === 'crease') && s.points.length > 0 && (
        <div className="toolrow">
          <button data-test="curve-drop-last" onClick={() => onChange(spotRemoved(s, s.points.length - 1))}>
            Take the last point back
          </button>
        </div>
      )}
      {s.by === 'rim' && check('The scan’s open edge there', 'curve-open-rim', s.open === true, (open) => onChange({ ...s, open }), 'The edge where the scan ends, nearest the click, rather than the rim of the face clicked.')}
      {s.by === 'meet' &&
        s.sides.map((side, i) => (
          <label className="field" key={i}>
            <span>{i === 0 ? 'One side' : 'The other'}</span>
            <PlaneSelect value={'plane' in side ? side.plane : null} testId={`curve-side-${i + 1}`} placeholder={'body' in side ? 'A body’s face' : 'at' in side && Number.isNaN(side.at[0]) ? 'Click a face, or choose…' : 'The face clicked'} onChange={(plane) => onChange({ ...s, sides: s.sides.map((x, k) => (k === i ? { plane } : x)) as typeof s.sides })} />
          </label>
        ))}
      {s.by === 'project' && (
        <>
          {pickOf('Sketch', 'curve-sketch', s.sketchId, sketches, (sketchId) => onChange({ ...s, sketchId }))}
          <label className="field">
            <span>Dropped</span>
            <select data-test="curve-way" value={s.way ?? 'both'} onChange={(e) => onChange({ ...s, way: e.target.value as 'both' | 'along' | 'against' })}>
              <option value="both">To the nearest side</option>
              <option value="along">Along the plane’s normal</option>
              <option value="against">Against the plane’s normal</option>
            </select>
          </label>
        </>
      )}
      {s.by === 'offset' && (
        <>
          {pickOf('Beside', 'curve-of', s.curve, curves, (curve) => onChange({ ...s, curve }))}
          <Num label="Distance" testId="curve-distance" slot="source.distance" value={s.distance} nominal="length" onCommit={(distance) => onChange({ ...s, distance })} hint="Along the surface, to the curve's left seen from outside; below zero, to its right" />
          <p className="hint" data-test="curve-offset-corners">A corner stays a corner: outside, its two sides run on to where they meet; inside, they are cut back to where they cross. A very sharp one is rounded outside.</p>
        </>
      )}
      {s.by === 'tube' && check('Both ways', 'curve-both', s.both === true, (both) => onChange({ ...s, both }), 'Followed from where it was clicked to both its ends, or only the way the second click lies.')}
      {s.by === 'tube' && check('On to its end', 'curve-to-end', s.toEnd === true, (toEnd) => onChange({ ...s, toEnd }), 'Carried on to the tube’s end wall, or an open pipe’s rim; else it stops at the last whole cut, a little short of it.')}
      {s.by === 'tube' && check('Through changes of size', 'curve-through-sizes', s.throughSizes === true, (throughSizes) => onChange({ ...s, throughSizes }), 'Followed on where the tube grows wider or narrower; else it stops there.')}
      {check('One smooth curve', 'curve-smooth', smooth, onSmooth, 'No corner in it, and no straight or round stretch read into it: what a sweep of any section can follow.')}
      {next && (
        <p className="hint" data-test="curve-next">
          {next}
        </p>
      )}
      {!next && (s.by === 'points' || s.by === 'crease') && <p className="hint">Click for another point, drag one along the scan, or Ctrl-click one to take it out.</p>}
      {!next && s.by === 'meet' && <p className="hint">Click again to put the last one elsewhere, or drag either point.</p>}
      {curve && (
        <p className="hint" data-test="curve-reading">
          {len.fmt(curve.length, 2)} long{curve.closed ? ', closed' : ''}
          {curve.size !== undefined ? ` · in a tube Ø ${len.fmt(curve.size, 2)}` : ''}
          {curve.off ? ` · off the scan ${len.fmt(curve.off.rms, 3)} rms, ${len.fmt(curve.off.max, 3)} at most` : ` · held to ${len.fmt(curve.fit.max, 3)}`}
        </p>
      )}
    </>
  )
}
