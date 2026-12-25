// SPDX-License-Identifier: AGPL-3.0-only
// A fitted surface's edges held on the faces beside it, or tangent to them
// (SurfaceFitParams.sides). The surface is fitted free first: that says
// where each edge meets its face. The edge is put there — the sheet ends on
// the face instead of a margin past the region — and the fit is made again
// with the face's height along the edge, and its slope where it is to be
// tangent, as rows that weigh far more than any point of the scan.

import type { Vec3 } from '../../../src/core/types'
import { addScaled, dot, len, sub } from '../../../src/core/vec'
import type { SurfaceEdge } from './features'
import { evalSurface, type SurfaceFitResult, type SurfaceHold } from './surfaceFit'

/** A face an edge is held to: its nearest points to those given, and its
 *  normals there. */
export interface HeldFace {
  edge: SurfaceEdge
  mode: 'contact' | 'tangent'
  closest: (points: readonly Vec3[]) => { at: Vec3; normal: Vec3 }[]
  /** How far points lie off the face as it is trimmed: `closest` is on its
   *  surface, which has no end. Without it the face has none. */
  off?: (points: readonly Vec3[]) => number[]
  /** The nearest points of the face as it is trimmed, for an edge that stops
   *  short of where the face begins. */
  trimmed?: (points: readonly Vec3[]) => Vec3[]
}

/** How an edge held came out, where the face is beside it: the most its
 *  points lie off the face, mm, and the most the surface turns from it there,
 *  degrees — and the share of the edge past the face's own end, held to
 *  nothing. */
export interface HeldSide {
  edge: SurfaceEdge
  mode: 'contact' | 'tangent'
  gap: number
  angle: number
  beyond?: number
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
/** An edge is on its face within this, mm, and past the face's end where the
 *  face is further. */
const ON_FACE_MM = 0.05
/** Tangent to it within this, degrees. */
const TANGENT_DEG = 3
/** So far off it an edge is not held at all, mm: the surface there is not
 *  what was asked. */
const LOST_MM = 0.5
/** Past the face's end with more than this share of itself, an edge is held
 *  to a face that is not beside it; with more than the lesser, that is
 *  said. */
const BEYOND_MOST = 0.5
const BEYOND_SAID = 0.02

const isU = (edge: SurfaceEdge) => edge === 'u0' || edge === 'u1'
const isLow = (edge: SurfaceEdge) => edge === 'u0' || edge === 'v0'

/** Where the edge is taken on to, along the axis across it, when it stops
 *  short of where the face as trimmed begins: a region marked up to a face
 *  ends a scan point before it, over the face's surface and not over the
 *  face. Null where the face is beside the edge as it lies, and where going
 *  on brings the edge to no more of it. `feet` are the edge's points on the
 *  face's surface, `out` the way off the region. */
function whereFaceBegins(f: HeldFace, feet: readonly Vec3[], origin: Vec3, axis: Vec3, out: 1 | -1): number | null {
  if (!f.off || !f.trimmed) return null
  const short = f.off(feet).flatMap((d, i) => (d > ON_FACE_MM ? [feet[i]] : []))
  if (short.length <= BEYOND_MOST * feet.length) return null
  // Past a face's end to the side, going on brings an edge no nearer.
  const ahead = f.trimmed(short).flatMap((q, i) => {
    const d = sub(q, short[i])
    const by = out * dot(d, axis)
    return by > 0 && len(d) - by <= ON_FACE_MM ? [dot(sub(q, origin), axis)] : []
  })
  if (ahead.length <= BEYOND_MOST * short.length) return null
  // The furthest of them: a face begins along a line hardly ever square to
  // the fit's own axes.
  return out > 0 ? Math.max(...ahead) : Math.min(...ahead)
}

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
    const feet = f.closest(from)
    const at = feet.map((q) => dot(sub(q.at, fit.origin), axis)).sort((a, b) => a - b)
    const middle = whereFaceBegins(f, feet.map((q) => q.at), fit.origin, axis, isLow(f.edge) ? -1 : 1) ?? at[at.length >> 1]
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
  // Where two held edges meet, one place cannot be at two heights.
  for (const a of faces) for (const b of faces) {
    if (!isU(a.edge) || isU(b.edge)) continue
    const height = (edge: SurfaceEdge, at: number) => rows.find((r) => r.edge === edge && r.at === at)?.height
    const [ha, hb] = [height(a.edge, vRange[isLow(b.edge) ? 0 : 1]), height(b.edge, uRange[isLow(a.edge) ? 0 : 1])]
    if (ha === undefined || hb === undefined || Math.abs(ha - hb) <= ON_FACE_MM) continue
    // units-ok: build message, also the agent's answer
    throw new Error(`The faces the edges ${a.edge} and ${b.edge} are held to do not meet at the corner the two edges make: they lie ${Math.abs(ha - hb).toFixed(2)} mm apart there. Hold one of the two edges and leave the other free, or name faces that meet there.`)
  }
  return { origin: fit.origin, axes: [fit.axisU, fit.axisV, fit.normal], uRange, vRange, rows }
}

