// SPDX-License-Identifier: AGPL-3.0-only
// The surfaces a face of a CAD part lies on, as the STL to CAD workspace
// reads them, and the fits that find them on a few of the mesh's vertices.
//
// A mesh exported from CAD is not measured: every vertex lies on the part's
// true surface, to the precision the file was written in. So a fit here is
// not a best fit through noise but a test: a set of vertices either lies on
// one plane, cylinder, cone, sphere or torus within a hair, or it does not.
// That is what lets a face be told from its neighbour when the two meet
// tangentially, a flat running into a fillet, with no edge on the mesh to
// tell them apart.
//
// A cylinder's or a cone's triangles are cut between its straight lines, so
// every triangle's plane holds the axis direction (a cylinder) or passes
// through the apex (a cone). The axis is read off the triangles' normals on
// that account; a cylinder's centre is then the circle its vertices make seen
// down the axis, and a cone's apex the point nearest all the triangles'
// planes, before the fit is polished on the vertices.

import { refineCylinderGeometric } from '../../../src/core/fit/cylinder'
import { solveLinear, symmetricEigen3 } from '../../../src/core/fit/linalg'
import { refineTorusGeometric, torusResidual } from '../../../src/core/fit/torus'
import { helicoidDistance, helicoidNormal, onHelicoid, sameHelicoid, type Helicoid } from './helicoid'
import type { Cylinder, Plane, Sphere, Torus, Vec3 } from '../../../src/core/types'

/** A cone by its apex: the axis points from the apex into the face, and the
 *  half-angle (radians, 0 < half < π/2) is between the axis and a straight
 *  line of the surface. Only the nappe the axis points into is the surface. */
export interface ApexCone {
  apex: Vec3
  axis: Vec3
  half: number
}

/** `helix`: the flank of a thread — see ./helicoid.ts. */
export type SurfaceKind = 'plane' | 'cylinder' | 'cone' | 'sphere' | 'torus' | 'helix' | 'freeform'

export type Surface =
  | { kind: 'plane'; plane: Plane }
  | { kind: 'cylinder'; cylinder: Cylinder }
  | { kind: 'cone'; cone: ApexCone }
  | { kind: 'sphere'; sphere: Sphere }
  | { kind: 'torus'; torus: Torus }
  | { kind: 'helix'; helix: Helicoid }
  | { kind: 'freeform' }

/** The kinds in the order the panel lists them. */
export const SURFACE_KINDS: readonly SurfaceKind[] = ['plane', 'cylinder', 'cone', 'sphere', 'torus', 'helix', 'freeform']

/** The distance from a point to the surface, unsigned. Infinity for freeform,
 *  which no point is on by formula. */
export function surfaceDistance(s: Surface, x: number, y: number, z: number): number {
  return Math.abs(signedDistance(s, x, y, z))
}

/** The same with its sign: positive on the side surfaceNormal() points to. */
export function signedDistance(s: Surface, x: number, y: number, z: number): number {
  switch (s.kind) {
    case 'plane': {
      const p = s.plane
      return p.nx * x + p.ny * y + p.nz * z - p.d
    }
    case 'cylinder': {
      const c = s.cylinder
      const dx = x - c.px, dy = y - c.py, dz = z - c.pz
      const t = dx * c.ax + dy * c.ay + dz * c.az
      const rx = dx - t * c.ax, ry = dy - t * c.ay, rz = dz - t * c.az
      return Math.sqrt(rx * rx + ry * ry + rz * rz) - c.r
    }
    case 'cone':
      return coneDistance(s.cone, x, y, z)
    case 'sphere': {
      const c = s.sphere
      return Math.hypot(x - c.cx, y - c.cy, z - c.cz) - c.r
    }
    case 'torus':
      return torusResidual(s.torus, x, y, z)
    case 'helix':
      return helicoidDistance(s.helix, x, y, z)
    case 'freeform':
      return Infinity
  }
}

