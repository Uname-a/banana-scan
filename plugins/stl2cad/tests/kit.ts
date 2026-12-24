// SPDX-License-Identifier: AGPL-3.0-only
// Parts made in the CAD kernel and meshed as a CAD program writes them.

import { weldTriangleSoup } from '../../../src/core/geometry/weld'
import type { SolidKernel } from '../core/solid'

type P = { x: number; y: number; z: number }
export type Kernel = SolidKernel & {
  fuse(a: number, b: number): number
  cut(a: number, b: number): number
  fillet(solid: number, edges: number[], radius: number): number
  translate(shape: number, dx: number, dy: number, dz: number): number
  mirror(shape: number, point: P, normal: P): number
  threadGroove(origin: P, axis: P, options: { pitch: number; length: number; coverRadius: number; rootRadius: number; coverHalfWidth: number; rootHalfWidth: number }): number
  getSubShapes(shape: number, type: 'face' | 'solid' | 'shell' | 'edge'): number[]
}

export async function kernel(): Promise<Kernel> {
  const mod = (await import('occt-wasm')) as unknown as { OcctKernel: { init(): Promise<Kernel> } }
  return mod.OcctKernel.init()
}

/** The part as a CAD program writes it to STL: meshed, and welded the way
 *  the app welds a file it opens. */
export function stlOf(k: Kernel, shape: number, deflection = 0.02, angle = 0.25): { positions: Float32Array; indices: Uint32Array } {
  const m = k.meshShape(shape, { linearDeflection: deflection, angularDeflection: angle })
  const soup = new Float32Array(m.indices.length * 3)
  for (let i = 0; i < m.indices.length; i++) soup.set(m.positions.subarray(3 * m.indices[i], 3 * m.indices[i] + 3), 3 * i)
  return weldTriangleSoup(soup)
}

/** A groove of 60° cut from `cover` to `root`, pitch 1.5, for a rod (root
 *  under cover) or a hole (over it). */
export const groove = (k: Kernel, cover: number, root: number, length: number): number =>
  k.threadGroove({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 }, { pitch: 1.5, length, coverRadius: cover, rootRadius: root, coverHalfWidth: 0.656, rootHalfWidth: 0.125 })
