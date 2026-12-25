// SPDX-License-Identifier: AGPL-3.0-only
// The model carried with the scan by an alignment: the `carry` input the
// alignment commands share with deviation.align { onto: "beside" }, what
// stands in its way, and what went.

import { projectSections } from '../../app/projectSections'
import { useStore } from '../../state/store'
import { bool } from '../schema'
import { CommandError } from '../types'

export const carryIn = bool('Carry the model with the scan: every feature goes, so that the bodies are the same, moved, and fit the scan as before — what is told on the axes (a coordinate plane, an axis, a Move’s numbers, an imported STEP) keeps its numbers, on the axes it was made on. Without it only the sketches and what they hold go. Off by default.')

/** What is open in another workspace cannot be carried, and would be left
 *  behind. */
export function requireCarried(carry: boolean | undefined): void {
  if (!carry) return
  const open = projectSections().filter((p) => p.hasDraft?.()).map((p) => p.key)
  if (open.length > 0) throw new CommandError('invalid_state', `Finish or cancel what is open in ${open.join(', ')} first: it cannot be carried with the scan.`)
}

/** What an alignment that carries the model took along. */
export function carriedOut(carry: boolean | undefined): { carried?: Record<string, number> } {
  if (!carry) return {}
  const s = useStore.getState()
  const held: Record<string, number> = Object.assign({ features: 0, notes: 0 }, ...projectSections().map((p) => p.holds?.() ?? {}))
  return { carried: { features: held.features, elements: s.elements.length, sections: s.sections.length, notes: held.notes, systems: s.systems.length } }
}
