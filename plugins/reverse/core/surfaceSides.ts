// SPDX-License-Identifier: AGPL-3.0-only
// A fitted surface's edges held on the faces beside it, or tangent to them
// (SurfaceFitParams.sides). The surface is fitted free first: that says
// where each edge meets its face. The edge is put there — the sheet ends on
// the face instead of a margin past the region — and the fit is made again
// with the face's height along the edge, and its slope where it is to be
// tangent, as rows that weigh far more than any point of the scan.

import type { Vec3 } from '../../../src/core/types'
import { addScaled, dot, sub } from '../../../src/core/vec'
import type { SurfaceEdge } from './features'
import { evalSurface, type SurfaceFitResult, type SurfaceHold } from './surfaceFit'

/** A face an edge is held to: its nearest points to those given, and its
 *  normals there. */
export interface HeldFace {
  edge: SurfaceEdge
  mode: 'contact' | 'tangent'
  closest: (points: readonly Vec3[]) => { at: Vec3; normal: Vec3 }[]
}

/** How an edge held came out: the most its points lie off the face, mm, and
 *  the most the surface turns from it there, degrees. */
export interface HeldSide {
  edge: SurfaceEdge
  mode: 'contact' | 'tangent'
  gap: number
  angle: number
}

/** Places along an edge its face is read at. */
const SAMPLES = 48
/** A face steeper than this against the height direction, as the cosine of
 *  its normal to it, has no one height over a place: 80°. */
const UPRIGHT = 0.17
/** Rounds of taking a place up the height direction onto the face, and how
 *  near is there, mm. */
const LIFTS = 20
const LIFTED = 1e-6
/** A face further from the region's edge than this share of the region's
 *  extent is not beside that edge. */
const BESIDE = 0.5

const isU = (edge: SurfaceEdge) => edge === 'u0' || edge === 'u1'
const isLow = (edge: SurfaceEdge) => edge === 'u0' || edge === 'v0'

/** What holds the fit's edges to their faces. `reach` is the region's own
 *  extent over the fit's plane, without the margin. */
export function holdOn(fit: SurfaceFitResult, faces: readonly HeldFace[], reach: { u: [number, number]; v: [number, number] }): SurfaceHold {
  const uRange: [number, number] = [...fit.uRange]
  const vRange: [number, number] = [...fit.vRange]
  const place = (edge: SurfaceEdge, at: number, along: number): Vec3 => evalSurface(fit, isU(edge) ? at : along, isU(edge) ? along : at)
  for (const f of faces) {
    const [across, along] = isU(f.edge) ? [reach.u, reach.v] : [reach.v, reach.u]
    const axis = isU(f.edge) ? fit.axisU : fit.axisV
    const end = across[isLow(f.edge) ? 0 : 1]
    const from = Array.from({ length: SAMPLES }, (_, i) => place(f.edge, end, along[0] + ((along[1] - along[0]) * (i + 0.5)) / SAMPLES))
    const at = f.closest(from).map((q) => dot(sub(q.at, fit.origin), axis)).sort((a, b) => a - b)
    const middle = at[at.length >> 1]
    if (Math.abs(middle - end) > BESIDE * (across[1] - across[0])) {
      // units-ok: build message, also the agent's answer
      throw new Error(`The face edge ${f.edge} is held to lies ${Math.abs(middle - end).toFixed(1)} mm from that edge of the region: name the edge that is beside it, or mark the region up to the face.`)
    }
    ;(isU(f.edge) ? uRange : vRange)[isLow(f.edge) ? 0 : 1] = middle
  }
  const rows: SurfaceHold['rows'] = []
  for (const f of faces) {
    const u = isU(f.edge)
    const at = (u ? uRange : vRange)[isLow(f.edge) ? 0 : 1]
    const along = u ? vRange : uRange
    const places = Array.from({ length: SAMPLES }, (_, i) => along[0] + ((along[1] - along[0]) * i) / (SAMPLES - 1))
    // Up the height direction onto the face, by its plane at the nearest
    // point, over and over.
    const points = places.map((t) => place(f.edge, at, t))
    let near = f.closest(points)
    for (let round = 0; round < LIFTS; round++) {
      let moved = 0
      points.forEach((p, i) => {
        const up = dot(near[i].normal, fit.normal)
        if (Math.abs(up) < UPRIGHT) return
        const by = dot(near[i].normal, sub(near[i].at, p)) / up
        points[i] = addScaled(p, fit.normal, by)
        moved = Math.max(moved, Math.abs(by))
      })
      if (moved < LIFTED) break
      near = f.closest(points)
    }
    places.forEach((t, i) => {
      const { normal } = near[i]
      const up = dot(normal, fit.normal)
      if (Math.abs(up) < UPRIGHT) {
        // An upright wall takes the edge at any height: where it stands is
        // where the edge was put.
        if (f.mode === 'contact') return
        throw new Error(`The face edge ${f.edge} is to be tangent to stands along the surface’s height direction there, and a surface of heights cannot follow it: hold the edge on it (mode contact), or give another height direction (fit.normal).`)
      }
      rows.push({ edge: f.edge, at: t, height: dot(sub(points[i], fit.origin), fit.normal), ...(f.mode === 'tangent' ? { slope: -dot(normal, u ? fit.axisU : fit.axisV) / up } : {}) })
    })
  }
  return { origin: fit.origin, axes: [fit.axisU, fit.axisV, fit.normal], uRange, vRange, rows }
}

/** How each edge held came out, read off the surface as fitted. */
export function heldSides(fit: SurfaceFitResult, faces: readonly HeldFace[]): HeldSide[] {
  return faces.map((f) => {
    const u = isU(f.edge)
    const range = u ? fit.uRange : fit.vRange
    const at = range[isLow(f.edge) ? 0 : 1]
    const along = u ? fit.vRange : fit.uRange
    // The slopes by a step inward, small beside a span.
    const step = 1e-4 * (range[1] - range[0]) * (isLow(f.edge) ? 1 : -1)
    const side = 1e-4 * (along[1] - along[0])
    const on = (a: number, t: number) => evalSurface(fit, u ? a : t, u ? t : a)
    // Clear of the ends, so that the step along stays on the surface.
    const places = Array.from({ length: SAMPLES }, (_, i) => along[0] + side + ((along[1] - along[0] - 2 * side) * i) / (SAMPLES - 1))
    const points = places.map((t) => on(at, t))
    const near = f.closest(points)
    let gap = 0
    let angle = 0
    points.forEach((p, i) => {
      gap = Math.max(gap, Math.hypot(...sub(near[i].at, p)))
      const a = sub(on(at + step, places[i]), p)
      const b = sub(on(at, places[i] + side), p)
      const n: Vec3 = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
      const cos = Math.abs(dot(n, near[i].normal)) / (Math.hypot(...n) || 1)
      angle = Math.max(angle, (Math.acos(Math.min(1, cos)) * 180) / Math.PI)
    })
    return { edge: f.edge, mode: f.mode, gap, angle }
  })
}
