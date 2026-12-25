// SPDX-License-Identifier: AGPL-3.0-only
// Made-up scans for curves: a round bar along a path, and a block with its
// top edges rounded, each fine enough to read as a scan is, with a scatter
// that is the same every run.

import type { Vec3 } from '../../../src/core/types'
import { add, addScaled, cross, dot, len, normalize, scale, sub } from '../../../src/core/vec'
import type { LoopPiece } from '../core/kernelTypes'
import { curveLength, curveOfPieces, type PathCurve, planesAlong } from '../core/pathPlanes'

export interface Mesh {
  positions: Float32Array
  indices: Uint32Array
}

/** A scatter between -1 and 1, the same every run. */
export function scatter(seed = 1): () => number {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s ^ (s >>> 15), 2246822519) + 0x9e3779b9) >>> 0
    return ((s ^ (s >>> 13)) >>> 0) / 2147483648 - 1
  }
}

export const pathOf = (pieces: readonly LoopPiece[]): PathCurve => {
  const c = curveOfPieces(pieces)
  if (typeof c === 'string') throw new Error(c)
  return c
}

/** A round bar of radius `r` along a path, its ends capped flat; the
 *  section scaled along it where `scaleAt` says. */
export function barScan(pieces: readonly LoopPiece[], r: number, opts: { noise?: number; each?: number; around?: number } = {}): Mesh {
  const { noise = 0, each = 0.6, around = 64 } = opts
  const path = pathOf(pieces)
  const total = curveLength(path)
  const n = Math.max(2, Math.ceil(total / each))
  const planes = planesAlong(path, Array.from({ length: n + 1 }, (_, i) => (total * i) / n))
  const off = scatter(7)
  const positions: number[] = []
  const indices: number[] = []
  for (const p of planes)
    for (let k = 0; k < around; k++) {
      const a = (2 * Math.PI * k) / around
      const q = r + noise * off()
      positions.push(...addScaled(addScaled(p.origin, p.basisU, q * Math.cos(a)), p.basisV, q * Math.sin(a)))
    }
  for (let i = 0; i < n; i++)
    for (let k = 0; k < around; k++) {
      const [a, b] = [i * around + k, i * around + ((k + 1) % around)]
      indices.push(a, b, b + around, a, b + around, a + around)
    }
  for (const [ring, at, way] of [[0, planes[0].origin, -1], [n * around, planes[n].origin, 1]] as const) {
    const mid = positions.length / 3
    positions.push(...at)
    for (let k = 0; k < around; k++) {
      const [a, b] = [ring + k, ring + ((k + 1) % around)]
      if (way > 0) indices.push(mid, a, b)
      else indices.push(mid, b, a)
    }
  }
  // Wound with its normals out, whichever way the frames came.
  const out = { positions: new Float32Array(positions), indices: new Uint32Array(indices) }
  return volumeOf(out) < 0 ? flipped(out) : out
}

const flipped = (m: Mesh): Mesh => {
  const indices = m.indices.slice()
  for (let i = 0; i < indices.length; i += 3) [indices[i], indices[i + 1]] = [indices[i + 1], indices[i]]
  return { positions: m.positions, indices }
}

export function volumeOf(m: Mesh): number {
  const at = (i: number): Vec3 => [m.positions[i * 3], m.positions[i * 3 + 1], m.positions[i * 3 + 2]]
  let v = 0
  for (let i = 0; i < m.indices.length; i += 3) v += dot(at(m.indices[i]), cross(at(m.indices[i + 1]), at(m.indices[i + 2]))) / 6
  return v
}

/** A straight bar of a section given as a closed outline in (y, z), from
 *  x = 0 to `length`: sampled every `each` along it, capped flat with a fan
 *  from \`mid\`. */
export function barOf(outline: readonly [number, number][], mid: [number, number], length: number, opts: { noise?: number; each?: number } = {}): Mesh {
  const { noise = 0, each = 1 } = opts
  const off = scatter(11)
  const n = Math.max(1, Math.round(length / each))
  const m = outline.length
  const positions: number[] = []
  const indices: number[] = []
  for (let i = 0; i <= n; i++)
    for (let k = 0; k < m; k++) {
      const [a, b] = [outline[(k + m - 1) % m], outline[(k + 1) % m]]
      const out = normalize([0, b[1] - a[1], a[0] - b[0]]) ?? [0, 0, 1]
      const e = noise * off()
      positions.push((length * i) / n, outline[k][0] + out[1] * e, outline[k][1] + out[2] * e)
    }
  for (let i = 0; i < n; i++)
    for (let k = 0; k < m; k++) {
      const [a, b] = [i * m + k, i * m + ((k + 1) % m)]
      indices.push(a, b, b + m, a, b + m, a + m)
    }
  for (const [ring, x, way] of [[0, 0, -1], [n * m, length, 1]] as const) {
    const at = positions.length / 3
    positions.push(x, mid[0], mid[1])
    for (let k = 0; k < m; k++) {
      const [a, b] = [ring + k, ring + ((k + 1) % m)]
      if (way > 0) indices.push(at, a, b)
      else indices.push(at, b, a)
    }
  }
  const made = { positions: new Float32Array(positions), indices: new Uint32Array(indices) }
  return volumeOf(made) < 0 ? flipped(made) : made
}

