// SPDX-License-Identifier: AGPL-3.0-only
// The faces of a body moved onto the scan, as numbers (Refit body): a plane,
// a cylinder, a cone or a sphere fitted to the points under it from where it
// stood, with how sure each of its numbers is; and the relations a designer
// meant — parallel, square, on one axis, in one plane, of one radius — found
// on the body as it came and kept where the scan bears them out.
//
// Every number is weighed by how sure the scan makes it. A direction shared
// by a long wall and a short bore is the wall's but for the little the bore
// knows better, and a relation is told from a real difference only past what
// the scan's own scatter could have made of it.
//
// No kernel here: kernelRefit.ts makes the body of these surfaces.

import { orthoBasis, solveLinear, symmetricEigenN } from '../../../src/core/fit/linalg'
import type { Vec3 } from '../../../src/core/types'
import { addScaled, cross, dot, len, normalize, scale, sub } from '../../../src/core/vec'
import type { Giving } from './refitCorners'

/** A face's surface: `dir` a plane's normal out of the material, a round
 *  one's axis — a cone's the way it opens. `r` is a cone's at `at`. */
export type Surf =
  | { kind: 'plane'; at: Vec3; dir: Vec3 }
  | { kind: 'cylinder'; at: Vec3; dir: Vec3; r: number }
  | { kind: 'cone'; at: Vec3; dir: Vec3; r: number; half: number }
  | { kind: 'sphere'; at: Vec3; r: number }

const DEG = 180 / Math.PI
/** The fewest points a face is fitted by. */
export const LEAST_POINTS = 12
/** A scatter under this is no scatter: a body meshed for a scan, mm. */
const LEAST_SIGMA = 1e-4

/** What of a surface may move: its direction, its place, its radius, a
 *  cone's half angle. */
export interface Free { dir: boolean; place: boolean; r: boolean; half: boolean }

export const directionOf = (s: Surf): Vec3 | null => (s.kind === 'sphere' ? null : s.dir)

/** How far a point lies off a surface: out of a plane's material, out from a
 *  round one's axis or centre positive. */
export function offSurface(s: Surf, p: Vec3): number {
  const w = sub(p, s.at)
  if (s.kind === 'plane') return dot(w, s.dir)
  if (s.kind === 'sphere') return len(w) - s.r
  const h = dot(w, s.dir)
  const rho = len(addScaled(w, s.dir, -h))
  if (s.kind === 'cylinder') return rho - s.r
  return (rho - s.r) * Math.cos(s.half) - h * Math.sin(s.half)
}

/** The same surface told from the place on it, or on its axis, nearest `p`. */
export function toldFrom(s: Surf, p: Vec3): Surf {
  if (s.kind === 'sphere') return s
  const w = sub(p, s.at)
  const h = dot(w, s.dir)
  if (s.kind === 'plane') return { ...s, at: addScaled(p, s.dir, -h) }
  const at = addScaled(s.at, s.dir, h)
  return s.kind === 'cylinder' ? { ...s, at } : { ...s, at, r: s.r + h * Math.tan(s.half) }
}

/** The numbers a surface is moved by, and which of them each part is:
 *  two leans of its direction, then its place, then its size. */
const LAYOUT = {
  plane: { n: 3, dir: [0, 1], place: [2], r: [], half: [] },
  cylinder: { n: 5, dir: [0, 1], place: [2, 3], r: [4], half: [] },
  cone: { n: 6, dir: [0, 1], place: [2, 3], r: [4], half: [5] },
  sphere: { n: 4, dir: [], place: [0, 1, 2], r: [3], half: [] },
} as const

/** The slopes of offSurface over the surface's numbers, into `out`. */
function slopes(s: Surf, u: Vec3, v: Vec3, p: Vec3, out: Float64Array): void {
  const w = sub(p, s.at)
  if (s.kind === 'plane') {
    out[0] = dot(w, u)
    out[1] = dot(w, v)
    out[2] = -1
    return
  }
  if (s.kind === 'sphere') {
    const l = len(w) || 1
    for (let c = 0; c < 3; c++) out[c] = -w[c] / l
    out[3] = -1
    return
  }
  const h = dot(w, s.dir)
  const across = addScaled(w, s.dir, -h)
  const rho = len(across) || 1e-12
  const [eu, ev] = [dot(across, u) / rho, dot(across, v) / rho]
  const [c, n] = s.kind === 'cone' ? [Math.cos(s.half), Math.sin(s.half)] : [1, 0]
  out[0] = -h * eu * c - rho * eu * n
  out[1] = -h * ev * c - rho * ev * n
  out[2] = -eu * c
  out[3] = -ev * c
  out[4] = -c
  if (s.kind === 'cone') out[5] = -(rho - s.r) * n - h * c
}

