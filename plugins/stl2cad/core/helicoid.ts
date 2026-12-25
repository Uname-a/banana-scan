// SPDX-License-Identifier: AGPL-3.0-only
// The flank of a thread, as a surface: what a straight line makes when it is
// screwed along an axis. Every thread of a straight-sided profile (metric,
// inch, trapezoidal, buttress) has two.
//
// Its fit goes in two steps. A surface a screw motion carries along itself
// has every normal square to the motion there. With the axis a unit
// direction a through c, and h the way along it per radian of turn, the
// motion at p is a × (p − c) + h·a, so its normal n gives
//
//     a·(p × n) + n·(c × a + h·a) = 0,
//
// linear in a and in m = c × a + h·a. The a that comes closest to every
// such equation is the smallest eigenvector of a 3×3 matrix, and h = a·m.
// (With h = 0 it is what a surface of revolution's axis is found by: see
// fitTorusPatch.) Along the axis so found, a flank's height is linear in the
// angle and in the distance from the axis, and the triangles' normals, true
// only to a facet's turn, are left behind: the seven figures are polished on
// the vertices, which lie on the flank exactly.

import { solveLinear, symmetricEigen3 } from '../../../src/core/fit/linalg'
import type { Vec3 } from '../../../src/core/types'

export interface Helicoid {
  /** On the axis, where the flank's line, drawn on to the axis, meets it at
   *  angle nought. */
  origin: Vec3
  axis: Vec3
  /** The direction of angle nought; angles run anticlockwise about the axis. */
  start: Vec3
  /** The way along the axis in one turn, mm: under nought for a left-hand
   *  thread. */
  lead: number
  /** How fast the line rises along the axis with the distance from it: the
   *  tangent of the flank's angle to a plane square to the axis. */
  slope: number
  /** What the face covers: from and to this far from the axis, mm, and from
   *  and to this angle, radians, over as many turns as it runs. */
  r0: number
  r1: number
  t0: number
  t1: number
}

const TURN = 2 * Math.PI
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const add = (a: Vec3, b: Vec3, k: number): Vec3 => [a[0] + k * b[0], a[1] + k * b[1], a[2] + k * b[2]]
const unit = (a: Vec3): Vec3 => {
  const l = Math.hypot(a[0], a[1], a[2])
  return [a[0] / l, a[1] / l, a[2] / l]
}

/** The flank's normal at an angle and a distance from the axis. */
export function helicoidNormal(s: Helicoid, theta: number, rho: number): Vec3 {
  const across = cross(s.axis, s.start)
  const out = add(add([0, 0, 0], s.start, Math.cos(theta)), across, Math.sin(theta))
  const round = cross(s.axis, out)
  return unit(add(add(s.axis, out, -s.slope), round, -s.lead / (TURN * Math.max(rho, 1e-9))))
}

/** Two flanks the same within `tol` where the first one runs. */
export function sameHelicoid(a: Helicoid, b: Helicoid, tol: number): boolean {
  if (Math.sign(a.lead) !== Math.sign(b.lead) || Math.abs(dot(a.axis, b.axis)) < 0.99) return false
  for (const t of [a.t0, (a.t0 + a.t1) / 2, a.t1]) {
    for (const r of [a.r0, a.r1]) if (Math.abs(helicoidDistance(b, ...helicoidPoint(a, t, r))) > tol) return false
  }
  return true
}

/** A point's distance from the axis, its angle — the turn the flank has it
 *  on — and how far along the axis it lies off the flank. */
export function onHelicoid(s: Helicoid, x: number, y: number, z: number): { rho: number; theta: number; off: number } {
  const d: Vec3 = [x - s.origin[0], y - s.origin[1], z - s.origin[2]]
  const h = dot(d, s.axis)
  const across = cross(s.axis, s.start)
  const a = dot(d, s.start), b = dot(d, across)
  const rho = Math.hypot(a, b)
  const angle = Math.atan2(b, a)
  const up = h - s.slope * rho
  const turns = Math.round(up / s.lead - angle / TURN)
  const theta = angle + turns * TURN
  return { rho, theta, off: up - (s.lead * theta) / TURN }
}

