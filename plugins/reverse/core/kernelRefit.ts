// SPDX-License-Identifier: AGPL-3.0-only
// A solid made again on surfaces that have moved — what Refit body needs of
// the kernel (refitBody.ts says which surfaces).
//
// Each face is cut anew: its surface laid out far past it, the lines its
// neighbours' surfaces cross it in laid on it, and of the pieces those cut
// it into the ones the face stood on kept. Two faces that meet are cut by
// the very same line, so what is sewn after meets edge to edge; and a face
// that does not come out, or an edge left open, names the face that broke.
//
// Rounds go before and come back after: each at its radius, on the edge the
// two faces it ran between meet in now.

import { orthoBasis } from '../../../src/core/fit/linalg'
import type { Vec3 } from '../../../src/core/types'
import { add, addScaled, cross, dot, len, normalize, scale, sub } from '../../../src/core/vec'
import type { ReKernel } from './kernel'
import { oddEdges } from './kernelEdges'
import { circleThrough, composeHistory, faceKindOf, vec, xyz } from './kernelMath'
import { HASH_BOUND, isTrap, KernelError, readFace } from './kernelOps'
import type { FaceHistory, RawEdge, Shape, Tracked } from './kernelTypes'
import { rectangleLoop } from './loops'
import type { OcctLike } from './occtTypes'
import { extendedPatch } from './patchExtend'
import { offSurface, type Surf, toldFrom } from './refitSurfaces'

/** Two faces whose normals lie nearer than this at their edge run on from
 *  one another. */
const SMOOTH_COS = Math.cos((1 * Math.PI) / 180)
/** A round goes less than this far about its axis: the end of a slot, half
 *  a turn between two walls, is a face of its own. */
const ROUND_TURN = (170 * Math.PI) / 180
/** An edge shorter than this is a flaw of the body, not one of its edges, and
 *  its two ends are one corner: a wall a micron out of the plane of the next,
 *  as many a STEP file has. mm. */
const MICRO_MM = 5e-3
/** The turns the seams of faces that go the whole way round are tried at. */
const SEAM_TURNS = [0, 0.61, 1.93]
/** What the new faces are sewn within, mm: the first that closes them. */
const SEW_MM = [1e-5, 1e-4, 1e-3]

/** A refit no solid came of: the faces it broke at, by their hashes on the
 *  body given. */
export class RefitBroke extends KernelError {
  /** Whether other seams may mend it (refaced). */
  seams = false
  /** Those faces as the body came (refitBody.ts), where they are known. */
  came: number[] | null = null
  constructor(message: string, readonly faces: readonly number[]) {
    super(message)
  }
}

/** A face's surface as numbers, with whether the material lies round it;
 *  null for one that is no plane, cylinder, cone or sphere. */
export function surfOf(occt: OcctLike, face: number): { surf: Surf; hollow: boolean } | null {
  const raw = readFace(occt, face)
  const { uMin, uMax, vMin, vMax } = occt.uvBounds(face)
  const um = (uMin + uMax) / 2
  const vm = (vMin + vMax) / 2
  const p = vec(occt.pointOnSurface(face, um, vm))
  const n = vec(occt.surfaceNormal(face, um, vm))
  if (raw.kind === 'plane') return { surf: { kind: 'plane', at: p, dir: normalize(n)! }, hollow: false }
  if (raw.kind === 'sphere' && raw.center && raw.radius) return { surf: { kind: 'sphere', at: raw.center, r: raw.radius }, hollow: dot(n, sub(p, raw.center)) < 0 }
  if ((raw.kind !== 'cylinder' && raw.kind !== 'cone') || !raw.center) return null
  const d = sub(p, raw.center)
  const radial = addScaled(d, raw.dir, -dot(d, raw.dir))
  const r = len(radial)
  const hollow = dot(n, radial) < 0
  if (raw.kind === 'cylinder') return { surf: { kind: 'cylinder', at: raw.center, dir: raw.dir, r: raw.radius ?? r }, hollow }
  // The way a cone opens: where another place up it lies further out.
  const [lo, hi] = [vMin, vMax].map((v) => {
    const w = sub(vec(occt.pointOnSurface(face, um, v)), raw.center!)
    const h = dot(w, raw.dir)
    return { h, r: len(addScaled(w, raw.dir, -h)) }
  })
  const slope = (hi.r - lo.r) / (hi.h - lo.h)
  if (!Number.isFinite(slope) || Math.abs(slope) < 1e-9) return null
  return { surf: { kind: 'cone', at: raw.center, dir: slope > 0 ? raw.dir : scale(raw.dir, -1), r, half: Math.atan(Math.abs(slope)) }, hollow }
}

/** A surface laid out as a sheet, far past a body about `middle` of size
 *  `reach`; a round one's seam where `seam` points from its axis. */
