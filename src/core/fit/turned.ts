// SPDX-License-Identifier: AGPL-3.0-only
// A surface read section by section and line by line, for the tolerances a
// whole-surface number cannot give: run-out (each section turned under a
// dial about the datum axis), the straightness of an axis (the line through
// the sections' own centres) and the straightness of a surface's lines.
//
// A scan has no sections, only points: a section is a slab of them, as thin
// as the points' own spacing lets it be filled. Where the scan did not see
// the whole of one — a turn with a stretch missing, a line with a hole in it
// — what is there is still read, but the worst place may be the one not
// seen, so every answer says how many of its sections were whole and the
// caller tells a lower bound from a reading.

import type { Vec3 } from '../types'
import { cross, dot, normalize } from '../vec'
import { orthoBasis } from './linalg'
import { enclosingCylinder, minimumZone } from './minZone'

/** Most sections a feature is cut into, and most lines a wall or a face. */
const MAX_SECTIONS = 50
const MAX_LINES = 72
/** A section's or a line's width, in point spacings: narrower and chance
 *  leaves them empty. */
const WIDTH_SPACINGS = 2.5
/** And in steps between the points' own rows, for a mesh made of rings
 *  further apart than its spacing says. */
const WIDTH_ROWS = 1.25
/** The thickest a section may be, as a share of the feature's radius, and
 *  the widest a line, as shares of a turn and of a face's width: past that
 *  the points are too few for either to be one. */
const THICKEST = 0.5
const WIDEST_ARC = 1 / 8
const WIDEST_STRIP = 1 / 4
/** Points a section or a line needs to be read at all. */
const SECTION_POINTS = 12
const LINE_POINTS = 8
/** A turn is told by its angle in steps of 5°: whole when no stretch of it
 *  longer than this is missing. An offset axis draws one wave a turn, of
 *  which 45° missing hides less than a twenty-fifth. */
const TURN_BINS = 72
export const TURN_GAP_DEG = 45
/** A section's centre is told from half a turn; from less, the scan's noise
 *  moves it more than the part's error does. */
export const CENTRE_GAP_DEG = 180
/** A line's length in steps, and the longest stretch of it that may be
 *  missing, as a share. */
const LINE_BINS = 20
const LINE_GAP = 0.25
/** The share of the sections that must be whole for the worst of them to be
 *  the worst of the part. */
export const WHOLE_SHARE = 0.9

/** How much of a feature was seen: the sections or lines it was cut into,
 *  and those of them seen whole. */
export interface Seen {
  sections: number
  whole: number
}

/** Whether the worst place read can stand for the part's. */
export const seenEnough = (s: Seen): boolean => s.whole >= WHOLE_SHARE * s.sections

/** What turns about a datum axis: a wall round it, read square to itself,
 *  or a face across it, read along it. `slope` is the cone's change of
 *  radius per millimetre along the datum axis. */
export type TurnedFeature = { kind: 'cylinder' } | { kind: 'cone'; slope: number } | { kind: 'plane' }

export interface Runout extends Seen {
  /** The worst single section, mm. */
  circular: number
  /** Every point together, mm — of a cone about its own slope. */
  total: number
  /** Where the worst section reads highest. */
  at: Vec3
  /** That section: its place along the datum axis from the axis's origin,
   *  or, on a face, its radius. */
  place: number
  points: number
}

/** The points as the axis sees them: place along it, distance from it and
 *  angle round it. */
function aboutAxis(points: Float32Array, origin: Vec3, dir: Vec3) {
  const n = Math.floor(points.length / 3)
  const [u, v] = orthoBasis(dir)
  const t = new Float64Array(n)
  const rho = new Float64Array(n)
  const phi = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    const x = points[i * 3] - origin[0]
    const y = points[i * 3 + 1] - origin[1]
    const z = points[i * 3 + 2] - origin[2]
    const a = x * u[0] + y * u[1] + z * u[2]
    const b = x * v[0] + y * v[1] + z * v[2]
    t[i] = x * dir[0] + y * dir[1] + z * dir[2]
    rho[i] = Math.hypot(a, b)
    phi[i] = Math.atan2(b, a)
  }
  return { n, t, rho, phi, u, v }
}

