// SPDX-License-Identifier: AGPL-3.0-only
// Baking the layers' heights into a part: each vertex moved along its normal
// by the height the layers give it there, composed in layer order.
//
// On a sharp edge a vertex has no one normal: the faces round it face
// different ways, and each should end its own height out, as the app's even
// move (core/mesh/evenMove.ts) has it for Shrink / expand — moved along a
// blend of their normals the faces would end short of their height near the
// edge and the edge would show a notch. Here the height differs from face to
// face as well as from point to point: under triplanar mapping each face
// reads its own projection, so the faces round an edge vertex ask for
// different heights. The move x is the least-squares answer to nᵢ·x = hᵢ for
// every face i round the vertex, each weighted by its angle there — the
// normal equations (Σ wᵢ nᵢnᵢᵀ) x = Σ wᵢ nᵢ hᵢ solved in the matrix's
// eigenbasis, its directions with too little weight to stand on left out
// (the even move's test: a flat's two in-plane directions, an edge's one
// along it). Where the faces are one surface that is the height along the
// normal; on an edge between two faces, or a corner of three, each face ends
// exactly at its own height.
//
// A vertex on an open rim stays where it is: the rim is where the part meets
// whatever it was cut from. Where a move would turn a triangle over — a
// steep texture on a tight bend — its corners' moves are halved, a few rounds
// over, and set to nothing if that is not enough.

import type { Vec3 } from '../../../src/core/types'
import { cornersOf, faceGeometry, nextCorner, rimPoints } from '../../../src/core/mesh/meshCorners'
import { MAX_STRETCH } from '../../../src/core/mesh/evenMove'
import { layerHeightAt, type LayerField } from './mapping'

/** A height source: the height, mm along the normal, at vertex `v` at
 *  (x, y, z), seen from a face whose normal is (nx, ny, nz). */
export type HeightAt = (v: number, x: number, y: number, z: number, nx: number, ny: number, nz: number) => number

/** The share of the strongest weight of the normals round a vertex that
 *  another direction must reach to be solved along: the spread of two faces
 *  30° apart, tan² 15°, as the even move has it. */
const EDGE_RATIO = Math.tan((15 * Math.PI) / 180) ** 2

/** Faces round a vertex further apart than this are either side of an edge
 *  and each read its own height. */
const EDGE_COS = Math.cos((30 * Math.PI) / 180)

/** Two faces' normals this close read one height. */
const SAME_COS = Math.cos((0.5 * Math.PI) / 180)

/** Rounds of halving the moves round a turned triangle. */
const FOLD_ROUNDS = 6

export interface DisplaceOptions {
  /** Whether a height depends on the face it is seen from (a triplanar
   *  layer): then every face round an edge vertex reads its own. */
  perFace?: boolean
  /** Vertices that must not move, 1 each, besides the open rims. */
  fixed?: Uint8Array
  /** A plane nothing may be moved past: a position · `normal` over `level`
   *  is brought back to it (the bed, kept flat). */
  floor?: { normal: Vec3; level: number }
  /** Rounds of halving round a turned triangle. */
  foldRounds?: number
}

export interface DisplaceReport {
  /** Vertices that moved. */
  moved: number
  /** Vertices on open rims, held. */
  rims: number
  /** Vertices whose move was backed off to keep a triangle from turning
   *  over, and triangles still turned after every round (0 when it held). */
  backedOff: number
  flipped: number
  /** The least and most height read along a vertex's normal, mm. */
  minHeight: number
  maxHeight: number
}

/**
 * The layers' heights composed into one source. In layer order a `cover`
 * layer lays its height over what is below by its weight there, an `add`
 * layer adds its height times its weight. A vertex no layer weighs reads
 * nothing and costs nothing.
 */
export function composeHeights(
  fields: LayerField[], blends: ('cover' | 'add')[], weights: Float32Array[], footprint: Float32Array,
): HeightAt {
  const count = fields.length
  return (v, x, y, z, nx, ny, nz) => {
    let h = 0
    for (let l = 0; l < count; l++) {
      const w = weights[l][v]
      if (!(w > 0)) continue
      const hl = layerHeightAt(fields[l], v, x, y, z, nx, ny, nz, footprint[v])
      h = blends[l] === 'cover' ? h + (hl - h) * w : h + hl * w
    }
    return h
  }
}

/** Each vertex's shortest edge, mm: the spacing a texture is read at
 *  there. The shortest, not the mean: a grid's diagonals would read it 20 %
 *  coarser than its rows sample, and blur detail the mesh can carry. */
export function vertexSpacing(positions: Float32Array, indices: Uint32Array): Float32Array {
  const n = positions.length / 3
  const out = new Float32Array(n).fill(Infinity)
  for (let c = 0; c < indices.length; c++) {
    const a = indices[c], b = indices[nextCorner(c)]
    const d = Math.hypot(positions[a * 3] - positions[b * 3], positions[a * 3 + 1] - positions[b * 3 + 1], positions[a * 3 + 2] - positions[b * 3 + 2])
    if (d > 0 && d < out[a]) out[a] = d
    if (d > 0 && d < out[b]) out[b] = d
  }
  for (let v = 0; v < n; v++) if (out[v] === Infinity) out[v] = 0
  return out
}

