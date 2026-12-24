// SPDX-License-Identifier: AGPL-3.0-only
// i18n-ok-file: English from before the workspace had a word list (../words), to be moved there.
// T40: what each part is. A limb (core/parts) is read along its long axis —
// its principal axis, the direction its surface spreads most along — and
// about the axis its normals scatter least along, the axis a turned part is
// turned about; across each, sections at even steps give its girth (the
// mean diameter), how steady that is along the axis, how round each section
// is and how flat. From those, and from where it meets the rest of the
// part, it is scored as a handle, a knob or a lever. A face (core/faces) is
// scored as a face, the bed the part stands on, or one of the things a
// texture is kept off: a bore, a thread, fine detail such as lettering, a
// mating face.
//
// Built from the plan's rules (docs/texture-plan.md, T40) with the sizes of
// the hand: grip diameters of 15–45 mm and a palm 75–95 mm wide are the
// ergonomic handbook's ranges for a power grip. Every size a score turns on
// is in SMART_LIMITS, with why it is what it is.

import type { MeshGraph, Vec3 } from '../../../src/core/types'
import type { PartKind } from './types'
import type { Face, FaceSet } from './faces'
import type { Limb, LimbSet } from './parts'
import { fitCircle2d } from '../../../src/core/fit/circle2d'
import { fitCylinderOnAxis } from '../../../src/core/fit/cylinder'
import { orthoBasis } from '../../../src/core/fit/linalg'
import { reliefGrid } from '../../../src/core/geometry/heightGrid'
import { across, band, dot3, normalAxis, principalAxes, ramp, sortedSet, unit3 } from './smartMesh'

/**
 * Every size the scores turn on, mm unless said, each pair the values a
 * score ramps between (from nothing to full, or back).
 */
export const SMART_LIMITS = {
  /** A handle's length: a palm is 75–95 mm across, so a grip of 50 holds
   *  three fingers at most and one of 80 the whole hand. */
  handleLength: [50, 80] as const,
  /** The diameter a hand closes round in a power grip: 15 (a file, a small
   *  screwdriver) to 45 (a large hammer, an axe); beyond either by 8 the
   *  score has fallen to nothing. */
  handleGirth: [15, 45] as const,
  handleGirthSoft: 8,
  /** Length over girth: a handle is held along, at least twice and better
   *  three times as long as it is thick. */
  handleSlender: [2, 3] as const,
  /** Girth spread (its standard deviation over its mean, along the axis):
   *  a slight taper or a swell in the middle is 0.05–0.1, a limb that
   *  steps to half its width is 0.3. */
  steady: [0.15, 0.3] as const,
  /** Flatness of the sections (their narrow width over their wide):
   *  a hand closes round an oval of 0.6 as well as a round; under 0.4 it is
   *  a blade or a lever. */
  handleFlat: [0.4, 0.6] as const,
  /** Where along a limb it meets the rest, as a share of its length from
   *  the nearer end: a handle meets the head at its end (0–0.2), a hammer's
   *  head is met by its handle in the middle (0.5). */
  endShare: [0.2, 0.3] as const,
  /** A knob's height over its girth along the axis it is turned about: a
   *  knob is short, a shaft or a handle is not. */
  knobShort: [1.2, 2] as const,
  /** A knob's girth: 8 (a small grub knob) to 80 (a large hand wheel). */
  knobGirth: [8, 80] as const,
  knobGirthSoft: 4,
  /** How round a turned section is: the radius's standard deviation over
   *  its mean. A turned part's sections are round to the scan's scatter
   *  (under 0.02); a square's corners give 0.08. */
  knobRound: [0.05, 0.08] as const,
  /** A lever's length, and length over width: a finger lever is 40 long or
   *  more, and several times its own width. */
  leverLength: [40, 70] as const,
  leverSlender: [3, 5] as const,
  /** A lever's flatness: thickness under 0.3 of its width. */
  leverFlat: [0.5, 0.3] as const,
  /** How far round its axis a limb's sections must reach, as a share of the
   *  turn, to be read as a solid limb rather than one side of a wall. */
  wraps: [0.6, 0.85] as const,
  /** A face: a flat of 100 mm² — a thumbnail — is a place a texture could go;
   *  by 1000 it is a face anyone would name. */
  faceArea: [100, 1000] as const,
  /** The bed: a flat facing within this of straight down, degrees, lying
   *  within this of the part's lowest point, mm. */
  bedTiltDeg: 5,
  bedLow: 0.5,
  /** A bore: an inward cylinder (or a cone this many degrees off one, a
   *  countersink's taper not) up to this radius — past Ø60 it is a cup's
   *  inside, a surface a texture may well go on. */
  boreConeDeg: 10,
  boreRadius: 30,
  /** And reaching this far round, degrees: a hole all round is a bore; a
   *  half-round is a slot's end or a fillet. */
  boreArc: [150, 270] as const,
  /** A thread: pitches looked for, mm (M1.6 fine to 6 mm coarse); its
   *  ridges stand at least this proud of its roots, mm; it runs at least
   *  this many turns. */
  threadPitch: [0.3, 6] as const,
  threadDepth: [0.1, 0.25] as const,
  threadTurns: 3,
  /** How much of the radius's spread the helix explains (R²) for a thread;
   *  how much the turn alone may (a square's sections explain 0.9 of it by
   *  the turn, a thread's none); and its depth over its radius at most (an
   *  ISO thread's is 0.1 of it or less). */
  threadExplained: [0.5, 0.8] as const,
  threadByTurn: [0.2, 0.4] as const,
  threadDepthShare: [0.25, 0.35] as const,
  /** Fine detail: relief at least this deep, mm, on a flat of at least this
   *  area, mm², read over this width, mm (a letter's stroke is 1–5 wide),
   *  and no further off the flat than this, mm. */
  detailDepth: 0.15,
  detailFaceArea: 150,
  detailWidth: 3,
  detailReach: 2,
  /** A mating face: a flat with at least this many holes through it… or
   *  two, when it is at most this share of the part's area; never larger
   *  than this, mm². */
  matingHoles: 3,
  matingSmallShare: 0.08,
  matingArea: 3000,
} as const

