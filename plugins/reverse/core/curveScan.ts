// SPDX-License-Identifier: AGPL-3.0-only
// Runs of points read off the scan for a Curve feature: along the crease two
// points lie on, round the rim of the face a point is on or of the scan
// itself, down the middle of a tube, a sketch's pieces dropped onto the
// surface, and a run carried sideways along it. Each says in plain words
// what it could not find. The curve such a run is, is curveFit.ts's.

import type { ClosestHit, NominalSurface } from '../../../src/core/deviation/surface'
import { emptyHit } from '../../../src/core/deviation/surface'
import { growFace } from '../../../src/core/geometry/faceGrow'
import { rimLoops } from '../../../src/core/geometry/openEdges'
import type { ScanPaths } from '../../../src/core/geometry/scanPath'
import { triangleAdjacency } from '../../../src/core/geometry/triangleAdjacency'
import { type SectionCut, sliceMesh } from '../../../src/core/section/slice'
import type { Vec3 } from '../../../src/core/types'
import { addScaled, dot, len, normalize, scale, sub } from '../../../src/core/vec'
import type { BodyEdge } from './curveEdges'
import { bridgedRun, curveThrough, evenRun, filledRun, lengthsAlong } from './curveFit'
import type { LoopPiece } from './kernelTypes'
import { piecePoints } from './loops'
import type { CreaseSuggestion } from './networkCreases'
import { curveOfPieces, planesAlong } from './pathPlanes'
import { checkTime } from './timeLimit'
import { tubeRoundAt } from './tubeTrace'

/** The surface a curve is laid on: the scan, or a body's mesh. */
export interface CurveGround {
  paths: ScanPaths
  surface: NominalSurface
  /** What it is called in an answer. */
  name: string
  /** A body's mesh: its facets are its shape, not a scan's scatter. */
  exact: boolean
  /** A body's own edges, which its mesh draws by a few points each. */
  edges?: () => readonly BodyEdge[]
}

const r3 = (x: number) => Math.round(x * 1000) / 1000 || 0
const atWords = (p: Vec3) => `(${p.map(r3).join(', ')})`
const place = (h: ClosestHit): Vec3 => [h.px, h.py, h.pz]

/** The nearest point of the ground to `p`, and how it faces there — over a
 *  few edges of a scan, whose one triangle faces where its noise left it. */
export function groundAt(g: CurveGround, p: Vec3): { point: Vec3; normal: Vec3; distance: number } {
  const hit = emptyHit()
  if (!g.surface.closest(p[0], p[1], p[2], hit)) throw new Error(`${g.name} has no surface to lay a curve on.`)
  const point = place(hit)
  const own: Vec3 = normalize([hit.nx, hit.ny, hit.nz]) ?? [0, 0, 1]
  return { point, normal: g.exact ? own : g.paths.normalAt(point, g.paths.closest(point)?.triangle ?? 0), distance: hit.distance }
}

/** Where a point lies nearest on a run: how far along, and how far off. */
function nearestOnRun(p: Vec3, run: readonly Vec3[], at: Float64Array): { s: number; off: number } {
  let best = { s: 0, off: Infinity }
  for (let i = 0; i + 1 < run.length; i++) {
    const d = sub(run[i + 1], run[i])
    const l2 = dot(d, d)
    const t = l2 > 0 ? Math.max(0, Math.min(1, dot(sub(p, run[i]), d) / l2)) : 0
    const off = len(sub(p, addScaled(run[i], d, t)))
    if (off < best.off) best = { s: at[i] + t * Math.sqrt(l2), off }
  }
  return best
}

/** The stretch of a run from `a` to `b` along it, backwards where b < a. */
function stretch(run: readonly Vec3[], at: Float64Array, a: number, b: number): Vec3[] {
  const read = (s: number): Vec3 => {
    let i = 0
    while (i < run.length - 2 && at[i + 1] < s) i++
    const h = at[i + 1] - at[i]
    return h > 0 ? addScaled(run[i], sub(run[i + 1], run[i]), Math.max(0, Math.min(1, (s - at[i]) / h))) : run[i]
  }
  const [lo, hi] = a <= b ? [a, b] : [b, a]
  const out = [read(lo), ...run.filter((_, i) => at[i] > lo + 1e-9 && at[i] < hi - 1e-9), read(hi)]
  return a <= b ? out : out.reverse()
}