/** Eigenvalues and unit eigenvectors of a symmetric 3 × 3 matrix by cyclic
 *  Jacobi rotations (Golub and Van Loan, §8.5): `a` row-major, overwritten;
 *  values into `w`, vectors into the columns of `vecs`. */
function eigenSym3(a: Float64Array, w: Float64Array, vecs: Float64Array): void {
  vecs.fill(0)
  vecs[0] = vecs[4] = vecs[8] = 1
  for (let sweep = 0; sweep < 16; sweep++) {
    const off = a[1] * a[1] + a[2] * a[2] + a[5] * a[5]
    const diag = a[0] * a[0] + a[4] * a[4] + a[8] * a[8]
    if (off === 0 || off <= 1e-24 * diag) break
    for (let p = 0; p < 2; p++) {
      for (let q = p + 1; q < 3; q++) {
        const apq = a[p * 3 + q]
        if (apq === 0) continue
        const theta = (a[q * 3 + q] - a[p * 3 + p]) / (2 * apq)
        const t = (theta >= 0 ? 1 : -1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1))
        const c = 1 / Math.sqrt(t * t + 1)
        const s = t * c
        for (let k = 0; k < 3; k++) {
          const akp = a[k * 3 + p], akq = a[k * 3 + q]
          a[k * 3 + p] = c * akp - s * akq
          a[k * 3 + q] = s * akp + c * akq
        }
        for (let k = 0; k < 3; k++) {
          const apk = a[p * 3 + k], aqk = a[q * 3 + k]
          a[p * 3 + k] = c * apk - s * aqk
          a[q * 3 + k] = s * apk + c * aqk
        }
        for (let k = 0; k < 3; k++) {
          const vkp = vecs[k * 3 + p], vkq = vecs[k * 3 + q]
          vecs[k * 3 + p] = c * vkp - s * vkq
          vecs[k * 3 + q] = s * vkp + c * vkq
        }
      }
    }
  }
  w[0] = a[0]
  w[1] = a[4]
  w[2] = a[8]
}

/**
 * The mesh with every vertex moved by the heights `heightAt` gives it, as
 * the file's head describes. `positions` is not changed; the answer has the
 * moved copy, each vertex's height along its own normal, and what was done.
 */
