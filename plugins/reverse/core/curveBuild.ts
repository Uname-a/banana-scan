// SPDX-License-Identifier: AGPL-3.0-only
// A Curve feature's curve, made: what its source says read off the scan or
// the bodies (curveScan.ts, curveMeet below), fitted as lines, arcs and
// splines (curveFit.ts), and measured — how long it is, how near the points
// it was read from it runs, and how far off the surface. It is plain data:
// a curve is no body, and what is made along it — a sweep, a loft's guide, a
// pattern, a split — takes its pieces.

import { emptyHit, NominalSurface } from '../../../src/core/deviation/surface'
import { axisFromNormals, cylinderResidual, fitCylinderClipped } from '../../../src/core/fit/cylinder'
import { fitPlaneClipped, planeResidual } from '../../../src/core/fit/plane'
import { orthoBasis } from '../../../src/core/fit/linalg'
import type { Plane, Vec3 } from '../../../src/core/types'
import { add, addScaled, cross, dot, len, normalize, scale, sub } from '../../../src/core/vec'
import type { BuildStep } from './buildSteps'
import type { FaceRef } from './features'
import { curveBeside } from './curveBeside'
import { shapeAlongEdges } from './curveEdges'
import { creaseRun, type CurveGround, densified, droppedRuns, faceRound, groundAt, middleRun, mostOffRun, rimRun, slicedNear } from './curveScan'
import { bridgedRun, CORNER_DEG, type CurveShape, curveThrough, lengthsAlong, shapeOf } from './curveFit'
import type { ReKernel } from './kernel'
import type { LoopPiece, Shape } from './kernelTypes'
import { rectangleLoop } from './loops'
import { traceCurve } from './networkCurve'
import type { CreaseSuggestion } from './networkCreases'
import { curveLength, curveOfPieces, type PathCurve } from './pathPlanes'
import { cylinderSolid } from './primitives'
import { routePieces } from './sweepRoute'
import { DEFAULT_SURFACE_FIT, fitSurfaceReported, netOf, reachOver } from './surfaceFit'
import { traceTubeNow } from './tubeTrace'

type CurveStep = Extract<BuildStep, { kind: 'curve' }>

/** A curve as the build made it. */
export interface BuiltCurve {
  name: string
  pieces: LoopPiece[]
  closed: boolean
  length: number
  /** Sampled for drawing: x, y, z per point. */
  points: Float32Array
  /** How near what it was read from it runs, mm: the scan's own crease or
   *  rim, a tube's centres, the lines two surfaces meet in — or, for one
   *  through points, those points. */
  fit: { rms: number; max: number }
  /** How far off the scan it runs, mm, and where the most. Absent for one
   *  that does not lie on it — a tube's middle, points left free. */
  off?: { rms: number; max: number; at: Vec3 }
  /** The size of the tube it is the middle of, mm. */
  size?: number
  note?: string
}

/** What a builder lends to make a curve. */
export interface CurveHost {
  kernel: ReKernel
  /** The scan, or a body's surface as it stands. */
  ground(on: 'scan' | number): CurveGround
  /** The triangles across the ground's edges. */
  across(g: CurveGround): Int32Array
  creases(angleDeg?: number): CreaseSuggestion
  curve(id: number): BuiltCurve | undefined
  /** A body's face, or the whole of a sheet, for a curve to run along: what
   *  it is cut with — carried on past its edges over `reach` where it is a
   *  plane, a cylinder or a fitted surface — and as it stands. The shapes in
   *  `made` are the caller's to release. */
  side(body: number, face: FaceRef | undefined, stepId: number, over: ArrayLike<number>): { shape: Shape; own: Shape; name: string; made: Shape[] }
}

const r3 = (x: number) => Math.round(x * 1000) / 1000 || 0
const atWords = (p: Vec3) => `(${p.map(r3).join(', ')})`

/** How near the scan's own scatter a curve is held, mm, unless asked. */
export const CURVE_TOLERANCE = 0.02
/** A body's own edge that is neither straight nor round is held as near,
 *  mm, unless asked: it has no scatter. */
export const EDGE_TOLERANCE = 0.002
/** How far the mesh a rim is found on stands off a body's round edges, at
 *  most, mm: twice what it is drawn to. */
const EDGE_SAG = 0.02
/** A face round a point is grown while it has not turned this far from it. */
export const CURVE_FACE_DEG = 25
/** The samples a curve is drawn and measured by. */
const SAMPLES = 400

