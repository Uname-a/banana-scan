// SPDX-License-Identifier: AGPL-3.0-only
// The slot: two flat walls facing each other and a half-round closing either
// end — an elongated hole, and as well the key or the link of the same shape
// standing proud. Its wall is every point at one distance, the end radius,
// from a stretch of line (the spine, one end's centre to the other's) seen
// along the depth, so the whole of it is one surface with one residual: a
// slot is fitted as one feature rather than put together from two planes and
// two cylinders, and the walls hold the direction while the ends hold the
// length.
//
// Seven numbers place it: two across the depth for the centre, two tilts of
// the depth, the turn of the length about it, half the spine and the end
// radius. The normals give all of them to begin with — the depth is the
// direction they scatter least along, and the length is square to the way
// the most of them face, since the two walls are flat — and damped
// Gauss–Newton over the seven polishes that.

import type { Slot, SlotFit, Vec3 } from '../types'
import { clippedRefit, type ClippedRefit } from './clip'
import { centroidOf, normalizeOrZ, orthoBasis, projectOntoPlane, rmsOver, solveLinear } from './linalg'

/** The numbers of a fitted slot, back in the form the fit works in. */
export const slotOf = (f: Pick<SlotFit, 'center' | 'axis' | 'dir' | 'length' | 'width'>): Slot => ({
  cx: f.center[0], cy: f.center[1], cz: f.center[2],
  ax: f.axis[0], ay: f.axis[1], az: f.axis[2],
  ux: f.dir[0], uy: f.dir[1], uz: f.dir[2],
  h: Math.max(0, (f.length - f.width) / 2),
  r: f.width / 2,
})

/** Where a point lies against the slot: how far out from the spine line, the
 *  way out there along the length (`gu`) and across (`gv`), the place along
 *  the length, and the depth. Written over on every call. */
interface Place {
  d: number
  gu: number
  gv: number
  a: number
  b: number
  t: number
}
const place: Place = { d: 0, gu: 0, gv: 0, a: 0, b: 0, t: 0 }

function placeOf(s: Slot, x: number, y: number, z: number): Place {
  const dx = x - s.cx, dy = y - s.cy, dz = z - s.cz
  // Across: the depth crossed with the length, so the three are right-handed.
  const vx = s.ay * s.uz - s.az * s.uy
  const vy = s.az * s.ux - s.ax * s.uz
  const vz = s.ax * s.uy - s.ay * s.ux
  const a = dx * s.ux + dy * s.uy + dz * s.uz
  const b = dx * vx + dy * vy + dz * vz
  const past = a > s.h ? a - s.h : a < -s.h ? a + s.h : 0
  const d = Math.sqrt(past * past + b * b)
  place.d = d
  place.gu = d > 1e-12 ? past / d : 0
  place.gv = d > 1e-12 ? b / d : 0
  place.a = a
  place.b = b
  place.t = dx * s.ax + dy * s.ay + dz * s.az
  return place
}

/** A point against a slot as it is drawn — for a map measured from one:
 *  how far off the wall, straight out of it, and whether the point stands
 *  within its depth. Written into `out`, as this runs once per vertex. */
export function slotNear(fit: SlotFit, x: number, y: number, z: number, out: { offset: number; ox: number; oy: number; oz: number; inside: boolean }): void {
  const [ax, ay, az] = fit.axis, [ux, uy, uz] = fit.dir
  const h = (fit.length - fit.width) / 2
  const dx = x - fit.center[0], dy = y - fit.center[1], dz = z - fit.center[2]
  const vx = ay * uz - az * uy, vy = az * ux - ax * uz, vz = ax * uy - ay * ux
  const a = dx * ux + dy * uy + dz * uz
  const b = dx * vx + dy * vy + dz * vz
  const past = a > h ? a - h : a < -h ? a + h : 0
  const d = Math.sqrt(past * past + b * b)
  out.offset = d - fit.width / 2
  // On the spine every way across is as good, and none of them is "out".
  const gu = d > 1e-12 ? past / d : 0, gv = d > 1e-12 ? b / d : 0
  out.ox = gu * ux + gv * vx
  out.oy = gu * uy + gv * vy
  out.oz = gu * uz + gv * vz
  out.inside = d > 1e-12 && Math.abs(dx * ax + dy * ay + dz * az) <= fit.depth / 2
}

/** The signed distance from the slot's wall: positive outside it, taken
 *  across the depth, which the wall runs along without end. */
export function slotResidual(s: Slot, x: number, y: number, z: number): number {
  return placeOf(s, x, y, z).d - s.r
}

/** The cosine between a vertex normal and the way straight out of the slot at
 *  the point: positive on a key, whose material is inside, negative in a slot. */
