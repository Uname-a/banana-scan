// SPDX-License-Identifier: AGPL-3.0-only
// Turning and sliding a texture where it lies (T45). A layer's placement is
// numbers in the mapping's own (u, v); a person takes hold of a place on the
// part. Here is what joins them: which way the texture runs at a place, as
// directions on the surface, and the placement that turns it about that
// place or slides it from there. And a mapping moved with the part.

import type { Vec3 } from '../../../src/core/types'
import { rigidApply, rigidRotate, type Rigid } from '../../../src/core/deviation/rigid'
import { mapPoint, prepareMapping, squareTo, type TileSize } from './mapping'
import type { Mapping, Placement, PlainMesh } from './types'

export interface PlaceFrame {
  /** The place held, on the surface, and the surface's normal there. */
  at: Vec3
  normal: Vec3
  /** The way on the part that a millimetre along the mapping's u and v
   *  goes, before the placement turns it. */
  u: Vec3
  v: Vec3
  /** The place's own (u, v), mm. */
  uv: [number, number]
}

const NO_PLACEMENT: Placement = { scale: [1, 1], rotationDeg: 0, offset: [0, 0] }

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]

/** A layer's frame at `near` — read off the painted vertex nearest it, and
 *  carried from there as far as that vertex's own triangles reach — or, left
 *  out, at the painted vertex nearest the middle of what is painted; null
 *  with nothing painted. The mapping is one that is laid out (core/follow). */
export function frameAt(mesh: PlainMesh & { normals: Float32Array }, mapping: Mapping, weights: ArrayLike<number>, tile: TileSize, near?: Vec3): PlaceFrame | null {
  const { positions: p, normals, indices } = mesh
  const n = p.length / 3
  let to = near
  if (!to) {
    const mid: Vec3 = [0, 0, 0]
    let count = 0
    for (let v = 0; v < n; v++) {
      if (!(weights[v] > 0)) continue
      count++
      for (let k = 0; k < 3; k++) mid[k] += p[v * 3 + k]
    }
    if (count === 0) return null
    to = [mid[0] / count, mid[1] / count, mid[2] / count]
  }
  let hold = -1, best = Infinity
  for (let v = 0; v < n; v++) {
    if (!(weights[v] > 0)) continue
    const d = (p[v * 3] - to[0]) ** 2 + (p[v * 3 + 1] - to[1]) ** 2 + (p[v * 3 + 2] - to[2]) ** 2
    if (d < best) (best = d), (hold = v)
  }
  if (hold < 0) return null

  let at: Vec3 = [p[hold * 3], p[hold * 3 + 1], p[hold * 3 + 2]]
  const nl = Math.hypot(normals[hold * 3], normals[hold * 3 + 1], normals[hold * 3 + 2]) || 1
  const normal: Vec3 = [normals[hold * 3] / nl, normals[hold * 3 + 1] / nl, normals[hold * 3 + 2] / nl]
  const e1 = squareTo(normal)
  const e2 = cross(normal, e1)
  const ready = prepareMapping(mapping, NO_PLACEMENT, tile, p)
  const pairs = new Float64Array(6), blend = new Float64Array(3)
  mapPoint(ready, hold, at[0], at[1], at[2], normal[0], normal[1], normal[2], pairs, blend)
  // Triplanar shows most of the projection it blends the most of here.
  const side = ready.kind !== 'triplanar' ? 0 : blend[0] >= blend[1] && blend[0] >= blend[2] ? 0 : blend[1] >= blend[2] ? 1 : 2
  let uv: [number, number] = [pairs[side * 2], pairs[side * 2 + 1]]

  // How (u, v) runs over the tangent plane, from the triangles at the place:
  // least squares over their other corners, in two rings.
  const ring = new Set<number>([hold])
  for (let pass = 0; pass < 2; pass++) {
    const had = new Set(ring)
    for (let t = 0; t < indices.length; t += 3) {
      const a = indices[t], b = indices[t + 1], c = indices[t + 2]
      if (had.has(a) || had.has(b) || had.has(c)) ring.add(a).add(b).add(c)
    }
  }
  let xx = 0, xy = 0, yy = 0, ux = 0, uy = 0, vx = 0, vy = 0
  for (const q of ring) {
    if (q === hold || (mapping.kind === 'uv' && !(weights[q] > 0))) continue
    const d: Vec3 = [p[q * 3] - at[0], p[q * 3 + 1] - at[1], p[q * 3 + 2] - at[2]]
    const x = dot(d, e1), y = dot(d, e2)
    // Round a sharp edge the other face runs its own way.
    if (dot(d, normal) ** 2 > 0.25 * dot(d, d)) continue
    mapPoint(ready, q, p[q * 3], p[q * 3 + 1], p[q * 3 + 2], normal[0], normal[1], normal[2], pairs, blend)
    const du = pairs[side * 2] - uv[0], dv = pairs[side * 2 + 1] - uv[1]
    // Across a seam (u, v) jumps.
    if (du * du + dv * dv > 9 * dot(d, d)) continue
    xx += x * x
    xy += x * y
    yy += y * y
    ux += du * x
    uy += du * y
    vx += dv * x
    vy += dv * y
  }
  let j = [1, 0, 0, 1]
  const det = xx * yy - xy * xy
  if (det > 1e-12 * (xx + yy) ** 2) {
    const [a, b, c, d] = [(ux * yy - uy * xy) / det, (uy * xx - ux * xy) / det, (vx * yy - vy * xy) / det, (vy * xx - vx * xy) / det]
    const s = a * d - b * c
    if (Math.abs(s) > 1e-6) j = [d / s, -b / s, -c / s, a / s]
  }
  const way = (x: number, y: number): Vec3 => [x * e1[0] + y * e2[0], x * e1[1] + y * e2[1], x * e1[2] + y * e2[2]]
  const frame: PlaceFrame = { at, normal, u: way(j[0], j[2]), v: way(j[1], j[3]), uv }
  if (!near) return frame
  let reach = 0
  for (const q of ring) reach = Math.max(reach, Math.hypot(p[q * 3] - at[0], p[q * 3 + 1] - at[1], p[q * 3 + 2] - at[2]))
  if (Math.sqrt(best) > reach) return frame
  uv = uvAt(frame, near)
  at = near
  return { ...frame, at, uv }
}