/** A path sampled evenly, its ends included. */
export function sampledPath(path: PathCurve, count: number): { points: Vec3[]; tangents: Vec3[] } {
  const total = curveLength(path)
  const points: Vec3[] = []
  const tangents: Vec3[] = []
  let span = 0
  let from = 0
  for (let i = 0; i <= count; i++) {
    const s = (total * i) / count
    while (span < path.spans.length - 1 && s > from + path.spans[span].length) from += path.spans[span++].length
    const at = path.spans[span].at(Math.max(0, Math.min(path.spans[span].length, s - from)))
    points.push(at.point)
    tangents.push(at.tangent)
  }
  return { points, tangents }
}

/** The curve a step asks for, or why there is none. */
export function buildCurve(step: CurveStep, host: CurveHost): BuiltCurve {
  const s = step.source
  const tolerance = step.tolerance ?? CURVE_TOLERANCE
  const shaped = (run: readonly Vec3[], closed: boolean, corners: boolean, from?: readonly Vec3[]): CurveShape => {
    const shape = shapeOf(run, { closed, tolerance, corners: corners && !step.smooth, from, plain: false })
    if (!shape) throw new Error('What was found is a point, not a curve.')
    return shape
  }
  switch (s.by) {
    case 'points':
      return throughPoints(step, s, host, tolerance)
    case 'crease': {
      const g = host.ground('scan')
      const found = creaseRun(host.creases(s.angleDeg), s.points, Math.max(1, 6 * g.paths.edge))
      if (typeof found === 'string') throw new Error(found)
      const made = finished(step, shaped(found.run, found.closed, true), found.closed, g)
      // The run is itself a curve fitted to what was found of the crease.
      const line = Array.from({ length: made.points.length / 3 }, (_, i): Vec3 => [made.points[i * 3], made.points[i * 3 + 1], made.points[i * 3 + 2]])
      return { ...made, fit: { ...made.fit, max: Math.max(made.fit.max, mostOffRun(found.traced, line)) } }
    }
    case 'rim': {
      const g = host.ground(s.on)
      const found = rimRun(g, { at: s.at, angleDeg: s.angleDeg ?? CURVE_FACE_DEG, open: s.open, near: s.near, across: s.open ? undefined : host.across(g) })
      if (typeof found === 'string') throw new Error(found)
      let shape: CurveShape
      if (g.exact) {
        shape = shapeAlongEdges(found.run, found.closed, g.edges?.() ?? [], step.tolerance ?? EDGE_TOLERANCE, EDGE_SAG)
        // Smooth all along: one spline over what its edges are, and not over
        // the few points the mesh has of them.
        if (step.smooth) shape = shaped(pointsAlong(shape.pieces), found.closed, false)
      } else {
        shape = shaped(found.run, found.closed, true, found.rim)
        if (step.smooth) {
          // Its corners are the rim's all the same: how far it passes them by.
          const cut = shapeOf(found.run, { closed: found.closed, tolerance, corners: true, from: found.rim })
          if (cut && cut.corners > 0) shape = { ...shape, max: Math.max(shape.max, mostOffRun(cornersIn(cut.pieces, found.closed), pointsAlong(shape.pieces))) }
        }
      }
      return finished(step, shape, found.closed, g, found.note ?? (found.loops > 1 && !s.near && !s.open ? `The face has ${found.loops} rims: this is the longest. A point beside another picks that one (near).` : undefined))
    }
    case 'tube': {
      const g = host.ground('scan')
      const t = traceTubeNow((origin, normal, near) => slicedNear(g.paths, origin, normal, near), { start: s.start, dir: s.dir, both: s.both, ...(s.maxLength !== undefined ? { maxLengthMm: s.maxLength } : {}), ...(s.throughSizes ? { throughSizes: true } : {}), ...(s.toEnd ? { toEnd: (at: Vec3, dir: Vec3) => endWall(g, at, dir) } : {}) })
      if (!t.route) throw new Error(t.stops.map((x) => x.says).join(' ') || 'No tube was found there.')
      const size = [...t.stations.map((x) => x.size)].sort((a, b) => a - b)[t.stations.length >> 1]
      // An end where nothing closes round the middle any more is where a tube
      // ends: said once, short; any other stop in its own words.
      const ended = t.stops.filter((x) => x.kind === 'end').map((x) => atWords(x.at))
      const ends = t.stops.filter((x) => x.kind === 'lost').map((x) => atWords(x.at))
      const sizes = t.stations.map((x) => x.size)
      const most = Math.max(...sizes)
      const least = Math.min(...sizes)
      // units-ok: build message, also the agent's answer
      const says = [...(ended.length > 0 ? [`Carried on to the tube’s end, at ${ended.join(' and at ')}.`] : []), ...(s.throughSizes && most > 1.15 * least ? [`Its size goes from ${r3(least)} to ${r3(most)} mm along the way: one section does not fit it all.`] : []), ...(ends.length > 0 ? [`Followed to where the scan no longer closes round it, at ${ends.join(' and at ')}.`] : []), ...t.stops.filter((x) => x.kind !== 'lost' && x.kind !== 'end').map((x) => x.says)].join(' ')
      // Straights and round bends where it is a chain of them to within a
      // fiftieth of its size; any other a smooth curve down its middle.
      const chain = !step.smooth && t.residual && t.residual.max <= 0.02 * size ? routePieces(t.route, t.route.points[0]) : 'no chain'
      if (typeof chain !== 'string') return { ...finished(step, { pieces: chain.pieces, rms: t.residual!.rms, max: t.residual!.max, corners: 0 }, false), size, note: says }
      return { ...finished(step, shapeOf(bridgedRun(t.stations.map((x) => x.at)), { tolerance })!, false), size, note: says }
    }
    case 'project': {
      const g = host.ground(s.on)
      const runs = droppedRuns(g, s.pieces, s.dir, s.way ?? 'both')
      if (typeof runs === 'string') throw new Error(runs)
      const closed = len(sub(runs[0][0], runs[runs.length - 1][runs[runs.length - 1].length - 1])) < 1e-3
      return finished(step, joined(runs, closed, tolerance, step.smooth), closed, g)
    }
    case 'offset': {
      const of = host.curve(s.curve)
      if (!of) throw new Error('The curve this one is offset from is gone, or failed to build.')
      if (!(Math.abs(s.distance) > 0)) throw new Error('The offset needs a distance other than zero.')
      const g = host.ground(s.on)
      const path = curveOfPieces(of.pieces)
      if (typeof path === 'string') throw new Error(path)
      const count = Math.max(24, Math.min(SAMPLES, Math.ceil(of.length / Math.max(g.exact ? of.length / 200 : g.paths.edge, 1e-6))))
      const { points } = sampledPath(path, 24)
      const off = Math.max(...points.map((p) => groundAt(g, p).distance))
      // units-ok: build message, also the agent's answer
      if (off > Math.abs(s.distance) + 2) throw new Error(`${of.name} runs ${r3(off)} mm off ${g.name.toLowerCase()}: a curve is offset along the surface it lies on.`)
      const shape = curveBeside(g, path, s.distance, count, tolerance, Boolean(step.smooth))
      if (typeof shape === 'string') throw new Error(shape)
      return finished(step, shape, of.closed, g)
    }
    case 'meet':
      return whereTheyMeet(step, s, host)
  }
}