const runOf = (flat: ArrayLike<number>): Vec3[] => Array.from({ length: Math.floor(flat.length / 3) }, (_, i): Vec3 => [flat[i * 3], flat[i * 3 + 1], flat[i * 3 + 2]])

/** How sharply a crease may turn at a point where others meet it and still
 *  be followed as one, degrees. */
const CREASE_ON_DEG = 40

/**
 * The run along the scan's creases through `points`: of one point, the whole
 * crease it lies on, followed on through the places others meet it while it
 * goes on straight enough; of several, the shortest way along the creases
 * from each to the next. Null with why where the creases do not lead there.
 * `traced` is what was found along it: the run is a curve fitted to that, and
 * how true a curve through the run is, is measured by it.
 */
export function creaseRun(found: CreaseSuggestion, points: readonly Vec3[], within: number): { run: Vec3[]; closed: boolean; traced: Vec3[] } | string {
  if (found.curves.length === 0) return 'The scan has no crease here: nothing turns sharply enough across an edge.'
  const curves = found.curves.map((c) => {
    const run = runOf(c.points)
    const at = lengthsAlong(run)
    return { from: c.from, to: c.to, run, at, length: at[at.length - 1] }
  })
  const on = points.map((p) => {
    let best = { curve: 0, s: 0, off: Infinity }
    curves.forEach((c, i) => {
      const n = nearestOnRun(p, c.run, c.at)
      if (n.off < best.off) best = { curve: i, ...n }
    })
    return best
  })
  const far = on.findIndex((o) => o.off > within)
  // units-ok: build message, also the agent's answer
  if (far >= 0) return `No crease lies within ${r3(within)} mm of point ${far + 1} ${atWords(points[far])}: the nearest is ${r3(on[far].off)} mm off. A point goes on the edge itself; an edge the scan shows round is where its two faces would meet (by meet).`
  const clicked = new Set(on.map((o) => o.curve))
  /** What was found of the creases a run goes along, over that stretch. */
  const tracedOn = (run: readonly Vec3[]): Vec3[] => {
    const at = lengthsAlong(run)
    const lies = (p: Vec3) => nearestOnRun(p, run, at).off < 1e-4
    return curves.flatMap((c, i) => {
      if (!clicked.has(i) && !lies(c.run[c.run.length >> 1])) return []
      return runOf(found.curves[i].traced ?? []).filter((q) => {
        const { s } = nearestOnRun(q, c.run, c.at)
        return s > 0 && s < c.length && lies(stretch(c.run, c.at, s, s)[0])
      })
    })
  }
  if (points.length === 1) {
    const used = new Set([on[0].curve])
    let run = curves[on[0].curve].run
    const ends = { a: curves[on[0].curve].from, b: curves[on[0].curve].to }
    /** The way the run leaves its last point, over its last few. */
    const leaving = (r: readonly Vec3[]) => normalize(sub(r[r.length - 1], r[Math.max(0, r.length - 7)]))
    const goOn = (from: 'a' | 'b') => {
      for (;;) {
        if (ends.a === ends.b) return
        const node = ends[from]
        const way = leaving(from === 'b' ? run : [...run].reverse())
        let best: { i: number; run: Vec3[]; to: number; turn: number } | null = null
        curves.forEach((c, i) => {
          if (used.has(i) || (c.from !== node && c.to !== node)) return
          const next = c.from === node ? c.run : [...c.run].reverse()
          const out = normalize(sub(next[Math.min(6, next.length - 1)], next[0]))
          const turn = way && out ? (Math.acos(Math.max(-1, Math.min(1, dot(way, out)))) * 180) / Math.PI : 180
          if (turn <= CREASE_ON_DEG && (!best || turn < best.turn)) best = { i, run: next, to: c.from === node ? c.to : c.from, turn }
        })
        const step = best as { i: number; run: Vec3[]; to: number; turn: number } | null
        if (!step) return
        used.add(step.i)
        run = from === 'b' ? [...run, ...step.run.slice(1)] : [...[...step.run].reverse().slice(0, -1), ...run]
        ends[from] = step.to
      }
    }
    goOn('b')
    goOn('a')
    return { run, closed: ends.a === ends.b && run.length > 3, traced: tracedOn(run) }
  }
  let run: Vec3[] = []
  for (let k = 0; k + 1 < on.length; k++) {
    const way = creaseWay(curves, on[k], on[k + 1])
    if (!way) return `No crease leads from point ${k + 1} ${atWords(points[k])} to point ${k + 2} ${atWords(points[k + 1])}: the creases found there end before it. Put a point on each crease between them, or draw the curve through points on the scan.`
    run = run.length > 0 ? [...run, ...way.slice(1)] : way
  }
  const closed = run.length > 3 && len(sub(run[0], run[run.length - 1])) < within / 4 && len(sub(points[0], points[points.length - 1])) < within
  return { run, closed, traced: tracedOn(run) }
}

