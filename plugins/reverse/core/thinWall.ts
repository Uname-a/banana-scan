// SPDX-License-Identifier: AGPL-3.0-only
// The walls that stand along a sketch's lines: each chain drawn — open, or
// closed as a tube is — given a thickness, to its left, its right or half to
// each, as a closed profile an extrude takes.
//
// A line and an arc run beside themselves as a line and an arc; where two
// meet, what runs beside them is carried on or cut back to where they cross,
// a sharp corner's outside rounded where they do not. A spline is run beside
// by a spline through points off it, held to a micron.

import type { Vec2 } from '../../../src/core/flat/types'
import type { Vec3 } from '../../../src/core/types'
import type { LoopPiece, Profile } from './kernelTypes'
import { frameMap, moveProfiles, sketchChains } from './profiles'
import type { SketchFeature, ThinWall } from './features'
import { bsplineAt, splineAt, splineCurve, splineEnd, splineStretch } from './sketchSpline'
import { anchorPoint, TOUCH_MM } from './sketch'

/** The sketch plane's own frame: what is worked on is flat. */
const FLAT = { origin: [0, 0, 0] as Vec3, basisU: [1, 0, 0] as Vec3, basisV: [0, 1, 0] as Vec3, normal: [0, 0, 1] as Vec3 }

/** A spline beside another strays from the true distance by no more. */
const BESIDE_MM = 1e-3
/** A corner's outside runs on to a point no further than this many
 *  thicknesses away; past it, it is rounded. */
const MITRE = 4

export interface FlatLine {
  kind: 'line'
  a: Vec2
  b: Vec2
}
export interface FlatArc {
  kind: 'arc'
  c: Vec2
  r: number
  /** Radians, and how far round: positive turns left. */
  start: number
  sweep: number
}
export interface FlatCurve {
  kind: 'spline'
  poles: Vec2[]
  knots: number[]
  mults: number[]
}
export type FlatPiece = (FlatLine | FlatArc | FlatCurve) & { entity?: number }

const xy = (p: Vec3): Vec2 => [p[0], p[1]]
const sub2 = (a: Vec2, b: Vec2): Vec2 => [a[0] - b[0], a[1] - b[1]]
const off = (p: Vec2, d: Vec2, s: number): Vec2 => [p[0] + d[0] * s, p[1] + d[1] * s]
const cross2 = (a: Vec2, b: Vec2) => a[0] * b[1] - a[1] * b[0]
const dot2 = (a: Vec2, b: Vec2) => a[0] * b[0] + a[1] * b[1]
const gap = (a: Vec2, b: Vec2) => Math.hypot(a[0] - b[0], a[1] - b[1])
const unit2 = (d: Vec2): Vec2 => {
  const l = Math.hypot(d[0], d[1]) || 1
  return [d[0] / l, d[1] / l]
}
/** Square to a direction, to its left. */
const left = (d: Vec2): Vec2 => [-d[1], d[0]]
const onArc = (c: Vec2, r: number, at: number): Vec2 => [c[0] + r * Math.cos(at), c[1] + r * Math.sin(at)]
const round2 = (v: number) => Math.round(v * 100) / 100
const placeOf = (p: Vec2) => `(${round2(p[0])}, ${round2(p[1])})`

