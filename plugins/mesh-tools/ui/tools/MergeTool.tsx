// SPDX-License-Identifier: AGPL-3.0-only
// Merge scans: another scan of the part — its underside, scanned on its own —
// opened beside the mesh, placed where the two share surface
// (src/core/deviation/overlap), shown there in orange, and merged into the
// copy as one edit (core/merge).

import { useRef } from 'react'
import { InfoDot } from '../../../../src/ui/InfoDot'
import { useLength } from '../../../../src/app/useUnits'
import { SCAN_ACCEPT } from '../../../../src/core/formats'
import { useMeshTools } from '../../state/meshStore'
import { count } from '../meshFormat'
import { useT } from '../../useT'

export function MergeTool({
  ready,
  busy,
  onOpen,
  onPlace,
  onMerge,
  onClose,
}: {
  ready: boolean
  busy: boolean
  onOpen: (file: File) => void
  onPlace: () => void
  onMerge: () => void
  onClose: () => void
}) {
  const other = useMeshTools((s) => s.other)
  const status = useMeshTools((s) => s.otherStatus)
  const message = useMeshTools((s) => s.otherMessage)
  const drop = useMeshTools((s) => s.mergeDrop)
  const setDrop = useMeshTools((s) => s.setMergeDrop)
  const editing = useMeshTools((s) => s.editing)
  const len = useLength()
  const input = useRef<HTMLInputElement>(null)
  const placing = status === 'running'
  const placed = other?.placed ?? null
  const t = useT()

  return (
    <div className="group" data-test="merge-tool">
      <div className="sec-head">
        {t('mesh.merge.name')}
        <InfoDot title={t('mesh.merge.info.title')}>
          <p>{t.rich('mesh.merge.info.what')}</p>
          <p>{t('mesh.merge.info.place')}</p>
          <p>{t.rich('mesh.merge.info.merge')}</p>
          <p>{t('mesh.merge.info.unsure')}</p>
        </InfoDot>
      </div>

      <input
        ref={input}
        type="file"
        accept={SCAN_ACCEPT}
        hidden
        data-test="merge-input"
        onChange={(e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (f) onOpen(f)
        }}
      />

      {other ? (
        <div className="kv" data-test="merge-other">
          <span className="name" title={other.name}>
            {other.name}
          </span>
          <b>{count(other.triangles)} △</b>
        </div>
      ) : (
        <p className="hint">{t('mesh.merge.none')}</p>
      )}

      {placing ? (
        <p className="hint" data-test="merge-placing">
          <span className="spinner" /> {message ? t.words(message) : t('mesh.merge.placing')}
        </p>
      ) : placed ? (
        <div data-test="merge-placed">
          <div className="kv">
            <span className="name">{t('mesh.merge.overlap')}</span>
            <b>{Math.round(placed.overlap * 100)} %</b>
          </div>
          <div className="kv">
            <span className="name">{t('mesh.merge.rms')}</span>
            <b>{len.fmt(placed.rms, 3)}</b>
          </div>
          <p className="hint">{t(placed.ambiguous ? 'mesh.merge.placed.ambiguous' : 'mesh.merge.placed', { source: placed.source })}</p>
        </div>
      ) : message ? (
        <p className="warnnote" data-test="merge-failed">
          {t.words(message)}
        </p>
      ) : null}

      {other && (
        <label className="checkrow">
          <input type="checkbox" checked={drop} disabled={busy} onChange={(e) => setDrop(e.target.checked)} data-test="merge-drop" />
          <span>{t('mesh.merge.drop')}</span>
        </label>
      )}

      <div className="toolrow">
        <button className={other ? '' : 'primary'} data-test="merge-open" disabled={!ready || busy || placing} onClick={() => input.current?.click()} title={t('mesh.merge.open.title')}>
          {t(other ? 'mesh.merge.open.another' : 'mesh.merge.open')}
        </button>
        {other && (
          <button data-test="merge-place" disabled={!ready || busy || placing} onClick={onPlace} title={t('mesh.merge.place.title')}>
            {t('mesh.merge.place')}
          </button>
        )}
        {other && (
          <button className="primary" data-test="merge-run" disabled={!ready || busy || placing || !placed} onClick={onMerge} title={t('mesh.merge.run.title')}>
            {editing ? (
              <>
                <span className="spinner" />
                {t('mesh.merge.running')}
              </>
            ) : (
              t('mesh.merge.run')
            )}
          </button>
        )}
        {other && (
          <button className="ghost" data-test="merge-close" disabled={busy || placing} onClick={onClose} title={t('mesh.merge.close.title')}>
            {t('common.close')}
          </button>
        )}
      </div>
    </div>
  )
}
