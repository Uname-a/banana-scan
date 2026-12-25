// SPDX-License-Identifier: AGPL-3.0-only
// A profile swept along a smooth curve as a skin of its own making (skin.ts):
// the section at every station is the profile set in the frame carried there
// — square to the path and turning as little as it can, or keeping its own
// way, or one side of it up — turned by a twist, stretched to one or two
// guide curves, and become the next profile where there are several. Where
// the path bends tighter than the section reaches, or the guides turn it
// inside out, it says where instead of making a solid folded through itself.

import type { Vec3 } from '../../../src/core/types'
import { add, addScaled, cross, dot, len, normalize, scale, sub } from '../../../src/core/vec'
import type { ReKernel } from './kernel'
import type { LoopPiece, Profile, Shape } from './kernelTypes'
import { mmWords } from './kernelSew'
import { curveLength, type PathCurve, type PathPlane, planesAlong } from './pathPlanes'
import { piecePoints } from './loops'
import { moveProfiles } from './profiles'
import { curvePoints, drawnWith, type RowStretch, stretchesOf } from './sectionRows'
import { closedSkin, rowPiece, rowsWithin, type SkinLoop, skinVolume, type SkinPatch } from './skin'

/** How a swept section stands to its path: square to it, keeping its own
 *  way wherever the path goes, or square with one side kept towards `up`. */
export type SweepKeep = 'square' | 'parallel' | { up: Vec3 }

export interface SkinSweep {
  path: PathCurve
  /** The profiles, the first standing square to the path where it starts;
   *  each further one where its plane cuts the path. */
  sections: { profile: Profile; at: number; name: string }[]
  keep?: SweepKeep
  /** Turned by this much from the start to the end, degrees, evenly. */
  twistDeg?: number
  guides?: { path: PathCurve; name: string }[]
  /** Stretched to the guides both ways (a likeness of the profile), or only
   *  along the line to the guide — between the two. */
  stretch?: 'both' | 'along'
  /** What it is called in a refusal. */
  what?: string
  /** Where what was not asked for in so many words is said. */
  say?: (note: string) => void
}

/** How far off a section's outline a guide passes and is still on it: this,
 *  mm, or this share of how far the section reaches. */
export const GUIDE_TOUCHES_MM = 0.05
export const GUIDE_TOUCHES_SHARE = 0.02

/** How far a point lies off a profile's outline, mm. */
export function offOutline(profile: Profile, p: Vec3): number {
  const points = profile.outer.flatMap((x) => piecePoints(x))
  return Math.min(...points.map((a, i) => {
    const d = sub(points[(i + 1) % points.length], a)
    const l2 = dot(d, d)
    return len(sub(p, addScaled(a, d, l2 > 0 ? Math.max(0, Math.min(1, dot(sub(p, a), d) / l2)) : 0)))
  }))
}

/** How near the motion it is the skin's splines run, mm. */
const SKIN_MM = 1e-3
/** The stations read along a piece of the path. */
const CELLS = 64
/** The section moves on by this share at least of what its path does, at
 *  every point of it: less, and it is about to fold. */
const FORWARD = 0.02
/** With one side kept up, the path may come this near that way, degrees. */
const UP_MOST_DEG = 80

const r3 = (x: number) => Math.round(x * 1000) / 1000 || 0
const place = (p: Vec3) => `(${p.map(r3).join(', ')})`
// units-ok: build message, also the agent's answer
const mm = (d: number) => `${mmWords(d)} mm`

/** The lengths read along the path: every piece of it in equal parts. */
function stationsOn(path: PathCurve): { at: number[]; first: number[] } {
  const at = [0]
  const first = [0]
  let s = 0
  for (const span of path.spans) {
    // Eight to a bend's worth of it at least: by how much it turns.
    let turn = 0
    for (let i = 0; i < 64; i++) turn += Math.acos(Math.max(-1, Math.min(1, dot(span.at((span.length * i) / 64).tangent, span.at((span.length * (i + 1)) / 64).tangent))))
    const cells = Math.min(512, Math.max(CELLS, 2 ** Math.ceil(Math.log2(Math.max(1, (turn * 180) / Math.PI)))))
    for (let i = 1; i <= cells; i++) at.push(s + (span.length * i) / cells)
    s += span.length
    first.push(at.length - 1)
    for (let q = 1; q < 4; q++) first.push(at.length - 1 - (cells * q) / 4)
  }
  at[at.length - 1] = curveLength(path)
  return { at, first: first.sort((a, b) => a - b) }
}

