// SPDX-License-Identifier: AGPL-3.0-only
// A skin over rows of poles: a B-spline surface whose rows are the same
// curve carried and changed from station to station — a section swept along
// a path, or one section become another. The poles of the row run through the
// stations as cubic splines, so the surface is that very motion between
// them, held to it by numbers (rowsWithin), and not the kernel's
// approximation of it, which on a path read off a scan stood a millimetre
// off a bar it was fitted to within 0.03 mm. Faces next to each other share
// the poles of the edge between them, so they meet exactly. Pure numbers but
// for closedSkin, which has the kernel make the faces and sew them.

import type { Vec3 } from '../../../src/core/types'
import { add, cross, dot, len, scale, sub } from '../../../src/core/vec'
import type { ReKernel } from './kernel'
import type { LoopPiece, Shape } from './kernelTypes'
import { bezierChainToBSpline } from './sketchSpline'

/** One patch across the stations: at each, the poles of its curve — a line's
 *  two (degree 1) or a cubic's on the knots given. */
export interface SkinPatch {
  degree: 1 | 3
  knots: number[]
  mults: number[]
  rows: Vec3[][]
}

/** What a skin is sewn within, mm: its faces share their edges to the last
 *  figure, and its ends are cut of the same curves. */
const SEW_MM = 1e-3
/** How far the solid's volume may lie off the skin's own, as a share. */
const VOLUME_OFF = 2e-3

/** The slopes with which values run through their stations with the
 *  curvature going on through each: at an open end the slope given, or none
 *  given, no curvature there. `values[i]` is station i's, all of one length. */
export function slopesThrough(at: readonly number[], values: readonly Float64Array[], ends: { start?: Float64Array | null; end?: Float64Array | null; closed?: boolean } = {}): Float64Array[] {
  const n = values.length
  const dim = values[0].length
  if (ends.closed) {
    // Round and round: solved over the round before and the one after, whose
    // far ends no longer reach the one between.
    const m = n - 1
    const total = at[m] - at[0]
    const wide = Math.min(m, 24)
    const idx: number[] = []
    for (let i = -wide; i <= m + wide; i++) idx.push(i)
    const wrapped = idx.map((i) => values[((i % m) + m) % m])
    const where = idx.map((i) => at[((i % m) + m) % m] + Math.floor(i / m) * total)
    const s = slopesThrough(where, wrapped)
    return s.slice(wide, wide + m + 1)
  }
  if (n === 2) {
    const h = at[1] - at[0]
    const chord = Float64Array.from(values[0], (v, k) => (values[1][k] - v) / h)
    return [ends.start ?? chord, ends.end ?? chord]
  }
  // Thomas over: slope[i-1]·lo + slope[i]·di + slope[i+1]·up = r.
  const lo = new Float64Array(n)
  const di = new Float64Array(n)
  const up = new Float64Array(n)
  const r = Array.from({ length: n }, () => new Float64Array(dim))
  const h = (i: number) => at[i + 1] - at[i]
  for (let i = 0; i < n; i++) {
    if (i === 0 || i === n - 1) {
      const given = i === 0 ? ends.start : ends.end
      di[i] = 1
      if (given) r[i].set(given)
      else {
        const a = i === 0 ? 0 : n - 2
        if (i === 0) up[i] = 0.5
        else lo[i] = 0.5
        for (let k = 0; k < dim; k++) r[i][k] = (1.5 * (values[a + 1][k] - values[a][k])) / h(a)
      }
      continue
    }
    const [a, b] = [h(i - 1), h(i)]
    lo[i] = b
    di[i] = 2 * (a + b)
    up[i] = a
    for (let k = 0; k < dim; k++) r[i][k] = 3 * ((b * (values[i][k] - values[i - 1][k])) / a + (a * (values[i + 1][k] - values[i][k])) / b)
  }
  for (let i = 1; i < n; i++) {
    const f = lo[i] / di[i - 1]
    di[i] -= f * up[i - 1]
    for (let k = 0; k < dim; k++) r[i][k] -= f * r[i - 1][k]
  }
  for (let i = n - 1; i >= 0; i--) for (let k = 0; k < dim; k++) r[i][k] = (r[i][k] - (i + 1 < n ? up[i] * r[i + 1][k] : 0)) / di[i]
  return r
}

/** The value between two stations, by their values and slopes. */
export function between(a: Float64Array, da: Float64Array, b: Float64Array, db: Float64Array, h: number, f: number): Float64Array {
  const f2 = f * f
  const f3 = f2 * f
  const [p, q, r, s] = [2 * f3 - 3 * f2 + 1, (f3 - 2 * f2 + f) * h, -2 * f3 + 3 * f2, (f3 - f2) * h]
  return Float64Array.from(a, (v, k) => p * v + q * da[k] + r * b[k] + s * db[k])
}

/**
 * The stations, out of many, whose spline runs within `tolerance` of the
 * values at all of them: `first` to begin with, then one in the middle of
 * each stretch that strays, until none does or none is left between.
 */
