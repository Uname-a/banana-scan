// SPDX-License-Identifier: AGPL-3.0-only
// The Patch network's box: how to place patches and change them, the tool
// a click on the scan is, the patch being placed, Fill all, Suggest
// creases (PN12), the editor's own undo, the status line, a row per patch
// — RMS, worst point, net — with the picked patch's strips to set and its
// Delete, the regions refused and why, and the fit's settings (PN10).
// What it shows of the report is the last one built, kept while the next
// is (useNetworkReport).

import { useState } from 'react'
import { useLength } from '../../../src/app/useUnits'
import { sceneOf } from '../../../src/commands/host'
import { fmtLen, type DisplayUnits } from '../../../src/core/units'
import { InfoDot } from '../../../src/ui/InfoDot'
import { NumberInput } from '../../../src/ui/NumberField'
import type { NetworkReport } from '../core/networkBody'
import { DEFAULT_TOLERANCE, SPANS_MAX, SPANS_MIN } from '../core/networkCurve'
import { acceptCreases, addSeeds, redoNetwork, removeReportedPatch, removeSeed, setNetworkFit, setSide, setStripSpans, setSuggested, undoNetwork } from '../state/reNetworkDraft'
import { isWhole } from '../core/evenPiece'
import { networkLayerIf } from '../viewer/networkLayer'
import type { FaceInfo } from '../core/build'
import type { EdgeRef } from '../core/features'
import { TimeUp } from '../core/timeLimit'
import { describeFaceIn, matchEdge, matchTolerance } from '../core/topo'
import { BUILD_LIMIT_MS, reverseSession } from '../app/reSession'
import { useNetworkReport, useNetworkReportCurrent } from '../app/useNetworkLayer'
import { bodyWords, isWholePart } from '../core/bodyCheck'
import { type FeatureDraft, useReverse } from '../state/reStore'
import { Num } from './featureFields'

/** The time the layout by the creases has, the button held down meanwhile;
 *  an even net takes seconds here, and is laid out by the kernel. */
const CREASES_MS = BUILD_LIMIT_MS / 2

type NetworkDraftOpen = Extract<FeatureDraft, { kind: 'network' }>

/** The status line: patches, regions closed but not filled, the worst
 *  angle across a tangent curve and the worst gap — or what there is yet.
 *  The gap is in micrometres, or in inches when they are shown; the
 *  command that reads this line gives no units and has micrometres. */
export function networkStatus(report: NetworkReport | undefined, d: NetworkDraftOpen, units: DisplayUnits = 'mm'): string {
  // Nothing yet: the hint under the box says how to start, and the patch
  // being placed says the rest.
  if (!report) return d.curves.length === 0 ? (d.placing ? '' : 'No patches yet.') : `${d.curves.length} curve${d.curves.length === 1 ? '' : 's'} · building…`
  const n = report.patches.length
  const open = report.unfilled.length
  const refused = report.cells.filter((c) => 'refused' in c).length
  const parts = [`${n} patch${n === 1 ? '' : 'es'}`]
  if (open > 0) parts.push(`${open} open cell${open === 1 ? '' : 's'}`)
  if (refused > 0) parts.push(`${refused} refused`)
  if (n > 0) {
    parts.push(`worst edge ${report.worstAngle.toFixed(report.worstAngle < 1 ? 2 : 1)}°`)
    parts.push(`worst gap ${units === 'in' ? fmtLen(report.worstGap, units, 4) : `${(report.worstGap * 1000).toFixed(report.worstGap < 0.01 ? 1 : 0)} µm`}`)
    // A corner of three, five or six patches is held near tangent, not
    // tangent: its worst angle stands beside the edges'.
    if (report.corners.length > 0) parts.push(`worst corner ${Math.max(...report.corners.map((c) => c.angle)).toFixed(1)}°`)
    // Closed is not yet the part: a pin the patches went past, a side the
    // scan does not show (networkWarnings says which).
    if (report.closed) parts.push(!report.check || isWholePart(report.check) ? 'closed — a solid' : 'closed, but not the part as scanned')
  }
  return parts.join(' · ')
}