export function sheetOfSurf(occt: OcctLike, kernel: ReKernel, surf: Surf, middle: Vec3, reach: number, seam?: Vec3): Shape {
  const s = toldFrom(surf, middle)
  if (s.kind === 'plane') {
    const [u, v] = orthoBasis(s.dir)
    return kernel.face({ outer: rectangleLoop(addScaled(addScaled(s.at, u, -reach), v, -reach), u, v, 2 * reach, 2 * reach), holes: [] })
  }
  const turned = (profile: number, axis: Vec3): Shape => {
    try {
      const made = occt.revolve(profile, { point: xyz(s.at), direction: xyz(axis) }, 2 * Math.PI)
      const faces = occt.getSubShapes(made, 'face')
      if (faces.length !== 1) {
        for (const f of faces) occt.release(f)
        occt.release(made)
        throw new KernelError('a surface could not be laid out.')
      }
      if (faces[0] !== made) occt.release(made)
      return faces[0] as Shape
    } finally {
      occt.release(profile)
    }
  }
  if (s.kind === 'sphere') {
    // The poles a quarter turn from the seam, so a cap away from it has none.
    const out = normalize(seam ?? [1, 0, 0]) ?? [1, 0, 0]
    const [pole] = orthoBasis(out)
    return turned(occt.makeArcEdge(xyz(addScaled(s.at, pole, -s.r)), xyz(addScaled(s.at, out, s.r)), xyz(addScaled(s.at, pole, s.r))), pole)
  }
  const flat = seam ? normalize(addScaled(seam, s.dir, -dot(seam, s.dir))) : null
  const out = flat ?? orthoBasis(s.dir)[0]
  if (s.kind === 'cylinder') {
    const foot = addScaled(s.at, out, s.r)
    return turned(occt.makeLineEdge(xyz(addScaled(foot, s.dir, -reach)), xyz(addScaled(foot, s.dir, reach))), s.dir)
  }
  const t = Math.tan(s.half)
  // From just past its point, or as far down as the body goes.
  const lo = Math.max(-reach, (1e-4 - s.r) / t)
  const place = (h: number) => addScaled(addScaled(s.at, s.dir, h), out, s.r + h * t)
  return turned(occt.makeLineEdge(xyz(lo > -reach ? addScaled(s.at, s.dir, -s.r / t) : place(lo)), xyz(place(reach))), s.dir)
}

/** Points inside a face, spread over it, with the outward normal at each. */
export function insidePoints(occt: OcctLike, face: number, want: number): { p: Vec3; n: Vec3 }[] {
  const { uMin, uMax, vMin, vMax } = occt.uvBounds(face)
  // Steps of one length both ways, by the lengths of the box's middle lines.
  const run = (at: (t: number) => Vec3) => Array.from({ length: 8 }, (_, i) => len(sub(at((i + 1) / 8), at(i / 8)))).reduce((a, b) => a + b, 0)
  const lu = run((t) => vec(occt.pointOnSurface(face, uMin + t * (uMax - uMin), (vMin + vMax) / 2))) || 1e-9
  const lv = run((t) => vec(occt.pointOnSurface(face, (uMin + uMax) / 2, vMin + t * (vMax - vMin)))) || 1e-9
  let out: { p: Vec3; n: Vec3 }[] = []
  for (const more of [1, 4, 24]) {
    const step = Math.sqrt((lu * lv) / (want * more))
    const nu = Math.min(400, Math.max(3, Math.round(lu / step)))
    const nv = Math.min(400, Math.max(3, Math.round(lv / step)))
    out = []
    for (let i = 0; i < nu; i++)
      for (let j = 0; j < nv; j++) {
        const u = uMin + ((i + 0.5) / nu) * (uMax - uMin)
        const v = vMin + ((j + 0.5) / nv) * (vMax - vMin)
        if (occt.classifyPointOnFace(face, u, v) !== 'in') continue
        out.push({ p: vec(occt.pointOnSurface(face, u, v)), n: normalize(vec(occt.surfaceNormal(face, u, v))) ?? [0, 0, 1] })
      }
    if (out.length >= want / 3) break
  }
  return out
}

/** Whether a point's foot on a face's surface lies inside its edges. */
export function overFace(occt: OcctLike, face: number, p: Vec3): boolean {
  const { u, v } = occt.uvFromPoint(face, xyz(p))
  const kind = faceKindOf(occt.surfaceType(face))
  const turns = kind === 'plane' || kind === 'other' ? [0] : [0, 2 * Math.PI, -2 * Math.PI]
  return turns.some((du) => occt.classifyPointOnFace(face, u + du, v) === 'in') || (kind === 'torus' && turns.some((du) => turns.some((dv) => occt.classifyPointOnFace(face, u + du, v + dv) === 'in')))
}

/** How far a point lies off a straight stretch. */
export function offStretch(p: Vec3, a: Vec3, b: Vec3): number {
  const d = sub(b, a)
  const l = dot(d, d)
  const t = l > 0 ? Math.max(0, Math.min(1, dot(sub(p, a), d) / l)) : 0
  return len(sub(p, addScaled(a, d, t)))
}

const normalOn = (occt: OcctLike, face: number, p: Vec3): Vec3 => {
  const { u, v } = occt.uvFromPoint(face, xyz(p))
  return normalize(vec(occt.surfaceNormal(face, u, v))) ?? [0, 0, 1]
}

/** Where two faces of a solid meet: the edge, and whether they run on from
 *  one another there. */
interface Joint { edge: number; a: number; b: number; smooth: boolean; mid: Vec3 }

/** A solid's faces and joints read, their handles held until `release`. */
export interface Read {
  faces: Map<number, number>
  joints: Joint[]
  /** The places three faces or more meet in. */
  corners: { at: Vec3; faces: number[] }[]
  release: () => void
}

