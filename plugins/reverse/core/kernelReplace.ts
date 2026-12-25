// SPDX-License-Identifier: AGPL-3.0-only
// A face split along lines laid on it, and a face replaced by a surface —
// ReKernel's splitFacesTracked and replaceFaceTracked (kernel.ts).
//
// A split lays the lines in which the cutters cross the face on the body:
// the face comes apart along them, the solid stays the solid it was.
//
// A face is replaced in two steps the kernel does well. It is moved out of
// the material until it clears the surface, which carries the faces round it
// on along their own surfaces; then the body is cut by the surface, and the
// piece the moved face is on goes. What is left ends on the surface, its
// neighbours carried on or cut back to meet it.

import type { Vec3 } from '../../../src/core/types'
import { addScaled, dot, scale, sub } from '../../../src/core/vec'
import type { ReKernel } from './kernel'
import { composeHistory, vec } from './kernelMath'
import { HASH_BOUND, KernelError, loneSolid, readFace, tracedHistory, withSubShapes } from './kernelOps'
import { DraggedFaces } from './kernelFaces'
import { probeRay } from './kernelProbe'
import type { Shape, Tracked } from './kernelTypes'
import type { OcctLike } from './occtTypes'

/** Two faces whose normals lie nearer than this at their edge run on from
 *  one another. */
const SMOOTH_COS = Math.cos((1 * Math.PI) / 180)

/** Faces split, with the pieces each came to. */
export interface FacesSplit extends Tracked {
  /** How long the lines laid on the faces are, together, mm. */
  length: number
  pieces: number[]
}

/** ReKernel.splitFacesTracked (kernel.ts), whose comment says what it does. */
export function splitFaces(occt: OcctLike, shape: Shape, faceHashes: readonly number[], cutters: readonly Shape[]): FacesSplit {
  const lines: number[] = []
  let length = 0
  let made: Shape | null = null
  try {
    withSubShapes(occt, shape, 'face', faceHashes, (faces) => {
      for (const f of faces) {
        for (const c of cutters) {
          const cross = occt.section(f, c)
          try {
            if (!occt.isNull(cross)) lines.push(...occt.getSubShapes(cross, 'edge'))
          } finally {
            occt.release(cross)
          }
        }
      }
    })
    if (lines.length === 0) throw new KernelError('nothing given to split along crosses it.')
    for (const l of lines) length += occt.curveLength(l)
    const before = new Set(occt.subShapeHashes(shape, 'face', HASH_BOUND))
    const sheet = occt.subShapeCount(shape, 'solid') === 0
    made = occt.split(shape, lines) as Shape
    if (!sheet) made = loneSolid(occt, made)
    else if (occt.getShapeType(made) === 'compound') {
      const shells = occt.getSubShapes(made, 'shell') as Shape[]
      if (shells.length === 1) {
        occt.release(made)
        made = shells[0]
      } else for (const s of shells) occt.release(s)
    }
    const after = occt.subShapeHashes(made, 'face', HASH_BOUND)
    const history = tracedHistory(occt, [shape], made)
    const pieces = faceHashes.flatMap((h) => history.get(h) ?? (after.includes(h) ? [h] : []))
    const whole = faceHashes.filter((h) => (history.get(h) ?? [h]).length < 2).length
    if (whole > 0 || after.length <= before.size) throw new KernelError(`the lines do not go across ${faceHashes.length === 1 ? 'it' : `${whole} of the ${faceHashes.length}`} from edge to edge, so ${whole === 1 ? 'it stays' : 'they stay'} one face.`)
    const out = made
    made = null
    return { shape: out, history, length, pieces }
  } finally {
    for (const l of lines) occt.release(l)
    if (made !== null) occt.release(made)
  }
}

/** The surfaces a body is cut by, and what was made for it: `made` is let
 *  go after. */
export interface Cutters { tools: Shape[]; made: Shape[] }

/** A face replaced: how far the new one lies off the old along its outward
 *  normal, least and most, and the new faces. */
