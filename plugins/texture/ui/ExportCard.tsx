// SPDX-License-Identifier: AGPL-3.0-only
// i18n-ok-file: English from before the workspace had a word list (../words), to be moved there.
// The Apply half's export card: the guards a bake keeps — the bed flat, the
// layers off sharp edges — and the button that bakes the visible layers into
// the part and saves it as an STL, with what the checks found.

import { useState } from 'react'
import { useLength } from '../../../src/app/useUnits'
import { useStore } from '../../../src/state/store'
import { InfoDot } from '../../../src/ui/InfoDot'
import { NumberField } from '../../../src/ui/NumberField'
import type { BakeReport } from '../core/bake'
import { describeFindings, type ExportChoices } from '../app/applyExport'
import { maskCount, useApply } from '../state/applyStore'
import { useTexture } from '../state/textureStore'

export function ExportCard({ onExport }: { onExport: (choices: ExportChoices) => Promise<BakeReport | null> }) {
  const len = useLength()
  const layers = useApply((s) => s.layers)
  const scanBusy = useStore((s) => s.busy)
  const running = useTexture((s) => s.running)
  const [choices, setChoices] = useState<ExportChoices>({ bed: true, edgeGuard: 0, reduce: true })
  const [report, setReport] = useState<BakeReport | null>(null)
  const ready = layers.some((l) => l.visible && maskCount(l.mask) > 0)
  const busy = scanBusy || running !== null
  const said = report ? describeFindings(report, (mm) => len.fmt(mm, 3)) : []

  return (
    <div className="group" data-test="texture-export">
      <div className="sec-head">
        Export
        <InfoDot title="Exporting the textured part">
          <p>
            The visible layers are pressed into the part: the mesh is refined where a texture goes, fine
            enough to carry it, the texture moved in along the surface, then the flat areas reduced again.
            Before and after, walls the texture would leave too thin and rounds tighter than it is deep are
            looked for, and said below.
          </p>
          <p>
            <b>Keep the bed flat</b> leaves the face the part stands on untouched, so it still prints
            flat. <b>Off edges</b> keeps every layer that far off sharp edges and open rims, fading in.
          </p>
        </InfoDot>
      </div>
      <label className="checkrow">
        <input type="checkbox" checked={choices.bed} onChange={(e) => setChoices({ ...choices, bed: e.target.checked })} /> Keep the bed flat
      </label>
      <label className="checkrow">
        <input type="checkbox" checked={choices.reduce} onChange={(e) => setChoices({ ...choices, reduce: e.target.checked })} /> Reduce the flat areas after
      </label>
      <NumberField
        label="Off edges"
        value={choices.edgeGuard}
        step={0.1}
        min={0}
        kind="length"
        disabled={busy}
        onCommit={(edgeGuard) => setChoices({ ...choices, edgeGuard })}
        hint="How far every layer keeps off sharp edges and open rims; 0 goes right up to them."
      />
      <div className="toolrow">
        <button
          className="primary"
          disabled={busy || !ready}
          title={ready ? 'Bake the visible layers into the part and save it as an STL' : 'Paint a layer first'}
          data-test="texture-export-stl"
          onClick={() => void onExport(choices).then((r) => setReport(r))}
        >
          Export textured STL
        </button>
      </div>
      {said.length > 0 && (
        <ul className="hint warn texture-findings" role="status">
          {said.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ul>
      )}
    </div>
  )
}