export function readSolid(occt: OcctLike, kernel: ReKernel, solid: Shape): Read {
  const faces = new Map<number, number>()
  const edges = new Map<number, number>()
  for (const f of occt.getSubShapes(solid, 'face')) faces.set(occt.hashCode(f, HASH_BOUND), f)
  for (const e of occt.getSubShapes(solid, 'edge')) edges.set(occt.hashCode(e, HASH_BOUND), e)
  const joints: Joint[] = []
  const ends: { at: Vec3; faces: Set<number> }[] = []
  for (const e of kernel.edges(solid, 0.05)) {
    for (const p of e.ends) {
      let end = ends.find((x) => len(sub(x.at, p)) < 1e-5)
      if (!end) ends.push((end = { at: p, faces: new Set() }))
      for (const h of e.faceHashes) end.faces.add(h)
    }
    const [a, b] = [...new Set(e.faceHashes)]
    const edge = edges.get(e.hash)
    // A seam, a pole.
    if (b === undefined || edge === undefined) continue
    const { first, last } = occt.curveParameters(edge)
    const smooth = [0.5, 0.21].every((t) => {
      const p = vec(occt.curvePointAtParam(edge, first + t * (last - first)))
      return dot(normalOn(occt, faces.get(a)!, p), normalOn(occt, faces.get(b)!, p)) > SMOOTH_COS
    })
    joints.push({ edge, a, b, smooth, mid: vec(occt.curvePointAtParam(edge, (first + last) / 2)) })
  }
  // The ends of an edge too short to be one are the same corner.
  const at = ends.map((_, i) => i)
  const root = (i: number): number => (at[i] === i ? i : root(at[i]))
  ends.forEach((x, i) => ends.slice(0, i).forEach((y, j) => {
    if (len(sub(x.at, y.at)) < MICRO_MM) at[root(i)] = root(j)
  }))
  const corners = ends.flatMap((x, i) => {
    if (at[i] !== i) return []
    const faces = new Set(ends.flatMap((y, j) => (root(j) === i ? [...y.faces] : [])))
    return faces.size > 2 ? [{ at: x.at, faces: [...faces] }] : []
  })
  return { faces, joints, corners, release: () => [...faces.values(), ...edges.values()].forEach((h) => occt.release(h)) }
}

/** A face told where to stand: `null` for the surface it is on. */
export type Moves = ReadonlyMap<number, Surf | null>

/** The line two surfaces that touch are held to meet in: a cylinder's along
 *  a plane, or — neither of them moved — where they met. */
interface Line {
  edges: number[]
  /** Which side of the line a point lies on, as the surface beyond it tells
   *  a point's side; null where it is told by the face as it stood. */
  side: { was: (p: Vec3) => number; now: (p: Vec3) => number } | null
  /** Where they met, and touch: a point beside it lies on the same side of
   *  the surface beyond whichever side of the line it is on, and only the
   *  face as it stood tells. */
  stood?: boolean
}

/** The faces a smooth joint between two surfaces can be kept over when one
 *  of them moves: a cylinder run along by a plane. */
export function holdsTangent(a: Surf | null, b: Surf | null): boolean {
  const [p, c] = a?.kind === 'plane' ? [a, b] : [b, a]
  return p?.kind === 'plane' && c?.kind === 'cylinder' && Math.abs(dot(p.dir, c.dir)) < 1e-4
}

/**
 * The solid with its faces on the surfaces told, each cut anew where its
 * neighbours' cross it. `most` is the furthest any point of a face was
 * moved, mm. A face left out of `moves` stays what it is, and one whose
 * neighbours all stay too is taken over as it is.
 */
export function refaced(occt: OcctLike, kernel: ReKernel, solid: Shape, moves: Moves, most: number): Tracked {
  let first: RefitBroke | null = null
  // Where two round faces cross at their seams, a hair apart once either
  // leans, the line between them has an end too short to close: tried again
  // with the seams turned off one another.
  for (const seamTurn of SEAM_TURNS) {
    try {
      return refacedOnce(occt, kernel, solid, moves, most, seamTurn)
    } catch (e) {
      if (!(e instanceof RefitBroke)) throw e
      first ??= e
      if (!e.seams) break
    }
  }
  throw first!
}