/** The distance from a point to the flank, signed: to first order, which
 *  for a point as near as a face's own vertices is all of it. */
export function helicoidDistance(s: Helicoid, x: number, y: number, z: number): number {
  // As onHelicoid(), written out: a search asks it of every vertex thousands
  // of times.
  const [ax, ay, az] = s.axis, [ux, uy, uz] = s.start
  const dx = x - s.origin[0], dy = y - s.origin[1], dz = z - s.origin[2]
  const a = dx * ux + dy * uy + dz * uz
  const b = dx * (ay * uz - az * uy) + dy * (az * ux - ax * uz) + dz * (ax * uy - ay * ux)
  const rho = Math.sqrt(a * a + b * b)
  const angle = Math.atan2(b, a)
  const up = dx * ax + dy * ay + dz * az - s.slope * rho
  const off = up - (s.lead * (angle + Math.round(up / s.lead - angle / TURN) * TURN)) / TURN
  const climb = s.lead / (TURN * Math.max(rho, 1e-9))
  return off / Math.sqrt(1 + s.slope * s.slope + climb * climb)
}

/** The point of the flank at an angle and a distance from the axis. */
export function helicoidPoint(s: Helicoid, theta: number, rho: number): Vec3 {
  const across = cross(s.axis, s.start)
  const p = add(s.origin, s.axis, (s.lead * theta) / TURN + s.slope * rho)
  return add(add(p, s.start, rho * Math.cos(theta)), across, rho * Math.sin(theta))
}

const farthest = (s: Helicoid, positions: Float32Array, vertices: ArrayLike<number>) => {
  let worst = 0
  for (let i = 0; i < vertices.length; i++) {
    const v = 3 * vertices[i]
    worst = Math.max(worst, Math.abs(helicoidDistance(s, positions[v], positions[v + 1], positions[v + 2])))
  }
  return worst
}

/** The flank's figures, with what it covers read off the vertices. */
export function covering(s: Helicoid, positions: Float32Array, vertices: ArrayLike<number>): Helicoid {
  let r0 = Infinity, r1 = 0, t0 = Infinity, t1 = -Infinity
  for (let i = 0; i < vertices.length; i++) {
    const v = 3 * vertices[i]
    const { rho, theta } = onHelicoid(s, positions[v], positions[v + 1], positions[v + 2])
    r0 = Math.min(r0, rho)
    r1 = Math.max(r1, rho)
    t0 = Math.min(t0, theta)
    t1 = Math.max(t1, theta)
  }
  return { ...s, r0, r1, t0, t1 }
}

/** The flank through a patch of a mesh, from its triangles and then its
 *  vertices; null when no screw motion carries the patch along itself. */
