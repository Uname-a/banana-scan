// SPDX-License-Identifier: AGPL-3.0-only
// Refining a part only where a texture goes: the textured triangles and a
// ring round them cut until no edge of theirs is longer than the texture
// needs, every other triangle left as it was but for the cuts that keep the
// mesh closed where it meets a cut one.
//
// The cuts are the app's densify's (core/mesh/densify.ts) — each long edge
// cut at its middle, each triangle cut in two, three or four by how many of
// its edges were — made selective in the way of red–green refinement (Bank,
// Sherman and Weiser, "Refinement algorithms and data structures for
// regular local mesh refinement", 1983): an untextured triangle beside a cut
// one is cut too, along the middles its neighbour made, and no further. Its
// edges are never cut for their own length, so a large untextured face stays
// large, and every middle is shared by the triangles either side of it, so
// the mesh has no T-junction and stays exactly as closed as it was.
//
// How many triangles that makes can be counted before it is made. The
// textured triangles never wait on an untextured one: each cuts an edge for
// its length alone, the same on both sides of it. So each is cut as it would
// be on its own, and its pieces' edge lengths follow from its own by
// Apollonius's theorem — the median of a triangle from its sides — without
// placing a point; a triangle cut in four is four of itself at half the size,
// counted once. An untextured triangle beside them ends with one triangle
// more than it had for each middle on its rim, as any triangle cut into a fan
// of its rim's points does.

import type { Layer } from './types'
import { steepestSlope } from './sample'

/** Per-vertex data carried through the cuts: `size` numbers a vertex, each
 *  new vertex given the mean of its edge's two ends. */
export interface VertexAttribute {
  data: Float32Array
  size: number
}

/** What a refinement did, or why it did not. */
export interface RefineReport {
  targetEdge: number
  trianglesBefore: number
  triangles: number
  /** Vertices it added, every one an edge's middle. */
  added: number
  passes: number
  /** The longest edge left on a textured triangle, mm. */
  longest: number
  /** The count made in advance. */
  estimate: number
}

/** A run refused before it started: it would have made more triangles than
 *  the budget, and `fitEdge` is the target edge that would fit. */
export interface RefineStopped {
  code: 'budget'
  estimate: number
  budget: number
  targetEdge: number
  fitEdge: number
}

export interface RefineResult {
  positions: Float32Array
  indices: Uint32Array
  /** The carried attributes, in the order given, over the new vertices. */
  attributes: Float32Array[]
  /** Each vertex's number in the mesh given, −1 for an added one. */
  vertexMap: Int32Array
  /** Each triangle's number in the mesh given — the one it was cut from. */
  triangleMap: Uint32Array
  report: RefineReport
}

/** The most passes a refinement runs: each halves the longest edges, so
 *  48 takes a kilometre down past a micrometre. */
const MAX_PASSES = 48

/** The cell a target edge is never set under, and the most it is set over
 *  it, as multiples of the texture's cell on the part. */
const EDGE_MIN_CELLS = 1
const EDGE_MAX_CELLS = 4

/**
 * The triangles to refine: those with a corner any layer weighs above zero,
 * and `ring` rings of triangles round them (each ring the triangles sharing
 * a vertex with the last). 1 each.
 */
export function textured(indices: Uint32Array, vertexCount: number, weights: Float32Array[], ring = 1): Uint8Array {
  const triangles = indices.length / 3
  const hot = new Uint8Array(vertexCount)
  for (const w of weights) for (let v = 0; v < vertexCount; v++) if (w[v] > 0) hot[v] = 1
  const out = new Uint8Array(triangles)
  for (let r = 0; r <= ring; r++) {
    for (let t = 0; t < triangles; t++) {
      if (hot[indices[t * 3]] || hot[indices[t * 3 + 1]] || hot[indices[t * 3 + 2]]) out[t] = 1
    }
    if (r === ring) break
    for (let t = 0; t < triangles; t++) if (out[t]) hot[indices[t * 3]] = hot[indices[t * 3 + 1]] = hot[indices[t * 3 + 2]] = 1
  }
  return out
}

