// SPDX-License-Identifier: AGPL-3.0-only
// i18n-ok-file: English from before the workspace had a word list (../words), to be moved there.
// The Capture half's cards, in the order the work goes: mark the textured
// surface and lift its relief off the base surface; keep the part of it
// wanted (the crop, on the flat view beside the part); find its repeat;
// clean it; make the tile; and keep it in the library.

import { useLength } from '../../../src/app/useUnits'
import { useStore } from '../../../src/state/store'
import { InfoDot } from '../../../src/ui/InfoDot'
import { MarkTools } from '../../../src/ui/MarkTools'
import { NumberField } from '../../../src/ui/NumberField'
import type { BaseChoice } from '../core/baseSurface'
import type { TileMode } from '../core/finish'
import { describeWarnings } from '../app/captureActions'
import { useCapture, type Cleanup } from '../state/captureStore'
import { useTexture } from '../state/textureStore'

const BASES: { id: BaseChoice; label: string; title: string }[] = [
  { id: 'auto', label: 'Auto', title: 'The simplest surface that holds the region: plane, curve, cylinder or cone, else follow it' },
  { id: 'plane', label: 'Plane', title: 'The texture stands on a flat face' },
  { id: 'curved', label: 'Curved', title: 'The texture stands on a gently curved face' },
  { id: 'cylinder', label: 'Cylinder', title: 'Round a cylinder — a knurled grip, a bore: unrolled flat' },
  { id: 'cone', label: 'Cone', title: 'Round a cone — a tapered grip: unrolled flat' },
  { id: 'follow', label: 'Follow', title: 'A freeform part: everything wider than the texture is shape' },
]

const MODES: { id: TileMode; label: string; title: string }[] = [
  { id: 'repeat', label: 'Repeat', title: 'A regular texture: every repeat in the crop stacked into one tile' },
  { id: 'quilt', label: 'Quilt', title: 'An irregular texture: the crop with its edges closed on themselves' },
  { id: 'none', label: 'As is', title: 'The crop as it is, not tiling' },
]

const DENOISE: { id: Cleanup['denoise']; label: string }[] = [
  { id: 'none', label: 'None' },
  { id: 'gaussian', label: 'Smooth' },
  { id: 'median', label: 'Median' },
  { id: 'bilateral', label: 'Edges kept' },
]