/** Where a guide goes through the plane of each station, walked along it. */
export function guidePoints(guide: { path: PathCurve; name: string }, planes: readonly PathPlane[], of: 'path' | 'section' = 'path'): Vec3[] | string {
  const total = curveLength(guide.path)
  const n = 2000
  const read = (s: number) => {
    let x = Math.max(0, Math.min(total, s))
    for (const span of guide.path.spans) {
      if (x <= span.length) return span.at(x).point
      x -= span.length
    }
    return guide.path.spans[guide.path.spans.length - 1].end
  }
  const points = Array.from({ length: n + 1 }, (_, i) => read((total * i) / n))
  const side = (p: Vec3, q: PathPlane) => dot(sub(p, q.origin), q.normal)
  /** The crossing of a plane nearest `near`: the length along the guide. */
  const crossing = (q: PathPlane, near: Vec3): number | null => {
    let best: number | null = null
    let off = Infinity
    for (let i = 0; i < n; i++) {
      const [a, b] = [side(points[i], q), side(points[i + 1], q)]
      if (a * b > 0 || a === b) continue
      const s = ((i + a / (a - b)) * total) / n
      const d = len(sub(read(s), near))
      if (d < off) [best, off] = [s, d]
    }
    // An end that stops a hair short of the plane is on it.
    if (best === null) {
      for (const s of [0, total]) {
        const h = Math.abs(side(read(s), q))
        if (h < 0.05 + 0.002 * total) return s
      }
    }
    return best
  }
  const out: Vec3[] = []
  // Of several crossings at the start, the one nearest the path.
  let near = planes[0].origin
  for (const q of planes) {
    const s = crossing(q, near)
    if (s === null) return `${guide.name} does not reach the section at ${place(q.origin)}${of === 'path' ? `, ${mm(q.s)} along the path` : ''}: a guide runs beside the whole of it.`
    // Refined on the curve itself, a chord's length either side.
    let [lo, hi] = [Math.max(0, s - total / n), Math.min(total, s + total / n)]
    if (side(read(lo), q) * side(read(hi), q) < 0)
      for (let k = 0; k < 40; k++) {
        const mid = (lo + hi) / 2
        if (side(read(lo), q) * side(read(mid), q) <= 0) hi = mid
        else lo = mid
      }
    else lo = hi = s
    const p = read((lo + hi) / 2)
    out.push(p)
    near = p
  }
  return out
}

/** The map of a section's own x, y at a station: where its middle goes and
 *  what its two ways become. */
interface Stretch {
  move: [number, number]
  x: [number, number]
  y: [number, number]
}

export function stretchTo(g0: readonly [number, number][], g: readonly [number, number][], along: boolean): Stretch | null {
  // One guide: from the path to it. Two: from the middle between them.
  const two = g0.length === 2
  const mid = (p: readonly [number, number][]): [number, number] => (two ? [(p[0][0] + p[1][0]) / 2, (p[0][1] + p[1][1]) / 2] : [0, 0])
  const [m0, m] = [mid(g0), mid(g)]
  const [h0, h] = [[g0[0][0] - m0[0], g0[0][1] - m0[1]], [g[0][0] - m[0], g[0][1] - m[1]]]
  const [l0, l] = [Math.hypot(h0[0], h0[1]), Math.hypot(h[0], h[1])]
  if (!(l0 > 1e-6) || !(l > 1e-6)) return null
  const [e0, e] = [[h0[0] / l0, h0[1] / l0], [h[0] / l, h[1] / l]]
  const k = l / l0
  const c = along ? 1 : k
  // Along the line to the guide by k, across it by c, turned from e0 to e.
  const to = (x: number, y: number): [number, number] => {
    const a = (x * e0[0] + y * e0[1]) * k
    const b = (-x * e0[1] + y * e0[0]) * c
    return [a * e[0] - b * e[1], a * e[1] + b * e[0]]
  }
  const [mx, my] = to(m0[0], m0[1])
  return { move: [m[0] - mx, m[1] - my], x: to(1, 0), y: to(0, 1) }
}