/** Signed distance to the cone's nappe: positive outside it. Behind the apex
 *  the nearest point is the apex itself. */
export function coneDistance(c: ApexCone, x: number, y: number, z: number): number {
  const vx = x - c.apex[0], vy = y - c.apex[1], vz = z - c.apex[2]
  const t = vx * c.axis[0] + vy * c.axis[1] + vz * c.axis[2]
  const rx = vx - t * c.axis[0], ry = vy - t * c.axis[1], rz = vz - t * c.axis[2]
  const rho = Math.sqrt(rx * rx + ry * ry + rz * rz)
  const s = Math.sin(c.half), co = Math.cos(c.half)
  if (t * co + rho * s < 0) return Math.sqrt(vx * vx + vy * vy + vz * vz)
  return rho * co - t * s
}

/** The way the surface faces at the point of it nearest a place, either way
 *  round; null where it has none (freeform, an axis, a centre). */
export function surfaceNormal(s: Surface, x: number, y: number, z: number): Vec3 | null {
  const unit = (a: number, b: number, c: number): Vec3 | null => {
    const l = Math.hypot(a, b, c)
    return l > 1e-12 ? [a / l, b / l, c / l] : null
  }
  /** The way out from an axis, square to it, with the height along it. */
  const out = (px: number, py: number, pz: number, ax: number, ay: number, az: number) => {
    const dx = x - px, dy = y - py, dz = z - pz
    const h = dx * ax + dy * ay + dz * az
    return { h, dir: unit(dx - h * ax, dy - h * ay, dz - h * az) }
  }
  switch (s.kind) {
    case 'plane':
      return [s.plane.nx, s.plane.ny, s.plane.nz]
    case 'cylinder': {
      const c = s.cylinder
      return out(c.px, c.py, c.pz, c.ax, c.ay, c.az).dir
    }
    case 'cone': {
      const { apex, axis, half } = s.cone
      const { dir } = out(...apex, ...axis)
      return dir && unit(...(dir.map((d, i) => d * Math.cos(half) - axis[i] * Math.sin(half)) as Vec3))
    }
    case 'sphere':
      return unit(x - s.sphere.cx, y - s.sphere.cy, z - s.sphere.cz)
    case 'torus': {
      const t = s.torus
      const { dir } = out(t.cx, t.cy, t.cz, t.ax, t.ay, t.az)
      return dir && unit(x - t.cx - t.R * dir[0], y - t.cy - t.R * dir[1], z - t.cz - t.R * dir[2])
    }
    case 'helix': {
      const { rho, theta } = onHelicoid(s.helix, x, y, z)
      return helicoidNormal(s.helix, theta, rho)
    }
    case 'freeform':
      return null
  }
}

/** The largest distance from the vertices to the surface. */
export function maxDistance(s: Surface, positions: Float32Array, vertices: ArrayLike<number>): number {
  let worst = 0
  for (let i = 0; i < vertices.length; i++) {
    const v = 3 * vertices[i]
    const d = surfaceDistance(s, positions[v], positions[v + 1], positions[v + 2])
    if (!(d <= worst)) worst = d
  }
  return worst
}

/** The plane through the vertices, least squares; null for fewer than three. */
export function fitPlane(positions: Float32Array, vertices: ArrayLike<number>): Plane | null {
  const n = vertices.length
  if (n < 3) return null
  let cx = 0, cy = 0, cz = 0
  for (let i = 0; i < n; i++) {
    const v = 3 * vertices[i]
    cx += positions[v]; cy += positions[v + 1]; cz += positions[v + 2]
  }
  cx /= n; cy /= n; cz /= n
  const m = new Float64Array(9)
  for (let i = 0; i < n; i++) {
    const v = 3 * vertices[i]
    const x = positions[v] - cx, y = positions[v + 1] - cy, z = positions[v + 2] - cz
    m[0] += x * x; m[1] += x * y; m[2] += x * z; m[4] += y * y; m[5] += y * z; m[8] += z * z
  }
  m[3] = m[1]; m[6] = m[2]; m[7] = m[5]
  const [nx, ny, nz] = symmetricEigen3(m).vectors[0]
  return { nx, ny, nz, d: nx * cx + ny * cy + nz * cz }
}