function refacedOnce(occt: OcctLike, kernel: ReKernel, solid: Shape, moves: Moves, most: number, seamTurn: number): Tracked {
  const read = readSolid(occt, kernel, solid)
  const held: number[] = []
  // Round faces cut anew, and freeform ones, which are too slow to try twice.
  let seams = 0
  let slow = false
  const keep = <T extends number>(h: T): T => {
    held.push(h)
    return h
  }
  try {
    const box = kernel.extent(solid)
    const middle = scale(add(box.min, box.max), 0.5)
    const reach = len(sub(box.max, box.min)) + 4 * most + 1
    const was = new Map([...read.faces].map(([h, f]) => [h, surfOf(occt, f)?.surf ?? null]))
    const now = (h: number): Surf | null => moves.get(h) ?? was.get(h) ?? null
    const moved = (h: number) => Boolean(moves.get(h))
    const beside = new Map<number, Joint[]>([...read.faces.keys()].map((h) => [h, []]))
    for (const j of read.joints) {
      beside.get(j.a)!.push(j)
      beside.get(j.b)!.push(j)
    }
    const across = (j: Joint, h: number) => (j.a === h ? j.b : j.a)
    const fresh = new Set([...read.faces.keys()].filter((h) => moved(h) || beside.get(h)!.some((j) => moved(across(j, h)))))

    const sheets = new Map<number, number>()
    const sheetFor = (h: number): number => {
      const had = sheets.get(h)
      if (had !== undefined) return had
      const face = read.faces.get(h)!
      const surf = now(h)
      let sheet: number
      if (surf) {
        const { uMin, uMax, vMin, vMax } = occt.uvBounds(face)
        const old = was.get(h)!
        const about = toldFrom(old, vec(occt.pointOnSurface(face, uMin, (vMin + vMax) / 2))).at
        const at = (t: number) => vec(occt.pointOnSurface(face, uMin + t * (uMax - uMin), (vMin + vMax) / 2))
        const whole = uMax - uMin > 2 * Math.PI - 1e-6
        // The seam where the face has its own, or well off a face that goes
        // less than the whole way round.
        const seam = surf.kind === 'plane' ? undefined : surf.kind === 'sphere' ? scale(insidePoints(occt, face, 60).reduce<Vec3>((m, x) => add(m, sub(x.p, surf.at)), [0, 0, 0]), -1) : whole ? seamAt(sub(at(0), about), surf.dir, seamTurn) : scale(sub(at(0.5), about), -1)
        if (whole && surf.kind !== 'plane') seams++
        sheet = keep(sheetOfSurf(occt, kernel, surf, middle, reach, seam && len(seam) > 1e-9 ? seam : undefined))
      } else {
        slow = true
        sheet = keep(carriedOn(occt, kernel, face, Math.max(0.2, 1.5 * most)))
      }
      sheets.set(h, sheet)
      return sheet
    }

    // One line for each two faces that meet, however many edges they meet
    // in, laid on both.
    const lines = new Map<string, Line>()
    const lineFor = (j: Joint): Line => {
      const oldEdge = j.smooth && !moved(j.a) && !moved(j.b)
      const key = `${Math.min(j.a, j.b)} ${Math.max(j.a, j.b)}${j.smooth ? ` ${oldEdge ? j.edge : 'smooth'}` : ''}`
      const had = lines.get(key)
      if (had) return had
      let line: Line
      if (oldEdge) {
        // One it runs into that moved away may stand past its end: carried
        // on straight as far as anything went.
        const { first, last } = occt.curveParameters(j.edge)
        const on = [first, last].flatMap((t, i) => {
          const p = vec(occt.curvePointAtParam(j.edge, t))
          const met = read.corners.find((c) => len(sub(c.at, p)) < MICRO_MM)
          const way = normalize(vec(occt.curveTangent(j.edge, t)))
          if (!met?.faces.some((h) => moved(h)) || !way) return []
          return [keep(occt.makeLineEdge(xyz(p), xyz(addScaled(p, way, (i === 0 ? -1 : 1) * (0.2 + 2 * most)))))]
        })
        line = { edges: [j.edge, ...on], side: null, stood: true }
      }
      else if (j.smooth) {
        const [sa, sb] = [now(j.a), now(j.b)]
        const [plane, tube] = sa?.kind === 'plane' ? [sa, sb] : [sb, sa]
        if (plane?.kind !== 'plane' || tube?.kind !== 'cylinder') throw new RefitBroke('two faces run on smoothly from one another in a way that is not kept when one of them moves.', [j.a, j.b])
        const foot = toldFrom(plane, tube.at).at
        const c = addScaled(foot, tube.dir, dot(sub(middle, foot), tube.dir))
        const beyond = (h: Surf | null, k: Surf | null) => {
          const [p, t] = h?.kind === 'plane' ? [h, k] : [k, h]
          const q = p as Extract<Surf, { kind: 'plane' }>
          const x = t as Extract<Surf, { kind: 'cylinder' }>
          const n = cross(x.dir, q.dir)
          return (at: Vec3) => dot(sub(at, x.at), n)
        }
        // An axis read the other way round turns the side with it.
        const [wa, wb] = [was.get(j.a) ?? null, was.get(j.b) ?? null]
        const old = (wa?.kind === 'plane' ? wb : wa) as Extract<Surf, { kind: 'cylinder' }>
        const turn = dot(old.dir, tube.dir) < 0 ? -1 : 1
        const side = beyond(sa, sb)
        line = { edges: [keep(occt.makeLineEdge(xyz(addScaled(c, tube.dir, -reach)), xyz(addScaled(c, tube.dir, reach))))], side: { was: beyond(wa, wb), now: (p) => turn * side(p) } }
      } else {
        const made = occt.section(sheetFor(j.a), sheetFor(j.b))
        try {
          line = { edges: occt.isNull(made) ? [] : occt.getSubShapes(made, 'edge').map(keep), side: null }
        } finally {
          occt.release(made)
        }
        // Two of one plane now, over an edge too short to be one.
        if (line.edges.length === 0 && occt.curveLength(j.edge) >= MICRO_MM) throw new RefitBroke('two faces that met do not meet any more.', [j.a, j.b])
      }
      lines.set(key, line)
      return line
    }

    // ---- each face cut anew ----
    const cut = new Map<number, number[]>()
    for (const h of read.faces.keys()) {
      const face = read.faces.get(h)!
      if (!fresh.has(h)) {
        cut.set(h, [face])
        continue
      }
      const own = beside.get(h)!
      const laid = [...new Set(own.flatMap((j) => lineFor(j).edges))]
      const sheet = sheetFor(h)
      if (laid.length === 0) {
        // Nothing beside it: a ball's skin, which no sewing makes a solid.
        const ball = read.faces.size === 1 ? now(h) : null
        if (ball?.kind === 'sphere') {
          const [a, b]: [Vec3, Vec3] = [addScaled(ball.at, [0, 0, 1], -ball.r), addScaled(ball.at, [0, 0, 1], ball.r)]
          const half = kernel.face({ outer: [{ kind: 'arc', a, m: addScaled(ball.at, [1, 0, 0], ball.r), b }, { kind: 'line', a: b, b: a }], holes: [] })
          try {
            const shape = kernel.revolve(half, ball.at, [0, 0, 1], 2 * Math.PI)
            return { shape, history: new Map([[h, kernel.faceHashes(shape)]]) }
          } finally {
            kernel.release(half)
          }
        }
        cut.set(h, [sheet])
        continue
      }
      // A freeform face is cut by the surfaces beside it, not by the lines:
      // the kernel takes a minute to find a freeform line on its own surface.
      const cutters = now(h) ? laid : [...new Set(own.flatMap((j) => (lineFor(j).side === null && !lineFor(j).edges.includes(j.edge) ? [sheetFor(across(j, h))] : lineFor(j).edges)))]
      const split = occt.split(sheet, cutters)
      const pieces = occt.getSubShapes(split, 'face').map(keep)
      occt.release(split)
      const rims = own.map((j) => rimOf(occt, face, j, lineFor(j), was.get(across(j, h)) ?? null, now(across(j, h))))
      const within = 3 * most + 1e-6 + Math.max(0, ...rims.map((r) => r.bow))
      const lies = besideRims(occt, face, rims, within)
      const mine = pieces.filter((piece) => {
        const at = insidePoints(occt, piece, 60)
        let inside = 0
        for (const { p } of at) if (lies(p)) inside++
        return at.length > 0 && inside * 2 > at.length
      })
      if (mine.length === 0) throw new RefitBroke('nothing is left of a face between its neighbours where they stand now.', [h])
      cut.set(h, mine.length === 1 ? mine : asOne(occt, mine).map(keep))
    }

    // ---- and sewn ----
    const all = [...cut.values()].flat()
    let made: Shape | null = null
    for (const tolerance of SEW_MM) {
      made = kernel.sewTrimSolid(all as Shape[], tolerance)
      if (made !== null) break
    }
    if (made === null) throw broken(occt, kernel, cut)
    return { shape: made, history: wentInto(occt, kernel, cut, solid, made) }
  } catch (e) {
    if (e instanceof RefitBroke) e.seams = seams > 1 && !slow
    throw e
  } finally {
    for (const h of held) occt.release(h)
    read.release()
  }
}