export function displaceMesh(
  positions: Float32Array, indices: Uint32Array, heightAt: HeightAt, options: DisplaceOptions = {},
): { positions: Float32Array; heights: Float32Array; report: DisplaceReport } {
  const n = positions.length / 3
  const triangles = indices.length / 3
  const { normals, angles } = faceGeometry(positions, indices)
  const { offsets, corners } = cornersOf(indices, n)
  const rim = rimPoints(indices, n, offsets, corners)
  const move = new Float32Array(n * 3)
  const heights = new Float32Array(n)
  const m = new Float64Array(9), w = new Float64Array(3), vecs = new Float64Array(9)
  let rims = 0, moved = 0
  let minHeight = Infinity, maxHeight = -Infinity
  // The heights each face round a vertex reads, by corner slot.
  let faceH = new Float64Array(16)
  for (let v = 0; v < n; v++) {
    const begin = offsets[v], end = offsets[v + 1]
    if (end === begin) continue
    const x = positions[v * 3], y = positions[v * 3 + 1], z = positions[v * 3 + 2]
    let mx = 0, my = 0, mz = 0
    for (let k = begin; k < end; k++) {
      const c = corners[k], t = (c / 3) | 0
      mx += angles[c] * normals[t * 3]
      my += angles[c] * normals[t * 3 + 1]
      mz += angles[c] * normals[t * 3 + 2]
    }
    const ml = Math.hypot(mx, my, mz)
    if (!(ml > 0)) continue
    mx /= ml
    my /= ml
    mz /= ml
    const h0 = heightAt(v, x, y, z, mx, my, mz)
    heights[v] = h0
    if (h0 < minHeight) minHeight = h0
    if (h0 > maxHeight) maxHeight = h0
    if (rim[v]) {
      rims++
      continue
    }
    if (options.fixed?.[v]) continue
    // An edge vertex under a height that depends on the face reads each
    // face's own; faces turned against the rest (a fold) say nothing.
    let edge = false
    if (options.perFace) {
      for (let k = begin; k < end && !edge; k++) {
        const t = (corners[k] / 3) | 0
        const d = normals[t * 3] * mx + normals[t * 3 + 1] * my + normals[t * 3 + 2] * mz
        if (d > 0 && d < EDGE_COS) edge = true
      }
    }
    if (faceH.length < end - begin) faceH = new Float64Array((end - begin) * 2)
    let most = 0
    for (let k = begin; k < end; k++) {
      let h = h0
      if (edge) {
        const t = (corners[k] / 3) | 0
        const nx = normals[t * 3], ny = normals[t * 3 + 1], nz = normals[t * 3 + 2]
        // A face facing as one already read takes its height.
        h = NaN
        for (let j = begin; j < k; j++) {
          const u = (corners[j] / 3) | 0
          if (normals[u * 3] * nx + normals[u * 3 + 1] * ny + normals[u * 3 + 2] * nz >= SAME_COS) {
            h = faceH[j - begin]
            break
          }
        }
        if (Number.isNaN(h)) h = heightAt(v, x, y, z, nx, ny, nz)
      }
      faceH[k - begin] = h
      if (Math.abs(h) > most) most = Math.abs(h)
    }
    if (most === 0) continue
    m.fill(0)
    let bx = 0, by = 0, bz = 0, weight = 0
    for (let k = begin; k < end; k++) {
      const c = corners[k], t = (c / 3) | 0
      const wt = angles[c]
      const nx = normals[t * 3], ny = normals[t * 3 + 1], nz = normals[t * 3 + 2]
      if (!(wt > 0) || (nx === 0 && ny === 0 && nz === 0) || nx * mx + ny * my + nz * mz <= 0) continue
      const h = faceH[k - begin]
      m[0] += wt * nx * nx
      m[1] += wt * nx * ny
      m[2] += wt * nx * nz
      m[4] += wt * ny * ny
      m[5] += wt * ny * nz
      m[8] += wt * nz * nz
      bx += wt * nx * h
      by += wt * ny * h
      bz += wt * nz * h
      weight += wt
    }
    if (weight === 0) continue
    m[3] = m[1]
    m[6] = m[2]
    m[7] = m[5]
    eigenSym3(m, w, vecs)
    const top = Math.max(w[0], w[1], w[2])
    let dx = 0, dy = 0, dz = 0
    for (let k = 0; k < 3; k++) {
      if (!(w[k] > EDGE_RATIO * top)) continue
      const ex = vecs[k], ey = vecs[3 + k], ez = vecs[6 + k]
      const f = (ex * bx + ey * by + ez * bz) / w[k]
      dx += f * ex
      dy += f * ey
      dz += f * ez
    }
    // A knife edge would send the point off without end.
    const len = Math.hypot(dx, dy, dz)
    const limit = MAX_STRETCH * most
    if (len > limit) {
      dx *= limit / len
      dy *= limit / len
      dz *= limit / len
    }
    if (options.floor) {
      const f = options.floor
      const over = (x + dx) * f.normal[0] + (y + dy) * f.normal[1] + (z + dz) * f.normal[2] - f.level
      if (over > 0) {
        dx -= over * f.normal[0]
        dy -= over * f.normal[1]
        dz -= over * f.normal[2]
      }
    }
    move[v * 3] = dx
    move[v * 3 + 1] = dy
    move[v * 3 + 2] = dz
    if (dx !== 0 || dy !== 0 || dz !== 0) moved++
  }

  // The fold guard: a triangle turned against its own old facing has its
  // corners' moves halved, round after round; the last round takes them.
  const scale = new Float32Array(n).fill(1)
  const out = new Float32Array(positions.length)
  const place = () => {
    for (let v = 0; v < n; v++) {
      out[v * 3] = positions[v * 3] + move[v * 3] * scale[v]
      out[v * 3 + 1] = positions[v * 3 + 1] + move[v * 3 + 1] * scale[v]
      out[v * 3 + 2] = positions[v * 3 + 2] + move[v * 3 + 2] * scale[v]
    }
  }
  const turned = (t: number): boolean => {
    const nx = normals[t * 3], ny = normals[t * 3 + 1], nz = normals[t * 3 + 2]
    if (nx === 0 && ny === 0 && nz === 0) return false
    const a = indices[t * 3] * 3, b = indices[t * 3 + 1] * 3, c = indices[t * 3 + 2] * 3
    const ux = out[b] - out[a], uy = out[b + 1] - out[a + 1], uz = out[b + 2] - out[a + 2]
    const vx = out[c] - out[a], vy = out[c + 1] - out[a + 1], vz = out[c + 2] - out[a + 2]
    return (uy * vz - uz * vy) * nx + (uz * vx - ux * vz) * ny + (ux * vy - uy * vx) * nz <= 0
  }
  place()
  const rounds = options.foldRounds ?? FOLD_ROUNDS
  const backed = new Uint8Array(n)
  let flipped = 0
  for (let round = 0; round <= rounds; round++) {
    flipped = 0
    const hit = new Uint8Array(n)
    for (let t = 0; t < triangles; t++) {
      if (!turned(t)) continue
      flipped++
      hit[indices[t * 3]] = hit[indices[t * 3 + 1]] = hit[indices[t * 3 + 2]] = 1
    }
    if (flipped === 0 || round === rounds) break
    const last = round === rounds - 1
    for (let v = 0; v < n; v++) {
      if (!hit[v] || scale[v] === 0) continue
      scale[v] = last ? 0 : scale[v] / 2
      backed[v] = 1
    }
    place()
  }
  let backedOff = 0
  for (let v = 0; v < n; v++) backedOff += backed[v]
  if (minHeight > maxHeight) minHeight = maxHeight = 0
  return { positions: out, heights, report: { moved, rims, backedOff, flipped, minHeight, maxHeight } }
}
