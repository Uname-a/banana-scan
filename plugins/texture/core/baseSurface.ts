// SPDX-License-Identifier: AGPL-3.0-only
// i18n-ok-file: English from before the workspace had a word list (../words), to be moved there.
// What is shape and what is texture. The surface under a texture is taken
// to be one of a few simple bases, fitted to the region, and the texture is
// the heights off it:
//
// - plane: a flat swatch, the best plane through the region;
// - curved: the quadric of heightSurface over that plane — a dome, a bowl,
//   a saddle, a gentle bend — the heights read along the plane's normal and
//   turned onto the quadric's own normal;
// - cylinder or cone: a fitted element, the region unrolled off it (u the
//   arc round the axis, v the length along the surface), so a knurled
//   handle comes off true to size;
// - follow: whatever shape there is, taken off by a Gaussian filter of a
//   cutoff the user sets (reliefGrid): what is wider than it is shape, what
//   is narrower texture.
//
// The automatic pick takes the simplest base that holds. Each parametric
// base is fitted to the region's vertices and its RMS read over them; the
// lowest stands for the texture and the noise, which no base takes away,
// and a simpler base holds when what it leaves beyond that lowest (in
// quadrature: the shape it misses) is within twice the scan's scatter or
// half the lowest. The relief off the base taken is then checked for shape
// left in it — long waves no parametric base explains, a handle that swells
// — and when there is, follow takes it off on the same frame.
//
// Built from the app's fits named above, least squares for the grid's
// polynomials, and the first fundamental form for the quadric's normal;
// nothing copied.

import { axisFromNormals, cylinderResidual, fitCylinderClipped, fitCylinderOnAxis } from '../../../src/core/fit/cylinder'
import { coneAxisFromNormals, coneResidual, fitConeClipped, fitConeOnAxis } from '../../../src/core/fit/cone'
import { fitHeight, patchFrame, type SurfaceFrame } from '../../../src/core/fit/heightSurface'
import { orthoBasis, rmsOver, solveLinear, symmetricEigen3 } from '../../../src/core/fit/linalg'
import type { Cone, Cylinder, Vec3 } from '../../../src/core/types'
import { cross, dot, normalize } from '../../../src/core/vec'
import {
  coveredArc,
  extractPlane,
  extractRevolve,
  gridOverRange,
  revolveCoordinates,
  sampleVertices,
  type GridPlace,
  type PlaneSampleFrame,
  type RevolveSampleFrame,
  type SampleFrame,
  type ScanPatch,
} from './extract'
import { fieldStats } from './heightField'
import { defaultShapeWidth, highPass, shapeLeft, type CaptureWarning } from './signal'
import type { HeightField } from './types'

export type BaseKind = 'plane' | 'curved' | 'cylinder' | 'cone' | 'follow'
export type BaseChoice = BaseKind | 'auto'
type Parametric = Exclude<BaseKind, 'follow'>

/** The base a relief was read off. `rms` is the relief's RMS about its
 *  mean over the field (texture, scatter and any shape left), mm; `fitRms`
 *  the fit's own over the region's vertices. */
export type BaseSurface =
  | { kind: 'plane'; origin: Vec3; normal: Vec3; rms: number; fitRms: number }
  /** h = a + b·u + c·v + d·u² + e·u·v + f·v² over the frame, mm. */
  | { kind: 'curved'; frame: SurfaceFrame; coefficients: [number, number, number, number, number, number]; rms: number; fitRms: number }
  | { kind: 'cylinder'; point: Vec3; axis: Vec3; radius: number; inner: boolean; rms: number; fitRms: number }
  /** `radius` at `point`, growing along `axis` at `halfAngleDeg`. */
  | { kind: 'cone'; point: Vec3; axis: Vec3; radius: number; halfAngleDeg: number; inner: boolean; rms: number; fitRms: number }
  /** Shape taken off by a Gaussian of cutoff `width` mm, over a plane or
   *  unrolled off a cylinder or cone. */
  | { kind: 'follow'; width: number; on: 'plane' | 'cylinder' | 'cone'; rms: number }

/** One parametric base as the automatic pick weighed it: its RMS over the
 *  region's vertices, the shape it misses beyond the lowest (mm), and
 *  whether that is within the tolerance. */
export interface BaseCandidate {
  kind: Parametric
  rms: number
  shapeError: number
  holds: boolean
}

/** Why the automatic pick took what it did: `simplestHolds` — the simplest
 *  base whose missed shape is within `tolerance`; `shapeLeft` — that base
 *  still left `shape` mm RMS of long waves in the relief, and follow took
 *  them off; `onlyFit` — no other base could be fitted. */
