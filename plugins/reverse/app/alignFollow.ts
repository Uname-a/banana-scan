// SPDX-License-Identifier: AGPL-3.0-only
// The model under an alignment of the scan. The sketches with their planes,
// the networks, the swept routes and the picks always go with the part; the
// rest — what is told on the axes, and the queries — goes only when the
// alignment says it carries the model (align.datum { carry: true }), which
// makes the same bodies, moved (core/carry.ts).

import { rigidCompose, rigidInvert } from '../../../src/core/deviation/rigid'
import { transformFrame } from '../../../src/core/section/frame'
import { useStore } from '../../../src/state/store'
import { movedFeature, movedNetwork, movedPlane } from '../core/carry'
import { movedFingerprints } from '../core/topo'
import { useReverse } from '../state/reStore'

/** Move the model as the scan's alignment changes. Document state moves
 *  synchronously with the scan: a deferred effect could run after history
 *  captures its after-state, or move already-restored sketch frames a
 *  second time during undo. `turned` is told of every change, `moved` once
 *  the model went. Returns what stops it. */
export function followAlignment({ turned, moved }: { turned?: () => void; moved?: () => void } = {}): () => void {
  return useStore.subscribe((state, previous) => {
    const now = state.appliedAlignment
    const before = previous.appliedAlignment
    if (before === now) return
    turned?.()
    // Both are cumulative from the scanner's frame; what moved the part
    // since is the new one after the old one is undone.
    const delta = now ? (before ? rigidCompose(now, rigidInvert(before)) : now) : before ? rigidInvert(before) : null
    if (!delta) return
    const re = useReverse.getState()
    if (re.features.length + re.rolledBack.length === 0 && !re.sketchDraft && re.featureDraft?.kind !== 'network') return
    const carried = state.alignmentCarries
    useReverse.setState((s) => ({
      features: s.features.map((f) => movedFeature(f, delta, carried)),
      // Those below the rollback bar are of the same part.
      rolledBack: s.rolledBack.map((f) => movedFeature(f, delta, carried)),
      sketchDraft: s.sketchDraft ? movedFingerprints({ ...s.sketchDraft, frame: transformFrame(s.sketchDraft.frame, delta), plane: movedPlane(s.sketchDraft.plane, delta, carried) }, delta) : null,
      ...(s.featureDraft?.kind === 'network' ? { featureDraft: { ...movedNetwork(s.featureDraft, delta), placing: null, history: [], future: [], suggested: null } } : {}),
      buildVersion: s.buildVersion + 1,
    }))
    moved?.()
  })
}