/** The (u, v) at a place beside a frame's, as the surface runs there. */
export function uvAt(frame: PlaceFrame, to: Vec3): [number, number] {
  const d = slidBy(NO_PLACEMENT, frame, [to[0] - frame.at[0], to[1] - frame.at[1], to[2] - frame.at[2]]).offset
  return [frame.uv[0] + d[0], frame.uv[1] + d[1]]
}

const turned = (deg: number, x: number, y: number): [number, number] => {
  const a = (deg * Math.PI) / 180
  return [Math.cos(a) * x - Math.sin(a) * y, Math.sin(a) * x + Math.cos(a) * y]
}

/** An angle in degrees, over −180 to 180. */
export const plainAngle = (deg: number) => {
  const a = ((((deg + 180) % 360) + 360) % 360) - 180
  return a === -180 ? 180 : a
}

/** A placement turned to `rotationDeg` with the texture held at `uv`. */
export function turnedAbout(p: Placement, uv: [number, number], rotationDeg: number): Placement {
  const [x, y] = turned(rotationDeg - p.rotationDeg, uv[0] - p.offset[0], uv[1] - p.offset[1])
  return { ...p, rotationDeg: plainAngle(rotationDeg), offset: [uv[0] - x, uv[1] - y] }
}

/** A placement slid by a step on the part, mm, from a frame's place. */
export function slidBy(p: Placement, frame: PlaceFrame, step: Vec3): Placement {
  const uu = dot(frame.u, frame.u), uv = dot(frame.u, frame.v), vv = dot(frame.v, frame.v)
  const a = dot(step, frame.u), b = dot(step, frame.v)
  const det = uu * vv - uv * uv
  if (!(det > 0)) return p
  return { ...p, offset: [p.offset[0] + (a * vv - b * uv) / det, p.offset[1] + (b * uu - a * uv) / det] }
}

/** The way the texture's own first axis runs on the part at a frame's
 *  place, and its second, each a millimetre of the part long. */
export function textureAxes(frame: PlaceFrame, rotationDeg: number): { u: Vec3; v: Vec3 } {
  const mix = (x: number, y: number): Vec3 => [x * frame.u[0] + y * frame.v[0], x * frame.u[1] + y * frame.v[1], x * frame.u[2] + y * frame.v[2]]
  return { u: mix(...turned(rotationDeg, 1, 0)), v: mix(...turned(rotationDeg, 0, 1)) }
}

/** The turn that has the texture's first axis run along `way` on the part,
 *  or null for a way that stands off the surface. */
export function turnAlong(frame: PlaceFrame, way: Vec3): number | null {
  const step = slidBy(NO_PLACEMENT, frame, way).offset
  const len = Math.hypot(way[0], way[1], way[2])
  return Math.hypot(...step) > 0.02 * len ? plainAngle((Math.atan2(step[1], step[0]) * 180) / Math.PI) : null
}

/** The corners of the tile a frame's place lies in, on the part's tangent
 *  plane there: what the handle draws of the texture's size and lie. */
export function tileOutline(frame: PlaceFrame, p: Placement, tile: TileSize): [Vec3, Vec3, Vec3, Vec3] {
  const [x, y] = turned(-p.rotationDeg, frame.uv[0] - p.offset[0], frame.uv[1] - p.offset[1])
  const w = tile.width * p.scale[0], h = tile.height * p.scale[1]
  const axes = textureAxes(frame, p.rotationDeg)
  const x0 = Math.floor(x / w) * w - x, y0 = Math.floor(y / h) * h - y
  const corner = (a: number, b: number): Vec3 => [0, 1, 2].map((k) => frame.at[k] + a * axes.u[k] + b * axes.v[k]) as Vec3
  return [corner(x0, y0), corner(x0 + w, y0), corner(x0 + w, y0 + h), corner(x0, y0 + h)]
}

/** A mapping as the part carries it along when it is moved. Triplanar is
 *  laid by the axes, which stay. */
export function movedMapping(m: Mapping, by: Rigid): Mapping {
  const out = new Float64Array(3)
  const point = (v: Vec3): Vec3 => (rigidApply(by, v[0], v[1], v[2], out), [out[0], out[1], out[2]])
  const way = (v: Vec3): Vec3 => (rigidRotate(by, v[0], v[1], v[2], out), [out[0], out[1], out[2]])
  switch (m.kind) {
    case 'triplanar':
    case 'uv':
      return m
    case 'planar':
      return { ...m, origin: point(m.origin), normal: way(m.normal), u: way(squareTo(unit(m.normal), m.u)) }
    case 'cylindrical':
    case 'wrapped':
      return { ...m, origin: point(m.origin), axis: way(m.axis), seam: way(squareTo(unit(m.axis), m.seam)) }
    case 'unrolled':
      return { ...m, origin: point(m.origin), axis: way(m.axis), front: way(squareTo(unit(m.axis), m.front)) }
    case 'flattened':
      return { ...m, origin: point(m.origin), normal: way(m.normal), u: way(m.u) }
  }
}

export const unit = (v: Vec3): Vec3 => {
  const l = Math.hypot(v[0], v[1], v[2])
  return [v[0] / l, v[1] / l, v[2] / l]
}