/** The surface with its numbers moved by `d`. */
function movedBy(s: Surf, u: Vec3, v: Vec3, d: ArrayLike<number>): Surf {
  if (s.kind === 'sphere') return { ...s, at: [s.at[0] + d[0], s.at[1] + d[1], s.at[2] + d[2]], r: s.r + d[3] }
  const dir = normalize(addScaled(addScaled(s.dir, u, d[0]), v, d[1])) ?? s.dir
  if (s.kind === 'plane') return { ...s, dir, at: addScaled(s.at, s.dir, d[2]) }
  const at = addScaled(addScaled(s.at, u, d[2]), v, d[3])
  return s.kind === 'cylinder' ? { ...s, dir, at, r: s.r + d[4] } : { ...s, dir, at, r: s.r + d[4], half: s.half + d[5] }
}

/** A surface fitted: what it is, the information its numbers were found
 *  with (n × n, per mm²), and how the points lie about it. */
export interface Fitted {
  surf: Surf
  info: Float64Array
  /** The scatter of the points that are its own, mm. */
  sigma: number
  /** The share of the points that are its own. */
  share: number
  /** How far the points of a patch of it lie off it together, mm: what of
   *  the scatter is no scatter — a warp, a step, a scan smoothed. */
  drift: number
  /** The points' weights, summed. */
  weight: number
}

/** How far the points of one patch of a surface lie off it together, over
 *  all its patches, mm: nothing where the points scatter each its own way,
 *  and the whole of it where the surface is of another shape. The hundredth
 *  furthest off are strays. */
export function driftOf(s: Surf, points: ArrayLike<number>, counts: (i: number) => boolean = () => true): number {
  const count = Math.floor(points.length / 3)
  const axis: Vec3 = s.kind === 'sphere' ? [0, 0, 1] : s.dir
  const [u, v] = orthoBasis(axis)
  const all: { a: number; b: number; off: number }[] = []
  for (let i = 0; i < count; i++) {
    if (!counts(i)) continue
    const p: Vec3 = [points[3 * i], points[3 * i + 1], points[3 * i + 2]]
    const w = sub(p, s.at)
    const [x, y] = [dot(w, u), dot(w, v)]
    all.push(s.kind === 'plane' ? { a: x, b: y, off: offSurface(s, p) } : { a: Math.atan2(y, x), b: dot(w, axis), off: offSurface(s, p) })
  }
  if (all.length < LEAST_POINTS) return 0
  const furthest = all.map((x) => Math.abs(x.off)).sort((x, y) => x - y)[Math.ceil(0.99 * all.length) - 1]
  const own = all.filter((x) => Math.abs(x.off) <= furthest)
  const box = (key: 'a' | 'b') => own.reduce(([lo, hi], x) => [Math.min(lo, x[key]), Math.max(hi, x[key])], [Infinity, -Infinity])
  const [[a0, a1], [b0, b1]] = [box('a'), box('b')]
  const PATCHES = 6
  const patches = new Map<number, { n: number; sum: number; sq: number }>()
  const cell = (x: number, lo: number, hi: number) => (hi > lo ? Math.min(PATCHES - 1, Math.floor((PATCHES * (x - lo)) / (hi - lo))) : 0)
  for (const x of own) {
    const key = cell(x.a, a0, a1) * PATCHES + cell(x.b, b0, b1)
    const p = patches.get(key) ?? { n: 0, sum: 0, sq: 0 }
    p.n++
    p.sum += x.off
    p.sq += x.off * x.off
    patches.set(key, p)
  }
  // The patches' own middles, less what their scatter alone would make them.
  let middles = 0
  let within = 0
  for (const p of patches.values()) {
    middles += (p.sum * p.sum) / p.n
    within += p.sq - (p.sum * p.sum) / p.n
  }
  const free = own.length - patches.size
  const scatter = free > 0 ? within / free : 0
  return Math.sqrt(Math.max(0, middles - patches.size * scatter) / own.length)
}

