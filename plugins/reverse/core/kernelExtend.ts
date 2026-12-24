// SPDX-License-Identifier: AGPL-3.0-only
// A sheet carried on past its open edges — ReKernel's extendTracked
// (kernel.ts): a strip laid along each edge picked, a distance out square to
// it, straight on along the sheet's tangent or bending on as the sheet bends
// where it ends, and the strips sewn to it.
//
// A strip is the surface it is meant to be wherever it can be: a plane's is
// a plane, a cylinder's end more of the cylinder, a ball's more of the ball
// — a prism or a turn of the edge itself, made one face with the one it
// carries on. Along any other edge it is a B-spline through the edge, with
// the sheet's tangent there and, bending, its curvature: across the edge
// each of its lines is an arc of the sheet's own curvature in that
// direction (or a straight line), which is what the exact ones are too.
//
// Two edges picked that meet at a corner meet again further out: on one
// tangent plane along the line both edges' outer sides cross on; on a fold
// along where the two sides' planes cross. Between exact surfaces that meet
// square — a cylinder's straight side and its rim — one edge is carried on
// first and the other with the new strip's side, so both stay exact.

import type { Vec3 } from '../../../src/core/types'
import { add, addScaled, cross, dot, len, normalize, scale, sub } from '../../../src/core/vec'
import type { ExtendWay } from './features'
import { oddEdges } from './kernelEdges'
import { circleThrough, distinctKnots, edgeKindOf, faceKindOf, vec, xyz } from './kernelMath'
import { HASH_BOUND, KernelError, unifyHistory } from './kernelOps'
import type { Shape, Tracked } from './kernelTypes'
import type { OcctLike } from './occtTypes'
import type { ReKernel } from './kernel'
import type { FaceKind } from './topo'
import { basisFunctions, findSpan } from './surfaceFit'

/** Two ends this close are one corner, mm. */
const SAME_POINT = 1e-5
/** A strip's line that leaves the straight one by less is straight, mm. */
const STRAIGHT_MM = 1e-5
/** Two directions this near are one: what a prism or a turn needs. */
const SAME_DIR = 1e-7
/** Square within this: a corner between exact surfaces carried on one edge
 *  after the other. */
const SQUARE = 1e-5
/** Two faces' normals nearer than this at a corner share a tangent plane. */
const ONE_PLANE_COS = Math.cos((0.5 * Math.PI) / 180)
/** The furthest a strip may bend round: past it it rolls up on itself. */
const MOST_BEND = (150 * Math.PI) / 180
/** Two edges meeting sharper than this have no corner within reach: the
 *  corner lies over 1 / sin of half of it times the distance out. */
const LEAST_CORNER_COS = -Math.cos((30 * Math.PI) / 180)
/** Where along an edge its shape is read. */
const READ_AT = [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1]
/** Where along an edge a strip is looked at for folding. */
const FOLD_SAMPLES = 64
/** How near a freeform strip runs along its edge, mm: what is aimed at, and
 *  what is still taken (under what the strips are sewn within). */
const STRIP_AIM = 1e-5
const STRIP_TAKEN = 5e-4
const STRIP_STATIONS = [9, 17, 33, 65, 129, 257]

/** A sheet carried on, with the edges it was carried on past. */
export interface Extended extends Tracked {
  /** How many edges were picked and carried on. */
  edges: number
}

/** Where an edge runs at one place along it: the point, the edge's
 *  tangent, the sheet's normal, and the way out of the sheet square to it. */
interface Station { p: Vec3; t: Vec3; n: Vec3; out: Vec3 }

/** An open edge to carry on, with the face it bounds. */
interface Rim {
  edge: number
  face: number
  kind: 'line' | 'circle' | 'other'
  on: FaceKind
  length: number
  station: (s: number) => Station
  /** The sheet's curvature at s towards e, signed along the normal. */
  bend: (s: number, e: Vec3) => number
  /** What joins it to another edge picked, at its start and its end. */
  ends: [End, End]
}

