// SPDX-License-Identifier: AGPL-3.0-only
// Textures that follow the surface (T44). A painted patch no plane, cylinder
// or cone fits is laid out flat, with as little stretch as it allows
// (src/core/develop/flatten), and the texture read off the layout: the
// pattern keeps its size and its angles over a dished or folded face, where
// triplanar would blend three of them.
//
// What a layer keeps of it is only where the layout is held — a place on
// the part and the texture's direction there — so that painting more does
// not turn or shift what is there already. The layout itself is worked out
// again from what is painted, at the bake and for the preview.

import type { Vec3 } from '../../../src/core/types'
import { flattenPatch } from '../../../src/core/develop/flatten'
import { distortionOf, type Patch } from '../../../src/core/develop/flatPattern'
import { squareTo } from './mapping'
import type { Layer, Mapping, PlainMesh } from './types'

export type Flattened = Extract<Mapping, { kind: 'flattened' }>

export interface FollowReport {
  /** How far a length on the layout is off the same on the part, per cent:
   *  the most anywhere, and on average over the area. */
  stretch: { max: number; mean: number }
  /** Patches laid out, each on its own. */
  pieces: number
}

export interface Followed extends FollowReport {
  /** (u, v) on the part per vertex, mm; nought where nothing is painted. */
  uv: Float32Array
}

/** Why a patch was not laid out. A code, for the caller to say in words. */
export class FollowError extends Error {
  constructor(readonly code: 'nothing' | 'closed' | 'tooMany') {
    super(code)
    this.name = 'FollowError'
  }
}

/** The most points a patch is laid out with: the solve takes about 10 s for
 *  half as many. */
export const FOLLOW_MOST = 200_000
/** Pieces smaller than this share of the largest are specks the painting
 *  caught: read off the plane they stand in rather than laid out. */
const SPECK = 0.01

/** The painted triangles — every corner in the mask, so that a face filled
 *  up to its sharp edge is laid out without the wall beyond — in connected
 *  pieces, the largest first. */
function paintedPieces(mesh: PlainMesh, weights: ArrayLike<number>): Patch[] {
  const { positions, indices } = mesh
  const n = positions.length / 3
  const root = new Int32Array(n).fill(-1)
  const find = (v: number): number => {
    let r = v
    while (root[r] !== r) r = root[r]
    while (root[v] !== r) {
      const next = root[v]
      root[v] = r
      v = next
    }
    return r
  }
  const tris: number[] = []
  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t], b = indices[t + 1], c = indices[t + 2]
    if (!(weights[a] > 0 && weights[b] > 0 && weights[c] > 0)) continue
    tris.push(t)
    for (const v of [a, b, c]) if (root[v] < 0) root[v] = v
    root[find(a)] = find(b)
    root[find(c)] = find(b)
  }
  const byRoot = new Map<number, number[]>()
  for (const t of tris) {
    const r = find(indices[t])
    const list = byRoot.get(r)
    if (list) list.push(t)
    else byRoot.set(r, [t])
  }
  const local = new Int32Array(n).fill(-1)
  return [...byRoot.values()]
    .sort((a, b) => b.length - a.length)
    .map((list) => {
      const source: number[] = []
      const out = new Uint32Array(list.length * 3)
      list.forEach((t, i) => {
        for (let k = 0; k < 3; k++) {
          const v = indices[t + k]
          if (local[v] < 0) {
            local[v] = source.length
            source.push(v)
          }
          out[i * 3 + k] = local[v]
        }
      })
      const at = new Float64Array(source.length * 3)
      source.forEach((v, i) => {
        for (let k = 0; k < 3; k++) at[i * 3 + k] = positions[v * 3 + k]
      })
      return { positions: at, indices: out, vertexCount: source.length, source: Uint32Array.from(source), leftOut: { triangles: 0, pieces: 0 } }
    })
}

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]

