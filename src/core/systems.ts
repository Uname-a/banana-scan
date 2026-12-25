// SPDX-License-Identifier: AGPL-3.0-only
// Coordinate systems beside the part's own: a frame made and named without
// moving anything, which goes with the scan under every alignment after —
// the assembly's frame, the frame the part stood in before it was laid
// square. A pose is a system as numbers: the rigid move that takes its own
// coordinates to the part's, row-major 3 × 4 as the CAD kernel takes one,
// so it is saved and compared as plain numbers.

import type { Vec3 } from './types'
import { rigidApply, rigidCompose, rigidInvert, rigidRotate, reorthonormalize, type Rigid } from './deviation/rigid'

/** A system's own coordinates to the part's: the turn in the first three
 *  columns of each row, the carry in the fourth. */
export type Pose = number[]

export interface CoordinateSystem {
  name: string
  pose: Pose
}

/** The name every part answers to: the frame its scan was delivered in. */
export const SCANNER_SYSTEM = 'scanner'

export const poseOf = (m: Rigid): Pose => [0, 1, 2].flatMap((i) => [m.r[i * 3], m.r[i * 3 + 1], m.r[i * 3 + 2], m.t[i]])

export const rigidOfPose = (p: Pose): Rigid => ({
  r: Float64Array.from([p[0], p[1], p[2], p[4], p[5], p[6], p[8], p[9], p[10]]),
  t: Float64Array.from([p[3], p[7], p[11]]),
})

/** Whether what a file holds is a pose: twelve numbers, the turn a turn. */
export function isPose(v: unknown): v is Pose {
  if (!Array.isArray(v) || v.length !== 12 || !v.every((x) => typeof x === 'number' && Number.isFinite(x))) return false
  const row = (i: number): number[] => (v as number[]).slice(i * 4, i * 4 + 3)
  const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
  const [x, y, z] = [row(0), row(1), row(2)]
  const cross = [x[1] * y[2] - x[2] * y[1], x[2] * y[0] - x[0] * y[2], x[0] * y[1] - x[1] * y[0]]
  return [dot(x, x) - 1, dot(y, y) - 1, dot(z, z) - 1, dot(x, y), dot(y, z), dot(z, x), dot(cross, z) - 1].every((e) => Math.abs(e) < 1e-6)
}

/** Whether a pose is the part's own frame, to the kernel's own nearness. */
const isOwn = (p: Pose): boolean => p.every((v, i) => Math.abs(v - (i % 5 === 0 ? 1 : 0)) < (i % 4 === 3 ? 1e-9 : 1e-12))

/** A pose after the part was moved by `by` — the part's own frame where
 *  there was none before — or undefined where that is the part's own again. */
export function movedPose(pose: Pose | undefined, by: Rigid): Pose | undefined {
  const out = poseOf(pose ? reorthonormalize(rigidCompose(by, rigidOfPose(pose))) : by)
  return isOwn(out) ? undefined : out
}

export const applied = (m: Rigid, p: Vec3): Vec3 => {
  const out = new Float64Array(3)
  rigidApply(m, p[0], p[1], p[2], out)
  return [out[0], out[1], out[2]]
}

export const turned = (m: Rigid, d: Vec3): Vec3 => {
  const out = new Float64Array(3)
  rigidRotate(m, d[0], d[1], d[2], out)
  return [out[0], out[1], out[2]]
}

/** A point of a system in the part's coordinates, and a direction. */
export const posedPoint = (pose: Pose | undefined, p: Vec3): Vec3 => (pose ? applied(rigidOfPose(pose), p) : p)
export const posedDir = (pose: Pose | undefined, d: Vec3): Vec3 => (pose ? turned(rigidOfPose(pose), d) : d)

/** A point of the part in a system's coordinates, and a direction. */
export const unposedPoint = (pose: Pose | undefined, p: Vec3): Vec3 => (pose ? applied(rigidInvert(rigidOfPose(pose)), p) : p)
export const unposedDir = (pose: Pose | undefined, d: Vec3): Vec3 => (pose ? turned(rigidInvert(rigidOfPose(pose)), d) : d)

/** The move that takes the part's coordinates into a system's: what a file
 *  written in it is moved by. */
export const intoSystem = (pose: Pose): Pose => poseOf(rigidInvert(rigidOfPose(pose)))
