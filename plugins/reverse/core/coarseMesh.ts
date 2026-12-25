// SPDX-License-Identifier: AGPL-3.0-only
// A closed triangle mesh whose edges can be taken away, turned and split
// without its shape's topology ever changing: what an even layout
// (evenLayout.ts) coarsens the scan with. Closed and in one piece it stays
// so whatever is done to it, every edge between two triangles, its handles
// as many — which is why a layout read off it closes on any scan that does.
//
// A half-edge is a triangle's corner: 3t + k runs from the triangle's corner
// k to the next. An edge is taken away only under the link condition (its
// two ends have no neighbour in common but the two corners across it), and
// turned only where the new edge is not there already: under those two the
// mesh stays a manifold.
//
// Edges may be marked as folds of the shape, and then stay lines of the
// mesh: a vertex on a fold goes only along it, one where folds end, meet or
// turn a corner nowhere, and a fold's edge is not turned.

import type { Vec3 } from '../../../src/core/types'

/** A mesh whose vertices are at places of their own, its half-edges linked. */
export class CoarseMesh {
  /** The vertex each half-edge starts at; −1 for a triangle taken away. */
  vert: Int32Array
  twin: Int32Array
  /** A half-edge out of each vertex; −1 for a vertex taken away. */
  out: Int32Array
  pos: Float64Array
  /** 1 on both half-edges of a fold's edge, and on a vertex that stays. */
  fold: Uint8Array
  pin: Uint8Array
  /** Half-edge slots and vertices in use, those taken away among them. */
  half: number
  vertices: number
  /** Triangles there are. */
  faces: number

  /** `indices` closed, each edge walked once each way. */
  constructor(positions: ArrayLike<number>, indices: ArrayLike<number>, vertexCount = positions.length / 3) {
    this.half = indices.length
    this.vertices = vertexCount
    this.faces = this.half / 3
    this.vert = Int32Array.from(indices)
    this.twin = new Int32Array(this.half).fill(-1)
    this.out = new Int32Array(vertexCount).fill(-1)
    this.pos = Float64Array.from(positions as ArrayLike<number>)
    this.fold = new Uint8Array(this.half)
    this.pin = new Uint8Array(vertexCount)
    this.link()
  }

  /** The twins found, by the half-edges out of each vertex. */
  private link(): void {
    const { vert, half } = this
    const start = new Int32Array(this.vertices + 1)
    for (let h = 0; h < half; h++) start[vert[h] + 1]++
    for (let v = 0; v < this.vertices; v++) start[v + 1] += start[v]
    const at = start.slice()
    const list = new Int32Array(half)
    for (let h = 0; h < half; h++) list[at[vert[h]]++] = h
    for (let h = 0; h < half; h++) {
      const a = vert[h]
      const b = vert[next(h)]
      this.out[a] = h
      if (this.twin[h] >= 0) continue
      for (let i = start[b]; i < start[b + 1]; i++) {
        const g = list[i]
        if (vert[next(g)] === a) {
          this.twin[h] = g
          this.twin[g] = h
          break
        }
      }
    }
  }

  /** Whether every half-edge has its other: the mesh is closed. */
  closed(): boolean {
    for (let h = 0; h < this.half; h++) if (this.vert[h] >= 0 && (this.twin[h] < 0 || this.vert[next(this.twin[h])] !== this.vert[h])) return false
    return true
  }

  to(h: number): number {
    return this.vert[next(h)]
  }

  /** The half-edges out of a vertex, in order round it. */
  ring(v: number, take: number[] = []): number[] {
    take.length = 0
    const first = this.out[v]
    let h = first
    do {
      take.push(h)
      h = this.twin[prev(h)]
    } while (h !== first && take.length < 100_000)
    return take
  }

  valence(v: number): number {
    const first = this.out[v]
    let n = 0
    let h = first
    do {
      n++
      h = this.twin[prev(h)]
    } while (h !== first && n < 100_000)
    return n
  }

  /** The half-edge from a to b, or −1. */
  between(a: number, b: number): number {
    const first = this.out[a]
    let h = first
    let n = 0
    do {
      if (this.vert[next(h)] === b) return h
      h = this.twin[prev(h)]
    } while (h !== first && n++ < 100_000)
    return -1
  }