function span(values: Float64Array): [number, number] {
  let lo = Infinity
  let hi = -Infinity
  for (const v of values) {
    if (v < lo) lo = v
    if (v > hi) hi = v
  }
  return [lo, hi]
}

/** The longest run of empty steps, taken round a ring or along a line. */
function longestGap(bins: Uint8Array, from: number, count: number, ring: boolean): number {
  let first = -1
  let last = -1
  let gap = 0
  for (let i = 0; i < count; i++) {
    if (!bins[from + i]) continue
    if (last < 0) first = i
    else gap = Math.max(gap, i - last - 1)
    last = i
  }
  if (last < 0) return count
  const ends = ring ? [count - 1 - last + first] : [first, count - 1 - last]
  return Math.max(gap, ...ends)
}

interface Cut {
  /** The section each point is in. */
  of: Uint16Array
  count: number
  points: Uint32Array
  whole: Uint8Array
  seen: Seen
  /** The middle of a section. */
  at(section: number): number
}

/** The step between the points' rows along `key`: the empty stretch that
 *  half its length lies in, or nearly nothing where the points lie at any
 *  place. A mesh made of rings has its points at a few places only. */
function rowStep(key: Float64Array, lo: number, hi: number): number {
  const bins = 1024
  const taken = new Uint8Array(bins)
  const scale = hi > lo ? bins / (hi - lo) : 0
  for (const k of key) taken[Math.min(bins - 1, Math.floor((k - lo) * scale))] = 1
  const steps: number[] = []
  let last = 0
  for (let i = 1; i < bins; i++) {
    if (!taken[i]) continue
    steps.push(i - last)
    last = i
  }
  steps.sort((a, b) => a - b)
  let sum = 0
  for (const step of steps) {
    sum += step
    if (sum >= last / 2) return (step * (hi - lo)) / bins
  }
  return 0
}

/** The points cut into sections by `key`, as thin as their `spacing` lets
 *  each be filled, with `step` (0–1) their place along what must be seen
 *  whole: the turn of a section, the length of a line. Null where that is
 *  thicker than `most`. The first and the last take in one spacing more: a
 *  fitted surface's own edge is ragged, and a section of nothing else half
 *  empty on any scan. */
function cutUp(
  key: Float64Array,
  [from, to]: [number, number],
  spacing: number,
  step: (i: number) => number,
  opts: { bins: number; ring: boolean; gap: number; least: number; count: number; most: number; ragged: boolean },
): Cut | null {
  const n = key.length
  const edge = opts.ragged ? Math.min(spacing, 0.1 * (to - from)) : 0
  const lo = from + edge
  const hi = to - edge
  const width = Math.max(WIDTH_SPACINGS * spacing, WIDTH_ROWS * rowStep(key, from, to))
  const count = Math.max(1, Math.min(opts.count, Math.floor((hi - lo) / Math.max(width, 1e-9))))
  if ((hi - lo) / count > opts.most) return null
  const of = new Uint16Array(n)
  const points = new Uint32Array(count)
  const bins = new Uint8Array(count * opts.bins)
  const scale = hi > lo ? count / (hi - lo) : 0
  for (let i = 0; i < n; i++) {
    const s = Math.min(count - 1, Math.max(0, Math.floor((key[i] - lo) * scale)))
    of[i] = s
    points[s]++
    bins[s * opts.bins + Math.min(opts.bins - 1, Math.max(0, Math.floor(step(i) * opts.bins)))] = 1
  }
  const whole = new Uint8Array(count)
  let sum = 0
  for (let s = 0; s < count; s++) {
    if (points[s] < opts.least || longestGap(bins, s * opts.bins, opts.bins, opts.ring) > opts.gap * opts.bins) continue
    whole[s] = 1
    sum++
  }
  return { of, count, points, whole, seen: { sections: count, whole: sum }, at: (s) => lo + ((s + 0.5) * (hi - lo)) / count }
}

