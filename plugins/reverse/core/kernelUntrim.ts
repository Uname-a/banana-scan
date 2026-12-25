// SPDX-License-Identifier: AGPL-3.0-only
// A face of a body as a surface of its own without the edges it is cut by —
// ReKernel's untrimFace (kernel.ts): the whole of its surface, or the face
// with some of its boundaries taken off and the rest kept.
//
// A fitted or freeform surface, a ball and a torus have an end of their own,
// and whole is that. A plane, a cylinder and a cone go on for ever: whole is
// the box round the face — a cylinder's and a cone's the whole way round —
// carried on a distance past it.
//
// With edges given, a hole among them is closed over, the surface as it runs
// there; the outer boundary, all of it, is taken off and the holes kept; and
// of a part of the outer boundary the sheet is carried on past it.

import { orthoBasis } from '../../../src/core/fit/linalg'
import type { Vec3 } from '../../../src/core/types'
import { add, addScaled, cross, dot, len, normalize, scale, sub } from '../../../src/core/vec'
import type { ReKernel } from './kernel'
import { faceKindOf, vec, xyz } from './kernelMath'
import { KernelError, withSubShapes } from './kernelOps'
import { insidePoints, loneFace, offStretch, overFace, sheetOfSurf, surfOf, torusSheet } from './kernelRefit'
import type { RawEdge, Shape } from './kernelTypes'
import { rectangleLoop } from './loops'
import type { OcctLike } from './occtTypes'
import { extendedPatch } from './patchExtend'
import { toldFrom } from './refitSurfaces'
import type { FaceKind } from './topo'

/** How far a surface with no end is carried past its face, unless asked:
 *  this share of the face's longest side. */
const CARRY_SHARE = 0.1
const SEW_MM = 1e-4
/** A cone is carried to this near its point, mm of radius. */
const NEAR_POINT = 1e-3

export interface Untrimmed {
  shape: Shape
  kind: FaceKind
  area: number
  /** The face's own area before. */
  from: number
  /** The holes closed over, and whether the outer boundary went: all of it,
   *  or the edges of it carried on past. */
  holes: number
  outer: 'all' | 'part' | 'kept'
  /** How far it was carried on past the face, mm; absent for a surface with
   *  an end of its own, or one that kept its outer boundary. */
  by?: number
  /** A cone carried to its point, not as far as asked. */
  toPoint?: boolean
}

/** A face's edges in the closed boundaries they make. */
function boundariesOf(edges: readonly RawEdge[]): RawEdge[][] {
  const left = new Set(edges)
  const out: RawEdge[][] = []
  while (left.size > 0) {
    const loop = [left.values().next().value!]
    left.delete(loop[0])
    for (let i = 0; i < loop.length; i++)
      for (const e of left)
        if (loop[i].ends.some((p) => e.ends.some((q) => len(sub(p, q)) < 1e-4))) {
          loop.push(e)
          left.delete(e)
        }
    out.push(loop)
  }
  return out
}

const pointsOf = (e: RawEdge): Vec3[] => {
  const p = e.path ?? e.polyline
  return Array.from({ length: p.length / 3 }, (_, i): Vec3 => [p[3 * i], p[3 * i + 1], p[3 * i + 2]])
}

/** The least box round points in a plane, along one of the outline's
 *  straight sides where it has any. */
function leastBox(points: readonly Vec3[], n: Vec3, ways: readonly Vec3[]): { u: Vec3; v: Vec3; lo: [number, number]; hi: [number, number] } {
  const tried = ways.length > 0 ? ways : [orthoBasis(n)[0]]
  let best: { u: Vec3; v: Vec3; lo: [number, number]; hi: [number, number] } | null = null
  let least = Infinity
  for (const way of tried) {
    const u = normalize(addScaled(way, n, -dot(way, n)))
    if (!u) continue
    const v = cross(n, u)
    const lo: [number, number] = [Infinity, Infinity]
    const hi: [number, number] = [-Infinity, -Infinity]
    for (const p of points) {
      const at = [dot(p, u), dot(p, v)]
      for (let k = 0; k < 2; k++) {
        lo[k] = Math.min(lo[k], at[k])
        hi[k] = Math.max(hi[k], at[k])
      }
    }
    const area = (hi[0] - lo[0]) * (hi[1] - lo[1])
    if (area < least * (1 - 1e-9)) [best, least] = [{ u, v, lo, hi }, area]
  }
  return best!
}

