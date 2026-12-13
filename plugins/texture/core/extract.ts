// SPDX-License-Identifier: AGPL-3.0-only
// Reading a scan's heights over a grid, the first step of lifting a texture
// off it. Square onto a plane it is the app's own height map: a grid of
// parallel rays laid onto a sheet (rayGrid's sheetRays), each run back along
// the normal to the first surface it meets (scanQa's firstHits). Round a
// cylinder or a cone the rays run along the radius instead, one per cell of
// a grid whose u is the arc round the axis and whose v the length along the
// surface — so a knurled handle comes off unrolled, its pitch in millimetres
// as it is on the part, not foreshortened towards the sides as a view from
// one direction would have it.
//
// The rays see only the triangles of the region asked for (the marked
// vertices, a box, or both): a BVH is built over those alone, so a ray that
// leaves the region sees through to nothing rather than to the far side of
// the part.
//
// Built from the app's ray grids and fits named above, and the geometry of
// a cone's surface (its slant line and normal in the plane through the
// axis); nothing copied.

import * as THREE from 'three'
import type { MeshBVH } from 'three-mesh-bvh'
import { sheetRays } from '../../../src/core/geometry/rayGrid'
import { trianglesWithin } from '../../../src/core/geometry/region'
import { firstHits } from '../../../src/core/geometry/scanQa'
import { meanEdgeLength } from '../../../src/core/mesh/edgeLength'
import { buildSolidIndex } from '../../../src/core/thickness/thickness'
import type { MeshGraph, Vec3 } from '../../../src/core/types'
import { cross, dot } from '../../../src/core/vec'

/** A plane frame a field lies square onto: cell (c, r) is read at u = u0 +
 *  (c + ½)·cell, v = v0 + (r + ½)·cell, its point origin + u·basisU +
 *  v·basisV + h·normal, the normal out of the part. */
export interface PlaneSampleFrame {
  kind: 'plane'
  origin: Vec3
  basisU: Vec3
  basisV: Vec3
  normal: Vec3
  u0: number
  v0: number
}

/** A cylinder or cone a field is unrolled off. `origin` is the point on the
 *  axis where v is 0, `radius` the surface's radius there, `halfAngle` the
 *  cone's (radians, 0 for a cylinder; the radius grows along +axis).
 *  v is the length along the surface from that ring (along the axis for a
 *  cylinder), u the arc round the axis at `radius` from `seam` (a unit
 *  vector square to the axis), turning the way that has u × v out of the
 *  part. h is along the surface's normal, positive out of the part: away
 *  from the axis on a handle, towards it in a bore (`inner`). Cell (c, r)
 *  is read at u = u0 + (c + ½)·cell, v = v0 + (r + ½)·cell. */
export interface RevolveSampleFrame {
  kind: 'revolve'
  origin: Vec3
  axis: Vec3
  seam: Vec3
  radius: number
  halfAngle: number
  inner: boolean
  u0: number
  v0: number
}

export type SampleFrame = PlaneSampleFrame | RevolveSampleFrame

/** The place of (u, v, h) in the world. */
export function framePoint(f: SampleFrame, u: number, v: number, h: number): Vec3 {
  if (f.kind === 'plane') {
    return [0, 1, 2].map((j) => f.origin[j] + u * f.basisU[j] + v * f.basisV[j] + h * f.normal[j]) as Vec3
  }
  const { radial, normal, t, rho } = revolveAt(f, u, v)
  return [0, 1, 2].map((j) => f.origin[j] + t * f.axis[j] + rho * radial[j] + h * normal[j]) as Vec3
}

/** The way h grows at (u, v): the unit normal out of the part. */
export function frameNormal(f: SampleFrame, u: number, v: number): Vec3 {
  return f.kind === 'plane' ? f.normal : revolveAt(f, u, v).normal
}

/** A revolve frame at (u, v): the radial direction, the normal out of the
 *  part, and the axial place and radius of the surface there. */
function revolveAt(f: RevolveSampleFrame, u: number, v: number): { radial: Vec3; normal: Vec3; t: number; rho: number } {
  const theta = ((f.inner ? -1 : 1) * u) / f.radius
  const side = cross(f.axis, f.seam)
  const c = Math.cos(theta)
  const s = Math.sin(theta)
  const radial: Vec3 = [c * f.seam[0] + s * side[0], c * f.seam[1] + s * side[1], c * f.seam[2] + s * side[2]]
  const cp = Math.cos(f.halfAngle)
  const sp = Math.sin(f.halfAngle)
  const out = f.inner ? -1 : 1
  const normal: Vec3 = [out * (cp * radial[0] - sp * f.axis[0]), out * (cp * radial[1] - sp * f.axis[1]), out * (cp * radial[2] - sp * f.axis[2])]
  return { radial, normal, t: v * cp, rho: f.radius + v * sp }
}

/** A box in the world, mm. */
export interface WorldBox {
  min: Vec3
  max: Vec3
}

/** The part of a scan a texture is read off: its triangles (scan vertex
 *  numbers), the vertices they use, and a BVH over those triangles alone. */