/** The end of a bar as barOf's, from x = 0 up its walls to `length` and over
 *  its face there, the face meshed in rings towards `mid` as evenly as a
 *  scan's; open at x = 0. */
export function cupOf(outline: readonly [number, number][], mid: [number, number], length: number, each = 1): Mesh {
  const m = outline.length
  const reach = Math.max(...outline.map(([y, z]) => Math.hypot(y - mid[0], z - mid[1])))
  const [up, rings] = [Math.round(length / each), Math.round(reach / each)]
  const rows: Vec3[][] = [
    ...Array.from({ length: up + 1 }, (_, i) => outline.map(([y, z]): Vec3 => [(length * i) / up, y, z])),
    ...Array.from({ length: rings - 1 }, (_, i) => outline.map(([y, z]): Vec3 => [length, y + ((mid[0] - y) * (i + 1)) / rings, z + ((mid[1] - z) * (i + 1)) / rings])),
  ]
  const indices = rows.slice(1).flatMap((_, i) => outline.flatMap((_, k) => {
    const [a, b] = [i * m + k, i * m + ((k + 1) % m)]
    return [a, b, b + m, a, b + m, a + m]
  }))
  const last = (rows.length - 1) * m
  indices.push(...outline.flatMap((_, k) => [last + k, last + ((k + 1) % m), rows.length * m]))
  const made = { positions: new Float32Array([...rows.flat(2), length, ...mid]), indices: new Uint32Array(indices) }
  return volumeOf(made) < 0 ? flipped(made) : made
}

/** A rectangle from (0, 0) to (w, h) with its top corners rounded by `r`
 *  (0: sharp), sampled every `each`. */
export function roundedTop(w: number, h: number, r: number, each = 1): [number, number][] {
  const out: [number, number][] = []
  const line = (a: [number, number], b: [number, number]) => {
    const n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / each))
    for (let i = 0; i < n; i++) out.push([a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n])
  }
  const arc = (c: [number, number], from: number) => {
    if (r === 0) return
    const n = Math.max(3, Math.round(((Math.PI / 2) * r) / (each / 2)))
    for (let i = 0; i < n; i++) out.push([c[0] + r * Math.cos(from + (Math.PI / 2) * (i / n)), c[1] + r * Math.sin(from + (Math.PI / 2) * (i / n))])
  }
  line([0, 0], [w, 0])
  line([w, 0], [w, h - r])
  arc([w - r, h - r], 0)
  line([w - r, h], [r, h])
  arc([r, h - r], Math.PI / 2)
  line([0, h - r], [0, 0])
  return out
}

/** The rim of a rectangle with each corner its own round, from its lower
 *  left corner round against the clock: what it is, as arcs and lines, laid
 *  by `at`. */
export function roundedRim(w: number, h: number, radii: readonly [number, number, number, number], at: (u: number, v: number) => Vec3): LoopPiece[] {
  const corners = [[0, 0, 180], [w, 0, 270], [w, h, 0], [0, h, 90]] as const
  const arcs = corners.map(([x, y, from], i) => {
    const r = radii[i]
    const [cx, cy] = [x === 0 ? r : x - r, y === 0 ? r : y - r]
    const on = (deg: number) => at(cx + r * Math.cos((deg * Math.PI) / 180), cy + r * Math.sin((deg * Math.PI) / 180))
    return { a: on(from), m: on(from + 45), b: on(from + 90) }
  })
  return arcs.flatMap((x, i): LoopPiece[] => [{ kind: 'arc', ...x }, { kind: 'line', a: x.b, b: arcs[(i + 1) % 4].a }])
}

/** How far a path lies off another at worst, sampled along it. */
export function pathOff(pieces: readonly LoopPiece[], off: (p: Vec3) => number): { rms: number; max: number } {
  let sq = 0
  let max = 0
  let n = 0
  for (const span of pathOf(pieces).spans)
    for (let i = 0; i <= 100; i++) {
      const d = off(span.at((span.length * i) / 100).point)
      sq += d * d
      max = Math.max(max, d)
      n++
    }
  return { rms: Math.sqrt(sq / n), max }
}

/** How far off a path a point lies. */
export function offPath(pieces: readonly LoopPiece[]): (p: Vec3) => number {
  const points = pathOf(pieces).spans.flatMap((s) => Array.from({ length: 401 }, (_, i) => s.at((s.length * i) / 400).point))
  return (p) => {
    let best = Infinity
    for (let i = 0; i + 1 < points.length; i++) {
      const d = sub(points[i + 1], points[i])
      const t = Math.max(0, Math.min(1, dot(sub(p, points[i]), d) / (dot(d, d) || 1)))
      best = Math.min(best, len(sub(p, add(points[i], scale(d, t)))))
    }
    return best
  }
}