/** How far the end wall of a tube lies ahead of a place inside it: over a few
 *  ways near one another, the middle one, for a scan's scatter. None where
 *  most of them meet nothing. */
function endWall(g: CurveGround, at: Vec3, dir: Vec3): number | null {
  const [u, v] = orthoBasis(dir)
  const r = 2 * g.paths.edge
  const hits = Array.from({ length: 9 }, (_, i) => {
    const a = (i * Math.PI) / 4
    const from = i === 8 ? at : addScaled(addScaled(at, u, r * Math.cos(a)), v, r * Math.sin(a))
    return Math.min(...g.surface.rayHits(from, dir))
  }).filter(Number.isFinite).sort((a, b) => a - b)
  return hits.length > 4 ? hits[hits.length >> 1] : null
}

/** The places where pieces meet at an angle. */
function cornersIn(pieces: readonly LoopPiece[], closed: boolean): Vec3[] {
  const path = curveOfPieces(pieces)
  if (typeof path === 'string') return []
  const n = path.spans.length
  return path.spans.flatMap((s, i) => {
    if (i === 0 && !closed) return []
    const before = path.spans[(i || n) - 1]
    return dot(before.at(before.length).tangent, s.at(0).tangent) < Math.cos((CORNER_DEG * Math.PI) / 180) ? [s.start] : []
  })
}

/** Points along pieces, none of them passed over: a small round has as many
 *  as a long side. */
function pointsAlong(pieces: readonly LoopPiece[]): Vec3[] {
  const path = curveOfPieces(pieces)
  if (typeof path === 'string') throw new Error(path)
  const step = curveLength(path) / SAMPLES
  return path.spans.flatMap((s, i) => {
    const n = Math.max(24, Math.ceil(s.length / step))
    return Array.from({ length: n + 1 }, (_, k) => s.at((s.length * k) / n).point).slice(i === 0 ? 0 : 1)
  })
}