export interface ScanPatch {
  positions: Float32Array
  normals: Float32Array
  indices: Uint32Array
  vertices: Uint32Array
  bvh: MeshBVH
}

/** The scan's triangles inside the region: with `region` (marked vertex
 *  numbers) those whose three corners are marked, as the tint shows them;
 *  with `box` those whose three corners lie in it; with both, both; with
 *  neither, the whole scan. `bvh` may hand over a tree already built over
 *  the whole scan (the worker keeps one) when neither is given. Null when
 *  no triangle is left. */
export function scanPatch(scan: MeshGraph, opts: { region?: Uint32Array; box?: WorldBox; bvh?: MeshBVH } = {}): ScanPatch | null {
  const { region, box } = opts
  const n = scan.vertexCount
  let tris: Uint32Array
  if (!region && !box) {
    tris = scan.indices.slice()
  } else {
    const keep = new Uint8Array(n)
    if (region) {
      for (let i = 0; i < region.length; i++) if (region[i] < n) keep[region[i]] = 1
    } else {
      keep.fill(1)
    }
    if (box) {
      const p = scan.positions
      for (let v = 0; v < n; v++) {
        if (!keep[v]) continue
        const x = p[v * 3], y = p[v * 3 + 1], z = p[v * 3 + 2]
        if (x < box.min[0] || y < box.min[1] || z < box.min[2] || x > box.max[0] || y > box.max[1] || z > box.max[2]) keep[v] = 0
      }
    }
    let count = 0
    for (let v = 0; v < n; v++) if (keep[v]) count++
    const list = new Uint32Array(count)
    for (let v = 0, k = 0; v < n; v++) if (keep[v]) list[k++] = v
    tris = trianglesWithin(scan.indices, list, n)
  }
  if (tris.length === 0) return null
  const used = new Uint8Array(n)
  for (let i = 0; i < tris.length; i++) used[tris[i]] = 1
  let count = 0
  for (let v = 0; v < n; v++) if (used[v]) count++
  const vertices = new Uint32Array(count)
  for (let v = 0, k = 0; v < n; v++) if (used[v]) vertices[k++] = v
  // buildSolidIndex reorders the index it is given in place: it gets a copy
  // of its own (or the slice above), never the scan's.
  const bvh = !region && !box && opts.bvh ? opts.bvh : buildSolidIndex(scan.positions, tris)
  return { positions: scan.positions, normals: scan.normals, indices: tris, vertices, bvh }
}

/** Every k-th of the patch's vertices, to at most `most`: what a fit or a
 *  statistic needs, at a cost that does not grow with the scan. */
export function sampleVertices(vertices: Uint32Array, most: number): Uint32Array {
  if (vertices.length <= most) return vertices
  const step = vertices.length / most
  const out = new Uint32Array(most)
  for (let i = 0; i < most; i++) out[i] = vertices[Math.floor(i * step)]
  return out
}

/** The round steps of a decade a cell is rounded down to, as the app rounds
 *  its own grids up (field/stats' niceCeil). */
const NICE_STEPS = [10, 8, 6, 5, 4, 3, 2.5, 2, 1.5, 1.2, 1]

/** The largest round number at or below x. */
function niceFloor(x: number): number {
  if (!(x > 0)) return 0
  const exp = Math.floor(Math.log10(x))
  const p = 10 ** exp
  const m = x / p
  const step = NICE_STEPS.find((s) => s <= m + 1e-9) ?? 1
  return Number((step * p).toPrecision(6))
}

/** The cell a texture is best read at off this mesh, mm: half its mean edge
 *  length, rounded down to a round number. A scan holds no
 *  detail finer than its vertices lie apart, so a finer cell only reads the
 *  flat triangles between them; half of it keeps everything the scan does,
 *  as sampling twice per wavelength keeps a signal. */
export function suggestCell(positions: Float32Array, indices: Uint32Array): number {
  const edge = meanEdgeLength(positions, indices)
  return niceFloor(edge / 2) || edge / 2
}

/** A grid's placement: cols × rows cells of `cell` mm from (u0, v0). */
export interface GridPlace {
  u0: number
  v0: number
  cols: number
  rows: number
  cell: number
}

/** The grid of `cell` mm over [uLo, uHi] × [vLo, vHi], centred on it; the
 *  cell widened, in steps of a hundredth, until there are no more than
 *  `most` cells. */
export function gridOverRange(uLo: number, uHi: number, vLo: number, vHi: number, cell: number, most: number): GridPlace & { widened: boolean } {
  const du = Math.max(uHi - uLo, 1e-6)
  const dv = Math.max(vHi - vLo, 1e-6)
  let c = cell
  let widened = false
  while (Math.ceil(du / c) * Math.ceil(dv / c) > most) {
    // Up a hundredth, then up to three figures, so a widened cell reads as
    // a plain number and never rounds back under the limit.
    const p = 10 ** (Math.floor(Math.log10(c * 1.01)) - 2)
    c = Number((Math.ceil((c * 1.01) / p) * p).toPrecision(3))
    widened = true
  }
  const cols = Math.max(1, Math.ceil(du / c))
  const rows = Math.max(1, Math.ceil(dv / c))
  return { u0: (uLo + uHi) / 2 - (cols * c) / 2, v0: (vLo + vHi) / 2 - (rows * c) / 2, cols, rows, cell: c, widened }
}

