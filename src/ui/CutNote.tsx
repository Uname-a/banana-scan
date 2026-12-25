// SPDX-License-Identifier: AGPL-3.0-only
// Under a model's slot, for as long as it is open: that its file is cut
// short. The status line and the toast say it once and move on.

import { cutWarning, type CutFile } from '../core/parsers/cut'
import { useT } from '../i18n/react'
import { useStore } from '../state/store'

export function CutNote({ cut }: { cut: CutFile | null | undefined }) {
  const t = useT()
  return cut ? <p className="warnnote" data-test="cut-short">⚠ {t.words(cutWarning(cut))}</p> : null
}

export function ScanCutNote() {
  return <CutNote cut={useStore((s) => s.scanCut)} />
}