/** Runs end to end, each a stretch of its own, as one shape. */
function joined(runs: readonly (readonly Vec3[])[], closed: boolean, tolerance: number, smooth?: boolean): CurveShape {
  const all: Vec3[] = [...runs[0]]
  const joints: number[] = []
  for (const run of runs.slice(1)) {
    // Cut only where the way turns: two stretches of one line are one.
    const into = normalize(sub(all[all.length - 1], all[Math.max(0, all.length - 4)]))
    const out = normalize(sub(run[Math.min(3, run.length - 1)], run[0]))
    if (!into || !out || dot(into, out) < Math.cos((3 * Math.PI) / 180)) joints.push(all.length - 1)
    all.push(...run.slice(1))
  }
  if (closed) {
    const into = normalize(sub(all[all.length - 1], all[all.length - 4]))
    const out = normalize(sub(all[3], all[0]))
    if (into && out && dot(into, out) < Math.cos((3 * Math.PI) / 180)) joints.unshift(0)
  }
  return shapeOf(all, { closed, tolerance, ...(smooth ? {} : { cutAt: joints }) })!
}

/** A curve through points: the smooth one through each — taken to the
 *  surface, to the middle of the tube, or as given — or, following it, the
 *  way along the surface or down the tube between them. */
function throughPoints(step: CurveStep, s: Extract<CurveStep['source'], { by: 'points' }>, host: CurveHost, tolerance: number): BuiltCurve {
  const closed = Boolean(s.closed)
  const through = (points: readonly Vec3[]): CurveShape => {
    const piece = curveThrough(points, closed)
    if (!piece) throw new Error('The points are all one point.')
    return { pieces: [piece], rms: 0, max: 0, corners: 0 }
  }
  if (s.on === 'free') return finished(step, through(s.points), closed)
  if (s.on === 'middle') {
    const g = host.ground('scan')
    const found = middleRun(g, s.points, s.follow ?? true, closed)
    if (typeof found === 'string') throw new Error(found)
    const shape = (s.follow ?? true) ? shapeOf(found.run, { closed, tolerance }) : through(closed ? found.run.slice(0, -1) : found.run)
    return { ...finished(step, shape!, closed), size: found.size }
  }
  const g = host.ground(s.on)
  const onto = s.points.map((p) => groundAt(g, p).point)
  if (!s.follow) return finished(step, through(onto), closed, g)
  const trace = traceCurve(g.paths, closed ? [...onto, onto[0]] : onto)
  const run = Array.from({ length: trace.points.length / 3 }, (_, i): Vec3 => [trace.points[i * 3], trace.points[i * 3 + 1], trace.points[i * 3 + 2]])
  const shape = shapeOf(run, { closed, tolerance })
  if (!shape) throw new Error('The points are all one point.')
  return finished(step, shape, closed, g)
}

/** A shape measured: its length, its samples, how far off the ground it runs. */
function finished(step: CurveStep, shape: CurveShape, closed: boolean, ground?: CurveGround, note?: string): BuiltCurve {
  const path = curveOfPieces(shape.pieces)
  if (typeof path === 'string') throw new Error(path)
  const length = curveLength(path)
  const { points } = sampledPath(path, Math.max(SAMPLES, Math.min(4000, 40 * shape.pieces.length)))
  let off: BuiltCurve['off']
  if (ground) {
    const hit = emptyHit()
    let sq = 0
    let max = -1
    let at: Vec3 = points[0]
    for (const p of points) {
      ground.surface.closest(p[0], p[1], p[2], hit)
      sq += hit.distance * hit.distance
      if (hit.distance > max) [max, at] = [hit.distance, p]
    }
    off = { rms: Math.sqrt(sq / points.length), max, at }
  }
  const flat = new Float32Array(points.length * 3)
  points.forEach((p, i) => flat.set(p, i * 3))
  return { name: step.name, pieces: shape.pieces, closed, length, points: flat, fit: { rms: shape.rms, max: shape.max }, ...(off ? { off } : {}), ...(note ? { note } : {}) }
}

// ---------------------------------------------------------------------------
// Where two faces meet.

/** A scan's triangles are taken for no longer than its extent by this. */
const EDGES_ACROSS = 60

/** A region is no plane when its points stand off it by more than this many
 *  times their own scatter; nor a cylinder. */
const FLAT_SCATTERS = 2.5
/** How much further than the nearest it comes to both sides the curve is
 *  kept, and how many of the scan's edges more. */
const REACH_SHARE = 2
const REACH_EDGES = 4
/** It ends where the side's nearest place falls behind it by this many of
 *  the scan's edges, and this share of how far off it is. */
const PAST_EDGES = 0.25
const PAST_SHARE = 0.05

interface MeetSide {
  shape: Shape
  /** What the side is without being carried on; none for a plane. */
  own: NominalSurface | null
  words: string
}