/** A limb's sections along one axis. */
export interface Sections {
  /** The axis through the sections' centres, at the middle of the limb. */
  origin: Vec3
  direction: Vec3
  /** The limb's length along the axis, and where it runs, from `origin`. */
  length: number
  tMin: number
  tMax: number
  /** Median section diameter, and its spread (sd over mean) along the axis,
   *  over the inner sections. */
  girth: number
  girthSpread: number
  /** Median of each section's radius sd over its mean. */
  roundness: number
  /** Median of each section's narrow width over its wide. */
  flatness: number
  /** Median share of the turn each section reaches round. */
  coverage: number
  /** Sections read. */
  count: number
}

/** Sections across the axis, `SECTIONS` of them. */
const SECTIONS = 10
/** A section is read from this many vertices at least. */
const SECTION_LEAST = 8
/** A vertex whose normal lies within this (cosine) of the axis is on an end
 *  cap, not the side, and is left out of the sections. */
const CAP_COS = 0.7
/** Steps round the axis a section's reach is read in. */
const TURN_BINS = 16

/** The limb's sections along `direction` (a unit vector) — see Sections. */
export function sectionsAlong(g: MeshGraph, vs: Uint32Array, direction: Vec3, centroid: Vec3): Sections {
  const P = g.positions, N = g.normals
  const d = unit3(direction)
  const [u, w] = orthoBasis(d)
  let tMin = Infinity, tMax = -Infinity
  for (const v of vs) {
    const t = (P[v * 3] - centroid[0]) * d[0] + (P[v * 3 + 1] - centroid[1]) * d[1] + (P[v * 3 + 2] - centroid[2]) * d[2]
    if (t < tMin) tMin = t
    if (t > tMax) tMax = t
  }
  const length = Math.max(tMax - tMin, 1e-9)
  const bins: number[][] = Array.from({ length: SECTIONS }, () => [])
  for (const v of vs) {
    if (Math.abs(N[v * 3] * d[0] + N[v * 3 + 1] * d[1] + N[v * 3 + 2] * d[2]) > CAP_COS) continue
    const t = (P[v * 3] - centroid[0]) * d[0] + (P[v * 3 + 1] - centroid[1]) * d[1] + (P[v * 3 + 2] - centroid[2]) * d[2]
    bins[Math.min(SECTIONS - 1, Math.floor(((t - tMin) / length) * SECTIONS))].push(v)
  }
  const diam: number[] = [], inner: number[] = [], round: number[] = [], flat: number[] = [], cover: number[] = []
  const centre: Vec3 = [0, 0, 0]
  let centres = 0
  bins.forEach((b, k) => {
    if (b.length < SECTION_LEAST) return
    const step = Math.max(1, b.length / 600)
    const pu: number[] = [], pv: number[] = []
    for (let i = 0; i < b.length; i += step) {
      const v = b[Math.floor(i)]
      const x = P[v * 3] - centroid[0], y = P[v * 3 + 1] - centroid[1], z = P[v * 3 + 2] - centroid[2]
      pu.push(x * u[0] + y * u[1] + z * u[2])
      pv.push(x * w[0] + y * w[1] + z * w[2])
    }
    const c = fitCircle2d(pu, pv)
    if (!c || !(c.r > 0)) return
    let s = 0, ss = 0
    const turn = new Uint8Array(TURN_BINS)
    let mu = 0, mv = 0
    for (let i = 0; i < pu.length; i++) {
      const r = Math.hypot(pu[i] - c.cu, pv[i] - c.cv)
      s += r
      ss += r * r
      turn[Math.min(TURN_BINS - 1, Math.floor(((Math.atan2(pv[i] - c.cv, pu[i] - c.cu) + Math.PI) / (2 * Math.PI)) * TURN_BINS))] = 1
      mu += pu[i]
      mv += pv[i]
    }
    const m = pu.length
    const mean = s / m
    const sd = Math.sqrt(Math.max(0, ss / m - mean * mean))
    // The section's widths: its points' spread along its own two axes.
    mu /= m
    mv /= m
    let a = 0, b2 = 0, cc = 0
    for (let i = 0; i < m; i++) {
      const x = pu[i] - mu, y = pv[i] - mv
      a += x * x
      b2 += x * y
      cc += y * y
    }
    const tr = (a + cc) / 2, det = Math.sqrt(Math.max(0, ((a - cc) / 2) ** 2 + b2 * b2))
    const hi = tr + det, lo = Math.max(0, tr - det)
    let filled = 0
    for (const x of turn) filled += x
    const coverage = filled / TURN_BINS
    if (coverage >= 0.5) {
      diam.push(2 * mean)
      if (k > 0 && k < SECTIONS - 1) inner.push(2 * mean)
      // The axis runs through the round sections' centres.
      for (let j = 0; j < 3; j++) centre[j] += c.cu * u[j] + c.cv * w[j]
      centres++
    }
    round.push(sd / mean)
    flat.push(hi > 0 ? Math.sqrt(lo / hi) : 0)
    cover.push(coverage)
  })
  const median = (xs: number[]) => {
    if (!xs.length) return Number.NaN
    const s = [...xs].sort((x, y) => x - y)
    return s[s.length >> 1]
  }
  const use = inner.length >= 2 ? inner : diam
  const girth = median(use)
  let spread = Number.NaN
  if (use.length >= 2) {
    const mean = use.reduce((x, y) => x + y, 0) / use.length
    spread = Math.sqrt(use.reduce((x, y) => x + (y - mean) ** 2, 0) / use.length) / mean
  } else if (use.length === 1) spread = 0
  const off: Vec3 = centres ? [centre[0] / centres, centre[1] / centres, centre[2] / centres] : [0, 0, 0]
  const mid = (tMin + tMax) / 2
  const origin: Vec3 = [centroid[0] + off[0] + mid * d[0], centroid[1] + off[1] + mid * d[1], centroid[2] + off[2] + mid * d[2]]
  return {
    origin,
    direction: d,
    length,
    tMin: tMin - mid,
    tMax: tMax - mid,
    girth,
    girthSpread: spread,
    roundness: median(round),
    flatness: median(flat),
    coverage: median(cover),
    count: round.length,
  }
}