/** Slices of a smooth way between sections: how much of each there is at a
 *  length along the path. */
function shares(at: readonly number[], s: number): number[] {
  const out = at.map(() => 0)
  if (s <= at[0]) out[0] = 1
  else if (s >= at[at.length - 1]) out[at.length - 1] = 1
  else {
    let i = 0
    while (at[i + 1] < s) i++
    const h = at[i + 1] - at[i]
    const f = (s - at[i]) / h
    if (at.length === 2) return [1 - f, f]
    // Smooth through each: a cubic by the slopes there.
    const f2 = f * f
    const f3 = f2 * f
    const [p, q, r, t] = [2 * f3 - 3 * f2 + 1, f3 - 2 * f2 + f, -2 * f3 + 3 * f2, f3 - f2]
    const slope = (j: number, w: number) => {
      // The mean slope of the two spans beside j, each weighed by the other.
      if (j === 0) [out[0], out[1]] = [out[0] - w, out[1] + w]
      else if (j === at.length - 1) [out[j - 1], out[j]] = [out[j - 1] - w, out[j] + w]
      else {
        const [a, b] = [at[j] - at[j - 1], at[j + 1] - at[j]]
        const [wa, wb] = [(w * h * b) / (a + b) / a, (w * h * a) / (a + b) / b]
        out[j - 1] -= wa
        out[j] += wa - wb
        out[j + 1] += wb
      }
    }
    out[i] += p
    out[i + 1] += r
    slope(i, q)
    slope(i + 1, t)
  }
  return out
}

/** The skin's sections by number: everything about a sweep but the kernel's
 *  part. Throws with a sentence where it cannot be. */
