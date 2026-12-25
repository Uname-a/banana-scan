// SPDX-License-Identifier: AGPL-3.0-only
// Openings of a sheet closed with patches (ReKernel.fillOpenings): each ring
// of open edges picked filled with one face — flat where the ring is, else
// the kernel's smooth filling — that meets the sheet along every edge, and
// on its tangent plane along those asked for. No scan is read.

import type { Vec3 } from '../../../src/core/types'
import { cross, dot, len, normalize, sub } from '../../../src/core/vec'
import { oddEdges } from './kernelEdges'
import { isTrap, KernelError, withSubShapes } from './kernelOps'
import { rawRefusal } from './kernelShell'
import type { RawEdge, Shape } from './kernelTypes'
import type { OcctLike } from './occtTypes'
import type { ReKernel } from './kernel'

/** Two ends this close are one corner, mm. */
const SAME_POINT = 0.01
/** A ring of points this near a plane is flat, mm. */
const FLAT_MM = 1e-5
/** A flat ring's patch is tangent to a face this near the ring's plane. */
const FLAT_COS = Math.cos((0.01 * Math.PI) / 180)
/** How far a patch may stand off an edge it is to meet, mm: what it is sewn
 *  within, the closest that holds taken first. */
const SEW_MM = [1e-3, 0.01, 0.05] as const
/** How far off the neighbour's tangent plane a patch held to it may come,
 *  degrees. */
const TANGENT_DEG = 1
/** Where along an edge a patch is held to what was asked. */
const READ_AT = [0.1, 0.3, 0.5, 0.7, 0.9]

/** A sheet with its openings filled. */
export interface Filled {
  shape: Shape
  /** How many rings were filled, each with one patch. */
  patches: number
  /** The widest a patch stands off an edge it meets, mm. */
  gap: number
  /** The most a patch leans off the sheet along an edge it is held tangent
   *  to, degrees; null where none is. */
  angle: number | null
  /** What it was sewn within, mm. */
  tolerance: number
}

/** The edges in rings, each edge ending where the next begins. */
export function ringsOf(edges: readonly RawEdge[]): RawEdge[][] {
  const left = [...edges]
  const near = (a: Vec3, b: Vec3) => len(sub(a, b)) <= SAME_POINT
  const words = (p: Vec3) => `(${p.map((v) => (Number(v.toFixed(2)) + 0).toString()).join(', ')})`
  const rings: RawEdge[][] = []
  while (left.length > 0) {
    const first = left.shift()!
    const ring = [first]
    let at = first.ends[1]
    while (!near(at, first.ends[0])) {
      const i = left.findIndex((e) => near(e.ends[0], at) || near(e.ends[1], at))
      if (i < 0) throw new KernelError(`the edges picked close no ring: nothing picked goes on from ${words(at)}. Pick every edge round the opening, or join the sheets that border it first.`)
      const [next] = left.splice(i, 1)
      ring.push(next)
      at = near(next.ends[0], at) ? next.ends[1] : next.ends[0]
    }
    rings.push(ring)
  }
  return rings
}

/** The points of an edge, its ends and those between them. */
function pointsOf(e: RawEdge): Vec3[] {
  const p = e.path && e.path.length > 6 ? e.path : e.polyline
  return Array.from({ length: p.length / 3 }, (_, i) => [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]] as Vec3)
}

/** Points along an edge, off its ends. */
function readAt(e: RawEdge): Vec3[] {
  const p = pointsOf(e)
  if (p.length === 2) return READ_AT.map((t) => [0, 1, 2].map((k) => p[0][k] + (p[1][k] - p[0][k]) * t) as Vec3)
  return [...new Set(READ_AT.map((t) => Math.round(t * (p.length - 1))))].map((i) => p[i])
}

/** The plane a ring lies in, by its normal, or null. */
function planeOf(ring: readonly RawEdge[]): Vec3 | null {
  const points = ring.flatMap(pointsOf)
  const o = points[0]
  const far = points.reduce((a, b) => (len(sub(b, o)) > len(sub(a, o)) ? b : a))
  const u = normalize(sub(far, o))
  if (!u) return null
  let best: Vec3 = [0, 0, 0]
  for (const p of points) {
    const n = cross(u, sub(p, o))
    if (len(n) > len(best)) best = n
  }
  const n = normalize(best)
  return n && points.every((p) => Math.abs(dot(sub(p, o), n)) <= FLAT_MM) ? n : null
}

const angleDeg = (a: Vec3, b: Vec3) => (Math.acos(Math.min(1, Math.abs(dot(a, b)))) * 180) / Math.PI

/**
 * `sheet` with every ring its open edges `picked` make filled, and sewn. A
 * patch follows the edges; along those in `tangent` it leaves on the
 * sheet's tangent plane too. Refused where the edges close no ring, where
 * the kernel fills none, or where the patch it makes stands off an edge or
 * leans off the sheet it was to be tangent to. The sheet stays the
 * caller's.
 */