/** How a strip runs at an end of its edge: `out` per mm of the distance —
 *  square to the edge unless it meets another strip there — and the
 *  curvature vector both strips take along it. */
interface End { out?: Vec3; curve?: Vec3 }

/** A line of a strip across its edge: from p along the unit e, `reach` long,
 *  bending with the curvature vector q. */
interface Line { p: Vec3; e: Vec3; reach: number; q: Vec3 }

const lineAt = (l: Line, t: number): Vec3 => {
  const k = len(l.q)
  if (k * t * t < 1e-12) return addScaled(l.p, l.e, t)
  return addScaled(addScaled(l.p, l.e, Math.sin(k * t) / k), l.q, (1 - Math.cos(k * t)) / (k * k))
}

const lineDir = (l: Line, t: number): Vec3 => {
  const k = len(l.q)
  return k * t < 1e-12 ? l.e : addScaled(scale(l.e, Math.cos(k * t)), l.q, Math.sin(k * t) / k)
}

/** ReKernel.extendTracked (kernel.ts), whose comment says what it does. */
export function extendSheet(occt: OcctLike, kernel: ReKernel, sheet: Shape, edgeHashes: readonly number[], distance: number, way: ExtendWay, tolerance: number): Extended {
  if (!(distance > 0)) throw new KernelError('the distance has to be over nothing.')
  const open = new Map(oddEdges(occt, sheet).edges.filter((e) => e.kind === 'free').map((e) => [e.hash, e.faces[0]]))
  const picked = [...new Set(edgeHashes)]
  if (picked.length === 0) throw new KernelError('no edge given.')
  const closed = picked.filter((h) => !open.has(h))
  if (closed.length > 0) throw new KernelError(`${closed.length === 1 ? 'an edge picked is' : `${closed.length} of the edges picked are`} not open: a sheet is carried on past the edges with one face alone.`)
  const faces = occt.getSubShapes(sheet, 'face')
  const edges = occt.getSubShapes(sheet, 'edge')
  const held: number[] = [...faces, ...edges]
  // Sheets that meet edge to edge made one, a face on the surface of the
  // one beside it made one face with it. Sheets at a time, and not all of
  // them at once: of three pieces of a tube the kernel makes no one tube, of
  // two and then two it does.
  const joined = (parts: readonly number[]): Shape => {
    const sewn = kernel.sewSheet(parts as readonly Shape[], tolerance)
    const steps: Shape[] = [sewn.shape]
    let one: Shape | null = null
    try {
      if (sewn.pieces > 1) throw new KernelError('what was laid past the edges does not sew to the sheet.')
      const unified = occt.unifySameDomain(sewn.shape) as Shape
      steps.push(unified)
      if (!kernel.isSurface(unified)) one = sewn.shape
      else if (occt.subShapeCount(unified, 'face') > 1 || occt.getShapeType(unified) === 'face') one = unified
      else one = occt.getSubShapes(unified, 'face')[0] as Shape
      return one
    } finally {
      for (const s of steps) if (s !== one) occt.release(s)
    }
  }
  // The sheet as far as it is carried on, let go where a later step fails.
  let shape = sheet
  try {
    const faceOf = new Map(faces.map((f) => [occt.hashCode(f, HASH_BOUND), f]))
    const edgeOf = new Map(edges.map((e) => [occt.hashCode(e, HASH_BOUND), e]))
    const rims = picked.map((h) => rimOf(occt, edgeOf.get(h)!, faceOf.get(open.get(h)!)!))
    const { groups, square } = cornersOf(rims, way)
    // Group by group: the edges that meet at a corner of their own making
    // together, and each square corner's second edge with the side of the
    // strip laid at its first.
    const done = new Set<Rim>()
    const sides = new Map<Rim, Rim[]>()
    // Each edge's strip, one piece with those past its square corners; those
    // on a freeform face, which nothing makes one face with, sewn at the end.
    const exact: number[] = []
    const freeform: number[] = []
    for (const group of groups) {
      for (const rim of group) for (const r of [rim, ...(sides.get(rim) ?? [])]) refuseFolds(r, distance, way)
      for (const rim of group) {
        const own = stripOf(occt, kernel, rim, distance, way, held)
        done.add(rim)
        for (const c of square.filter((q) => q.a === rim || q.b === rim)) {
          const next = c.a === rim ? c.b : c.a
          if (done.has(next)) continue
          const l = stripLine(rim, c.a === rim ? c.endA : c.endB, distance, way)
          const side = sideOf(occt, own, l.p, lineAt(l, l.reach), held)
          if (side) sides.set(next, [...(sides.get(next) ?? []), side])
        }
        const past = (sides.get(rim) ?? []).flatMap((side) => stripOf(occt, kernel, side, distance, way, held))
        const parts = [...own, ...past]
        if (rim.on === 'other') freeform.push(...parts)
        else if (parts.length === 1) exact.push(parts[0])
        else {
          const one = joined(parts)
          held.push(one)
          exact.push(one)
        }
      }
    }
    const lay = (more: readonly number[]) => {
      if (more.length === 0) return
      const next = joined([shape, ...more])
      if (shape !== sheet) occt.release(shape)
      shape = next
    }
    for (const strip of exact) lay([strip])
    lay(freeform)
    if (!kernel.isSurface(shape)) throw new KernelError('the sheet carried on does not pass the kernel’s own check.')
    return { shape, history: unifyHistory(occt, sheet, shape), edges: picked.length }
  } catch (e) {
    if (shape !== sheet) occt.release(shape)
    throw e
  } finally {
    for (const h of held) occt.release(h)
  }
}

