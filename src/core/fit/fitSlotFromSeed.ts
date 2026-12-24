// SPDX-License-Identifier: AGPL-3.0-only
// A slot from a click on its wall — a flat side or a round end, either will
// do — or from a painted selection, ready to be an element.
//
// A click says nothing of which way the depth runs: on a flat side every
// direction in the wall is as good. So the wall is asked: whatever else is on
// it faces square to the depth, which makes the depth the cross product of
// the click's normal and theirs. Those are counted over the patch round the
// click, the ways most of it agrees on are tried in turn, and each is judged
// by the slot it gives — the wall it reaches from the click, bounded where the
// surface turns towards the depth, has to be one. Two things it must have: a
// length past its width, or it is a round hole, and two half-round ends, or
// its length was never measured.

import type { FitSettings, MeshGraph, Slot, SlotFitOutput, Vec3 } from '../types'
import type { AxialWindow } from '../types'
import { msg, type Message } from '../../i18n'
import { acquireStamps } from '../geometry/scratch'
import { axisFromNormals } from './cylinder'
import { FitError } from './errors'
import { axisAgrees, guidedSeeds, guidePatch, hasGuide, inBox, judgeRound, unitAxis, type FitGuide } from './guide'
import { normalizeOrZ, orthoBasis } from './linalg'
import { usedOf } from './clip'
import { growSlotRegion, seededFit } from './regionGrow'
import { requireSelection } from './selection'
import { fitSlotClipped, slotDepth, slotEndCoverage, slotNormalAlign, slotOnAxis, slotOutward, slotResidual } from './slot'

export { FitError }

/** The spine at least this share of the end radius, or it is a round hole a
 *  little out of round. */
const MIN_SPINE = 0.03
/** Each end round over at least this much of its half turn, or the length is
 *  a guess: an end cut square, or open at the edge of the part, reads less. */
export const MIN_END_DEG = 90
/** Rougher than this share of the end radius it is some other wall. */
const MAX_SIGMA = 0.05
/** The click's normal may lean this far off the wall's — as the grow allows. */
const SEED_COS = Math.cos((32 * Math.PI) / 180)

/** What a slot was turned down for, where there is something to say. */
type Why = Message | null

/** Why these numbers are no slot, or undefined when they are one. */
function refusal(g: MeshGraph, fin: { slot: Slot; sigma: number; used: Uint32Array }): Why | undefined {
  const s = fin.slot
  if (!(s.r > 0) || !(s.h + s.r < 2 * g.bboxDiag)) return null
  if (fin.sigma > MAX_SIGMA * s.r) return null
  if (s.h < Math.max(MIN_SPINE * s.r, 3 * fin.sigma)) return msg('fit.slot.why.round')
  const ends = slotEndCoverage(s, g.positions, fin.used)
  // With neither end round it is not a slot with a fault, it is no slot.
  if (Math.min(...ends) < MIN_END_DEG) return Math.max(...ends) < MIN_END_DEG ? null : msg('fit.slot.why.ends')
  return undefined
}

/** The fit as an element: its centre in the middle of the depth the surface
 *  reaches, and its depth and length pointing the way the largest of their
 *  coordinates is positive, so two fits of one slot agree. */
function output(g: MeshGraph, fin: { slot: Slot; sigma: number; span: number; min: number; max: number; used: Uint32Array }, region: Uint32Array): SlotFitOutput | null {
  const s = positive(fin.slot)
  const reach = slotDepth(s, g.positions, region)
  const depth = reach.max - reach.min
  if (!(depth > 0)) return null
  const t = (reach.min + reach.max) / 2
  return {
    kind: 'slot',
    center: [s.cx + t * s.ax, s.cy + t * s.ay, s.cz + t * s.az],
    axis: [s.ax, s.ay, s.az],
    dir: [s.ux, s.uy, s.uz],
    length: 2 * (s.h + s.r),
    width: 2 * s.r,
    depth,
    endCoverage: slotEndCoverage(s, g.positions, fin.used),
    sigma: fin.sigma,
    usedPoints: fin.used.length,
    regionSize: region.length,
    formError: fin.span,
    residualMin: fin.min,
    residualMax: fin.max,
    region,
    ...usedOf(fin, region),
  }
}

const signOf = (v: Vec3): number => {
  let k = 0
  for (let i = 1; i < 3; i++) if (Math.abs(v[i]) > Math.abs(v[k]) + 1e-6) k = i
  return v[k] < 0 ? -1 : 1
}

function positive(s: Slot): Slot {
  const a = signOf([s.ax, s.ay, s.az])
  const u = signOf([s.ux, s.uy, s.uz])
  return { ...s, ax: a * s.ax, ay: a * s.ay, az: a * s.az, ux: u * s.ux, uy: u * s.uy, uz: u * s.uz }
}

/** The wall reached from the seeds over vertices that face within `leanSin` of
 *  square to `axis`; null when it runs past `limit`, where it stopped half
 *  way and would be fitted as if it ended there. */
