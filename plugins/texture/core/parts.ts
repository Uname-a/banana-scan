// SPDX-License-Identifier: AGPL-3.0-only
// T39: the part split into limbs — the handle, the shaft, the head — and a
// graph of which limb meets which, and where.
//
// Built from two papers. Shapira, Shamir and Cohen-Or, "Consistent mesh
// partitioning and skeletonisation using the shape diameter function" (The
// Visual Computer, 2008): at each point a cone of rays is cast into the
// solid, opposite the normal, and the lengths they cross it by — the ones
// within a standard deviation of their median, averaged — say how thick the
// part is there, a value that stays put along a limb and jumps where a thin
// limb leaves a thick one. And Hoffman and Richards, "Parts of recognition"
// (Cognition, 1984), the minima rule: people divide a shape into parts along
// its concave creases, where the surface turns in on itself.
//
// So a vertex lies on a cut when, within a short reach of it (a share of
// its own diameter), the surface turns concavely by a large angle, or the
// diameter grows past a ratio; the limbs are what the cuts leave connected,
// and the vertices of the cuts go to the limb nearest them. A limb too
// small to be one, or one whose cut boundary is long against its area — the
// strip between two roots of a thread, a groove's wall — is put back into
// the limb it shares most boundary with.
//
// The diameter is cast from an even share of the vertices (the papers'
// own advice: it varies slowly) through the app's BVH (thickness/thickness
// buildSolidIndex), and filled in and smoothed over the rest.

import * as THREE from 'three'
import type { MeshBVH } from 'three-mesh-bvh'
import type { MeshGraph, Vec3 } from '../../../src/core/types'
import { buildSolidIndex } from '../../../src/core/thickness/thickness'
import { edgeSpacing, sortedSet, triangleFrames, vertexShares } from './smartMesh'

export interface Limb {
  id: number
  /** Its vertices, sorted. */
  vertices: Uint32Array
  /** mm². */
  area: number
  /** Its shape diameter, the median over its vertices, mm. */
  diameter: number
  /** The limbs it meets: how many mesh edges join them, and the middle of
   *  the line they meet along. */
  neighbours: { id: number; edges: number; at: Vec3 }[]
}

export interface LimbSet {
  /** The largest first; limb k has id k. */
  limbs: Limb[]
  /** Per vertex, its limb. */
  limbOf: Int32Array
  /** Per vertex, the shape diameter, mm (smoothed). */
  diameter: Float32Array
  /** Per vertex, 1 where it lay on a cut. */
  cut: Uint8Array
}

export interface LimbOptions {
  /** Vertices the rays are cast from, at most. */
  samples?: number
  /** Rays in each cone, beside the one down the normal. */
  rays?: number
}

/** Vertices the diameter is cast from by default. The diameter changes over
 *  a limb's width, not vertex to vertex; four thousand cover a hand tool
 *  every few mm. */
const SAMPLES = 4000
/** Rays in the cone besides the centre, and the cone's half-angle: the
 *  paper's 120° cone. */
const RAYS = 16
const CONE_DEG = 60
/** Rounds of neighbour averaging the diameter gets, in its logarithm, after
 *  it is filled in. */
const SMOOTH_ROUNDS = 4
/** A concave turn of this much within the reach marks a crease between
 *  limbs, degrees: a right-angled shoulder turns 90°, a 3 mm fillet on a
 *  28 mm handle 90° over 5 mm; a bore 8 mm across turns 30° over 2 mm. */
const CUT_DEG = 55
/** The reach a turn is looked for within: this share of the vertex's own
 *  diameter… */
const CUT_SHARE = 0.15
/** …and never less than this many edges, so a coarse mesh is read across a
 *  ring or two. */
const CUT_EDGES = 2
/** A vertex whose diameter is less than the most within JUMP_SHARE of its
 *  own diameter by this ratio is the thin side of a jump: a 6 mm shaft
 *  leaving a 30 mm handle is 5; a rod's diameter rises half again towards
 *  its flat end, where the cone's rays reach along it. */
const JUMP_RATIO = 2.5
const JUMP_SHARE = 0.5
/** Vertices the reach is walked over at most, nearest first: some four
 *  rings. The thin side of a jump, whose reach is short, is the side marked,
 *  so the thick side need not look far. */