/** The whole of a face's surface; `by` null for the usual distance past the
 *  face of one with no end. `wide` lays it out far past, to be cut back. */
function wholeSurface(occt: OcctLike, kernel: ReKernel, face: number, outline: readonly RawEdge[], by: number | null, wide = false): { shape: Shape; by?: number; toPoint?: boolean } {
  const kind = faceKindOf(occt.surfaceType(face))
  const { uMin, vMin, vMax } = occt.uvBounds(face)
  const points = outline.flatMap(pointsOf)
  if (kind === 'plane') {
    const at = vec(occt.pointOnSurface(face, uMin, vMin))
    const n = normalize(vec(occt.surfaceNormal(face, uMin, vMin)))!
    const box = leastBox(points, n, outline.filter((e) => e.kind === 'line').map((e) => e.dir))
    const [w, h] = [box.hi[0] - box.lo[0], box.hi[1] - box.lo[1]]
    const past = wide ? w + h : (by ?? CARRY_SHARE * Math.max(w, h))
    const corner = add(scale(n, dot(at, n)), add(scale(box.u, box.lo[0] - past), scale(box.v, box.lo[1] - past)))
    return { shape: kernel.face({ outer: rectangleLoop(corner, box.u, box.v, w + 2 * past, h + 2 * past), holes: [] }), by: past }
  }
  const of = surfOf(occt, face)
  if (of && (of.surf.kind === 'cylinder' || of.surf.kind === 'cone')) {
    const s = of.surf
    const heights = [vMin, vMax].map((v) => dot(sub(vec(occt.pointOnSurface(face, uMin, v)), s.at), s.dir))
    const [lo, hi] = [Math.min(...heights), Math.max(...heights)]
    const start = vec(occt.pointOnSurface(face, uMin, (vMin + vMax) / 2))
    const out = normalize(sub(start, toldFrom(s, start).at))!
    const slope = s.kind === 'cone' ? Math.tan(s.half) : 0
    const past = wide ? 2 * (hi - lo) + s.r : (by ?? CARRY_SHARE * Math.max(hi - lo, 2 * s.r))
    // A cone's distance is along its side, as its edge would be carried on.
    const up = s.kind === 'cone' ? past * Math.cos(s.half) : past
    const point = slope > 0 ? (NEAR_POINT - s.r) / slope : -Infinity
    const from = Math.max(lo - up, point)
    const place = (h: number) => xyz(addScaled(addScaled(s.at, s.dir, h), out, s.r + h * slope))
    const line = occt.makeLineEdge(place(from), place(hi + up))
    try {
      const made = occt.revolve(line, { point: xyz(s.at), direction: xyz(s.dir) }, 2 * Math.PI)
      return { shape: loneFace(occt, made), by: past, ...(from > lo - up ? { toPoint: true } : {}) }
    } finally {
      occt.release(line)
    }
  }
  if (of?.surf.kind === 'sphere') return { shape: sheetOfSurf(occt, kernel, of.surf, of.surf.at, of.surf.r, sub(vec(occt.pointOnSurface(face, uMin, (vMin + vMax) / 2)), of.surf.at)) }
  if (kind === 'torus') {
    const shape = torusSheet(occt, face)
    if (shape === null) throw new KernelError('the torus could not be read.')
    return { shape }
  }
  const data = occt.surfaceData(face)
  if (!data.bspline) throw new KernelError('the face’s surface has no form the whole of it can be laid out by.')
  if (/^(bspline|bezier)$/.test(occt.surfaceType(face)) && !wide && !(by !== null && by > 0)) return { shape: occt.nurbsSurface(data.bspline) as Shape }
  // One swept along a line or offset from another is told as far as the
  // face goes, and carried on from there; so is one to be cut back.
  const box = occt.getBoundingBox(face)
  const long = Math.max(box.xmax - box.xmin, box.ymax - box.ymin, box.zmax - box.zmin)
  const past = wide ? CARRY_SHARE * long : (by ?? CARRY_SHARE * long)
  return { shape: occt.nurbsSurface(past > 0 ? extendedPatch(data.bspline, past) : data.bspline) as Shape, by: past }
}