const turnOf = (phi: number): number => phi / (2 * Math.PI) + 0.5

/**
 * The run-out of `points` (packed x y z) turned about the axis through
 * `origin` along the unit `dir`. `area` is the surface's, mm², for the
 * points' spacing. Null when no section of it was seen all the way round.
 */
export function runout(points: Float32Array, feature: TurnedFeature, origin: Vec3, dir: Vec3, area: number): Runout | null {
  const { n, t, rho, phi } = aboutAxis(points, origin, dir)
  if (n < SECTION_POINTS) return null
  const face = feature.kind === 'plane'
  const key = face ? rho : t
  const [lo, hi] = span(key)
  const reading = new Float64Array(n)
  // A cone is read square to its own wall, the change of radius its slope
  // gives taken off, which would otherwise read as run-out across a slab.
  const slope = feature.kind === 'cone' ? feature.slope : 0
  const square = 1 / Math.hypot(1, slope)
  for (let i = 0; i < n; i++) reading[i] = face ? t[i] : (rho[i] - slope * (t[i] - lo)) * square

  const cut = cutUp(key, [lo, hi], Math.sqrt(area / n), (i) => turnOf(phi[i]), {
    bins: TURN_BINS,
    ring: true,
    gap: TURN_GAP_DEG / 360,
    least: SECTION_POINTS,
    count: MAX_SECTIONS,
    most: THICKEST * span(rho)[1],
    ragged: true,
  })
  if (!cut || cut.seen.whole === 0) return null
  const low = new Float64Array(cut.count).fill(Infinity)
  const high = new Float64Array(cut.count).fill(-Infinity)
  const top = new Int32Array(cut.count).fill(-1)
  const lean = leanOf(cut, (i) => turnOf(phi[i]), reading)
  for (let i = 0; i < n; i++) {
    const s = cut.of[i]
    const e = reading[i] - lean[s] * (key[i] - cut.at(s))
    if (e < low[s]) low[s] = e
    if (e > high[s]) {
      high[s] = e
      top[s] = i
    }
  }
  let worst = 0
  for (let s = 1; s < cut.count; s++) if (high[s] - low[s] > high[worst] - low[worst]) worst = s
  const [least, most] = span(reading)
  const i = top[worst] * 3
  return {
    ...cut.seen,
    // One section is no wider than all of them: what the lean taken off
    // adds by chance is not kept.
    circular: Math.min(most - least, Math.max(0, high[worst] - low[worst])),
    total: most - least,
    at: [points[i], points[i + 1], points[i + 2]],
    place: cut.at(worst),
    points: n,
  }
}

/** How the readings change along the feature at each section: a taper or a
 *  dish, which a section's own thickness would show as run-out and a dial
 *  held in one place does not meet. Taken from the means of the sections
 *  either side, each the mean of its turn step by step so that chance in
 *  where the points lie round it does not count; none beside a section not
 *  seen whole. */
function leanOf(cut: Cut, turn: (i: number) => number, reading: Float64Array): Float64Array {
  const sum = new Float64Array(cut.count * TURN_BINS)
  const hits = new Uint32Array(cut.count * TURN_BINS)
  for (let i = 0; i < reading.length; i++) {
    const b = cut.of[i] * TURN_BINS + Math.min(TURN_BINS - 1, Math.floor(turn(i) * TURN_BINS))
    sum[b] += reading[i]
    hits[b]++
  }
  const mean = Float64Array.from(cut.whole, (whole, s) => {
    if (!whole) return NaN
    let total = 0
    let taken = 0
    for (let b = s * TURN_BINS; b < (s + 1) * TURN_BINS; b++) {
      if (!hits[b]) continue
      total += sum[b] / hits[b]
      taken++
    }
    return total / taken
  })
  return mean.map((_, s) => {
    const from = Math.max(0, s - 1)
    const to = Math.min(cut.count - 1, s + 1)
    const lean = (mean[to] - mean[from]) / (cut.at(to) - cut.at(from))
    return Number.isFinite(lean) ? lean : 0
  })
}

