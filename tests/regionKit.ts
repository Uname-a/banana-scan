// SPDX-License-Identifier: AGPL-3.0-only
// Made-up scans of a region for the two finders: a grid of points laid over a
// surface told by two numbers, scattered as a scanner's are, in any pose.
import { mulberry32 } from '../src/core/fit/ransac'
import { gaussian } from './helpers'
import type { Vec3 } from '../src/core/types'

export type Sheet = (s: number, t: number) => Vec3

/** A turn of space that is square to nothing, and a shift. */
export function posed(p: Vec3, shift: Vec3 = [31, -12, 47]): Vec3 {
  return turned(p).map((v, i) => v + shift[i]) as Vec3
}
export function turned([x, y, z]: Vec3): Vec3 {
  const about = (a: number, b: number, deg: number) => {
    const [c, s] = [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180)]
    return [a * c - b * s, a * s + b * c]
  }
  ;[x, y] = about(x, y, 24)
  ;[y, z] = about(y, z, 37)
  ;[x, z] = about(x, z, -51)
  return [x, y, z]
}

/** One mesh of several sheets, each a grid of `across` × `along` cells over
 *  the unit square, wound so that it faces along ds × dt; scattered by
 *  `noise` every way. `parts` says where each sheet's vertices lie. */
export function sheets(list: { at: Sheet; across: number; along: number }[], noise: number, seed = 7, pose: (p: Vec3) => Vec3 = (p) => p) {
  const rand = mulberry32(seed)
  const positions: number[] = []
  const indices: number[] = []
  const parts: Uint32Array[] = []
  for (const { at, across, along } of list) {
    const from = positions.length / 3
    for (let j = 0; j <= along; j++) {
      for (let i = 0; i <= across; i++) {
        const p = pose(at(i / across, j / along))
        positions.push(...p.map((v) => v + noise * gaussian(rand)))
        if (i === across || j === along) continue
        const a = from + j * (across + 1) + i
        const b = a + across + 1
        // The diagonal by turns, so that no way across the grid is favoured.
        indices.push(...((i + j) % 2 ? [a, a + 1, b + 1, a, b + 1, b] : [a, a + 1, b, a + 1, b + 1, b]))
      }
    }
    parts.push(Uint32Array.from({ length: positions.length / 3 - from }, (_, i) => from + i))
  }
  return { positions: Float32Array.from(positions), indices: Uint32Array.from(indices), parts }
}

/** The mesh as a soup of triangles, as an STL holds it. */
export function soup(m: { positions: Float32Array; indices: Uint32Array }): Float32Array {
  const out = new Float32Array(m.indices.length * 3)
  m.indices.forEach((v, i) => out.set(m.positions.subarray(v * 3, v * 3 + 3), i * 3))
  return out
}

/** A half profile (radius and height by a share of its length) turned over
 *  so many degrees about Z. */
export const turnedSheet = (profile: (t: number) => [number, number], turnDeg: number): Sheet => (s, t) => {
  const [r, z] = profile(t)
  const a = (s * turnDeg * Math.PI) / 180
  return [r * Math.cos(a), r * Math.sin(a), z]
}

/** An outline (a place and the way it faces, by a share of its length)
 *  pulled along Z over a height, leaning in by an angle. */
export const pulledSheet = (outline: (s: number) => { p: [number, number]; n: [number, number] }, height: number, leanDeg = 0): Sheet => (s, t) => {
  const { p, n } = outline(s)
  const z = t * height
  const back = z * Math.tan((leanDeg * Math.PI) / 180)
  return [p[0] - n[0] * back, p[1] - n[1] * back, z]
}

/** A straight wall from a to b, facing to the right of the way it runs. */
export const straight = (a: [number, number], b: [number, number]) => (s: number) => {
  const d = [b[0] - a[0], b[1] - a[1]]
  const l = Math.hypot(d[0], d[1])
  return { p: [a[0] + s * d[0], a[1] + s * d[1]] as [number, number], n: [d[1] / l, -d[0] / l] as [number, number] }
}
/** A round wall about the zero point. */
export const round = (radius: number, fromDeg: number, toDeg: number) => (s: number) => {
  const a = ((fromDeg + s * (toDeg - fromDeg)) * Math.PI) / 180
  return { p: [radius * Math.cos(a), radius * Math.sin(a)] as [number, number], n: [Math.cos(a), Math.sin(a)] as [number, number] }
}