/** Twice the signed area of a layout: under nought when it lies face down. */
function signedArea(uv: Float64Array, indices: Uint32Array): number {
  let sum = 0
  for (let t = 0; t < indices.length; t += 3) {
    const i = indices[t] * 2, j = indices[t + 1] * 2, k = indices[t + 2] * 2
    sum += (uv[j] - uv[i]) * (uv[k + 1] - uv[i + 1]) - (uv[k] - uv[i]) * (uv[j + 1] - uv[i + 1])
  }
  return sum
}

/** How far a layout has to be turned for the part's direction `u` to run
 *  along its first axis: read off the triangles within `reach` of `at`, as
 *  one may be a sliver. */
function turnAt(patch: Patch, uv: Float64Array, at: Vec3, u: Vec3, reach: number): number {
  let cs = 0, sn = 0
  const p = patch.positions
  for (let t = 0; t < patch.indices.length; t += 3) {
    const i = patch.indices[t], j = patch.indices[t + 1], k = patch.indices[t + 2]
    const mid = Math.hypot(...([0, 1, 2] as const).map((d) => (p[i * 3 + d] + p[j * 3 + d] + p[k * 3 + d]) / 3 - at[d]))
    if (mid > reach) continue
    const a: Vec3 = [p[j * 3] - p[i * 3], p[j * 3 + 1] - p[i * 3 + 1], p[j * 3 + 2] - p[i * 3 + 2]]
    const b: Vec3 = [p[k * 3] - p[i * 3], p[k * 3 + 1] - p[i * 3 + 1], p[k * 3 + 2] - p[i * 3 + 2]]
    // `u` in the triangle's own plane, as a mix of its two edges.
    const aa = dot(a, a), ab = dot(a, b), bb = dot(b, b), ua = dot(u, a), ub = dot(u, b)
    const det = aa * bb - ab * ab
    if (!(det > 0)) continue
    const s = (ua * bb - ub * ab) / det, r = (ub * aa - ua * ab) / det
    const area = Math.sqrt(det)
    cs += area * (s * (uv[j * 2] - uv[i * 2]) + r * (uv[k * 2] - uv[i * 2]))
    sn += area * (s * (uv[j * 2 + 1] - uv[i * 2 + 1]) + r * (uv[k * 2 + 1] - uv[i * 2 + 1]))
  }
  return Math.hypot(cs, sn) > 0 ? Math.atan2(sn, cs) : 0
}

/** The points one triangle past what was laid out, which the texture still
 *  fades to: each folded flat about the edge it hangs on, whatever the angle
 *  there. What no laid-out edge reaches is read off the plane. */
function unfoldRim({ positions: p, indices }: PlainMesh, uv: Float32Array, known: Uint8Array, flat: (x: number, y: number, z: number) => [number, number]): void {
  const rim: number[] = []
  for (let t = 0; t < indices.length; t += 3) {
    const n = known[indices[t]] + known[indices[t + 1]] + known[indices[t + 2]]
    if (n === 1 || n === 2) rim.push(t)
  }
  // Two rounds: a triangle with one corner laid out hangs on one with two.
  for (let round = 0; round < 2; round++) {
    const sum = new Map<number, [number, number, number]>()
    for (const t of rim) {
      const k = [0, 1, 2].find((j) => !known[indices[t + j]] && known[indices[t + ((j + 1) % 3)]] && known[indices[t + ((j + 2) % 3)]])
      if (k === undefined) continue
      const [w, a, b] = [indices[t + k], indices[t + ((k + 1) % 3)], indices[t + ((k + 2) % 3)]]
      const ab: Vec3 = [p[b * 3] - p[a * 3], p[b * 3 + 1] - p[a * 3 + 1], p[b * 3 + 2] - p[a * 3 + 2]]
      const aw: Vec3 = [p[w * 3] - p[a * 3], p[w * 3 + 1] - p[a * 3 + 1], p[w * 3 + 2] - p[a * 3 + 2]]
      const l = Math.sqrt(dot(ab, ab))
      const du = uv[b * 2] - uv[a * 2], dv = uv[b * 2 + 1] - uv[a * 2 + 1]
      const e = Math.hypot(du, dv)
      if (!(l > 0) || !(e > 0)) continue
      const along = dot(aw, ab) / l
      const out = Math.sqrt(Math.max(0, dot(aw, aw) - along * along))
      // The corner lies left of the edge a to b, seen from outside.
      const s = sum.get(w) ?? [0, 0, 0]
      s[0] += uv[a * 2] + (along * du - out * dv) / e
      s[1] += uv[a * 2 + 1] + (along * dv + out * du) / e
      s[2]++
      sum.set(w, s)
    }
    for (const [w, [u, v, n]] of sum) {
      uv[w * 2] = u / n
      uv[w * 2 + 1] = v / n
      known[w] = 1
    }
  }
  for (const t of rim) {
    for (let k = 0; k < 3; k++) {
      const v = indices[t + k]
      if (known[v]) continue
      uv.set(flat(p[v * 3], p[v * 3 + 1], p[v * 3 + 2]), v * 2)
      known[v] = 1
    }
  }
}

