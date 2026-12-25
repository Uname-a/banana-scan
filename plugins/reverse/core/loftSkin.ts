// SPDX-License-Identifier: AGPL-3.0-only
// A loft as a skin of the app's own making (skin.ts): each section's outline
// cut into stretches paired with the next one's (sectionRows.ts), each pole
// of them run through the sections as a cubic spline — leaving the first and
// reaching the last the way asked, square to the sketch or on from the faces
// beside it, with a weight; stretched between the sections to one or two
// guide curves; the last joined to the first; or, `even`, held between each
// two sections, so that a rail never goes past where it is drawn. The kernel
// has none of these: its own smooth loft (ReKernel.loft) is the plain one.

import type { Vec3 } from '../../../src/core/types'
import { add, addScaled, cross, dot, len, normalize, scale, sub } from '../../../src/core/vec'
import type { ReKernel } from './kernel'
import type { LoopPiece, Profile, Shape } from './kernelTypes'
import { piecePoints } from './loops'
import type { PathCurve, PathPlane } from './pathPlanes'
import { moveProfiles } from './profiles'
import { curvePoints, drawnWith, type RowStretch, stretchesOf } from './sectionRows'
import { closedSkin, rowPiece, rowsWithin, type SkinLoop, skinVolume, slopesThrough } from './skin'
import { guidePoints, stretchTo } from './sweepSkin'

/** How a loft leaves its first section or reaches its last: free, square to
 *  the section's plane, or the way the faces beside it run on (`tangentAt`:
 *  from the outside in, along those faces, at a point of the outline). */
export type LoftEnd = { way: 'square'; weight: number } | { way: 'tangent'; weight: number; tangentAt: (p: Vec3) => Vec3 | string }

export interface SkinLoft {
  sections: { profile: Profile; normal: Vec3; name: string }[]
  start?: LoftEnd
  end?: LoftEnd
  guides?: { path: PathCurve; name: string }[]
  /** Two guides: across them too, a likeness, or along them only. */
  stretch?: 'both' | 'along'
  closed?: boolean
  even?: boolean
}

const loopPoints = (loop: readonly LoopPiece[]) => loop.flatMap((p) => piecePoints(p))

const SKIN_MM = 1e-3
/** Rows read between two sections. */
const CELLS = 32

const r3 = (x: number) => Math.round(x * 1000) / 1000 || 0
const place = (p: Vec3) => `(${p.map(r3).join(', ')})`

/** The slopes that never carry a value past its stations: a monotone cubic's,
 *  coordinate by coordinate, level where it turns back. */
function evenSlopes(at: readonly number[], values: readonly Float64Array[], closed: boolean): Float64Array[] {
  const n = values.length
  const dim = values[0].length
  const chord = (i: number, k: number) => (values[i + 1][k] - values[i][k]) / (at[i + 1] - at[i])
  return values.map((_, i) => {
    const out = new Float64Array(dim)
    for (let k = 0; k < dim; k++) {
      const inner = i > 0 && i < n - 1
      if (!inner && !closed) {
        const [c, d] = i === 0 ? [0, 1] : [n - 2, n - 3]
        const near = chord(c, k)
        if (n < 3) {
          out[k] = near
          continue
        }
        // On from the two chords there, but never back, nor past its own.
        const next = chord(d, k)
        const [h, g] = [at[c + 1] - at[c], at[d + 1] - at[d]]
        const s = ((2 * h + g) * near - h * next) / (h + g)
        out[k] = s * near <= 0 ? 0 : near * next < 0 && Math.abs(s) > 3 * Math.abs(near) ? 3 * near : s
        continue
      }
      const [p, q] = inner ? [i - 1, i] : [n - 2, 0]
      const [a, b] = [chord(p, k), chord(q, k)]
      if (a * b <= 0) continue
      const [h, g] = [at[p + 1] - at[p], at[q + 1] - at[q]]
      out[k] = (3 * (h + g)) / ((2 * g + h) / a + (g + 2 * h) / b)
    }
    return out
  })
}

/** How far to the wrong side of a closed loft's section the next one may
 *  lie, as a share of the way to it: a gap of half a ring and a little. */
const RING_BACK = 0.3