/** A chain's piece in the flat. */
function flat(p: LoopPiece): FlatPiece {
  const entity = p.entity !== undefined ? { entity: p.entity } : {}
  if (p.kind === 'line') return { kind: 'line', a: xy(p.a), b: xy(p.b), ...entity }
  if (p.kind === 'circle') return { kind: 'arc', c: xy(p.center), r: p.radius, start: 0, sweep: 2 * Math.PI, ...entity }
  if (p.kind === 'spline') return { kind: 'spline', poles: p.poles.map(xy), knots: [...p.knots], mults: [...p.mults], ...entity }
  // The circle through its three points.
  const [a, m, b] = [xy(p.a), xy(p.m), xy(p.b)]
  const [u, v] = [sub2(m, a), sub2(b, a)]
  const d = 2 * cross2(u, v)
  const [uu, vv] = [dot2(u, u), dot2(v, v)]
  const c: Vec2 = [a[0] + (v[1] * uu - u[1] * vv) / d, a[1] + (u[0] * vv - v[0] * uu) / d]
  const at = (q: Vec2) => Math.atan2(q[1] - c[1], q[0] - c[0])
  const start = at(a)
  const turn = (to: number) => (((to - start) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)
  const sweep = turn(at(m)) < turn(at(b)) ? turn(at(b)) : turn(at(b)) - 2 * Math.PI
  return { kind: 'arc', c, r: gap(a, c), start, sweep, ...entity }
}

function turned(p: FlatPiece): FlatPiece {
  if (p.kind === 'line') return { ...p, a: p.b, b: p.a }
  if (p.kind === 'arc') return { ...p, start: p.start + p.sweep, sweep: -p.sweep }
  const span = p.knots[0] + p.knots[p.knots.length - 1]
  return { ...p, poles: [...p.poles].reverse(), knots: p.knots.map((k) => span - k).reverse(), mults: [...p.mults].reverse() }
}

/** Where a piece is, and the way it runs, at its start (0) or its end (1). */
function endAt(p: FlatPiece, end: 0 | 1): { at: Vec2; dir: Vec2 } {
  if (p.kind === 'line') return { at: end ? p.b : p.a, dir: unit2(sub2(p.b, p.a)) }
  if (p.kind === 'arc') {
    const a = p.start + end * p.sweep
    const s = Math.sign(p.sweep)
    return { at: onArc(p.c, p.r, a), dir: [-Math.sin(a) * s, Math.cos(a) * s] }
  }
  const n = p.poles.length
  const [i, j] = end ? [n - 2, n - 1] : [0, 1]
  return { at: p.poles[end ? n - 1 : 0], dir: unit2(sub2(p.poles[j], p.poles[i])) }
}

/** Points along a piece, both ends among them. */
export function drawnFlat(p: FlatPiece): Vec2[] {
  if (p.kind === 'line') return [p.a, p.b]
  if (p.kind === 'arc') {
    const n = Math.max(4, Math.ceil(Math.abs(p.sweep) / 0.1))
    return Array.from({ length: n + 1 }, (_, i) => onArc(p.c, p.r, p.start + (p.sweep * i) / n))
  }
  const [k0, k1] = [p.knots[0], p.knots[p.knots.length - 1]]
  const n = Math.max(24, 12 * (p.knots.length - 1))
  return Array.from({ length: n + 1 }, (_, i) => bsplineAt({ poles: p.poles as number[][], knots: p.knots, mults: p.mults }, k0 + ((k1 - k0) * i) / n) as Vec2)
}

/** The sketch's chains in the flat, each run the way its first drawn piece
 *  was drawn. */
export function flatChains(sketch: Pick<SketchFeature, 'sketch'>): { pieces: FlatPiece[]; closed: boolean }[] {
  const order = new Map(sketch.sketch.entities.map((e, i) => [e.id, i]))
  return sketchChains({ frame: { ...FLAT, spacing: 1 } as unknown as SketchFeature['frame'], sketch: sketch.sketch }).map((chain) => {
    let pieces = chain.map(flat)
    const first = pieces.reduce((a, b) => ((order.get(b.entity!) ?? 0) < (order.get(a.entity!) ?? 0) ? b : a))
    const e = sketch.sketch.entities.find((x) => x.id === first.entity)
    const round = pieces.length === 1 && Math.abs(first.kind === 'arc' ? first.sweep : 0) > 2 * Math.PI - 1e-9
    if (e && !round && gap(anchorPoint(e, 'a'), endAt(first, 0).at) > gap(anchorPoint(e, 'a'), endAt(first, 1).at)) pieces = pieces.reverse().map(turned)
    return { pieces, closed: round || gap(endAt(pieces[0], 0).at, endAt(pieces[pieces.length - 1], 1).at) <= TOUCH_MM }
  })
}

/** What runs beside a spline at a distance to its left. */
function besideCurve(p: FlatCurve, d: number): FlatCurve | string {
  const b = { poles: p.poles as number[][], knots: p.knots, mults: p.mults }
  const [k0, k1] = [p.knots[0], p.knots[p.knots.length - 1]]
  const h = (k1 - k0) * 1e-6
  const wayAt = (t: number): Vec2 => (t <= k0 ? endAt(p, 0).dir : t >= k1 ? endAt(p, 1).dir : unit2(sub2(bsplineAt(b, Math.min(k1, t + h)) as Vec2, bsplineAt(b, Math.max(k0, t - h)) as Vec2)))
  const beside = (t: number): Vec2 => off(bsplineAt(b, t) as Vec2, left(wayAt(t)), d)
  const angle = (v: Vec2) => Math.atan2(v[1], v[0])
  let n = Math.max(12, 6 * (p.knots.length - 1))
  for (let round = 0; ; round++, n *= 2) {
    const ts = Array.from({ length: n + 1 }, (_, i) => k0 + ((k1 - k0) * i) / n)
    const pts = ts.map(beside)
    for (let i = 0; i < n; i++) if (dot2(sub2(pts[i + 1], pts[i]), wayAt((ts[i] + ts[i + 1]) / 2)) <= 0) return `it bends tighter than the wall is thick at ${placeOf(bsplineAt(b, ts[i]) as Vec2)}`
    const fit = splineCurve({ pts, startDir: angle(wayAt(k0)), endDir: angle(wayAt(k1)) })
    // Midway between two of its points it lies the distance off, or the
    // points are too few.
    const worst = Math.max(...ts.slice(1).map((t, i) => Math.abs(dot2(sub2(splineAt(fit, i + 0.5), beside((t + ts[i]) / 2)), left(wayAt((t + ts[i]) / 2))))))
    if (worst <= BESIDE_MM || round === 4) {
      const s = splineStretch(fit, 0, splineEnd(fit))
      return s ? { kind: 'spline', poles: s.poles, knots: s.knots, mults: s.mults } : 'nothing runs beside it'
    }
  }
}

/** What runs beside a piece, a distance to its left (negative: right),
 *  before its ends are cut to its neighbours' — or why nothing does. */
function beside(p: FlatPiece, d: number): FlatPiece | string {
  const entity = p.entity !== undefined ? { entity: p.entity } : {}
  if (p.kind === 'line') {
    const n = left(unit2(sub2(p.b, p.a)))
    return { kind: 'line', a: off(p.a, n, d), b: off(p.b, n, d), ...entity }
  }
  if (p.kind === 'arc') {
    const r = p.r - d * Math.sign(p.sweep)
    // units-ok: build message, also the agent's answer
    return r > 1e-3 ? { ...p, r } : `its radius of ${round2(p.r)} mm leaves no room for the wall inside it`
  }
  const s = besideCurve(p, d)
  return typeof s === 'string' ? s : { ...s, ...entity }
}

/** Where the lines or circles two pieces lie on cross, nearest a point. */
function crossingOf(p: FlatPiece, q: FlatPiece, near: Vec2): Vec2 | null {
  const all: Vec2[] = []
  const lineOf = (l: FlatLine) => ({ o: l.a, d: unit2(sub2(l.b, l.a)) })
  if (p.kind === 'line' && q.kind === 'line') {
    const [a, b] = [lineOf(p), lineOf(q)]
    const c = cross2(a.d, b.d)
    if (Math.abs(c) > 1e-9) all.push(off(a.o, a.d, cross2(sub2(b.o, a.o), b.d) / c))
  } else if (p.kind === 'arc' && q.kind === 'arc') {
    const D = gap(p.c, q.c)
    if (D > 1e-9) {
      const x = (D * D + p.r * p.r - q.r * q.r) / (2 * D)
      const h2 = p.r * p.r - x * x
      // Touching, to the rounding.
      const h = h2 > 0 ? Math.sqrt(h2) : h2 > -1e-9 ? 0 : NaN
      const u = unit2(sub2(q.c, p.c))
      if (Number.isFinite(h)) for (const s of [h, -h]) all.push(off(off(p.c, u, x), left(u), s))
    }
  } else if (p.kind !== 'spline' && q.kind !== 'spline') {
    const [l, a] = p.kind === 'line' ? [lineOf(p), q as FlatArc] : [lineOf(q as FlatLine), p as FlatArc]
    const t = dot2(sub2(a.c, l.o), l.d)
    const foot = off(l.o, l.d, t)
    const h2 = a.r * a.r - gap(foot, a.c) ** 2
    const h = h2 > 0 ? Math.sqrt(h2) : h2 > -1e-9 ? 0 : NaN
    if (Number.isFinite(h)) for (const s of [h, -h]) all.push(off(foot, l.d, s))
  }
  return all.sort((a, b) => gap(a, near) - gap(b, near))[0] ?? null
}

/** A piece with one end carried on or cut back to a point on what it lies
 *  on — null when that would turn it round. */
function endedAt(p: FlatPiece, end: 0 | 1, at: Vec2): FlatPiece | null {
  if (p.kind === 'line') {
    const q = end ? { ...p, b: at } : { ...p, a: at }
    return dot2(sub2(q.b, q.a), sub2(p.b, p.a)) > 1e-9 ? q : null
  }
  if (p.kind === 'arc') {
    const was = p.start + end * p.sweep
    let to = Math.atan2(at[1] - p.c[1], at[0] - p.c[0])
    to += 2 * Math.PI * Math.round((was - to) / (2 * Math.PI))
    const q = end ? { ...p, sweep: to - p.start } : { ...p, start: to, sweep: p.start + p.sweep - to }
    return q.sweep * Math.sign(p.sweep) > 1e-9 && Math.abs(q.sweep) < 2 * Math.PI ? q : null
  }
  const poles = [...p.poles]
  poles[end ? poles.length - 1 : 0] = at
  return { ...p, poles }
}

/** What runs beside a whole chain, its corners made — or why nothing does. */
function besideChain(chain: readonly FlatPiece[], closed: boolean, d: number, thickness: number): FlatPiece[] | string {
  // units-ok: build message, also the agent's answer
  const no = (why: string) => `A wall of ${round2(thickness)} mm does not go along the sketch: ${why}. A thinner wall, or one to the other side, may.`
  const run: FlatPiece[] = []
  for (const p of chain) {
    const b = beside(p, d)
    if (typeof b === 'string') return no(`at ${placeOf(endAt(p, 0).at)} ${b}`)
    run.push(b)
  }
  if (Math.abs(d) < 1e-12) return run
  const joins: (FlatPiece | null)[] = run.map(() => null)
  const count = closed ? chain.length : chain.length - 1
  if (closed && chain.length === 1) return run
  for (let i = 0; i < count; i++) {
    const j = (i + 1) % chain.length
    const [was, next] = [endAt(chain[i], 1), endAt(chain[j], 0)]
    const [p, q] = [endAt(run[i], 1).at, endAt(run[j], 0).at]
    const corner = was.at
    if (gap(p, q) <= 1e-6) {
      const set = run[j].kind === 'spline' ? endedAt(run[j], 0, p) : null
      if (set) run[j] = set
      continue
    }
    const turns = cross2(was.dir, next.dir)
    /** The side the chain turns away from. */
    const outside = turns * d < 0 || (Math.abs(turns) < 1e-9 && dot2(was.dir, next.dir) < 0)
    const x = crossingOf(run[i], run[j], corner)
    const tight = run[i].kind === 'spline' || run[j].kind === 'spline' ? `at the corner at ${placeOf(corner)} a spline would have to be cut back — round the corner` : `the corner at ${placeOf(corner)} is too tight for it`
    if (x && (!outside || gap(x, corner) <= MITRE * Math.abs(d))) {
      const [a, b] = [endedAt(run[i], 1, x), endedAt(run[j], 0, x)]
      if (a && b) {
        run[i] = a
        run[j] = b
        continue
      }
      if (!outside) return no(tight)
    }
    if (!outside) return no(tight)
    // Rounded about the corner, from the one to the other.
    const from = Math.atan2(p[1] - corner[1], p[0] - corner[0])
    const by = ((Math.atan2(q[1] - corner[1], q[0] - corner[0]) - from + 3 * Math.PI) % (2 * Math.PI)) - Math.PI
    joins[i] = { kind: 'arc', c: corner, r: Math.abs(d), start: from, sweep: by }
  }
  return run.flatMap((p, i) => (joins[i] ? [p, joins[i]!] : [p]))
}

/** Where a closed run of points crosses itself, or two such runs one
 *  another — null when they stay clear. */
export function crossesItself(loop: readonly Vec2[], other?: readonly Vec2[]): Vec2 | null {
  const o = other ?? loop
  for (let i = 0; i < loop.length; i++) {
    const [a, b] = [loop[i], loop[(i + 1) % loop.length]]
    for (let j = other ? 0 : i + 2; j < o.length; j++) {
      if (!other && i === 0 && j === o.length - 1) continue
      const [c, d] = [o[j], o[(j + 1) % o.length]]
      if (Math.max(a[0], b[0]) < Math.min(c[0], d[0]) || Math.max(c[0], d[0]) < Math.min(a[0], b[0]) || Math.max(a[1], b[1]) < Math.min(c[1], d[1]) || Math.max(c[1], d[1]) < Math.min(a[1], b[1])) continue
      const [u, v] = [sub2(b, a), sub2(d, c)]
      const s = cross2(u, sub2(c, a)) * cross2(u, sub2(d, a))
      const t = cross2(v, sub2(a, c)) * cross2(v, sub2(b, c))
      if (s < -1e-12 && t < -1e-12) return off(a, u, cross2(sub2(c, a), v) / cross2(u, v))
    }
  }
  return null
}

const drawnLoop = (loop: readonly FlatPiece[]): Vec2[] => loop.flatMap((p) => drawnFlat(p).slice(0, -1))
export const areaOf = (pts: readonly Vec2[]) => pts.reduce((n, p, i) => n + cross2(p, pts[(i + 1) % pts.length]), 0) / 2

/** A flat piece as the kernel takes it, in the flat's own frame. */
export function lifted(p: FlatPiece): LoopPiece {
  const up = (q: Vec2): Vec3 => [q[0], q[1], 0]
  const entity = p.entity !== undefined ? { entity: p.entity } : {}
  if (p.kind === 'line') return { kind: 'line', a: up(p.a), b: up(p.b), ...entity }
  if (p.kind === 'spline') return { kind: 'spline', poles: p.poles.map(up), knots: p.knots, mults: p.mults, ...entity }
  if (Math.abs(p.sweep) > 2 * Math.PI - 1e-9) return { kind: 'circle', center: up(p.c), normal: [0, 0, 1], radius: p.r, ...entity }
  return { kind: 'arc', a: up(onArc(p.c, p.r, p.start)), m: up(onArc(p.c, p.r, p.start + p.sweep / 2)), b: up(onArc(p.c, p.r, p.start + p.sweep)), ...entity }
}

/** A profile drawn in the flat, in the sketch's plane. */
export const placedFlat = (profiles: readonly Profile[], frame: SketchFeature['frame']): Profile[] => moveProfiles(profiles, frameMap({ ...FLAT } as unknown as SketchFeature['frame'], frame))

/** A stretch of the straight a chain's end runs on along, from so far past it
 *  to so far, the way the chain runs there: before its start, or after it. */
export function runOnBy(pieces: readonly FlatPiece[], end: 0 | 1, from: number, to: number): FlatLine {
  const { at, dir } = endAt(end ? pieces[pieces.length - 1] : pieces[0], end)
  return end ? { kind: 'line', a: off(at, dir, from), b: off(at, dir, to) } : { kind: 'line', a: off(at, dir, -to), b: off(at, dir, -from) }
}

/** The wall along one straight in the sketch's plane. */
export function thinStrip(sketch: Pick<SketchFeature, 'frame'>, thin: ThinWall, line: FlatLine): Profile {
  const [l, r] = sidesOf(thin)
  const [a, b] = [beside(line, l), beside(line, r)] as [FlatLine, FlatLine]
  return placedFlat([{ outer: ([[b.a, b.b], [b.b, a.b], [a.b, a.a], [a.a, b.a]] as [Vec2, Vec2][]).map(([p, q]) => lifted({ kind: 'line', a: p, b: q })), holes: [] }], sketch.frame)[0]
}

/** How far to the left of its line a wall reaches, and to the right. */
const sidesOf = ({ thickness: t, side }: ThinWall): [number, number] => (side === 'left' ? [t, 0] : side === 'right' ? [0, -t] : [t / 2, -t / 2])

/** The walls along a sketch's chains, or why one does not stand. `on`: how
 *  far a chain's start and its end are run on straight, by its place. */
export function thinProfiles(sketch: Pick<SketchFeature, 'frame' | 'sketch'>, thin: ThinWall, on?: ReadonlyMap<number, readonly [number, number]>): Profile[] | string {
  const chains = flatChains(sketch).map((chain, i) => {
    const [s, e] = on?.get(i) ?? [0, 0]
    return s > 0 || e > 0 ? { ...chain, pieces: [...(s > 0 ? [runOnBy(chain.pieces, 0, 0, s)] : []), ...chain.pieces, ...(e > 0 ? [runOnBy(chain.pieces, 1, 0, e)] : [])] } : chain
  })
  if (chains.length === 0) return 'The sketch has no lines for a wall to stand on.'
  const t = thin.thickness
  if (!(t > 0)) return 'The wall needs a thickness.'
  const [l, r] = sidesOf(thin)
  const out: Profile[] = []
  for (const { pieces, closed } of chains) {
    const a = besideChain(pieces, closed, l, t)
    if (typeof a === 'string') return a
    const b = besideChain(pieces, closed, r, t)
    if (typeof b === 'string') return b
    // units-ok: build message, also the agent's answer
    const crosses = (p: Vec2) => `A wall of ${round2(t)} mm along the sketch runs into itself at ${placeOf(p)}. A thinner wall, or one to the other side, may not.`
    if (closed) {
      const [da, db] = [drawnLoop(a), drawnLoop(b)]
      const hit = crossesItself(da) ?? crossesItself(db) ?? crossesItself(da, db)
      if (hit) return crosses(hit)
      const [outer, inner] = Math.abs(areaOf(da)) > Math.abs(areaOf(db)) ? [a, b] : [b, a]
      out.push({ outer: outer.map(lifted), holes: [inner.map(lifted)] })
      continue
    }
    const back = [...b].reverse().map(turned)
    const [a0, a1, b1, b0] = [endAt(a[0], 0).at, endAt(a[a.length - 1], 1).at, endAt(back[0], 0).at, endAt(back[back.length - 1], 1).at]
    const loop: FlatPiece[] = [...a, { kind: 'line', a: a1, b: b1 }, ...back, { kind: 'line', a: b0, b: a0 }]
    const drawn = drawnLoop(loop)
    const hit = crossesItself(drawn)
    if (hit) return crosses(hit)
    // Counter-clockwise, as a region's outline runs.
    out.push({ outer: (areaOf(drawn) > 0 ? loop : [...loop].reverse().map(turned)).map(lifted), holes: [] })
  }
  return placedFlat(out, sketch.frame)
}