/** What is wrong with the body beside the scan, a sentence each. */
export function networkWarnings(report: NetworkReport | undefined, units: DisplayUnits = 'mm'): string[] {
  if (!report?.check) return []
  return bodyWords(report.check, report.patches.length, {
    len: (mm) => fmtLen(mm, units, mm < 0.1 ? 3 : 2),
    at: (p) => p.map((x) => fmtLen(x, units, 1, { bare: true })).join(', '),
  })
}

/** The strip a curve is in, by the report. */
function stripOf(report: NetworkReport | undefined, curve: number | undefined) {
  if (!report || curve === undefined) return null
  return report.strips.find((s) => s.curves.includes(curve)) ?? null
}

export function NetworkFields({ d }: { d: NetworkDraftOpen }) {
  const report = useNetworkReport() ?? undefined
  // The last report's patch numbers, while a later change builds, are not
  // this draft's: what acts on them waits for the build.
  const current = useNetworkReportCurrent()
  const len = useLength()
  const edit = (change: (x: NetworkDraftOpen) => NetworkDraftOpen) => useReverse.getState().editNetwork(change)
  const picked = d.picked !== null && report ? report.patches[d.picked] : undefined
  const refused = (report?.cells ?? []).map((c, i) => ({ c, i })).filter(({ c }) => 'refused' in c)
  const [finding, setFinding] = useState(false)
  const suggest = () => {
    setFinding(true)
    // A moment for the button to say so: the search holds the page while
    // it runs.
    setTimeout(() => {
      try {
        networkLayerIf(sceneOf())?.suggest()
      } finally {
        setFinding(false)
      }
    }, 30)
  }
  const [laying, setLaying] = useState(false)
  const [laid, setLaid] = useState<string | null>(null)
  const even = d.region?.laid && 'even' in d.region.laid ? d.region.laid : null
  const [mode, setMode] = useState<'mechanical' | 'organic'>(even?.even ?? 'mechanical')
  const [count, setCount] = useState<number | null>(even?.patches ?? null)
  /** The even network taken, said; null where there is none to take. */
  const layEven = (only: 'whole' | 'any', why?: string): string | null => {
    const layer = networkLayerIf(sceneOf())
    const p = layer?.evenPiece({ even: mode, ...(count !== null ? { patches: count } : {}) })
    if (!layer || !p) return null
    if (typeof p === 'string') return only === 'any' ? p : null
    if (only === 'whole' && !isWhole(p)) return null
    layer.takeEven(p)
    const said = [
      `An even net over the whole scan${mode === 'mechanical' ? ', its sharp edges kept' : ''}${why ? ` — ${why}` : ''}`,
      ...(p.filled >= 0.005 ? [`${Math.round(p.filled * 100)} % of it closes over what the scan does not show`] : []),
      ...(p.left >= 0.005 ? [`${Math.round(p.left * 100)} % of the scan, in pieces apart, is left out`] : []),
    ]
    return `${said.join('; ')}. Building it takes up to some minutes.`
  }
  const layOut = () => {
    if (d.curves.length > 0 && !window.confirm('Auto layout puts its own network in place of the curves drawn. Undo brings them back. Go on?')) return
    setLaying(true)
    setTimeout(() => {
      try {
        if (mode === 'organic') {
          setLaid(layEven('any'))
          return
        }
        const asked = count !== null ? layEven('whole') : null
        if (asked) {
          setLaid(asked)
          return
        }
        // What the creases leave out, or a net of its own closes: the even
        // one, of a scan of a whole part.
        const got: { instead: string | null } = { instead: null }
        const l = networkLayerIf(sceneOf())?.autoLayout(CREASES_MS, (x) => {
          const lost = x.left.length + x.buildRefused
          if (lost > 0) got.instead = layEven('whole', `laid out by its creases ${lost} region${lost === 1 ? '' : 's'} would be left out`)
          return got.instead === null
        })
        if (got.instead === null && l && l.cells.length === 0) got.instead = layEven('whole', 'no region between its creases came out a cell')
        if (got.instead !== null) setLaid(got.instead)
        else if (!l) setLaid(null)
        else if (l.cells.length === 0) setLaid(`Auto layout made no cell: ${l.left[0]?.why ?? 'no region of the scan came out one'}.`)
        else {
          const parts = [`${l.creases} crease${l.creases === 1 ? '' : 's'}`, `${l.cuts} curve${l.cuts === 1 ? '' : 's'} across`, `${l.made.length} cell${l.made.length === 1 ? '' : 's'}`, `${l.patches} patch${l.patches === 1 ? '' : 'es'}`]
          setLaid(`Laid out: ${parts.join(', ')}${l.left.length > 0 ? ` — ${l.left.length} region${l.left.length === 1 ? '' : 's'} left out: ${l.left[0].why}` : ''}.`)
        }
      } catch (e) {
        if (!(e instanceof TimeUp)) throw e
        // Out of time by the creases, an even net may still do.
        const even = mode === 'mechanical' ? layEven('whole', `laid out by its creases it was still not done after ${e.limitMs / 60_000} minutes`) : null
        setLaid(even ?? `Auto layout did not finish in ${e.limitMs / 60_000} minutes and was stopped; the curves drawn are as they were. Reduce the scan, or lay the network out by hand.`)
      } finally {
        setLaying(false)
      }
    }, 30)
  }
  const stripField = (label: string, curve: number | undefined, testId: string) => {
    const strip = stripOf(report, curve)
    if (!strip) return null
    return (
      <div className="field" key={testId}>
        <span>{label}</span>
        <span className="unitfield">
          <label className="checkrow" title="The strip's span count chosen by the fit: 4, and more only where a patch on it misses the scan by more than the tolerance beyond its noise, while that helps — up to 20">
            <input type="checkbox" data-test={`${testId}-auto`} checked={strip.auto} onChange={(e) => edit((x) => setStripSpans(x, strip.curves, e.target.checked ? null : strip.spans))} />
            <span>Auto</span>
          </label>
          <NumberInput
            data-test={testId}
            min={SPANS_MIN}
            max={SPANS_MAX}
            value={strip.spans}
            disabled={strip.auto}
            onCommit={(typed) => {
              if (typed === null) return
              const v = Math.max(SPANS_MIN, Math.min(SPANS_MAX, Math.round(typed)))
              if (v !== strip.spans) edit((x) => setStripSpans(x, strip.curves, v))
            }}
            style={{ width: 52 }}
          />
          <span>spans</span>
        </span>
      </div>
    )
  }
  return (
    <>
      <div className="field">
        <span>
          Click to
          <InfoDot title="Placing patches">
            <p>
              <b>Draw</b>: click the corners of a patch one after the other — on the scan, or on a corner, an
              edge or a point already there, to join the patches. The sides follow the scan between them, and
              the patch shows shaded as you go. Click the first corner again, press Enter, double-click or
              click the middle button to close it: it is fitted at once. Four corners make a patch as it is;
              three, five or six are split from a centre into four-sided ones (drag its square; Delete puts it
              back in the middle). Backspace takes the last corner back, Esc lets the patch go; Enter with two
              corners makes a line. Drag an outer edge of a patch across the scan to make the next patch beside
              it; its new corners snap to corners near them.
            </p>
            <p>
              <b>Changing a patch</b>: drag a corner or a point to move it; drag an edge two patches share to
              bend it, a point put in where you pressed. Shift-click an edge puts a point in — on an outer edge,
              whose drag makes the next patch, drag that point. Click a patch to pick it: its spans come up below, and Delete (or Delete patch) takes it
              out with the edges no other patch has. Delete takes the point, corner or edge under the cursor
              out; C makes the edge under it a crease — a fold or a parting line the patches meet at an angle
              on; the wheel over an edge sets its strip's spans. Click a body's edge to run an edge along it.
            </p>
            <p>
              <b>Fill</b>: click inside a region the edges close to fill it, or on a patch to pick it;
              Ctrl-click a patch to empty it. Fill all fills every closed region. The curvature colouring on the
              scan shows where the creases and the bends are.
            </p>
            <p>
              <b>Suggest creases</b> finds the scan's sharp edges and folds — not its rounds — and draws them
              dashed: click one to take it as a crease curve, or Accept all. Two taken that meet share a
              node there.
            </p>
            <p>
              <b>Auto layout</b> lays the whole network out by itself: the scan's creases as crease curves, and
              the regions between them cut into cells by curves that follow the part — a side wall between two
              rims down the middles of its rounds, a part with no crease as a box round it. The patches meet
              tangent across those curves, not curvature-continuous. A region it cannot lay out (an open edge
              of the scan, three loops round one face) is left out and said why. It takes the place of what is
              drawn; Undo brings that back.
            </p>
            <p>
              <b>Mechanical</b> keeps the scan's sharp edges. Of a scan of a whole part it always closes: where
              the creases leave a region out, an even net of patches with the edges kept is laid over the whole
              scan instead, holes closed. <b>Organic</b> lays that net with no edges, for a shape without any.
              Patches says about how many, once Auto is off. Such a net has no curves to drag, and none of its patches goes alone: draw on it and
              your own take its place.
            </p>
          </InfoDot>
        </span>
        <span className="toolrow" data-test="network-tool">
          {(['draw', 'fill'] as const).map((t) => (
            <button key={t} data-test={`network-tool-${t}`} className={d.tool === t ? 'on' : ''} onClick={() => edit((x) => ({ ...x, tool: t, placing: t === 'fill' ? null : x.placing }))}>
              {t === 'draw' ? 'Draw' : 'Fill'}
            </button>
          ))}
        </span>
      </div>
      <div className="toolrow">
        <button data-test="network-fill-all" disabled={!report || report.unfilled.length === 0} title="Fill every region the curves close with a patch" onClick={() => report && edit((x) => addSeeds(x, report.unfilled.map((u) => u.seed)))}>
          Fill all{report && report.unfilled.length > 0 ? ` (${report.unfilled.length})` : ''}
        </button>
        <button data-test="network-suggest" disabled={finding} title="Find the scan's sharp edges and folds, to take as crease curves" onClick={suggest}>
          {finding ? 'Finding creases…' : 'Suggest creases'}
        </button>
        <button data-test="network-auto" disabled={laying} title={mode === 'organic' ? 'Lay an even net of patches over the whole scan, with no creases' : "Lay the network out by itself: the scan's creases, and the regions between them cut into cells along the part"} onClick={layOut}>
          {laying ? 'Laying out…' : 'Auto layout'}
        </button>
        <button data-test="network-undo" disabled={d.history.length === 0} title="Undo the last edit of the network (Ctrl+Z)" onClick={() => edit(undoNetwork)}>
          Undo
        </button>
        <button data-test="network-redo" disabled={d.future.length === 0} title="Redo (Ctrl+Y)" onClick={() => edit(redoNetwork)}>
          Redo
        </button>
      </div>
      <div className="field">
        <span>Auto layout</span>
        <span className="toolrow" data-test="network-mode">
          {(['mechanical', 'organic'] as const).map((m) => (
            <button key={m} data-test={`network-mode-${m}`} className={mode === m ? 'on' : ''} title={m === 'mechanical' ? "Keeps the scan's sharp edges" : 'No sharp edges: an even net over the whole scan'} onClick={() => setMode(m)}>
              {m === 'mechanical' ? 'Mechanical' : 'Organic'}
            </button>
          ))}
        </span>
      </div>
      <div className="field">
        <span>Patches</span>
        <span className="unitfield">
          <label className="checkrow" title="By how the scan bends, some 400 at most">
            <input type="checkbox" data-test="network-count-auto" checked={count === null} onChange={(e) => setCount(e.target.checked ? null : 200)} />
            <span>Auto</span>
          </label>
          {count !== null && (
            <>
              <input type="range" min={50} max={1000} step={10} value={count} data-test="network-count" aria-label="Patches" title="About how many patches an even net has: more follow the scan closer and take longer" onChange={(e) => setCount(Number(e.target.value))} />
              <span data-test="network-count-value">{count}</span>
            </>
          )}
        </span>
      </div>
      {d.suggested && (
        <p className="hint" data-test="network-suggested">
          {d.suggested.length === 0 ? 'No creases found on the scan.' : `${d.suggested.length} crease${d.suggested.length === 1 ? '' : 's'} suggested, dashed — click one to take it.`}{' '}
          {d.suggested.length > 0 && (
            <button className="chip" data-test="network-accept-all" title="Take every crease suggested as a crease curve" onClick={() => edit((x) => acceptCreases(x, (x.suggested ?? []).map((_, i) => i)))}>
              Accept all
            </button>
          )}{' '}
          <button className="chip" data-test="network-suggest-dismiss" title="Put the suggestions away" onClick={() => edit((x) => setSuggested(x, null))}>
            Dismiss
          </button>
        </p>
      )}
      {laid && (
        <p className="hint" data-test="network-laid">
          {laid}{' '}
          <button className="chip" title="Put this away" onClick={() => setLaid(null)}>
            Dismiss
          </button>
        </p>
      )}
      {d.placing && (
        <p className="hint" data-test="network-placing">
          {d.placing.corners.length} corner{d.placing.corners.length === 1 ? '' : 's'} —{' '}
          {d.placing.corners.length >= 3
            ? 'click the first corner, press Enter, double-click or middle-click to close the patch;'
            : d.placing.corners.length === 2
              ? 'one more for a patch, or Enter for a line;'
              : 'click the next corner;'}{' '}
          Backspace takes the last back, Esc lets it go.
        </p>
      )}
      {networkStatus(report, d, len.units) !== '' && (
        <p className="hint" data-test="network-status">
          {networkStatus(report, d, len.units)}
        </p>
      )}
      {networkWarnings(report, len.units).map((w) => (
        <p key={w} className="hint warn" data-test="network-warning">
          ⚠ {w}
        </p>
      ))}
      {!d.placing && d.tool === 'draw' && !d.region?.laid && report && report.patches.length > 0 && (
        <p className="hint" data-test="network-editing">
          Drag a corner or an edge to change a patch; click a patch to pick it.
        </p>
      )}
      {report && report.patches.length > 0 && (
        <div className="checklist" data-test="network-patches">
          {report.patches.map((p, i) => (
            <button key={i} data-test={`network-patch-${i}`} disabled={!current} className={'netpatch' + (d.picked === i ? ' on' : '')} title={`Off the scan beyond its noise: ${len.fmt(p.misfit, 3)} (the tolerance ${len.fmt(d.fit.tolerance ?? DEFAULT_TOLERANCE, 3, { bare: true })}). The patch's worst points: ${p.worst.map((w) => `${len.fmt(w.off, 3, { signed: true })} at (${w.at.map((x) => len.fmt(x, 1, { bare: true })).join(', ')})`).join('; ')}`} onClick={() => edit((x) => ({ ...x, picked: x.picked === i ? null : i }))}>
              Patch {i + 1} · σ {len.fmt(p.rms, 3, { bare: true })} · worst {len.fmt(p.max, 3)} · {p.net.u} × {p.net.v}
            </button>
          ))}
        </div>
      )}
      {picked && report && d.picked !== null && (
        <>
          {stripField('Spans along', picked.sides[0]?.[0], 'network-spans-u')}
          {stripField('Spans across', picked.sides[1]?.[0], 'network-spans-v')}
          <div className="toolrow">
            <button data-test="network-delete-patch" disabled={!current || d.region?.laid !== undefined} title={d.region?.laid ? 'This network is laid out by itself, all its patches at once: none can be taken out alone. Lay it out again with another count of patches, or remove the network' : current ? 'Take the patch out, with the edges no other patch has (Delete)' : 'Wait for the build: the patches are numbered as they were before your last change'} onClick={() => edit((x) => removeReportedPatch(x, report, d.picked!))}>
              Delete patch {d.picked + 1}
            </button>
          </div>
        </>
      )}
      {refused.length > 0 && (
        <div className="checklist" data-test="network-refused">
          {refused.map(({ c, i }) => (
            <p key={i} className="hint warn">
              ⚠ Region at ({c.seed.map((x) => len.fmt(x, 1, { bare: true })).join(', ')}): {'refused' in c ? c.refused : ''}{' '}
              <button className="chip" data-test={`network-unfill-${i}`} title="Empty the region: take its seed away" onClick={() => edit((x) => removeSeed(x, i))}>
                ×
              </button>
            </p>
          ))}
        </div>
      )}
      <BodySides d={d} />
      <Num label="Smoothness" unit="" testId="network-smooth" value={d.fit.smoothness} onCommit={(v) => edit((x) => setNetworkFit(x, { smoothness: Math.max(0, Math.abs(v)) }))} hint="How hard the patches and their edges are held fair against the scan: 0 follows it exactly, 0.001 fairs its noise, 0.1 smooths well over it, from 1 detail goes" />
      <Num label="Tolerance" testId="network-tolerance" value={d.fit.tolerance ?? DEFAULT_TOLERANCE} onCommit={(v) => edit((x) => setNetworkFit(x, { tolerance: Math.max(0, Math.abs(v)) }))} hint="How far a patch may stray from the scan beyond its noise before Auto gives its strips more spans: they start at 4 and get more only where a patch misses by more than this, and only while that helps. Fewer spans are smoother" />
      <label className="checkrow" title="Fit again without the points past three sigmas of the first fit — a rib or a stray edge caught in a cell">
        <input type="checkbox" data-test="network-robust" checked={d.fit.robust === true} onChange={(e) => edit((x) => setNetworkFit(x, { robust: e.target.checked }))} />
        <span>Leave out stray points</span>
      </label>
    </>
  )
}