export function slotNormalSigned(s: Slot, x: number, y: number, z: number, nx: number, ny: number, nz: number): number {
  const o = slotOutward(s, x, y, z)
  return o ? o[0] * nx + o[1] * ny + o[2] * nz : 0
}

export const slotNormalAlign = (s: Slot, x: number, y: number, z: number, nx: number, ny: number, nz: number): number =>
  Math.abs(slotNormalSigned(s, x, y, z, nx, ny, nz))

/** The unit way straight out of the slot's wall nearest a point; null on the
 *  spine, where every way across is as good. */
export function slotOutward(s: Slot, x: number, y: number, z: number): Vec3 | null {
  const { d, gu, gv } = placeOf(s, x, y, z)
  if (!(d > 1e-12)) return null
  const v = slotAcross(s)
  return [gu * s.ux + gv * v[0], gu * s.uy + gv * v[1], gu * s.uz + gv * v[2]]
}

/** The way across the slot, from one flat wall to the other. */
export const slotAcross = (s: Slot): Vec3 => [s.ay * s.uz - s.az * s.uy, s.az * s.ux - s.ax * s.uz, s.ax * s.uy - s.ay * s.ux]

function rms(positions: Float32Array, idx: ArrayLike<number>, s: Slot): number {
  return rmsOver(positions, idx, (x, y, z) => slotResidual(s, x, y, z))
}

/** The slot with its depth tilted by `ta`, `tb` towards its length and across
 *  it, its length turned by `turn` about the depth, its centre moved `ca`,
 *  `cb` along the two, and its spine and radius changed. */
function moved(s: Slot, p: Float64Array): Slot {
  const v = slotAcross(s)
  const [ca, cb, ta, tb, turn, dh, dr] = p
  const a = normalizeOrZ([s.ax + ta * s.ux + tb * v[0], s.ay + ta * s.uy + tb * v[1], s.az + ta * s.uz + tb * v[2]])
  let u: Vec3 = [s.ux + turn * v[0], s.uy + turn * v[1], s.uz + turn * v[2]]
  const k = u[0] * a[0] + u[1] * a[1] + u[2] * a[2]
  u = normalizeOrZ([u[0] - k * a[0], u[1] - k * a[1], u[2] - k * a[2]])
  return {
    cx: s.cx + ca * s.ux + cb * v[0],
    cy: s.cy + ca * s.uy + cb * v[1],
    cz: s.cz + ca * s.uz + cb * v[2],
    ax: a[0], ay: a[1], az: a[2],
    ux: u[0], uy: u[1], uz: u[2],
    // A spine of no length is a round hole, and one of less is nothing.
    h: Math.max(0, s.h + dh),
    r: s.r + dr,
  }
}

/** Geometric refinement of all seven numbers by damped Gauss–Newton. The
 *  distance out from the spine is a nearest-point distance, so its slopes are
 *  the outward direction's own parts: moving the centre along the length
 *  takes `gu` off it, tilting the depth moves a point at depth t by t times
 *  the tilt, and lengthening the spine reaches only the points past its ends. */