export interface AutoChoice {
  picked: BaseKind
  reason: 'simplestHolds' | 'shapeLeft' | 'onlyFit'
  candidates: BaseCandidate[]
  lowest: number
  noise: number
  tolerance: number
  shape: number
}

export interface Lifted {
  base: BaseSurface
  frame: SampleFrame
  /** The heights off the base, mm, positive out of the part. */
  field: HeightField
  warnings: CaptureWarning[]
  auto?: AutoChoice
}

export interface LiftOptions {
  /** The cell asked for, mm. */
  cell: number
  /** The most cells; the cell is widened to keep to it. */
  maxCells: number
  /** follow's cutoff, mm; a third of the field's shorter side by default. */
  followWidth?: number
  /** The scan's scatter, an RMS, mm: what the automatic pick allows a base
   *  to miss by. */
  noise: number
}

/** A capture that cannot be made: the region's points lie in a line or
 *  less (`degenerate`), or none of its rays met it (`empty`). */
export class CaptureError extends Error {
  constructor(readonly code: 'degenerate' | 'empty' | 'noRegion') {
    super(`texture capture: ${code}`)
  }
}

/** How many of the region's vertices a fit is made on. */
const FIT_MOST = 8000
/** A cylinder or cone whose radius passes this many times the region's
 *  size is a flat patch, not the surface of one. */
const PLAUSIBLE_RADIUS = 20
/** A simpler base holds when the shape it misses is within this many times
 *  the scatter, or this share of the lowest RMS. */
const HOLD_NOISE_TIMES = 2
const HOLD_SHARE = 0.5
/** Shape is left in a relief past this many times the scatter and this
 *  share of its own RMS (as signal.ts warns of it). */
const SHAPE_NOISE_TIMES = 3
const SHAPE_SHARE = 0.35
/** Seen square onto a plane, a surface steeper than this is foreshortened
 *  enough to say. */
const STEEP_DEG = 35
/** A cone unrolled at its middle ring is said to stretch past this share. */
const STRETCH_SAY = 0.05

/** The points `idx` names, xyz each, as a fit takes them. */
function gather(positions: Float32Array, idx: Uint32Array): Float64Array {
  const out = new Float64Array(idx.length * 3)
  for (let i = 0; i < idx.length; i++) {
    out[i * 3] = positions[idx[i] * 3]
    out[i * 3 + 1] = positions[idx[i] * 3 + 1]
    out[i * 3 + 2] = positions[idx[i] * 3 + 2]
  }
  return out
}

/** The diagonal of the box round the points `idx` names. */
function diagonalOf(positions: Float32Array, idx: Uint32Array): number {
  const lo = [Infinity, Infinity, Infinity]
  const hi = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < idx.length; i++) {
    for (let k = 0; k < 3; k++) {
      const x = positions[idx[i] * 3 + k]
      if (x < lo[k]) lo[k] = x
      if (x > hi[k]) hi[k] = x
    }
  }
  return Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2])
}

/** The three directions the points spread along, most first: a handle's
 *  length is its axis more often than not, so they seed the fits beside the
 *  normals' own estimate, which a coarse texture's facets can tip. */
function principalAxes(positions: Float32Array, idx: Uint32Array): Vec3[] {
  let mx = 0, my = 0, mz = 0
  for (let i = 0; i < idx.length; i++) {
    mx += positions[idx[i] * 3]
    my += positions[idx[i] * 3 + 1]
    mz += positions[idx[i] * 3 + 2]
  }
  const n = Math.max(1, idx.length)
  mx /= n
  my /= n
  mz /= n
  let xx = 0, xy = 0, xz = 0, yy = 0, yz = 0, zz = 0
  for (let i = 0; i < idx.length; i++) {
    const x = positions[idx[i] * 3] - mx, y = positions[idx[i] * 3 + 1] - my, z = positions[idx[i] * 3 + 2] - mz
    xx += x * x
    xy += x * y
    xz += x * z
    yy += y * y
    yz += y * z
    zz += z * z
  }
  const { vectors } = symmetricEigen3([xx, xy, xz, xy, yy, yz, xz, yz, zz])
  return [vectors[2], vectors[1], vectors[0]]
}

/** The mean of the vertex normals `idx` names. */
function meanNormal(normals: Float32Array, idx: Uint32Array): Vec3 {
  const m: Vec3 = [0, 0, 0]
  for (let i = 0; i < idx.length; i++) for (let k = 0; k < 3; k++) m[k] += normals[idx[i] * 3 + k]
  return m
}