/** The faces beside a body's edge, as the body was last built: the edge
 *  found by its fingerprint, its two faces with theirs. */
function facesBeside(body: number, edge: EdgeRef): FaceInfo[] {
  const topology = reverseSession()?.topologies.get(body)
  if (!topology) return []
  const diagonal = Math.max(1, ...topology.faces.map((f) => Math.hypot(...f.fingerprint.centroid)))
  const i = matchEdge(edge, topology.edges.map((e) => e.fingerprint), matchTolerance(diagonal))
  if (i === null) return []
  return topology.edges[i].faces.flatMap((h) => topology.faces.filter((f) => f.hash === h))
}

/** The curves along a body's edge (PN11), a row each: the patch beside it
 *  meeting the body's face on its edge (Contact), or tangent to the face
 *  too — and which of the edge's two faces. */
function BodySides({ d }: { d: NetworkDraftOpen }) {
  const bodies = useReverse((s) => s.bodies)
  const describeFace = describeFaceIn(useLength().units)
  const report = useNetworkReport() ?? undefined
  const along = d.curves.filter((c) => c.along)
  if (along.length === 0) return null
  const edit = (change: (x: NetworkDraftOpen) => NetworkDraftOpen) => useReverse.getState().editNetwork(change)
  return (
    <div className="checklist" data-test="network-bodies">
      {along.map((c) => {
        const body = c.along!.body
        const faces = facesBeside(body, c.along!.edge)
        const reading = report?.bodies.find((b) => b.curve === c.id)
        const value = c.side ? `${c.side.mode}|${faces.findIndex((f) => f.fingerprint.centroid.join() === c.side!.face.centroid.join())}` : 'none'
        return (
          <label key={c.id} className="field" title="How the patch beside this curve meets the body: on the body's edge (Contact), or tangent to one of the edge's two faces as well">
            <span>
              Along {bodies.find((b) => b.id === body)?.name ?? `body ${body}`}
              {reading ? ` · ${reading.angle.toFixed(2)}°` : ''}
            </span>
            <select
              data-test={`network-side-${c.id}`}
              value={value}
              onChange={(e) => {
                const [mode, at] = e.target.value.split('|')
                const face = faces[Number(at)] ?? faces[0]
                edit((x) => setSide(x, c.id, mode === 'none' || !face ? null : { body, face: face.fingerprint, mode: mode as 'contact' | 'tangent' }))
              }}
            >
              <option value="none">On the edge, no face</option>
              {faces.map((f, i) => (
                <option key={`c${i}`} value={`contact|${i}`}>
                  Contact — {describeFace(f.fingerprint)}
                </option>
              ))}
              {faces.map((f, i) => (
                <option key={`t${i}`} value={`tangent|${i}`}>
                  Tangent to {describeFace(f.fingerprint)}
                </option>
              ))}
            </select>
          </label>
        )
      })}
    </div>
  )
}