const REACH_MOST = 64
/** A limb of less than this share of the part's area is a detail of the one
 *  round it. */
const LIMB_LEAST_SHARE = 0.015
/** A limb whose cut boundary, squared, passes this many times 4π its area
 *  is a strip, not a limb (a disc is 1, a handle with its end on is 0.07). */
const STRIP_RATIO = 4

/** The shape diameter at every vertex, mm — see the top of the file. NaN
 *  only where no ray from anywhere near crossed the part (an open sheet). */
export function shapeDiameter(g: MeshGraph, options: LimbOptions = {}): Float32Array {
  const n = g.vertexCount
  const bvh = buildSolidIndex(g.positions, g.indices.slice())
  const samples = Math.max(1, options.samples ?? SAMPLES)
  const rays = Math.max(0, options.rays ?? RAYS)
  const out = new Float32Array(n).fill(Number.NaN)
  const known = new Uint8Array(n)
  const step = n / Math.min(n, samples)
  const caster = new Caster(bvh, rays, g.bboxDiag)
  for (let i = 0; i < n; i += step) {
    const v = Math.floor(i)
    const d = caster.cast(g.positions, g.normals, v)
    if (Number.isFinite(d) && d > 0) {
      out[v] = Math.log(d)
      known[v] = 1
    }
  }
  fillRings(g, out, known)
  smoothLog(g, out, SMOOTH_ROUNDS)
  for (let v = 0; v < n; v++) out[v] = Math.exp(out[v])
  return out
}

/** The cone of rays from a vertex into the solid. */
class Caster {
  private dirs: Float64Array
  private weights: Float64Array
  private ray = new THREE.Ray()
  private len: Float64Array
  private w: Float64Array
  constructor(private bvh: MeshBVH, rays: number, private far: number) {
    // The rays spiral out from the centre (the golden angle), evenly over
    // the cone's solid angle; each weighed by its cosine, as the paper's
    // inverse-angle weights favour the rays nearest the normal.
    const golden = Math.PI * (3 - Math.sqrt(5))
    const cone = CONE_DEG * (Math.PI / 180)
    this.dirs = new Float64Array((rays + 1) * 3)
    this.weights = new Float64Array(rays + 1)
    this.dirs[2] = 1
    this.weights[0] = 1
    for (let k = 1; k <= rays; k++) {
      const cosT = 1 - (1 - Math.cos(cone)) * ((k - 0.5) / rays)
      const sinT = Math.sqrt(1 - cosT * cosT)
      this.dirs[k * 3] = sinT * Math.cos(k * golden)
      this.dirs[k * 3 + 1] = sinT * Math.sin(k * golden)
      this.dirs[k * 3 + 2] = cosT
      this.weights[k] = cosT
    }
    this.len = new Float64Array(rays + 1)
    this.w = new Float64Array(rays + 1)
  }

  cast(p: Float32Array, nrm: Float32Array, v: number): number {
    const dx = -nrm[v * 3], dy = -nrm[v * 3 + 1], dz = -nrm[v * 3 + 2]
    if (!(dx * dx + dy * dy + dz * dz > 0.5)) return Number.NaN
    // A frame round the inward normal.
    const ax = Math.abs(dx), ay = Math.abs(dy)
    const h: Vec3 = ax < 0.9 ? [1, 0, 0] : ay < 0.9 ? [0, 1, 0] : [0, 0, 1]
    let ux = dy * h[2] - dz * h[1], uy = dz * h[0] - dx * h[2], uz = dx * h[1] - dy * h[0]
    const ul = Math.hypot(ux, uy, uz)
    ux /= ul
    uy /= ul
    uz /= ul
    const wx = dy * uz - dz * uy, wy = dz * ux - dx * uz, wz = dx * uy - dy * ux
    const eps = 1e-5 * this.far
    const ray = this.ray
    ray.origin.set(p[v * 3], p[v * 3 + 1], p[v * 3 + 2])
    let m = 0
    for (let k = 0; k < this.weights.length; k++) {
      const a = this.dirs[k * 3], b = this.dirs[k * 3 + 1], c = this.dirs[k * 3 + 2]
      const rx = ux * a + wx * b + dx * c, ry = uy * a + wy * b + dy * c, rz = uz * a + wz * b + dz * c
      ray.direction.set(rx, ry, rz)
      const hit = this.bvh.raycastFirst(ray, THREE.DoubleSide, eps, this.far)
      if (!hit || !hit.face) continue
      // Only a ray that leaves the solid through the far side counts: one
      // whose first hit faces it came out of the part beside a concave
      // crease and crossed air.
      const fn = hit.face.normal
      if (fn.x * rx + fn.y * ry + fn.z * rz <= 0) continue
      this.len[m] = hit.distance
      this.w[m] = this.weights[k]
      m++
    }
    if (m === 0) return Number.NaN
    const sorted = Array.from(this.len.subarray(0, m)).sort((x, y) => x - y)
    const median = sorted[m >> 1]
    let mean = 0
    for (let i = 0; i < m; i++) mean += this.len[i] / m
    let sd = 0
    for (let i = 0; i < m; i++) sd += (this.len[i] - mean) ** 2 / m
    sd = Math.sqrt(sd)
    let s = 0, ws = 0
    for (let i = 0; i < m; i++) {
      if (Math.abs(this.len[i] - median) > sd) continue
      s += this.w[i] * this.len[i]
      ws += this.w[i]
    }
    return ws > 0 ? s / ws : median
  }
}