export interface Straightness extends Seen {
  /** The width of the zone — for an axis, its diameter — in mm. */
  width: number
  points: number
}

/**
 * The straightness of a wall's axis: the centre of the best-fit circle
 * through each section square to the fitted axis (ISO 14660-2's extracted
 * median line), and the narrowest cylinder that holds the centres. Null with
 * fewer than three sections whose centre can be told.
 */
export function axisStraightness(points: Float32Array, center: Vec3, axis: Vec3, slope: number, area: number): Straightness | null {
  const { n, t, rho, phi, u, v } = aboutAxis(points, center, axis)
  if (n < 3 * SECTION_POINTS) return null
  const cut = cutUp(t, span(t), Math.sqrt(area / n), (i) => turnOf(phi[i]), {
    bins: TURN_BINS,
    ring: true,
    gap: CENTRE_GAP_DEG / 360,
    least: SECTION_POINTS,
    count: MAX_SECTIONS,
    most: THICKEST * span(rho)[1],
    ragged: true,
  })
  if (!cut) return null
  const members = grouped(cut)
  const centres: number[] = []
  for (let s = 0; s < cut.count; s++) {
    if (!cut.whole[s]) continue
    let mid = 0
    for (const i of members[s]) mid += t[i]
    mid /= members[s].length
    // The circle, by Gauss–Newton from the fitted axis, which is a few
    // hundredths off at most: the radius a cone gains along the slab is
    // taken off each point first.
    let a = 0
    let b = 0
    for (let pass = 0; pass < 4; pass++) {
      const m = new Float64Array(9)
      const r = new Float64Array(3)
      for (const i of members[s]) {
        const x = rho[i] * Math.cos(phi[i]) - a
        const y = rho[i] * Math.sin(phi[i]) - b
        const d = Math.hypot(x, y)
        if (!(d > 0)) continue
        const row = [x / d, y / d, 1]
        const e = d - slope * (t[i] - mid)
        for (let j = 0; j < 3; j++) {
          r[j] += row[j] * e
          for (let k = 0; k < 3; k++) m[j * 3 + k] += row[j] * row[k]
        }
      }
      const step = solve3(m, r)
      if (!step) break
      a += step[0]
      b += step[1]
    }
    for (let k = 0; k < 3; k++) centres.push(center[k] + a * u[k] + b * v[k] + mid * axis[k])
  }
  if (centres.length < 9) return null
  return { ...cut.seen, width: enclosingCylinder(Float64Array.from(centres), center, axis), points: n }
}

/** The points of each section. */
function grouped(cut: Cut): Uint32Array[] {
  const out = Array.from(cut.points, (c) => new Uint32Array(c))
  const at = new Uint32Array(cut.count)
  for (let i = 0; i < cut.of.length; i++) {
    const s = cut.of[i]
    out[s][at[s]++] = i
  }
  return out
}

function solve3(m: Float64Array, r: Float64Array): Vec3 | null {
  const a: Vec3 = [m[0], m[1], m[2]]
  const b: Vec3 = [m[3], m[4], m[5]]
  const c: Vec3 = [m[6], m[7], m[8]]
  const det = dot(a, cross(b, c))
  if (!(Math.abs(det) > 1e-9)) return null
  // The matrix is symmetric, so its rows are its columns and Cramer's rule
  // reads straight off them.
  const y: Vec3 = [r[0], r[1], r[2]]
  return [dot(y, cross(b, c)) / det, dot(a, cross(y, c)) / det, dot(a, cross(b, y)) / det]
}

