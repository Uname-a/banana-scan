// SPDX-License-Identifier: AGPL-3.0-only
// A shell with walls of their own — ReKernel's shellWallsTracked (kernel.ts).
//
// The kernel hollows a body to one wall. A face to have another is first
// moved by the difference, into the material for a thicker wall and out of it
// for a thinner, its neighbours carried on to it; the body so made is
// hollowed to the one wall, and what was taken out of it is taken out of the
// body as it was. The hollow's own faces then lie each its own wall in, and
// meet as the moved ones did.

import { sub, scale, dot } from '../../../src/core/vec'
import type { ReKernel } from './kernel'
import { DraggedFaces, kernelMove } from './kernelFaces'
import { vec } from './kernelMath'
import { KernelError, readFace, withSubShapes } from './kernelOps'
import type { Shape, Tracked } from './kernelTypes'
import type { OcctLike } from './occtTypes'

/** A wall that does not meet the ones beside it: which, and the faces, by
 *  hash on the body given, that would have to go with it. */
export class WallsApart extends KernelError {
  constructor(
    readonly wall: number,
    readonly beside: number[],
  ) {
    super('Shelling: the walls do not meet.')
  }
}

/** Faces the body has none of any more once a wall is laid under others: the
 *  wall is thicker there than they reach. Which wall took them, the faces by
 *  hash on the body given, and whether they were to be opened. */
export class WallOver extends KernelError {
  constructor(
    readonly wall: number,
    readonly faces: number[],
    readonly opens: boolean,
  ) {
    super('Shelling: a wall takes up faces picked.')
  }
}

/** Whether a face is a bore's: a cylinder whose outside looks at its axis. */
function hollow(occt: OcctLike, handle: number): boolean {
  const f = readFace(occt, handle)
  if (f.kind !== 'cylinder' || !f.center) return false
  const uv = occt.uvBounds(handle)
  const [u, v] = [(uv.uMin + uv.uMax) / 2, (uv.vMin + uv.vMax) / 2]
  const off = sub(vec(occt.pointOnSurface(handle, u, v)), f.center)
  return dot(vec(occt.surfaceNormal(handle, u, v)), sub(off, scale(f.dir, dot(off, f.dir)))) < 0
}

/** `solid` hollowed with the faces of `open` taken away: `thickness` the
 *  wall, but under the faces of each of `walls`, which have theirs. */
export function shellWalls(occt: OcctLike, kernel: ReKernel, solid: Shape, open: readonly number[], thickness: number, walls: readonly { faces: readonly number[]; thickness: number }[]): Tracked {
  const made: Shape[] = []
  try {
    let current = solid
    /** Where each face of the body is now. */
    const now = new Map(kernel.faceHashes(solid).map((h) => [h, [h]]))
    walls.forEach((w, i) => {
      const by = w.thickness - thickness
      if (Math.abs(by) < 1e-9) return
      const hashes = w.faces.flatMap((h) => now.get(h) ?? [])
      const bores = new Set(withSubShapes(occt, current, 'face', hashes, (handles) => hashes.filter((_, k) => hollow(occt, handles[k]))))
      // Into the material by the difference; a bore's by a larger radius.
      for (const [faces, offset] of [[hashes.filter((h) => !bores.has(h)), -by], [hashes.filter((h) => bores.has(h)), by]] as const) {
        if (faces.length === 0) continue
        let moved: ReturnType<typeof kernelMove>
        try {
          moved = kernelMove(occt, kernel, current, faces, offset)
        } catch (e) {
          if (e instanceof KernelError && !(e instanceof DraggedFaces)) throw e
          throw new WallsApart(i, [])
        }
        if ('dragged' in moved) {
          const at = (h: number) => [...now].find(([, l]) => l.includes(h))?.[0]
          throw new WallsApart(i, moved.dragged.flatMap((h) => at(h) ?? []))
        }
        made.push(moved.shape)
        if (!kernel.isClosedSolid(moved.shape)) throw new WallsApart(i, [])
        const stands = new Set(kernel.faceHashes(moved.shape))
        for (const [h, l] of now) now.set(h, l.flatMap((x) => moved.history.get(x) ?? (stands.has(x) ? [x] : [])))
        current = moved.shape
        const gone = (faces: readonly number[]) => faces.filter((h) => now.get(h)?.length === 0)
        if (gone(open).length > 0) throw new WallOver(i, gone(open), true)
        const under = gone(walls.flatMap((x, j) => (j === i ? [] : x.faces)))
        if (under.length > 0) throw new WallOver(i, under, false)
      }
    })
    const opened = open.flatMap((h) => now.get(h) ?? [])
    const wall = kernel.shellTracked(current, opened, thickness)
    made.push(wall.shape)
    const inside = kernel.cut(current, wall.shape)
    made.push(inside)
    const taken = kernel.volume(inside)
    if (!(taken > 1e-6)) throw new KernelError('the walls leave no hollow.')
    const out = kernel.cutTracked(solid, inside)
    const left = kernel.volume(out.shape)
    const whole = kernel.volume(solid)
    if (!kernel.isClosedSolid(out.shape) || Math.abs(whole - taken - left) > 1e-5 * whole) {
      kernel.release(out.shape)
      throw new KernelError('a wall runs out of the body, or the hollow does not come out whole.')
    }
    return { ...out, ...(wall.note ? { note: wall.note } : {}) }
  } finally {
    kernel.release(...made)
  }
}