/** What a limb reads as. */
export interface LimbReading {
  limb: Limb
  /** Along its principal axis, and about the axis its normals give. */
  long: Sections
  turn: Sections
  /** It meets one other limb at most. */
  leaf: boolean
  /** Where it meets the rest, as a share of its length from the nearer end
   *  of each axis (0 at an end, 0.5 in the middle); 0 when it meets
   *  nothing. */
  endLong: number
  endTurn: number
  /** Unit vectors along each axis from where it meets the rest towards its
   *  free end; along the axis as found when it meets nothing. */
  freeLong: Vec3
  freeTurn: Vec3
  scores: { handle: number; knob: number; lever: number }
}

/** A limb read along its two axes and scored. */
export function readLimb(g: MeshGraph, limb: Limb, share: Float32Array): LimbReading {
  const L = SMART_LIMITS
  const pa = principalAxes(g.positions, limb.vertices, share)
  const long = sectionsAlong(g, limb.vertices, pa.axes[0], pa.centroid)
  const na = normalAxis(g.normals, limb.vertices, share)
  const turn = sectionsAlong(g, limb.vertices, na.axis, pa.centroid)
  // Where it meets the rest: its junctions weighed by their length.
  const nb = limb.neighbours
  const at: Vec3 = [0, 0, 0]
  let edges = 0
  for (const x of nb) {
    for (let k = 0; k < 3; k++) at[k] += x.at[k] * x.edges
    edges += x.edges
  }
  const meet = (s: Sections): { end: number; free: Vec3 } => {
    if (!edges) return { end: 0, free: s.direction }
    const t = dot3([at[0] / edges - s.origin[0], at[1] / edges - s.origin[1], at[2] / edges - s.origin[2]], s.direction)
    const f = (t - s.tMin) / (s.tMax - s.tMin)
    const free: Vec3 = f > 0.5 ? [-s.direction[0], -s.direction[1], -s.direction[2]] : s.direction
    return { end: Math.max(0, Math.min(f, 1 - f)), free }
  }
  const ml = meet(long), mt = meet(turn)
  const leaf = nb.length <= 1
  const atEnd = (e: number) => (leaf ? 1 : 0) * ramp(e, L.endShare[1], L.endShare[0])
  const handle =
    ramp(long.length, L.handleLength[0], L.handleLength[1]) *
    band(long.girth, L.handleGirth[0], L.handleGirth[1], L.handleGirthSoft) *
    ramp(long.length / long.girth, L.handleSlender[0], L.handleSlender[1]) *
    ramp(long.girthSpread, L.steady[1], L.steady[0]) *
    ramp(long.flatness, L.handleFlat[0], L.handleFlat[1]) *
    ramp(long.coverage, L.wraps[0], L.wraps[1]) *
    atEnd(ml.end)
  const knob =
    ramp(turn.length / turn.girth, L.knobShort[1], L.knobShort[0]) *
    band(turn.girth, L.knobGirth[0], L.knobGirth[1], L.knobGirthSoft) *
    ramp(turn.roundness, L.knobRound[1], L.knobRound[0]) *
    ramp(turn.coverage, L.wraps[0], L.wraps[1]) *
    atEnd(mt.end)
  // A lever's width is its sections' wide side: the girth reads the round
  // a flat section would fit, so the width is taken from the spreads.
  const width = 2 * Math.sqrt(Math.max(pa.spreads[1], 0)) * Math.sqrt(3)
  const lever =
    ramp(long.length, L.leverLength[0], L.leverLength[1]) *
    ramp(long.length / Math.max(width, 1e-9), L.leverSlender[0], L.leverSlender[1]) *
    ramp(long.flatness, L.leverFlat[0], L.leverFlat[1]) *
    atEnd(ml.end)
  return { limb, long, turn, leaf, endLong: ml.end, endTurn: mt.end, freeLong: ml.free, freeTurn: mt.free, scores: { handle, knob, lever } }
}