/** Fits a surface to points from where it stands, moving only what is free.
 *  Points that are not its own — a neighbour's, past an edge that moved —
 *  weigh less at every round and in the end nothing. */
export function fitSurf(start: Surf, points: ArrayLike<number>, free: Free, onlyAlong?: Vec3): Fitted | null {
  const count = Math.floor(points.length / 3)
  const at = (i: number): Vec3 => [points[3 * i], points[3 * i + 1], points[3 * i + 2]]
  if (count < LEAST_POINTS) return null
  const middle: Vec3 = [0, 0, 0]
  for (let i = 0; i < count * 3; i++) middle[i % 3] += points[i] / count
  let s = toldFrom(start, middle)
  const lay = LAYOUT[s.kind]
  const n = lay.n
  const open = [...(free.dir ? lay.dir : []), ...(free.place ? lay.place : []), ...(free.r ? lay.r : []), ...(free.half ? lay.half : [])]
  const off = new Float64Array(count)
  const weight = new Float64Array(count)
  const sorted = new Float64Array(count)
  const row = new Float64Array(n)
  let info = new Float64Array(n * n)
  let sigma = LEAST_SIGMA
  let share = 1
  const ROUNDS = 40
  for (let round = 0; round < ROUNDS; round++) {
    for (let i = 0; i < count; i++) sorted[i] = Math.abs((off[i] = offSurface(s, at(i))))
    sorted.sort()
    const spread = Math.max(LEAST_SIGMA, 1.4826 * sorted[count >> 1])
    // Absolute offs first, which a third of strays does not draw away; then
    // Tukey's weights, which leave a stray out altogether.
    const early = round < 12
    let own = 0
    let sum = 0
    for (let i = 0; i < count; i++) {
      const a = Math.abs(off[i])
      if (early) weight[i] = 1 / Math.max(a, 0.5 * spread)
      else {
        const t = a / (4.685 * spread)
        weight[i] = t < 1 ? (1 - t * t) ** 2 : 0
      }
      if (a < 3 * spread) {
        own++
        sum += off[i] * off[i]
      }
    }
    share = own / count
    // Of a bell cut off at three spreads this much is left.
    sigma = Math.max(LEAST_SIGMA, Math.sqrt(sum / Math.max(1, own - open.length)) / 0.9866)
    const [u, v] = s.kind === 'sphere' ? [[1, 0, 0] as Vec3, [0, 1, 0] as Vec3] : orthoBasis(s.dir)
    const H = new Float64Array(n * n)
    const g = new Float64Array(n)
    for (let i = 0; i < count; i++) {
      if (weight[i] === 0) continue
      slopes(s, u, v, at(i), row)
      for (let a = 0; a < n; a++) {
        g[a] -= weight[i] * row[a] * off[i]
        for (let b = 0; b < n; b++) H[a * n + b] += weight[i] * row[a] * row[b]
      }
    }
    info = H
    if (open.length === 0) {
      if (early) {
        round = 11
        continue
      }
      break
    }
    // Along one way alone, where a neighbour it runs on from holds it.
    const along = onlyAlong && s.kind === 'cylinder' && free.place ? [dot(onlyAlong, u), dot(onlyAlong, v)] : null
    const cols = along ? [...(free.dir ? lay.dir : []), -1, ...(free.r ? lay.r : [])] : open
    const m = cols.length
    const A = new Float64Array(m * m)
    const b = new Float64Array(m)
    const pick = (c: number): [number, number][] => (c >= 0 ? [[c, 1]] : [[2, along![0]], [3, along![1]]])
    cols.forEach((ca, i) => {
      for (const [x, fx] of pick(ca)) b[i] += fx * g[x]
      cols.forEach((cb, j) => {
        for (const [x, fx] of pick(ca)) for (const [y, fy] of pick(cb)) A[i * m + j] += fx * fy * H[x * n + y]
      })
    })
    for (let i = 0; i < m; i++) A[i * m + i] *= 1 + 1e-9
    const step = solveLinear(m, A, b)
    if (!step) return null
    const d = new Float64Array(n)
    cols.forEach((c, i) => {
      for (const [x, f] of pick(c)) d[x] += f * step[i]
    })
    if (!d.every(Number.isFinite)) return null
    s = movedBy(s, u, v, d)
    if (s.kind !== 'plane' && !(s.r > 0)) return null
    if (s.kind === 'cone' && !(s.half > 1e-4 && s.half < Math.PI / 2 - 1e-4)) return null
    if (!early && d.every((x) => Math.abs(x) < 1e-10)) break
  }
  const per = 1 / (sigma * sigma)
  return { surf: s, info: info.map((x) => x * per), sigma, share, drift: driftOf(s, points, (i) => weight[i] > 0), weight: weight.reduce((a, b) => a + b, 0) }
}

