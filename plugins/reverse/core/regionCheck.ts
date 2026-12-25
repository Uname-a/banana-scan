// SPDX-License-Identifier: AGPL-3.0-only
// How a body made over a region of the scan (regionMesh.ts) follows it: the
// scan's surface there against the body, and the body's, outside its skirts,
// against the scan.

import { emptyHit, NominalSurface } from '../../../src/core/deviation/surface'
import type { Vec3 } from '../../../src/core/types'
import { OF_SCAN, type RegionMesh, type RegionPlane } from './regionMesh'

export interface RegionDeviation {
  /** Places of the scan read, evenly by area. */
  points: number
  rms: number
  p95: number
  max: number
  /** The share of the scan's surface within each distance asked. */
  within: { mm: number; share: number }[]
  /** Where it is furthest off, the places apart. */
  worst: { at: Vec3; off: number }[]
  /** The body's own surface, off the scan: what it has that the scan has
   *  not. */
  back: { points: number; rms: number; p95: number; max: number }
}

/** Patches turned back to front somewhere: which, the share of all their
 *  area that is, and where most of it lies. */
export interface FoldedOver {
  patches: number[]
  share: number
  worst: { at: Vec3; area: number }[]
}

/** A piece of a patch is back to front where the scan nearest it faces the
 *  other way by more than this, as a cosine (some 110°): past a sharp edge
 *  the scan turns by 90°, */
const BACK_TO_FRONT = -0.35
/** and no place of the scan facing the piece's own way, within some 70°, is
 *  nearer than this many of the scan's edges more: past a knife's edge, or in
 *  a wall as thin, there is one. */
const AS_NEAR = 1
/** Less of a patch than this is its grid's own rounding at a corner. */
const FOLDED_LEAST = 0.002

/** Where a network's patches fold over: two sheets of a body one on the
 *  other, which the kernel's check of it does not see. Each patch by its
 *  grid, `side` points square with u along the rows, its way du × dv. */
export function foldedOver(m: RegionMesh, grids: readonly ArrayLike<number>[], side: number): FoldedOver {
  const s = new NominalSurface(Float32Array.from(m.positions), Uint32Array.from(m.indices))
  const hit = emptyHit()
  const found: { patch: number; at: Vec3; area: number }[] = []
  let all = 0
  let over = 0
  grids.forEach((g, patch) => {
    let whole = 0
    let area = 0
    const at: Vec3 = [0, 0, 0]
    for (let i = 0; i + 1 < side; i++) for (let j = 0; j + 1 < side; j++) {
      const [a, b, c, d] = [i * side + j, (i + 1) * side + j, (i + 1) * side + j + 1, i * side + j + 1].map((k) => k * 3)
      const e = [0, 1, 2].map((k) => g[c + k] - g[a + k])
      const f = [0, 1, 2].map((k) => g[d + k] - g[b + k])
      const n = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]]
      const twice = Math.hypot(...n)
      if (!(twice > 0)) continue
      whole += twice / 2
      const p = [0, 1, 2].map((k) => (g[a + k] + g[b + k] + g[c + k] + g[d + k]) / 4)
      s.closest(p[0], p[1], p[2], hit)
      if (n[0] * hit.nx + n[1] * hit.ny + n[2] * hit.nz >= BACK_TO_FRONT * twice) continue
      if (s.closestFacing(p[0], p[1], p[2], n[0] / twice, n[1] / twice, n[2] / twice, -BACK_TO_FRONT, hit, hit.distance + AS_NEAR * m.edge)) continue
      area += twice / 2
      for (let k = 0; k < 3; k++) at[k] += (p[k] * twice) / 2
    }
    all += whole
    if (!(area > FOLDED_LEAST * whole)) return
    over += area
    found.push({ patch, at: at.map((x) => x / area) as Vec3, area })
  })
  return {
    patches: found.map((x) => x.patch),
    share: over / Math.max(1e-12, all),
    worst: found.sort((x, y) => y.area - x.area).slice(0, WORST).map(({ at, area }) => ({ at, area })),
  }
}

/** Where two patches meet: how far their normals part there, and how far the
 *  scan itself turns, degrees. */
export interface Meeting {
  at: Vec3
  angle: number
  scan: number
}

/** The scan's turn at a place is read so many steps of its edge's length
 *  along it, so many ways: along it, that a thin wall's other face is not
 *  taken for a turn. */
const TURN_STEPS = 3
const TURN_WAYS = 8
/** Two patches that part by more than this, and by so much more than the scan
 *  turns there, degrees: one is turned over along its side, by less than its
 *  grid shows. */
const PART = 90
const PART_OVER = 45

/** A way laid flat on the plane square to n. */
function across(way: Vec3, n: Vec3): Vec3 {
  const d = way[0] * n[0] + way[1] * n[1] + way[2] * n[2]
  const w = way.map((x, k) => x - d * n[k])
  const l = Math.hypot(...w) || 1
  return w.map((x) => x / l) as Vec3
}

/** Of the sides two patches meet tangent at, those along which one of them is
 *  turned over, the worst first, and the worst of the rest: at a sharp edge
 *  of the scan that no curve goes along the two part as far as it turns. */
