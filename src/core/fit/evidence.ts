// SPDX-License-Identifier: AGPL-3.0-only
// What a fit rests on, for whoever has to say how far to trust it: how its
// numbers move when its points do, how much of the feature was seen, and the
// points themselves with the way the surface faces at each and what the fit
// leaves over there.
//
// Every fit here is a least-squares one of the points' distances off the
// surface. A small change of its numbers moves the surface at each point by
// some way along its normal there; those are the point's row in J. A point
// read wrong by e (outward along the normal) then changes the numbers by
// C·J'·e, with C = (J'J)⁻¹: the covariance the numbers would have if every
// point erred on its own by one. Neighbouring points of a scan do not err on
// their own, so C times the square of the scatter is the least they can be
// off, not a ± to put beside a value: that takes the points, which is why
// they are given too.

import type { FitData, FitSettings, Vec3 } from '../types'
import { add, addScaled, cross, dot, len, scale, sub } from '../vec'
import { axialExtents } from './extents'
import { choleskySolve, orthoBasis } from './linalg'
import { slotOf, slotOutward, slotResidual } from './slot'
import { torusCoverage } from './torus'

/** One number of a fit. A length is in mm; a tilt is mm across per mm along,
 *  a slope mm of radius per mm along. */
export interface EvidenceParameter {
  key: string
  /** A length, or a ratio of two. */
  unit: 'mm' | 'mm/mm' // units-ok: an id in an agent's answer
}

/** How much of the feature the points cover, as its kind has it. */
export type Coverage =
  /** A plane: the share of its patch's box, 0 to 1. A ball: of its whole
   *  surface. */
  | { share: number }
  /** A cylinder or a cone: degrees round the axis. */
  | { roundDeg: number }
  | { tubeDeg: number; spineDeg: number }
  /** A slot's two round ends, of 180° each. */
  | { endsDeg: [number, number] }

export interface FitEvidence {
  /** Where the parameters are read: the moves and tilts are about it. */
  at: Vec3
  /** The directions the parameters are named by. */
  directions: { u: Vec3; v: Vec3; w: Vec3 }
  parameters: EvidenceParameter[]
  /** (J'J)⁻¹, row by row in the parameters' order; null where the points do
   *  not hold all of them. */
  covariance: number[][] | null
  coverage: Coverage
  /** Which of the points handed in the fit rests on, by their places in the
   *  list, with the outward normal of the fit at each and what is left over:
   *  positive outward. `rows` is J: how far the surface moves along that
   *  normal for one of each parameter, in their order, point after point. */
  used: Uint32Array
  normals: Float32Array
  rows: Float32Array
  residuals: Float32Array
}

/** What a surface says at a point: how far off it, the way out, and the row
 *  of J. Null where it has no one way out (a point on the axis). */
type Read = (p: Vec3) => { off: number; out: Vec3; row: number[] } | null

interface Reader {
  at: Vec3
  u: Vec3
  v: Vec3
  w: Vec3
  parameters: EvidenceParameter[]
  read: Read
}

const mm = (key: string): EvidenceParameter => ({ key, unit: 'mm' }) // units-ok: an id
const ratio = (key: string): EvidenceParameter => ({ key, unit: 'mm/mm' }) // units-ok: an id

/** How far along `n` a point `d` off the middle goes when the axis `w` is
 *  tilted towards `to`, for a tilt of one. */
const tilting = (n: Vec3, d: Vec3, w: Vec3, to: Vec3): number => dot(n, to) * dot(w, d) - dot(n, w) * dot(to, d)