/** The information some of a surface's numbers have, the others free to
 *  follow (`free`), the rest held: their own block less what the free ones
 *  take from it. */
function shareOf(fit: Fitted, keep: readonly number[], free: Free): Float64Array {
  const lay = LAYOUT[fit.surf.kind]
  const n = lay.n
  const rest = [...(free.dir ? lay.dir : []), ...(free.place ? lay.place : []), ...(free.r ? lay.r : []), ...(free.half ? lay.half : [])].filter((i) => !keep.includes(i))
  const m = rest.length
  const k = keep.length
  const out = new Float64Array(k * k)
  const at = (a: number, b: number) => fit.info[a * n + b]
  for (let j = 0; j < k; j++) {
    const A = new Float64Array(m * m)
    const b = new Float64Array(m)
    for (let a = 0; a < m; a++) {
      b[a] = at(rest[a], keep[j])
      for (let c = 0; c < m; c++) A[a * m + c] = at(rest[a], rest[c]) * (a === c ? 1 + 1e-9 : 1)
    }
    const x = m > 0 ? solveLinear(m, A, b) : new Float64Array(0)
    for (let i = 0; i < k; i++) {
      let v = at(keep[i], keep[j])
      // Numbers that cannot be told from the others are not known at all.
      if (!x) v = 0
      else for (let a = 0; a < m; a++) v -= at(keep[i], rest[a]) * x[a]
      out[i * k + j] = v
    }
  }
  return out
}

/** The largest standard error along any way the information leaves. */
function worstError(info: Float64Array, k: number): number {
  const least = symmetricEigenN(k, info).values[0]
  return least > 1e-12 ? 1 / Math.sqrt(least) : Infinity
}

/** How sure a fit is: of its direction, degrees; its place and its radius,
 *  mm. 0 for what is held or it has not. The more points the surer, but for
 *  a direction no surer than how the patches of the face lie together: a low
 *  wall whose scan bows by a hundredth leans by degrees, however many points
 *  say so. */
export function sureness(fit: Fitted, free: Free): { deg: number; place: number; r: number } {
  const lay = LAYOUT[fit.surf.kind]
  return {
    deg: free.dir && lay.dir.length > 0 ? DEG * worstError(shareOf(fit, lay.dir, free), 2) * Math.max(1, (fit.drift * Math.sqrt(fit.weight)) / (2 * fit.sigma)) : 0,
    place: free.place ? worstError(shareOf(fit, lay.place, free), lay.place.length) : 0,
    r: free.r && lay.r.length > 0 ? worstError(shareOf(fit, lay.r, free), 1) : 0,
  }
}

/** A face to refit: the surface it came on and the points under it. `free`
 *  what the scan may move of it; null for a face that stays. */
export interface RefitFace {
  cad: Surf
  /** Whether the material is round it: a bore, not a boss. */
  hollow: boolean
  points: ArrayLike<number>
  free: Free | null
}

export type RelationKind = 'parallel' | 'square' | 'same axis' | 'same plane' | 'same radius'

/** A relation the body came with: between the faces of `of` — or each of
 *  them and each of `to` — and how far the scan had it off, before it was
 *  kept or let go. */
export interface Relation {
  kind: RelationKind
  of: number[]
  to?: number[]
  kept: boolean
  /** Degrees, or mm for an axis, a plane or a radius. */
  off: number
}

export interface Tolerance { mm: number; deg: number }

/** Two directions of the body as it came nearer than this are parallel, or
 *  square; two places or radii are one: bodies modelled on a scan, and STEP
 *  files, have walls a micron or three out of one plane that no one meant. */
const MEANT_DEG = 0.005
const MEANT_MM = 5e-3

export const angleTo = (a: Vec3, b: Vec3): number => DEG * Math.atan2(len(cross(a, b)), Math.abs(dot(a, b)))

/** Some things, each with a value, a sureness and maybe a held value, put in
 *  groups within a tolerance of one another: the held first, then the surest
 *  gathering what lies near it. */