/** An open edge read for carrying on. */
function rimOf(occt: OcctLike, edge: number, face: number): Rim {
  const { first, last } = occt.curveParameters(edge)
  const on = faceKindOf(occt.surfaceType(face))
  const length = occt.curveLength(edge)
  const uvAt = (p: Vec3) => occt.uvFromPoint(face, xyz(p))
  const normalAt = (p: Vec3): Vec3 => {
    const { u, v } = uvAt(p)
    return normalize(vec(occt.surfaceNormal(face, u, v))) ?? [0, 0, 1]
  }
  const inFace = (p: Vec3): boolean => {
    const { u, v } = uvAt(vec(occt.projectPointOnFace(face, xyz(p))))
    // A round surface's angles come back in the surface's own turn.
    const turns = on === 'plane' || on === 'other' ? [0] : [0, 2 * Math.PI, -2 * Math.PI]
    return turns.some((du) => occt.classifyPointOnFace(face, u + du, v) === 'in') || (on === 'torus' && turns.some((du) => turns.some((dv) => occt.classifyPointOnFace(face, u + du, v + dv) === 'in')))
  }
  const bare = (s: number) => {
    const at = first + (last - first) * s
    const p = vec(occt.curvePointAtParam(edge, at))
    const t = normalize(vec(occt.curveTangent(edge, at))) ?? [0, 0, 1]
    const n = normalAt(p)
    return { p, t, n, across: normalize(cross(n, t)) ?? [0, 0, 1] }
  }
  // Which side of the edge the sheet lies on, by a step off it either way.
  let side = 0
  for (const s of [0.5, 0.31, 0.73]) {
    const m = bare(s)
    for (const step of [1e-3, 1e-2, 1e-4]) {
      const by = Math.max(1e-5, step * length)
      const plus = inFace(addScaled(m.p, m.across, by))
      const minus = inFace(addScaled(m.p, m.across, -by))
      if (plus !== minus) {
        side = plus ? -1 : 1
        break
      }
    }
    if (side !== 0) break
  }
  if (side === 0) throw new KernelError('which side of an edge the sheet lies on cannot be told: the sheet is too narrow there.')
  // Each place is asked for again and again (refuseFolds, freeformStrip).
  const stations = new Map<number, Station>()
  const station = (s: number): Station => {
    let had = stations.get(s)
    if (!had) {
      const { p, t, n, across } = bare(s)
      had = { p, t, n, out: scale(across, side) }
      stations.set(s, had)
    }
    return had
  }
  const step = Math.min(0.05, Math.max(1e-3, length * 1e-3))
  const bends = new Map<string, number>()
  const bend = (s: number, e: Vec3): number => {
    if (on === 'plane') return 0
    const key = `${s} ${e.join(' ')}`
    const had = bends.get(key)
    if (had !== undefined) return had
    const k = readBend(s, e)
    bends.set(key, k)
    return k
  }
  const readBend = (s: number, e: Vec3): number => {
    const { p, n } = station(s)
    // How the normal turns going in from the edge — the sheet has nothing
    // past it — from three places, exact to the second order.
    const n1 = normalAt(vec(occt.projectPointOnFace(face, xyz(addScaled(p, e, -step)))))
    const n2 = normalAt(vec(occt.projectPointOnFace(face, xyz(addScaled(p, e, -2 * step)))))
    const k = -(3 * dot(n, e) - 4 * dot(n1, e) + dot(n2, e)) / (2 * step)
    // The surface's own greatest or least curvature, or none, where that is
    // what it reads: a cylinder is carried on with its own radius.
    const { u, v } = uvAt(p)
    const own = occt.surfaceCurvature(face, u, v)
    for (const c of [Math.abs(own.min), Math.abs(own.max)]) if (Math.abs(Math.abs(k) - c) <= 2e-3 * c + 1e-9) return Math.sign(k) * c
    return k
  }
  return { edge, face, kind: edgeKindOf(occt.curveType(edge)), on, length, station, bend, ends: [{}, {}] }
}