/** The sphere through the vertices, by the algebraic fit — exact for points
 *  on a sphere, which is all a CAD mesh's are. */
export function fitSphere(positions: Float32Array, vertices: ArrayLike<number>): Sphere | null {
  const n = vertices.length
  if (n < 5) return null
  // Centred first, so the normal equations stay well scaled far from zero.
  let ox = 0, oy = 0, oz = 0
  for (let i = 0; i < n; i++) {
    const v = 3 * vertices[i]
    ox += positions[v]; oy += positions[v + 1]; oz += positions[v + 2]
  }
  ox /= n; oy /= n; oz /= n
  // x² + y² + z² = 2ax + 2by + 2cz + k
  const a = new Float64Array(16)
  const b = new Float64Array(4)
  for (let i = 0; i < n; i++) {
    const v = 3 * vertices[i]
    const x = positions[v] - ox, y = positions[v + 1] - oy, z = positions[v + 2] - oz
    const row = [2 * x, 2 * y, 2 * z, 1]
    const rhs = x * x + y * y + z * z
    for (let r = 0; r < 4; r++) {
      b[r] += row[r] * rhs
      for (let c = 0; c < 4; c++) a[4 * r + c] += row[r] * row[c]
    }
  }
  const s = solveLinear(4, a, b)
  if (!s) return null
  const r2 = s[3] + s[0] * s[0] + s[1] * s[1] + s[2] * s[2]
  if (!(r2 > 0)) return null
  return { cx: s[0] + ox, cy: s[1] + oy, cz: s[2] + oz, r: Math.sqrt(r2) }
}

/**
 * A cylinder or a cone through a patch of a mesh, from its triangles' planes
 * and then its vertices. `triangles` are the patch's triangles with their
 * normals (unit, three to a triangle, by triangle id) and `positions`
 * the mesh's. Null when the triangles do not agree on an axis.
 */
export function fitAxial(
  positions: Float32Array,
  indices: Uint32Array,
  normals: Float64Array,
  triangles: ArrayLike<number>,
  vertices: ArrayLike<number>,
  tol = 0,
): Surface | null {
  const about = scatterAxes(positions, indices, normals, triangles, vertices)
  if (!about) return null
  const { g } = about
  // The direction the normals are nearest square to is a cylinder's axis, and
  // stays it on a few strips of a wide round, where the normals' scatter
  // about their mean is next to nothing two ways.
  const square = cylinderOnAxis(positions, vertices, about.square, g[0], g[1], g[2])
  if (square && maxDistance(square, positions, vertices) <= tol) return square
  const { axis, lean } = about.axes[0]
  // A cylinder is tried wherever the lean is small, and kept when it holds
  // the vertices: a cone of a hair's angle fits a cylinder's few vertices
  // as well, and the simpler surface is the one the part was made with.
  if (Math.abs(lean) < 0.05) {
    const cyl = cylinderOnAxis(positions, vertices, axis, g[0], g[1], g[2])
    if (cyl && (Math.abs(lean) < 2e-3 || maxDistance(cyl, positions, vertices) <= tol)) return cyl
  }
  if (Math.abs(lean) < 2e-3) return null
  return coneOnAxis(positions, indices, normals, triangles, vertices, axis, g)
}

/** A cylinder or a cone through the patch whichever it is asked for, however
 *  far off its vertices then lie: for a face named by hand. */