function wallFrom(g: MeshGraph, seeds: ArrayLike<number>, axis: Vec3, leanSin: number, limit: number, guide: FitGuide | undefined): Uint32Array | null {
  const { positions: p, normals: n } = g
  const on = (v: number): boolean => {
    const j = v * 3
    return Math.abs(n[j] * axis[0] + n[j + 1] * axis[1] + n[j + 2] * axis[2]) <= leanSin && (!guide || inBox(guide, p[j], p[j + 1], p[j + 2]))
  }
  const { stamp, gen } = acquireStamps(g, g.vertexCount)
  const queue: number[] = []
  for (let i = 0; i < seeds.length; i++) {
    if (stamp[seeds[i]] === gen || !on(seeds[i])) continue
    stamp[seeds[i]] = gen
    queue.push(seeds[i])
  }
  for (let head = 0; head < queue.length; head++) {
    const v = queue[head]
    for (let e = g.adjOffsets[v]; e < g.adjOffsets[v + 1]; e++) {
      const nb = g.adjList[e]
      if (stamp[nb] === gen) continue
      stamp[nb] = gen
      if (!on(nb)) continue
      queue.push(nb)
      if (queue.length >= limit) return null
    }
  }
  return Uint32Array.from(queue)
}

const ESTIMATE_POINTS = 6000
/** An estimate this far off its wall, as a share of the end radius, is of no
 *  slot: cutting its outliers would only take the part away. */
const MAX_ROUGH = 0.2
const LEAN_WIDE = Math.sin((28 * Math.PI) / 180)
const LEAN_CLOSE = Math.sin((18 * Math.PI) / 180)

/** How far a wall's points lie off a slot, over some of them. */
function spreadOff(g: MeshGraph, wall: Uint32Array, step: number, s: Slot): number {
  let sum = 0, n = 0
  for (let i = 0; i < wall.length; i += step, n++) {
    const j = wall[i] * 3
    sum += slotResidual(s, g.positions[j], g.positions[j + 1], g.positions[j + 2]) ** 2
  }
  return Math.sqrt(sum / n)
}

/** Ways the depth may run, from the normals of the patch against the seed's:
 *  counted by angle about the seed's normal, the ones most of the patch
 *  agrees on first. */
function depthCandidates(g: MeshGraph, patch: Uint32Array, seeds: ArrayLike<number>): Vec3[] {
  const n = g.normals
  const facing: Vec3 = [0, 0, 0]
  const s0 = seeds[0] * 3
  // The normal at the click, evened out over the vertices nearest it that
  // face its way.
  for (let i = 0; i < Math.min(40, patch.length); i++) {
    const j = patch[i] * 3
    if (n[j] * n[s0] + n[j + 1] * n[s0 + 1] + n[j + 2] * n[s0 + 2] < 0.9) continue
    for (let k = 0; k < 3; k++) facing[k] += n[j + k]
  }
  const f = normalizeOrZ(facing)
  const [u, v] = orthoBasis(f)
  const BINS = 60
  const votes = new Float64Array(BINS)
  const step = Math.max(1, Math.floor(patch.length / 6000))
  for (let i = 0; i < patch.length; i += step) {
    const j = patch[i] * 3
    // f × n, in the plane across f: its angle a quarter turn on from n's.
    const a = n[j] * u[0] + n[j + 1] * u[1] + n[j + 2] * u[2]
    const b = n[j] * v[0] + n[j + 1] * v[1] + n[j + 2] * v[2]
    const sin = Math.hypot(a, b)
    if (sin < 0.17) continue
    const turn = Math.atan2(b, a) / Math.PI + 0.5
    votes[Math.floor((((turn % 1) + 1) % 1) * BINS) % BINS] += sin
  }
  const smooth = votes.map((_, k) => votes[(k + BINS - 1) % BINS] + 2 * votes[k] + votes[(k + 1) % BINS])
  const out: Vec3[] = []
  for (let c = 0; c < 4; c++) {
    let k = 0
    for (let i = 1; i < BINS; i++) if (smooth[i] > smooth[k]) k = i
    if (!(smooth[k] > 0)) break
    const angle = ((k + 0.5) / BINS) * Math.PI
    out.push([0, 1, 2].map((i) => Math.cos(angle) * u[i] + Math.sin(angle) * v[i]) as Vec3)
    for (let i = -3; i <= 3; i++) smooth[(k + i + BINS) % BINS] = 0
  }
  return out
}

interface Estimate {
  slot: Slot
  inliers: Uint32Array
  sigma: number
}

/** The slot the click is on the wall of, from the patch round it. `said`
 *  takes what the nearest thing to one was turned down for. */