/** The curve two sides cross in, each carried on — kept where both are near. */
function whereTheyMeet(step: CurveStep, s: Extract<CurveStep['source'], { by: 'meet' }>, host: CurveHost): BuiltCurve {
  const k = host.kernel
  const made: Shape[] = []
  try {
    const scan = s.sides.some((x) => 'at' in x) ? host.ground('scan') : null
    // How far a side has to reach: over the points of both.
    const regions = s.sides.map((x) => ('at' in x ? regionOf(scan!, x.at, x.angleDeg ?? CURVE_FACE_DEG, host.across(scan!)) : null))
    const [one, two] = regions
    if (one && two && oneFace(one, two)) throw new Error('Both places lie on one face of the scan. Put the second on the other face, clear of the round between them.')
    const over: number[] = regions.flatMap((r) => (r ? Array.from(r.surface.positions) : []))
    for (const x of s.sides) {
      if (!('body' in x)) continue
      const { own, made: kept } = host.side(x.body, x.face, step.id, [])
      try {
        over.push(...k.mesh(own, 0.1, undefined, { copy: true }).positions)
      } finally {
        k.release(...kept)
      }
    }
    if (over.length === 0) throw new Error('Two planes alone have no end: give one side as a face of the scan or of a body.')
    const box = extentOf(over)
    const reach = len(sub(box.max, box.min)) + 1
    const middle = scale(add(box.min, box.max), 0.5)
    const sides = s.sides.map((x, i): MeetSide => {
      if ('plane' in x) {
        const shape = planeFace(k, x.plane.origin, x.plane.normal, middle, reach)
        made.push(shape)
        return { shape, own: null, words: 'the plane' }
      }
      if ('body' in x) {
        const side = host.side(x.body, x.face, step.id, over)
        made.push(...side.made)
        const mesh = k.mesh(side.own, Math.max(0.005, reach / 5000), undefined, { copy: true })
        return { shape: side.shape, own: new NominalSurface(mesh.positions, mesh.indices), words: side.name }
      }
      const r = regions[i]!
      const shape = regionShape(k, r, middle, reach, over)
      made.push(shape.shape)
      return { shape: shape.shape, own: r.surface, words: `the ${shape.kind} round ${atWords(x.at)}` }
    })
    const lines = k.crossing(sides[0].shape, sides[1].shape, reach / 20000).map((flat) => Array.from({ length: flat.length / 3 }, (_, i): Vec3 => [flat[i * 3], flat[i * 3 + 1], flat[i * 3 + 2]]))
    const pair = `${sides[0].words} and ${sides[1].words}`
    if (lines.length === 0) throw new Error(`Carried on, ${pair} do not meet.`)
    // Each chain cut to where it is near both.
    const step2 = reach / 1500
    const chains = chained(lines, 1e-3).map((c) => ({ ...c, run: densified(c.run, step2) }))
    const hit = emptyHit()
    const far = (p: Vec3) => Math.max(...sides.map((x) => (x.own && x.own.closest(p[0], p[1], p[2], hit) ? hit.distance : 0)))
    const measured = chains.map((c) => ({ ...c, far: c.run.map(far) }))
    const nearest = Math.min(...measured.flatMap((c) => c.far))
    // A CAD file's triangles are as long as its walls, and exact to their
    // ends: no measure of how closely those ends are known.
    const edge = scan ? Math.min(scan.paths.edge, reach / EDGES_ACROSS) : reach / 300
    const keep = s.reach ?? Math.max(REACH_SHARE * nearest, nearest + REACH_EDGES * edge)
    // units-ok: build message, also the agent's answer
    if (nearest > keep) throw new Error(`Carried on, ${pair} meet ${r3(nearest)} mm from the nearer of them at best — past the ${r3(keep)} mm asked for.`)
    /** Whether a place lies on past the end of a side: what of it is nearest
     *  is behind, along the curve, not beside. */
    const slack = scan ? PAST_EDGES * edge : reach / 20000
    const past = (p: Vec3, way: Vec3) => sides.some((x) => x.own !== null && x.own.closest(p[0], p[1], p[2], hit) && Math.abs(dot(sub([hit.px, hit.py, hit.pz], p), way)) > slack + PAST_SHARE * hit.distance)
    /** How far on, along its way, the ground under a place lies: an exact
     *  side's end is found by it to the last thousandth. */
    const onBy = (p: Vec3, way: Vec3) => sides.reduce((most, x) => {
      if (!x.own || !x.own.closest(p[0], p[1], p[2], hit)) return most
      const d = dot(sub([hit.px, hit.py, hit.pz], p), way)
      return Math.abs(d) > Math.abs(most) ? d : most
    }, 0)
    const kept: { run: Vec3[]; closed: boolean; length: number; nearest: number }[] = []
    for (const c of measured) {
      const inside = c.far.map((d) => d <= keep)
      if (c.closed && inside.every(Boolean)) {
        kept.push({ run: c.run, closed: c.closed, length: lengthsAlong(c.run)[c.run.length - 1], nearest: Math.min(...c.far) })
        continue
      }
      // Round a closed one from a point outside, so that no stretch is cut
      // at its seam.
      const from = c.closed ? inside.indexOf(false) : 0
      const n = c.closed ? c.run.length - 1 : c.run.length
      let now: number[] = []
      const flush = () => {
        if (now.length > 1) {
          const run = s.reach === undefined ? withoutTails(now.map((j) => c.run[j]), past, scan ? null : onBy) : now.map((j) => c.run[j])
          if (run.length > 1) kept.push({ run, closed: false, length: lengthsAlong(run)[run.length - 1], nearest: Math.min(...now.map((j) => c.far[j])) })
        }
        now = []
      }
      for (let i = 0; i <= n; i++) {
        const j = (from + i) % n
        if (i < n && inside[j]) now.push(j)
        else flush()
      }
    }
    if (kept.length === 0) throw new Error(`Carried on, ${pair} meet in a point there, not along a curve.`)
    const wanted = s.near
      ? [...kept].sort((a, b) => Math.min(...a.run.map((p) => len(sub(p, s.near!)))) - Math.min(...b.run.map((p) => len(sub(p, s.near!)))))[0]
      : [...kept].sort((a, b) => b.length - a.length)[0]
    const shape = shapeOf(wanted.run, { closed: wanted.closed, tolerance: step.tolerance ?? 0.002, corners: !step.smooth })
    if (!shape) throw new Error(`Carried on, ${pair} meet in a point there, not along a curve.`)
    return finished(step, shape, wanted.closed, scan ?? undefined, kept.length > 1 && !s.near ? `They meet along ${kept.length} curves there: this is the longest. near picks another by a point beside it.` : undefined)
  } finally {
    k.release(...made)
  }
}