export function fitHelicoid(positions: Float32Array, indices: Uint32Array, normals: Float64Array, triangles: ArrayLike<number>, vertices: ArrayLike<number>): Helicoid | null {
  if (triangles.length < 6 || vertices.length < 8) return null
  const g: Vec3 = [0, 0, 0]
  for (let i = 0; i < vertices.length; i++) for (let k = 0; k < 3; k++) g[k] += positions[3 * vertices[i] + k] / vertices.length
  let size = 0
  for (let i = 0; i < vertices.length; i++) {
    const v = 3 * vertices[i]
    size = Math.max(size, Math.hypot(positions[v] - g[0], positions[v + 1] - g[1], positions[v + 2] - g[2]))
  }
  if (!(size > 0)) return null
  const A = new Float64Array(9), B = new Float64Array(9), C = new Float64Array(9)
  for (let i = 0; i < triangles.length; i++) {
    const t = 3 * triangles[i]
    const n: Vec3 = [normals[t], normals[t + 1], normals[t + 2]]
    const p: Vec3 = [0, 1, 2].map((k) => ((positions[3 * indices[t] + k] + positions[3 * indices[t + 1] + k] + positions[3 * indices[t + 2] + k]) / 3 - g[k]) / size) as Vec3
    const u = cross(p, n)
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        A[3 * r + c] += u[r] * u[c]
        B[3 * r + c] += u[r] * n[c]
        C[3 * r + c] += n[r] * n[c]
      }
    }
  }
  const back: Float64Array[] = []
  for (let col = 0; col < 3; col++) {
    const x = solveLinear(3, Float64Array.from(C), Float64Array.from([B[3 * col], B[3 * col + 1], B[3 * col + 2]]))
    if (!x) return null
    back.push(x)
  }
  const S = new Float64Array(9)
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      let s = 0.5 * (A[3 * r + c] + A[3 * c + r])
      for (let k = 0; k < 3; k++) s -= 0.5 * (B[3 * r + k] * back[c][k] + B[3 * c + k] * back[r][k])
      S[3 * r + c] = s
    }
  }
  const { vectors } = symmetricEigen3(S)
  let best: { s: Helicoid; worst: number } | null = null
  // On a short arc the smallest two are near each other, and the facets'
  // normals can have them the wrong way round.
  for (const v of [vectors[0], vectors[1]]) {
    if (!(Math.hypot(v[0], v[1], v[2]) > 0.5)) continue
    const a = unit(v)
    const m = [0, 1, 2].map((r) => -size * (back[0][r] * a[0] + back[1][r] * a[1] + back[2][r] * a[2])) as Vec3
    // The axis's point nearest the middle: a × (c × a) = c, c square to a.
    const s = polished(positions, vertices, add(g, cross(a, m), 1), a, TURN * dot(a, m))
    if (!s) continue
    const worst = farthest(s, positions, vertices)
    if (!best || worst < best.worst) best = { s, worst }
  }
  return best && covering(best.s, positions, vertices)
}

/** The flank refitted on more vertices, from one that holds some of them. */
export function refitHelicoid(positions: Float32Array, vertices: ArrayLike<number>, from: Helicoid): Helicoid {
  const s = polished(positions, vertices, from.origin, from.axis, from.lead) ?? from
  return covering(farthest(s, positions, vertices) < farthest(from, positions, vertices) ? s : from, positions, vertices)
}

/** The lead, the slope and the start angle on a given axis, least squares
 *  over the height, the angle followed on from turn to turn by a lead near
 *  enough to tell the turns apart. */
function onAxis(positions: Float32Array, vertices: ArrayLike<number>, point: Vec3, a: Vec3, lead: number): { s: Helicoid; cost: number } | null {
  if (!(Math.abs(lead) > 1e-9)) return null
  const x0 = unit(cross(a, Math.abs(a[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]))
  const y0 = cross(a, x0)
  const n = vertices.length
  const rho = new Float64Array(n), ang = new Float64Array(n), h = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    const v = 3 * vertices[i]
    const dx = positions[v] - point[0], dy = positions[v + 1] - point[1], dz = positions[v + 2] - point[2]
    const px = dx * x0[0] + dy * x0[1] + dz * x0[2], py = dx * y0[0] + dy * y0[1] + dz * y0[2]
    h[i] = dx * a[0] + dy * a[1] + dz * a[2]
    rho[i] = Math.sqrt(px * px + py * py)
    ang[i] = Math.atan2(py, px)
  }
  let slope = 0, base = NaN
  let out: { s: Helicoid; cost: number } | null = null
  const theta = new Float64Array(n)
  for (let round = 0; round < 4; round++) {
    // Each vertex's turn: the one its height has it nearest to.
    if (Number.isNaN(base)) base = h[0] - (lead * ang[0]) / TURN
    for (let i = 0; i < n; i++) theta[i] = ang[i] + TURN * Math.round((h[i] - slope * rho[i] - base) / lead - ang[i] / TURN)
    let mt = 0, mr = 0, mh = 0
    for (let i = 0; i < n; i++) {
      mt += theta[i]
      mr += rho[i]
      mh += h[i]
    }
    mt /= n; mr /= n; mh /= n
    let tt = 0, tr = 0, rr = 0, th = 0, rh = 0
    for (let i = 0; i < n; i++) {
      const t = theta[i] - mt, r = rho[i] - mr, up = h[i] - mh
      tt += t * t; tr += t * r; rr += r * r
      th += t * up; rh += r * up
    }
    const det = tt * rr - tr * tr
    if (!(det > 1e-14 * tt * rr)) return out
    const rise = (th * rr - rh * tr) / det
    if (!(Math.abs(rise) > 1e-9)) return out
    slope = (rh * tt - th * tr) / det
    base = mh - rise * mt - slope * mr
    lead = rise * TURN
    let cost = 0
    for (let i = 0; i < n; i++) {
      const e = h[i] - rise * theta[i] - slope * rho[i] - base, climb = rise / Math.max(rho[i], 1e-9)
      cost += (e * e) / (1 + slope * slope + climb * climb)
    }
    if (out && cost >= out.cost * (1 - 1e-9)) break
    out = { s: { origin: add(point, a, base), axis: a, start: x0, lead, slope, r0: 0, r1: 0, t0: 0, t1: 0 }, cost }
  }
  return out
}