/** Every vertex not known takes the mean of its known neighbours, ring by
 *  ring out from the known ones. */
function fillRings(g: MeshGraph, val: Float32Array, known: Uint8Array): void {
  const { adjOffsets: o, adjList: l } = g
  let front: number[] = []
  for (let v = 0; v < g.vertexCount; v++) if (known[v]) front.push(v)
  while (front.length) {
    const ring: number[] = []
    for (const v of front)
      for (let e = o[v]; e < o[v + 1]; e++) {
        const w = l[e]
        if (known[w]) continue
        known[w] = 2
        ring.push(w)
      }
    for (const w of ring) {
      let s = 0, m = 0
      for (let e = o[w]; e < o[w + 1]; e++) {
        const u = l[e]
        if (known[u] !== 1) continue
        s += val[u]
        m++
      }
      val[w] = m ? s / m : Number.NaN
    }
    for (const w of ring) known[w] = 1
    front = ring
  }
}

function smoothLog(g: MeshGraph, val: Float32Array, rounds: number): void {
  const { adjOffsets: o, adjList: l } = g
  let next: Float32Array = new Float32Array(val.length)
  let cur: Float32Array = val
  for (let r = 0; r < rounds; r++) {
    for (let v = 0; v < g.vertexCount; v++) {
      let s = cur[v], m = 1
      if (Number.isNaN(s)) {
        s = 0
        m = 0
      }
      for (let e = o[v]; e < o[v + 1]; e++) {
        const x = cur[l[e]]
        if (Number.isNaN(x)) continue
        s += x
        m++
      }
      next[v] = m ? s / m : Number.NaN
    }
    const t = cur
    cur = next
    next = t
  }
  if (cur !== val) val.set(cur)
}