/** The narrowest zone of one line's points, given along, across and out of
 *  the surface: a pair of parallel planes free to lean across the line too,
 *  so the surface's lean across the strip the points come from is not read
 *  as the line's. */
function lineZone(along: Float64Array, across: Float64Array, out: Float64Array, members: Uint32Array): number {
  const p = new Float64Array(members.length * 3)
  const c: Vec3 = [0, 0, 0]
  for (let k = 0; k < members.length; k++) {
    const i = members[k]
    p[k * 3] = along[i]
    p[k * 3 + 1] = across[i]
    p[k * 3 + 2] = out[i]
    c[0] += along[i] / members.length
    c[1] += across[i] / members.length
    c[2] += out[i] / members.length
  }
  return minimumZone(p, { kind: 'plane', center: c, normal: [0, 0, 1] })?.width ?? 0
}

/**
 * The straightness of a wall's lines, those that run along its axis: the
 * worst single line's narrowest zone, each read square to the fitted wall.
 * Null when no line was seen along its length.
 */
export function wallStraightness(points: Float32Array, center: Vec3, axis: Vec3, radius: number, slope: number, area: number): Straightness | null {
  const { n, t, rho, phi } = aboutAxis(points, center, axis)
  if (n < LINE_POINTS) return null
  const [lo, hi] = span(t)
  const square = 1 / Math.hypot(1, slope)
  const out = new Float64Array(n)
  for (let i = 0; i < n; i++) out[i] = (rho[i] - slope * t[i]) * square
  const cut = cutUp(phi, [-Math.PI, Math.PI], Math.sqrt(area / n) / radius, (i) => (t[i] - lo) / (hi - lo || 1), {
    bins: LINE_BINS,
    ring: false,
    gap: LINE_GAP,
    least: LINE_POINTS,
    count: MAX_LINES,
    most: 2 * Math.PI * WIDEST_ARC,
    ragged: false,
  })
  if (!cut || cut.seen.whole === 0) return null
  const across = new Float64Array(n)
  for (let i = 0; i < n; i++) across[i] = radius * (phi[i] - cut.at(cut.of[i]))
  let width = 0
  const members = grouped(cut)
  for (let s = 0; s < cut.count; s++) if (members[s].length >= LINE_POINTS) width = Math.max(width, lineZone(t, across, out, members[s]))
  return { ...cut.seen, width, points: n }
}

/**
 * The straightness of a face's lines along the unit direction `along`, in
 * the plane through `center` with the normal `normal`: the worst line's
 * narrowest zone. How much of the face was seen cannot be said — a scan does
 * not tell a hole in the face from one in itself. Null when no line has the
 * points to read.
 */
export function faceStraightness(points: Float32Array, center: Vec3, normal: Vec3, along: Vec3, area: number): Straightness | null {
  const n = Math.floor(points.length / 3)
  const side = normalize(cross(normal, along))
  if (!side || n < LINE_POINTS) return null
  const s = new Float64Array(n)
  const w = new Float64Array(n)
  const out = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    const d: Vec3 = [points[i * 3] - center[0], points[i * 3 + 1] - center[1], points[i * 3 + 2] - center[2]]
    s[i] = dot(d, along)
    w[i] = dot(d, side)
    out[i] = dot(d, normal)
  }
  const [lo, hi] = span(w)
  const cut = cutUp(w, [lo, hi], Math.sqrt(area / n), () => 0, {
    bins: LINE_BINS,
    ring: false,
    // Any stretch may be missing: see above.
    gap: 1,
    least: LINE_POINTS,
    count: MAX_LINES,
    most: WIDEST_STRIP * (hi - lo),
    ragged: true,
  })
  if (!cut || cut.seen.whole === 0) return null
  let width = 0
  const members = grouped(cut)
  for (let k = 0; k < cut.count; k++) if (members[k].length >= LINE_POINTS) width = Math.max(width, lineZone(s, w, out, members[k]))
  return { ...cut.seen, width, points: n }
}
