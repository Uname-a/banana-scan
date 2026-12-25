// SPDX-License-Identifier: AGPL-3.0-only
// Surfaces sewn edge to edge, read: how wide the gaps were that the sewing
// closed, which edges stay open, and a solid of the shell where it closes.

import type { Vec3 } from '../../../src/core/types'
import type { RawEdge, ReKernel, Shape } from './kernel'

/** What a sewing made — see Builder.combineSheet. */
export interface SewReport {
  /** The surfaces sewn, by name. */
  joined: string[]
  /** How far apart two edges could lie and still be sewn, mm. */
  tolerance: number
  faces: number
  /** No edge is left open and none joins more than two faces. */
  closed: boolean
  /** The result is a solid. */
  solid: boolean
  /** The widest gap between two edges sewn into one, mm. */
  gap: number
  /** The edges still open, the longest first. */
  open: { length: number; line: Float32Array }[]
  /** Edges where more than two faces meet. */
  nonManifold: number
}

/** The points of an edge a gap is read at, its ends left out: there it
 *  meets its neighbours whatever is sewn. */
const SAMPLES = [0.1, 0.3, 0.5, 0.7, 0.9]

/** Within this of an edge still open, a point is on it, mm. */
const ON_RIM_MM = 1e-4

function samplesOf(e: RawEdge): Vec3[] {
  if (e.path && e.path.length > 6) {
    const path = e.path
    const n = path.length / 3 - 1
    return [...new Set(SAMPLES.map((t) => Math.round(t * n)))].filter((i) => i > 0 && i < n).map((i) => [path[i * 3], path[i * 3 + 1], path[i * 3 + 2]] as Vec3)
  }
  const [a, b] = e.ends
  return SAMPLES.map((t) => [0, 1, 2].map((k) => a[k] + (b[k] - a[k]) * t) as Vec3)
}

/** The edges of a shape with one face to them. */
function openEdges(k: ReKernel, shape: Shape, chord: number): RawEdge[] {
  const open = new Set(k.oddEdges(shape).edges.filter((e) => e.kind === 'free').map((e) => e.hash))
  return open.size === 0 ? [] : k.edges(shape, chord).filter((e) => open.has(e.hash))
}

/** `sheets` sewn into `shape` at `tolerance`, read. */
export function sewReport(k: ReKernel, sheets: readonly { name: string; shape: Shape }[], shape: Shape, tolerance: number, solid: boolean, chord: number): SewReport {
  const { counts } = k.oddEdges(shape)
  const rim = openEdges(k, shape, chord)
  const rimShape = rim.length > 0 ? k.edgeCompound(shape, rim.map((e) => e.hash)) : null
  const own = sheets.map((s) => ({ shape: s.shape, edges: openEdges(k, s.shape, chord) }))
  const each = own.map((s) => (s.edges.length > 0 ? k.edgeCompound(s.shape, s.edges.map((e) => e.hash)) : null))
  let gap = 0
  try {
    own.forEach((s, i) => {
      for (const e of s.edges) {
        const others = s.edges.filter((x) => x !== e)
        for (const p of samplesOf(e)) {
          if (rimShape && k.distanceToPoint(rimShape, p) <= ON_RIM_MM) continue
          let near = Infinity
          each.forEach((c, j) => {
            if (c !== null && j !== i) near = Math.min(near, k.distanceToPoint(c, p))
          })
          // Sewn to its own sheet: a skin that runs round and meets itself.
          if (near > tolerance && others.length > 0) {
            const mine = k.edgeCompound(s.shape, others.map((x) => x.hash))
            try {
              near = Math.min(near, k.distanceToPoint(mine, p))
            } finally {
              k.release(mine)
            }
          }
          if (near <= tolerance) gap = Math.max(gap, near)
        }
      }
    })
  } finally {
    if (rimShape) k.release(rimShape)
    for (const c of each) if (c !== null) k.release(c)
  }
  return {
    joined: sheets.map((s) => s.name),
    tolerance,
    faces: k.faceCount(shape),
    closed: counts.free === 0 && counts.nonManifold === 0,
    solid,
    gap,
    open: rim.map((e) => ({ length: e.length, line: e.polyline })).sort((a, b) => b.length - a.length),
    nonManifold: counts.nonManifold,
  }
}

/** A length in words, to a hundredth, or two figures of a smaller one. */
export const mmWords = (v: number): string => (v >= 0.1 ? v.toFixed(2) : Number(v.toPrecision(2)).toString())