/** The layout of what is painted, held as the mapping says. */
export function flattenPainted(mesh: PlainMesh, weights: ArrayLike<number>, held: Flattened, progress?: (round: number) => void): Followed {
  const pieces = paintedPieces(mesh, weights)
  if (pieces.length === 0) throw new FollowError('nothing')
  const uv = new Float32Array((mesh.positions.length / 3) * 2)
  // The frame the layout is held in, and what no layout is made of reads.
  const n = held.normal
  const e1 = squareTo(n, held.u)
  const e2 = cross(n, e1)
  const flat = (x: number, y: number, z: number): [number, number] => {
    const d: Vec3 = [x - held.origin[0], y - held.origin[1], z - held.origin[2]]
    return [dot(d, e1), dot(d, e2)]
  }
  const known = new Uint8Array(mesh.positions.length / 3)
  let laid = 0, max = 0, mean = 0, area = 0
  const most = pieces[0].indices.length
  if (pieces[0].vertexCount > FOLLOW_MOST) throw new FollowError('tooMany')
  for (const patch of pieces) {
    for (const v of patch.source) known[v] = 1
    const p = patch.positions
    let own: Float64Array | null = null
    if (patch.indices.length >= SPECK * most && patch.vertexCount <= FOLLOW_MOST) {
      try {
        own = flattenPatch(patch, {}, progress).uv
      } catch (e) {
        // A closed surface has no rim to open it at. A small piece that
        // will not lie flat is read off the plane instead.
        if (patch === pieces[0]) throw e instanceof Error && /closed/.test(e.message) ? new FollowError('closed') : e
      }
    }
    if (!own) {
      for (let v = 0; v < patch.vertexCount; v++) uv.set(flat(p[v * 3], p[v * 3 + 1], p[v * 3 + 2]), patch.source[v] * 2)
      continue
    }
    if (signedArea(own, patch.indices) < 0) for (let i = 0; i < own.length; i += 2) own[i] = -own[i]
    // Held at the vertex nearest the place, or, off the piece that has it,
    // at the one nearest its own middle.
    let far = 0
    const nearest = (to: Vec3): [number, number] => {
      let best = 0, d2 = Infinity
      for (let v = 0; v < patch.vertexCount; v++) {
        const d = (p[v * 3] - to[0]) ** 2 + (p[v * 3 + 1] - to[1]) ** 2 + (p[v * 3 + 2] - to[2]) ** 2
        if (d < d2) (d2 = d), (best = v)
        far = Math.max(far, d)
      }
      return [best, Math.sqrt(d2)]
    }
    let [hold, off] = nearest(held.origin)
    const size = Math.sqrt(patch.vertexCount > 1 ? far : 1)
    if (patch !== pieces[0] && off > 0.05 * size) {
      const mid: Vec3 = [0, 0, 0]
      for (let i = 0; i < p.length; i++) mid[i % 3] += p[i] / patch.vertexCount
      ;[hold, off] = nearest(mid)
    }
    const at: Vec3 = [p[hold * 3], p[hold * 3 + 1], p[hold * 3 + 2]]
    const turn = turnAt(patch, own, at, e1, Math.max(0.03 * size, 3 * Math.sqrt((size * size) / patch.vertexCount)))
    const c = Math.cos(turn), s = Math.sin(turn)
    const [hu, hv] = [own[hold * 2], own[hold * 2 + 1]]
    const to = flat(...at)
    for (let v = 0; v < patch.vertexCount; v++) {
      const du = own[v * 2] - hu, dv = own[v * 2 + 1] - hv
      uv[patch.source[v] * 2] = to[0] + c * du + s * dv
      uv[patch.source[v] * 2 + 1] = to[1] - s * du + c * dv
    }
    const d = distortionOf(p, own, patch.indices)
    const share = patch.indices.length
    laid++
    max = Math.max(max, d.length.max)
    mean += share * d.length.mean
    area += share
  }
  unfoldRim(mesh, uv, known, flat)
  return { uv, stretch: { max, mean: area > 0 ? mean / area : 0 }, pieces: laid }
}