export function partings(m: RegionMesh, sides: readonly { angle: number; at?: Vec3 }[]): { over: Meeting[]; worst: Meeting | null } {
  const s = new NominalSurface(Float32Array.from(m.positions), Uint32Array.from(m.indices))
  const hit = emptyHit()
  const turn = (p: Vec3): number => {
    s.closest(p[0], p[1], p[2], hit)
    const from: Vec3 = [hit.px, hit.py, hit.pz]
    const n: Vec3 = [hit.nx, hit.ny, hit.nz]
    const u = across(Math.abs(n[0]) < 0.8 ? [1, 0, 0] : [0, 1, 0], n)
    const v: Vec3 = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]]
    const ways: Vec3[] = [n]
    for (let i = 0; i < TURN_WAYS; i++) {
      const [c, d] = [Math.cos((2 * Math.PI * i) / TURN_WAYS), Math.sin((2 * Math.PI * i) / TURN_WAYS)]
      let at = from
      let way = [0, 1, 2].map((k) => c * u[k] + d * v[k]) as Vec3
      for (let step = 0; step < TURN_STEPS; step++) {
        s.closest(at[0] + m.edge * way[0], at[1] + m.edge * way[1], at[2] + m.edge * way[2], hit)
        at = [hit.px, hit.py, hit.pz]
        const w: Vec3 = [hit.nx, hit.ny, hit.nz]
        way = across(way, w)
        ways.push(w)
      }
    }
    let least = 1
    for (const a of ways) for (const b of ways) least = Math.min(least, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])
    return (Math.acos(Math.max(-1, least)) * 180) / Math.PI
  }
  const over: Meeting[] = []
  let worst: Meeting | null = null
  for (const c of [...sides].sort((a, b) => b.angle - a.angle)) {
    if (worst && c.angle <= PART) break
    if (!c.at) continue
    const x = { at: c.at, angle: c.angle, scan: turn(c.at) }
    if (c.angle > PART && c.angle > x.scan + PART_OVER) over.push(x)
    else worst ??= x
  }
  return { over, worst }
}

const SAMPLES = 20_000
const WORST = 4

interface Sample {
  at: Vec3
  off: number
}

/** The middles of the triangles taken evenly by area, `off` a surface. */
function read(m: { positions: ArrayLike<number>; indices: ArrayLike<number> }, take: (triangle: number, at: Vec3) => boolean, against: { positions: ArrayLike<number>; indices: ArrayLike<number> }): Sample[] {
  const s = new NominalSurface(Float32Array.from(against.positions), Uint32Array.from(against.indices))
  const hit = emptyHit()
  const p = m.positions
  const area = (t: number) => {
    const [a, b, c] = [0, 1, 2].map((k) => m.indices[t * 3 + k] * 3)
    const u = [0, 1, 2].map((x) => p[b + x] - p[a + x])
    const v = [0, 1, 2].map((x) => p[c + x] - p[a + x])
    return Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2
  }
  const list: { t: number; at: Vec3; a: number }[] = []
  let total = 0
  for (let t = 0; t < m.indices.length / 3; t++) {
    const [a, b, c] = [0, 1, 2].map((k) => m.indices[t * 3 + k] * 3)
    const at = [0, 1, 2].map((x) => (p[a + x] + p[b + x] + p[c + x]) / 3) as Vec3
    if (!take(t, at)) continue
    const own = area(t)
    list.push({ t, at, a: own })
    total += own
  }
  const each = total / Math.min(SAMPLES, Math.max(1, list.length))
  const out: Sample[] = []
  let carried = each / 2
  for (const x of list) {
    carried += x.a
    while (carried >= each) {
      carried -= each
      if (s.closest(x.at[0], x.at[1], x.at[2], hit)) out.push({ at: x.at, off: hit.distance })
      if (x.a < each) break
    }
  }
  return out
}

/** A body's mesh against the region it was made over. */
export function regionDeviation(m: RegionMesh, planes: readonly RegionPlane[], body: { positions: ArrayLike<number>; indices: ArrayLike<number> }, tolerances: readonly number[]): RegionDeviation {
  const on = read(m, (t) => m.of[t] === OF_SCAN, body)
  // The body's surface clear of the planes: its skirts and caps are its own.
  const clear = (q: Vec3) => planes.every((w) => (q[0] - w.origin[0]) * w.normal[0] + (q[1] - w.origin[1]) * w.normal[1] + (q[2] - w.origin[2]) * w.normal[2] > m.edge)
  const back = read(body, (_, at) => clear(at), m)
  const stats = (s: readonly Sample[]) => {
    const d = s.map((x) => x.off).sort((a, b) => a - b)
    return { points: d.length, rms: Math.sqrt(d.reduce((a, x) => a + x * x, 0) / Math.max(1, d.length)), p95: d[Math.floor(d.length * 0.95)] ?? 0, max: d[d.length - 1] ?? 0 }
  }
  const worst: Sample[] = []
  const size = Math.hypot(m.max[0] - m.min[0], m.max[1] - m.min[1], m.max[2] - m.min[2])
  for (const x of [...on].sort((a, b) => b.off - a.off)) {
    if (worst.length >= WORST) break
    if (worst.every((w) => Math.hypot(w.at[0] - x.at[0], w.at[1] - x.at[1], w.at[2] - x.at[2]) > size / 12)) worst.push(x)
  }
  return { ...stats(on), within: tolerances.map((mm) => ({ mm, share: on.filter((x) => x.off <= mm).length / Math.max(1, on.length) })), worst, back: stats(back) }
}
