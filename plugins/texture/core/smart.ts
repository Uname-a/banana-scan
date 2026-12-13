// SPDX-License-Identifier: AGPL-3.0-only
// The smart tool's one entry: the parts of a model a texture could go on in
// one click — its handle, its knob, its faces — each with the mapping that
// suits it, and the parts a texture is kept off (KEEP_CLEAR: bores, threads,
// detail, mating faces, the bed), found by reading the model as faces
// (core/faces, T38) and as limbs (core/parts, T39), scoring what each is
// (core/partClass, T40) and mapping it (core/smartMap, T42).

import type { MeshGraph, Vec3 } from '../../../src/core/types'
import { KEEP_CLEAR, type SmartPart } from './types'
import { findFaces, type FaceSet } from './faces'
import { findLimbs, type LimbOptions, type LimbSet } from './parts'
import { faceCandidates, limbCandidates, type Candidate } from './partClass'
import { smartMapping } from './smartMap'
import { holds, smartMesh, triangleFrames, vertexShares } from './smartMesh'

export interface FindOptions extends LimbOptions {
  /** Cut a coarse CAD mesh finer before reading it: 'auto' (the default)
   *  when it is a sparse or long-faceted tessellation, a maximum edge in
   *  mm, or false to read it as it is. */
  densify?: number | 'auto' | false
  /** The tile width the wrapped mappings' repeats are counted for, mm. */
  tileWidth?: number
  /** Which way is up (the bed faces the other way, a seam goes underneath)
   *  and which way the front faces. */
  up?: Vec3
  front?: Vec3
  /** From what dihedral an edge bounds a face, degrees. */
  creaseDeg?: number
}

/** The tile width the repeats are counted for when none is given, mm. */
export const DEFAULT_TILE_WIDTH = 10

/** What findParts read, beside the parts, for a caller that wants to show
 *  its faces and limbs too. */
export interface SmartReading {
  parts: SmartPart[]
  faces: FaceSet
  limbs: LimbSet
  /** The mesh it read: the graph given, or a densified copy whose first
   *  vertices are the graph's. */
  graph: MeshGraph
  densified: boolean
}

/** The parts of the model — see findPartsReading. */
export function findParts(graph: MeshGraph, options: FindOptions = {}): SmartPart[] {
  return findPartsReading(graph, options).parts
}

/**
 * The parts of the model, the best candidates for a texture first (score
 * down), then the parts to keep clear (their kinds in KEEP_CLEAR), then the
 * limbs that are nothing in particular. Vertex numbers are the graph's
 * own: a part found on a densified copy keeps only the graph's vertices.
 */
export function findPartsReading(graph: MeshGraph, options: FindOptions = {}): SmartReading {
  const mesh = smartMesh(graph, options.densify ?? 'auto')
  const g = mesh.graph
  const up = options.up ?? [0, 0, 1]
  const faces = findFaces(g, { creaseDeg: options.creaseDeg })
  const limbs = findLimbs(g, options)
  const share = vertexShares(g, triangleFrames(g).areas)
  const found: Candidate[] = [...limbCandidates(g, limbs, share), ...faceCandidates(g, faces, up)]

  const rank = (c: Candidate) => (c.kind === 'other' ? 2 : KEEP_CLEAR.includes(c.kind) ? 1 : 0)
  // Among the textured kinds, the ones the tool is for come first at equal
  // score: a handle before a flat on it.
  const order: Record<string, number> = { handle: 0, knob: 1, lever: 2, face: 3 }
  found.sort((a, b) => rank(a) - rank(b) || b.score - a.score || (order[a.kind] ?? 9) - (order[b.kind] ?? 9) || b.area - a.area)

  const tileWidth = options.tileWidth ?? DEFAULT_TILE_WIDTH
  const parts: SmartPart[] = []
  for (const c of found) {
    const vertices = mesh.densified ? ownOnly(c.vertices, mesh.ownCount) : c.vertices
    if (!vertices.length) continue
    const m = smartMapping(c, { tileWidth, up, front: options.front })
    parts.push({
      id: parts.length,
      kind: c.kind,
      score: Math.round(c.score * 1000) / 1000,
      vertices,
      ...(c.axis ? { axis: c.axis } : {}),
      ...(c.length !== undefined ? { length: c.length } : {}),
      ...(c.girth !== undefined && Number.isFinite(c.girth) ? { girth: c.girth } : {}),
      ...(c.girthSpread !== undefined && Number.isFinite(c.girthSpread) ? { girthSpread: c.girthSpread } : {}),
      area: c.area,
      ...(m ? { mapping: m.mapping } : {}),
      ...(m?.fadeEnds !== undefined ? { fadeEnds: m.fadeEnds } : {}),
      note: c.note,
    })
  }
  return { parts, faces, limbs, graph: g, densified: mesh.densified }
}

/** The vertices of a sorted set below `count`. */
function ownOnly(vs: Uint32Array, count: number): Uint32Array {
  let k = 0
  while (k < vs.length && vs[k] < count) k++
  return vs.slice(0, k)
}

/**
 * The part under a vertex, for hover: of the parts holding it, a part to
 * keep clear first (a bore in a handle is the bore), then the smallest —
 * the most particular thing there. Null when none holds it.
 */
export function partAt(parts: readonly SmartPart[], vertex: number): SmartPart | null {
  let best: SmartPart | null = null
  for (const p of parts) {
    if (!holds(p.vertices, vertex)) continue
    if (!best) {
      best = p
      continue
    }
    const clear = KEEP_CLEAR.includes(p.kind), bestClear = KEEP_CLEAR.includes(best.kind)
    if (clear !== bestClear) {
      if (clear) best = p
      continue
    }
    if (p.area < best.area) best = p
  }
  return best
}