/** A run without its ends' stretches that lie past what it runs beside, its
 *  new ends put where that begins. */
function withoutTails(run: Vec3[], past: (p: Vec3, way: Vec3) => boolean, over: ((p: Vec3, way: Vec3) => number) | null): Vec3[] {
  const way = (i: number) => normalize(sub(run[Math.min(run.length - 1, i + 1)], run[Math.max(0, i - 1)])) ?? [0, 0, 0]
  let a = 0
  let b = run.length - 1
  while (a < b && past(run[a], way(a) as Vec3)) a++
  while (b > a && past(run[b], way(b) as Vec3)) b--
  const end = (kept: number, dropped: number): Vec3 => {
    const on = way(kept) as Vec3
    let [near, far] = [run[kept], run[dropped]]
    for (let i = 0; i < 20; i++) {
      const p = scale(add(near, far), 0.5)
      if (past(p, on)) far = p
      else near = p
    }
    return over ? addScaled(near, on, over(near, on)) : near
  }
  return [...(a > 0 && a < b ? [end(a, a - 1)] : []), ...run.slice(a, b + 1), ...(b < run.length - 1 && a < b ? [end(b, b + 1)] : [])]
}

/** Lines sharing ends joined into chains, each run end to end. */
function chained(lines: readonly Vec3[][], tolerance: number): { run: Vec3[]; closed: boolean }[] {
  const left = lines.filter((l) => l.length > 1).map((l) => [...l])
  const out: { run: Vec3[]; closed: boolean }[] = []
  const same = (a: Vec3, b: Vec3) => len(sub(a, b)) <= tolerance
  while (left.length > 0) {
    let run = left.shift()!
    for (let again = true; again && !(run.length > 2 && same(run[0], run[run.length - 1])); ) {
      again = false
      for (let i = 0; i < left.length; i++) {
        const l = left[i]
        const end = run[run.length - 1]
        const start = run[0]
        if (same(l[0], end)) run = [...run, ...l.slice(1)]
        else if (same(l[l.length - 1], end)) run = [...run, ...l.reverse().slice(1)]
        else if (same(l[l.length - 1], start)) run = [...l, ...run.slice(1)]
        else if (same(l[0], start)) run = [...l.reverse(), ...run.slice(1)]
        else continue
        left.splice(i, 1)
        again = true
        break
      }
    }
    out.push({ run, closed: run.length > 3 && same(run[0], run[run.length - 1]) })
  }
  return out
}

function extentOf(xyz: ArrayLike<number>): { min: Vec3; max: Vec3 } {
  const min: Vec3 = [Infinity, Infinity, Infinity]
  const max: Vec3 = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < xyz.length; i++) {
    const c = i % 3
    if (xyz[i] < min[c]) min[c] = xyz[i]
    if (xyz[i] > max[c]) max[c] = xyz[i]
  }
  return { min, max }
}

/** A plane's rectangle `reach` out either way round the point of it nearest
 *  `about`. */
export function planeFace(k: ReKernel, origin: Vec3, normal: Vec3, about: Vec3, reach: number): Shape {
  const n = normalize(normal)!
  const at = addScaled(about, n, -dot(sub(about, origin), n))
  const [u, v] = orthoBasis(n)
  return k.face({ outer: rectangleLoop(addScaled(addScaled(at, u, -reach), v, -reach), u, v, 2 * reach, 2 * reach), holes: [] })
}

