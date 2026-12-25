// SPDX-License-Identifier: AGPL-3.0-only
// The reference beside the part, in the Deviation workspace's list of models
// (app/besideWorkspace): its name, the eye that hides it, and the bin; and,
// while its colours stand in the main map's place, the way back to that.

import { useRef } from 'react'
import { REFERENCE_ACCEPT } from '../core/formats'
import { useT } from '../i18n/react'
import { useBeside } from '../state/besideStore'
import { BESIDE_COLOR } from '../viewer/besideLayer'
import { CutNote } from './CutNote'
import { Icon } from './icons'
import { HiddenFileInput } from './ModelSlot'

export function BesideSlot({ busy, onOpen, onRemove }: { busy: boolean; onOpen: (file: File) => void; onRemove: () => void }) {
  const beside = useBeside((s) => s.beside)
  const shown = useBeside((s) => s.shown)
  const painted = useBeside((s) => s.painted)
  const inputRef = useRef<HTMLInputElement>(null)
  const t = useT()
  return (
    <>
      <div className="slot" data-test="slot-beside">
        <HiddenFileInput inputRef={inputRef} accept={REFERENCE_ACCEPT} onOpen={onOpen} />
        <span className="dot" style={{ background: beside ? BESIDE_COLOR : 'transparent', borderColor: BESIDE_COLOR }} />
        <div className="slotname">
          <b title={beside?.source.name}>{beside?.source.name ?? t('beside.none')}</b>
          <span>{beside ? t('beside.detail', { n: beside.triangles }) : t('beside.none.detail')}</span>
        </div>
        {beside && (
          <>
            <button className="x eye" data-test="beside-eye" aria-pressed={shown} title={t(shown ? 'beside.hide' : 'beside.show')} onClick={() => useBeside.getState().setBesideShown(!shown)}>
              <Icon name={shown ? 'eye' : 'eyeOff'} size={14} />
            </button>
            <button className="x" data-test="beside-remove" disabled={busy} title={t('beside.remove')} onClick={onRemove}>
              <Icon name="bin" size={14} />
            </button>
          </>
        )}
        <button data-test="open-beside" disabled={busy} title={t('beside.open.title')} onClick={() => inputRef.current?.click()}>
          {t(beside ? 'common.replace' : 'common.open')}
        </button>
      </div>
      <CutNote cut={beside?.cut} />
      {beside && painted && (
        <button className="slot-note" data-test="beside-map-off" onClick={() => useBeside.getState().setPainted(null)}>
          {t('beside.map.off')}
        </button>
      )}
    </>
  )
}