/** How far points lie from a run at most. */
export function mostOffRun(points: readonly Vec3[], run: readonly Vec3[]): number {
  const at = lengthsAlong(run)
  return points.reduce((most, p) => Math.max(most, nearestOnRun(p, run, at).off), 0)
}

/** The shortest way along the creases between two places on them. */
function creaseWay(curves: readonly { from: number; to: number; run: Vec3[]; at: Float64Array; length: number }[], a: { curve: number; s: number }, b: { curve: number; s: number }): Vec3[] | null {
  const best = new Map<number, { cost: number; run: Vec3[] }>()
  const done = new Set<number>()
  const offer = (node: number, cost: number, run: Vec3[]) => {
    const had = best.get(node)
    if (!had || cost < had.cost) best.set(node, { cost, run })
  }
  const ca = curves[a.curve]
  const cb = curves[b.curve]
  let straight: { cost: number; run: Vec3[] } | null = a.curve === b.curve ? { cost: Math.abs(a.s - b.s), run: stretch(ca.run, ca.at, a.s, b.s) } : null
  offer(ca.from, a.s, stretch(ca.run, ca.at, a.s, 0))
  offer(ca.to, ca.length - a.s, stretch(ca.run, ca.at, a.s, ca.length))
  for (;;) {
    let node: number | null = null
    let here: { cost: number; run: Vec3[] } | null = null
    for (const [n, v] of best) if (!done.has(n) && (!here || v.cost < here.cost)) [node, here] = [n, v]
    if (node === null || !here || (straight && here.cost >= straight.cost)) return straight?.run ?? null
    done.add(node)
    const join = (more: Vec3[]) => [...here!.run, ...more.slice(1)]
    for (const [end, s] of [[cb.from, 0], [cb.to, cb.length]] as const) {
      if (end !== node) continue
      const cost = here.cost + Math.abs(b.s - s)
      if (!straight || cost < straight.cost) straight = { cost, run: join(stretch(cb.run, cb.at, s, b.s)) }
    }
    for (const c of curves) {
      if (c.from === node && !done.has(c.to)) offer(c.to, here.cost + c.length, join(c.run))
      if (c.to === node && !done.has(c.from)) offer(c.from, here.cost + c.length, join([...c.run].reverse()))
    }
  }
}

/** The face of the ground round `at`: every triangle reached from there that
 *  has not turned `angleDeg` away from the way the spot faces. */
export function faceRound(g: CurveGround, at: Vec3, angleDeg: number, across?: Int32Array): Uint32Array {
  const seed = g.paths.closest(at)
  if (!seed) throw new Error(`${g.name} has no surface at ${atWords(at)}.`)
  const { positions, indices } = g.paths
  return growFace(positions, indices, across ?? triangleAdjacency(positions, indices).across, seed.triangle, Math.cos((angleDeg * Math.PI) / 180))
}

/** The rim of a set of triangles, or of the whole ground: its loops as runs
 *  of points, the longest first. */