export function fitAxialAs(
  kind: 'cylinder' | 'cone',
  positions: Float32Array,
  indices: Uint32Array,
  normals: Float64Array,
  triangles: ArrayLike<number>,
  vertices: ArrayLike<number>,
): Surface | null {
  const about = scatterAxes(positions, indices, normals, triangles, vertices)
  if (!about) return null
  const { g } = about
  let best: Surface | null = null, off = Infinity
  // On a narrow strip the two least scatters are near each other.
  for (const axis of [...about.axes.map((a) => a.axis), about.square]) {
    const s = kind === 'cylinder' ? cylinderOnAxis(positions, vertices, axis, g[0], g[1], g[2]) : coneOnAxis(positions, indices, normals, triangles, vertices, axis, g)
    const d = s ? maxDistance(s, positions, vertices) : Infinity
    if (d < off) {
      best = s
      off = d
    }
  }
  return best
}

/** The two directions a patch's normals scatter least along, with how far
 *  they lean along each, the direction they are nearest square to, and the
 *  middle of its vertices; null for a patch too small or flat. Each normal
 *  counts by its triangle's area: a sliver's says little. */
function scatterAxes(
  positions: Float32Array,
  indices: Uint32Array,
  normals: Float64Array,
  triangles: ArrayLike<number>,
  vertices: ArrayLike<number>,
): { axes: { axis: Vec3; lean: number }[]; square: Vec3; g: Vec3 } | null {
  const n = triangles.length
  if (n < 3 || vertices.length < 6) return null
  // The normals' scatter about their mean: for a cylinder the normals lie in
  // the plane square to the axis, for a cone on a circle round it — either
  // way the axis is the direction they scatter least along.
  let mx = 0, my = 0, mz = 0, all = 0
  const weight = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    const t = 3 * triangles[i]
    const [a, b, c] = [3 * indices[t], 3 * indices[t + 1], 3 * indices[t + 2]]
    const ux = positions[b] - positions[a], uy = positions[b + 1] - positions[a + 1], uz = positions[b + 2] - positions[a + 2]
    const vx = positions[c] - positions[a], vy = positions[c + 1] - positions[a + 1], vz = positions[c + 2] - positions[a + 2]
    const w = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx)
    weight[i] = w
    all += w
    mx += w * normals[t]; my += w * normals[t + 1]; mz += w * normals[t + 2]
  }
  if (!(all > 0)) return null
  mx /= all; my /= all; mz /= all
  const m = new Float64Array(9), q = new Float64Array(9)
  for (let i = 0; i < n; i++) {
    const t = 3 * triangles[i], w = weight[i] / all
    const nx = normals[t], ny = normals[t + 1], nz = normals[t + 2]
    const x = nx - mx, y = ny - my, z = nz - mz
    m[0] += w * x * x; m[1] += w * x * y; m[2] += w * x * z; m[4] += w * y * y; m[5] += w * y * z; m[8] += w * z * z
    q[0] += w * nx * nx; q[1] += w * nx * ny; q[2] += w * nx * nz; q[4] += w * ny * ny; q[5] += w * ny * nz; q[8] += w * nz * nz
  }
  q[3] = q[1]; q[6] = q[2]; q[7] = q[5]
  m[3] = m[1]; m[6] = m[2]; m[7] = m[5]
  const eig = symmetricEigen3(m)
  // Normals all one way are a plane's, not a round's.
  if (!(eig.values[1] > 1e-12)) return null
  // How far the normals lean along the axis: none for a cylinder.
  const axes = [eig.vectors[0], eig.vectors[1]].map(([x, y, z]) => ({ axis: [x, y, z] as Vec3, lean: mx * x + my * y + mz * z }))
  let gx = 0, gy = 0, gz = 0
  for (let i = 0; i < vertices.length; i++) {
    const v = 3 * vertices[i]
    gx += positions[v]; gy += positions[v + 1]; gz += positions[v + 2]
  }
  gx /= vertices.length; gy /= vertices.length; gz /= vertices.length
  return { axes, square: symmetricEigen3(q).vectors[0] as Vec3, g: [gx, gy, gz] }
}

/** The cone about an axis through the vertices: each triangle runs between
 *  two straight lines of the surface, both through the apex, so the apex is
 *  the point nearest every triangle's plane, n·x = n·p. */