  /** How many folds' edges meet at a vertex. */
  folds(v: number): number {
    const first = this.out[v]
    let n = 0
    let h = first
    do {
      n += this.fold[h]
      h = this.twin[prev(h)]
    } while (h !== first)
    return n
  }

  length(h: number): number {
    const a = this.vert[h] * 3
    const b = this.to(h) * 3
    const p = this.pos
    return Math.hypot(p[a] - p[b], p[a + 1] - p[b + 1], p[a + 2] - p[b + 2])
  }

  /** Twice a triangle's area along its normal, its corner `v` at `at`. */
  cross(f: number, v = -1, at: ArrayLike<number> = ZERO): Vec3 {
    const p = this.pos
    const x = (k: number, c: number) => (this.vert[f * 3 + k] === v ? at[c] : p[this.vert[f * 3 + k] * 3 + c])
    const ux = x(1, 0) - x(0, 0), uy = x(1, 1) - x(0, 1), uz = x(1, 2) - x(0, 2)
    const wx = x(2, 0) - x(0, 0), wy = x(2, 1) - x(0, 1), wz = x(2, 2) - x(0, 2)
    return [uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx]
  }

  /** Whether the vertex the edge starts at can go into the one it ends at,
   *  the mesh a manifold still and its folds as they are; `folded`: the ends
   *  are one place, and it goes whatever folds meet there. */
  collapses(h: number, folded = false): boolean {
    if (this.faces <= 4) return false
    const g = this.twin[h]
    const a = this.vert[h]
    if (this.pin[a] && !folded) return false
    const folds = this.folds(a)
    if (!folded && folds > 0 && (folds !== 2 || !this.fold[h])) return false
    // Not two folds made one.
    if (this.fold[next(h)] && this.fold[prev(h)]) return false
    if (this.fold[next(g)] && this.fold[prev(g)]) return false
    const b = this.vert[g]
    const c = this.vert[prev(h)]
    const d = this.vert[prev(g)]
    if (c === d || this.valence(c) <= 3 || this.valence(d) <= 3) return false
    // The neighbours in common: c and d, and no other.
    const near = this.ring(a, RING).map((x) => this.vert[next(x)])
    let shared = 0
    for (const x of this.ring(b, RING)) if (near.includes(this.vert[next(x)])) shared++
    return shared === 2
  }

  /** The edge h taken away: the vertex it starts at goes into the one it
   *  ends at. `collapses` first. */
  collapse(h: number): void {
    const { vert, twin, out } = this
    const g = twin[h]
    const a = vert[h]
    const b = vert[g]
    if (this.pin[a]) this.pin[b] = 1
    for (const x of this.ring(a, RING)) vert[x] = b
    for (const e of [h, g]) {
      const x = twin[next(e)]
      const y = twin[prev(e)]
      twin[x] = y
      twin[y] = x
      this.fold[x] = this.fold[y] = this.fold[x] | this.fold[y]
      out[vert[x]] = x
      out[vert[y]] = y
    }
    for (const e of [h, g]) {
      const f = 3 * Math.floor(e / 3)
      vert[f] = vert[f + 1] = vert[f + 2] = -1
    }
    out[a] = -1
    this.faces -= 2
  }

  /** Whether the edge can be turned to join the two corners across it. */
  flips(h: number): boolean {
    const g = this.twin[h]
    const c = this.vert[prev(h)]
    const d = this.vert[prev(g)]
    return !this.fold[h] && c !== d && this.valence(this.vert[h]) > 3 && this.valence(this.vert[g]) > 3 && this.between(c, d) < 0
  }