/** The line of a strip at s along its edge: square to the edge, leaning
 *  towards an end where it meets another strip, evenly less away from it. */
function stripLine(rim: Rim, s: number, distance: number, way: ExtendWay): Line {
  const at = rim.station(s)
  const lean = [0, 1].map((i) => {
    const out = rim.ends[i].out
    return out ? dot(out, rim.station(i).t) : 0
  })
  let dir = addScaled(at.out, at.t, lean[0] * (1 - s) + lean[1] * s)
  if ((s === 0 || s === 1) && rim.ends[s].out) dir = rim.ends[s].out!
  const e = normalize(dir)!
  let q: Vec3 = [0, 0, 0]
  if (way === 'curved') {
    q = scale(at.n, rim.bend(s, e))
    // What the two strips agree on at an end, run out along the edge.
    for (const i of [0, 1]) {
      const agreed = rim.ends[i].curve
      if (!agreed) continue
      const share = i === 0 ? 1 - s : s
      if (share === 0) continue
      const end = rim.station(i)
      const own = scale(end.n, rim.bend(i, normalize(rim.ends[i].out ?? end.out)!))
      q = addScaled(q, sub(agreed, own), share)
    }
    q = addScaled(q, e, -dot(q, e))
  }
  return { p: at.p, e, reach: distance * len(dir), q }
}

interface Square { a: Rim; endA: 0 | 1; b: Rim; endB: 0 | 1 }

/** Where the edges picked meet one another: each end's way out set (Rim
 *  ends) where they meet at an angle or run on smoothly, the edges so
 *  joined in groups — and the square corners between exact surfaces, whose
 *  edges are in different groups, one carried on after the other. */