/** Whether the radius about an axis repeats along it as a helix: the best
 *  pitch and hand, the share of the radius's spread the helix explains, the
 *  ridges' depth, and a score from those. */
export interface ThreadReading {
  score: number
  pitch: number
  /** 1 right-handed, −1 left (about the axis as given). */
  hand: 1 | -1
  explained: number
  depth: number
  /** The axis it was read about. */
  origin: Vec3
  direction: Vec3
}

/** Points the thread is read from, at most. */
const THREAD_SAMPLE = 5000
/** Phase steps a pitch is tried in. */
const THREAD_BINS = 12
/** Pitches tried: each this factor on the last. */
const THREAD_STEP = 1.015

/** The thread reading of a set of vertices about an axis — see
 *  ThreadReading. Null when the set is too short or too few. */
export function readThread(g: MeshGraph, vs: Uint32Array, direction: Vec3): ThreadReading | null {
  const L = SMART_LIMITS
  const P = g.positions, N = g.normals
  const d = unit3(direction)
  const side: number[] = []
  const step = Math.max(1, vs.length / THREAD_SAMPLE)
  for (let i = 0; i < vs.length; i += step) {
    const v = vs[Math.floor(i)]
    if (Math.abs(N[v * 3] * d[0] + N[v * 3 + 1] * d[1] + N[v * 3 + 2] * d[2]) < 0.9) side.push(v)
  }
  if (side.length < 60) return null
  const c = fitCylinderOnAxis(P, side, d)
  if (!c) return null
  const [u, w] = orthoBasis(d)
  const n = side.length
  const t = new Float64Array(n), th = new Float64Array(n), r = new Float64Array(n)
  let tMin = Infinity, tMax = -Infinity, mean = 0
  for (let i = 0; i < n; i++) {
    const v = side[i]
    const x = P[v * 3] - c.px, y = P[v * 3 + 1] - c.py, z = P[v * 3 + 2] - c.pz
    t[i] = x * d[0] + y * d[1] + z * d[2]
    const a = x * u[0] + y * u[1] + z * u[2], b = x * w[0] + y * w[1] + z * w[2]
    th[i] = Math.atan2(b, a) / (2 * Math.PI)
    r[i] = Math.hypot(a, b)
    tMin = Math.min(tMin, t[i])
    tMax = Math.max(tMax, t[i])
    mean += r[i] / n
  }
  let total = 0
  for (let i = 0; i < n; i++) total += (r[i] - mean) ** 2
  if (!(total > 0)) return null
  const sum = new Float64Array(THREAD_BINS), cnt = new Float64Array(THREAD_BINS)
  let best = { explained: 0, pitch: 0, hand: 1 as 1 | -1, depth: 0 }
  for (let pitch = L.threadPitch[0]; pitch <= L.threadPitch[1]; pitch *= THREAD_STEP) {
    if (tMax - tMin < L.threadTurns * pitch) break
    for (const hand of [1, -1] as const) {
      sum.fill(0)
      cnt.fill(0)
      for (let i = 0; i < n; i++) {
        const ph = (t[i] / pitch - hand * th[i]) % 1
        const b = Math.min(THREAD_BINS - 1, Math.floor((ph < 0 ? ph + 1 : ph) * THREAD_BINS))
        sum[b] += r[i]
        cnt[b]++
      }
      let between = 0, lo = Infinity, hi = -Infinity
      for (let b = 0; b < THREAD_BINS; b++) {
        if (!cnt[b]) continue
        const m = sum[b] / cnt[b]
        between += cnt[b] * (m - mean) ** 2
        lo = Math.min(lo, m)
        hi = Math.max(hi, m)
      }
      const explained = between / total
      if (explained > best.explained) best = { explained, pitch, hand, depth: hi - lo }
    }
  }
  if (!best.pitch) return null
  // How much the turn alone explains: a square or a flat-sided section's
  // radius follows the turn, a thread's does not (at any one angle it runs
  // through its whole profile along the axis) — so a section that is not
  // round is not taken for a thread whatever pitch fits it best.
  const tb = 24
  const tSum = new Float64Array(tb), tCnt = new Float64Array(tb)
  for (let i = 0; i < n; i++) {
    const b = Math.min(tb - 1, Math.floor((th[i] + 0.5) * tb))
    tSum[b] += r[i]
    tCnt[b]++
  }
  let byTurn = 0
  for (let b = 0; b < tb; b++) if (tCnt[b]) byTurn += tCnt[b] * (tSum[b] / tCnt[b] - mean) ** 2
  byTurn /= total
  const score =
    ramp(best.explained, L.threadExplained[0], L.threadExplained[1]) *
    ramp(best.depth, L.threadDepth[0], L.threadDepth[1]) *
    ramp(byTurn, L.threadByTurn[1], L.threadByTurn[0]) *
    ramp(best.depth / mean, L.threadDepthShare[1], L.threadDepthShare[0])
  return { score, pitch: best.pitch, hand: best.hand, explained: best.explained, depth: best.depth, origin: [c.px, c.py, c.pz], direction: d }
}