interface GroundRegion {
  surface: NominalSurface
  normals: Float32Array
  /** Its corners, three a triangle, and the triangle clicked, among them. */
  corners: Uint32Array
  clicked: number
  /** The scan's triangles it is, by index. */
  triangles: Uint32Array
}

/** Whether two places of a scan lie on one face of it: the lesser of their
 *  two faces is, over half of it, the other. */
function oneFace(a: GroundRegion, b: GroundRegion): boolean {
  const of = new Set(a.triangles)
  let both = 0
  for (const t of b.triangles) if (of.has(t)) both++
  return both > 0.5 * Math.min(a.triangles.length, b.triangles.length)
}

/** The face of the scan round a point, as a mesh of its own. */
function regionOf(g: CurveGround, at: Vec3, angleDeg: number, across: Int32Array): GroundRegion {
  const triangles = faceRound(g, at, angleDeg, across)
  const { positions, indices } = g.paths
  const local = new Map<number, number>()
  const xyz: number[] = []
  const tri = new Uint32Array(triangles.length * 3)
  triangles.forEach((t, i) => {
    for (let c = 0; c < 3; c++) {
      const v = indices[t * 3 + c]
      let l = local.get(v)
      if (l === undefined) {
        local.set(v, (l = xyz.length / 3))
        xyz.push(positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2])
      }
      tri[i * 3 + c] = l
    }
  })
  if (xyz.length < 30) throw new Error(`The face of the scan round ${atWords(at)} has ${xyz.length / 3} points: too few to carry on. Put the point in the middle of the face.`)
  const own = Float32Array.from(xyz)
  // How the face runs at each point: its triangles' normals, by area.
  const normals = new Float32Array(own.length)
  for (let t = 0; t < tri.length; t += 3) {
    const [a, b, c] = [tri[t] * 3, tri[t + 1] * 3, tri[t + 2] * 3]
    const u = [own[b] - own[a], own[b + 1] - own[a + 1], own[b + 2] - own[a + 2]]
    const v = [own[c] - own[a], own[c + 1] - own[a + 1], own[c + 2] - own[a + 2]]
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
    for (const i of [a, b, c]) for (let e = 0; e < 3; e++) normals[i + e] += n[e]
  }
  for (let i = 0; i < normals.length; i += 3) {
    const l = Math.hypot(normals[i], normals[i + 1], normals[i + 2]) || 1
    for (let e = 0; e < 3; e++) normals[i + e] /= l
  }
  const hit = g.paths.closest(at)?.triangle ?? -1
  return { surface: new NominalSurface(own, tri), normals, corners: tri, clicked: Math.max(0, triangles.indexOf(hit)), triangles }
}

/** The share of a face, by area, its flat is judged by, the share it has to
 *  be, and how far the rest has turned from it on average, degrees: the
 *  rounds beside a wall turn on to where the face is cut off, a wall that
 *  bends does not. */
const FLAT_SEED = 0.2
const FLAT_SHARE = 0.5
const FLAT_REST_DEG = 8

/** Where a cylinder fits all of a face this many times as closely as its
 *  flat fits its own part, it is a round one and the flat a strip of it. */
const ROUND_AS_CLOSE = 2

/**
 * The plane a face is, but for where the rounds beside it begin, and how far
 * its points scatter about it; or null.
 * By area and not by points: a CAD file's wall is two triangles between
 * rounds of a dozen each, and nearly all its points are the rounds'.
 */