/** A way out from an axis turned about it. */
const seamAt = (out: Vec3, axis: Vec3, by: number): Vec3 => (by === 0 ? out : add(scale(out, Math.cos(by)), scale(cross(axis, out), Math.sin(by))))

/** Pieces of one surface that lie side by side as one face, or as few as
 *  they come to. */
export function asOne(occt: OcctLike, pieces: readonly number[]): number[] {
  const sewn = occt.sew([...pieces], 1e-6)
  const one = occt.unifySameDomain(sewn)
  const faces = occt.getSubShapes(one, 'face')
  occt.release(sewn)
  if (!faces.includes(one)) occt.release(one)
  return faces
}

/** A freeform face carried on past its edges as it bends there, or straight,
 *  or — where it cannot be — as it is. */
function carriedOn(occt: OcctLike, kernel: ReKernel, face: number, by: number): number {
  if (occt.surfaceType(face) === 'torus') {
    const whole = torusSheet(occt, face)
    if (whole !== null) return whole
  }
  const { bspline } = occt.surfaceData(face)
  if (bspline) {
    try {
      const wide = occt.nurbsSurface(extendedPatch(bspline, by))
      if (occt.isValid(wide)) return wide
      occt.release(wide)
    } catch (e) {
      if (isTrap(e)) throw e
    }
  }
  const own = occt.copy(face) as Shape
  const open = oddEdges(occt, own).edges.filter((e) => e.kind === 'free').map((e) => e.hash)
  if (open.length === 0) return own
  for (const way of ['curved', 'straight'] as const) {
    try {
      const { shape } = kernel.extendTracked(own, open, by, way, 1e-3)
      occt.release(own)
      return shape
    } catch (e) {
      if (isTrap(e)) throw e
    }
  }
  return own
}

/** An edge of a face as it stood: places along it, how far it bows off the
 *  straight between them, and whether a point lies on the face's side of
 *  what is beyond it — as that stands now, and as it stood. */
interface Rim {
  places: Vec3[]
  bow: number
  inside: ((p: Vec3) => boolean) | null
  stood: ((p: Vec3) => boolean) | null
}

/** Whether a point of a face's surface lies in the face as it stands now:
 *  within `within` of an edge by the side of what is beyond that, and away
 *  from any by whether the face was there. Near a corner the edges that meet
 *  in it are asked together: a point just past the end of the one is on its
 *  right side still, and outside the other. */
function besideRims(occt: OcctLike, face: number, rims: readonly Rim[], within: number): (p: Vec3) => boolean {
  const last = (r: Rim) => r.places[r.places.length - 1]
  /** Whether the face turns inwards at a corner, so that the right side of
   *  one of its edges is enough. */
  const inward = new Map<string, boolean>()
  const turnsIn = (at: Vec3, own: readonly Rim[]): boolean => {
    const key = at.map((x) => x.toFixed(4)).join(' ')
    const had = inward.get(key)
    if (had !== undefined) return had
    const [u, v] = orthoBasis(normalOn(occt, face, at))
    const by = Math.min(0.05, ...own.map((r) => r.places.slice(1).reduce((n, x, i) => n + len(sub(x, r.places[i])), 0)).filter((x) => x > MICRO_MM).map((x) => 0.05 * x))
    let odd = 0
    for (let i = 0; i < 24; i++) {
      const a = ((i + 0.5) / 24) * 2 * Math.PI
      const q = vec(occt.projectPointOnFace(face, xyz(addScaled(addScaled(at, u, by * Math.cos(a)), v, by * Math.sin(a)))))
      if (len(sub(q, at)) > 0.5 * by && overFace(occt, face, q) && !own.every((r) => !r.stood || r.stood(q))) odd++
    }
    inward.set(key, odd > 2)
    return odd > 2
  }
  return (p) => {
    let near: Rim | null = null
    let best = Infinity
    for (const r of rims) {
      const d = Math.min(...r.places.slice(1).map((x, i) => offStretch(p, r.places[i], x)))
      if (d < best) [best, near] = [d, r]
    }
    if (!near || !(best <= within)) return overFace(occt, face, p)
    const at = len(sub(near.places[0], p)) < len(sub(last(near), p)) ? near.places[0] : last(near)
    const past = len(sub(at, p))
    const own = past <= within ? rims.filter((r) => r === near || Math.min(len(sub(r.places[0], at)), len(sub(last(r), at))) < MICRO_MM) : [near]
    const said = own.flatMap((r) => (r.inside ? [r.inside(p)] : r === near && best < past - 1e-6 ? [overFace(occt, face, p)] : []))
    if (said.length === 0) return overFace(occt, face, p)
    return said.every((x) => x === said[0]) ? said[0] : turnsIn(at, own)
  }
}

