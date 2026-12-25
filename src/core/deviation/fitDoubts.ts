// SPDX-License-Identifier: AGPL-3.0-only
// What there is to doubt in a best fit, in words: the page shows them under
// the fit, and an agent reads them with its figures.

import { msg, type Message } from '../../i18n'
import type { AlignResult } from './align'

/** An RMS past this many millimetres is a scan still off its reference,
 *  whatever the part's size; a small part's is told by the fit (`far`). */
const FAR_MM = 1 // units-ok: held in millimetres

export type DoubtedFit = Pick<AlignResult, 'source' | 'rms'> & Partial<Pick<AlignResult, 'ambiguous' | 'underconstrained' | 'little' | 'far'>>

export function fitDoubts({ source, rms, ambiguous, underconstrained, little, far }: DoubtedFit): Message[] {
  return [
    ...(underconstrained ? [msg(source === 'local' ? 'deviation.fit.underconstrained' : 'deviation.fit.free')] : []),
    ...(ambiguous ? [msg('deviation.fit.ambiguous')] : []),
    ...(little ? [msg('deviation.fit.little')] : []),
    // Marked surface is held to its own search distance.
    ...(!ambiguous && !little && source !== 'local' && (far || rms > FAR_MM) ? [msg('deviation.fit.far')] : []),
  ]
}