export function CaptureCard({ onLift, onFindRepeat, onMake, onKeep, onClearMark }: { onLift: () => void; onFindRepeat: () => void; onMake: () => void; onKeep: () => void; onClearMark: () => void }) {
  const len = useLength()
  const c = useCapture()
  const vertexCount = useStore((s) => s.vertexCount)
  const scanBusy = useStore((s) => s.busy)
  const running = useTexture((s) => s.running)
  const busy = scanBusy || running !== null
  const hasScan = vertexCount > 0
  const r = c.relief
  const f = c.finished
  const said = r ? describeWarnings(r.warnings, (mm) => len.fmt(mm, 3)) : []

  return (
    <>
      <div className="group" data-test="texture-lift">
        <div className="sec-head">
          Lift
          <InfoDot title="Lifting a texture off a scan">
            <p>
              Mark the textured surface with the brush, window or lasso, then <b>Lift</b>. The shape under
              the texture — the base — is taken away and what is left is the texture, read on a square
              grid as heights. <b>Auto</b> picks the simplest base that holds; a knurled grip is unrolled
              off its cylinder.
            </p>
          </InfoDot>
        </div>
        {hasScan ? <MarkTools escapeNote="Esc puts the tools away" onClear={onClearMark} /> : <p className="hint">Open a scan of a textured surface first.</p>}
        <div className="moderow" role="radiogroup" aria-label="Base surface">
          {BASES.map((b) => (
            <button key={b.id} role="radio" aria-checked={c.base === b.id} className={c.base === b.id ? 'on' : undefined} title={b.title} disabled={busy} onClick={() => c.setBase(b.id)}>
              {b.label}
            </button>
          ))}
        </div>
        <NumberField
          label="Cell"
          value={c.cell ?? 0}
          step={0.01}
          min={0}
          kind="length"
          disabled={busy}
          onCommit={(v) => c.setCell(v > 0 ? v : null)}
          hint="The grid's spacing; 0 takes half the scan's edge length."
        />
        <div className="toolrow">
          <button className="primary" disabled={busy || !hasScan} onClick={onLift} data-test="texture-lift-run">
            Lift
          </button>
        </div>
        {r && (
          <p className="hint" data-test="texture-lift-readout">
            Base: {r.base.kind}. Depth {len.fmt(r.depth, 3)}, scatter {len.fmt(r.noise, 3)}; {r.field.cols} × {r.field.rows} cells of {len.fmt(r.field.cell, 3)}.
          </p>
        )}
        {said.length > 0 && (
          <ul className="hint warn texture-findings" role="status">
            {said.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ul>
        )}
      </div>

      {r && (
        <div className="group" data-test="texture-tile">
          <div className="sec-head">
            Tile
            <InfoDot title="Making the tile">
              <p>
                Drag the rectangle on the flat view to keep the part of the texture you want; its corners
                size and turn it. <b>Find repeat</b> looks for the texture's lattice. <b>Repeat</b> stacks
                every repeat in the crop into one tile, averaging the scan's noise away; <b>Quilt</b> closes
                an irregular texture's edges on themselves so it tiles without a seam.
              </p>
            </InfoDot>
          </div>
          <div className="moderow" role="radiogroup" aria-label="Tile">
            {MODES.map((m) => (
              <button key={m.id} role="radio" aria-checked={c.mode === m.id} className={c.mode === m.id ? 'on' : undefined} title={m.title} disabled={busy} onClick={() => c.setMode(m.id)}>
                {m.label}
              </button>
            ))}
          </div>
          {c.mode === 'repeat' && (
            <div className="toolrow">
              <button disabled={busy} onClick={onFindRepeat}>
                Find repeat
              </button>
              {c.period && (
                <span className="hint">
                  {c.period.confidence >= 0.5
                    ? `Every ${len.fmt(Math.hypot(...c.period.a), 3)}${c.period.oneWay ? ', ribs' : ` and ${len.fmt(Math.hypot(...c.period.b), 3)}`}`
                    : 'No clear repeat'}
                </span>
              )}
            </div>
          )}
        </div>
      )}

      {r && (
        <div className="group" data-test="texture-clean">
          <div className="sec-head">
            Clean up
            <InfoDot title="Cleaning a texture">
              <p>
                <b>Level</b> takes out a tilt, or a bow too, left by the base. <b>Waviness</b> takes out every
                wave wider than it. <b>Spikes</b> clips the stray highest and lowest points. <b>Smooth</b>
                takes out noise finer than its width; <b>Edges kept</b> does so without rounding sharp
                steps. <b>Depth</b> sets the texture's peak to valley.
              </p>
            </InfoDot>
          </div>
          <div className="moderow" role="radiogroup" aria-label="Level">
            {([0, 1, 2] as const).map((o) => (
              <button key={o} role="radio" aria-checked={c.cleanup.level === o} className={c.cleanup.level === o ? 'on' : undefined} disabled={busy} onClick={() => c.setCleanup({ level: o })}>
                {o === 0 ? 'As lifted' : o === 1 ? 'Level tilt' : 'Level bow'}
              </button>
            ))}
          </div>
          <NumberField label="Waviness" value={c.cleanup.waviness} step={0.5} min={0} kind="length" disabled={busy} onCommit={(waviness) => c.setCleanup({ waviness })} hint="Waves wider than this are taken out; 0 keeps them." />
          <label className="checkrow">
            <input type="checkbox" checked={c.cleanup.spikes} onChange={(e) => c.setCleanup({ spikes: e.target.checked })} /> Clip spikes
          </label>
          <div className="moderow" role="radiogroup" aria-label="Denoise">
            {DENOISE.map((d) => (
              <button key={d.id} role="radio" aria-checked={c.cleanup.denoise === d.id} className={c.cleanup.denoise === d.id ? 'on' : undefined} disabled={busy} onClick={() => c.setCleanup({ denoise: d.id })}>
                {d.label}
              </button>
            ))}
          </div>
          {c.cleanup.denoise !== 'none' && (
            <NumberField label="Finer than" value={c.cleanup.denoiseWidth} step={0.05} min={0.001} kind="length" disabled={busy} onCommit={(denoiseWidth) => c.setCleanup({ denoiseWidth })} />
          )}
          <NumberField label="Depth" value={c.cleanup.depth} step={0.05} min={0} kind="length" disabled={busy} onCommit={(depth) => c.setCleanup({ depth })} hint="The texture's peak to valley; 0 keeps the depth it was scanned at." />
          <label className="checkrow">
            <input type="checkbox" checked={c.cleanup.invert} onChange={(e) => c.setCleanup({ invert: e.target.checked })} /> Upside down
          </label>
          <div className="toolrow">
            <button className="primary" disabled={busy} onClick={onMake} data-test="texture-make-tile">
              Make tile
            </button>
          </div>
        </div>
      )}

      {f && (
        <div className="group" data-test="texture-keep">
          <div className="sec-head">Keep</div>
          <p className="hint" data-test="texture-tile-readout">
            Tile {len.fmt(f.field.cols * f.field.cell, 2)} × {len.fmt(f.field.rows * f.field.cell, 2)}
            {f.repeats ? `, ${Math.round(f.repeats)} repeats` : ''}. Sa {len.fmt(f.stats.sa, 4)}, Sz {len.fmt(f.stats.sz, 3)}, steepest {Math.round(f.stats.maxSlopeDeg)}°, narrowest {len.fmt(f.stats.narrowest, 3)}.
            {f.seam && f.seam.u.kind !== 'none' ? ` Seams closed by ${f.seam.u.kind === 'quilt' ? 'a cut' : 'a fade'}.` : ''}
          </p>
          <div className="toolrow">
            <input type="text" aria-label="Texture name" value={c.name} onChange={(e) => c.setName(e.target.value)} />
            <button className="primary" disabled={busy || !c.name.trim()} onClick={onKeep} data-test="texture-keep-run">
              Add to library
            </button>
          </div>
        </div>
      )}
    </>
  )
}