  /** The edge turned; the half-edge from corner to corner back. */
  flip(h: number): number {
    const { vert, twin, out, fold } = this
    const g = twin[h]
    const [a, b, c, d] = [vert[h], vert[g], vert[prev(h)], vert[prev(g)]]
    const bc = twin[next(h)]
    const ca = twin[prev(h)]
    const ad = twin[next(g)]
    const db = twin[prev(g)]
    const f = 3 * Math.floor(h / 3)
    const e = 3 * Math.floor(g / 3)
    const pair = (x: number, y: number) => {
      twin[x] = y
      twin[y] = x
      fold[x] = fold[y]
    }
    vert[f] = a
    vert[f + 1] = d
    vert[f + 2] = c
    vert[e] = b
    vert[e + 1] = c
    vert[e + 2] = d
    pair(f, ad)
    pair(f + 2, ca)
    pair(e, bc)
    pair(e + 2, db)
    fold[e + 1] = 0
    pair(f + 1, e + 1)
    out[a] = f
    out[d] = f + 1
    out[c] = f + 2
    out[b] = e
    return f + 1
  }

  private grow(vertices: number, half: number): void {
    const longer = <T extends Int32Array | Float64Array | Uint8Array>(a: T, n: number): T => {
      if (a.length >= n) return a
      const b = new (a.constructor as new (n: number) => T)(Math.max(n, a.length * 2))
      b.set(a as never)
      return b
    }
    this.vert = longer(this.vert, half)
    this.twin = longer(this.twin, half)
    this.fold = longer(this.fold, half)
    this.pin = longer(this.pin, vertices)
    this.out = longer(this.out, vertices)
    this.pos = longer(this.pos, vertices * 3)
  }

  /** The edge split at `at`: the new vertex. */
  split(h: number, at: ArrayLike<number>): number {
    this.grow(this.vertices + 1, this.half + 6)
    const { vert, twin, out, pos, fold } = this
    const m = this.vertices++
    for (let k = 0; k < 3; k++) pos[m * 3 + k] = at[k]
    const g = twin[h]
    const [b, c, d] = [vert[g], vert[prev(h)], vert[prev(g)]]
    const bc = twin[next(h)]
    const db = twin[prev(g)]
    const f = this.half
    const e = f + 3
    this.half += 6
    const pair = (x: number, y: number) => {
      twin[x] = y
      twin[y] = x
    }
    // a–m–c stays in h's triangle, m–b–c is new; b–a–d's keeps m–a–d, and
    // b–m–d is new.
    vert[next(h)] = m
    vert[g] = m
    vert[f] = m
    vert[f + 1] = b
    vert[f + 2] = c
    vert[e] = b
    vert[e + 1] = m
    vert[e + 2] = d
    pair(f, e)
    pair(f + 1, bc)
    pair(next(h), f + 2)
    pair(e + 1, prev(g))
    pair(e + 2, db)
    fold[f] = fold[e] = fold[h]
    fold[f + 1] = fold[bc]
    fold[e + 2] = fold[db]
    fold[next(h)] = fold[f + 2] = fold[e + 1] = fold[prev(g)] = 0
    out[m] = f
    out[b] = e
    out[c] = f + 2
    out[d] = e + 2
    this.faces += 2
    return m
  }

  /** The mesh without what was taken away, its folds with it, and where
   *  each vertex went (−1 for one that is gone). */
  packed(): { mesh: CoarseMesh; to: Int32Array } {
    const to = new Int32Array(this.vertices).fill(-1)
    const at: number[] = []
    const indices: number[] = []
    const folds: number[] = []
    for (let h = 0; h < this.half; h++) {
      const v = this.vert[h]
      if (v < 0) continue
      if (to[v] < 0) {
        to[v] = at.length / 3
        at.push(this.pos[v * 3], this.pos[v * 3 + 1], this.pos[v * 3 + 2])
      }
      if (this.fold[h]) folds.push(indices.length)
      indices.push(to[v])
    }
    const mesh = new CoarseMesh(at, indices)
    for (const h of folds) mesh.fold[h] = 1
    to.forEach((i, v) => {
      if (i >= 0) mesh.pin[i] = this.pin[v]
    })
    return { mesh, to }
  }
}

const ZERO = [0, 0, 0]
const RING: number[] = []

export const next = (h: number) => (h % 3 === 2 ? h - 2 : h + 1)
export const prev = (h: number) => (h % 3 === 0 ? h + 2 : h - 1)
