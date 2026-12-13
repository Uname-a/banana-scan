// SPDX-License-Identifier: AGPL-3.0-only
// Capture in one call: a scan and a region in, the relief off its base out,
// with the frame it lies in, the scan's scatter and what to say about it.
// The worker holds the scan as the app's MeshGraph and calls this; the panel
// and the agent's command read the answer.
//
// Built on extract.ts, baseSurface.ts and signal.ts beside it; the scatter
// read as the app's localNoise reads it, with a quadric for its plane, and
// off the grid by its cellNoise where the scan's rings are too few.

import type { MeshBVH } from 'three-mesh-bvh'
import { cellNoise } from '../../../src/core/geometry/heightGrid'
import { solveLinear, symmetricEigen3 } from '../../../src/core/fit/linalg'
import { meanEdgeLength } from '../../../src/core/mesh/edgeLength'
import type { MeshGraph } from '../../../src/core/types'
import { CaptureError, liftRelief, type AutoChoice, type BaseChoice, type BaseSurface } from './baseSurface'
import { sampleVertices, scanPatch, suggestCell, type SampleFrame, type ScanPatch, type WorldBox } from './extract'
import { textureSignal, type CaptureWarning, type TextureSignal } from './signal'
import type { HeightField, Period } from './types'

export { CaptureError }

export interface CaptureOptions {
  /** The marked vertices (scan vertex numbers): the triangles with all three
   *  corners among them are read. */
  region?: Uint32Array
  /** A box in the world, mm: the triangles with all three corners in it. */
  box?: WorldBox
  /** The base surface; `auto` (the default) takes the simplest that holds. */
  base?: BaseChoice
  /** follow's cutoff, mm: wider is shape, narrower texture. */
  followWidth?: number
  /** The cell, mm; half the region's mean edge length, rounded, by default. */
  cell?: number
  /** The most cells; the cell is widened to keep to it. */
  maxCells?: number
  /** The texture's repeat, when known, mm or as two vectors: for the cells
   *  per repeat. */
  period?: number | Period
  /** A BVH over the whole scan, when neither region nor box is given. */
  bvh?: MeshBVH
}

export interface CaptureResult {
  /** The relief off the base, mm, positive out of the part, NaN where the
   *  scan has nothing. */
  field: HeightField
  base: BaseSurface
  /** Where each cell lies on the scan (framePoint). */
  frame: SampleFrame
  warnings: CaptureWarning[]
  /** The scan's scatter over the region, an RMS, mm. */
  noise: number
  /** Empty cells, a share of all. */
  emptyShare: number
  /** The relief's peak to valley (0.5th to 99.5th percentile), mm. */
  depth: number
  signal: TextureSignal
  /** The region's mean edge length, mm. */
  edge: number
  /** Why `auto` took the base it did. */
  auto?: AutoChoice
}

/** The cells unless told otherwise: 1000 × 1000. */
export const CAPTURE_MAX_CELLS = 1_000_000
/** How many vertices the scatter is read round, and how many neighbours
 *  each ring holds at most and at least. */
const NOISE_SAMPLE = 4000
const RING_MOST = 48
const RING_LEAST = 12
/** Fewer rings than this and the scatter is read off the grid. */
const NOISE_LEAST = 10

/** The scan's scatter over the patch, an RMS, mm: round an even sample of
 *  its vertices, each one's two rings of neighbours within the region, a
 *  quadric fitted to them in the frame of their best plane, and the RMS off
 *  it (over n − 6, the quadric's six coefficients taken from the count) —
 *  the median of those. This is localNoise's reading (scanQa) with a
 *  quadric for its plane: on a textured surface the texture's own bend
 *  across a ring is not scatter, and a plane reads it as such (a bare sine
 *  bump pattern 0.4 mm deep, 4 mm across, scanned at 0.3 mm, reads 0.03 mm
 *  of scatter off a plane and 0.01 off a quadric). NaN when too few rings
 *  can be read. */