/** The skin's sections by number. Throws with a sentence where it cannot
 *  be. */
export function loftRows(ask: SkinLoft): { at: number[]; loops: SkinLoop[]; caps: { outer: LoopPiece[]; holes: LoopPiece[][] }[]; volume: number } {
  const closed = ask.closed === true
  const guides = ask.guides ?? []
  if (ask.sections.length < (closed ? 3 : 2)) throw new Error(closed ? 'A loft closed on itself needs three sections or more.' : 'A loft needs two sections or more.')
  if (closed && (ask.start || ask.end)) throw new Error('A loft closed on itself has no ends: leave start and end out.')
  if (closed && guides.length > 0) throw new Error('A loft closed on itself takes no guides.')
  if (guides.length > 2) throw new Error('A loft takes one guide or two.')
  if (guides.length > 0 && (ask.start || ask.end)) throw new Error('The guides say how the loft leaves its ends: give guides, or start and end.')
  const own = closed ? [...ask.sections, ask.sections[0]] : ask.sections
  const middles = own.map((s) => {
    const points = loopPoints(s.profile.outer)
    return scale(points.reduce((m, p) => add(m, p), [0, 0, 0] as Vec3), 1 / points.length)
  })
  const at = [0]
  for (let i = 1; i < own.length; i++) {
    const h = len(sub(middles[i], middles[i - 1]))
    if (!(h > 1e-6)) throw new Error(`${own[i - 1].name} and ${own[i].name} have one middle: a loft goes from one section on to the next.`)
    at.push(at[i - 1] + h)
  }
  // Round a ring the section before and the one after lie either side of a
  // section's plane; both to one side, the skin turns back through itself.
  if (closed)
    ask.sections.forEach((s, i) => {
      const n = normalize(s.normal)!
      const off = [middles[(i + own.length - 2) % (own.length - 1)], middles[i + 1]].map((m) => dot(sub(m, middles[i]), n) / len(sub(m, middles[i])))
      if (off[0] * off[1] > 0 && Math.min(...off.map(Math.abs)) > RING_BACK) throw new Error(`The section before and the one after ${s.name} lie on one side of it: closed, the loft would turn back through itself there. Closed takes sections one after another round a ring; leave this one open.`)
    })
  // Each section's frame: its normal the way the loft goes, its axes the
  // last one's turned the least onto it.
  const frames: PathPlane[] = []
  own.forEach((s, i) => {
    const way = normalize(sub(middles[Math.min(own.length - 1, i + 1)], middles[Math.max(0, i - 1)])) ?? s.normal
    const last = frames[i - 1]
    let normal = normalize(s.normal)!
    // A section across the way it goes is told by the one before it.
    const lean = dot(normal, way)
    if (Math.abs(lean) > 0.05 ? lean < 0 : last && dot(normal, last.normal) < 0) normal = scale(normal, -1)
    if (closed && i === own.length - 1) normal = frames[0].normal
    let u = last ? sub(last.basisU, scale(add(normal, last.normal), dot(last.basisU, normal) / Math.max(1e-9, 1 + dot(normal, last.normal)))) : cross(normal, Math.abs(normal[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0])
    u = normalize(addScaled(u, normal, -dot(u, normal))) ?? normalize(cross(normal, Math.abs(normal[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]))!
    frames.push({ s: at[i], origin: middles[i], normal, basisU: u, basisV: cross(normal, u) })
  })
  const into = (i: number) => (p: Vec3): Vec3 => {
    const d = sub(p, frames[i].origin)
    return [dot(d, frames[i].basisU), dot(d, frames[i].basisV), 0]
  }
  const out = (i: number, p: Vec3): Vec3 => addScaled(addScaled(frames[i].origin, frames[i].basisU, p[0]), frames[i].basisV, p[1])
  const flat = (loop: readonly LoopPiece[], i: number) => moveProfiles([{ outer: [...loop], holes: [] }], { point: into(i), dir: () => [0, 0, 1] })[0].outer
  const holes = own[0].profile.holes.length
  const odd = own.find((s) => s.profile.holes.length !== holes)
  if (odd) throw new Error(`${odd.name} has ${odd.profile.holes.length} hole${odd.profile.holes.length === 1 ? '' : 's'} where ${own[0].name} has ${holes}: a hole runs the whole way or not at all.`)
  // Holes in the order they lie nearest the first section's.
  const middleOf = (loop: readonly LoopPiece[], i: number) => {
    const pts = loopPoints(loop).map(into(i))
    return scale(pts.reduce((m, p) => add(m, p), [0, 0, 0] as Vec3), 1 / pts.length)
  }
  const order = own.map((s, i) => {
    const left = s.profile.holes.map((h) => ({ h, m: middleOf(h, i) }))
    return own[0].profile.holes.map((h) => {
      const m = middleOf(h, 0)
      left.sort((a, b) => len(sub(a.m, m)) - len(sub(b.m, m)))
      return left.shift()!.h
    })
  })
  const outlines = [0, ...own[0].profile.holes.map((_, h) => h + 1)].map((l) => {
    const made = stretchesOf(own.map((s, i) => flat(l === 0 ? s.profile.outer : order[i][l - 1], i)))
    if (typeof made === 'string') throw new Error(made)
    return made
  })
  const all = outlines.flat()
  const rows = own.map((_, i) => all.flatMap((s) => s.poles[i].map((p) => out(i, p))))
  if (closed && rows[0].some((p, k) => len(sub(p, rows[rows.length - 1][k])) > 1e-6)) throw new Error('Round from the last section to the first the outlines come back turned, one piece onto another: draw them of as many pieces, each piece facing the same way in all, or leave the loft open.')
  const values = rows.map((r) => Float64Array.from(r.flat()))
  const endSlope = (e: LoftEnd | undefined, i: number): Float64Array | null => {
    if (!e) return null
    if (!(e.weight > 0)) throw new Error('An end’s weight is a number above zero: 1 leaves the section as fast as the loft goes.')
    if (e.way === 'square') return Float64Array.from(rows[i].flatMap(() => scale(frames[i].normal, e.weight)))
    // Along the faces beside: read at places along each stretch, and taken
    // onto the stretch's own poles.
    const onto = (s: RowStretch): Vec3[] => {
      const poles = s.poles[i].map((p) => out(i, p))
      const n = poles.length
      const many = s.degree === 1 ? 2 : 3 * n
      const ways = curvePoints(s, poles, many, true).map((p) => {
        const t = e.tangentAt(p)
        if (typeof t === 'string') throw new Error(t)
        return scale(t, e.weight * (dot(t, frames[i].normal) < 0 ? -1 : 1))
      })
      if (s.degree === 1) return ways
      return polesThrough(s, ways)
    }
    return Float64Array.from(all.flatMap(onto).flat())
  }
  const start = endSlope(ask.start, 0)
  const end = endSlope(ask.end, own.length - 1)
  let slopes = ask.even ? evenSlopes(at, values, closed) : slopesThrough(at, values, { start, end, closed })
  if (ask.even) {
    if (start) slopes[0] = start
    if (end) slopes[slopes.length - 1] = end
  }
  let stations = at
  let used = values
  if (guides.length > 0) ({ stations, used, slopes } = guided(ask, frames, at, values, slopes, guides))
  const loops: SkinLoop[] = []
  let from = 0
  const cut = (a: Float64Array, count: number): Vec3[] => Array.from({ length: count }, (_, k) => [a[(from + k) * 3], a[(from + k) * 3 + 1], a[(from + k) * 3 + 2]])
  for (const outline of outlines) {
    const loop: SkinLoop = { patches: [], slopes: [] }
    for (const s of outline) {
      const count = s.poles[0].length
      loop.patches.push({ degree: s.degree, knots: s.knots, mults: s.mults, rows: used.map((v) => cut(v, count)) })
      loop.slopes.push(slopes.map((v) => cut(v, count)))
      from += count
    }
    loops.push(loop)
  }
  const cap = (row: number) => {
    const [outer, ...inner] = loops.map((l) => l.patches.map((p) => rowPiece(p, row)))
    return { outer, holes: inner }
  }
  return { at: stations, loops, caps: closed ? [] : [cap(0), cap(stations.length - 1)], volume: volumeBetween(stations, used, slopes, outlines, closed) }
}

/** The poles of a cubic stretch running through ways read evenly along it:
 *  the least squares of its own basis. */
function polesThrough(s: RowStretch, ways: readonly Vec3[]): Vec3[] {
  const n = s.poles[0].length
  const m = ways.length
  // The basis by its unit poles.
  const basis = Array.from({ length: n }, (_, j) => curvePoints(s, Array.from({ length: n }, (_, k): Vec3 => [k === j ? 1 : 0, 0, 0]), m, true).map((p) => p[0]))
  const A = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => basis[i].reduce((sum, b, k) => sum + b * basis[j][k], 0) + (i === j ? 1e-12 : 0)))
  const B = Array.from({ length: n }, (_, i): Vec3 => ways.reduce((sum, w, k) => addScaled(sum, w, basis[i][k]), [0, 0, 0] as Vec3))
  for (let i = 0; i < n; i++)
    for (let r = i + 1; r < n; r++) {
      const f = A[r][i] / A[i][i]
      if (f === 0) continue
      for (let c = i; c < n; c++) A[r][c] -= f * A[i][c]
      B[r] = addScaled(B[r], B[i], -f)
    }
  for (let i = n - 1; i >= 0; i--) {
    for (let c = i + 1; c < n; c++) B[i] = addScaled(B[i], B[c], -A[i][c])
    B[i] = scale(B[i], 1 / A[i][i])
  }
  return B
}