export function sweepRows(ask: SkinSweep): { at: number[]; loops: SkinLoop[]; caps: { outer: LoopPiece[]; holes: LoopPiece[][] }[]; volume: number; picked: number } {
  const { path, sections } = ask
  const what = ask.what ?? 'the path'
  const keep = ask.keep ?? 'square'
  const guides = ask.guides ?? []
  const { at, first } = stationsOn(path)
  const total = at[at.length - 1]
  let planes = planesAlong(path, at.map((s) => (path.closed ? Math.min(s, total * (1 - 1e-9)) : s)))
  for (let i = 0; i + 1 < path.spans.length + (path.closed ? 1 : 0); i++) {
    const [a, b] = [path.spans[i], path.spans[(i + 1) % path.spans.length]]
    const turn = (Math.acos(Math.max(-1, Math.min(1, dot(a.at(a.length).tangent, b.at(0).tangent)))) * 180) / Math.PI
    if (turn > 1) throw new Error(`${what} turns a corner of ${turn.toFixed(1)}° at ${place(a.end)}: a section cannot follow it round. Round the corner — a curve’s smooth: true runs through it — or sweep each side of it on its own and join them.`)
  }
  // The frames the section is set in.
  if (keep === 'parallel') {
    const { normal, basisU, basisV } = planes[0]
    const back = planes.findIndex((p) => dot(p.normal, normal) < 0.1)
    if (path.closed || back >= 0) throw new Error(`Kept parallel to itself the section lies along ${what} at ${place((planes[back] ?? planes[0]).origin)} and sweeps nothing there: keep it square, or end the path sooner.`)
    planes = planes.map((p) => ({ ...p, basisU, basisV }))
  } else if (typeof keep === 'object') {
    const up = normalize(keep.up)
    if (!up) throw new Error('The way kept up has no direction.')
    const steep = planes.findIndex((p) => Math.abs(dot(p.normal, up)) > Math.sin((UP_MOST_DEG * Math.PI) / 180))
    if (steep >= 0) throw new Error(`${what} runs along the way kept up at ${place(planes[steep].origin)}: nothing says how the section stands there. Give another up, or leave it out.`)
    planes = planes.map((p) => {
      const basisU = normalize(cross(up, p.normal))!
      return { ...p, basisU, basisV: cross(p.normal, basisU) }
    })
  }
  // Round a closed path the frame carried comes back turned by what the path
  // twists in space: spread over it, the section closes on itself.
  let around = 0
  if (path.closed && keep === 'square') {
    const [a, b] = [planes[0], planes[planes.length - 1]]
    around = -Math.atan2(dot(b.basisU, a.basisV), dot(b.basisU, a.basisU))
  }
  const twist = ((ask.twistDeg ?? 0) * Math.PI) / 180
  if (path.closed && Math.abs(twist) > 1e-12) throw new Error('A twist round a closed path would not meet itself: open the path, or leave the twist out.')
  const turned = planes.map((p, i) => {
    const a = ((around + twist) * at[i]) / total
    if (a === 0) return p
    const [c, s] = [Math.cos(a), Math.sin(a)]
    return { ...p, basisU: add(scale(p.basisU, c), scale(p.basisV, s)), basisV: add(scale(p.basisU, -s), scale(p.basisV, c)) }
  })
  // The guides in each frame.
  if (guides.length > 2) throw new Error('A sweep takes one guide or two.')
  if (guides.length > 0 && Math.abs(twist) > 1e-12) throw new Error('The guides say how the section turns: leave the twist out, or the guides.')
  if (guides.length > 0 && path.closed) throw new Error('Guides run beside an open path: a closed one takes none.')
  if (guides.length > 0 && keep === 'parallel') throw new Error('Guides are met in planes square to the path: keep the section square to it with them.')
  let stretches: Stretch[] | null = null
  if (guides.length > 0) {
    const met = guides.map((g) => {
      const points = guidePoints(g, turned)
      if (typeof points === 'string') throw new Error(points)
      // The section is stretched in proportion to how the guide goes, and so
      // follows one beside it too: its edge then lies elsewhere.
      for (const s of sections) {
        const i = at.reduce((b, x, j) => (Math.abs(x - s.at) < Math.abs(at[b] - s.at) ? j : b), 0)
        const off = offOutline(s.profile, points[i])
        const reach = Math.max(...s.profile.outer.flatMap((x) => piecePoints(x)).map((q) => len(sub(q, turned[i].origin))))
        if (off > Math.max(GUIDE_TOUCHES_MM, GUIDE_TOUCHES_SHARE * reach)) ask.say?.(`${g.name} passes ${mm(off)} off ${s.name === 'The profile' ? 'the profile' : s.name} at ${place(points[i])}: the section is stretched in the proportion the guide goes, and its edge does not lie on the guide. Start the guide on the outline for that.`)
      }
      return points.map((p, i): [number, number] => [dot(sub(p, turned[i].origin), turned[i].basisU), dot(sub(p, turned[i].origin), turned[i].basisV)])
    })
    const along = (ask.stretch ?? (guides.length === 2 ? 'along' : 'both')) === 'along'
    stretches = turned.map((p, i) => {
      const s = stretchTo(met.map((m) => m[0]), met.map((m) => m[i]), along)
      if (!s) throw new Error(`${guides.map((g) => g.name).join(' and ')} ${guides.length === 2 ? 'meet' : 'meets the path'} at ${place(p.origin)}: the section would shrink to nothing there.`)
      return s
    })
  }
  // Every section in the frame where it stands, and there undone what the
  // guides do, so that it comes out as drawn.
  const index = sections.map((x) => at.reduce((b, s, i) => (Math.abs(s - x.at) < Math.abs(at[b] - x.at) ? i : b), 0))
  const local = sections.map((x, j) => {
    const p = turned[index[j]]
    const st = stretches?.[index[j]]
    const det = st ? st.x[0] * st.y[1] - st.x[1] * st.y[0] : 1
    // By numbers alone: a point of the plane into its x, y.
    const point = (q: Vec3): Vec3 => {
      const d = sub(q, p.origin)
      const [x, y] = [dot(d, p.basisU), dot(d, p.basisV)]
      if (!st) return [x, y, 0]
      const [a, b] = [x - st.move[0], y - st.move[1]]
      return [(a * st.y[1] - b * st.y[0]) / det, (b * st.x[0] - a * st.x[1]) / det, 0]
    }
    return { x, st, point }
  })
  const flatLoop = (loop: readonly LoopPiece[], j: number): LoopPiece[] => {
    const { point, st } = local[j]
    const similar = !st || (Math.abs(st.x[0] - st.y[1]) < 1e-9 && Math.abs(st.x[1] + st.y[0]) < 1e-9)
    if (!similar) throw new Error('A section past the first is drawn at its own size: with guides that stretch it one way only, give one profile.')
    const size = st ? Math.hypot(st.x[0], st.x[1]) : 1
    return moveProfiles([{ outer: [...loop], holes: [] }], { point, dir: () => [0, 0, 1] })[0].outer.map((q) => (q.kind === 'circle' ? { ...q, radius: q.radius / size } : q))
  }
  const holes = sections[0].profile.holes.length
  const odd = sections.find((x) => x.profile.holes.length !== holes)
  if (odd) throw new Error(`${odd.name} has ${odd.profile.holes.length} hole${odd.profile.holes.length === 1 ? '' : 's'} where ${sections[0].name} has ${holes}: a hole runs the whole way or not at all.`)
  const loopsOf = (pick: (p: Profile) => LoopPiece[]): RowStretch[] => {
    const made = stretchesOf(sections.map((x, j) => flatLoop(pick(x.profile), j)))
    if (typeof made === 'string') throw new Error(made)
    return made
  }
  // Holes in the order they lie nearest the first section's.
  const order = sections.map((x, j) => {
    const middle = (loop: LoopPiece[], i: number) => {
      const pts = flatLoop(loop, i).flatMap((q) => (q.kind === 'circle' ? [q.center] : q.kind === 'spline' ? q.poles : [q.a, q.b]))
      return scale(pts.reduce((s, p) => add(s, p), [0, 0, 0] as Vec3), 1 / pts.length)
    }
    const left = x.profile.holes.map((h) => ({ h, m: middle(h, j) }))
    return sections[0].profile.holes.map((h) => {
      const m = middle(h, 0)
      left.sort((a, b) => len(sub(a.m, m)) - len(sub(b.m, m)))
      return left.shift()!.h
    })
  })
  const outlines = [loopsOf((p) => p.outer), ...Array.from({ length: holes }, (_, h) => loopsOf((p) => order[sections.findIndex((x) => x.profile === p)][h]))]
  const stands = sections.map((x) => x.at)
  const mix = at.map((s) => shares(stands, s))
  const set = (p: Vec3, i: number): Vec3 => {
    const st = stretches?.[i]
    const [x, y] = st ? [st.move[0] + p[0] * st.x[0] + p[1] * st.y[0], st.move[1] + p[0] * st.x[1] + p[1] * st.y[1]] : [p[0], p[1]]
    return addScaled(addScaled(turned[i].origin, turned[i].basisU, x), turned[i].basisV, y)
  }
  // All the poles of all the loops at every station, as one row of numbers.
  const flat = outlines.flat()
  const rows = at.map((_, i) => {
    const out: Vec3[] = []
    for (const s of flat) for (let k = 0; k < s.poles[0].length; k++) out.push(set(s.poles.reduce((sum, poles, j) => addScaled(sum, poles[k], mix[i][j]), [0, 0, 0] as Vec3), i))
    return out
  })
  foldCheck(rows, turned, at, what)
  crossCheck(path, rows, turned)
  const values = rows.map((r) => Float64Array.from(r.flat()))
  const end = (i: number, j: number, k: number) => Float64Array.from(values[i], (v, c) => {
    // The slope at an end by three stations, to the second order.
    const [a, b] = [at[j] - at[i], at[k] - at[i]]
    return ((values[j][c] - v) * b * b - (values[k][c] - v) * a * a) / (a * b * (b - a))
  })
  const n = at.length
  const { picked, slopes } = rowsWithin(at, values, [...first, ...index], SKIN_MM, path.closed, path.closed ? {} : { start: end(0, 1, 2), end: end(n - 1, n - 2, n - 3) })
  const loops: SkinLoop[] = []
  let from = 0
  for (const outline of outlines) {
    const loop: SkinLoop = { patches: [], slopes: [] }
    for (const s of outline) {
      const count = s.poles[0].length
      const cut = (a: Float64Array): Vec3[] => Array.from({ length: count }, (_, k) => [a[(from + k) * 3], a[(from + k) * 3 + 1], a[(from + k) * 3 + 2]])
      loop.patches.push({ degree: s.degree, knots: s.knots, mults: s.mults, rows: picked.map((i) => cut(values[i])) })
      loop.slopes.push(slopes.map(cut))
      from += count
    }
    loops.push(loop)
  }
  const cap = (i: number) => {
    const row = i === 0 ? 0 : picked.length - 1
    const [outer, ...inner] = loops.map((l) => l.patches.map((p: SkinPatch) => rowPiece(p, row)))
    return { outer, holes: inner }
  }
  return { at: picked.map((i) => at[i]), loops, caps: path.closed ? [] : [cap(0), cap(1)], volume: volumeOf(rows, outlines, path.closed), picked: picked.length }
}

