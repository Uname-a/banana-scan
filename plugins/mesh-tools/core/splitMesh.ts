// SPDX-License-Identifier: AGPL-3.0-only
// Split: the mesh parted along a curve drawn on it, or by a plane, each side
// a piece of its own, open along the cut.
//
// Every point of the mesh near the curve is told how far to one side of it
// or the other it lies, along the surface: off the nearest stretch of the
// curve, square to it and to the surface there. The mesh's edges are split
// where that is zero (core/splitAtZero), so the cut runs along edges of its
// own, and the pieces that no longer reach one another round it come apart.
// A curve that leaves the mesh in one piece — it ends inside the surface, or
// closes on nothing — is refused.
// i18n-ok-file: an agent's command reaches this — its refusals are English.

import type { Vec3 } from '../../../src/core/types'
import { cross, dot, len, sub } from '../../../src/core/vec'
import { emptyHit, NominalSurface } from '../../../src/core/deviation/surface'
import { meanEdgeLength } from '../../../src/core/mesh/edgeLength'
import { makeUnionFind } from '../../../src/core/geometry/unionFind'
import { compactEdit, type EditedMesh } from './edit'
import { splitAtZero } from './splitAtZero'

export interface SplitMeshReport {
  /** The cut's length, mm. */
  length: number
  /** The pieces the cut parts, largest first: their triangles, area and a
   *  point on each, and whether it is still there. */
  pieces: { triangles: number; area: number; at: Vec3; kept: boolean }[]
}

export type SplitLine = { curve: Vec3[]; closed: boolean } | { origin: Vec3; normal: Vec3 }

export function splitMesh(
  positions: Float32Array,
  indices: Uint32Array,
  vertexCount: number,
  settings: { line: SplitLine; keep?: Vec3 },
): EditedMesh & { report: SplitMeshReport; changed: Uint32Array } {
  const { line, keep } = settings
  const value = 'curve' in line ? alongCurve(positions, indices, vertexCount, line) : acrossPlane(positions, vertexCount, line)
  const split = splitAtZero(positions, indices, vertexCount, value.off, value.take)
  const total = split.positions.length / 3
  const tris = split.indices
  const n = tris.length / 3

  // ---- the pieces, joined across every edge but the cut's -------------------------
  const sideOf = (t: number): number => {
    let s = 0
    for (let k = 0; k < 3; k++) {
      const v = tris[t * 3 + k]
      if (!split.online[v] && v < vertexCount && Number.isFinite(value.off[v])) s = value.off[v] > 0 ? 1 : -1
    }
    return s
  }
  const sets = makeUnionFind(n)
  const first = new Map<number, number>()
  const cut = new Map<number, [number, number]>()
  let length = 0
  const whole = makeUnionFind(n)
  for (let t = 0; t < n; t++) {
    for (let k = 0; k < 3; k++) {
      const a = tris[t * 3 + k]
      const b = tris[t * 3 + ((k + 1) % 3)]
      const key = Math.min(a, b) * total + Math.max(a, b)
      const u = first.get(key)
      if (u === undefined) {
        first.set(key, t)
        continue
      }
      whole.union(t, u)
      if (split.online[a] && split.online[b] && sideOf(t) * sideOf(u) < 0) {
        cut.set(key, [t, u])
        length += Math.hypot(...[0, 1, 2].map((i) => split.positions[a * 3 + i] - split.positions[b * 3 + i]))
      } else sets.union(t, u)
    }
  }
  if (cut.size === 0) throw new Error('curve' in line ? 'The curve does not lie on the mesh.' : 'The plane misses the mesh.')
  const touched = new Set<number>()
  let parted = false
  for (const [t, u] of cut.values()) {
    touched.add(sets.find(t))
    touched.add(sets.find(u))
    if (sets.find(t) !== sets.find(u)) parted = true
  }
  if (!parted) {
    throw new Error('The curve does not part the mesh: both its sides are still one piece round its ends. Draw it closed, or from one open rim to another and a little past them.')
  }

  const pieces = new Map([...touched].map((root) => [root, { triangles: 0, area: 0, at: [0, 0, 0] as Vec3, best: 0, kept: true }]))
  const middle = (t: number): Vec3 => {
    const m: Vec3 = [0, 0, 0]
    for (let k = 0; k < 3; k++) for (let i = 0; i < 3; i++) m[i] += split.positions[tris[t * 3 + k] * 3 + i] / 3
    return m
  }
  const corner = (v: number): Vec3 => [split.positions[v * 3], split.positions[v * 3 + 1], split.positions[v * 3 + 2]]
  for (let t = 0; t < n; t++) {
    const piece = pieces.get(sets.find(t))
    if (!piece) continue
    const [a, b, c] = [0, 1, 2].map((k) => corner(tris[t * 3 + k]))
    const area = len(cross(sub(b, a), sub(c, a))) / 2
    piece.triangles++
    piece.area += area
    if (area > piece.best) (piece.best = area), (piece.at = middle(t))
  }
  if (keep) {
    const hit = emptyHit()
    // The surface's own order of triangles is not the mesh's: the piece is
    // found by the nearest of its triangles' middles to the foot.
    new NominalSurface(split.positions.slice(), tris.slice()).closest(keep[0], keep[1], keep[2], hit)
    let best = Infinity
    let root = -1
    for (let t = 0; t < n; t++) {
      const [a, b, c] = [0, 1, 2].map((k) => corner(tris[t * 3 + k]))
      const d = offTriangle([hit.px, hit.py, hit.pz], a, b, c)
      if (d < best) (best = d), (root = sets.find(t))
    }
    if (!pieces.has(root)) throw new Error('The point to keep by lies on a piece the cut does not touch — give one on a piece it parts.')
    for (const [r, p] of pieces) p.kept = r === root
  }

  // ---- come apart: a point on the cut is each piece's own ---------------------------
  const out: number[] = []
  const extra: number[] = []
  const own = new Map<string, number>()
  const owner = new Int32Array(total).fill(-1)
  const changed: number[] = []
  for (let t = 0; t < n; t++) {
    const root = sets.find(t)
    if (pieces.get(root)?.kept === false) continue
    let near = false
    for (let k = 0; k < 3; k++) {
      let v = tris[t * 3 + k]
      if (split.online[v] && pieces.has(root)) {
        near = true
        if (owner[v] < 0) owner[v] = root
        else if (owner[v] !== root) {
          const key = `${v},${root}`
          let w = own.get(key)
          if (w === undefined) {
            own.set(key, (w = total + extra.length / 3))
            extra.push(...corner(v))
          }
          v = w
        }
      }
      out.push(v)
    }
    if (near) changed.push(out.length / 3 - 1)
  }
  const all = new Float32Array(total * 3 + extra.length)
  all.set(split.positions)
  all.set(extra, total * 3)
  return {
    ...compactEdit(all, Uint32Array.from(out), vertexCount),
    report: {
      length,
      pieces: [...pieces.values()].sort((a, b) => b.area - a.area).map(({ triangles, area, at, kept }) => ({ triangles, area, at, kept })),
    },
    changed: Uint32Array.from(changed),
  }
}

