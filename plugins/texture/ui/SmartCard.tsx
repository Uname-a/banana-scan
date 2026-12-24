// SPDX-License-Identifier: AGPL-3.0-only
// i18n-ok-file: English from before the workspace had a word list (../words), to be moved there.
// The smart tool's card: Find parts reads the part for its handles, knobs,
// levers and faces; each found is listed with how sure the reading is, shown
// on the part while the pointer is over it, and put on the active layer with
// a click — a handle wrapped round its own axis in whole repeats. The parts
// to keep clear — bores, threads, lettering, mating faces, the bed — are
// listed too, and kept out of every layer while the switch is on.

import { useLength } from '../../../src/app/useUnits'
import { useStore } from '../../../src/state/store'
import { KIND_NAMES, keepsClear, useSmart } from '../app/smartActions'
import { cutVertices } from '../core/partCut'
import { useApply } from '../state/applyStore'
import { useTexture } from '../state/textureStore'

export function SmartCard({ onFind, onApply, onShow }: { onFind: () => void; onApply: (id: number) => void; onShow: (id: number | null) => void }) {
  const len = useLength()
  const s = useSmart()
  const vertexCount = useStore((st) => st.vertexCount)
  const onPart = useApply((st) => (st.cut ? cutVertices(st.cut) : vertexCount))
  const scanBusy = useStore((st) => st.busy)
  const running = useTexture((st) => st.running)
  const busy = scanBusy || running !== null
  const current = s.parts !== null && s.vertexCount === onPart
  const textured = current ? s.parts!.filter((p) => !keepsClear(p.kind) && p.kind !== 'other') : []
  const clear = current ? s.parts!.filter((p) => keepsClear(p.kind)) : []

  const row = (p: (typeof textured)[number], put: boolean) => (
    <li key={p.id} onMouseEnter={() => onShow(p.id)} onMouseLeave={() => onShow(null)} data-test={`texture-smart-${p.kind}`}>
      <span className="texture-layer-name" title={p.note}>
        {KIND_NAMES[p.kind]}
        {p.length ? ` — ${len.fmt(p.length, 1)} long` : ''}
        {p.girth ? `, ${len.fmt(p.girth, 1)} across` : ''}
      </span>
      <span className="texture-layer-count">{Math.round(p.score * 100)} %</span>
      {put && (
        <button disabled={busy} onClick={() => onApply(p.id)} title="Put the active layer on it">
          Texture it
        </button>
      )}
    </li>
  )

  return (
    <div className="texture-smart" data-test="texture-smart">
      <p className="hint">
        Finds the handles, knobs, levers and faces of the part, and what a texture should keep off. The
        percentage is how sure the reading is.
      </p>
      <div className="toolrow">
        <button className="primary" disabled={busy || vertexCount === 0} onClick={onFind} data-test="texture-smart-find">
          {current ? 'Find again' : 'Find parts'}
        </button>
      </div>
      {current && textured.length === 0 && <p className="hint">Nothing found to put a texture on — use the brush or the bucket.</p>}
      {textured.length > 0 && <ul className="texture-layers">{textured.map((p) => row(p, true))}</ul>}
      {clear.length > 0 && (
        <>
          <label className="checkrow">
            <input type="checkbox" checked={s.keepClear} onChange={(e) => s.setKeepClear(e.target.checked)} data-test="texture-keep-clear" /> Keep these clear
          </label>
          <ul className="texture-layers">{clear.map((p) => row(p, false))}</ul>
        </>
      )}
    </div>
  )
}