/** A part found, before its mapping is chosen: what SmartPart holds but the
 *  mapping, with the frame the mapping is made from. */
export interface Candidate {
  kind: PartKind
  score: number
  vertices: Uint32Array
  area: number
  note: string
  axis?: { origin: Vec3; direction: Vec3 }
  length?: number
  girth?: number
  girthSpread?: number
  /** For a flat: its plane, and its long direction in it. */
  plane?: { origin: Vec3; normal: Vec3; u: Vec3 }
  /** Where it came from: a limb's id or a face's. */
  from: { limb: number } | { face: number }
}

const f1 = (x: number) => (Number.isFinite(x) ? x.toFixed(1) : 'nan')
const f2 = (x: number) => (Number.isFinite(x) ? x.toFixed(2) : 'nan')

/** The limbs as handles, knobs, levers, threads or nothing in particular. */
export function limbCandidates(g: MeshGraph, set: LimbSet, share: Float32Array): Candidate[] {
  const out: Candidate[] = []
  for (const limb of set.limbs) {
    const r = readLimb(g, limb, share)
    const thread = readThread(g, limb.vertices, r.long.direction)
    const base = { vertices: limb.vertices, area: limb.area, from: { limb: limb.id } }
    if (thread && thread.score >= 0.5) {
      out.push({
        ...base,
        kind: 'thread',
        score: thread.score,
        axis: { origin: thread.origin, direction: thread.direction },
        length: r.long.length,
        girth: r.long.girth,
        note: `thread pitch=${f2(thread.pitch)} depth=${f2(thread.depth)} explained=${f2(thread.explained)}`,
      })
      continue
    }
    const { handle, knob, lever } = r.scores
    const best = Math.max(handle, knob, lever)
    if (best >= 0.5 && best === handle) {
      out.push({
        ...base,
        kind: 'handle',
        score: handle,
        axis: { origin: r.long.origin, direction: r.freeLong },
        length: r.long.length,
        girth: r.long.girth,
        girthSpread: r.long.girthSpread,
        note: `handle length=${f1(r.long.length)} girth=${f1(r.long.girth)} spread=${f2(r.long.girthSpread)} flat=${f2(r.long.flatness)} end=${f2(r.endLong)}`,
      })
    } else if (best >= 0.5 && best === knob) {
      out.push({
        ...base,
        kind: 'knob',
        score: knob,
        axis: { origin: r.turn.origin, direction: r.freeTurn },
        length: r.turn.length,
        girth: r.turn.girth,
        girthSpread: r.turn.girthSpread,
        note: `knob height=${f1(r.turn.length)} girth=${f1(r.turn.girth)} round=${f2(r.turn.roundness)} end=${f2(r.endTurn)}`,
      })
    } else if (best >= 0.5) {
      const pa = principalAxes(g.positions, limb.vertices, share)
      out.push({
        ...base,
        kind: 'lever',
        score: lever,
        axis: { origin: r.long.origin, direction: r.freeLong },
        length: r.long.length,
        girth: r.long.girth,
        girthSpread: r.long.girthSpread,
        plane: { origin: r.long.origin, normal: pa.axes[2], u: r.long.direction },
        note: `lever length=${f1(r.long.length)} flat=${f2(r.long.flatness)} end=${f2(r.endLong)}`,
      })
    } else {
      out.push({
        ...base,
        kind: 'other',
        score: 0,
        axis: { origin: r.long.origin, direction: r.long.direction },
        length: r.long.length,
        girth: r.long.girth,
        girthSpread: r.long.girthSpread,
        note: `limb length=${f1(r.long.length)} girth=${f1(r.long.girth)} handle=${f2(handle)} knob=${f2(knob)} lever=${f2(lever)}`,
      })
    }
  }
  return out
}

