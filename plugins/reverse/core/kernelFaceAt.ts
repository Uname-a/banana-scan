// SPDX-License-Identifier: AGPL-3.0-only
// Faces by a point: those a point lies on, and for a face a point that lies
// on it and on no other — ReKernel's facesAt and pointsOn (kernel.ts). A
// face's middle will not do for either: a ring's lies in its hole, on the
// disc cut out of it.

import type { Vec3 } from '../../../src/core/types'
import { HASH_BOUND } from './kernelOps'
import { vec } from './kernelMath'
import type { Shape } from './kernelTypes'
import type { OcctLike } from './occtTypes'

/** The point nearest to a face this far off it is on it, mm. */
const ON_FACE_MM = 1e-6
/** A point this share of a face's size off every other face is far enough
 *  off them to stand for it. */
const CLEAR_SHARE = 0.05
/** Points looked at each way over a face, more where none lies in it. */
const GRIDS = [7, 25, 75]

interface Placed { hash: number; face: number; box: ReturnType<OcctLike['getBoundingBox']> }

function withFaces<T>(occt: OcctLike, shape: Shape, fn: (faces: Placed[]) => T): T {
  const handles = occt.getSubShapes(shape, 'face')
  try {
    return fn(handles.map((face) => ({ hash: occt.hashCode(face, HASH_BOUND), face, box: occt.getBoundingBox(face, { precise: false }) })))
  } finally {
    for (const f of handles) occt.release(f)
  }
}

/** How far a point lies from the nearest of some faces — or `most`, where
 *  that is nearer. A face whose box is no nearer is not asked. */
function offFaces(occt: OcctLike, faces: readonly Placed[], p: Vec3, most: number): number {
  const v = occt.makeVertex(p[0], p[1], p[2])
  try {
    let off = most
    for (const { face, box } of faces) {
      const out = Math.hypot(Math.max(box.xmin - p[0], p[0] - box.xmax, 0), Math.max(box.ymin - p[1], p[1] - box.ymax, 0), Math.max(box.zmin - p[2], p[2] - box.zmax, 0))
      if (out < off) off = Math.min(off, occt.distanceBetween(v, face))
    }
    return off
  } finally {
    occt.release(v)
  }
}

/** ReKernel.facesAt (kernel.ts), whose comment says what it does. */
export function facesAt(occt: OcctLike, shape: Shape, at: Vec3, within: number): number[] {
  return withFaces(occt, shape, (faces) => faces.filter((f) => offFaces(occt, [f], at, 2 * within) <= within).map((f) => f.hash))
}

/** ReKernel.pointsOn (kernel.ts), whose comment says what it does. */
export function pointsOn(occt: OcctLike, shape: Shape, named: readonly { hash: number; centroid: Vec3 }[]): Vec3[] {
  return withFaces(occt, shape, (faces) =>
    named.map(({ hash, centroid }) => {
      const own = faces.find((f) => f.hash === hash)
      if (!own) return centroid
      const others = faces.filter((f) => f !== own)
      const { face, box } = own
      const clear = CLEAR_SHARE * Math.hypot(box.xmax - box.xmin, box.ymax - box.ymin, box.zmax - box.zmin)
      let best = centroid
      let most = -1
      /** Whether a point stands clear of the others, and no more are needed. */
      const take = (p: Vec3): boolean => {
        const off = offFaces(occt, others, p, Infinity)
        if (off > most) [best, most] = [p, off]
        return off >= clear
      }
      if (offFaces(occt, [own], centroid, 1) <= ON_FACE_MM && take(centroid)) return centroid
      const { uMin, uMax, vMin, vMax } = occt.uvBounds(face)
      for (const n of GRIDS) {
        for (let i = 0; i < n; i++) {
          for (let j = 0; j < n; j++) {
            const u = uMin + ((i + 0.5) / n) * (uMax - uMin)
            const v = vMin + ((j + 0.5) / n) * (vMax - vMin)
            if (occt.classifyPointOnFace(face, u, v) === 'in' && take(vec(occt.pointOnSurface(face, u, v)))) return best
          }
        }
        if (most >= 0) break
      }
      return best
    }),
  )
}