function cornersOf(rims: readonly Rim[], way: ExtendWay): { groups: Rim[][]; square: Square[] } {
  const parent = rims.map((_, i) => i)
  const root = (i: number): number => (parent[i] === i ? i : (parent[i] = root(parent[i])))
  const ends = rims.flatMap((rim, i) => ([0, 1] as const).map((end) => ({ rim, i, end, at: rim.station(end) })))
  const pairs: [(typeof ends)[number], (typeof ends)[number]][] = []
  const taken = new Set<number>()
  for (let a = 0; a < ends.length; a++) {
    if (taken.has(a)) continue
    const same = ends.flatMap((x, b) => (len(sub(x.at.p, ends[a].at.p)) <= SAME_POINT ? [b] : []))
    for (const b of same) taken.add(b)
    if (same.length === 2) pairs.push([ends[same[0]], ends[same[1]]])
    else if (same.length > 2) throw new KernelError(`${same.length} of the edges picked end at ${where(ends[a].at.p)}: carry two of them on in one feature and the rest in another.`)
  }
  const square: Square[] = []
  const flat = (r: Rim) => r.kind === 'line' && r.on === 'plane'
  for (const [x, y] of pairs) {
    const facing = dot(x.at.out, y.at.out)
    const onePlane = Math.abs(dot(x.at.n, y.at.n)) >= ONE_PLANE_COS
    if (onePlane && x.i !== y.i && Math.abs(facing) <= SQUARE && x.rim.on !== 'other' && y.rim.on !== 'other' && !(flat(x.rim) && flat(y.rim))) square.push({ a: x.rim, endA: x.end, b: y.rim, endB: y.end })
  }
  const setOut = ([x, y]: (typeof pairs)[number]) => {
    const facing = dot(x.at.out, y.at.out)
    const [nx, ny] = [x.at.n, y.at.n]
    let out: Vec3
    const cosN = dot(nx, ny)
    if (Math.abs(cosN) >= ONE_PLANE_COS) {
      if (facing < LEAST_CORNER_COS) throw new KernelError(`two edges picked meet too sharply at ${where(x.at.p)} for their strips to meet — carry them on one at a time.`)
      out = scale(add(x.at.out, y.at.out), 1 / (1 + facing))
    } else {
      // On a fold: along where the two sides' tangent planes cross.
      let along = normalize(cross(nx, ny))!
      if (dot(along, add(x.at.out, y.at.out)) < 0) along = scale(along, -1)
      const [ox, oy] = [dot(along, x.at.out), dot(along, y.at.out)]
      if (Math.min(ox, oy) < 0.2) throw new KernelError(`two edges picked meet on a fold at ${where(x.at.p)}, and carried on their strips do not cross within reach — carry them on one at a time.`)
      out = scale(along, 2 / (ox + oy))
    }
    x.rim.ends[x.end].out = out
    y.rim.ends[y.end].out = out
    if (way !== 'curved') return
    const e = normalize(out)!
    const [kx, ky] = [x.rim.bend(x.end, e), y.rim.bend(y.end, e)]
    let curve: Vec3
    if (Math.abs(cosN) >= ONE_PLANE_COS) curve = scale(add(scale(nx, kx), scale(ny, ky)), 0.5)
    else {
      // The curvature of the line two surfaces cross on: along each one's
      // normal, that surface's own.
      const d = 1 - cosN * cosN
      curve = add(scale(nx, (kx - cosN * ky) / d), scale(ny, (ky - cosN * kx) / d))
    }
    x.rim.ends[x.end].curve = curve
    y.rim.ends[y.end].curve = curve
  }
  const isSquare = (p: (typeof pairs)[number]) => square.some((q) => q.a === p[0].rim && q.endA === p[0].end && q.b === p[1].rim && q.endB === p[1].end)
  for (const p of pairs) if (!isSquare(p)) parent[root(p[0].i)] = root(p[1].i)
  // A square corner between two edges of one group cannot be one after the
  // other: it is met as any corner is.
  const after = square.filter((q) => root(rims.indexOf(q.a)) !== root(rims.indexOf(q.b)))
  for (const p of pairs) if (!isSquare(p) || !after.some((q) => q.a === p[0].rim && q.endA === p[0].end)) setOut(p)
  const groups = new Map<number, Rim[]>()
  rims.forEach((r, i) => (groups.get(root(i)) ?? groups.set(root(i), []).get(root(i))!).push(r))
  return { groups: [...groups.values()], square: after }
}

const where = (p: Vec3): string => `(${p.map((v) => v.toFixed(2)).join(', ')})`

/** A strip that would fold — its edge bends in tighter than the distance,
 *  or it is shorter than its corners take from it — or roll up on itself,
 *  refused with the most it takes. */