function gather<T extends { held: boolean; sure: number }>(all: readonly T[], near: (a: T, b: T) => boolean): T[][] {
  const left = [...all].sort((a, b) => Number(b.held) - Number(a.held) || a.sure - b.sure)
  const groups: T[][] = []
  while (left.length > 0) {
    const seed = left.shift()!
    const group = [seed]
    for (let i = 0; i < left.length; ) {
      if (near(seed, left[i])) group.push(...left.splice(i, 1))
      else i++
    }
    groups.push(group)
  }
  return groups.sort((a, b) => b.length - a.length)
}

/**
 * Every face's surface, refitted: each to its own points, then those the
 * relations bind brought together. `null` for a face whose points do not
 * settle it. Relations are asked in order — directions, then places, then
 * radii — each number held as it is settled and the rest fitted again.
 */
export function refitSurfaces(faces: readonly RefitFace[], tol: Tolerance): { surfs: (Surf | null)[]; relations: Relation[]; giving: Map<number, Giving> } {
  const free = faces.map((f) => f.free)
  const fits = faces.map((f, i) => (free[i] ? fitSurf(f.cad, f.points, free[i]!) : null))
  const now = faces.map((f, i): Surf | null => (free[i] ? (fits[i]?.surf ?? null) : f.cad))
  const relations: Relation[] = []

  // ---- directions ----
  interface Way { i: number; dir: Vec3; held: boolean; sure: number; info: Float64Array }
  const ways: Way[] = []
  faces.forEach((f, i) => {
    const s = now[i]
    const d = s && directionOf(s)
    const from = directionOf(f.cad)
    if (!d || !from) return
    const held = !free[i]?.dir
    const info = new Float64Array(9)
    if (!held) {
      const [u, v] = orthoBasis(d)
      const own = shareOf(fits[i]!, [0, 1], free[i]!)
      for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) info[a * 3 + b] = own[0] * u[a] * u[b] + own[1] * u[a] * v[b] + own[2] * v[a] * u[b] + own[3] * v[a] * v[b]
    }
    ways.push({ i, dir: dot(d, from) < 0 ? scale(d, -1) : d, held, sure: held ? 0 : sureness(fits[i]!, free[i]!).deg, info })
  })
  const cadDir = (i: number) => directionOf(faces[i].cad)!
  const isPlane = (i: number) => faces[i].cad.kind === 'plane'
  const classes: Way[][] = []
  for (const w of ways) {
    const c = classes.find((x) => angleTo(cadDir(x[0].i), cadDir(w.i)) < MEANT_DEG)
    if (c) c.push(w)
    else classes.push([w])
  }
  interface Bundle { ways: Way[]; cls: number; dir: Vec3; weight: number; sure: number; held: boolean }
  const bundles: Bundle[] = []
  const reach = (a: { sure: number }, b: { sure: number }, least: number) => Math.max(least, 3 * Math.hypot(a.sure, b.sure))
  classes.forEach((c, cls) => {
    const groups = gather(c, (a, b) => angleTo(a.dir, b.dir) <= reach(a, b, tol.deg))
    for (const g of groups) {
      const lead = cadDir(g[0].i)
      const signed = g.map((w) => ({ w, d: dot(cadDir(w.i), lead) < 0 ? scale(w.dir, -1) : w.dir }))
      const held = signed.find((x) => x.w.held)
      let dir = held?.d ?? signed[0].d
      let weight = Infinity
      if (!held) {
        // The direction every face's own information asks for together,
        // over the two ways it can lean.
        const [u, v] = orthoBasis(dir)
        const A = new Float64Array(4)
        const b = new Float64Array(2)
        weight = 0
        for (const { w, d } of signed) {
          const m = (x: Vec3): Vec3 => [0, 1, 2].map((r) => w.info[r * 3] * x[0] + w.info[r * 3 + 1] * x[1] + w.info[r * 3 + 2] * x[2]) as Vec3
          const [mu, mv, md] = [m(u), m(v), m(sub(d, dir))]
          A[0] += dot(u, mu)
          A[1] += dot(u, mv)
          A[2] += dot(v, mu)
          A[3] += dot(v, mv)
          b[0] += dot(u, md)
          b[1] += dot(v, md)
          weight += (dot(u, mu) + dot(v, mv)) / 2
        }
        const lean = solveLinear(2, A, b)
        if (lean) dir = normalize(addScaled(addScaled(dir, u, lean[0]), v, lean[1]))!
      }
      bundles.push({ ways: g, cls, dir, weight, held: Boolean(held), sure: held ? 0 : Math.min(...g.map((w) => w.sure)) })
    }
  })
  // Squareness between the bundles: each pair near enough to it turned
  // square, the less sure of the two the more, over and over till all are.
  const squares: { a: Bundle; b: Bundle; off: number; near: boolean }[] = []
  for (let i = 0; i < bundles.length; i++)
    for (let j = i + 1; j < bundles.length; j++) {
      const [a, b] = [bundles[i], bundles[j]]
      if (a.cls === b.cls || Math.abs(90 - angleTo(cadDir(a.ways[0].i), cadDir(b.ways[0].i))) > MEANT_DEG) continue
      const off = Math.abs(DEG * Math.asin(Math.max(-1, Math.min(1, dot(a.dir, b.dir)))))
      squares.push({ a, b, off, near: off <= reach(a, b, tol.deg) })
    }
  const pulled = bundles.map((b) => b.dir)
  for (let round = 0; round < 400; round++) {
    let most = 0
    for (const { a, b, near } of squares) {
      if (!near || (a.held && b.held)) continue
      const c = dot(a.dir, b.dir)
      most = Math.max(most, Math.abs(c))
      const wa = a.held ? 0 : b.held ? 1 : b.weight / (a.weight + b.weight)
      const [da, db] = [a.dir, b.dir]
      a.dir = normalize(addScaled(da, db, -c * wa))!
      b.dir = normalize(addScaled(db, da, -c * (1 - wa)))!
    }
    if (most < 1e-15) break
  }
  // Pulled three ways at once a direction may end further off than asked:
  // then none of it is square but what it was found as.
  bundles.forEach((b, i) => {
    if (angleTo(b.dir, pulled[i]) > 2 * reach(b, b, tol.deg)) b.dir = pulled[i]
  })
  for (const b of bundles)
    for (const w of b.ways) {
      const d = dot(cadDir(w.i), cadDir(b.ways[0].i)) < 0 ? scale(b.dir, -1) : b.dir
      if (!w.held) {
        const f: Free = { ...free[w.i]!, dir: false }
        const fit = fitSurf({ ...now[w.i]!, dir: d } as Surf, faces[w.i].points, f)
        free[w.i] = f
        fits[w.i] = fit
        now[w.i] = fit?.surf ?? null
      }
    }
  // What was kept, and what was let go, of the directions.
  const kinds = (w: readonly Way[]) => ({ planes: w.filter((x) => isPlane(x.i)).map((x) => x.i), axes: w.filter((x) => !isPlane(x.i)).map((x) => x.i) })
  const between = (one: Bundle, two: Bundle, kept: boolean, off: number, along: boolean) => {
    const [a, b] = [kinds(one.ways), kinds(two.ways)]
    const like: RelationKind = along ? 'parallel' : 'square'
    const unlike: RelationKind = along ? 'square' : 'parallel'
    const add = (kind: RelationKind, of: number[], to: number[]) => of.length > 0 && to.length > 0 && relations.push({ kind, of, to, kept, off })
    add(like, a.planes, b.planes)
    add(like, a.axes, b.axes)
    add(unlike, a.planes, b.axes)
    add(unlike, b.planes, a.axes)
  }
  for (const b of bundles) {
    const { planes, axes } = kinds(b.ways)
    const off = Math.max(0, ...b.ways.map((w) => angleTo(w.dir, b.dir)))
    if (planes.length > 1) relations.push({ kind: 'parallel', of: planes, kept: true, off })
    if (axes.length > 1) relations.push({ kind: 'parallel', of: axes, kept: true, off })
    if (planes.length > 0 && axes.length > 0) relations.push({ kind: 'square', of: axes, to: planes, kept: true, off })
  }
  classes.forEach((_, cls) => {
    const own = bundles.filter((b) => b.cls === cls)
    for (const b of own.slice(1)) between(b, own[0], false, angleTo(b.dir, own[0].dir), true)
  })
  for (const { a, b, off } of squares) between(a, b, Math.abs(dot(a.dir, b.dir)) < 1e-9, off, false)

  // ---- places ----
  const held = (i: number) => !free[i]?.place
  /** Faces whose places are one number or two, brought together. */
  const place = (kind: RelationKind, list: readonly number[], read: (i: number) => { value: number[]; info: Float64Array }, put: (i: number, value: number[]) => void) => {
    const all = list.map((i) => {
      const { value, info } = read(i)
      return { i, value, info, held: held(i), sure: held(i) ? 0 : worstError(info, value.length) }
    })
    const apart = (a: number[], b: number[]) => Math.hypot(...a.map((x, k) => x - b[k]))
    const groups = gather(all, (a, b) => apart(a.value, b.value) <= reach(a, b, tol.mm))
    const settled = groups.map((g) => {
      const k = g[0].value.length
      const fixed = g.find((x) => x.held)
      if (fixed) return fixed.value
      const A = new Float64Array(k * k)
      const b = new Float64Array(k)
      for (const m of g) for (let r = 0; r < k; r++) for (let c = 0; c < k; c++) {
        A[r * k + c] += m.info[r * k + c]
        b[r] += m.info[r * k + c] * m.value[c]
      }
      return [...(solveLinear(k, A, b) ?? g[0].value)]
    })
    groups.forEach((g, n) => {
      if (g.length > 1) {
        relations.push({ kind, of: g.map((x) => x.i), kept: true, off: Math.max(...g.map((x) => apart(x.value, settled[n]))) })
        for (const m of g) if (!m.held) put(m.i, settled[n])
      }
      if (n > 0) relations.push({ kind, of: g.map((x) => x.i), to: groups[0].map((x) => x.i), kept: false, off: apart(settled[n], settled[0]) })
    })
  }
  const again = (i: number, s: Surf, f: Free) => {
    const fit = fitSurf(s, faces[i].points, f)
    free[i] = f
    fits[i] = fit
    now[i] = fit?.surf ?? null
  }
  for (const b of bundles) {
    const n = b.dir
    const list = b.ways.map((w) => w.i).filter((i) => now[i] !== null)
    const meant: number[][] = []
    const same = (i: number, j: number): boolean => {
      const [p, q] = [faces[i].cad, faces[j].cad]
      if (isPlane(i) !== isPlane(j)) return false
      const d = sub(p.at, q.at)
      const h = dot(d, cadDir(i))
      return isPlane(i) ? Math.abs(h) < MEANT_MM && dot(cadDir(i), cadDir(j)) > 0 : len(addScaled(d, cadDir(i), -h)) < MEANT_MM
    }
    for (const i of list) {
      const m = meant.find((x) => same(x[0], i))
      if (m) m.push(i)
      else meant.push([i])
    }
    const [u, v] = orthoBasis(n)
    for (const m of meant) {
      if (m.length < 2) continue
      if (isPlane(m[0])) {
        place('same plane', m, (i) => ({ value: [dot(now[i]!.at, n)], info: fits[i] && free[i] ? shareOf(fits[i]!, [2], free[i]!) : new Float64Array(1) }), (i, [h]) => {
          const s = now[i] as Extract<Surf, { kind: 'plane' }>
          again(i, { ...s, at: addScaled(s.at, n, h - dot(s.at, n)) }, { ...free[i]!, place: false })
        })
      } else {
        place('same axis', m, (i) => {
          // The fit's two ways across are its own direction's, n's or against it.
          const own = fits[i] && free[i] ? shareOf(fits[i]!, [2, 3], free[i]!) : new Float64Array(4)
          const [a, c] = orthoBasis(directionOf(now[i]!)!)
          const B = [dot(u, a), dot(u, c), dot(v, a), dot(v, c)]
          const info = new Float64Array(4)
          for (let r = 0; r < 2; r++) for (let q = 0; q < 2; q++) for (let x = 0; x < 2; x++) for (let y = 0; y < 2; y++) info[r * 2 + q] += B[r * 2 + x] * own[x * 2 + y] * B[q * 2 + y]
          return { value: [dot(now[i]!.at, u), dot(now[i]!.at, v)], info }
        }, (i, [x, y]) => {
          const s = now[i]!
          again(i, { ...s, at: addScaled(addScaled(s.at, u, x - dot(s.at, u)), v, y - dot(s.at, v)) } as Surf, { ...free[i]!, place: false })
        })
      }
    }
  }

  // ---- radii ----
  const round = faces.flatMap((f, i) => (now[i] && (f.cad.kind === 'cylinder' || f.cad.kind === 'sphere') ? [i] : []))
  const sizes: number[][] = []
  const cadR = (i: number) => (faces[i].cad as { r: number }).r
  for (const i of round) {
    const m = sizes.find((x) => faces[x[0]].cad.kind === faces[i].cad.kind && faces[x[0]].hollow === faces[i].hollow && Math.abs(cadR(x[0]) - cadR(i)) < MEANT_MM)
    if (m) m.push(i)
    else sizes.push([i])
  }
  for (const m of sizes) {
    if (m.length < 2) continue
    const all = m.map((i) => {
      const f = free[i]
      const loose = Boolean(f?.r)
      const info = loose ? shareOf(fits[i]!, [faces[i].cad.kind === 'cylinder' ? 4 : 3], f!)[0] : 0
      return { i, r: (now[i] as { r: number }).r, info, held: !loose, sure: loose ? (info > 0 ? 1 / Math.sqrt(info) : Infinity) : 0 }
    })
    const groups = gather(all, (a, b) => Math.abs(a.r - b.r) <= reach(a, b, tol.mm))
    const settled = groups.map((g) => g.find((x) => x.held)?.r ?? g.reduce((s, x) => s + x.info * x.r, 0) / g.reduce((s, x) => s + x.info, 0))
    groups.forEach((g, n) => {
      if (g.length > 1) {
        relations.push({ kind: 'same radius', of: g.map((x) => x.i), kept: true, off: Math.max(...g.map((x) => Math.abs(x.r - settled[n]))) })
        for (const x of g) if (!x.held) again(x.i, { ...now[x.i]!, r: settled[n] } as Surf, { ...free[x.i]!, r: false })
      }
      if (n > 0) relations.push({ kind: 'same radius', of: g.map((x) => x.i), to: groups[0].map((x) => x.i), kept: false, off: Math.abs(settled[n] - settled[0]) })
    })
  }
  // What a plane may still give for the corners it runs into: its lean
  // where no relation holds it, its place with those it shares a plane with.
  const giving = new Map<number, Giving>()
  const bound = new Set(relations.flatMap((r) => (r.kept && (r.kind === 'parallel' || r.kind === 'square') ? [...r.of, ...(r.to ?? [])] : [])))
  const flush = relations.filter((r) => r.kept && r.kind === 'same plane')
  faces.forEach((f, i) => {
    const fit = fits[i]
    if (!fit || !f.free?.place || !isPlane(i)) return
    const beside = flush.find((r) => r.of.includes(i))?.of.filter((k) => k !== i)
    if (beside?.some((k) => !faces[k].free?.place)) return
    giving.set(i, { info: fit.info, lean: f.free.dir && !bound.has(i), sure: sureness(fit, { dir: false, place: true, r: false, half: false }).place, ...(beside ? { with: beside } : {}) })
  })
  return { surfs: now, relations, giving }
}