export function fillOpenings(o: OcctLike, k: ReKernel, sheet: Shape, picked: readonly number[], tangent: ReadonlySet<number>, chord: number): Filled {
  const wanted = new Set(picked)
  const edges = k.edges(sheet, chord).filter((e) => wanted.has(e.hash))
  const rings = ringsOf(edges)
  const patches: Shape[] = []
  let gap = 0
  let off = 0
  let held = 0
  try {
    for (const ring of rings) {
      const smooth = ring.filter((e) => tangent.has(e.hash))
      held += smooth.length
      const normal = planeOf(ring)
      const flat = normal !== null && smooth.every((e) => k.faceNormals(sheet, e.faceHashes[0], readAt(e)).every((n) => Math.abs(dot(n, normal)) >= FLAT_COS))
      let patch: Shape
      try {
        patch = flat ? flatPatch(o, sheet, ring) : smoothPatch(o, sheet, ring, tangent)
      } catch (e) {
        if (isTrap(e)) throw e
        throw new KernelError(`the kernel lays no patch over the opening of ${ring.length} edge${ring.length === 1 ? '' : 's'} (${rawRefusal(e)}).${smooth.length > 0 ? ' Hold it in contact where it need not be tangent.' : ''}`)
      }
      patches.push(patch)
      for (const e of ring) for (const p of readAt(e)) gap = Math.max(gap, k.distanceToPoint(patch, p))
      for (const e of smooth) {
        const at = readAt(e)
        const own = k.sheetNormals(patch, at)
        k.faceNormals(sheet, e.faceHashes[0], at).forEach((n, i) => (off = Math.max(off, angleDeg(n, own[i]))))
      }
      const most = SEW_MM[SEW_MM.length - 1]
      // units-ok: build message, also the agent's answer
      if (gap > most) throw new KernelError(`the patch the kernel lays over the opening stands ${gap.toFixed(3)} mm off its edges, more than the ${most} mm it can be sewn within.${smooth.length > 0 ? ' Hold it in contact where it need not be tangent, or fill a smaller opening.' : ' Fill a smaller opening.'}`)
      if (off > TANGENT_DEG) throw new KernelError(`the patch the kernel lays over the opening leaves the sheet ${off.toFixed(1)}° off tangent, where ${TANGENT_DEG}° is taken. Two edges that meet at a corner on faces of different slope cannot both be tangent: hold one of them in contact.`)
    }
    for (const tolerance of SEW_MM) {
      const sewn = k.sewSheet([sheet, ...patches], tolerance)
      const open = sewn.pieces === 1 ? oddEdges(o, sewn.shape).edges.filter((e) => e.kind === 'free').map((e) => e.hash) : []
      // Every edge filled has the patch on its other side now.
      const still = sewn.pieces !== 1 || stillOpen(k, sewn.shape, open, edges, chord)
      if (!still) return { shape: sewn.shape, patches: rings.length, gap, angle: held > 0 ? off : null, tolerance }
      o.release(sewn.shape)
    }
    throw new KernelError('the patch does not sew to the edges of the opening.')
  } finally {
    for (const p of patches) o.release(p)
  }
}

/** Whether an edge filled is an open one still. */
function stillOpen(k: ReKernel, shape: Shape, open: readonly number[], filled: readonly RawEdge[], chord: number): boolean {
  if (open.length === 0) return false
  const mids = k.edges(shape, chord).filter((e) => open.includes(e.hash)).map((e) => e.mid)
  return filled.some((e) => mids.some((m) => len(sub(m, e.mid)) <= SAME_POINT))
}

function flatPatch(o: OcctLike, sheet: Shape, ring: readonly RawEdge[]): Shape {
  return withSubShapes(o, sheet, 'edge', ring.map((e) => e.hash), (handles) => {
    const wire = o.makeWire(handles)
    try {
      return o.makeFace(wire) as Shape
    } finally {
      o.release(wire)
    }
  })
}

function smoothPatch(o: OcctLike, sheet: Shape, ring: readonly RawEdge[], tangent: ReadonlySet<number>): Shape {
  return withSubShapes(o, sheet, 'edge', ring.map((e) => e.hash), (handles) => {
    const held = ring.flatMap((e, i) => (tangent.has(e.hash) ? [{ i, face: e.faceHashes[0] }] : []))
    const fill = (supports: Map<number, number>) =>
      o.fillSurface(
        handles.map((edge, i) => (supports.has(i) ? { edge, support: supports.get(i)!, continuity: 'G1' as const } : edge)),
        // A ring of one or two edges, a hole's, bends too much for the few
        // points an edge has by default.
        { pointsOnCurve: ring.length <= 2 ? 40 : 20, iterations: 3, tolerance3d: 1e-4, maxDegree: 8, maxSegments: 25 },
      ) as Shape
    if (held.length === 0) return fill(new Map())
    return withSubShapes(o, sheet, 'face', held.map((h) => h.face), (faces) => fill(new Map(held.map((h, j) => [h.i, faces[j]]))))
  })
}
