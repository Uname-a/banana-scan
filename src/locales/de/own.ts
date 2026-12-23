// SPDX-License-Identifier: AGPL-3.0-only
import type en from '../en/own'
import type { Translation } from '../../i18n'

// rebrand:off — names the app Banana Scan is a fork of
// Was Banana Scan zur App von ScanRuler hinzufügt.
// rebrand:on
export default {
  // ---- Was der Netz-Worker sagt, während er arbeitet ------------------------------
  'worker.curvature.progress': 'Die Krümmung wird gelesen — {percent}%…',
} satisfies Translation<typeof en>