/** The volume the rows bound, holes taken off. */
function volumeOf(rows: readonly Vec3[][], outlines: readonly RowStretch[][], closed: boolean): number {
  let from = 0
  let v = 0
  outlines.forEach((outline, l) => {
    const sampled = rows.map((row) => {
      let at = from
      return outline.flatMap((s) => {
        const poles = row.slice(at, at + s.poles[0].length)
        at += poles.length
        return curvePoints(s, poles, drawnWith(s))
      })
    })
    from += outline.reduce((n, s) => n + s.poles[0].length, 0)
    v += (l === 0 ? 1 : -1) * Math.abs(skinVolume([sampled], closed))
  })
  return v
}

/** Every point of the section has to go on along the path with it: one that
 *  stands still or goes back folds the skin. */
function foldCheck(rows: readonly Vec3[][], planes: readonly PathPlane[], at: readonly number[], what: string): void {
  let worst = Infinity
  let where = 0
  let reach = 0
  for (let i = 0; i + 1 < rows.length; i++) {
    const h = at[i + 1] - at[i]
    const way = normalize(add(planes[i].normal, planes[i + 1].normal))!
    rows[i].forEach((p, k) => {
      const go = dot(sub(rows[i + 1][k], p), way) / h
      if (go < worst) [worst, where, reach] = [go, i, len(sub(p, planes[i].origin))]
    })
  }
  if (worst < FORWARD) {
    const turn = Math.acos(Math.max(-1, Math.min(1, dot(planes[where].normal, planes[where + 1].normal))))
    const radius = turn > 1e-9 ? (at[where + 1] - at[where]) / turn : Infinity
    throw new Error(`${what} bends ${Number.isFinite(radius) ? `to a radius of ${mm(radius)}` : 'too tightly'} at ${place(planes[where].origin)} and the section reaches ${mm(reach)} to the inside of it: it would fold through itself there. A smaller profile, or a gentler path.`)
  }
}