export function rowsWithin(at: readonly number[], values: readonly Float64Array[], first: readonly number[], tolerance: number, closed: boolean, ends: { start?: Float64Array; end?: Float64Array } = {}): { picked: number[]; slopes: Float64Array[]; off: number } {
  let picked = [...new Set(first)].sort((a, b) => a - b)
  for (;;) {
    const slopes = slopesThrough(picked.map((i) => at[i]), picked.map((i) => values[i]), { ...ends, closed })
    const more: number[] = []
    let worst = 0
    for (let j = 0; j + 1 < picked.length; j++) {
      const [a, b] = [picked[j], picked[j + 1]]
      let off = 0
      for (let i = a + 1; i < b; i++) {
        const v = between(values[a], slopes[j], values[b], slopes[j + 1], at[b] - at[a], (at[i] - at[a]) / (at[b] - at[a]))
        for (let k = 0; k < v.length; k += 3) off = Math.max(off, Math.hypot(v[k] - values[i][k], v[k + 1] - values[i][k + 1], v[k + 2] - values[i][k + 2]))
      }
      worst = Math.max(worst, off)
      if (off > tolerance && b - a > 1) more.push((a + b) >> 1)
    }
    if (more.length === 0) return { picked, slopes, off: worst }
    picked = [...picked, ...more].sort((a, b) => a - b)
  }
}

/** The surface through a patch's rows: poles by row of the curve and by
 *  station, with the knots along the stations. */
export function patchSurface(p: SkinPatch, at: readonly number[], slopes: readonly Vec3[][]): Parameters<ReKernel['nurbsFace']>[0] {
  const n = p.rows[0].length
  const spans = at.slice(1).map((s, i) => s - at[i])
  const flat = (row: readonly Vec3[]) => row.flat()
  const beziers = spans.map((h, i) => {
    const [a, b] = [flat(p.rows[i]), flat(p.rows[i + 1])]
    const [da, db] = [flat(slopes[i]), flat(slopes[i + 1])]
    return [a, a.map((v, k) => v + (da[k] * h) / 3), b.map((v, k) => v - (db[k] * h) / 3), b]
  })
  const along = bezierChainToBSpline(beziers, spans)
  const poles = Array.from({ length: n }, (_, i) => along.poles.map((row): Vec3 => [row[i * 3], row[i * 3 + 1], row[i * 3 + 2]]))
  return { degreeU: p.degree, degreeV: 3, poles, knotsU: p.knots, knotsV: along.knots, multsU: p.mults, multsV: along.mults }
}

/** A row's own curve as a piece, for a cap's edge. */
export const rowPiece = (p: SkinPatch, i: number): LoopPiece => (p.degree === 1 ? { kind: 'line', a: p.rows[i][0], b: p.rows[i][1] } : { kind: 'spline', poles: p.rows[i], knots: p.knots, mults: p.mults })

/** What a closed skin's loops are made of: for each loop — the outer, then
 *  the holes — its patches round it, and the slopes of their rows. */
export interface SkinLoop {
  patches: SkinPatch[]
  slopes: Vec3[][][]
}

/** The volume a skin bounds with its flat ends, by its rows sampled. */
export function skinVolume(sampled: readonly (readonly Vec3[][])[], closed: boolean): number {
  let v = 0
  const tet = (a: Vec3, b: Vec3, c: Vec3) => dot(a, cross(b, c)) / 6
  for (const rows of sampled) {
    const n = rows[0].length
    const origin = rows[0][0]
    const o = rows.map((r) => r.map((p) => sub(p, origin)))
    for (let i = 0; i + 1 < rows.length; i++)
      for (let k = 0; k < n; k++) {
        const j = (k + 1) % n
        v += tet(o[i][k], o[i][j], o[i + 1][j]) + tet(o[i][k], o[i + 1][j], o[i + 1][k])
      }
    if (closed) continue
    for (const [row, way] of [[o[0], -1], [o[o.length - 1], 1]] as const) {
      const mid = scale(row.reduce((s, p) => add(s, p), [0, 0, 0] as Vec3), 1 / n)
      for (let k = 0; k < n; k++) v += way * tet(mid, row[k], row[(k + 1) % n])
    }
  }
  return v
}

/**
 * The solid a skin bounds: its faces made, its two ends closed with flat
 * faces — `caps`, the loops they are cut by — unless it closes on itself,
 * all sewn; and the solid held to the volume the skin itself has.
 */
export function closedSkin(k: ReKernel, at: readonly number[], loops: readonly SkinLoop[], caps: readonly { outer: LoopPiece[]; holes: LoopPiece[][] }[], volume: number): Shape {
  const faces: Shape[] = []
  try {
    for (const loop of loops) loop.patches.forEach((p, i) => faces.push(k.nurbsFace(patchSurface(p, at, loop.slopes[i]))))
    for (const cap of caps) faces.push(k.face(cap))
    const solid = k.sewPatches(faces, SEW_MM, true)
    if (!k.isClosedSolid(solid)) {
      k.release(solid)
      throw new Error('The skin did not close to a solid: a face of it crosses another, or is folded.')
    }
    const got = k.volume(solid)
    if (Math.abs(got - Math.abs(volume)) > VOLUME_OFF * Math.abs(volume)) {
      k.release(solid)
      // units-ok: build message, also the agent's answer
      throw new Error(`The solid came out at ${Math.round(got * 10) / 10} mm³ where its skin holds ${Math.round(Math.abs(volume) * 10) / 10}: the kernel did not take the shape as it is.`)
    }
    return solid
  } finally {
    k.release(...faces)
  }
}

/** The longest a row's poles reach apart: a size to hold tolerances to. */
export const rowReach = (row: readonly Vec3[]): number => Math.max(...row.map((p) => len(sub(p, row[0]))))
