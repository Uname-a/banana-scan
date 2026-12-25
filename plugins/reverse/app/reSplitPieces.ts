// SPDX-License-Identifier: AGPL-3.0-only
// reverse.feature.add { feature: { kind: "split" }, preview }: the pieces a
// split would cut its body into, read before one is kept — each with a point
// on it to keep it by, its size, its rim and its triangles to draw. Nothing
// is added: the list, the bodies and the undo history stay as they are.

import { invalid } from '../../../src/commands/core/common'
import { validate } from '../../../src/commands/schema'
import { errorMessage } from '../../../src/commands/types'
import { CommandError } from '../../../src/plugins/api'
import { resolveFeatures } from '../core/resolve'
import type { SplitPiece } from '../core/splitPieces'
import { type FeatureDraft, featureDraftReady, featureOfDraft } from '../state/reStore'
import { DEFAULT_SPLIT_OVERLAP, DEFAULT_SPLIT_TOLERANCE_MM } from '../state/reDrafts'
import { bodyAt, type Json, re, ready } from './reCommandCore'
import { boxFields, notReady } from './reFeatureInput'
import { featureOf, sketchFieldsNamed } from './reSchemas'

/** The pieces answered: the largest of them. */
export const PIECES_LISTED = 100

const to = (digits: number) => (v: number) => Number(v.toFixed(digits)) + 0
const at4 = (p: ArrayLike<number>) => Array.from(p, to(4))

/** One piece as the answer gives it — its lines and triangles left out,
 *  counted, for `brief`. */
function pieceOut(p: SplitPiece, index: number, surface: boolean, brief: boolean) {
  const lines = p.openEdges.map((e) => ({ length: to(3)(e.length), line: Array.from({ length: e.line.length / 3 }, (_, i) => at4(e.line.subarray(i * 3, i * 3 + 3))) }))
  return {
    index,
    at: at4(p.at),
    kept: p.kept,
    [surface ? 'area' : 'volume']: to(3)(p.size),
    faces: p.faces,
    box: { min: at4(p.box.min), max: at4(p.box.max) },
    openEdges: brief ? { count: p.openEdges.length, length: to(3)(p.openEdges.reduce((n, e) => n + e.length, 0)) } : lines,
    triangles: brief ? p.indices.length / 3 : { count: p.indices.length / 3, positions: at4(p.positions), indices: Array.from(p.indices) },
  }
}

/** What a split asked for would cut, none of it kept. */
export async function splitPreview(feature: Json, detail: true | 'brief'): Promise<Json> {
  if (feature.kind !== 'split') invalid('preview shows the pieces of a split before one is kept — for any other kind, add the feature and take it back with history.undo.')
  const errors = validate(featureOf('split'), feature, 'input.feature')
  if (errors.length > 0) invalid(`${sketchFieldsNamed(errors).join('; ')} — reverse.feature.schema { kind: "split" } gives the fields.`)
  if (feature.exprs !== undefined) invalid('A preview takes numbers, not expressions — leave exprs out, and give them when the split is added.')
  const s = await ready()
  if (s.held()) throw new CommandError('invalid_state', 'The build is held in this batch, so there is no part to cut yet — look at the pieces in a call of its own.')
  const blank: FeatureDraft = { kind: 'split', body: null, tools: [], keep: 'scan', tolerance: DEFAULT_SPLIT_TOLERANCE_MM, overlap: DEFAULT_SPLIT_OVERLAP }
  const draft = { ...blank, ...boxFields(s, 'split', feature, blank, false) } as Extract<FeatureDraft, { kind: 'split' }>
  if (!featureDraftReady(draft)) invalid(draft.body !== null && draft.tools.includes(draft.body) ? 'A body cannot split itself.' : notReady(draft))
  const f = featureOfDraft(draft, re().nextFeatureId, 'Split')!
  const step = resolveFeatures([...re().features, f], s.resolveContext(), s.regionsOf).at(-1)!
  const client = s.client()
  if (!client) throw new CommandError('unavailable', 'The CAD kernel is not running.')
  // Kept by the scan as the build would keep them.
  if (draft.keep === 'scan') await s.syncScan().catch(() => 'none')
  const cut = await client.splitPieces(step).catch((e: unknown) => {
    throw new CommandError('failed', errorMessage(e))
  })
  const body = bodyAt(draft.body!)
  const kept = cut.pieces.filter((p) => p.kept).length
  return {
    preview: true,
    body: { id: body.id, name: body.name },
    keep: draft.keep,
    count: cut.pieces.length,
    kept,
    pieces: cut.pieces.slice(0, PIECES_LISTED).map((p, i) => pieceOut(p, i, cut.surface, detail === 'brief')),
    ...(cut.refused !== undefined ? { refused: cut.refused } : {}),
    status: `${body.name} would be cut into ${cut.pieces.length} pieces, ${cut.refused !== undefined ? 'none kept as asked' : `${kept} of them kept as asked`}. Nothing was added: add the split with keep: { at: [the at of each piece to keep] }, or as it is.`,
  }
}