function coneOnAxis(
  positions: Float32Array,
  indices: Uint32Array,
  normals: Float64Array,
  triangles: ArrayLike<number>,
  vertices: ArrayLike<number>,
  axis: Vec3,
  [gx, gy, gz]: Vec3,
): Surface | null {
  const n = triangles.length
  const a = new Float64Array(9)
  const b = new Float64Array(3)
  for (let i = 0; i < n; i++) {
    const t = 3 * triangles[i]
    const nx = normals[t], ny = normals[t + 1], nz = normals[t + 2]
    const p = 3 * indices[t]
    const d = nx * (positions[p] - gx) + ny * (positions[p + 1] - gy) + nz * (positions[p + 2] - gz)
    a[0] += nx * nx; a[1] += nx * ny; a[2] += nx * nz; a[4] += ny * ny; a[5] += ny * nz; a[8] += nz * nz
    b[0] += nx * d; b[1] += ny * d; b[2] += nz * d
  }
  a[3] = a[1]; a[6] = a[2]; a[7] = a[5]
  const s = solveLinear(3, a, b)
  if (!s) return null
  const apex: Vec3 = [gx + s[0], gy + s[1], gz + s[2]]
  // The axis points from the apex towards the patch.
  const toward = (gx - apex[0]) * axis[0] + (gy - apex[1]) * axis[1] + (gz - apex[2]) * axis[2]
  if (toward < 0) axis = [-axis[0], -axis[1], -axis[2]]
  let sum = 0
  for (let i = 0; i < vertices.length; i++) {
    const v = 3 * vertices[i]
    const dx = positions[v] - apex[0], dy = positions[v + 1] - apex[1], dz = positions[v + 2] - apex[2]
    const t = dx * axis[0] + dy * axis[1] + dz * axis[2]
    const rho = Math.hypot(dx - t * axis[0], dy - t * axis[1], dz - t * axis[2])
    sum += Math.atan2(rho, t)
  }
  const half = sum / vertices.length
  if (!(half > 1e-4 && half < Math.PI / 2 - 1e-4)) return null
  const cone = refineCone(positions, vertices, { apex, axis, half })
  return { kind: 'cone', cone }
}

/** The cylinder about a given axis direction through the vertices: seen
 *  down the axis they lie on a circle, fitted by the algebraic fit,
 *  u² + v² = 2au + 2bv + c — exact for exact points. */
function cylinderOnAxis(positions: Float32Array, vertices: ArrayLike<number>, axis: Vec3, gx: number, gy: number, gz: number): Surface | null {
  const [ux, uy, uz] = orth(axis)
  const vx = axis[1] * uz - axis[2] * uy, vy = axis[2] * ux - axis[0] * uz, vz = axis[0] * uy - axis[1] * ux
  const mm = new Float64Array(9)
  const rhs = new Float64Array(3)
  for (let i = 0; i < vertices.length; i++) {
    const v = 3 * vertices[i]
    const dx = positions[v] - gx, dy = positions[v + 1] - gy, dz = positions[v + 2] - gz
    const pu = dx * ux + dy * uy + dz * uz, pv = dx * vx + dy * vy + dz * vz
    const row = [2 * pu, 2 * pv, 1]
    const q = pu * pu + pv * pv
    for (let r = 0; r < 3; r++) {
      rhs[r] += row[r] * q
      for (let c = 0; c < 3; c++) mm[3 * r + c] += row[r] * row[c]
    }
  }
  const s = solveLinear(3, mm, rhs)
  if (!s) return null
  const r2 = s[2] + s[0] * s[0] + s[1] * s[1]
  if (!(r2 > 0)) return null
  const r = Math.sqrt(r2)
  const px = gx + s[0] * ux + s[1] * vx, py = gy + s[0] * uy + s[1] * vy, pz = gz + s[0] * uz + s[1] * vz
  const first: Surface = { kind: 'cylinder', cylinder: { px, py, pz, ax: axis[0], ay: axis[1], az: axis[2], r } }
  // The polish is kept only where it brings the vertices closer: on a
  // mesh this exact the first estimate is often already as close as the
  // file's precision allows, and a solve from there can wander.
  const polished = refineCylinderGeometric(positions, vertices, first.cylinder, 30)
  const second: Surface = { kind: 'cylinder', cylinder: polished }
  if (polished.r > 0 && Number.isFinite(polished.r) && maxDistance(second, positions, vertices) < maxDistance(first, positions, vertices)) return second
  return first
}