function rimOf(occt: OcctLike, face: number, j: Joint, line: Line, was: Surf | null, now: Surf | null): Rim {
  const { first, last } = occt.curveParameters(j.edge)
  const COUNT = 48
  const places = Array.from({ length: COUNT + 1 }, (_, i) => vec(occt.curvePointAtParam(j.edge, first + (i / COUNT) * (last - first))))
  const bow = Math.max(...places.slice(1).map((p, i) => offStretch(vec(occt.curvePointAtParam(j.edge, first + ((i + 0.5) / COUNT) * (last - first))), places[i], p)))
  const read = line.stood ? null : line.side ?? (was && now ? { was: (p: Vec3) => offSurface(was, p), now: (p: Vec3) => offSurface(now, p) } : null)
  let sign = 0
  if (read) {
    // Which side the face lies on: a step off the edge into it.
    const length = occt.curveLength(j.edge)
    for (const t of [0.5, 0.31, 0.73, 0.12]) {
      const at = first + t * (last - first)
      const p = vec(occt.curvePointAtParam(j.edge, at))
      const off = normalize(cross(normalOn(occt, face, p), normalize(vec(occt.curveTangent(j.edge, at))) ?? [0, 0, 1]))
      if (!off) continue
      for (const by of [1e-2, 1e-3, 1e-1]) {
        const d = Math.min(0.5, Math.max(1e-4, by * length))
        const [plus, minus] = [d, -d].map((x) => vec(occt.projectPointOnFace(face, xyz(addScaled(p, off, x)))))
        const [a, b] = [overFace(occt, face, plus), overFace(occt, face, minus)]
        if (a === b) continue
        const value = read.was(a ? plus : minus)
        if (Math.abs(value) > 1e-9) sign = Math.sign(value)
        break
      }
      if (sign !== 0) break
    }
  }
  const inside = sign === 0 ? null : (p: Vec3) => sign * read!.now(p) > 0
  const stood = sign === 0 ? null : (p: Vec3) => sign * read!.was(p) > 0
  return { places, bow, inside, stood }
}

/** Which face each came to: the one of the solid a point inside it lies on. */
function wentInto(occt: OcctLike, kernel: ReKernel, cut: ReadonlyMap<number, readonly number[]>, before: Shape, after: Shape): FaceHistory {
  const history: FaceHistory = new Map()
  const old = new Set(kernel.faceHashes(before))
  const kept = new Set(kernel.faceHashes(after))
  for (const [h, pieces] of cut) {
    if (kept.has(h) && old.has(h) && pieces.length === 1) continue
    const to = new Set<number>()
    for (const piece of pieces) {
      const inner = insidePoints(occt, piece, 30)
      const p = inner[inner.length >> 1]?.p
      if (p) for (const f of kernel.facesAt(after, p, 1e-4)) to.add(f)
    }
    if (to.size > 0) history.set(h, [...to])
  }
  return history
}

/** Why the faces did not close: the ones an edge stays open beside. */
function broken(occt: OcctLike, kernel: ReKernel, cut: ReadonlyMap<number, readonly number[]>): RefitBroke {
  const faces = new Set<number>()
  let at: Vec3 | null = null
  try {
    const sewn = occt.sew([...cut.values()].flat(), SEW_MM[SEW_MM.length - 1]) as Shape
    try {
      const { edges } = oddEdges(occt, sewn, { limit: 40 })
      for (const e of edges.filter((x) => x.kind === 'free' || x.kind === 'nonManifold')) {
        at ??= e.at
        const v = occt.makeVertex(e.at[0], e.at[1], e.at[2])
        for (const [h, pieces] of cut) if (pieces.some((p) => occt.distanceBetween(v, p) < 1e-3)) faces.add(h)
        occt.release(v)
      }
    } finally {
      occt.release(sewn)
    }
  } catch (e) {
    if (isTrap(e) || kernel.trapped !== null) throw e
  }
  return new RefitBroke(at ? `the faces do not close where they stand now: an edge stays open at (${(at as Vec3).map((x) => x.toFixed(2)).join(', ')}).` : 'the faces do not make a valid closed solid where they stand now.', [...faces])
}

// ---- rounds ----------------------------------------------------------------------

/** A round of a solid: between which faces it runs, at what radius. */
export interface Round {
  hash: number
  kind: 'cylinder' | 'torus' | 'corner'
  radius: number
  /** The faces it runs along between: none for a corner's patch. */
  between: number[]
  /** A point on it. */
  at: Vec3
}

/** The whole of the torus a face lies on. */
export function torusSheet(occt: OcctLike, face: number): Shape | null {
  const tube = tubeOf(occt, face)
  if (!tube) return null
  const out = orthoBasis(tube.dir)[0]
  const ring = occt.makeCircleEdge(xyz(addScaled(tube.at, out, tube.major)), xyz(cross(tube.dir, out)), tube.r)
  try {
    return loneFace(occt, occt.revolve(ring, { point: xyz(tube.at), direction: xyz(tube.dir) }, 2 * Math.PI))
  } finally {
    occt.release(ring)
  }
}

