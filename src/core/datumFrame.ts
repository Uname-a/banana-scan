// SPDX-License-Identifier: AGPL-3.0-only
// The coordinate system a drawing's datums make, for a position tolerance:
// datum A levels it, B and C take what A leaves open, in that order, as the
// letters of a feature control frame do. Nothing is moved: the frame is
// read off the datum elements where they stand, and a feature is told in it.
// Moving the part onto such datums is core/alignment's job.
//
// A datum may leave something open — a face and a bore say nothing about
// how the part is turned — and that is no fault as long as the feature's
// position does not hang on it. So a frame says which of its freedoms are
// still open, and the position refuses only where one of those matters.

import type { FitData, PlaneFit, Vec3 } from './types'
import { locatingPoint, refAxis, refPlane } from './elements/refs'
import { orthoBasis } from './fit/linalg'
import { acuteAngle, addScaled, cross, dot, normalize, scale, sub } from './vec'

/** What a frame can leave open: its zero along an axis, or its turn about
 *  its own Z. */
export type Freedom = 'x' | 'y' | 'z' | 'turn'

export interface DatumFrame {
  origin: Vec3
  axes: [Vec3, Vec3, Vec3]
  open: Freedom[]
}

/** Why a set of datums makes no frame, and which of them it is about
 *  (0 = A). */
export interface FrameProblem {
  problem: 'primary' | 'redundant'
  datum: number
}

/** Under this angle to datum A's direction another datum's counts as along
 *  it — a bore square to a face, a second face opposite the first. */
const ALONG_DEG = 10
/** Two points must be this far apart across Z to turn a frame, mm. */
const TURN_REACH = 1e-3

/** The coordinate system the part is in, with everything set: what a
 *  position is read in when no datum is named. */
export const partFrame = (): DatumFrame => ({ origin: [0, 0, 0], axes: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], open: [] })

/**
 * The frame datums A, B, C make.
 *
 * A is a face or an axis: its direction is Z — a face's into the part, so
 * that a height above a base face is positive — and it sets the zero of Z,
 * or, an axis, of X and Y. Each next datum gives what is still open, of
 * - a face or an axis across Z: the turn, X square to the face and into the
 *   part, or along the axis, and the zero across it;
 * - a face square to Z: the zero of Z;
 * - an axis along Z, or a point: the zero of X and Y, and once those are
 *   set, the turn, X running to it; a point the zero of Z too.
 * A datum that gives nothing new is refused: the control frame, or the
 * element picked for it, is not what it was meant to be.
 */
export function datumFrame(datums: readonly FitData[]): DatumFrame | FrameProblem {
  if (datums.length === 0) return partFrame()
  const first = refPlane(datums[0])
  const firstAxis = first ? null : refAxis(datums[0])
  const z = first ? scale(first.normal, -1) : firstAxis?.dir
  if (!z) return { problem: 'primary', datum: 0 }

  /** The zero, held in the plane across Z as lines it must lie on, and its
   *  height. */
  const lines: { m: Vec3; c: number }[] = []
  let height: number | null = null
  let x: Vec3 | null = null
  const [u, v] = orthoBasis(z)
  const across = (d: Vec3): Vec3 | null => normalize(addScaled(d, z, -dot(d, z)))
  const line = (m: Vec3, p: Vec3): boolean => {
    if (lines.length === 2) return false
    // A second line along the first fixes nothing more.
    if (lines.length === 1 && acuteAngle(lines[0].m, m) < ALONG_DEG) return false
    lines.push({ m, c: dot(m, p) })
    return true
  }
  const point = (p: Vec3): boolean => {
    if (lines.length === 1) return line(cross(z, lines[0].m), p)
    if (lines.length === 0) return line(u, p) && line(v, p)
    // The zero set, the point can only turn the frame — and within a hair of
    // the zero it says nothing of that either.
    const d = sub(p, zeroOf())
    if (x || Math.hypot(dot(d, u), dot(d, v)) < TURN_REACH) return false
    x = across(d)
    return true
  }
  const level = (p: Vec3): boolean => {
    if (height !== null) return false
    height = dot(z, p)
    return true
  }
  /** Where the lines cross; an unset one is taken through the origin. */
  const zeroOf = (): Vec3 => {
    const [a, b] = [lines[0] ?? { m: u, c: 0 }, lines[1]]
    const o = scale(a.m, a.c)
    if (!b) return o
    const e = cross(z, a.m)
    return addScaled(o, e, (b.c - dot(o, b.m)) / dot(e, b.m))
  }

  if (first) level(first.center)
  else point(firstAxis!.origin)
  for (let i = 1; i < datums.length; i++) {
    const fit = datums[i]
    const plane: PlaneFit | null = refPlane(fit)
    // A ball, a picked point and a circle stand by their centre.
    const centre = locatingPoint(fit)
    const axis = plane || centre ? null : refAxis(fit)
    let gave = false
    if (plane && acuteAngle(plane.normal, z) < ALONG_DEG) gave = level(plane.center)
    else if (plane) {
      const m = across(scale(plane.normal, -1))!
      if (!x) {
        x = m
        gave = true
      }
      gave = line(m, plane.center) || gave
    } else if (axis && acuteAngle(axis.dir, z) < ALONG_DEG) gave = point(axis.origin)
    else if (axis) {
      const along = across(axis.dir)!
      if (!x) {
        x = along
        gave = true
      }
      gave = line(cross(z, along), axis.origin) || gave
      gave = level(axis.origin) || gave
    } else if (centre) {
      gave = point(centre)
      gave = level(centre) || gave
    }
    if (!gave) return { problem: 'redundant', datum: i }
  }

  const ex: Vec3 = x ?? (lines.length === 1 ? lines[0].m : u)
  const axes: [Vec3, Vec3, Vec3] = [ex, cross(z, ex), z]
  const open: Freedom[] = []
  // One line leaves the zero free to run along itself.
  const free = lines.length === 1 ? cross(z, lines[0].m) : null
  if (lines.length === 0 || (free && Math.abs(dot(free, axes[0])) > 0.02)) open.push('x')
  if (lines.length === 0 || (free && Math.abs(dot(free, axes[1])) > 0.02)) open.push('y')
  if (height === null) open.push('z')
  if (!x) open.push('turn')
  return { origin: addScaled(zeroOf(), z, height ?? 0), axes, open }
}

/** A point's coordinates in a frame. */
export function inFrame(frame: DatumFrame, p: Vec3): Vec3 {
  const d = sub(p, frame.origin)
  return [dot(d, frame.axes[0]), dot(d, frame.axes[1]), dot(d, frame.axes[2])]
}

/** A direction in a frame. */
export function dirInFrame(frame: DatumFrame, d: Vec3): Vec3 {
  return [dot(d, frame.axes[0]), dot(d, frame.axes[1]), dot(d, frame.axes[2])]
}