/** The part's limbs — see the top of the file. */
export function findLimbs(g: MeshGraph, options: LimbOptions = {}, diameter?: Float32Array): LimbSet {
  const n = g.vertexCount
  const P = g.positions, N = g.normals
  const { adjOffsets: o, adjList: l } = g
  const sdf = diameter ?? shapeDiameter(g, options)
  const spacing = edgeSpacing(g)
  const { areas } = triangleFrames(g)
  const share = vertexShares(g, areas)
  const cutCos = Math.cos(CUT_DEG * (Math.PI / 180))

  // The cuts: a concave turn or a jump in diameter within reach.
  const cut = new Uint8Array(n)
  const seen = new Int32Array(n).fill(-1)
  const queue = new Int32Array(REACH_MOST)
  for (let v = 0; v < n; v++) {
    const d = Number.isFinite(sdf[v]) ? sdf[v] : spacing
    const turnReach = Math.max(CUT_EDGES * spacing, CUT_SHARE * d)
    const jumpReach = JUMP_SHARE * d
    const reach2 = Math.max(turnReach, jumpReach) ** 2
    const turn2 = turnReach * turnReach, jump2 = jumpReach * jumpReach
    const px = P[v * 3], py = P[v * 3 + 1], pz = P[v * 3 + 2]
    const nx = N[v * 3], ny = N[v * 3 + 1], nz = N[v * 3 + 2]
    let head = 0, tail = 0
    queue[tail++] = v
    seen[v] = v
    let hit = false
    while (head < tail && !hit) {
      const u = queue[head++]
      for (let e = o[u]; e < o[u + 1] && !hit; e++) {
        const w = l[e]
        if (seen[w] === v) continue
        seen[w] = v
        const qx = P[w * 3] - px, qy = P[w * 3 + 1] - py, qz = P[w * 3 + 2] - pz
        const dist2 = qx * qx + qy * qy + qz * qz
        if (dist2 > reach2) continue
        if (dist2 <= turn2) {
          const mx = N[w * 3], my = N[w * 3 + 1], mz = N[w * 3 + 2]
          // Normals that close up along the way between are concave.
          if (nx * mx + ny * my + nz * mz <= cutCos && (mx - nx) * qx + (my - ny) * qy + (mz - nz) * qz < 0) hit = true
        }
        if (dist2 <= jump2 && sdf[w] > JUMP_RATIO * d) hit = true
        if (tail < REACH_MOST) queue[tail++] = w
      }
    }
    if (hit) cut[v] = 1
  }

  // What the cuts leave connected; the cuts to the nearest.
  const label = new Int32Array(n).fill(-1)
  let count = 0
  const stack: number[] = []
  for (let s = 0; s < n; s++) {
    if (cut[s] || label[s] >= 0) continue
    label[s] = count
    stack.push(s)
    while (stack.length) {
      const u = stack.pop()!
      for (let e = o[u]; e < o[u + 1]; e++) {
        const w = l[e]
        if (cut[w] || label[w] >= 0) continue
        label[w] = count
        stack.push(w)
      }
    }
    count++
  }
  if (count === 0) {
    label.fill(0)
    count = 1
  } else spreadLabels(g, label)

  return limbSet(g, mergeLimbs(g, label, count, share), sdf, share, cut)
}

/** Unlabelled vertices take the label of the nearest labelled one, by
 *  rings; a piece with no label at all becomes its own. */
function spreadLabels(g: MeshGraph, label: Int32Array): void {
  const { adjOffsets: o, adjList: l } = g
  let front: number[] = []
  for (let v = 0; v < g.vertexCount; v++) if (label[v] >= 0) front.push(v)
  while (front.length) {
    const ring: number[] = []
    for (const v of front)
      for (let e = o[v]; e < o[v + 1]; e++) {
        const w = l[e]
        if (label[w] >= 0) continue
        label[w] = label[v]
        ring.push(w)
      }
    front = ring
  }
  let next = 0
  for (let v = 0; v < g.vertexCount; v++) next = Math.max(next, label[v] + 1)
  for (let v = 0; v < g.vertexCount; v++) if (label[v] < 0) label[v] = next
}

/** Limbs too small, or strips, put into the neighbour they share most
 *  boundary with, the smallest first, until none is left. */