/** The faces as faces, the bed, bores, threads, mating faces and detail. */
export function faceCandidates(g: MeshGraph, set: FaceSet, up: Vec3): Candidate[] {
  const L = SMART_LIMITS
  const out: Candidate[] = []
  const faces = set.faces
  const total = faces.reduce((s, f) => s + f.area, 0)
  const upU = unit3(up)
  let low = Infinity
  for (let v = 0; v < g.vertexCount; v++) low = Math.min(low, g.positions[v * 3] * upU[0] + g.positions[v * 3 + 1] * upU[1] + g.positions[v * 3 + 2] * upU[2])

  // Bores first: the mating faces are read from them.
  const bores: { face: Face; point: Vec3; axis: Vec3; radius: number }[] = []
  for (const f of faces) {
    const s = f.shape
    if (s.kind !== 'cylinder' && s.kind !== 'cone') continue
    if (!s.inward || s.radius > L.boreRadius) continue
    if (s.kind === 'cone' && s.halfAngleDeg > L.boreConeDeg) continue
    const score = ramp(s.arcDeg, L.boreArc[0], L.boreArc[1])
    if (score < 0.5) continue
    bores.push({ face: f, point: s.point, axis: s.axis, radius: s.radius })
    out.push({
      kind: 'bore',
      score,
      vertices: f.vertices,
      area: f.area,
      axis: { origin: s.point, direction: s.axis },
      girth: 2 * s.radius,
      note: `bore diameter=${f2(2 * s.radius)} arc=${f1(s.arcDeg)} sigma=${f2(f.sigma)}`,
      from: { face: f.id },
    })
  }

  // The bed: of the flats facing down at the bottom, the largest.
  const downCos = Math.cos(L.bedTiltDeg * (Math.PI / 180))
  let bed: Face | null = null
  for (const f of faces) {
    if (f.shape.kind !== 'plane') continue
    const n = f.shape.normal
    if (dot3(n, upU) > -downCos) continue
    if (dot3(f.shape.point, upU) - low > L.bedLow) continue
    if (!bed || f.area > bed.area) bed = f
  }

  // Faces come largest first; detail is looked for on the largest flats.
  let detailRead = 0
  for (const f of faces) {
    const s = f.shape
    if (s.kind === 'plane') {
      const [e1, e2] = flatFrame(g, f)
      const plane = { origin: f.centroid, normal: s.normal, u: e1 }
      if (f === bed) {
        out.push({ kind: 'bed', score: 1, vertices: f.vertices, area: f.area, plane, note: `bed area=${f1(f.area)} low=0`, from: { face: f.id } })
        continue
      }
      // Holes through it: bores whose axis meets it inside its outline,
      // square to it.
      let holes = 0
      for (const b of bores) {
        if (Math.abs(dot3(b.axis, s.normal)) < Math.cos(10 * (Math.PI / 180))) continue
        const along = dot3([s.point[0] - b.point[0], s.point[1] - b.point[1], s.point[2] - b.point[2]], s.normal) / dot3(b.axis, s.normal)
        const hit: Vec3 = [b.point[0] + along * b.axis[0], b.point[1] + along * b.axis[1], b.point[2] + along * b.axis[2]]
        if (insideFlat(g, f, hit, e1, e2, b.radius)) holes++
      }
      if (holes >= L.matingHoles || (holes >= 2 && f.area <= L.matingSmallShare * total)) {
        if (f.area <= L.matingArea) {
          out.push({ kind: 'mating', score: ramp(holes, 1, L.matingHoles), vertices: f.vertices, area: f.area, plane, note: `mating holes=${holes} area=${f1(f.area)}`, from: { face: f.id } })
          continue
        }
      }
      const score = ramp(f.area, L.faceArea[0], L.faceArea[1])
      if (score > 0) out.push({ kind: 'face', score, vertices: f.vertices, area: f.area, plane, note: `face area=${f1(f.area)} sigma=${f2(f.sigma)}`, from: { face: f.id } })
      if (f.area >= L.detailFaceArea && detailRead < DETAIL_FACES) {
        detailRead++
        const detail = readDetail(g, f, e1, e2, set.spacing)
        if (detail) out.push({ kind: 'detail', score: detail.score, vertices: detail.vertices, area: detail.area, plane, note: `detail depth=${f2(detail.depth)} share=${f2(detail.share)}`, from: { face: f.id } })
      }
    } else if (s.kind === 'cylinder' || s.kind === 'cone') {
      if (s.arcDeg < 270) continue
      const thread = readThread(g, f.vertices, s.axis)
      if (thread && thread.score >= 0.5)
        out.push({ kind: 'thread', score: thread.score, vertices: f.vertices, area: f.area, axis: { origin: s.point, direction: s.axis }, girth: 2 * s.radius, note: `thread pitch=${f2(thread.pitch)} depth=${f2(thread.depth)} explained=${f2(thread.explained)}`, from: { face: f.id } })
    }
  }
  return out
}