/** How far a surface was moved, over the points of its face: the most a
 *  point of the face went along its normal, mm; how far it turned; how its
 *  radius and a cone's half angle changed. */
export function shiftOf(was: Surf, now: Surf, middle: Vec3): { mm: number; deg: number; radius?: number; half?: number } {
  const a = toldFrom(was, middle)
  const b = toldFrom(now, middle)
  const [da, db] = [directionOf(was), directionOf(now)]
  const deg = da && db ? angleTo(da, db) : 0
  if (a.kind === 'plane') return { mm: Math.abs(offSurface(now, a.at)), deg }
  const mm = len(sub(b.at, a.at))
  const radius = (b as { r: number }).r - (a as { r: number }).r
  return { mm, deg, radius, ...(a.kind === 'cone' && b.kind === 'cone' ? { half: DEG * (b.half - a.half) } : {}) }
}

/** The points' offs from a surface: the middle spread of them all and the
 *  most, the hundredth furthest left out as the scan's strays. */
export function fitOf(offs: readonly number[]): { rms: number; max: number } {
  if (offs.length === 0) return { rms: 0, max: 0 }
  const a = offs.map(Math.abs).sort((x, y) => x - y)
  const own = a.slice(0, Math.max(1, Math.ceil(0.99 * a.length)))
  return { rms: Math.sqrt(own.reduce((s, x) => s + x * x, 0) / own.length), max: own[own.length - 1] }
}