// ---- Square onto a plane -------------------------------------------------------

interface PlaneSampling {
  frame: PlaneSampleFrame
  grid: GridPlace
  heights: Float32Array
  widened: boolean
  /** The region's vertices off the plane: RMS, and the quadric's. */
  planeRms: number
  quadricRms: number
}

/** The region's best plane as a frame, its normal out of the part (the way
 *  the vertex normals lean), centred on the region's extent across it. */
function planeFrameOf(patch: ScanPatch, sample: Uint32Array): { frame: SurfaceFrame; points: Float64Array } {
  const points = gather(patch.positions, sample)
  const fr = patchFrame(points)
  if (!fr) throw new CaptureError('degenerate')
  // Turned over, v turns with the normal so u × v stays out of the part and
  // the texture does not come off mirrored.
  if (dot(meanNormal(patch.normals, sample), fr.normal) < 0) {
    fr.normal = [-fr.normal[0], -fr.normal[1], -fr.normal[2]]
    fr.basisV = [-fr.basisV[0], -fr.basisV[1], -fr.basisV[2]]
  }
  return { frame: fr, points }
}

/** Heights over the region square onto its best plane. */
function samplePlane(patch: ScanPatch, opts: LiftOptions): PlaneSampling {
  const sample = sampleVertices(patch.vertices, FIT_MOST)
  const { frame: fr, points } = planeFrameOf(patch, sample)
  const planeFit = fitHeight(points, fr, 'plane')
  const quadricFit = fitHeight(points, fr, 'quadric')
  const p = patch.positions
  let uLo = Infinity, uHi = -Infinity, vLo = Infinity, vHi = -Infinity, hLo = Infinity, hHi = -Infinity
  for (let i = 0; i < patch.vertices.length; i++) {
    const j = patch.vertices[i] * 3
    const d: Vec3 = [p[j] - fr.origin[0], p[j + 1] - fr.origin[1], p[j + 2] - fr.origin[2]]
    const u = dot(d, fr.basisU), v = dot(d, fr.basisV), h = dot(d, fr.normal)
    if (u < uLo) uLo = u
    if (u > uHi) uHi = u
    if (v < vLo) vLo = v
    if (v > vHi) vHi = v
    if (h < hLo) hLo = h
    if (h > hHi) hHi = h
  }
  const g = gridOverRange(uLo, uHi, vLo, vHi, opts.cell, opts.maxCells)
  // The frame's origin moved to the grid's middle, so the polynomials fitted
  // over it are well conditioned and their coefficients read at the middle.
  const uc = g.u0 + (g.cols * g.cell) / 2
  const vc = g.v0 + (g.rows * g.cell) / 2
  const origin: Vec3 = [0, 1, 2].map((k) => fr.origin[k] + uc * fr.basisU[k] + vc * fr.basisV[k]) as Vec3
  const grid: GridPlace = { u0: g.u0 - uc, v0: g.v0 - vc, cols: g.cols, rows: g.rows, cell: g.cell }
  const frame: PlaneSampleFrame = { kind: 'plane', origin, basisU: fr.basisU, basisV: fr.basisV, normal: fr.normal, u0: grid.u0, v0: grid.v0 }
  const margin = 2 * g.cell + 0.01 * (hHi - hLo)
  const heights = extractPlane(patch.bvh, frame, grid, hLo - margin, hHi + margin)
  return { frame, grid, heights, widened: g.widened, planeRms: planeFit?.rms ?? Infinity, quadricRms: quadricFit?.rms ?? Infinity }
}

/** A plane (order 1) or quadric (order 2) in (u, v) fitted to the grid's
 *  heights by least squares: [a, b, c] or [a, b, c, d, e, f] of a + b·u +
 *  c·v + d·u² + e·u·v + f·v². Solved on u and v scaled to about one. */