function flatWithRounds(r: GroundRegion): { plane: Plane; scatter: number } | null {
  const xyz = r.surface.positions
  const t = r.corners
  const count = t.length / 3
  const at = (i: number): Vec3 => [xyz[i * 3], xyz[i * 3 + 1], xyz[i * 3 + 2]]
  const across = Array.from({ length: count }, (_, i) => cross(sub(at(t[i * 3 + 1]), at(t[i * 3])), sub(at(t[i * 3 + 2]), at(t[i * 3]))))
  const area = across.map((n) => len(n) / 2)
  const total = area.reduce((a, b) => a + b, 0)
  const from = scale(add(add(at(t[r.clicked * 3]), at(t[r.clicked * 3 + 1])), at(t[r.clicked * 3 + 2])), 1 / 3)
  const away = area.map((_, i) => (i === r.clicked ? -1 : Math.min(...[0, 1, 2].map((c) => len(sub(at(t[i * 3 + c]), from))))))
  const fitOf = (which: readonly number[]) => fitPlaneClipped(xyz, Uint32Array.from(new Set(which.flatMap((i) => [t[i * 3], t[i * 3 + 1], t[i * 3 + 2]]))), 2.5)
  let seed: number[] = []
  let held = 0
  for (const i of area.map((_, i) => i).sort((a, b) => away[a] - away[b])) {
    if (held >= FLAT_SEED * total) break
    seed.push(i)
    held += area[i]
  }
  let found = fitOf(seed)
  if (!found) return null
  const off = (p: Plane, v: number) => Math.abs(planeResidual(p, ...at(v)))
  const seeds = [...new Set(seed.flatMap((i) => [t[i * 3], t[i * 3 + 1], t[i * 3 + 2]]))]
  const near = Math.max(2e-3, 3 * Math.sqrt(seeds.reduce((s, v) => s + off(found!.plane, v) ** 2, 0) / seeds.length))
  for (let round = 0; round < 6; round++) {
    const plane: Plane = found.plane
    seed = area.map((_, i) => i).filter((i) => [0, 1, 2].every((c) => off(plane, t[i * 3 + c]) <= near))
    const next = seed.length > 0 ? fitOf(seed) : null
    if (!next) return null
    found = next
  }
  const flat = new Set(seed)
  if (seed.reduce((s, i) => s + area[i], 0) < FLAT_SHARE * total) return null
  const n: Vec3 = [found.plane.nx, found.plane.ny, found.plane.nz]
  const rest = across.flatMap((x, i) => (flat.has(i) || area[i] === 0 ? [] : [{ area: area[i], turn: (Math.acos(Math.min(1, Math.abs(dot(x, n)) / (2 * area[i]))) * 180) / Math.PI }]))
  const turned = rest.reduce((s, x) => s + x.area * x.turn, 0) / rest.reduce((s, x) => s + x.area, 0)
  return rest.length === 0 || turned >= FLAT_REST_DEG ? { plane: found.plane, scatter: near / 3 } : null
}

/** A region of the scan as the surface it is, carried on: a plane or a
 *  cylinder where its points are one to within their scatter, a fitted
 *  freeform otherwise. */
function regionShape(k: ReKernel, r: GroundRegion, middle: Vec3, reach: number, over: ArrayLike<number>): { shape: Shape; kind: 'plane' | 'cylinder' | 'surface' } {
  const xyz = r.surface.positions
  const idx = Uint32Array.from({ length: xyz.length / 3 }, (_, i) => i)
  const { fit } = fitSurfaceReported(xyz, DEFAULT_SURFACE_FIT)
  const scatter = Math.max(fit.rms, 1e-3)
  const rms = (off: (x: number, y: number, z: number) => number) => {
    // Its rim turns into the round beside it: the worst twentieth is not the
    // face's own.
    const all = Array.from(idx, (i) => Math.abs(off(xyz[i * 3], xyz[i * 3 + 1], xyz[i * 3 + 2]))).sort((a, b) => a - b)
    const n = Math.max(1, Math.floor(all.length * 0.95))
    let sq = 0
    for (let i = 0; i < n; i++) sq += all[i] * all[i]
    return Math.sqrt(sq / n)
  }
  const plane = fitPlaneClipped(xyz, idx, 2.5)?.plane
  if (plane && rms((x, y, z) => planeResidual(plane, x, y, z)) <= FLAT_SCATTERS * scatter) {
    const n: Vec3 = [plane.nx, plane.ny, plane.nz]
    return { shape: planeFace(k, addScaled(middle, n, -planeResidual(plane, ...middle)), n, middle, reach), kind: 'plane' }
  }
  const flat = flatWithRounds(r)
  const axis = axisFromNormals(r.normals, idx)
  const start = axis ? fitCylinderClipped(xyz, idx, { px: xyz[0], py: xyz[1], pz: xyz[2], ax: axis[0], ay: axis[1], az: axis[2], r: 1 }, 2.5)?.cylinder : undefined
  const round = start && start.r < 20 * reach ? rms((x, y, z) => cylinderResidual(start, x, y, z)) : Infinity
  if (start && round <= FLAT_SCATTERS * scatter && !(flat && round > ROUND_AS_CLOSE * flat.scatter)) {
    const a: Vec3 = [start.ax, start.ay, start.az]
    const p: Vec3 = [start.px, start.py, start.pz]
    return { shape: cylinderSolid(k, addScaled(p, a, dot(sub(middle, p), a)), a, start.r, -reach, reach), kind: 'cylinder' }
  }
  if (flat) {
    const n: Vec3 = [flat.plane.nx, flat.plane.ny, flat.plane.nz]
    return { shape: planeFace(k, addScaled(middle, n, -planeResidual(flat.plane, ...middle)), n, middle, reach), kind: 'plane' }
  }
  return { shape: k.surfaceOfPoles(netOf(fit, reachOver(fit, over, 1) ?? undefined)), kind: 'surface' }
}