export interface FaceReplaced extends Tracked {
  off: [number, number]
  faces: number[]
  /** Which of the ways the surface was given in cut it. */
  way: number
}

/** The points of a face it is read at, with the outward normal there: a
 *  grid over it, and round a small one its middle at least. */
function samples(occt: OcctLike, face: number): { p: Vec3; n: Vec3 }[] {
  const { uMin, uMax, vMin, vMax } = occt.uvBounds(face)
  const out: { p: Vec3; n: Vec3 }[] = []
  for (const n of [7, 25]) {
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        const u = uMin + ((i + 0.02) / (n - 0.96)) * (uMax - uMin)
        const v = vMin + ((j + 0.02) / (n - 0.96)) * (vMax - vMin)
        if (occt.classifyPointOnFace(face, u, v) === 'in') out.push({ p: vec(occt.pointOnSurface(face, u, v)), n: vec(occt.surfaceNormal(face, u, v)) })
      }
    }
    if (out.length >= 4) break
  }
  return out
}

/** Whether two faces share a tangent plane at the middle of an edge. */
function tangentAt(occt: OcctLike, edge: number, a: number, b: number): boolean {
  const { first, last } = occt.curveParameters(edge)
  const p = occt.curvePointAtParam(edge, (first + last) / 2)
  const [n, m] = [a, b].map((f) => {
    const { u, v } = occt.uvFromPoint(f, p)
    return vec(occt.surfaceNormal(f, u, v))
  })
  return dot(n, m) > SMOOTH_COS
}

/** ReKernel.replaceFaceTracked (kernel.ts), whose comment says what it does. */
export function replaceFace(occt: OcctLike, kernel: ReKernel, solid: Shape, faceHash: number, sheet: Shape, ways: readonly ((over: Shape) => Cutters | null)[]): FaceReplaced {
  const box = occt.getBoundingBox(solid)
  const size = Math.hypot(box.xmax - box.xmin, box.ymax - box.ymin, box.zmax - box.zmin)
  const { off, inward, neighbours, smooth } = withSubShapes(occt, solid, 'face', [faceHash], ([face]) => {
    const read = readFace(occt, face)
    const at = samples(occt, face)
    const reach = size
    let lo = Infinity
    let hi = -Infinity
    for (const { p, n } of at) {
      const { hits } = probeRay(occt, sheet, addScaled(p, n, -reach), n, false)
      if (hits.length === 0) continue
      const t = hits.map((h) => h.t - reach).reduce((a, b) => (Math.abs(b) < Math.abs(a) ? b : a))
      lo = Math.min(lo, t)
      hi = Math.max(hi, t)
    }
    if (!(hi >= lo)) throw new KernelError('the surface does not lie over the face: along the face’s normal it is nowhere in front of it or behind it.')
    // A bore's radius grows into the material: the move out of it is a
    // smaller one.
    let inward = false
    if (read.kind === 'cylinder' && read.center && at.length > 0) {
      const d = sub(at[0].p, read.center)
      inward = dot(at[0].n, sub(d, scale(read.dir, dot(d, read.dir)))) < 0
    }
    // The faces round it, and which of them run on from it smoothly.
    const edges = new Map(occt.getSubShapes(face, 'edge').map((e) => [occt.hashCode(e, HASH_BOUND), e]))
    const all = occt.getSubShapes(solid, 'face')
    const neighbours: number[] = []
    const smooth: number[] = []
    for (const f of all) {
      const hash = occt.hashCode(f, HASH_BOUND)
      const shared = hash === faceHash ? [] : occt.subShapeHashes(f, 'edge', HASH_BOUND).filter((e) => edges.has(e))
      if (shared.length > 0) neighbours.push(hash)
      if (shared.some((e) => tangentAt(occt, edges.get(e)!, face, f))) smooth.push(hash)
      occt.release(f)
    }
    for (const e of edges.values()) occt.release(e)
    return { off: [lo, hi] as [number, number], inward, neighbours, smooth }
  })
  // A round at its edge would go with it, or be left behind a step.
  if (smooth.length > 0) throw new DraggedFaces(smooth)
  const clear = Math.max(off[1], 0)
  const room = 0.15 * (off[1] - off[0]) + 0.01 * size
  let refused: unknown = null
  for (const by of [clear + room, 1.02 * clear + 0.05, clear + 3 * room, clear + 10 * room]) {
    let moved: Tracked
    try {
      moved = kernel.offsetFacesTracked(solid, [faceHash], inward ? -by : by)
      if (!kernel.isClosedSolid(moved.shape)) {
        kernel.release(moved.shape)
        throw new KernelError('the faces round it do not run on past the surface.')
      }
    } catch (e) {
      if (e instanceof DraggedFaces || kernel.trapped !== null) throw e
      refused ??= e
      continue
    }
    try {
      const made = cutAway(occt, kernel, moved, faceHash, neighbours, ways)
      if (made === 'crossed') continue
      if (made === 'short') {
        refused = new KernelError('the surface ends inside the body, short of the faces round the one replaced: fit it wider, or carry it on (extend).')
        continue
      }
      const faces = new Set(kernel.faceHashes(made.shape))
      const from = new Set([...made.history.values()].flat())
      const old = new Set(kernel.faceHashes(solid))
      const fresh = [...faces].filter((h) => !from.has(h) && !old.has(h))
      if (fresh.length === 0) {
        kernel.release(made.shape)
        throw new KernelError('nothing of the surface is left on the body.')
      }
      return { ...made, off, faces: fresh }
    } finally {
      kernel.release(moved.shape)
    }
  }
  throw refused ?? new KernelError('the surface crosses the body so that no piece over it can be taken off.')
}