function readerOf(fit: FitData, free: boolean): Reader | null {
  const at = fit.center
  /** The radius's place in the row, unless it was held. */
  const sized = (key: string) => (free ? [mm(key)] : [])
  if (fit.kind === 'plane') {
    const { basisU: u, normal: w } = fit
    const v = cross(w, u)
    return {
      at, u, v, w,
      parameters: [mm('offset'), ratio('slopeU'), ratio('slopeV')],
      read: (p) => {
        const d = sub(p, at)
        return { off: dot(d, w), out: w, row: [1, dot(d, u), dot(d, v)] }
      },
    }
  }
  if (fit.kind === 'sphere') {
    return {
      at, u: [1, 0, 0], v: [0, 1, 0], w: [0, 0, 1],
      parameters: [...sized('radius'), mm('moveU'), mm('moveV'), mm('moveW')],
      read: (p) => {
        const d = sub(p, at)
        const l = len(d)
        if (!(l > 1e-12)) return null
        const out = scale(d, 1 / l)
        return { off: l - fit.radius, out, row: [...(free ? [1] : []), ...out] }
      },
    }
  }
  if (fit.kind === 'cylinder' || fit.kind === 'cone') {
    const w = fit.axis
    const [u, v] = orthoBasis(w)
    const phi = fit.kind === 'cone' ? (fit.halfAngle * Math.PI) / 180 : 0
    const cos = Math.cos(phi)
    const sin = Math.sin(phi)
    return {
      at, u, v, w,
      parameters: [...sized('radius'), mm('moveU'), mm('moveV'), ratio('tiltU'), ratio('tiltV'), ...(fit.kind === 'cone' ? [ratio('slope')] : [])],
      read: (p) => {
        const d = sub(p, at)
        const t = dot(d, w)
        const across = addScaled(d, w, -t)
        const rho = len(across)
        if (!(rho > 1e-12)) return null
        const out = addScaled(scale(across, cos / rho), w, -sin)
        const off = cos * (rho - fit.radius) - sin * t
        return {
          off,
          out,
          row: [
            ...(free ? [cos] : []), dot(out, u), dot(out, v), tilting(out, d, w, u), tilting(out, d, w, v),
            // The wall turns with its slope, so a point off it comes nearer
            // or further by that too.
            ...(fit.kind === 'cone' ? [cos * (t + sin * off)] : []),
          ],
        }
      },
    }
  }
  if (fit.kind === 'torus') {
    const w = fit.axis
    const [u, v] = orthoBasis(w)
    return {
      at, u, v, w,
      parameters: [mm('tubeRadius'), mm('ringRadius'), mm('moveU'), mm('moveV'), mm('moveW'), ratio('tiltU'), ratio('tiltV')],
      read: (p) => {
        const d = sub(p, at)
        const t = dot(d, w)
        const across = addScaled(d, w, -t)
        const rho = len(across)
        if (!(rho > 1e-12)) return null
        const ring = scale(across, 1 / rho)
        const from = add(scale(ring, rho - fit.majorRadius), scale(w, t))
        const l = len(from)
        if (!(l > 1e-12)) return null
        const out = scale(from, 1 / l)
        return { off: l - fit.minorRadius, out, row: [1, dot(out, ring), dot(out, u), dot(out, v), dot(out, w), tilting(out, d, w, u), tilting(out, d, w, v)] }
      },
    }
  }
  if (fit.kind === 'slot') {
    const s = slotOf(fit)
    const w = fit.axis
    const u = fit.dir
    const v = cross(w, u)
    return {
      at, u, v, w,
      parameters: [mm('endRadius'), mm('halfSpine'), mm('moveU'), mm('moveV'), ratio('tiltU'), ratio('tiltV'), ratio('turn')],
      read: (p) => {
        const out = slotOutward(s, p[0], p[1], p[2])
        if (!out) return null
        const d = sub(p, at)
        const along = dot(d, u)
        // Past an end's centre the end moves with the spine; between them
        // the walls run on.
        const end = Math.abs(along) > s.h ? Math.sign(along) * dot(out, u) : 0
        return { off: slotResidual(s, p[0], p[1], p[2]), out, row: [1, end, dot(out, u), dot(out, v), tilting(out, d, w, u), tilting(out, d, w, v), dot(out, cross(w, d))] }
      },
    }
  }
  return null
}

/** The inverse of a symmetric matrix, its rows and columns brought to one
 *  size first: radii and tilts are orders apart. Null where it has none. */
function inverse(n: number, a: Float64Array): number[][] | null {
  const size = Array.from({ length: n }, (_, i) => Math.sqrt(a[i * n + i]))
  if (size.some((s) => !(s > 0))) return null
  const even = a.map((x, i) => x / (size[Math.floor(i / n)] * size[i % n]))
  const out: number[][] = []
  for (let j = 0; j < n; j++) {
    const b = new Float64Array(n)
    b[j] = 1
    const x = choleskySolve(n, Float64Array.from(even), b, 1e-9)
    if (!x || x.some((y) => !Number.isFinite(y))) return null
    out.push(Array.from(x, (y, i) => y / (size[i] * size[j])))
  }
  return out
}

/** Points a cell wants on the average before an empty one means a gap and
 *  not chance or a coarse mesh, and the most cells there are. */
