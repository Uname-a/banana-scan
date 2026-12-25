// SPDX-License-Identifier: AGPL-3.0-only
// The part of reverse.network.auto that always closes: a network laid out
// evenly over the whole scan (core/evenLayout.ts) — organic, or mechanical
// with its sharp edges kept, where the layout by its creases leaves
// something out. The feature keeps how it was laid out, not its curves, and
// the kernel's worker lays it out where it builds it.

import { CommandError } from '../../../src/commands/types'
import { type EvenPiece, OPEN_SHARE } from '../core/evenPiece'
import type { NetworkFitParams } from '../core/features'
import { regionDeviation } from '../core/regionCheck'
import type { EvenlyLaid } from '../core/regionMesh'
import { DEFAULT_NETWORK_FIT, emptyNetworkDraft } from '../state/reNetworkDraft'
import type { Json } from './reCommandCore'
import type { ReverseSession } from './reSession'

/** Less of the scan than this in pieces apart is specks, not said. */
const LEFT_SAID = 0.002
/** A body further off the scan anywhere than this is said, mm. */
const OFF_SAID_MM = 0.5
/** Read beside every even network, mm. */
const BANDS = [0.05, 0.1, 0.25]

const r4 = (v: number) => Math.round(v * 1e4) / 1e4
const pct = (v: number) => Math.round(v * 1e4) / 1e2

/** A closed network that leaves more of the scan than this further off than
 *  FOLLOWS_MM is another shape: one round of six patches came of a wedge
 *  with a pocket, closed, 27 mm out. */
const FOLLOWS_LEAST = 0.95
const FOLLOWS_MM = 0.25

/** Why a closed network made by the creases is not the part, or null. */
export function offScan(s: ReverseSession, id: number, p: EvenPiece): string | null {
  const mesh = s.meshes.get(id)
  if (!mesh) return null
  const { share } = regionDeviation(p.mesh, [], mesh, [FOLLOWS_MM]).within[0]
  // units-ok: an agent's answer, in mm as every one of them
  return share < FOLLOWS_LEAST ? `laid out by the creases, the network closed with ${pct(1 - share)} % of the scan over ${FOLLOWS_MM} mm off it` : null
}

/** The draft that makes the network. */
export function evenDraft(p: EvenPiece, fit: Partial<NetworkFitParams> | undefined) {
  return { ...emptyNetworkDraft(), fit: { ...DEFAULT_NETWORK_FIT, ...fit }, region: p.region }
}

/** What an even layout is said to be, and how the body follows the scan. */
export function evenOut(s: ReverseSession, id: number, p: EvenPiece, tolerance?: number): { layout: Json; follows: Json; warnings: string[] } {
  const mesh = s.meshes.get(id)
  if (!mesh) throw new CommandError('failed', 'The network was not built.')
  const d = regionDeviation(p.mesh, [], mesh, [...new Set([...(tolerance !== undefined ? [tolerance] : []), ...BANDS])].sort((a, b) => a - b))
  const { laid } = p.region as { laid: EvenlyLaid }
  return {
    layout: {
      even: laid.even,
      ...(laid.patches !== undefined ? { patchesAsked: laid.patches } : {}),
      handles: p.mesh.genus,
      ...(p.mesh.filled > 0 ? { holesFilled: p.mesh.filled, filledPct: pct(p.filled) } : {}),
      ...(p.left >= LEFT_SAID ? { leftOutPct: pct(p.left) } : {}),
    },
    follows: {
      points: d.points,
      rms: r4(d.rms),
      p95: r4(d.p95),
      max: r4(d.max),
      within: d.within.map((w) => ({ mm: w.mm, pct: pct(w.share) })),
      worst: d.worst.map((w) => ({ at: w.at.map(r4), off: r4(w.off) })),
      bodyToScan: { rms: r4(d.back.rms), p95: r4(d.back.p95), max: r4(d.back.max) },
    },
    warnings: [
      // units-ok: an agent's answer, in mm as every one of them
      ...(d.back.max > OFF_SAID_MM ? [`The body stands up to ${r4(d.back.max)} mm off the scan somewhere: look at it, and try another count of patches.`] : []),
      ...(p.left >= LEFT_SAID ? [`${pct(p.left)} % of the scan lies in pieces apart from the largest, and is not in the body.`] : []),
      ...(p.filled > OPEN_SHARE ? [`${pct(p.filled)} % of the body closes over what the scan does not show, flat.`] : []),
    ],
  }
}