/** A flat's own two directions in its plane, the long one first. */
function flatFrame(g: MeshGraph, f: Face): [Vec3, Vec3] {
  if (f.shape.kind !== 'plane') return orthoBasis(f.normal)
  const n = f.shape.normal
  const ones = new Float32Array(g.vertexCount).fill(1)
  const pa = principalAxes(g.positions, f.vertices, ones)
  const e1 = unit3(across(pa.axes[0], n))
  const e2: Vec3 = [n[1] * e1[2] - n[2] * e1[1], n[2] * e1[0] - n[0] * e1[2], n[0] * e1[1] - n[1] * e1[0]]
  return [e1, e2]
}

/** Whether a point in a flat's plane lies within its outline grown by
 *  `margin`: inside the rectangle its vertices span. */
function insideFlat(g: MeshGraph, f: Face, q: Vec3, e1: Vec3, e2: Vec3, margin: number): boolean {
  const P = g.positions
  let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity
  for (const v of f.vertices) {
    const x = P[v * 3] - q[0], y = P[v * 3 + 1] - q[1], z = P[v * 3 + 2] - q[2]
    const a = x * e1[0] + y * e1[1] + z * e1[2], b = x * e2[0] + y * e2[1] + z * e2[2]
    a0 = Math.min(a0, a)
    a1 = Math.max(a1, a)
    b0 = Math.min(b0, b)
    b1 = Math.max(b1, b)
  }
  return a0 <= margin && a1 >= -margin && b0 <= margin && b1 >= -margin
}

/** Flats detail is looked for on, the largest first: each costs a pass over
 *  the mesh. */
const DETAIL_FACES = 12
/** Cells a detail grid is cut into along its long side, at most. */
const DETAIL_CELLS = 256

/**
 * Fine relief on a flat — lettering, a logo, knurled marks: the heights of
 * the surface over the flat's outline (the flat's own vertices and any other
 * surface within reach of its plane, inside its outline: a CAD part's raised
 * letters are faces of their own), less the surface round each cell
 * (geometry/heightGrid reliefGrid). Where that leaves relief deeper than
 * detailDepth over a share of the flat neither nothing nor most of it, the
 * vertices there are detail.
 */