const PER_CELL = 6
const MOST_CELLS = 400

/** The share of a `cols` × `rows` grid of equal cells the points fall in. */
function shareSeen(count: number, cols: number, rows: number, cell: (i: number) => [number, number]): number {
  const seen = new Uint8Array(cols * rows)
  const place = (x: number, n: number) => Math.min(n - 1, Math.max(0, Math.floor(x * n)))
  for (let i = 0; i < count; i++) {
    const [x, y] = cell(i)
    seen[place(y, rows) * cols + place(x, cols)] = 1
  }
  return seen.reduce((s, x) => s + x, 0) / seen.length
}

function coverageOf(fit: FitData, points: Float32Array): Coverage {
  const count = points.length / 3
  const cells = Math.max(1, Math.min(MOST_CELLS, Math.floor(count / PER_CELL)))
  const all = Uint32Array.from({ length: count }, (_, i) => i)
  const d = (i: number): Vec3 => [points[i * 3] - fit.center[0], points[i * 3 + 1] - fit.center[1], points[i * 3 + 2] - fit.center[2]]
  if (fit.kind === 'cylinder' || fit.kind === 'cone') {
    const [px, py, pz] = fit.center
    const [ax, ay, az] = fit.axis
    return { roundDeg: axialExtents(points, all, { px, py, pz, ax, ay, az }).coverage }
  }
  if (fit.kind === 'torus') {
    const [cx, cy, cz] = fit.center
    const [ax, ay, az] = fit.axis
    return torusCoverage({ cx, cy, cz, ax, ay, az, R: fit.majorRadius, r: fit.minorRadius }, points, all)
  }
  if (fit.kind === 'slot') return { endsDeg: fit.endCoverage }
  if (fit.kind === 'plane') {
    const { extentU, extentV, basisU, basisV } = fit
    if (!(extentU > 0) || !(extentV > 0)) return { share: 0 }
    const cols = Math.max(1, Math.round(Math.sqrt((cells * extentU) / extentV)))
    return { share: shareSeen(count, cols, Math.max(1, Math.round(cells / cols)), (i) => [(dot(d(i), basisU) / extentU + 1) / 2, (dot(d(i), basisV) / extentV + 1) / 2]) }
  }
  // Rows of equal height on a ball are of equal area.
  const rows = Math.max(1, Math.round(Math.sqrt(cells / 2)))
  return {
    share: shareSeen(count, 2 * rows, rows, (i) => {
      const p = d(i)
      return [Math.atan2(p[1], p[0]) / (2 * Math.PI) + 0.5, (p[2] / (len(p) || 1) + 1) / 2]
    }),
  }
}

/**
 * What `fit` rests on, of the `points` of its surface (packed x y z): those
 * within its own cut-off, as the clipping left them. Null for a kind that is
 * not fitted to a surface.
 */
export function fitEvidence(fit: FitData, points: Float32Array, settings: Pick<FitSettings, 'sigma'>): FitEvidence | null {
  const held = (fit.kind === 'sphere' || fit.kind === 'cylinder') && fit.held !== undefined
  const r = readerOf(fit, !held)
  if (!r) return null
  const n = r.parameters.length
  const cut = settings.sigma > 0 && fit.sigma > 0 ? settings.sigma * fit.sigma : Infinity
  const a = new Float64Array(n * n)
  const used: number[] = []
  const normals: number[] = []
  const residuals: number[] = []
  const rows: number[] = []
  const kept: number[] = []
  for (let i = 0; i < points.length / 3; i++) {
    const p: Vec3 = [points[i * 3], points[i * 3 + 1], points[i * 3 + 2]]
    const read = r.read(p)
    if (!read || Math.abs(read.off) > cut) continue
    used.push(i)
    normals.push(...read.out)
    residuals.push(read.off)
    rows.push(...read.row)
    kept.push(...p)
    for (let j = 0; j < n; j++) for (let k = 0; k < n; k++) a[j * n + k] += read.row[j] * read.row[k]
  }
  return {
    at: r.at,
    directions: { u: r.u, v: r.v, w: r.w },
    parameters: r.parameters,
    covariance: used.length > n ? inverse(n, a) : null,
    coverage: coverageOf(fit, Float32Array.from(kept)),
    used: Uint32Array.from(used),
    normals: Float32Array.from(normals),
    rows: Float32Array.from(rows),
    residuals: Float32Array.from(residuals),
  }
}