/**
 * A torus through a patch, from its vertices and their normals. A torus is a
 * surface of revolution, so the line along each of its normals meets its
 * axis: with the axis as a line of direction a through c, each vertex p with
 * normal n gives a·(p × n) + n·(c × a) = 0, linear in a and c × a. The axis
 * that comes closest to every such equation, a held to unit length, is the
 * smallest eigenvector of a 3×3 matrix. Seen in the plane through the axis,
 * the vertices then lie on the tube's circle, which the algebraic circle fit
 * gives exactly for exact points; a geometric polish is kept where it brings
 * them closer.
 */
export function fitTorusPatch(positions: Float32Array, vertexNormals: Float32Array, vertices: ArrayLike<number>): Surface | null {
  const n = vertices.length
  if (n < 12) return null
  let gx = 0, gy = 0, gz = 0
  for (let i = 0; i < n; i++) {
    const v = 3 * vertices[i]
    gx += positions[v]
    gy += positions[v + 1]
    gz += positions[v + 2]
  }
  gx /= n
  gy /= n
  gz /= n
  const A = new Float64Array(9), B = new Float64Array(9), C = new Float64Array(9)
  for (let i = 0; i < n; i++) {
    const v = 3 * vertices[i]
    const px = positions[v] - gx, py = positions[v + 1] - gy, pz = positions[v + 2] - gz
    const nx = vertexNormals[v], ny = vertexNormals[v + 1], nz = vertexNormals[v + 2]
    const u = [py * nz - pz * ny, pz * nx - px * nz, px * ny - py * nx]
    const w = [nx, ny, nz]
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        A[3 * r + c] += u[r] * u[c]
        B[3 * r + c] += u[r] * w[c]
        C[3 * r + c] += w[r] * w[c]
      }
    }
  }
  // S = A − B C⁻¹ Bᵀ, column by column of C⁻¹ Bᵀ.
  const cinvBt: number[][] = []
  for (let col = 0; col < 3; col++) {
    const x = solveLinear(3, Float64Array.from(C), Float64Array.from([B[3 * col], B[3 * col + 1], B[3 * col + 2]]))
    if (!x) return null
    cinvBt.push([x[0], x[1], x[2]])
  }
  const S = new Float64Array(9)
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      let bcb = 0
      for (let k = 0; k < 3; k++) bcb += B[3 * r + k] * cinvBt[c][k]
      S[3 * r + c] = A[3 * r + c] - bcb
    }
  }
  const sym = new Float64Array(9)
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) sym[3 * r + c] = 0.5 * (S[3 * r + c] + S[3 * c + r])
  const axis = symmetricEigen3(sym).vectors[0]
  const al = Math.hypot(axis[0], axis[1], axis[2])
  if (!(al > 0)) return null
  const a: Vec3 = [axis[0] / al, axis[1] / al, axis[2] / al]
  // μ = c × a = −C⁻¹ Bᵀ a, and the axis's point nearest the centroid is a × μ.
  const mu = [0, 1, 2].map((r) => -(cinvBt[0][r] * a[0] + cinvBt[1][r] * a[1] + cinvBt[2][r] * a[2]))
  const cx0 = a[1] * mu[2] - a[2] * mu[1], cy0 = a[2] * mu[0] - a[0] * mu[2], cz0 = a[0] * mu[1] - a[1] * mu[0]
  // The tube's circle in the plane through the axis: ρ² + h² = 2Rρ + 2h₀h + k.
  const M = new Float64Array(9)
  const rhs = new Float64Array(3)
  for (let i = 0; i < n; i++) {
    const v = 3 * vertices[i]
    const dx = positions[v] - gx - cx0, dy = positions[v + 1] - gy - cy0, dz = positions[v + 2] - gz - cz0
    const h = dx * a[0] + dy * a[1] + dz * a[2]
    const rho = Math.hypot(dx - h * a[0], dy - h * a[1], dz - h * a[2])
    const row = [2 * rho, 2 * h, 1]
    const q = rho * rho + h * h
    for (let r = 0; r < 3; r++) {
      rhs[r] += row[r] * q
      for (let c = 0; c < 3; c++) M[3 * r + c] += row[r] * row[c]
    }
  }
  const sol = solveLinear(3, M, rhs)
  if (!sol) return null
  const R = sol[0], h0 = sol[1]
  const r2 = sol[2] + R * R + h0 * h0
  if (!(r2 > 0) || !(R > 0)) return null
  const first: Surface = {
    kind: 'torus',
    torus: { cx: gx + cx0 + h0 * a[0], cy: gy + cy0 + h0 * a[1], cz: gz + cz0 + h0 * a[2], ax: a[0], ay: a[1], az: a[2], R, r: Math.sqrt(r2) },
  }
  const polished = refineTorusGeometric(positions, vertices, first.torus, 30)
  if (polished.R > 0 && polished.r > 0 && Number.isFinite(polished.R + polished.r)) {
    const second: Surface = { kind: 'torus', torus: polished }
    if (maxDistance(second, positions, vertices) < maxDistance(first, positions, vertices)) return second
  }
  return first
}

