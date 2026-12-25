// SPDX-License-Identifier: AGPL-3.0-only
// The part of reverse.network.auto that always closes: a network laid out
// evenly over the whole scan (core/evenLayout.ts) — organic, or mechanical
// with its sharp edges kept, where the layout by its creases leaves
// something out. The feature keeps how it was laid out, not its curves, and
// the kernel's worker lays it out where it builds it.

import { CommandError } from '../../../src/commands/types'
import { type EvenPiece, OPEN_SHARE } from '../core/evenPiece'
import type { NetworkFitParams } from '../core/features'
import { type NetworkReport, PATCH_GRID } from '../core/networkBody'
import { foldedOver, type Meeting, partings, regionDeviation } from '../core/regionCheck'
import type { EvenlyLaid } from '../core/regionMesh'
import { DEFAULT_NETWORK_FIT, emptyNetworkDraft } from '../state/reNetworkDraft'
import type { Json } from './reCommandCore'
import type { ReverseSession } from './reSession'

/** Less of the scan than this in pieces apart is specks, not said. */
const LEFT_SAID = 0.002
/** A body further off the scan anywhere than this is said, mm. */
const OFF_SAID_MM = 0.5
/** So many sides a patch is turned over along are said with their places. */
const SIDES_SAID = 4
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

/** Where an even net's patches lie folded over, the sides one is turned over
 *  along, and the worst angle between two patches elsewhere beside the scan's
 *  own turn there: a sharp edge of the scan with no curve along it, some 90°
 *  in an organic net, is not a fold. */
function foldsOut(report: NetworkReport, p: EvenPiece): { folded: Json; warnings: string[] } {
  const f = foldedOver(p.mesh, report.patches.map((x) => x.grid), PATCH_GRID)
  const over = new Set(f.patches.flatMap((i) => report.patches[i].sides.flat()))
  const met = partings(p.mesh, report.curves.filter((c) => !c.crease && !over.has(c.curve)))
  const n = f.patches.length
  const k = met.over.length
  const where = (at: readonly number[]) => at.map((x) => x.toFixed(1)).join(', ')
  const meeting = (x: Meeting) => ({ at: x.at.map(r4), angle: r4(x.angle), scan: r4(x.scan) })
  return {
    folded: {
      patches: n,
      pct: pct(f.share),
      ...(n > 0 ? { worst: f.worst.map((w) => ({ at: w.at.map(r4), area: r4(w.area) })) } : {}),
      sides: k,
      ...(k > 0 ? { worstSides: met.over.slice(0, SIDES_SAID).map(meeting) } : {}),
      ...(met.worst ? { elsewhere: meeting(met.worst) } : {}),
    },
    warnings: [
      ...(n > 0 ? [`${n} of ${report.patches.length} patches lie folded over somewhere, two sheets of the body one on the other (${pct(f.share)} % of its area, the most near ${where(f.worst[0].at)}): the kernel finds such a body closed and valid all the same. Try another count of patches, or model that place by itself.`] : []),
      ...(k > 0 ? [`Along ${k} side${k === 1 ? '' : 's'} a patch is turned over in a strip too narrow to measure, the worst near ${where(met.over[0].at)}: the two there part by ${met.over[0].angle.toFixed(0)}°, the scan turns by ${met.over[0].scan.toFixed(0)}°.`] : []),
    ],
  }
}

/** What an even layout is said to be, and how the body follows the scan. */
export function evenOut(s: ReverseSession, id: number, p: EvenPiece, report: NetworkReport, tolerance?: number): { layout: Json; follows: Json; folded: Json; warnings: string[] } {
  const mesh = s.meshes.get(id)
  if (!mesh) throw new CommandError('failed', 'The network was not built.')
  const d = regionDeviation(p.mesh, [], mesh, [...new Set([...(tolerance !== undefined ? [tolerance] : []), ...BANDS])].sort((a, b) => a - b))
  const { laid } = p.region as { laid: EvenlyLaid }
  const folds = foldsOut(report, p)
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
    folded: folds.folded,
    warnings: [
      ...folds.warnings,
      // units-ok: an agent's answer, in mm as every one of them
      ...(d.back.max > OFF_SAID_MM ? [`The body stands up to ${r4(d.back.max)} mm off the scan somewhere: look at it, and try another count of patches.`] : []),
      ...(p.left >= LEFT_SAID ? [`${pct(p.left)} % of the scan lies in pieces apart from the largest, and is not in the body.`] : []),
      ...(p.filled > OPEN_SHARE ? [`${pct(p.filled)} % of the body closes over what the scan does not show, flat.`] : []),
    ],
  }
}