function refuseFolds(rim: Rim, distance: number, way: ExtendWay): void {
  const holds = (d: number): 'folds' | 'rolls' | null => {
    let was: { p: Vec3; mid: Vec3; far: Vec3 } | null = null
    for (let i = 0; i <= FOLD_SAMPLES; i++) {
      const l = stripLine(rim, i / FOLD_SAMPLES, d, way)
      if (len(l.q) * l.reach > MOST_BEND) return 'rolls'
      const now = { p: l.p, mid: lineAt(l, l.reach / 2), far: lineAt(l, l.reach) }
      if (was) {
        const step = sub(now.p, was.p)
        const least = 1e-3 * dot(step, step)
        if (dot(sub(now.far, was.far), step) <= least || dot(sub(now.mid, was.mid), step) <= least) return 'folds'
      }
      was = now
    }
    return null
  }
  const why = holds(distance)
  if (why === null) return
  let lo = 0
  let hi = distance
  for (let i = 0; i < 24; i++) {
    const d = (lo + hi) / 2
    if (holds(d) === null) lo = d
    else hi = d
  }
  const least = Math.floor(lo * 100) / 100
  const at = where(rim.station(0.5).p)
  // units-ok: build message, also the agent's answer
  const most = least > 0 ? ` at most ${least} mm there` : ' nothing there'
  throw new KernelError(why === 'rolls' ? `past the edge at ${at} the sheet bends on so tightly that it rolls up on itself: it takes${most}, or carry it on straight.` : `past the edge at ${at} the sheet folds over itself — the edge bends in tighter than the distance, or is shorter than its corners take: it takes${most}.`)
}

/** What is laid past one edge: one face, or two past an edge that closes on
 *  itself where it is freeform. Its handles join `held`. */
function stripOf(occt: OcctLike, kernel: ReKernel, rim: Rim, distance: number, way: ExtendWay, held: number[]): number[] {
  const keep = (strip: number): number => {
    held.push(strip)
    return strip
  }
  const lines = READ_AT.map((s) => stripLine(rim, s, distance, way))
  const stations = READ_AT.map((s) => rim.station(s))
  const squareOn = lines.every((l, i) => len(sub(l.e, stations[i].out)) <= SAME_DIR)
  const bends = lines.map((l) => len(l.q))
  const straight = lines.every((l, i) => (bends[i] * l.reach * l.reach) / 2 <= STRAIGHT_MM)
  const oneWay = lines.every((l) => len(sub(l.e, lines[0].e)) <= SAME_DIR)
  const evenly = lines.every((l) => Math.abs(len(l.q) - bends[0]) * distance * distance <= STRAIGHT_MM)
  // Straight on, one way all along: the edge drawn out — a plane's, an
  // extrusion's, a cylinder's end.
  if (squareOn && straight && oneWay) {
    const by = scale(lines[0].e, distance)
    return [keep(made(occt, occt.extrude(rim.edge, by[0], by[1], by[2])))]
  }
  // A straight edge whose sheet bends evenly: the edge turned about the
  // line its arcs are about.
  if (squareOn && rim.kind === 'line' && oneWay && evenly && !straight) {
    const l = lines[0]
    const r = scale(l.q, -1 / (bends[0] * bends[0]))
    const axis = normalize(cross(r, l.e))
    if (axis) return [keep(made(occt, occt.revolve(rim.edge, { point: xyz(sub(l.p, r)), direction: xyz(axis) }, bends[0] * distance)))]
  }
  // A round edge with the sheet alike all round it: the line across it
  // turned about its axis — a disc's, a cone's, a ball's, a torus's.
  if (squareOn && rim.kind === 'circle' && evenly) {
    const c = circleThrough(stations[0].p, stations[3].p, stations[7].p)
    if (c) {
      const radial = stations.map((s) => normalize(sub(s.p, c.center))!)
      const axis = dot(cross(c.axis, radial[0]), stations[0].t) > 0 ? c.axis : scale(c.axis, -1)
      const parts = lines.map((l, i) => [dot(l.e, radial[i]), dot(l.e, axis), dot(l.q, radial[i]), dot(l.q, axis)])
      const alike = parts.every((x) => Math.abs(x[0] - parts[0][0]) <= SAME_DIR && Math.abs(x[1] - parts[0][1]) <= SAME_DIR && Math.abs(x[2] - parts[0][2]) * distance * distance <= STRAIGHT_MM && Math.abs(x[3] - parts[0][3]) * distance * distance <= STRAIGHT_MM)
      if (alike) {
        const l = lines[0]
        const far = lineAt(l, l.reach)
        const profile = straight ? occt.makeLineEdge(xyz(l.p), xyz(far)) : occt.makeArcEdge(xyz(l.p), xyz(lineAt(l, l.reach / 2)), xyz(far))
        try {
          return [keep(made(occt, occt.revolve(profile, { point: xyz(c.center), direction: xyz(axis) }, Math.min(2 * Math.PI, rim.length / c.radius))))]
        } finally {
          occt.release(profile)
        }
      }
    }
  }
  // A plane's straight edge that meets another at an angle: its outline.
  if (rim.kind === 'line' && rim.on === 'plane') {
    const [a, b] = [lines[0], lines[lines.length - 1]]
    const corners = [a.p, b.p, lineAt(b, b.reach), lineAt(a, a.reach)]
    return [keep(kernel.face({ outer: corners.map((p, i) => ({ kind: 'line', a: p, b: corners[(i + 1) % 4] })), holes: [] }))]
  }
  const closed = len(sub(stations[0].p, stations[stations.length - 1].p)) <= SAME_POINT
  return (closed ? [[0, 0.5], [0.5, 1]] : [[0, 1]]).map(([from, to]) => keep(freeformStrip(occt, rim, distance, way, straight, from, to)))
}