/** How each edge held came out, read off the surface as fitted. `reach`, the
 *  region's own extent: past the face's end is told of it alone, not of the
 *  margin the surface has past the region at the edges left free. */
export function heldSides(fit: SurfaceFitResult, faces: readonly HeldFace[], reach?: { u: [number, number]; v: [number, number] }): HeldSide[] {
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
    // Where the face itself has ended, its surface going on is no face.
    const past = (f.off?.(near.map((q) => q.at)) ?? []).map((d) => d > ON_FACE_MM)
    const own = reach && (u ? reach.v : reach.u)
    const within = places.map((t) => !own || (t >= own[0] && t <= own[1]))
    const beyond = past.filter((x, i) => x && within[i]).length / Math.max(1, within.filter(Boolean).length)
    let gap = 0
    let angle = 0
    points.forEach((p, i) => {
      if (past[i]) return
      gap = Math.max(gap, Math.hypot(...sub(near[i].at, p)))
      const a = sub(on(at + step, places[i]), p)
      const b = sub(on(at, places[i] + side), p)
      const n: Vec3 = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
      const cos = Math.abs(dot(n, near[i].normal)) / (Math.hypot(...n) || 1)
      angle = Math.max(angle, (Math.acos(Math.min(1, cos)) * 180) / Math.PI)
    })
    return { edge: f.edge, mode: f.mode, gap, angle, ...(beyond > 0 ? { beyond } : {}) }
  })
}

/** What is wrong with the edges held, a sentence each; one that is not held
 *  at all is refused. */
export function sidesSaid(sides: readonly HeldSide[]): string[] {
  const out: string[] = []
  for (const { edge, mode, gap, angle, beyond = 0 } of sides) {
    const share = `${Math.round(100 * beyond)} %`
    if (beyond > BEYOND_MOST) throw new Error(`The face the edge ${edge} is held to ends before it: ${share} of the edge has no face beside it. Name the face that is beside the whole of it, or leave the edge free.`)
    // units-ok: build message, also the agent's answer
    if (gap > LOST_MM) throw new Error(`The edge ${edge} cannot be held on that face: it came out up to ${gap.toFixed(2)} mm off it. The surface's edge is straight seen along its height direction and the face is not, or the net is too coarse to follow it: leave the edge free and trim the surface by the body, or give a finer net (fit.net).`)
    if (beyond > BEYOND_SAID) out.push(`${share} of the edge ${edge} runs past the end of the face it is held to, and is held to nothing there.`)
    // units-ok: build message, also the agent's answer
    if (gap > ON_FACE_MM) out.push(`The edge ${edge} lies up to ${gap.toFixed(2)} mm off the face it is held to.`)
    if (mode === 'tangent' && angle > TANGENT_DEG) out.push(`The surface turns by up to ${angle.toFixed(1)}° from the face the edge ${edge} is held tangent to.`)
  }
  return out
}