/** The body with the face moved out, cut by the surface the first way that
 *  goes across it, less the piece the moved face is on: 'crossed' where the
 *  surface runs through the moved face, 'short' where it cuts nothing. */
function cutAway(occt: OcctLike, kernel: ReKernel, moved: Tracked, faceHash: number, neighbours: readonly number[], ways: readonly ((over: Shape) => Cutters | null)[]): (Tracked & { way: number }) | 'crossed' | 'short' {
  const now = (h: number) => moved.history.get(h) ?? [h]
  const top = new Set(now(faceHash))
  for (const [way, make] of ways.entries()) {
    const cutters = make(moved.shape)
    if (!cutters) continue
    let pieces: Shape[] = []
    try {
      pieces = kernel.split(moved.shape, cutters.tools)
      if (pieces.length < 2) continue
      const over = pieces.filter((p) => kernel.faceHashes(p).some((h) => top.has(h)))
      if (over.length === 0) return 'crossed'
      const rest = pieces.filter((p) => !over.includes(p))
      if (rest.length === 0) continue
      // Only the face and the ends of those round it may go with the piece.
      const may = new Set([...top, ...neighbours.flatMap(now)])
      const standing = new Set(kernel.faceHashes(moved.shape))
      for (const p of over) {
        const cut = new Map([...tracedHistory(occt, [moved.shape], p)].flatMap(([was, is]) => is.map((h) => [h, was] as const)))
        const taken = kernel.faces(p).filter((f) => {
          const was = standing.has(f.hash) ? f.hash : cut.get(f.hash)
          return was !== undefined && !may.has(was)
        })
        if (taken.length > 0) {
          const at = taken.reduce((a, b) => (b.area > a.area ? b : a)).centroid
          throw new KernelError(`more of the body than the face lies past the surface — ${taken.length === 1 ? 'a face' : `${taken.length} faces`} of it, the largest at (${at.map((v) => v.toFixed(1)).join(', ')}): a boss that stands on the face, or a floor the surface runs below. Replace the face before what stands on it is made.`)
        }
      }
      const shape = rest.length === 1 ? rest[0] : kernel.fuseAll(rest)
      if (rest.length === 1) pieces = over
      const history = composeHistory(moved.history, tracedHistory(occt, [moved.shape], shape))
      return { shape, history, way }
    } finally {
      kernel.release(...pieces, ...cutters.made)
    }
  }
  return 'short'
}