function fitGridPoly(heights: Float32Array, grid: GridPlace, order: 1 | 2): number[] | null {
  const k = order === 1 ? 3 : 6
  const s = Math.max(grid.cols, grid.rows) * grid.cell * 0.5 || 1
  const ata = new Float64Array(k * k)
  const atb = new Float64Array(k)
  const t = new Float64Array(k)
  let n = 0
  for (let r = 0; r < grid.rows; r++) {
    const y = (grid.v0 + (r + 0.5) * grid.cell) / s
    for (let c = 0; c < grid.cols; c++) {
      const h = heights[r * grid.cols + c]
      if (Number.isNaN(h)) continue
      const x = (grid.u0 + (c + 0.5) * grid.cell) / s
      t[0] = 1
      t[1] = x
      t[2] = y
      if (k === 6) {
        t[3] = x * x
        t[4] = x * y
        t[5] = y * y
      }
      for (let i = 0; i < k; i++) {
        atb[i] += t[i] * h
        for (let j = 0; j < k; j++) ata[i * k + j] += t[i] * t[j]
      }
      n++
    }
  }
  if (n <= k) return null
  const x = solveLinear(k, ata, atb)
  if (!x || ![...x].every(Number.isFinite)) return null
  const out = [x[0], x[1] / s, x[2] / s]
  if (k === 6) out.push(x[3] / (s * s), x[4] / (s * s), x[5] / (s * s))
  return out
}

/** Each cell's (u, v) in a grid. */
function eachCell(grid: GridPlace, f: (i: number, u: number, v: number) => void): void {
  for (let r = 0; r < grid.rows; r++) {
    const v = grid.v0 + (r + 0.5) * grid.cell
    for (let c = 0; c < grid.cols; c++) f(r * grid.cols + c, grid.u0 + (c + 0.5) * grid.cell, v)
  }
}

/** The share of read cells whose base slopes past STEEP_DEG off the frame,
 *  from the tangent of each one's slope, and the steepest, degrees. */
function steepWarning(tanSlope: Float32Array, heights: Float32Array): CaptureWarning | null {
  const limit = Math.tan((STEEP_DEG * Math.PI) / 180)
  let n = 0
  let steep = 0
  let most = 0
  for (let i = 0; i < tanSlope.length; i++) {
    if (Number.isNaN(heights[i]) || Number.isNaN(tanSlope[i])) continue
    n++
    if (tanSlope[i] > limit) steep++
    if (tanSlope[i] > most) most = tanSlope[i]
  }
  if (n === 0 || steep === 0) return null
  return { code: 'steep', share: steep / n, maxDeg: (Math.atan(most) * 180) / Math.PI, limitDeg: STEEP_DEG }
}

/** The slope of a base given as heights over a grid, by central
 *  differences where both neighbours have one (one side where not). */
function slopeOfHeights(base: Float32Array, grid: GridPlace): Float32Array {
  const { cols, rows, cell } = grid
  const out = new Float32Array(cols * rows).fill(Number.NaN)
  const d = (i: number, a: number, b: number, ok1: boolean, ok2: boolean): number => {
    const x = ok1 ? base[a] : Number.NaN
    const y = ok2 ? base[b] : Number.NaN
    if (!Number.isNaN(x) && !Number.isNaN(y)) return (y - x) / (2 * cell)
    if (!Number.isNaN(y)) return (y - base[i]) / cell
    if (!Number.isNaN(x)) return (base[i] - x) / cell
    return 0
  }
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c
      if (Number.isNaN(base[i])) continue
      const du = d(i, i - 1, i + 1, c > 0, c + 1 < cols)
      const dv = d(i, i - cols, i + cols, r > 0, r + 1 < rows)
      out[i] = Math.hypot(du, dv)
    }
  }
  return out
}

function relativeRms(values: Float32Array): number {
  return fieldStats({ cols: values.length, rows: 1, cell: 1, heights: values }).rms || 0
}

function liftPlane(ps: PlaneSampling): Lifted {
  const { frame, grid, heights } = ps
  const k = fitGridPoly(heights, grid, 1) ?? [0, 0, 0]
  const relief = new Float32Array(heights.length).fill(Number.NaN)
  eachCell(grid, (i, u, v) => {
    if (!Number.isNaN(heights[i])) relief[i] = heights[i] - (k[0] + k[1] * u + k[2] * v)
  })
  const n = normalize([0, 1, 2].map((j) => frame.normal[j] - k[1] * frame.basisU[j] - k[2] * frame.basisV[j]) as Vec3) ?? frame.normal
  const origin: Vec3 = [0, 1, 2].map((j) => frame.origin[j] + k[0] * frame.normal[j]) as Vec3
  const field: HeightField = { cols: grid.cols, rows: grid.rows, cell: grid.cell, heights: relief }
  return { base: { kind: 'plane', origin, normal: n, rms: relativeRms(relief), fitRms: ps.planeRms }, frame, field, warnings: [] }
}