export function regionNoise(scan: MeshGraph, patch: ScanPatch): number {
  const inside = new Uint8Array(scan.vertexCount)
  for (let i = 0; i < patch.vertices.length; i++) inside[patch.vertices[i]] = 1
  const sample = sampleVertices(patch.vertices, NOISE_SAMPLE)
  const p = scan.positions
  const ring: number[] = []
  const seen = new Set<number>()
  const ata = new Float64Array(36)
  const atb = new Float64Array(6)
  const t = new Float64Array(6)
  const local = new Float64Array(RING_MOST * 3 + 3)
  const rms: number[] = []
  for (let k = 0; k < sample.length; k++) {
    const v = sample[k]
    ring.length = 0
    seen.clear()
    seen.add(v)
    ring.push(v)
    for (let e = scan.adjOffsets[v]; e < scan.adjOffsets[v + 1] && ring.length < RING_MOST; e++) {
      const u = scan.adjList[e]
      if (!inside[u] || seen.has(u)) continue
      seen.add(u)
      ring.push(u)
    }
    const first = ring.length
    for (let i = 1; i < first && ring.length < RING_MOST; i++) {
      const u = ring[i]
      for (let e = scan.adjOffsets[u]; e < scan.adjOffsets[u + 1] && ring.length < RING_MOST; e++) {
        const w = scan.adjList[e]
        if (!inside[w] || seen.has(w)) continue
        seen.add(w)
        ring.push(w)
      }
    }
    const n = ring.length
    if (n < RING_LEAST) continue
    let cx = 0, cy = 0, cz = 0
    for (const u of ring) {
      cx += p[u * 3]
      cy += p[u * 3 + 1]
      cz += p[u * 3 + 2]
    }
    cx /= n
    cy /= n
    cz /= n
    let xx = 0, xy = 0, xz = 0, yy = 0, yz = 0, zz = 0
    for (const u of ring) {
      const x = p[u * 3] - cx, y = p[u * 3 + 1] - cy, z = p[u * 3 + 2] - cz
      xx += x * x
      xy += x * y
      xz += x * z
      yy += y * y
      yz += y * z
      zz += z * z
    }
    const { vectors } = symmetricEigen3([xx, xy, xz, xy, yy, yz, xz, yz, zz])
    const [w, a, b] = vectors
    // Coordinates scaled by the ring's reach, so the normal equations stay
    // well conditioned on a fine scan.
    let reach = 0
    for (let i = 0; i < n; i++) {
      const u = ring[i]
      const x = p[u * 3] - cx, y = p[u * 3 + 1] - cy, z = p[u * 3 + 2] - cz
      local[i * 3] = x * a[0] + y * a[1] + z * a[2]
      local[i * 3 + 1] = x * b[0] + y * b[1] + z * b[2]
      local[i * 3 + 2] = x * w[0] + y * w[1] + z * w[2]
      reach = Math.max(reach, Math.abs(local[i * 3]), Math.abs(local[i * 3 + 1]))
    }
    if (!(reach > 0)) continue
    ata.fill(0)
    atb.fill(0)
    const terms = (i: number) => {
      const x = local[i * 3] / reach, y = local[i * 3 + 1] / reach
      t[0] = 1
      t[1] = x
      t[2] = y
      t[3] = x * x
      t[4] = x * y
      t[5] = y * y
    }
    for (let i = 0; i < n; i++) {
      terms(i)
      const h = local[i * 3 + 2]
      for (let r = 0; r < 6; r++) {
        atb[r] += t[r] * h
        for (let c = 0; c < 6; c++) ata[r * 6 + c] += t[r] * t[c]
      }
    }
    const q = solveLinear(6, ata, atb)
    if (!q) continue
    let ss = 0
    for (let i = 0; i < n; i++) {
      terms(i)
      let h = 0
      for (let r = 0; r < 6; r++) h += t[r] * q[r]
      ss += (local[i * 3 + 2] - h) ** 2
    }
    rms.push(Math.sqrt(ss / (n - 6)))
  }
  if (rms.length < NOISE_LEAST) return Number.NaN
  rms.sort((x, y) => x - y)
  return rms[Math.floor(rms.length / 2)]
}

/** Lift the relief of a textured surface off a scan as a height field in
 *  millimetres. Throws a CaptureError when the region holds no triangle
 *  (`noRegion`), its points lie in a line (`degenerate`) or no ray met it
 *  (`empty`). */
export function captureTexture(scan: MeshGraph, opts: CaptureOptions = {}): CaptureResult {
  const patch = scanPatch(scan, { region: opts.region, box: opts.box, bvh: opts.bvh })
  if (!patch) throw new CaptureError('noRegion')
  const edge = meanEdgeLength(scan.positions, patch.indices)
  const cell = opts.cell && opts.cell > 0 ? opts.cell : suggestCell(scan.positions, patch.indices)
  const measured = regionNoise(scan, patch)
  const lifted = liftRelief(patch, opts.base ?? 'auto', {
    cell,
    maxCells: opts.maxCells ?? CAPTURE_MAX_CELLS,
    noise: Number.isNaN(measured) ? 0 : measured,
    ...(opts.followWidth !== undefined ? { followWidth: opts.followWidth } : {}),
  })
  const f = lifted.field
  let any = false
  for (let i = 0; i < f.heights.length && !any; i++) any = !Number.isNaN(f.heights[i])
  if (!any) throw new CaptureError('empty')
  const noise = Number.isNaN(measured) ? cellNoise(f.heights, f.cols, f.rows) : measured
  const signal = textureSignal(f, { noise, scanEdge: edge, ...(opts.period !== undefined ? { period: opts.period } : {}) })
  return {
    field: f,
    base: lifted.base,
    frame: lifted.frame,
    warnings: [...lifted.warnings, ...signal.warnings],
    noise,
    emptyShare: signal.emptyShare,
    depth: signal.depth,
    signal,
    edge,
    ...(lifted.auto ? { auto: lifted.auto } : {}),
  }
}