/** What the kernel swept, refused where it is nothing. */
function made(occt: OcctLike, shape: number): number {
  if (!occt.isNull(shape) && occt.subShapeCount(shape, 'face') > 0) return shape
  occt.release(shape)
  throw new KernelError('nothing could be laid past an edge.')
}

/** A B-spline strip from `from` to `to` along the edge: cubic along it
 *  through ever more of its lines until it runs along the edge between
 *  them too, and across it straight, or of the fifth degree — each line's
 *  point, tangent and curvature at both its ends those of its arc. */
function freeformStrip(occt: OcctLike, rim: Rim, distance: number, way: ExtendWay, straight: boolean, from: number, to: number): number {
  const rowsAt = (s: number): Vec3[] => {
    const l = stripLine(rim, s, distance, way)
    const far = lineAt(l, l.reach)
    if (straight) return [l.p, far]
    const h = l.reach
    const k = len(l.q)
    const endDir = lineDir(l, h)
    // The arc's second derivative at its far end: towards its centre still.
    const endQ = k * h < 1e-12 ? l.q : addScaled(scale(l.q, Math.cos(k * h)), l.e, -k * Math.sin(k * h))
    return [
      l.p,
      addScaled(l.p, l.e, h / 5),
      addScaled(addScaled(l.p, l.e, (2 * h) / 5), l.q, (h * h) / 20),
      addScaled(addScaled(far, endDir, (-2 * h) / 5), endQ, (h * h) / 20),
      addScaled(far, endDir, -h / 5),
      far,
    ]
  }
  const known = new Map<number, Vec3[]>()
  const rows = (s: number) => known.get(s) ?? known.set(s, rowsAt(s)).get(s)!
  let best: { poles: Vec3[][]; knots: number[]; off: number } | null = null
  for (const n of STRIP_STATIONS) {
    const at = Array.from({ length: n }, (_, i) => i / (n - 1))
    const samples = at.map((x) => rows(from + (to - from) * x))
    const knots = averagedKnots(at)
    const poles = interpolate(at, samples, knots)
    // Between the lines it runs through, all of it.
    let off = 0
    const N = new Float64Array(4)
    for (let i = 0; i + 1 < n; i++) {
      const x = (at[i] + at[i + 1]) / 2
      const want = rows(from + (to - from) * x)
      const span = findSpan(Float64Array.from(knots), n, 3, x)
      basisFunctions(Float64Array.from(knots), span, 3, x, N)
      want.forEach((w, r) => {
        const p: Vec3 = [0, 0, 0]
        for (let j = 0; j <= 3; j++) for (let c = 0; c < 3; c++) p[c] += N[j] * poles[span - 3 + j][r][c]
        off = Math.max(off, len(sub(p, w)))
      })
    }
    if (!best || off < best.off) best = { poles, knots, off }
    if (off <= STRIP_AIM) break
  }
  if (!best || best.off > STRIP_TAKEN) throw new KernelError(`the edge at ${where(rim.station(0.5).p)} is too uneven for one surface to be laid along it.`)
  const u = distinctKnots(best.knots)
  const degreeV = straight ? 1 : 5
  return made(
    occt,
    occt.nurbsSurface({ degreeU: 3, degreeV, poles: best.poles.map((row) => row.map(xyz)), knotsU: u.knots, multiplicitiesU: u.multiplicities, knotsV: [0, 1], multiplicitiesV: [degreeV + 1, degreeV + 1] }),
  )
}