function rimsOf(g: CurveGround, triangles?: Uint32Array): { run: Vec3[]; closed: boolean; length: number }[] {
  const { positions, indices } = g.paths
  let own = indices
  if (triangles) {
    own = new Uint32Array(triangles.length * 3)
    triangles.forEach((t, i) => own.set([indices[t * 3], indices[t * 3 + 1], indices[t * 3 + 2]], i * 3))
  }
  return rimLoops(own)
    .map((l) => {
      const run = Array.from(l.vertices, (v): Vec3 => [positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2]])
      if (l.closed && run.length > 2) run.push(run[0])
      const at = lengthsAlong(run)
      return { run, closed: l.closed, length: at[at.length - 1] ?? 0 }
    })
    .sort((a, b) => b.length - a.length)
}

/** A point this near a rim is on it, or beside it, mm; on a scan within two
 *  of its edges. */
const NEAR_RIM_MM = 1

/** Whether a place is in the air — in the middle of a hole — and not on the
 *  surface nor in the material. */
function inTheOpen(g: CurveGround, p: Vec3): boolean {
  const { point, normal } = groundAt(g, p)
  return dot(sub(p, point), normal) > (g.exact ? 0.01 : g.paths.edge / 2)
}

/** The rim of the face round a point — the outermost loop, or the one
 *  nearest `near` — or, `open`, the scan's own open rim nearest the point.
 *  A rim along the triangles' sides steps in and out by half an edge: it is
 *  taken through the middles of those sides. `rim` is the rim itself. */
export function rimRun(g: CurveGround, opts: { at: Vec3; angleDeg: number; open?: boolean; near?: Vec3; across?: Int32Array }): { run: Vec3[]; closed: boolean; loops: number; rim: Vec3[]; note?: string } | string {
  const rims = rimsOf(g, opts.open ? undefined : faceRound(g, opts.at, opts.angleDeg, opts.across)).filter((r) => r.run.length > 3)
  if (rims.length === 0) return opts.open ? `${g.name} has no open rim: it is closed all round.` : `The face at ${atWords(opts.at)} has no rim: nothing round it turns ${r3(opts.angleDeg)}° away.`
  const near = opts.near ?? (opts.open ? opts.at : undefined)
  const found = near ? rims.map((r) => ({ r, off: nearestOnRun(near, r.run, lengthsAlong(r.run)).off })).sort((a, b) => a.off - b.off)[0] : { r: rims[0], off: 0 }
  const rim = found.r
  let note: string | undefined
  if (opts.near && !opts.open && found.off > Math.max(NEAR_RIM_MM, g.exact ? 0 : 2 * g.paths.edge) && !inTheOpen(g, opts.near)) {
    // units-ok: build message, also the agent's answer
    const mm = (d: number) => `${r3(d)} mm`
    // A point is given to pick another rim than the outermost: that one the
    // nearest, and not at the point, is the sign that the other is gone.
    if (rim === rims[0]) return `No rim of the face at ${atWords(opts.at)} passes by ${atWords(opts.near)} any more: the nearest is its outermost, ${mm(rim.length)} round and ${mm(found.off)} off. The hole or edge the curve ran round is gone from ${g.name.toLowerCase() === 'the scan' ? 'the scan' : g.name}: bring it back, put near on the rim meant, or leave near out for the outermost.`
    note = `The rim taken, ${mm(rim.length)} round, passes ${mm(found.off)} from near: if the one meant is gone, this is another. Put near on the rim meant.`
  }
  // A body's own drawing has its corners on the rim's edges, not beside them.
  if (g.exact) return { run: rim.run, closed: rim.closed, loops: rims.length, rim: rim.run, ...(note ? { note } : {}) }
  // A long side is many short ones first, or its one middle would stand for
  // it and cut the rounds at its two ends.
  const sides = evenRun(rim.run).run
  const middles = sides.slice(1).map((p, i) => scale([p[0] + sides[i][0], p[1] + sides[i][1], p[2] + sides[i][2]], 0.5))
  const run = rim.closed ? [...middles, middles[0]] : [sides[0], ...middles, sides[sides.length - 1]]
  return { run, closed: rim.closed, loops: rims.length, rim: sides, ...(note ? { note } : {}) }
}

/** How far apart the middles of a tube are read, as a share of its size. */
const MIDDLE_STEP = 0.125
/** How often the middles are read again square to the way they run. */
const MIDDLE_ROUNDS = 3