export function refineSlotGeometric(positions: Float32Array, idx: ArrayLike<number>, init: Slot, maxIter = 40): Slot {
  const n = idx.length
  if (n < 12) return init
  // About the middle of the points: a tilt turns the slot about its centre,
  // and a centre away from them would trade tilts against moves.
  const mean = centroidOf(positions, idx)
  const t0 = (mean[0] - init.cx) * init.ax + (mean[1] - init.cy) * init.ay + (mean[2] - init.cz) * init.az
  let s: Slot = { ...init, cx: init.cx + t0 * init.ax, cy: init.cy + t0 * init.ay, cz: init.cz + t0 * init.az }
  let cost = rms(positions, idx, s)
  if (!Number.isFinite(cost)) return init
  const P = 7
  const jtj = new Float64Array(P * P)
  const jtf = new Float64Array(P)
  const row = new Float64Array(P)
  const damped = new Float64Array(P * P)
  const rhs = new Float64Array(P)
  let lambda = 1e-6
  for (let iter = 0; iter < maxIter; iter++) {
    jtj.fill(0)
    jtf.fill(0)
    for (let i = 0; i < n; i++) {
      const j = idx[i] * 3
      const q = placeOf(s, positions[j], positions[j + 1], positions[j + 2])
      if (!(q.d > 1e-12)) continue
      const e = q.d - s.r
      row[0] = -q.gu
      row[1] = -q.gv
      row[2] = -q.t * q.gu
      row[3] = -q.t * q.gv
      row[4] = q.gu * q.b - q.gv * q.a
      row[5] = q.a > s.h ? -q.gu : q.a < -s.h ? q.gu : 0
      row[6] = -1
      for (let a = 0; a < P; a++) {
        jtf[a] += row[a] * e
        for (let b = a; b < P; b++) jtj[a * P + b] += row[a] * row[b]
      }
    }
    for (let a = 0; a < P; a++) for (let b = 0; b < a; b++) jtj[a * P + b] = jtj[b * P + a]
    let largest = 0
    for (let a = 0; a < P; a++) largest = Math.max(largest, jtj[a * P + a])
    let improved = false
    for (let attempt = 0; attempt < 8 && !improved; attempt++) {
      damped.set(jtj)
      // A number the points say nothing of — the turn of a slot no longer
      // than it is wide — is held where it is instead of failing the step.
      for (let a = 0; a < P; a++) damped[a * P + a] = damped[a * P + a] * (1 + lambda) + 1e-12 * largest
      for (let a = 0; a < P; a++) rhs[a] = -jtf[a]
      const delta = solveLinear(P, damped, rhs)
      if (!delta) {
        lambda = Math.max(lambda * 10, 1e-9)
        continue
      }
      const next = moved(s, delta)
      const nextCost = next.r > 0 ? rms(positions, idx, next) : Infinity
      if (nextCost < cost) {
        const size = s.h + s.r
        const step = Math.hypot(delta[0], delta[1], delta[5], delta[6]) + Math.hypot(delta[2], delta[3], delta[4]) * size
        // Nothing more to win: on points that are no slot the steps go on
        // small and long.
        const settled = step < 1e-9 * size || cost - nextCost < 1e-8 * cost
        s = next
        cost = nextCost
        lambda = Math.max(lambda / 10, 1e-12)
        improved = true
        if (settled) return s
      } else lambda = Math.max(lambda * 10, 1e-9)
    }
    if (!improved) break
  }
  return s
}

export interface SlotClippedFit extends ClippedRefit<Slot> {
  slot: Slot
}

/** Gaussian best-fit with GOM-style "used points" clipping (see
 *  `clippedRefit`), each round the geometric refinement from the last. */
export function fitSlotClipped(positions: Float32Array, idx: Uint32Array | ArrayLike<number>, k: number, init: Slot): SlotClippedFit | null {
  let current = init
  const r = clippedRefit<Slot>(
    positions,
    idx,
    k,
    (used) => {
      const next = refineSlotGeometric(positions, used, current)
      if (!(next.r > 0)) return null
      current = next
      return next
    },
    slotResidual,
  )
  return r && { ...r, slot: r.model }
}

/** Bins the ways the walls face are counted in, over half a turn. */
const FACING_BINS = 90
/** Points an estimate works on at most. */
const ESTIMATE_POINTS = 6000

/** The place a share of the way up a list: 0.5 is its median. Sorts it. */
const atShare = (values: number[], share: number): number => {
  values.sort((a, b) => a - b)
  return values[Math.min(values.length - 1, Math.max(0, Math.round(share * (values.length - 1))))]
}

/**
 * The slot whose wall these points are, given roughly which way its depth
 * runs: the length square to the way the most normals face, the width between
 * the two walls, the ends where the points stop — then polished. Null when
 * the points close round nothing.
 */