/** Heights off a plane frame over a grid, along its normal, positive out:
 *  each cell's ray starts `hi` mm out along the normal and runs back to
 *  `lo`, and the first surface it meets in that band is its height; NaN
 *  where it meets none. */
export function extractPlane(bvh: MeshBVH, frame: Pick<PlaneSampleFrame, 'origin' | 'basisU' | 'basisV' | 'normal'>, grid: GridPlace, lo: number, hi: number): Float32Array {
  const rays = sheetRays(frame, grid, lo, hi)
  const out = firstHits(bvh, rays)
  for (let i = 0; i < out.length; i++) out[i] = hi - out[i]
  return out
}

/** Heights off a cylinder or cone over a grid in its own (u, v), along the
 *  surface's normal, positive out of the part: each cell's ray starts
 *  `reach` mm out of the part off the surface and runs `2·reach` back in.
 *  In a bore the start stays short of the axis. NaN where a ray meets
 *  nothing. These rays are not parallel, so they are cast one by one here
 *  rather than as a ray grid. */
export function extractRevolve(bvh: MeshBVH, frame: RevolveSampleFrame, grid: Pick<GridPlace, 'cols' | 'rows' | 'cell'>, reach: number): Float32Array {
  const { cols, rows, cell } = grid
  const out = new Float32Array(cols * rows).fill(Number.NaN)
  const origin = new THREE.Vector3()
  const dir = new THREE.Vector3()
  const ray = new THREE.Ray(origin, dir)
  for (let r = 0; r < rows; r++) {
    const v = frame.v0 + (r + 0.5) * cell
    for (let c = 0; c < cols; c++) {
      const u = frame.u0 + (c + 0.5) * cell
      const { radial, normal, t, rho } = revolveAt(frame, u, v)
      // Out of a bore is towards the axis: the ray must not start past it.
      const H = frame.inner ? Math.min(reach, 0.95 * rho) : reach
      if (!(H > 0)) continue
      const o = frame.origin
      origin.set(
        o[0] + t * frame.axis[0] + rho * radial[0] + H * normal[0],
        o[1] + t * frame.axis[1] + rho * radial[1] + H * normal[1],
        o[2] + t * frame.axis[2] + rho * radial[2] + H * normal[2],
      )
      dir.set(-normal[0], -normal[1], -normal[2])
      const hit = bvh.raycastFirst(ray, THREE.DoubleSide, 0, H + reach)
      if (hit) out[r * cols + c] = H - hit.distance
    }
  }
  return out
}

/** The patch's vertices in a revolve frame's terms, before its seam and
 *  its v0 are set: each one's angle round the axis from `ref` (radians, the
 *  way u runs) and its length along the surface from the frame's origin
 *  ring. */
export function revolveCoordinates(positions: Float32Array, idx: ArrayLike<number>, frame: Omit<RevolveSampleFrame, 'u0' | 'v0' | 'seam'>, ref: Vec3): { angle: Float64Array; along: Float64Array } {
  const side = cross(frame.axis, ref)
  const n = idx.length
  const angle = new Float64Array(n)
  const along = new Float64Array(n)
  const cp = Math.cos(frame.halfAngle)
  const sp = Math.sin(frame.halfAngle)
  const sense = frame.inner ? -1 : 1
  for (let i = 0; i < n; i++) {
    const j = idx[i] * 3
    const d: Vec3 = [positions[j] - frame.origin[0], positions[j + 1] - frame.origin[1], positions[j + 2] - frame.origin[2]]
    const t = dot(d, frame.axis)
    const w: Vec3 = [d[0] - t * frame.axis[0], d[1] - t * frame.axis[1], d[2] - t * frame.axis[2]]
    const rho = Math.hypot(w[0], w[1], w[2])
    angle[i] = sense * Math.atan2(dot(w, side), dot(w, ref))
    // The foot on the surface's slant line, as a length along it from the
    // origin ring: the point (t, ρ) projected onto (cos φ, sin φ) from (0, r).
    along[i] = t * cp + (rho - frame.radius) * sp
  }
  return { angle, along }
}

/** The arc of angles a set of points round an axis covers: the largest gap
 *  between neighbouring angles is where they are not, and the arc runs from
 *  its end round to its start. A ring all round leaves a gap no wider than
 *  its spacing, and the arc is then the whole turn from there. */
export function coveredArc(angles: Float64Array): { start: number; span: number } {
  const n = angles.length
  if (n === 0) return { start: 0, span: 0 }
  const a = Float64Array.from(angles, (x) => ((x % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)).sort()
  let gap = a[0] + 2 * Math.PI - a[n - 1]
  let start = a[0]
  for (let i = 1; i < n; i++) {
    const g = a[i] - a[i - 1]
    if (g > gap) {
      gap = g
      start = a[i]
    }
  }
  return { start, span: 2 * Math.PI - gap }
}