function liftCurved(ps: PlaneSampling): Lifted {
  const { frame, grid, heights } = ps
  const k = fitGridPoly(heights, grid, 2) ?? [0, 0, 0, 0, 0, 0]
  const relief = new Float32Array(heights.length).fill(Number.NaN)
  const tanSlope = new Float32Array(heights.length).fill(Number.NaN)
  eachCell(grid, (i, u, v) => {
    if (Number.isNaN(heights[i])) return
    const q = k[0] + k[1] * u + k[2] * v + k[3] * u * u + k[4] * u * v + k[5] * v * v
    const qu = k[1] + 2 * k[3] * u + k[4] * v
    const qv = k[2] + k[4] * u + 2 * k[5] * v
    const g = Math.hypot(qu, qv)
    tanSlope[i] = g
    // Read along the frame's normal, the height off a sloping quadric is
    // longer than along the quadric's own normal by 1/cos of the slope.
    relief[i] = (heights[i] - q) / Math.sqrt(1 + g * g)
  })
  const field: HeightField = { cols: grid.cols, rows: grid.rows, cell: grid.cell, heights: relief }
  const steep = steepWarning(tanSlope, heights)
  const surface: SurfaceFrame = { origin: frame.origin, basisU: frame.basisU, basisV: frame.basisV, normal: frame.normal }
  return {
    base: { kind: 'curved', frame: surface, coefficients: k as [number, number, number, number, number, number], rms: relativeRms(relief), fitRms: ps.quadricRms },
    frame,
    field,
    warnings: steep ? [steep] : [],
  }
}

// ---- Round an axis -------------------------------------------------------------

export interface RevolveFit {
  kind: 'cylinder' | 'cone'
  point: Vec3
  axis: Vec3
  radius: number
  halfAngle: number
  inner: boolean
  /** RMS over the fit's sample, every point counted. */
  rms: number
  residual: (x: number, y: number, z: number) => number
}

/** The least and the most distance of the points `idx` names from an
 *  axis. */
function radialRange(positions: Float32Array, idx: Uint32Array, point: Vec3, axis: Vec3): [number, number] {
  let lo = Infinity
  let hi = 0
  for (let i = 0; i < idx.length; i++) {
    const j = idx[i] * 3
    const d: Vec3 = [positions[j] - point[0], positions[j + 1] - point[1], positions[j + 2] - point[2]]
    const t = dot(d, axis)
    const rho = Math.hypot(d[0] - t * axis[0], d[1] - t * axis[1], d[2] - t * axis[2])
    if (rho < lo) lo = rho
    if (rho > hi) hi = rho
  }
  return [lo, hi]
}

/** A region reaching in towards the axis is no cylinder's wall: a hill's
 *  top fits a cone through its apex, and unrolled there the arc would
 *  stretch without bound. A cylinder's points keep to over half its radius
 *  from the axis, a cone's to over a quarter of the widest. */
const CYLINDER_NEAREST = 0.5
const CONE_NEAREST = 0.25

/** Whether the region faces away from the axis (a handle) or towards it (a
 *  bore), by the way its vertex normals lean against the radius. */
function facesIn(positions: Float32Array, normals: Float32Array, idx: Uint32Array, point: Vec3, axis: Vec3): boolean {
  let s = 0
  for (let i = 0; i < idx.length; i++) {
    const j = idx[i] * 3
    const d: Vec3 = [positions[j] - point[0], positions[j + 1] - point[1], positions[j + 2] - point[2]]
    const t = dot(d, axis)
    s += (d[0] - t * axis[0]) * normals[j] + (d[1] - t * axis[1]) * normals[j + 1] + (d[2] - t * axis[2]) * normals[j + 2]
  }
  return s < 0
}

/** The region's cylinder: fitted from each seed axis — the normals' (every
 *  normal of a cylinder is square to its axis) and the directions the
 *  points spread along — clipped at 3σ, and the one nearest the points
 *  over all of them kept. Null when none is plausible. */
export function fitRegionCylinder(patch: ScanPatch, sample = sampleVertices(patch.vertices, FIT_MOST)): RevolveFit | null {
  const { positions, normals } = patch
  const diag = diagonalOf(positions, sample)
  const seeds: Vec3[] = []
  const fromNormals = axisFromNormals(normals, sample)
  if (fromNormals) seeds.push(fromNormals)
  seeds.push(...principalAxes(positions, sample))
  let best: RevolveFit | null = null
  for (const seed of seeds) {
    const c0 = fitCylinderOnAxis(positions, sample, seed)
    if (!c0) continue
    const fit = fitCylinderClipped(positions, sample, c0, 3)
    if (!fit) continue
    const c: Cylinder = fit.cylinder
    if (!(c.r > 0 && c.r < PLAUSIBLE_RADIUS * diag)) continue
    const point: Vec3 = [c.px, c.py, c.pz]
    const axis: Vec3 = [c.ax, c.ay, c.az]
    if (radialRange(positions, sample, point, axis)[0] < CYLINDER_NEAREST * c.r) continue
    const residual = (x: number, y: number, z: number) => cylinderResidual(c, x, y, z)
    const rms = rmsOver(positions, sample, residual)
    if (best && !(rms < best.rms)) continue
    best = { kind: 'cylinder', point, axis, radius: c.r, halfAngle: 0, inner: facesIn(positions, normals, sample, point, axis), rms, residual }
  }
  return best
}