function estimateSlot(g: MeshGraph, patch: Uint32Array, seeds: ArrayLike<number>, guide: FitGuide | undefined, said: (why: Message, sigma: number) => void): Estimate | null {
  const given = guide ? unitAxis(guide) : null
  const from = given ? [given] : depthCandidates(g, patch, seeds)
  const limit = Math.max(8000, patch.length * 8)
  let best: Estimate | null = null
  for (const start of from) {
    let axis = start
    let wall = wallFrom(g, seeds, axis, LEAN_WIDE, limit, guide)
    // Each wall says better than the last which way it stands.
    for (let k = 0; k < 2 && wall && wall.length >= 30; k++) {
      const next = axisFromNormals(g.normals, wall)
      if (!next) break
      axis = next
      wall = wallFrom(g, seeds, axis, LEAN_CLOSE, limit, guide)
    }
    if (!wall || wall.length < 30) continue
    const rough = slotOnAxis(g.positions, g.normals, wall, axis)
    // An estimate only: some of a large wall places it as well as all of it.
    const thin = Math.ceil(wall.length / ESTIMATE_POINTS)
    if (!rough || !(spreadOff(g, wall, thin, rough) < MAX_ROUGH * rough.r)) continue
    const fin = fitSlotClipped(g.positions, thin > 1 ? wall.filter((_, i) => i % thin === 0) : wall, 3, rough)
    if (!fin) continue
    const no = refusal(g, fin)
    if (no) said(no, fin.sigma)
    if (no !== undefined) continue
    if (guide && !axisAgrees(guide, [fin.slot.ax, fin.slot.ay, fin.slot.az])) continue
    if (!best || fin.sigma < best.sigma) best = { slot: fin.slot, inliers: fin.used, sigma: Math.max(fin.sigma, 1e-9) }
  }
  return best
}

/** Whether the clicked vertices lie on the slot's wall and face with it. */
function onIt(g: MeshGraph, seeds: number[], s: Slot, sigma: number): boolean {
  const band = Math.max(4 * sigma, 0.03 * s.r)
  return seeds.some((v) => {
    const j = v * 3
    const x = g.positions[j], y = g.positions[j + 1], z = g.positions[j + 2]
    return Math.abs(slotResidual(s, x, y, z)) <= band && slotNormalAlign(s, x, y, z, g.normals[j], g.normals[j + 1], g.normals[j + 2]) >= SEED_COS
  })
}

/** Patches past the usual three: a long slot's flat side alone can fill
 *  those, and says nothing of the depth. */
const SLOT_PATCHES = [1500, 6000, 24_000, 96_000]

/** Full auto-fit pipeline from a single click on a slot's wall: the depth out
 *  of the normals round it, the wall that stands along it, the region grown
 *  to that slot, the clipped best fit. */
export function fitSlotFromSeed(g: MeshGraph, seeds: number[], settings: FitSettings, _window?: AxialWindow, guide?: FitGuide): SlotFitOutput {
  const told = hasGuide(guide) ? guide : undefined
  // The reason given is of the surface that came nearest to being a slot:
  // a round hole is that, whatever some other wall was turned down for.
  let why = null as Message | null
  let nearest = Infinity
  const say = (no: Message, sigma: number) => {
    if (sigma >= nearest) return
    nearest = sigma
    why = no
  }
  const judge = (s: Slot, inliers: Uint32Array, rough: boolean) => (told ? judgeRound(g, told, s.r, inliers, (x, y, z) => slotOutward(s, x, y, z), rough) : null)
  const fit = seededFit(
    g,
    seeds,
    {
      estimate: (patch) => {
        const on = told?.within ? guidePatch(g, patch, { within: told.within }) : patch
        const cand = on.length >= 30 ? estimateSlot(g, on, seeds, told, say) : null
        return cand && !judge(cand.slot, cand.inliers, true) ? cand : null
      },
      grow: (cand) => growSlotRegion(g, told ? guidedSeeds(g, cand.inliers, told, (x, y, z) => slotOutward(cand.slot, x, y, z)) : seeds, cand.slot, cand.sigma, cand.inliers.length, told),
      finish: (grown) => {
        const fin = fitSlotClipped(g.positions, grown.region, settings.sigma, grown.model)
        if (!fin) return null
        const no = refusal(g, fin)
        if (no) say(no, fin.sigma)
        if (no !== undefined || !onIt(g, seeds, fin.slot, fin.sigma) || judge(fin.slot, fin.used, false)) return null
        return output(g, fin, grown.region)
      },
    },
    SLOT_PATCHES,
  )
  if (fit) return fit
  if (why) throw new FitError(msg('fit.slot.atPoint.refused', { why }))
  throw new FitError(msg('fit.slot.atPoint'))
}

/** Best-fit slot on a hand-painted selection: the marked points as given, the
 *  depth from their normals, then the clipped fit. */
export function fitSlotOnSelection(g: MeshGraph, selection: Uint32Array, settings: FitSettings): SlotFitOutput {
  requireSelection(selection, 'slot')
  const axis = axisFromNormals(g.normals, selection)
  const rough = axis && slotOnAxis(g.positions, g.normals, selection, axis)
  const fin = rough && fitSlotClipped(g.positions, selection, settings.sigma, rough)
  const no = fin ? refusal(g, fin) : null
  if (no) throw new FitError(msg('fit.slot.marked.refused', { why: no }))
  const out = fin && no === undefined ? output(g, fin, selection) : null
  if (!out) throw new FitError(msg('fit.slot.marked'))
  return out
}