/** Gauss–Newton on the cone's six degrees of freedom, numerical Jacobian:
 *  the apex (3), two tilts of the axis, the half-angle. */
export function refineCone(positions: Float32Array, vertices: ArrayLike<number>, init: ApexCone, iterations = 30): ApexCone {
  let c = init
  const n = vertices.length
  const cost = (q: ApexCone) => {
    let s = 0
    for (let i = 0; i < n; i++) {
      const v = 3 * vertices[i]
      const e = coneDistance(q, positions[v], positions[v + 1], positions[v + 2])
      s += e * e
    }
    return s
  }
  const apply = (q: ApexCone, d: ArrayLike<number>): ApexCone => {
    const [ux, uy, uz] = orth(q.axis)
    const vx = q.axis[1] * uz - q.axis[2] * uy, vy = q.axis[2] * ux - q.axis[0] * uz, vz = q.axis[0] * uy - q.axis[1] * ux
    const ax = q.axis[0] + d[3] * ux + d[4] * vx, ay = q.axis[1] + d[3] * uy + d[4] * vy, az = q.axis[2] + d[3] * uz + d[4] * vz
    const l = Math.hypot(ax, ay, az)
    return { apex: [q.apex[0] + d[0], q.apex[1] + d[1], q.apex[2] + d[2]], axis: [ax / l, ay / l, az / l], half: q.half + d[5] }
  }
  let best = cost(c)
  let lambda = 1e-3
  for (let it = 0; it < iterations && best > 0; it++) {
    const jtj = new Float64Array(36)
    const jtr = new Float64Array(6)
    const h = 1e-6 * (1 + Math.hypot(...c.apex))
    const steps = [h, h, h, 1e-6, 1e-6, 1e-6]
    const shifted = steps.map((st, k) => {
      const d = [0, 0, 0, 0, 0, 0]
      d[k] = st
      return apply(c, d)
    })
    for (let i = 0; i < n; i++) {
      const v = 3 * vertices[i]
      const x = positions[v], y = positions[v + 1], z = positions[v + 2]
      const r0 = coneDistance(c, x, y, z)
      const row = shifted.map((q, k) => (coneDistance(q, x, y, z) - r0) / steps[k])
      for (let p = 0; p < 6; p++) {
        jtr[p] += row[p] * r0
        for (let q = 0; q < 6; q++) jtj[6 * p + q] += row[p] * row[q]
      }
    }
    let gain = 0
    for (let tries = 0; tries < 8; tries++) {
      const a = Float64Array.from(jtj)
      for (let p = 0; p < 6; p++) a[7 * p] += lambda * (a[7 * p] + 1e-12)
      const d = solveLinear(6, a, Float64Array.from(jtr, (x) => -x))
      if (!d) break
      const next = apply(c, d)
      const nc = cost(next)
      if (nc < best && next.half > 0 && next.half < Math.PI / 2) {
        gain = best - nc
        c = next
        best = nc
        lambda = Math.max(lambda / 10, 1e-9)
        break
      }
      lambda *= 10
    }
    if (!(gain > 1e-12 * (1 + best))) break
  }
  return c
}