/** The region's cone, as the cylinder: seeded by the normals' axis (a
 *  cone's normals all meet it at one angle), the cylinder's when there is
 *  one, and the spread directions. */
export function fitRegionCone(patch: ScanPatch, sample = sampleVertices(patch.vertices, FIT_MOST), cylinderAxis?: Vec3): RevolveFit | null {
  const { positions, normals } = patch
  const diag = diagonalOf(positions, sample)
  const seeds: Vec3[] = []
  const fromNormals = coneAxisFromNormals(normals, sample)
  if (fromNormals) seeds.push(fromNormals)
  if (cylinderAxis) seeds.push(cylinderAxis)
  seeds.push(...principalAxes(positions, sample))
  let best: RevolveFit | null = null
  for (const seed of seeds) {
    const c0 = fitConeOnAxis(positions, sample, seed)
    if (!c0) continue
    const fit = fitConeClipped(positions, sample, c0, 3)
    if (!fit) continue
    const c: Cone = fit.cone
    if (!(c.r > 0 && c.r < PLAUSIBLE_RADIUS * diag && c.phi < (80 * Math.PI) / 180)) continue
    const point: Vec3 = [c.px, c.py, c.pz]
    const axis: Vec3 = [c.ax, c.ay, c.az]
    const [near, far] = radialRange(positions, sample, point, axis)
    if (near < CONE_NEAREST * far) continue
    const residual = (x: number, y: number, z: number) => coneResidual(c, x, y, z)
    const rms = rmsOver(positions, sample, residual)
    if (best && !(rms < best.rms)) continue
    best = { kind: 'cone', point, axis, radius: c.r, halfAngle: c.phi, inner: facesIn(positions, normals, sample, point, axis), rms, residual }
  }
  return best
}

interface RevolveSampling {
  frame: RevolveSampleFrame
  grid: GridPlace
  heights: Float32Array
  widened: boolean
  /** How far off true size the arc is at the ends, a share (cone only). */
  stretch: number
}

/** The region unrolled off its cylinder or cone. The seam is put in the
 *  widest gap round the axis the region leaves, so a part-round region
 *  comes off in one piece; a region all round comes off as the whole turn,
 *  2πr wide to within half a cell. The origin is moved to the middle of
 *  the region's length, where a cone's arc is read at its true size. */
function sampleRevolve(patch: ScanPatch, fit: RevolveFit, opts: LiftOptions, sample: Uint32Array): RevolveSampling | null {
  const axis = normalize(fit.axis)
  if (!axis) return null
  const phi = fit.halfAngle
  const ref = orthoBasis(axis)[0]
  const { angle, along } = revolveCoordinates(patch.positions, patch.vertices, { kind: 'revolve', origin: fit.point, axis, radius: fit.radius, halfAngle: phi, inner: fit.inner }, ref)
  const arc = coveredArc(angle)
  let sLo = Infinity
  let sHi = -Infinity
  for (let i = 0; i < along.length; i++) {
    if (along[i] < sLo) sLo = along[i]
    if (along[i] > sHi) sHi = along[i]
  }
  const mid = (sLo + sHi) / 2
  const R = fit.radius + mid * Math.sin(phi)
  if (!(R > 0)) return null
  const origin: Vec3 = [0, 1, 2].map((k) => fit.point[k] + mid * Math.cos(phi) * axis[k]) as Vec3
  const theta = (fit.inner ? -1 : 1) * arc.start
  const side = cross(axis, ref)
  const seam: Vec3 = [0, 1, 2].map((k) => Math.cos(theta) * ref[k] + Math.sin(theta) * side[k]) as Vec3
  const full = arc.span * R > 2 * Math.PI * R - 3 * opts.cell
  const uHi = full ? 2 * Math.PI * R : arc.span * R + opts.cell
  const uLo = full ? 0 : -opts.cell
  const g = gridOverRange(uLo, uHi, sLo - mid - opts.cell, sHi - mid + opts.cell, opts.cell, opts.maxCells)
  const grid: GridPlace = { u0: g.u0, v0: g.v0, cols: g.cols, rows: g.rows, cell: g.cell }
  if (full) {
    grid.cols = Math.max(1, Math.round((2 * Math.PI * R) / g.cell))
    grid.u0 = 0
  }
  let worst = 0
  for (let i = 0; i < sample.length; i++) {
    const j = sample[i] * 3
    const e = Math.abs(fit.residual(patch.positions[j], patch.positions[j + 1], patch.positions[j + 2]))
    if (Number.isFinite(e) && e > worst) worst = e
  }
  const reach = 1.5 * worst + 2 * grid.cell
  const frame: RevolveSampleFrame = { kind: 'revolve', origin, axis, seam, radius: R, halfAngle: phi, inner: fit.inner, u0: grid.u0, v0: grid.v0 }
  const heights = extractRevolve(patch.bvh, frame, grid, reach)
  const vEnd = Math.max(Math.abs(grid.v0), Math.abs(grid.v0 + grid.rows * grid.cell))
  return { frame, grid, heights, widened: g.widened, stretch: (vEnd * Math.sin(phi)) / R }
}