/**
 * The middle of the tube a few points lie on, or in: each point taken to the
 * centre of the loop the scan has there, cut square to the way the points
 * run; and, with `follow`, the centres read all along between them.
 */
export function middleRun(g: CurveGround, points: readonly Vec3[], follow: boolean, closed: boolean): { run: Vec3[]; size: number; read: number } | string {
  const hit = emptyHit()
  let size = 0
  const loopAt = (at: Vec3, dir: Vec3) => {
    const near = size > 0 ? tubeRoundAt(slicedNear(g.paths, at, dir, size), at, dir, Infinity) : 'none'
    return typeof near === 'string' ? tubeRoundAt(slicedNear(g.paths, at, dir, Infinity), at, dir, Infinity) : near
  }
  // Each point inside: on the surface, half way to the wall across.
  const inside = points.map((p) => {
    const near = groundAt(g, p)
    const inward = scale(near.normal, -1)
    const from = addScaled(near.point, inward, 1e-3)
    const hits = g.surface.rayHits(from, inward).filter((t) => t > g.paths.edge / 2)
    if (g.surface.closest(p[0], p[1], p[2], hit) && hit.signed < 0 && hit.distance > g.paths.edge) return p
    return hits.length > 0 ? addScaled(from, inward, hits[0] / 2) : p
  })
  let centres = inside
  for (let round = 0; round < MIDDLE_ROUNDS; round++) {
    const through = curveThrough(centres, closed)
    if (!through) return 'The points are all one point.'
    const path = curveOfPieces([through])
    if (typeof path === 'string') return path
    const next: Vec3[] = []
    const sizes: number[] = []
    const at = stationsOf(centres, path)
    for (let i = 0; i < centres.length; i++) {
      const dir = planesAlong(path, [at[i]])[0].normal
      const loop = loopAt(centres[i], dir)
      if (typeof loop === 'string') return `The scan has no closed loop round point ${i + 1} ${atWords(points[i])}, cut square to the way the points run: the tube’s wall is open there, or the point is on another surface. Put it where the tube is whole.`
      next.push(loop.at)
      sizes.push(loop.size)
    }
    size = [...sizes].sort((a, b) => a - b)[sizes.length >> 1]
    const odd = sizes.findIndex((s) => Math.abs(s / size - 1) > 0.5)
    // units-ok: build message, also the agent's answer
    if (odd >= 0 && round > 0) return `The loop round point ${odd + 1} ${atWords(points[odd])} is ${r3(sizes[odd])} mm across where the others are ${r3(size)}: it is another part of the scan’s, or the tube runs into something there.`
    centres = next
  }
  if (!follow) return { run: closed ? [...centres, centres[0]] : centres, size, read: centres.length }
  // Between them, station by station: the spline through the centres says
  // where to cut, and the cut says where the middle is — then once more
  // along those.
  let run = centres
  let read = 0
  for (let pass = 0; pass < 2; pass++) {
    const through = curveThrough(run, closed)
    const path = through ? curveOfPieces([through]) : 'The points are all one point.'
    if (typeof path === 'string') return path
    const total = path.spans.reduce((s, x) => s + x.length, 0)
    const n = Math.max(centres.length, Math.min(400, Math.ceil(total / (MIDDLE_STEP * size))))
    const stations = Array.from({ length: closed ? n : n + 1 }, (_, i) => (total * i) / n)
    const out: Vec3[] = []
    const sizes: number[] = []
    read = 0
    for (const plane of planesAlong(path, stations)) {
      const loop = loopAt(plane.origin, plane.normal)
      // A cut that is not the tube's — a hole in its wall, a branch — is
      // gone over.
      if (typeof loop === 'string' || Math.abs(loop.size / size - 1) > 0.25 || len(sub(loop.at, plane.origin)) > 0.35 * size) continue
      out.push(loop.at)
      sizes.push(loop.size)
      read++
    }
    if (out.length < Math.max(3, n / 2)) return `Only ${out.length} of ${n + 1} cuts between the points found the tube whole: put more points along it, or draw the curve through free points.`
    run = bridgedRun(out, false)
    size = sizes.sort((a, b) => a - b)[sizes.length >> 1]
  }
  return { run: closed ? [...run, run[0]] : run, size, read }
}