/** The knots a cubic through points at these parameters is laid on: each
 *  the mean of three of them (de Boor's averaging), so every span has its
 *  points. */
function averagedKnots(at: readonly number[]): number[] {
  const n = at.length
  const knots = [0, 0, 0, 0]
  for (let j = 1; j <= n - 4; j++) knots.push((at[j] + at[j + 1] + at[j + 2]) / 3)
  knots.push(1, 1, 1, 1)
  return knots
}

/** The poles of the cubic through rows of points at these parameters: the
 *  banded system solved without exchanging rows, which its matrix —
 *  totally positive — does not need. */
function interpolate(at: readonly number[], samples: readonly (readonly Vec3[])[], knots: readonly number[]): Vec3[][] {
  const n = at.length
  const k = Float64Array.from(knots)
  const A = Array.from({ length: n }, () => new Float64Array(n))
  const N = new Float64Array(4)
  at.forEach((t, i) => {
    const span = findSpan(k, n, 3, t)
    basisFunctions(k, span, 3, t, N)
    for (let j = 0; j <= 3; j++) A[i][span - 3 + j] = N[j]
  })
  const poles: Vec3[][] = samples.map((row) => row.map((p) => [...p] as Vec3))
  const less = (i: number, j: number, f: number) => {
    poles[i].forEach((p, r) => {
      for (let c = 0; c < 3; c++) p[c] -= f * poles[j][r][c]
    })
  }
  for (let j = 0; j < n; j++) {
    for (let i = j + 1; i < Math.min(n, j + 4); i++) {
      if (A[i][j] === 0) continue
      const f = A[i][j] / A[j][j]
      for (let c = j; c < Math.min(n, j + 5); c++) A[i][c] -= f * A[j][c]
      less(i, j, f)
    }
  }
  for (let i = n - 1; i >= 0; i--) {
    for (let c = i + 1; c < Math.min(n, i + 5); c++) if (A[i][c] !== 0) less(i, c, A[i][c])
    for (const p of poles[i]) for (let c = 0; c < 3; c++) p[c] /= A[i][i]
  }
  return poles
}

/** The side of a strip from `a` to `b` as an edge to carry on in its turn,
 *  with the strip's face it bounds. Its handles join `held`. */
function sideOf(occt: OcctLike, strip: readonly number[], a: Vec3, b: Vec3, held: number[]): Rim | null {
  for (const s of strip) {
    const faces = occt.getSubShapes(s, 'face')
    held.push(...faces)
    for (const face of faces) {
      const edges = occt.getSubShapes(face, 'edge')
      held.push(...edges)
      for (const edge of edges) {
        const { first, last } = occt.curveParameters(edge)
        const ends = [first, last].map((t) => vec(occt.curvePointAtParam(edge, t)))
        const is = (p: Vec3, q: Vec3) => len(sub(p, q)) <= SAME_POINT
        if ((is(ends[0], a) && is(ends[1], b)) || (is(ends[0], b) && is(ends[1], a))) return rimOf(occt, edge, face)
      }
    }
  }
  return null
}