export function slotOnAxis(positions: Float32Array, normals: Float32Array, wall: ArrayLike<number>, axis: Vec3): Slot | null {
  const step = Math.max(1, Math.ceil(wall.length / ESTIMATE_POINTS))
  const idx: number[] = []
  for (let i = 0; i < wall.length; i += step) idx.push(wall[i])
  const n = idx.length
  if (n < 12) return null
  const d = normalizeOrZ(axis)
  const [eu, ev] = orthoBasis(d)
  const centre = centroidOf(positions, idx)
  const { pu, pv } = projectOntoPlane(positions, idx, centre, eu, ev)
  const facing = new Float64Array(n)
  const bins = new Float64Array(FACING_BINS)
  for (let i = 0; i < n; i++) {
    const j = idx[i] * 3
    const a = normals[j] * eu[0] + normals[j + 1] * eu[1] + normals[j + 2] * eu[2]
    const b = normals[j] * ev[0] + normals[j + 1] * ev[1] + normals[j + 2] * ev[2]
    facing[i] = Math.atan2(b, a)
    bins[Math.floor(((facing[i] / Math.PI + 2) % 1) * FACING_BINS) % FACING_BINS]++
  }
  let peak = 0
  let most = -1
  for (let k = 0; k < FACING_BINS; k++) {
    const at = (i: number) => bins[(k + i + FACING_BINS) % FACING_BINS]
    const sum = at(-1) + 2 * at(0) + at(1)
    if (sum > most) {
      most = sum
      peak = ((k + 0.5) / FACING_BINS) * Math.PI
    }
  }
  // The mean of the normals about the peak, doubled so that the two walls,
  // which face opposite ways, add up.
  let sin = 0, cos = 0
  for (let i = 0; i < n; i++) {
    if (Math.cos(2 * (facing[i] - peak)) < Math.cos((16 * Math.PI) / 180)) continue
    sin += Math.sin(2 * facing[i])
    cos += Math.cos(2 * facing[i])
  }
  const across = Math.atan2(sin, cos) / 2
  // A squat slot on a coarse mesh has more normals on its ends than on its
  // walls: the way the points themselves reach furthest is tried as well.
  let suu = 0, suv = 0, svv = 0
  for (let i = 0; i < n; i++) {
    suu += pu[i] * pu[i]
    suv += pu[i] * pv[i]
    svv += pv[i] * pv[i]
  }
  const reach = 0.5 * Math.atan2(2 * suv, suu - svv) + Math.PI / 2

  let best: Slot | null = null
  let bestCost = Infinity
  for (const angle of [across, reach]) {
    // b across the slot, a along it.
    const cb = Math.cos(angle), sb = Math.sin(angle)
    const as: number[] = []
    const bs: number[] = []
    const up: number[] = []
    const down: number[] = []
    for (let i = 0; i < n; i++) {
      const b = pu[i] * cb + pv[i] * sb
      as.push(pu[i] * sb - pv[i] * cb)
      bs.push(b)
      const turn = Math.cos(facing[i] - angle)
      if (turn > 0.98) up.push(b)
      else if (turn < -0.98) down.push(b)
    }
    const walls = up.length >= 5 && down.length >= 5 ? [atShare(up, 0.5), atShare(down, 0.5)] : [atShare(bs, 0.01), atShare(bs, 0.99)]
    const lo = atShare(as, 0.003), hi = atShare(as, 0.997)
    const r = Math.abs(walls[0] - walls[1]) / 2
    if (!(r > 0) || !(hi > lo)) continue
    const a0 = (lo + hi) / 2, b0 = (walls[0] + walls[1]) / 2
    // Back from along and across to the plane's own two, and out of it.
    const cu = a0 * sb + b0 * cb, cv = -a0 * cb + b0 * sb
    const start: Slot = {
      cx: centre[0] + cu * eu[0] + cv * ev[0],
      cy: centre[1] + cu * eu[1] + cv * ev[1],
      cz: centre[2] + cu * eu[2] + cv * ev[2],
      ax: d[0], ay: d[1], az: d[2],
      ux: sb * eu[0] - cb * ev[0], uy: sb * eu[1] - cb * ev[1], uz: sb * eu[2] - cb * ev[2],
      h: Math.max((hi - lo) / 2 - r, 0.05 * r),
      r,
    }
    const fit = refineSlotGeometric(positions, idx, start, 25)
    const cost = rms(positions, idx, fit)
    if (cost < bestCost) {
      best = fit
      bestCost = cost
    }
  }
  return best
}

/** Two points on an end further apart than this round it leave a gap; a
 *  coarse mesh's own steps stay under it. */
const END_GAP_DEG = 40

/** How much of each half-round the points cover, in degrees out of 180: the
 *  end the length points away from, then the one it points to. What a gap
 *  leaves out is not counted, so an end that is square, or open, reads
 *  little or nothing. */
export function slotEndCoverage(s: Slot, positions: Float32Array, idx: ArrayLike<number>): [number, number] {
  const step = Math.max(1, Math.ceil(idx.length / 40_000))
  const angles: [number[], number[]] = [[], []]
  for (let i = 0; i < idx.length; i += step) {
    const j = idx[i] * 3
    const { a, b } = placeOf(s, positions[j], positions[j + 1], positions[j + 2])
    if (Math.abs(a) <= s.h) continue
    angles[a > 0 ? 1 : 0].push((Math.atan2(b, Math.abs(a) - s.h) * 180) / Math.PI)
  }
  return angles.map((list) => {
    if (!list.length) return 0
    list.sort((x, y) => x - y)
    let open = 0
    let last = -90
    for (const deg of [...list, 90]) {
      if (deg - last > END_GAP_DEG) open += deg - last
      last = deg
    }
    return Math.max(0, 180 - open)
  }) as [number, number]
}

/** How far the points reach along the depth, from the slot's centre. */
export function slotDepth(s: Slot, positions: Float32Array, idx: ArrayLike<number>): { min: number; max: number } {
  let min = Infinity, max = -Infinity
  for (let i = 0; i < idx.length; i++) {
    const j = idx[i] * 3
    const t = (positions[j] - s.cx) * s.ax + (positions[j + 1] - s.cy) * s.ay + (positions[j + 2] - s.cz) * s.az
    if (t < min) min = t
    if (t > max) max = t
  }
  return { min, max }
}
