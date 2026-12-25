// SPDX-License-Identifier: AGPL-3.0-only
// The part of reverse.network.auto that always closes: a network laid out
// evenly over the whole scan (core/evenLayout.ts) — organic, or mechanical
// with its sharp edges kept, where the layout by its creases leaves
// something out. The feature keeps how it was laid out, not its curves, and
// the kernel's worker lays it out where it builds it. What an answer says of
// a body beside the scan is the worker's own reading (core/bodyCheck.ts), the
// feature's row and its box say the same of.

import { type BodyCheck, bodyWords, isWholePart, LEFT_SAID } from '../core/bodyCheck'
import type { EvenPiece } from '../core/evenPiece'
import type { NetworkFitParams } from '../core/features'
import type { Meeting } from '../core/regionCheck'
import type { EvenlyLaid } from '../core/regionMesh'
import { DEFAULT_NETWORK_FIT, emptyNetworkDraft } from '../state/reNetworkDraft'
import type { NetworkDraft } from '../state/reTypes'
import type { Json } from './reCommandCore'

/** So many sides a patch is turned over along are said with their places. */
const SIDES_SAID = 4

const r4 = (v: number) => Math.round(v * 1e4) / 1e4
const pct = (v: number) => Math.round(v * 1e4) / 1e2

/** The draft that makes the network. */
export function evenDraft(p: EvenPiece, fit: Partial<NetworkFitParams> | undefined): NetworkDraft {
  return { ...emptyNetworkDraft(), fit: { ...DEFAULT_NETWORK_FIT, ...fit }, region: p.region }
}

/** Where a net's patches lie folded over, the sides one is turned over
 *  along, and the worst angle between two patches elsewhere beside the scan's
 *  own turn there: a sharp edge of the scan with no curve along it, some 90°
 *  in an organic net, is not a fold. */
function foldsOut({ folded: f, sides }: BodyCheck): Json {
  const meeting = (x: Meeting) => ({ at: x.at.map(r4), angle: r4(x.angle), scan: r4(x.scan) })
  return {
    patches: f.patches.length,
    pct: pct(f.share),
    ...(f.patches.length > 0 ? { worst: f.worst.map((w) => ({ at: w.at.map(r4), area: r4(w.area) })) } : {}),
    sides: sides.over.length,
    ...(sides.over.length > 0 ? { worstSides: sides.over.slice(0, SIDES_SAID).map(meeting) } : {}),
    ...(sides.worst ? { elsewhere: meeting(sides.worst) } : {}),
  }
}

/** What an even layout is said to be. */
export function layoutOf(p: EvenPiece): Json {
  const { laid } = p.region as { laid: EvenlyLaid }
  return {
    even: laid.even,
    ...(laid.patches !== undefined ? { patchesAsked: laid.patches } : {}),
    handles: p.mesh.genus,
    ...(p.mesh.filled > 0 ? { holesFilled: p.mesh.filled, filledPct: pct(p.filled) } : {}),
    ...(p.left >= LEFT_SAID ? { leftOutPct: pct(p.left) } : {}),
  }
}

/** How a closed network's body and the scan lie to each other. `folds`: of
 *  an even net, which alone is read for them. */
export function followsOut(c: BodyCheck | undefined, patches: number, folds: boolean): { complete?: boolean; follows?: Json; folded?: Json; warnings: string[] } {
  if (!c) return { warnings: [] }
  return {
    complete: isWholePart(c),
    follows: {
      points: c.points,
      rms: r4(c.rms),
      p95: r4(c.p95),
      max: r4(c.max),
      within: c.within.map((w) => ({ mm: r4(w.mm), pct: pct(w.share) })),
      limit: r4(c.limit),
      missed: { places: c.missed.places, pct: pct(c.missed.share), ...(c.missed.places > 0 ? { worst: c.missed.worst.map((w) => ({ at: w.at.map(r4), off: r4(w.off), area: r4(w.area) })) } : {}) },
      bodyToScan: { rms: r4(c.back.rms), p95: r4(c.back.p95), max: r4(c.back.max), at: c.back.at.map(r4) },
    },
    ...(folds ? { folded: foldsOut(c) } : {}),
    warnings: bodyWords(c, patches),
  }
}