/** A path that comes back past itself within the section's own body: two
 *  stretches of the skin would cross. */
function crossCheck(path: PathCurve, rows: readonly Vec3[][], planes: readonly PathPlane[]): void {
  const n = planes.length
  const least = rows.map((r, i) => Math.min(...r.map((p) => len(sub(p, planes[i].origin)))))
  const most = rows.map((r, i) => Math.max(...r.map((p) => len(sub(p, planes[i].origin)))))
  const inside = rows.map((_, i) => least[i] > 0.05 * most[i])
  const step = Math.max(1, Math.floor(n / 250))
  for (let i = 0; i < n; i += step)
    for (let j = i + step; j < n; j += step) {
      const apart = Math.abs(planes[j].s - planes[i].s)
      const round = path.closed ? Math.min(apart, planes[n - 1].s - apart) : apart
      if (round < 4 * (most[i] + most[j])) continue
      if (inside[i] && inside[j] && len(sub(planes[i].origin, planes[j].origin)) < 0.9 * (least[i] + least[j])) throw new Error(`The path comes back within the section’s own reach at ${place(planes[i].origin)}: the sweep would run through itself.`)
    }
}

/** The solid of a sweep along a smooth curve. */
export function sweptSkin(k: ReKernel, ask: SkinSweep): Shape {
  const made = sweepRows(ask)
  return closedSkin(k, made.at, made.loops, made.caps, made.volume)
}