/** A unit vector square to `a`. */
function orth(a: Vec3): Vec3 {
  const x = Math.abs(a[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]
  const d = x[0] * a[0] + x[1] * a[1] + x[2] * a[2]
  const ux = x[0] - d * a[0], uy = x[1] - d * a[1], uz = x[2] - d * a[2]
  const l = Math.hypot(ux, uy, uz)
  return [ux / l, uy / l, uz / l]
}

/** Two surfaces the same within `tol` over a region of size `size`: the
 *  plane one face of a slot leaves on each side of it, say. */
export function sameSurface(a: Surface, b: Surface, tol: number, size: number): boolean {
  if (a.kind !== b.kind) return false
  const angTol = Math.max(tol / Math.max(size, 1e-9), 1e-6)
  switch (a.kind) {
    case 'plane': {
      const p = a.plane, q = (b as typeof a).plane
      const dot = p.nx * q.nx + p.ny * q.ny + p.nz * q.nz
      if (dot > 0) return 1 - dot < angTol * angTol && Math.abs(p.d - q.d) < tol
      return 1 + dot < angTol * angTol && Math.abs(p.d + q.d) < tol
    }
    case 'cylinder': {
      const p = a.cylinder, q = (b as typeof a).cylinder
      const dot = Math.abs(p.ax * q.ax + p.ay * q.ay + p.az * q.az)
      if (1 - dot > angTol * angTol || Math.abs(p.r - q.r) > tol) return false
      const dx = q.px - p.px, dy = q.py - p.py, dz = q.pz - p.pz
      const t = dx * p.ax + dy * p.ay + dz * p.az
      return Math.hypot(dx - t * p.ax, dy - t * p.ay, dz - t * p.az) < tol
    }
    case 'cone': {
      const p = a.cone, q = (b as typeof a).cone
      const dot = p.axis[0] * q.axis[0] + p.axis[1] * q.axis[1] + p.axis[2] * q.axis[2]
      return 1 - dot < angTol * angTol && Math.abs(p.half - q.half) < angTol && Math.hypot(p.apex[0] - q.apex[0], p.apex[1] - q.apex[1], p.apex[2] - q.apex[2]) < tol / Math.max(Math.sin(p.half), 1e-3)
    }
    case 'sphere': {
      const p = a.sphere, q = (b as typeof a).sphere
      return Math.hypot(p.cx - q.cx, p.cy - q.cy, p.cz - q.cz) < tol && Math.abs(p.r - q.r) < tol
    }
    case 'torus': {
      const p = a.torus, q = (b as typeof a).torus
      const dot = Math.abs(p.ax * q.ax + p.ay * q.ay + p.az * q.az)
      return 1 - dot < angTol * angTol && Math.hypot(p.cx - q.cx, p.cy - q.cy, p.cz - q.cz) < tol && Math.abs(p.R - q.R) < tol && Math.abs(p.r - q.r) < tol
    }
    case 'helix':
      return sameHelicoid(a.helix, (b as typeof a).helix, tol)
    case 'freeform':
      return false
  }
}