/** The one face of what the kernel made; what it made where it is several. */
export function loneFace(occt: OcctLike, made: number): Shape {
  const faces = occt.getSubShapes(made, 'face')
  if (faces.length !== 1) {
    for (const f of faces) occt.release(f)
    return made as Shape
  }
  if (faces[0] !== made) occt.release(made)
  return faces[0] as Shape
}

/** A torus face's tube: its radius, and the circle its middle runs on. */
export function tubeOf(occt: OcctLike, face: number): { r: number; at: Vec3; dir: Vec3; major: number } | null {
  const { uMin, uMax, vMin, vMax } = occt.uvBounds(face)
  const ring = (u: number) => {
    const [a, b, c] = [0.05, 0.5, 0.95].map((t) => vec(occt.pointOnSurface(face, u, vMin + t * (vMax - vMin))))
    return circleThrough(a, b, c)
  }
  const [a, b, c] = [0.05, 0.4, 0.8].map((t) => ring(uMin + t * (uMax - uMin)))
  if (!a || !b || !c) return null
  const spine = circleThrough(a.center, b.center, c.center)
  return spine && { r: a.radius, at: spine.center, dir: spine.axis, major: spine.radius }
}

/** The rounds of a solid: the cylinders and tori that go part of the way
 *  round and run on smoothly from a face at either side, and the patches at
 *  the corners between them. */
export function roundsOf(occt: OcctLike, read: Read): Round[] {
  const rounds: Round[] = []
  const beside = (h: number) => read.joints.filter((j) => j.a === h || j.b === h)
  const pointOn = (face: number): Vec3 => {
    const { uMin, uMax, vMin, vMax } = occt.uvBounds(face)
    return vec(occt.pointOnSurface(face, (uMin + uMax) / 2, (vMin + vMax) / 2))
  }
  for (const [h, face] of read.faces) {
    const kind = faceKindOf(occt.surfaceType(face))
    const { uMin, uMax, vMin, vMax } = occt.uvBounds(face)
    if (kind === 'cylinder' && uMax - uMin < ROUND_TURN) {
      const surf = surfOf(occt, face)?.surf
      if (surf?.kind !== 'cylinder') continue
      const long = beside(h).filter((j) => occt.curveType(j.edge) === 'line')
      const sides = [...new Set(long.map((j) => (j.a === h ? j.b : j.a)))]
      if (long.length >= 2 && long.every((j) => j.smooth) && sides.length === 2) rounds.push({ hash: h, kind, radius: surf.r, between: sides, at: pointOn(face) })
    } else if (kind === 'torus' && vMax - vMin < ROUND_TURN) {
      const tube = tubeOf(occt, face)
      if (!tube) continue
      // Its long sides run round its axis; its ends round the tube.
      const long = beside(h).filter((j) => {
        const { first, last } = occt.curveParameters(j.edge)
        const heights = [0.1, 0.5, 0.9].map((t) => dot(sub(vec(occt.curvePointAtParam(j.edge, first + t * (last - first))), tube.at), tube.dir))
        return Math.max(...heights) - Math.min(...heights) < 1e-4 * Math.max(1, tube.r) + 1e-6
      })
      const sides = [...new Set(long.map((j) => (j.a === h ? j.b : j.a)))]
      if (long.length >= 2 && long.every((j) => j.smooth) && sides.length === 2) rounds.push({ hash: h, kind, radius: tube.r, between: sides, at: pointOn(face) })
    }
  }
  // A ball or a freeform patch with rounds alone round it, smoothly.
  for (let more = true; more; ) {
    more = false
    const known = new Set(rounds.map((r) => r.hash))
    for (const [h, face] of read.faces) {
      if (known.has(h)) continue
      const kind = faceKindOf(occt.surfaceType(face))
      if (kind === 'plane' || kind === 'cylinder' || kind === 'cone') continue
      const own = beside(h)
      const smooth = own.filter((j) => j.smooth)
      const met = smooth.filter((j) => known.has(j.a === h ? j.b : j.a))
      if (own.length >= 3 && smooth.length === own.length && met.length >= Math.max(2, own.length - 1)) {
        rounds.push({ hash: h, kind: 'corner', radius: 0, between: [], at: pointOn(face) })
        more = true
      }
    }
  }
  return rounds
}

/** Rounds that run on from one another, together. */
export function togetherOf(rounds: readonly Round[], read: Read): Round[][] {
  const left = new Set(rounds)
  const out: Round[][] = []
  while (left.size > 0) {
    const group = [left.values().next().value!]
    left.delete(group[0])
    for (let i = 0; i < group.length; i++)
      for (const r of left)
        if (read.joints.some((j) => (j.a === r.hash && j.b === group[i].hash) || (j.b === r.hash && j.a === group[i].hash))) {
          group.push(r)
          left.delete(r)
        }
    out.push(group)
  }
  return out
}

/** What a round is called where it does not go back. */
export type NamedRound = (round: Round) => string

/**
 * The rounds of a body put back on it, moved: each on the edge its two faces
 * meet in now, all of one kind and radius that run on from one another in
 * one go. A round that runs along another — the top edge of a box whose
 * corners are rounded — goes on after it.
 */