/**
 * The target edge the layers suggest, mm: fine enough for each texture's
 * steepest feature — its depth over twice its steepest slope, about half
 * the run a feature that deep takes to rise — never finer than a cell of
 * the texture as laid on the part (finer shows nothing more) and never
 * coarser than four. The finest any visible layer asks for.
 */
export function suggestEdge(layers: Layer[]): number {
  let best = Infinity
  for (const layer of layers) {
    if (!layer.visible) continue
    const f = layer.texture.field
    let min = Infinity, max = -Infinity
    for (let i = 0; i < f.cols * f.rows; i++) {
      const h = f.heights[i]
      if (!Number.isFinite(h)) continue
      if (h < min) min = h
      if (h > max) max = h
    }
    const range = max > min ? max - min : 0
    const depth = layer.depth ?? range
    const scale = Math.min(layer.placement.scale[0], layer.placement.scale[1])
    const cell = f.cell * scale
    // Slope on the part: the tile's rise scaled by the depth, its run by
    // the placement.
    const slope = range > 0 ? (steepestSlope(f, layer.texture.tiles) * depth) / range / scale : 0
    const edge = slope > 0 ? depth / (2 * slope) : Infinity
    best = Math.min(best, Math.min(EDGE_MAX_CELLS * cell, Math.max(EDGE_MIN_CELLS * cell, edge)))
  }
  return best
}

/** The squared length of each edge of a triangle, as the refinement reads
 *  them, and its counting by halves. */
function squared(p: Float32Array | Float64Array, a: number, b: number): number {
  const dx = p[a * 3] - p[b * 3], dy = p[a * 3 + 1] - p[b * 3 + 1], dz = p[a * 3 + 2] - p[b * 3 + 2]
  return dx * dx + dy * dy + dz * dz
}

/**
 * How many triangles a triangle with squared edges A = |ab|², B = |bc|²,
 * C = |ca|² is cut into for a squared target `max2`, by the same rule the
 * refinement cuts by. Shapes met again are counted once (`memo`).
 */
function countCuts(A: number, B: number, C: number, max2: number, memo: Map<string, number>, depth: number): number {
  const m = (A > max2 ? 1 : 0) | (B > max2 ? 2 : 0) | (C > max2 ? 4 : 0)
  if (m === 0 || depth >= MAX_PASSES) return 1
  if (m === 7) return 4 * countCuts(A / 4, B / 4, C / 4, max2, memo, depth + 1)
  const key = keyOf(A, B, C)
  const had = memo.get(key)
  if (had !== undefined) return had
  // Turned as the refinement turns it: the long edges first, a–b, then b–c.
  const ones = (m & 1) + ((m >> 1) & 1) + ((m >> 2) & 1)
  const turn = ones === 1 ? (m === 1 ? 0 : m === 2 ? 1 : 2) : m === 3 ? 0 : m === 6 ? 1 : 2
  let a = A, b = B, c = C
  for (let r = 0; r < turn; r++) [a, b, c] = [b, c, a]
  let count: number
  if (ones === 1) {
    // a–b cut at its middle; the median from c by Apollonius.
    const mc = (2 * b + 2 * c - a) / 4
    count = countCuts(a / 4, mc, c, max2, memo, depth + 1) + countCuts(a / 4, b, mc, max2, memo, depth + 1)
  } else {
    // a–b and b–c cut: the corner at b, and the quad a, ab, bc, c across
    // its shorter diagonal.
    const ma = (2 * a + 2 * c - b) / 4
    const mc = (2 * b + 2 * c - a) / 4
    count = countCuts(a / 4, b / 4, c / 4, max2, memo, depth + 1)
    if (ma <= mc) count += countCuts(a / 4, ma, c / 4, max2, memo, depth + 1) + countCuts(ma, b / 4, c, max2, memo, depth + 1)
    else count += countCuts(a / 4, mc, c, max2, memo, depth + 1) + countCuts(c / 4, b / 4, mc, max2, memo, depth + 1)
  }
  memo.set(key, count)
  return count
}