interface Value {
  off: Float64Array
  take: (a: number, b: number) => boolean
}

function acrossPlane(positions: Float32Array, vertexCount: number, { origin, normal }: { origin: Vec3; normal: Vec3 }): Value {
  const l = len(normal)
  if (!(l > 0)) throw new Error('The plane’s direction has no length.')
  const off = new Float64Array(vertexCount)
  for (let v = 0; v < vertexCount; v++) off[v] = ((positions[v * 3] - origin[0]) * normal[0] + (positions[v * 3 + 1] - origin[1]) * normal[1] + (positions[v * 3 + 2] - origin[2]) * normal[2]) / l
  return { off, take: () => true }
}

/** How far each point near the curve lies to its left or its right. */
function alongCurve(positions: Float32Array, indices: Uint32Array, vertexCount: number, line: { curve: Vec3[]; closed: boolean }): Value {
  const curve = line.curve.filter((p, i, all) => i === 0 || len(sub(p, all[i - 1])) > 1e-6)
  if (line.closed && len(sub(curve[0], curve.at(-1)!)) <= 1e-6) curve.pop()
  if (curve.length < (line.closed ? 3 : 2)) throw new Error(`A ${line.closed ? 'closed' : ''} curve needs ${line.closed ? 'three' : 'two'} points apart at the least.`)
  const edge = meanEdgeLength(positions, indices)
  // Laid on the surface: each stretch in steps of half an edge, every step
  // put down on the mesh, with the surface's normal there.
  const ground = new NominalSurface(positions.slice(0, vertexCount * 3), indices.slice())
  const hit = emptyHit()
  const path: Vec3[] = []
  const up: Vec3[] = []
  const ends = line.closed ? curve.length : curve.length - 1
  for (let i = 0; i < ends; i++) {
    const a = curve[i]
    const b = curve[(i + 1) % curve.length]
    const steps = Math.max(1, Math.ceil(len(sub(b, a)) / (edge / 2)))
    for (let s = 0; s < steps + (i === ends - 1 && !line.closed ? 1 : 0); s++) {
      const q: Vec3 = [0, 1, 2].map((k) => a[k] + ((b[k] - a[k]) * s) / steps) as Vec3
      ground.closest(q[0], q[1], q[2], hit)
      const p: Vec3 = [hit.px, hit.py, hit.pz]
      // Past an open rim the steps all fall on the rim's nearest point.
      if (path.length > 0 && len(sub(p, path.at(-1)!)) < edge / 20) continue
      path.push(p)
      up.push([hit.nx, hit.ny, hit.nz])
    }
  }
  if (path.length < 2) throw new Error('The curve does not lie on the mesh.')
  if (!line.closed) {
    // Carried a little on past both ends, so that a curve drawn to a rim
    // reaches it.
    const on = (p: Vec3, q: Vec3): Vec3 => {
      const d = sub(p, q)
      const l = len(d) || 1
      return [p[0] + (2 * edge * d[0]) / l, p[1] + (2 * edge * d[1]) / l, p[2] + (2 * edge * d[2]) / l]
    }
    path.unshift(on(path[0], path[1]))
    up.unshift(up[0])
    path.push(on(path.at(-1)!, path.at(-2)!))
    up.push(up.at(-1)!)
  }

  const cell = 3 * edge
  const cells = new Map<string, number[]>()
  const stretches = line.closed ? path.length : path.length - 1
  for (let i = 0; i < stretches; i++) {
    const m = path[i]
    const key = m.map((v) => Math.floor(v / cell)).join()
    cells.set(key, [...(cells.get(key) ?? []), i])
  }
  const off = new Float64Array(vertexCount).fill(NaN)
  const foot = new Map<number, Vec3>()
  for (let v = 0; v < vertexCount; v++) {
    const p: Vec3 = [positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2]]
    const c = p.map((x) => Math.floor(x / cell))
    let best = 2 * edge
    let side = NaN
    let at: Vec3 | null = null
    for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) {
      for (const i of cells.get(`${c[0] + x},${c[1] + y},${c[2] + z}`) ?? []) {
        const a = path[i]
        const j = (i + 1) % path.length
        const d = sub(path[j], a)
        const s = Math.max(0, Math.min(1, dot(sub(p, a), d) / (dot(d, d) || 1)))
        const f: Vec3 = [a[0] + s * d[0], a[1] + s * d[1], a[2] + s * d[2]]
        const r = sub(p, f)
        const l = len(r)
        if (l >= best) continue
        // At a bend the stretch before and the one after both end nearest:
        // the side is taken off the two together.
        let across = cross(up[i], d)
        if (s === 0 || s === 1) {
          const o = s === 0 ? (line.closed ? (i + path.length - 1) % path.length : i - 1) : j
          if (o >= 0 && o < stretches) {
            const e = sub(path[(o + 1) % path.length], path[o])
            const l1 = len(d) || 1
            const l2 = len(e) || 1
            across = cross(up[s === 0 ? i : j], [d[0] / l1 + e[0] / l2, d[1] / l1 + e[1] / l2, d[2] / l1 + e[2] / l2])
          }
        }
        best = l
        side = dot(r, across) >= 0 ? Math.max(l, 1e-9) : -Math.max(l, 1e-9)
        at = f
      }
    }
    if (!at) continue
    off[v] = side
    foot.set(v, at)
  }
  // An edge crosses the curve where its ends lie either side of the same
  // stretch of it, not of two that pass near one another.
  return { off, take: (a, b) => len(sub(foot.get(a)!, foot.get(b)!)) < 3 * edge }
}

function offTriangle(p: Vec3, a: Vec3, b: Vec3, c: Vec3): number {
  const n = cross(sub(b, a), sub(c, a))
  const l = len(n)
  if (!(l > 0)) return Infinity
  const inside = [[a, b], [b, c], [c, a]].every(([q, r]) => dot(cross(sub(r, q), sub(p, q)), n) >= -1e-9 * l)
  if (inside) return Math.abs(dot(sub(p, a), n)) / l
  return Math.min(...[[a, b], [b, c], [c, a]].map(([q, r]) => {
    const d = sub(r, q)
    const s = Math.max(0, Math.min(1, dot(sub(p, q), d) / (dot(d, d) || 1)))
    return len(sub(p, [q[0] + s * d[0], q[1] + s * d[1], q[2] + s * d[2]]))
  }))
}