function readDetail(g: MeshGraph, f: Face, e1: Vec3, e2: Vec3, spacing: number): { vertices: Uint32Array; area: number; depth: number; share: number; score: number } | null {
  if (f.shape.kind !== 'plane') return null
  const L = SMART_LIMITS
  const P = g.positions, N = g.normals
  const n = f.shape.normal, o = f.shape.point
  const coord = (v: number) => {
    const x = P[v * 3] - o[0], y = P[v * 3 + 1] - o[1], z = P[v * 3 + 2] - o[2]
    return [x * e1[0] + y * e1[1] + z * e1[2], x * e2[0] + y * e2[1] + z * e2[2], x * n[0] + y * n[1] + z * n[2]]
  }
  let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity
  for (const v of f.vertices) {
    const [a, b] = coord(v)
    a0 = Math.min(a0, a)
    a1 = Math.max(a1, a)
    b0 = Math.min(b0, b)
    b1 = Math.max(b1, b)
  }
  const cell = Math.max(spacing, (a1 - a0) / DETAIL_CELLS, (b1 - b0) / DETAIL_CELLS)
  const cols = Math.max(1, Math.ceil((a1 - a0) / cell) + 1), rows = Math.max(1, Math.ceil((b1 - b0) / cell) + 1)
  if (cols < 8 || rows < 8) return null
  const cellOf = (a: number, b: number) => {
    const c = Math.floor((a - a0) / cell), r = Math.floor((b - b0) / cell)
    return c < 0 || r < 0 || c >= cols || r >= rows ? -1 : r * cols + c
  }
  // The flat's outline: the cells its own vertices cover, with what they
  // ring (a letter's hole in a CAD face) filled in.
  const own = new Uint8Array(cols * rows)
  for (const v of f.vertices) {
    const [a, b] = coord(v)
    const k = cellOf(a, b)
    if (k >= 0) own[k] = 1
  }
  const outside = new Uint8Array(cols * rows)
  const stack: number[] = []
  for (let c = 0; c < cols; c++) stack.push(c, (rows - 1) * cols + c)
  for (let r = 0; r < rows; r++) stack.push(r * cols, r * cols + cols - 1)
  while (stack.length) {
    const k = stack.pop()!
    if (outside[k] || own[k]) continue
    outside[k] = 1
    const c = k % cols, r = (k - c) / cols
    if (c > 0) stack.push(k - 1)
    if (c + 1 < cols) stack.push(k + 1)
    if (r > 0) stack.push(k - cols)
    if (r + 1 < rows) stack.push(k + cols)
  }
  // The surface facing out over the outline (not the far side of a plate
  // seen through it).
  const cand: number[] = [], candCell: number[] = [], candH: number[] = []
  for (let v = 0; v < g.vertexCount; v++) {
    if (N[v * 3] * n[0] + N[v * 3 + 1] * n[1] + N[v * 3 + 2] * n[2] < -0.2) continue
    const [a, b, h] = coord(v)
    const k = cellOf(a, b)
    if (k < 0 || outside[k]) continue
    cand.push(v)
    candCell.push(k)
    candH.push(h)
  }
  // A hole in the outline with surface in it reaching further than relief
  // does is a boss or a bore — a shaft standing out of the face, a hole
  // through it — not a letter: it is left out, as the outside is.
  const hole = new Int32Array(cols * rows).fill(-1)
  const deep: boolean[] = []
  for (let k0 = 0; k0 < cols * rows; k0++) {
    if (own[k0] || outside[k0] || hole[k0] >= 0) continue
    const id = deep.length
    deep.push(false)
    stack.push(k0)
    while (stack.length) {
      const k = stack.pop()!
      if (own[k] || outside[k] || hole[k] >= 0) continue
      hole[k] = id
      const c = k % cols, r = (k - c) / cols
      if (c > 0) stack.push(k - 1)
      if (c + 1 < cols) stack.push(k + 1)
      if (r > 0) stack.push(k - cols)
      if (r + 1 < rows) stack.push(k + cols)
    }
  }
  for (let i = 0; i < cand.length; i++) {
    const hk = hole[candCell[i]]
    if (hk >= 0 && Math.abs(candH[i]) > L.detailReach) deep[hk] = true
  }
  for (let k = 0; k < cols * rows; k++) if (hole[k] >= 0 && deep[hole[k]]) outside[k] = 1
  // How far each cell is from the outside, in cells: relief within a
  // stroke's width of the rim is the rim rounding off, or a wall rising
  // from it, not detail on the face.
  const far = new Int32Array(cols * rows).fill(-1)
  let ring: number[] = []
  for (let k = 0; k < cols * rows; k++) {
    const c = k % cols, r = (k - c) / cols
    if (outside[k]) far[k] = 0
    else if (c === 0 || r === 0 || c === cols - 1 || r === rows - 1) far[k] = 1
    if (far[k] >= 0) ring.push(k)
  }
  while (ring.length) {
    const next: number[] = []
    for (const k of ring) {
      const c = k % cols, r = (k - c) / cols
      for (const m of [c > 0 ? k - 1 : -1, c + 1 < cols ? k + 1 : -1, r > 0 ? k - cols : -1, r + 1 < rows ? k + cols : -1]) {
        if (m < 0 || far[m] >= 0) continue
        far[m] = far[k] + 1
        next.push(m)
      }
    }
    ring = next
  }
  const inner = Math.ceil(L.detailWidth / cell)
  // The heights there: the highest surface in each cell, from the surface
  // facing out — a letter's top, the face round it; not its walls, nor the
  // rim rounding over at the outline's edge cells.
  const heights = new Float32Array(cols * rows).fill(Number.NaN)
  const near: number[] = []
  for (let i = 0; i < cand.length; i++) {
    const k = candCell[i], h = candH[i]
    if (outside[k] || Math.abs(h) > L.detailReach) continue
    near.push(cand[i])
    const v = cand[i]
    if (far[k] < 2 || N[v * 3] * n[0] + N[v * 3 + 1] * n[1] + N[v * 3 + 2] * n[2] < 0.5) continue
    if (!(heights[k] >= h)) heights[k] = h
  }
  const relief = reliefGrid(heights, cols, rows, L.detailWidth / cell)
  let filled = 0, raised = 0, deepest = 0
  const marked = new Uint8Array(cols * rows)
  for (let k = 0; k < relief.length; k++) {
    if (Number.isNaN(relief[k])) continue
    filled++
    if (Math.abs(relief[k]) >= L.detailDepth && far[k] > inner) {
      raised++
      marked[k] = 1
      deepest = Math.max(deepest, Math.abs(relief[k]))
    }
  }
  if (!filled) return null
  const share = raised / filled
  if (share < 0.002 || share > 0.5) return null
  // The vertices in and next to the marked cells.
  const vs: number[] = []
  for (const v of near) {
    const [a, b] = coord(v)
    const c = Math.floor((a - a0) / cell), r = Math.floor((b - b0) / cell)
    let hit = false
    for (let dr = -1; dr <= 1 && !hit; dr++)
      for (let dc = -1; dc <= 1 && !hit; dc++) {
        const cc = c + dc, rr = r + dr
        if (cc >= 0 && rr >= 0 && cc < cols && rr < rows && marked[rr * cols + cc]) hit = true
      }
    if (hit) vs.push(v)
  }
  if (!vs.length) return null
  return { vertices: sortedSet(vs), area: raised * cell * cell, depth: deepest, share, score: ramp(deepest, L.detailDepth, 2 * L.detailDepth) }
}