/** Where a layout is held on a patch: the painted vertex nearest its middle
 *  — a patch may bend round it — with the normal there, and the texture's
 *  direction along the patch's longest reach. */
export function holdOf(mesh: PlainMesh & { normals: Float32Array }, vertices: Uint32Array): { origin: Vec3; normal: Vec3; u: Vec3 } {
  const { positions: p, normals } = mesh
  const mid: Vec3 = [0, 0, 0]
  for (const v of vertices) for (let k = 0; k < 3; k++) mid[k] += p[v * 3 + k] / vertices.length
  let hold = vertices[0], d2 = Infinity
  for (const v of vertices) {
    const d = (p[v * 3] - mid[0]) ** 2 + (p[v * 3 + 1] - mid[1]) ** 2 + (p[v * 3 + 2] - mid[2]) ** 2
    if (d < d2) (d2 = d), (hold = v)
  }
  const origin: Vec3 = [p[hold * 3], p[hold * 3 + 1], p[hold * 3 + 2]]
  const normal: Vec3 = [normals[hold * 3], normals[hold * 3 + 1], normals[hold * 3 + 2]]
  const e1 = squareTo(normal), e2 = cross(normal, e1)
  let xx = 0, xy = 0, yy = 0
  for (const v of vertices) {
    const d: Vec3 = [p[v * 3] - origin[0], p[v * 3 + 1] - origin[1], p[v * 3 + 2] - origin[2]]
    const x = dot(d, e1), y = dot(d, e2)
    xx += x * x
    xy += x * y
    yy += y * y
  }
  const a = 0.5 * Math.atan2(2 * xy, xx - yy)
  const u = [0, 1, 2].map((k) => Math.cos(a) * e1[k] + Math.sin(a) * e2[k]) as Vec3
  // Either way along is as long: the way that points up the axes.
  const lead = Math.abs(u[0]) >= Math.abs(u[1]) && Math.abs(u[0]) >= Math.abs(u[2]) ? u[0] : Math.abs(u[1]) >= Math.abs(u[2]) ? u[1] : u[2]
  return { origin, normal, u: lead < 0 ? [-u[0], -u[1], -u[2]] : u }
}

/** The layers with every layout worked out: what the bake and the preview
 *  read. `lay` may answer one made before for the same paint. */
export function followLayers(
  mesh: PlainMesh, layers: Layer[], weights: Float32Array[],
  lay: (mapping: Flattened, weights: Float32Array) => Followed = (m, w) => flattenPainted(mesh, w, m),
): Layer[] {
  return layers.map((l, i) => (l.visible && l.mapping.kind === 'flattened' ? { ...l, mapping: { kind: 'uv', uv: lay(l.mapping, weights[i]).uv } } : l))
}