/** The scan cut at a plane — only what of it lies within two sizes and a
 *  half of `at`, where how big a tube is looked for is known. */
export function slicedNear(paths: ScanPaths, at: Vec3, normal: Vec3, near: number): SectionCut {
  checkTime()
  const { positions, indices } = paths
  if (!Number.isFinite(near)) return sliceMesh(positions, indices, at, normal)
  const r = 2.5 * near + 2 * paths.edge
  const triangles = paths.trianglesCrossing([at[0] - r, at[1] - r, at[2] - r], [at[0] + r, at[1] + r, at[2] + r], normal, dot(at, normal))
  const local = new Map<number, number>()
  const xyz: number[] = []
  const tri = new Uint32Array(triangles.length * 3)
  triangles.forEach((t, i) => {
    for (let k = 0; k < 3; k++) {
      const v = indices[t * 3 + k]
      let l = local.get(v)
      if (l === undefined) {
        local.set(v, (l = xyz.length / 3))
        xyz.push(positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2])
      }
      tri[i * 3 + k] = l
    }
  })
  return sliceMesh(Float32Array.from(xyz), tri, at, normal)
}

/** Where along a spline through points each of them lies. */
function stationsOf(points: readonly Vec3[], path: Exclude<ReturnType<typeof curveOfPieces>, string>): number[] {
  const total = path.spans.reduce((s, x) => s + x.length, 0)
  const n = 40 * points.length
  const walked = Array.from({ length: n + 1 }, (_, i) => path.spans[0].at((total * i) / n).point)
  let from = 0
  return points.map((p) => {
    let best = from
    let off = Infinity
    for (let i = from; i <= n; i++) {
      const d = len(sub(walked[i], p))
      if (d < off) [best, off] = [i, d]
    }
    from = best
    return (total * best) / n
  })
}

/** A sketch's pieces dropped along `dir` onto the ground: each a run of its
 *  own, so that the sketch's corners stay. Of several hits a point takes the
 *  one nearest the one before it, the first the one nearest the sketch. */
export function droppedRuns(g: CurveGround, pieces: readonly LoopPiece[], dir: Vec3, way: 'both' | 'along' | 'against'): Vec3[][] | string {
  const d = normalize(dir)
  if (!d) return 'The way the sketch is dropped has no length.'
  // A body's mesh has its flat faces in a few large triangles: how large says
  // nothing of what else the sketch falls on.
  const whole = pieces.reduce((s, p) => s + lengthsAlong(piecePoints(p, Math.PI / 180)).at(-1)!, 0)
  const step = Math.max(g.exact ? Math.min(g.paths.edge / 2, whole / 400) : g.paths.edge / 2, 1e-3)
  let before: number | null = null
  let missed = 0
  let count = 0
  let miss: Vec3 | null = null
  const runs: Vec3[][] = []
  for (const piece of pieces) {
    const flat = densified(piecePoints(piece, Math.PI / 180), step)
    const run: Vec3[] = []
    for (const p of flat) {
      count++
      const hits: number[] = []
      if (way !== 'against') hits.push(...g.surface.rayHits(p, d))
      if (way !== 'along') hits.push(...g.surface.rayHits(p, scale(d, -1)).map((t) => -t))
      if (hits.length === 0) {
        missed++
        miss ??= p
        continue
      }
      const from: number = before ?? 0
      const t: number = hits.reduce((a, b) => (Math.abs(b - from) < Math.abs(a - from) ? b : a))
      before = t
      run.push(addScaled(p, d, t))
    }
    if (run.length > 1) runs.push(run)
  }
  if (missed > 0) return `${Math.max(1, Math.round((100 * missed) / count))} % of the sketch has ${g.name === 'The scan' ? 'no scan' : `nothing of ${g.name}`} under it, first at ${atWords(miss!)}: it has to lie over the surface all along. Trim it, or turn its plane to face the surface.`
  return runs
}

/** A run with no step longer than `step`. */
export function densified(points: readonly Vec3[], step: number): Vec3[] {
  return filledRun(points, step, Math.max(step, lengthsAlong(points)[points.length - 1] / 20000)).run
}