export function roundedAgain(occt: OcctLike, kernel: ReKernel, sharp: Shape, rounds: readonly Round[], now: (hash: number) => number[], most: number, named: NamedRound): Tracked & { faces: Map<number, number[]> } {
  const byHash = new Map(rounds.map((r) => [r.hash, r]))
  const level = new Map<number, number>()
  const levelOf = (r: Round, seen: ReadonlySet<number> = new Set()): number => {
    const had = level.get(r.hash)
    if (had !== undefined) return had
    if (seen.has(r.hash)) return 0
    const under = r.between.flatMap((h) => (byHash.has(h) ? [levelOf(byHash.get(h)!, new Set([...seen, r.hash])) + 1] : []))
    const at = Math.max(0, ...under)
    level.set(r.hash, at)
    return at
  }
  for (const r of rounds) levelOf(r)
  // One that runs on into a later one of its radius goes with it: the
  // straight stretches of a rim whose corners are rounds already.
  const real = rounds.filter((r) => r.kind !== 'corner')
  for (let more = true; more; ) {
    more = false
    for (const a of real)
      for (const b of real) {
        if (a === b || Math.abs(a.radius - b.radius) > 1e-4 || level.get(a.hash)! >= level.get(b.hash)!) continue
        const shared = a.between.some((h) => b.between.includes(h))
        const other = b.between.find((h) => byHash.has(h))
        // It ends on the round the later one runs along.
        const corner = other !== undefined && byHash.get(other)!.between.some((h) => a.between.includes(h))
        if (shared && corner) {
          level.set(a.hash, level.get(b.hash)!)
          more = true
        }
      }
  }
  let shape = sharp
  let history: FaceHistory = new Map()
  const faces = new Map<number, number[]>()
  const standing = (h: number): number[] => {
    const at = byHash.has(h) ? (faces.get(h) ?? []) : now(h).flatMap((x) => history.get(x) ?? [x])
    return at
  }
  /** The new faces, each to the round it stands for: the nearest. */
  const standsFor = (own: readonly Round[], fresh: readonly number[]) => {
    const handles = occt.getSubShapes(shape, 'face')
    try {
      const placed = handles.map((f) => ({ f, h: occt.hashCode(f, HASH_BOUND) })).filter((x) => fresh.includes(x.h))
      for (const r of own) {
        const v = occt.makeVertex(r.at[0], r.at[1], r.at[2])
        const best = placed.map((x) => ({ h: x.h, d: occt.distanceBetween(v, x.f) })).sort((x, y) => x.d - y.d)[0]
        occt.release(v)
        if (best && best.d < 3 * r.radius + 4 * most) faces.set(r.hash, [best.h])
      }
    } finally {
      for (const f of handles) occt.release(f)
    }
  }
  try {
    for (const at of [...new Set(level.values())].sort((a, b) => a - b)) {
      const own = real.filter((r) => level.get(r.hash) === at)
      const edges: RawEdge[] = kernel.edges(shape, 0.02)
      const picks = new Map<number, { hash: number; radius: number }>()
      for (const r of own) {
        const [a, b] = r.between.map(standing)
        const found = edges.filter((e) => new Set(e.faceHashes).size === 2 && ((a.includes(e.faceHashes[0]) && b.includes(e.faceHashes[1])) || (a.includes(e.faceHashes[1]) && b.includes(e.faceHashes[0]))))
        const off = (e: RawEdge) => Math.min(...Array.from({ length: e.polyline.length / 3 - 1 }, (_, i) => offStretch(r.at, [e.polyline[3 * i], e.polyline[3 * i + 1], e.polyline[3 * i + 2]], [e.polyline[3 * i + 3], e.polyline[3 * i + 4], e.polyline[3 * i + 5]])))
        const near = found.map((e) => ({ e, d: off(e) })).sort((x, y) => x.d - y.d)[0]
        if (!near || near.d > 3 * r.radius + 4 * most) throw new RefitBroke(`${named(r)} has no edge to go back on: the faces it ran between do not meet there any more.`, [r.hash])
        picks.set(near.e.hash, { hash: near.e.hash, radius: r.radius })
      }
      if (picks.size === 0) continue
      let made: Tracked
      try {
        made = kernel.filletRadii(shape, [...picks.values()])
        if (!kernel.isClosedSolid(made.shape)) {
          kernel.release(made.shape)
          throw new KernelError('the kernel left no closed solid.')
        }
      } catch (e) {
        if (isTrap(e) || kernel.trapped !== null) throw e
        // Which one, by trying each alone.
        const bad = own.find((r) => {
          const [a, b] = r.between.map(standing)
          const e2 = edges.find((x) => picks.has(x.hash) && ((a.includes(x.faceHashes[0]) && b.includes(x.faceHashes[1])) || (a.includes(x.faceHashes[1]) && b.includes(x.faceHashes[0]))))
          if (!e2) return true
          try {
            const one = kernel.filletRadii(shape, [{ hash: e2.hash, radius: r.radius }])
            const ok = kernel.isClosedSolid(one.shape)
            kernel.release(one.shape)
            return !ok
          } catch (x) {
            if (isTrap(x) || kernel.trapped !== null) throw x
            return true
          }
        })
        const r = bad ?? own[0]
        throw new RefitBroke(`${named(r)} does not go back on where its faces stand now (${e instanceof Error ? e.message.replace(/\.$/, '') : String(e)}).`, own.length === 1 || bad ? [r.hash] : own.map((x) => x.hash))
      }
      const before = new Set(kernel.faceHashes(shape))
      const carried = new Set([...made.history.values()].flat())
      if (shape !== sharp) kernel.release(shape)
      shape = made.shape
      history = composeHistory(history, made.history)
      for (const [h, list] of faces) faces.set(h, list.flatMap((x) => made.history.get(x) ?? [x]))
      standsFor(own, kernel.faceHashes(shape).filter((h) => !before.has(h) && !carried.has(h)))
    }
    // What is left of the new faces is the corners'.
    const known = new Set([...kernel.faceHashes(sharp), ...[...history.values()].flat(), ...[...faces.values()].flat()])
    standsFor(rounds.filter((r) => r.kind === 'corner'), kernel.faceHashes(shape).filter((h) => !known.has(h)))
    return { shape, history, faces }
  } catch (e) {
    if (shape !== sharp) kernel.release(shape)
    throw e
  }
}