/** The values between two stations of a spline by its slopes. */
function valueAt(at: readonly number[], values: readonly Float64Array[], slopes: readonly Float64Array[], s: number): Float64Array {
  let i = 0
  while (i + 2 < at.length && at[i + 1] < s) i++
  const h = at[i + 1] - at[i]
  const f = (s - at[i]) / h
  const [f2, f3] = [f * f, f * f * f]
  const [p, q, r, t] = [2 * f3 - 3 * f2 + 1, (f3 - 2 * f2 + f) * h, -2 * f3 + 3 * f2, (f3 - f2) * h]
  return Float64Array.from(values[i], (v, k) => p * v + q * slopes[i][k] + r * values[i + 1][k] + t * slopes[i + 1][k])
}

/** The skin stretched to its guides between the sections: where a guide
 *  goes through each section's plane it goes through it, and at every place
 *  between the plane there is moved so that the point it met follows it. */
function guided(ask: SkinLoft, frames: readonly PathPlane[], at: readonly number[], values: readonly Float64Array[], slopes: readonly Float64Array[], guides: readonly { path: PathCurve; name: string }[]) {
  const stations: number[] = []
  const first: number[] = []
  for (let i = 0; i + 1 < at.length; i++) {
    for (let j = 0; j < CELLS; j++) stations.push(at[i] + ((at[i + 1] - at[i]) * j) / CELLS)
    first.push(i * CELLS, (i + 0.5) * CELLS)
  }
  stations.push(at[at.length - 1])
  first.push(stations.length - 1)
  // The planes between, as the sections' own turn into one another.
  const track = frames.map((f) => Float64Array.from([...f.origin, ...f.normal, ...f.basisU]))
  const turn = slopesThrough(at, track)
  const planes: PathPlane[] = stations.map((s) => {
    const v = valueAt(at, track, turn, s)
    const normal = normalize([v[3], v[4], v[5]])!
    const u = normalize(addScaled([v[6], v[7], v[8]], normal, -(v[6] * normal[0] + v[7] * normal[1] + v[8] * normal[2])))!
    return { s, origin: [v[0], v[1], v[2]], normal, basisU: u, basisV: cross(normal, u) }
  })
  const flat = (p: Vec3, q: PathPlane): [number, number] => [dot(sub(p, q.origin), q.basisU), dot(sub(p, q.origin), q.basisV)]
  const met = guides.map((g) => {
    const points = guidePoints(g, planes, 'section')
    if (typeof points === 'string') throw new Error(points)
    // The points it met in the sections, carried between them as the skin's
    // own rails are.
    const seen = at.map((_, i) => Float64Array.from(points[i * CELLS]))
    const rail = slopesThrough(at, seen)
    // Its own way at a section need not be the sections': a guide has to
    // touch the outlines, or the skin does not lie on it.
    ask.sections.forEach((s, i) => {
      const p = points[i * CELLS]
      const near = Math.min(...segments(loopPoints(s.profile.outer)).map(([a, b]) => offSegment(p, a, b)))
      const reach = Math.max(...loopPoints(s.profile.outer).map((q) => len(sub(q, frames[i].origin))))
      if (near > Math.max(0.05, 0.02 * reach)) throw new Error(`${g.name} goes through ${s.name}’s plane at ${place(p)}, ${Math.round(near * 1000) / 1000} mm off its outline: a guide touches every section it guides.`) // units-ok: build message, also the agent's answer
    })
    return { points, own: stations.map((s) => Array.from(valueAt(at, seen, rail, s)) as Vec3) }
  })
  const along = (ask.stretch ?? 'along') === 'along'
  const moved = stations.map((s, i) => {
    const v = valueAt(at, values, slopes, s)
    const q = planes[i]
    const st = stretchTo(met.map((m) => flat(m.own[i], q)), met.map((m) => flat(m.points[i], q)), along && guides.length === 2)
    if (!st) throw new Error(`${guides.map((g) => g.name).join(' and ')} ${guides.length === 2 ? 'meet' : 'meets the loft’s middle'} at ${place(q.origin)}: the skin would shrink to nothing there.`)
    const row = new Float64Array(v.length)
    for (let k = 0; k < v.length; k += 3) {
      const p: Vec3 = [v[k], v[k + 1], v[k + 2]]
      const [x, y] = flat(p, q)
      const h = dot(sub(p, q.origin), q.normal)
      const to = addScaled(addScaled(addScaled(q.origin, q.basisU, st.move[0] + x * st.x[0] + y * st.y[0]), q.basisV, st.move[1] + x * st.x[1] + y * st.y[1]), q.normal, h)
      row.set(to, k)
    }
    return row
  })
  const n = stations.length
  const end = (i: number, j: number, k: number) => Float64Array.from(moved[i], (v, c) => {
    const [a, b] = [stations[j] - stations[i], stations[k] - stations[i]]
    return ((moved[j][c] - v) * b * b - (moved[k][c] - v) * a * a) / (a * b * (b - a))
  })
  const made = rowsWithin(stations, moved, first, SKIN_MM, false, { start: end(0, 1, 2), end: end(n - 1, n - 2, n - 3) })
  return { stations: made.picked.map((i) => stations[i]), used: made.picked.map((i) => moved[i]), slopes: made.slopes }
}