/** A shape's key: its three squared edges sorted, to nine figures. The
 *  cuts depend on the lengths alone — not where the triangle is, nor which
 *  way round it is named, nor whether it is mirrored. */
function keyOf(A: number, B: number, C: number): string {
  const lo = Math.min(A, B, C), hi = Math.max(A, B, C)
  const mid = A + B + C - lo - hi
  return `${lo.toPrecision(9)},${mid.toPrecision(9)},${hi.toPrecision(9)}`
}

/** How many pieces an edge of squared length `len2` is cut into: halved
 *  until no piece is longer than the target. */
function pieces(len2: number, max2: number): number {
  let k = 1
  while (len2 > max2 && k < 2 ** MAX_PASSES) {
    len2 /= 4
    k *= 2
  }
  return k
}

/**
 * How many triangles refining `active` triangles to `targetEdge` makes, in
 * all, before it is run. Exact but for an edge within rounding of the
 * target.
 */
export function estimateRefine(positions: Float32Array, indices: Uint32Array, active: Uint8Array, targetEdge: number): number {
  if (!(targetEdge > 0)) throw new Error('Give a target edge above zero.')
  const triangles = indices.length / 3
  const n = positions.length / 3
  const max2 = targetEdge * targetEdge
  const memo = new Map<string, number>()
  let total = 0
  // The textured triangles' edges, and the middles each gets.
  const cut = new Map<number, number>()
  const key = (a: number, b: number) => (a < b ? a * n + b : b * n + a)
  for (let t = 0; t < triangles; t++) {
    if (!active[t]) continue
    const a = indices[t * 3], b = indices[t * 3 + 1], c = indices[t * 3 + 2]
    const A = squared(positions, a, b), B = squared(positions, b, c), C = squared(positions, c, a)
    total += countCuts(A, B, C, max2, memo, 0)
    cut.set(key(a, b), pieces(A, max2) - 1)
    cut.set(key(b, c), pieces(B, max2) - 1)
    cut.set(key(c, a), pieces(C, max2) - 1)
  }
  for (let t = 0; t < triangles; t++) {
    if (active[t]) continue
    const a = indices[t * 3], b = indices[t * 3 + 1], c = indices[t * 3 + 2]
    total += 1 + (cut.get(key(a, b)) ?? 0) + (cut.get(key(b, c)) ?? 0) + (cut.get(key(c, a)) ?? 0)
  }
  return total
}

/** The target edge, no finer than `targetEdge`, whose refinement fits in
 *  `budget` triangles: the count goes about as the inverse square of the
 *  edge, so the edge is lengthened by the root of the overshoot, a little
 *  more, until the estimate fits. */
export function fitEdge(positions: Float32Array, indices: Uint32Array, active: Uint8Array, targetEdge: number, budget: number): number {
  let edge = targetEdge
  for (let i = 0; i < 24; i++) {
    const estimate = estimateRefine(positions, indices, active, edge)
    if (estimate <= budget) return edge
    edge *= Math.max(1.02, Math.sqrt(estimate / budget) * 1.01)
  }
  return edge
}

/**
 * The mesh refined where `active` (per triangle) says: every edge of a
 * textured triangle cut until it is no longer than `targetEdge`, the
 * untextured triangles beside them cut only along the middles they share.
 * Triangles that share no vertex with a textured one are not looked at
 * again and come first in the result, in their order; the rest follow.
 * With a `budget`, a run whose count made in advance passes it is not
 * started: the answer says so and what target edge would fit.
 */