/** The axis's four freedoms moved until the vertices lie closest, the rest
 *  solved for at every step: Levenberg–Marquardt on the vertices' own
 *  distances, by differences. */
function polished(positions: Float32Array, vertices: ArrayLike<number>, point: Vec3, axis: Vec3, lead: number): Helicoid | null {
  let now = onAxis(positions, vertices, point, axis, lead)
  if (!now) return null
  const n = vertices.length
  let p = point, a = axis
  const residuals = (s: Helicoid) => {
    const out = new Float64Array(n)
    for (let i = 0; i < n; i++) {
      const v = 3 * vertices[i]
      out[i] = helicoidDistance(s, positions[v], positions[v + 1], positions[v + 2])
    }
    return out
  }
  let reach = 0
  for (let i = 0; i < n; i++) reach = Math.max(reach, Math.hypot(positions[3 * vertices[i]] - p[0], positions[3 * vertices[i] + 1] - p[1], positions[3 * vertices[i] + 2] - p[2]))
  const move = (d: ArrayLike<number>) => {
    const x = unit(cross(a, Math.abs(a[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0])), y = cross(a, x)
    return { p: add(add(p, x, d[0] * reach), y, d[1] * reach), a: unit(add(add(a, x, d[2]), y, d[3])) }
  }
  let lambda = 1e-3
  for (let it = 0; it < 40 && now.cost > 0; it++) {
    const at = residuals(now.s)
    const step = 1e-6
    const cols: Float64Array[] = []
    for (let k = 0; k < 4; k++) {
      const d = [0, 0, 0, 0]
      d[k] = step
      const q = move(d)
      const s = onAxis(positions, vertices, q.p, q.a, now.s.lead)
      if (!s) return now.s
      cols.push(residuals(s.s).map((r, i) => (r - at[i]) / step))
    }
    const jtj = new Float64Array(16), jtr = new Float64Array(4)
    for (let r = 0; r < 4; r++) {
      for (let i = 0; i < n; i++) jtr[r] -= cols[r][i] * at[i]
      for (let c = 0; c < 4; c++) for (let i = 0; i < n; i++) jtj[4 * r + c] += cols[r][i] * cols[c][i]
    }
    let gained = false
    for (let tries = 0; tries < 8; tries++) {
      const m = Float64Array.from(jtj)
      for (let k = 0; k < 4; k++) m[5 * k] += lambda * (m[5 * k] + 1e-15)
      const d = solveLinear(4, m, Float64Array.from(jtr))
      if (!d) break
      const q = move(d)
      const next = onAxis(positions, vertices, q.p, q.a, now.s.lead)
      if (next && next.cost < now.cost) {
        gained = now.cost - next.cost > 1e-10 * now.cost
        now = next
        p = q.p
        a = q.a
        lambda = Math.max(lambda / 10, 1e-12)
        break
      }
      lambda *= 10
    }
    if (!gained) break
  }
  return now.s
}