const segments = (points: readonly Vec3[]): [Vec3, Vec3][] => points.map((p, i) => [p, points[(i + 1) % points.length]])
function offSegment(p: Vec3, a: Vec3, b: Vec3): number {
  const d = sub(b, a)
  const l2 = dot(d, d)
  return len(sub(p, addScaled(a, d, l2 > 0 ? Math.max(0, Math.min(1, dot(sub(p, a), d) / l2)) : 0)))
}

/** The volume the skin bounds, read at places between its sections. */
function volumeBetween(at: readonly number[], values: readonly Float64Array[], slopes: readonly Float64Array[], outlines: readonly RowStretch[][], closed: boolean): number {
  const per = Math.max(2, Math.ceil(600 / at.length))
  const read = at.slice(1).flatMap((_, i) => Array.from({ length: per }, (_, j) => at[i] + ((at[i + 1] - at[i]) * j) / per))
  read.push(at[at.length - 1])
  let from = 0
  return outlines.reduce((v, outline, l) => {
    const count = outline.reduce((n, s) => n + s.poles[0].length, 0)
    const sampled = read.map((s) => {
      const row = valueAt(at, values, slopes, s)
      let k = from
      return outline.flatMap((x) => {
        const poles = x.poles[0].map((): Vec3 => [row[k * 3], row[k * 3 + 1], row[k++ * 3 + 2]])
        return curvePoints(x, poles, drawnWith(x))
      })
    })
    from += count
    return v + (l === 0 ? 1 : -1) * Math.abs(skinVolume([sampled], closed))
  }, 0)
}

/** The solid of a loft made so. */
export function loftedSkin(k: ReKernel, ask: SkinLoft): Shape {
  const made = loftRows(ask)
  return closedSkin(k, made.at, made.loops, made.caps, made.volume)
}