export function refineWhere(
  positions: Float32Array,
  indices: Uint32Array,
  active: Uint8Array,
  targetEdge: number,
  options: { attributes?: VertexAttribute[]; budget?: number; progress?: (triangles: number, estimate: number) => void } = {},
): RefineResult | RefineStopped {
  const estimate = estimateRefine(positions, indices, active, targetEdge)
  if (options.budget !== undefined && estimate > options.budget) {
    return { code: 'budget', estimate, budget: options.budget, targetEdge, fitEdge: fitEdge(positions, indices, active, targetEdge, options.budget) }
  }
  const vertexCount = positions.length / 3
  const trianglesBefore = indices.length / 3
  const attrs = (options.attributes ?? []).map((a) => ({ size: a.size, data: growTo(a.data, Math.max(64, vertexCount * 2) * a.size) }))
  let pos = new Float64Array(Math.max(vertexCount * 3 * 2, 64))
  for (let i = 0; i < vertexCount * 3; i++) pos[i] = positions[i]
  let count = vertexCount
  const grow = (vertices: number) => {
    if (vertices * 3 > pos.length) {
      const next = new Float64Array(Math.max(vertices * 3, pos.length * 2))
      next.set(pos)
      pos = next
    }
    for (const a of attrs) if (vertices * a.size > a.data.length) a.data = growTo(a.data, Math.max(vertices * a.size, a.data.length * 2))
  }

  // Which triangles are worked on: the textured (2) and those sharing a
  // vertex with one (1). The rest (0) are frozen.
  const near = new Uint8Array(vertexCount)
  for (let t = 0; t < trianglesBefore; t++) if (active[t]) near[indices[t * 3]] = near[indices[t * 3 + 1]] = near[indices[t * 3 + 2]] = 1
  const frozen: number[] = []
  let work = 0
  for (let t = 0; t < trianglesBefore; t++) {
    if (active[t] || near[indices[t * 3]] || near[indices[t * 3 + 1]] || near[indices[t * 3 + 2]]) work++
    else frozen.push(t)
  }
  let tris = new Uint32Array(work * 3)
  let src = new Uint32Array(work)
  let state = new Uint8Array(work)
  for (let t = 0, o = 0; t < trianglesBefore; t++) {
    if (!(active[t] || near[indices[t * 3]] || near[indices[t * 3 + 1]] || near[indices[t * 3 + 2]])) continue
    tris[o * 3] = indices[t * 3]
    tris[o * 3 + 1] = indices[t * 3 + 1]
    tris[o * 3 + 2] = indices[t * 3 + 2]
    src[o] = t
    state[o] = active[t] ? 2 : 1
    o++
  }

  const max2 = targetEdge * targetEdge
  let passes = 0
  for (; passes < MAX_PASSES; passes++) {
    const n = tris.length / 3
    // This pass's middles, by edge: every key below `count` as it starts.
    const middles = new Map<number, number>()
    const keyN = count
    const key = (a: number, b: number) => (a < b ? a * keyN + b : b * keyN + a)
    const middle = (a: number, b: number): number => {
      const k = key(a, b)
      const had = middles.get(k)
      if (had !== undefined) return had
      grow(count + 1)
      for (let j = 0; j < 3; j++) pos[count * 3 + j] = (pos[a * 3 + j] + pos[b * 3 + j]) / 2
      for (const at of attrs) for (let j = 0; j < at.size; j++) at.data[count * at.size + j] = (at.data[a * at.size + j] + at.data[b * at.size + j]) / 2
      middles.set(k, count)
      return count++
    }
    // The textured triangles' long edges cut first, so their untextured
    // neighbours find the middles waiting.
    for (let t = 0; t < n; t++) {
      if (state[t] !== 2) continue
      const a = tris[t * 3], b = tris[t * 3 + 1], c = tris[t * 3 + 2]
      if (squared(pos, a, b) > max2) middle(a, b)
      if (squared(pos, b, c) > max2) middle(b, c)
      if (squared(pos, c, a) > max2) middle(c, a)
    }
    if (middles.size === 0) break
    const masks = new Uint8Array(n)
    let made = 0
    for (let t = 0; t < n; t++) {
      const a = tris[t * 3], b = tris[t * 3 + 1], c = tris[t * 3 + 2]
      const m = (middles.has(key(a, b)) ? 1 : 0) | (middles.has(key(b, c)) ? 2 : 0) | (middles.has(key(c, a)) ? 4 : 0)
      masks[t] = m
      made += 1 + (m & 1) + ((m >> 1) & 1) + ((m >> 2) & 1)
    }
    options.progress?.(made + frozen.length, estimate)
    const out = new Uint32Array(made * 3)
    const outSrc = new Uint32Array(made)
    const outState = new Uint8Array(made)
    let o = 0
    for (let t = 0; t < n; t++) {
      const m = masks[t]
      const s = src[t], st = state[t]
      const put = (x: number, y: number, z: number) => {
        out[o * 3] = x
        out[o * 3 + 1] = y
        out[o * 3 + 2] = z
        outSrc[o] = s
        outState[o] = st
        o++
      }
      let a = tris[t * 3], b = tris[t * 3 + 1], c = tris[t * 3 + 2]
      if (m === 0) {
        put(a, b, c)
        continue
      }
      if (m === 7) {
        const ab = middles.get(key(a, b))!, bc = middles.get(key(b, c))!, ca = middles.get(key(c, a))!
        put(a, ab, ca)
        put(ab, b, bc)
        put(ca, bc, c)
        put(ab, bc, ca)
        continue
      }
      const ones = (m & 1) + ((m >> 1) & 1) + ((m >> 2) & 1)
      const turn = ones === 1 ? (m === 1 ? 0 : m === 2 ? 1 : 2) : m === 3 ? 0 : m === 6 ? 1 : 2
      for (let r = 0; r < turn; r++) [a, b, c] = [b, c, a]
      const ab = middles.get(key(a, b))!
      if (ones === 1) {
        put(a, ab, c)
        put(ab, b, c)
        continue
      }
      const bc = middles.get(key(b, c))!
      put(ab, b, bc)
      if (squared(pos, a, bc) <= squared(pos, ab, c)) {
        put(a, ab, bc)
        put(a, bc, c)
      } else {
        put(a, ab, c)
        put(ab, bc, c)
      }
    }
    tris = out
    src = outSrc
    state = outState
  }

  let longest = 0
  for (let t = 0; t < tris.length / 3; t++) {
    if (state[t] !== 2) continue
    const a = tris[t * 3], b = tris[t * 3 + 1], c = tris[t * 3 + 2]
    longest = Math.max(longest, squared(pos, a, b), squared(pos, b, c), squared(pos, c, a))
  }
  const total = frozen.length + tris.length / 3
  const outIndices = new Uint32Array(total * 3)
  const triangleMap = new Uint32Array(total)
  for (let i = 0; i < frozen.length; i++) {
    const t = frozen[i]
    outIndices[i * 3] = indices[t * 3]
    outIndices[i * 3 + 1] = indices[t * 3 + 1]
    outIndices[i * 3 + 2] = indices[t * 3 + 2]
    triangleMap[i] = t
  }
  outIndices.set(tris, frozen.length * 3)
  triangleMap.set(src, frozen.length)
  const vertexMap = new Int32Array(count).fill(-1)
  for (let v = 0; v < vertexCount; v++) vertexMap[v] = v
  return {
    positions: Float32Array.from(pos.subarray(0, count * 3)),
    indices: outIndices,
    attributes: attrs.map((a) => a.data.slice(0, count * a.size)),
    vertexMap,
    triangleMap,
    report: { targetEdge, trianglesBefore, triangles: total, added: count - vertexCount, passes, longest: Math.sqrt(longest), estimate },
  }
}

function growTo(data: Float32Array, length: number): Float32Array {
  if (data.length >= length) return data.slice()
  const out = new Float32Array(length)
  out.set(data)
  return out
}