function liftRevolve(fit: RevolveFit, rs: RevolveSampling): Lifted {
  const { frame, grid, heights } = rs
  const field: HeightField = { cols: grid.cols, rows: grid.rows, cell: grid.cell, heights }
  const warnings: CaptureWarning[] = rs.stretch > STRETCH_SAY ? [{ code: 'stretched', most: rs.stretch }] : []
  const rms = relativeRms(heights)
  const common = { point: frame.origin, axis: frame.axis, radius: frame.radius, inner: frame.inner, rms, fitRms: fit.rms }
  const base: BaseSurface = fit.kind === 'cylinder' ? { kind: 'cylinder', ...common } : { kind: 'cone', ...common, halfAngleDeg: (fit.halfAngle * 180) / Math.PI }
  return { base, frame, field, warnings }
}

// ---- Follow the shape ----------------------------------------------------------

/** The heights sampled on a frame with everything wider than `width` taken
 *  off. On a plane frame the slope of what was taken off says where the
 *  texture is foreshortened. */
function liftFollow(heights: Float32Array, grid: GridPlace, frame: SampleFrame, width: number, on: 'plane' | 'cylinder' | 'cone'): Lifted {
  const relief = highPass({ cols: grid.cols, rows: grid.rows, cell: grid.cell, heights }, width)
  const warnings: CaptureWarning[] = []
  if (frame.kind === 'plane') {
    const base = new Float32Array(heights.length)
    for (let i = 0; i < base.length; i++) base[i] = heights[i] - relief[i]
    const steep = steepWarning(slopeOfHeights(base, grid), heights)
    if (steep) warnings.push(steep)
  }
  const field: HeightField = { cols: grid.cols, rows: grid.rows, cell: grid.cell, heights: relief }
  return { base: { kind: 'follow', width, on, rms: relativeRms(relief) }, frame, field, warnings }
}

// ---- The pick ------------------------------------------------------------------

interface Fits {
  plane: PlaneSampling | null
  cylinder: RevolveFit | null
  cone: RevolveFit | null
  sample: Uint32Array
}

/** The simplest parametric base that holds, by the RMS of each over the
 *  region's vertices: plane, cylinder, cone, curved, in that order. */
function pickParametric(fits: Fits, noise: number): Omit<AutoChoice, 'shape'> {
  const rms: Record<Parametric, number> = {
    plane: fits.plane?.planeRms ?? Infinity,
    cylinder: fits.cylinder?.rms ?? Infinity,
    cone: fits.cone?.rms ?? Infinity,
    curved: fits.plane?.quadricRms ?? Infinity,
  }
  const order: Parametric[] = ['plane', 'cylinder', 'cone', 'curved']
  const lowest = Math.min(...order.map((k) => rms[k]))
  const tolerance = Math.max(HOLD_NOISE_TIMES * noise, HOLD_SHARE * lowest)
  const candidates: BaseCandidate[] = order.map((kind) => {
    const shapeError = Math.sqrt(Math.max(0, rms[kind] * rms[kind] - lowest * lowest))
    return { kind, rms: rms[kind], shapeError, holds: Number.isFinite(rms[kind]) && shapeError <= tolerance }
  })
  const fitted = candidates.filter((c) => Number.isFinite(c.rms))
  const first = candidates.find((c) => c.holds)
  return { picked: first?.kind ?? 'plane', reason: fitted.length <= 1 ? 'onlyFit' : 'simplestHolds', candidates, lowest, noise, tolerance }
}