function mergeLimbs(g: MeshGraph, label: Int32Array, count: number, share: Float32Array): Int32Array {
  const P = g.positions
  for (let v = 0; v < g.vertexCount; v++) count = Math.max(count, label[v] + 1)
  const area = new Float64Array(count)
  let total = 0
  for (let v = 0; v < g.vertexCount; v++) {
    area[label[v]] += share[v]
    total += share[v]
  }
  // The length of boundary between each two labels, and each one's in all:
  // in a triangle whose corners differ, the line between the middles of the
  // two edges that cross from one label to the other.
  const shared: Map<number, number>[] = Array.from({ length: count }, () => new Map())
  const rim = new Float64Array(count)
  const idx = g.indices
  const mid = (a: number, b: number, k: number) => (P[a * 3 + k] + P[b * 3 + k]) / 2
  for (let t = 0; t < idx.length; t += 3) {
    for (let c = 0; c < 3; c++) {
      // The corner that differs from the other two, when one does.
      const v = idx[t + c], a = idx[t + ((c + 1) % 3)], b = idx[t + ((c + 2) % 3)]
      if (label[a] !== label[b] || label[v] === label[a]) continue
      const len = Math.hypot(mid(v, a, 0) - mid(v, b, 0), mid(v, a, 1) - mid(v, b, 1), mid(v, a, 2) - mid(v, b, 2))
      const x = label[v], y = label[a]
      shared[x].set(y, (shared[x].get(y) ?? 0) + len)
      shared[y].set(x, (shared[y].get(x) ?? 0) + len)
      rim[x] += len
      rim[y] += len
    }
  }
  const into = new Int32Array(count)
  for (let k = 0; k < count; k++) into[k] = k
  const alive = new Uint8Array(count).fill(1)
  const least = LIMB_LEAST_SHARE * total
  const weak = (k: number) => shared[k].size > 0 && (area[k] < least || (rim[k] * rim[k]) / (4 * Math.PI * Math.max(area[k], 1e-12)) > STRIP_RATIO)
  for (;;) {
    let pick = -1
    for (let k = 0; k < count; k++) if (alive[k] && weak(k) && (pick < 0 || area[k] < area[pick])) pick = k
    if (pick < 0) break
    let to = -1, most = -1
    for (const [b, len] of shared[pick]) if (len > most) {
      most = len
      to = b
    }
    // Fold `pick` into `to`.
    alive[pick] = 0
    into[pick] = to
    area[to] += area[pick]
    rim[to] += rim[pick] - 2 * most
    shared[to].delete(pick)
    for (const [b, len] of shared[pick]) {
      if (b === to) continue
      shared[to].set(b, (shared[to].get(b) ?? 0) + len)
      const m = shared[b]
      m.set(to, (m.get(to) ?? 0) + len)
      m.delete(pick)
    }
    shared[pick].clear()
  }
  const root = (k: number) => {
    while (into[k] !== k) k = into[k]
    return k
  }
  const out = new Int32Array(g.vertexCount)
  for (let v = 0; v < g.vertexCount; v++) out[v] = root(label[v])
  return out
}

/** The limbs of a labelling, the largest first. */
function limbSet(g: MeshGraph, label: Int32Array, sdf: Float32Array, share: Float32Array, cut: Uint8Array): LimbSet {
  const P = g.positions
  const { adjOffsets: o, adjList: l } = g
  const byLabel = new Map<number, number[]>()
  for (let v = 0; v < g.vertexCount; v++) {
    let m = byLabel.get(label[v])
    if (!m) byLabel.set(label[v], (m = []))
    m.push(v)
  }
  const groups = [...byLabel.entries()].map(([k, vs]) => ({ k, vs, area: vs.reduce((s, v) => s + share[v], 0) }))
  groups.sort((a, b) => b.area - a.area)
  const id = new Map<number, number>()
  groups.forEach((gr, i) => id.set(gr.k, i))
  const limbOf = new Int32Array(g.vertexCount)
  for (let v = 0; v < g.vertexCount; v++) limbOf[v] = id.get(label[v])!
  const nl = groups.length
  const meet = new Map<number, { edges: number; at: [number, number, number]; m: number }>()
  for (let v = 0; v < g.vertexCount; v++)
    for (let e = o[v]; e < o[v + 1]; e++) {
      const w = l[e]
      const a = limbOf[v], b = limbOf[w]
      if (a === b) continue
      const key = a * nl + b
      const x = meet.get(key) ?? { edges: 0, at: [0, 0, 0], m: 0 }
      x.edges++
      x.m++
      for (let k = 0; k < 3; k++) x.at[k] += P[v * 3 + k]
      meet.set(key, x)
    }
  const limbs: Limb[] = groups.map((gr, i) => {
    const ds = gr.vs.map((v) => sdf[v]).filter((d) => Number.isFinite(d)).sort((a, b) => a - b)
    return { id: i, vertices: sortedSet(gr.vs), area: gr.area, diameter: ds.length ? ds[ds.length >> 1] : Number.NaN, neighbours: [] }
  })
  for (const [key, x] of meet) {
    const a = Math.floor(key / nl), b = key - a * nl
    limbs[a].neighbours.push({ id: b, edges: x.edges, at: [x.at[0] / x.m, x.at[1] / x.m, x.at[2] / x.m] })
  }
  for (const lb of limbs) lb.neighbours.sort((x, y) => y.edges - x.edges)
  return { limbs, limbOf, diameter: sdf, cut }
}