/** ReKernel.untrimFace (kernel.ts), whose comment says what it does. */
export function untrimFace(occt: OcctLike, kernel: ReKernel, body: Shape, faceHash: number, drop: readonly number[], by: number | null): Untrimmed {
  const all = kernel.edges(body, 0.02).filter((e) => e.faceHashes.includes(faceHash))
  // A seam is no boundary: the face lies on both its sides.
  const open = new Set(kernel.oddEdges(body).edges.filter((o) => o.kind === 'free').map((o) => o.hash))
  const own = all.filter((e) => new Set(e.faceHashes).size > 1 || open.has(e.hash))
  const stray = drop.filter((h) => !own.some((e) => e.hash === h))
  if (stray.length > 0) throw new KernelError(`${stray.length === 1 ? 'an edge given is' : `${stray.length} of the edges given are`} not on the face’s boundary.`)
  return withSubShapes(occt, body, 'face', [faceHash], ([face]) => {
    const from = occt.getSurfaceArea(face)
    const kind = faceKindOf(occt.surfaceType(face))
    const checked = (made: Omit<Untrimmed, 'area' | 'from' | 'kind'>): Untrimmed => {
      if (!kernel.isSurface(made.shape)) {
        kernel.release(made.shape)
        throw new KernelError('what was laid out does not pass the kernel’s own check.')
      }
      const area = kernel.surfaceArea(made.shape)
      if (!(area > from * (1 - 1e-6))) {
        kernel.release(made.shape)
        throw new KernelError('the surface without its boundary came out smaller than the face.')
      }
      return { ...made, kind, area, from }
    }
    const loops = boundariesOf(own)
    const outer = outerOf(occt, face, kind, loops)
    if (drop.length === 0) {
      const { shape, ...how } = wholeSurface(occt, kernel, face, own, by)
      return checked({ shape, ...how, holes: loops.length - outer.length, outer: 'all' })
    }
    const off = new Set(drop)
    const holes = loops.filter((l) => !outer.includes(l) && l.some((e) => off.has(e.hash)))
    const rim = outer.flat()
    const rimOff = rim.filter((e) => off.has(e.hash))
    const allOff = rim.length > 0 && rimOff.length === rim.length
    const keep = [...(allOff ? [] : rim), ...loops.filter((l) => !outer.includes(l) && !holes.includes(l)).flat()]
    const whole = wholeSurface(occt, kernel, face, own, by, !allOff)
    let shape = whole.shape
    try {
      if (keep.length > 0) shape = cutBack(occt, body, face, whole.shape, keep)
    } finally {
      if (shape !== whole.shape) kernel.release(whole.shape)
    }
    if (rimOff.length === 0 || allOff) return checked({ shape, holes: holes.length, outer: allOff ? 'all' : 'kept', ...(allOff && whole.by !== undefined ? { by: whole.by } : {}), ...(allOff && whole.toPoint ? { toPoint: true } : {}) })
    // Some of the outer edges: carried on past them.
    const box = occt.getBoundingBox(face)
    const past = by ?? CARRY_SHARE * Math.max(box.xmax - box.xmin, box.ymax - box.ymin, box.zmax - box.zmin)
    if (!(past > 0)) return checked({ shape, holes: holes.length, outer: 'part', by: 0 })
    try {
      const open = kernel.edges(shape, 0.02)
      const picks = rimOff.map((e) => {
        const mid = e.mid
        return open.map((x) => ({ h: x.hash, d: Math.min(...pointsOf(x).slice(1).map((q, i) => offStretch(mid, pointsOf(x)[i], q))) })).sort((x, y) => x.d - y.d)[0].h
      })
      const on = kernel.extendTracked(shape, picks, past, 'curved', SEW_MM)
      return checked({ shape: on.shape, holes: holes.length, outer: 'part', by: past })
    } finally {
      kernel.release(shape)
    }
  })
}