function fitAll(patch: ScanPatch, opts: LiftOptions): Fits {
  const sample = sampleVertices(patch.vertices, FIT_MOST)
  let plane: PlaneSampling | null = null
  try {
    plane = samplePlane(patch, opts)
  } catch (e) {
    if (!(e instanceof CaptureError)) throw e
  }
  const cylinder = fitRegionCylinder(patch, sample)
  const cone = fitRegionCone(patch, sample, cylinder?.axis)
  return { plane, cylinder, cone, sample }
}

/** The relief lifted off a base: `base` one of the five, or `auto` for the
 *  simplest that holds (and follow on its frame when shape is left). A
 *  cylinder or cone that cannot be fitted falls back to the plane, said in
 *  a `baseFailed` warning. follow samples over the frame the automatic pick
 *  would: a plane, or unrolled off a cylinder or cone. */
export function liftRelief(patch: ScanPatch, choice: BaseChoice, opts: LiftOptions): Lifted {
  const widenedNote = (g: { cell: number }, widened: boolean): CaptureWarning[] => (widened ? [{ code: 'widened', asked: opts.cell, cell: g.cell }] : [])

  if (choice === 'plane' || choice === 'curved') {
    const ps = samplePlane(patch, opts)
    const out = choice === 'plane' ? liftPlane(ps) : liftCurved(ps)
    out.warnings.unshift(...widenedNote(ps.grid, ps.widened))
    return out
  }

  if (choice === 'cylinder' || choice === 'cone') {
    const sample = sampleVertices(patch.vertices, FIT_MOST)
    const cyl = fitRegionCylinder(patch, sample)
    const fit = choice === 'cylinder' ? cyl : fitRegionCone(patch, sample, cyl?.axis)
    const rs = fit && sampleRevolve(patch, fit, opts, sample)
    if (!fit || !rs) {
      const ps = samplePlane(patch, opts)
      const out = liftPlane(ps)
      out.warnings.unshift({ code: 'baseFailed', asked: choice, used: 'plane' }, ...widenedNote(ps.grid, ps.widened))
      return out
    }
    const out = liftRevolve(fit, rs)
    out.warnings.unshift(...widenedNote(rs.grid, rs.widened))
    return out
  }

  // auto and follow both weigh the parametric bases first.
  const fits = fitAll(patch, opts)
  if (!fits.plane && !fits.cylinder && !fits.cone) throw new CaptureError('degenerate')
  const pick = pickParametric(fits, opts.noise)
  let lifted: Lifted
  let heights: Float32Array
  let grid: GridPlace
  let on: 'plane' | 'cylinder' | 'cone' = 'plane'
  const revolveFit = pick.picked === 'cylinder' ? fits.cylinder : pick.picked === 'cone' ? fits.cone : null
  const rs = revolveFit ? sampleRevolve(patch, revolveFit, opts, fits.sample) : null
  if (revolveFit && rs) {
    lifted = liftRevolve(revolveFit, rs)
    heights = rs.heights
    grid = rs.grid
    on = revolveFit.kind
    lifted.warnings.unshift(...widenedNote(rs.grid, rs.widened))
  } else {
    const ps = fits.plane ?? samplePlane(patch, opts)
    if (revolveFit) pick.picked = 'plane'
    lifted = pick.picked === 'curved' ? liftCurved(ps) : liftPlane(ps)
    heights = ps.heights
    grid = ps.grid
    lifted.warnings.unshift(...widenedNote(ps.grid, ps.widened))
  }
  if (choice === 'follow') {
    const width = opts.followWidth ?? defaultShapeWidth(lifted.field)
    const out = liftFollow(heights, grid, lifted.frame, width, on)
    out.warnings.unshift(...lifted.warnings.filter((w) => w.code === 'widened' || w.code === 'stretched'))
    return out
  }
  const shape = shapeLeft(lifted.field)
  const auto: AutoChoice = { ...pick, shape }
  if (shape > SHAPE_NOISE_TIMES * opts.noise && shape > SHAPE_SHARE * lifted.base.rms) {
    const width = opts.followWidth ?? defaultShapeWidth(lifted.field)
    const out = liftFollow(heights, grid, lifted.frame, width, on)
    out.warnings.unshift(...lifted.warnings.filter((w) => w.code === 'widened' || w.code === 'stretched'))
    return { ...out, auto: { ...auto, picked: 'follow', reason: 'shapeLeft' } }
  }
  return { ...lifted, auto }
}