/** The outer boundary among a face's: the one the box of its parameters
 *  touches — and of a face that goes the whole way round, both ends. */
function outerOf(occt: OcctLike, face: number, kind: FaceKind, loops: readonly RawEdge[][]): RawEdge[][] {
  if (loops.length < 2) return [...loops]
  const { uMin, uMax, vMin, vMax } = occt.uvBounds(face)
  const round = (kind === 'cylinder' || kind === 'cone' || kind === 'sphere' || kind === 'torus') && uMax - uMin > 2 * Math.PI - 1e-6
  const boxes = loops.map((l) => {
    const at = l.flatMap(pointsOf).map((p) => occt.uvFromPoint(face, xyz(p)))
    return { lo: Math.min(...at.map((x) => x.v)), hi: Math.max(...at.map((x) => x.v)), left: Math.min(...at.map((x) => x.u)), right: Math.max(...at.map((x) => x.u)) }
  })
  if (round) {
    // Its ends: the lowest and the highest that go the whole way round.
    const turns = loops.map((_, i) => boxes[i].right - boxes[i].left > 1.8 * Math.PI && len(sub(...endsOf(loops[i]))) < 1e-3)
    const own = loops.filter((_, i) => turns[i] && (Math.abs(boxes[i].lo - vMin) < 1e-3 * (vMax - vMin) + 1e-6 || Math.abs(boxes[i].hi - vMax) < 1e-3 * (vMax - vMin) + 1e-6))
    if (own.length > 0) return own
  }
  // A torus's: those that go round it or round its tube.
  if (kind === 'torus') {
    const own = loops.filter((_, i) => boxes[i].right - boxes[i].left > 1.8 * Math.PI || boxes[i].hi - boxes[i].lo > 1.8 * Math.PI)
    if (own.length > 0) return own
  }
  let best = 0
  boxes.forEach((b, i) => {
    if ((b.hi - b.lo) * (b.right - b.left) > (boxes[best].hi - boxes[best].lo) * (boxes[best].right - boxes[best].left)) best = i
  })
  return [loops[best]]
}

/** A boundary's own two ends — of a closed one, the same place twice. */
function endsOf(loop: readonly RawEdge[]): [Vec3, Vec3] {
  const ends = loop.flatMap((e) => e.ends)
  const lone = ends.filter((p, i) => !ends.some((q, j) => j !== i && len(sub(p, q)) < 1e-4))
  return lone.length === 2 ? [lone[0], lone[1]] : [ends[0], ends[0]]
}

/** The whole surface cut back to the boundaries kept: the piece the face
 *  lies on. */
function cutBack(occt: OcctLike, body: Shape, face: number, whole: Shape, keep: readonly RawEdge[]): Shape {
  return withSubShapes(occt, body, 'edge', keep.map((e) => e.hash), (edges) => {
    const split = occt.split(whole, edges)
    const pieces = occt.getSubShapes(split, 'face')
    occt.release(split)
    try {
      const at = insidePoints(occt, face, 120)
      const mine = pieces.filter((f) => at.some(({ p }) => overFace(occt, f, p)))
      if (mine.length === 0) throw new KernelError('the boundaries kept do not close round the face.')
      if (mine.length === 1) return occt.copy(mine[0]) as Shape
      const sewn = occt.sew(mine, SEW_MM)
      try {
        const one = occt.unifySameDomain(sewn)
        return loneFace(occt, one)
      } finally {
        occt.release(sewn)
      }
    } finally {
      for (const f of pieces) occt.release(f)
    }
  })
}
