// SPDX-License-Identifier: AGPL-3.0-only
// A made-up part for the tests of Refit body: a block with a drafted wall, a
// boss with a bore through it, two holes of one size, a cone and rounds —
// each face told by numbers, so that a second one made with other numbers is
// the "as made" part the scan is meshed from. Built of half-spaces and
// cylinders, with nothing of what refits it.

import { mulberry32 } from '../../../src/core/fit/ransac'
import { NominalSurface } from '../../../src/core/deviation/surface'
import type { Vec3 } from '../../../src/core/types'
import { add, addScaled, cross, dot, len, normalize, scale, sub } from '../../../src/core/vec'
import { gaussian } from '../../../tests/helpers'
import type { ReKernel, Shape } from '../core/kernel'
import type { Surf } from '../core/refitSurfaces'

export const DEG = Math.PI / 180
type Plane = Extract<Surf, { kind: 'plane' }>
type Tube = Extract<Surf, { kind: 'cylinder' }>
type Cone = Extract<Surf, { kind: 'cone' }>

export interface PartSpec {
  /** The block's sides, by name. */
  walls: Record<'floor' | 'roof' | 'left' | 'right' | 'front' | 'back', Plane>
  boss: Tube
  crown: Plane
  bore: Tube
  holes: Tube[]
  cone: Cone
  coneTop: Plane
  /** The four upright edges' round, the boss's foot's, the crown's rim's. */
  rounds: { upright: number; foot: number; rim: number }
}

export const turned = (v: Vec3, about: Vec3, deg: number): Vec3 => {
  const k = normalize(about)!
  const [c, s] = [Math.cos(deg * DEG), Math.sin(deg * DEG)]
  return add(add(scale(v, c), scale(cross(k, v), s)), scale(k, dot(k, v) * (1 - c)))
}

/** The part as drawn: 80 × 50 × 20, its back wall drafted by 3°. */
export function drawn(): PartSpec {
  const up: Vec3 = [0, 0, 1]
  const plane = (at: Vec3, dir: Vec3): Plane => ({ kind: 'plane', at, dir })
  return {
    walls: {
      floor: plane([40, 25, 0], [0, 0, -1]),
      roof: plane([40, 25, 20], up),
      left: plane([0, 25, 10], [-1, 0, 0]),
      right: plane([80, 25, 10], [1, 0, 0]),
      front: plane([40, 0, 10], [0, -1, 0]),
      back: plane([40, 50, 0], turned([0, 1, 0], [1, 0, 0], 3)),
    },
    boss: { kind: 'cylinder', at: [25, 25, 24], dir: up, r: 10 },
    crown: plane([25, 25, 32], up),
    bore: { kind: 'cylinder', at: [25, 25, 16], dir: up, r: 5 },
    holes: [{ kind: 'cylinder', at: [62, 12, 10], dir: up, r: 3 }, { kind: 'cylinder', at: [62, 38, 10], dir: up, r: 3 }],
    cone: { kind: 'cone', at: [62, 25, 20], dir: [0, 0, -1], r: 6, half: Math.atan(2 / 8) },
    coneTop: plane([62, 25, 28], up),
    rounds: { upright: 4, foot: 1.5, rim: 1 },
  }
}

/** Moved by `by` and turned by `deg` about `about`, where it is told. */
export const shifted = <T extends { at: Vec3; dir: Vec3 }>(x: T, by: Vec3, about: Vec3 = [1, 0, 0], deg = 0): T => ({ ...x, at: add(x.at, by), dir: turned(x.dir, about, deg) })

/** The part as it was made: every face off by 0.1 to 1 mm, the roof turned
 *  0.6°, the front wall 1°, the back wall's draft 0.7° more. The boss and its
 *  bore are off together, on one axis still; the holes are of one size. */
export function asMade(s: PartSpec = drawn()): PartSpec {
  const w = s.walls
  return {
    ...s,
    walls: {
      floor: shifted(w.floor, [0, 0, -0.2]),
      roof: shifted(w.roof, [0, 0, 0.5], [1, 0, 0], 0.6),
      left: shifted(w.left, [-0.3, 0, 0]),
      right: shifted(w.right, [1, 0, 0]),
      front: shifted(w.front, [0, 0.4, 0], [0, 0, 1], 1),
      back: shifted(w.back, [0, 0.3, 0], [1, 0, 0], 0.7),
    },
    boss: { ...shifted(s.boss, [0.4, -0.3, 0]), r: s.boss.r + 0.2 },
    crown: shifted(s.crown, [0, 0, -0.35]),
    bore: { ...shifted(s.bore, [0.4, -0.3, 0]), r: s.bore.r + 0.1 },
    holes: s.holes.map((h) => ({ ...shifted(h, [0.25, 0.1, 0]), r: h.r + 0.15 })),
    cone: { ...shifted(s.cone, [-0.2, 0.2, 0]), half: s.cone.half + 0.5 * DEG, r: s.cone.r + 0.1 },
    coneTop: shifted(s.coneTop, [0, 0, 0.4]),
  }
}

/** Every face of the part but its rounds, by name. */
export const facesOf = (s: PartSpec): Record<string, Surf> => ({ ...s.walls, boss: s.boss, crown: s.crown, bore: s.bore, hole1: s.holes[0], hole2: s.holes[1], cone: s.cone, coneTop: s.coneTop })

/** The part made of its numbers. */
export function madeOf(k: ReKernel, s: PartSpec): Shape {
  let body = k.box([-40, -40, -40], [120, 90, 60])
  const step = (next: Shape, ...old: Shape[]) => {
    k.release(body, ...old)
    body = next
  }
  const cutAt = (from: Shape, p: Plane): Shape => {
    const half = k.halfSpace(p.at, p.dir)
    const cut = k.cut(from, half)
    k.release(half, from)
    return cut
  }
  for (const w of Object.values(s.walls)) body = cutAt(body, w)
  const bar = (t: Tube, from: number, to: number): Shape => {
    const disc = k.face({ outer: [{ kind: 'circle', center: t.at, normal: t.dir, radius: t.r }], holes: [] })
    const made = k.extrude(disc, t.dir, from, to)
    k.release(disc)
    return made
  }
  const boss = cutAt(bar(s.boss, -10, 60), s.crown)
  step(k.fuse(body, boss), boss)
  // The cone upside down: opening down into the block.
  const t = Math.tan(s.cone.half)
  const u = normalize(cross(s.cone.dir, [1, 0, 0]))!
  const place = (h: number, r: number) => addScaled(addScaled(s.cone.at, s.cone.dir, h), u, r)
  const [lo, hi] = [-(s.cone.r - 0.5) / t, 6]
  const outline = [place(lo, 0), place(lo, s.cone.r + lo * t), place(hi, s.cone.r + hi * t), place(hi, 0)]
  const flat = k.face({ outer: outline.map((a, i) => ({ kind: 'line', a, b: outline[(i + 1) % 4] })), holes: [] })
  const cone = cutAt(k.revolve(flat, s.cone.at, s.cone.dir, 2 * Math.PI), s.coneTop)
  k.release(flat)
  step(k.fuse(body, cone), cone)
  for (const h of [s.bore, ...s.holes]) {
    const drill = bar(h, -60, 60)
    step(k.cut(body, drill), drill)
  }
  const round = (radius: number, which: (mid: Vec3, line: readonly Vec3[]) => boolean) => {
    if (!(radius > 0)) return
    const picks = k.edges(body, 0.05).filter((e) => {
      const line = Array.from({ length: e.polyline.length / 3 }, (_, i): Vec3 => [e.polyline[3 * i], e.polyline[3 * i + 1], e.polyline[3 * i + 2]])
      return line.length > 1 && which(line.length === 2 ? scale(add(line[0], line[1]), 0.5) : line[line.length >> 1], line)
    })
    const { shape } = k.filletTracked(body, picks.map((e) => e.hash), radius)
    step(shape)
  }
  const { roof, left, right, front, back } = s.walls
  const on = (p: Plane, q: Vec3) => Math.abs(dot(sub(q, p.at), p.dir)) < 0.01
  round(s.rounds.upright, (m) => [left, right].some((p) => on(p, m)) && [front, back].some((p) => on(p, m)))
  const besideBoss = (m: Vec3) => {
    const w = sub(m, s.boss.at)
    return Math.abs(len(addScaled(w, s.boss.dir, -dot(w, s.boss.dir))) - s.boss.r) < 0.05
  }
  round(s.rounds.foot, (m, line) => line.every((q) => on(roof, q)) && besideBoss(m))
  round(s.rounds.rim, (m, line) => line.every((q) => on(s.crown, q)) && besideBoss(m))
  return body
}

export interface ScanOf { edge?: number; noise?: number; seed?: number; /** Triangles left out, by their middle. */ without?: (at: Vec3) => boolean }

/** A body meshed as a scanner would: even triangles about `edge` long, every
 *  point off the skin by a bell of `noise`. */
export function meshOf(k: ReKernel, body: Shape, { edge = 1, noise = 0.02, seed = 7, without }: ScanOf = {}): { positions: Float32Array; indices: Uint32Array } {
  const mesh = k.mesh(body, 0.005, 0.2)
  const points: Vec3[] = []
  const by = new Map<string, number>()
  const at = (p: Vec3): number => {
    const key = p.map((x) => Math.round(x * 1e4)).join(' ')
    const had = by.get(key)
    if (had !== undefined) return had
    by.set(key, points.length)
    points.push(p)
    return points.length - 1
  }
  let tris: [number, number, number][] = []
  for (let i = 0; i < mesh.indices.length; i += 3) {
    const [a, b, c] = [0, 1, 2].map((n) => {
      const v = mesh.indices[i + n] * 3
      return at([mesh.positions[v], mesh.positions[v + 1], mesh.positions[v + 2]])
    })
    if (a !== b && b !== c && a !== c) tris.push([a, b, c])
  }
  // Every side longer than `edge` halved, in both its triangles, till none is.
  for (let round = 0; round < 12; round++) {
    const halves = new Map<number, number>()
    const half = (a: number, b: number): number => {
      const key = Math.min(a, b) * 2 ** 26 + Math.max(a, b)
      const had = halves.get(key)
      if (had !== undefined) return had
      const long = len(sub(points[a], points[b])) > edge * 1.4
      const m = long ? points.push(scale(add(points[a], points[b]), 0.5)) - 1 : -1
      halves.set(key, m)
      return m
    }
    const next: [number, number, number][] = []
    for (const [a, b, c] of tris) {
      const [ab, bc, ca] = [half(a, b), half(b, c), half(c, a)]
      const n = [ab, bc, ca].filter((x) => x >= 0).length
      if (n === 0) next.push([a, b, c])
      else if (n === 3) next.push([a, ab, ca], [ab, b, bc], [ca, bc, c], [ab, bc, ca])
      else if (n === 1) {
        if (ab >= 0) next.push([a, ab, c], [ab, b, c])
        else if (bc >= 0) next.push([b, bc, a], [bc, c, a])
        else next.push([c, ca, b], [ca, a, b])
      } else if (ab < 0) next.push([c, ca, bc], [ca, a, bc], [a, b, bc])
      else if (bc < 0) next.push([a, ab, ca], [ab, b, ca], [b, c, ca])
      else next.push([b, bc, ab], [bc, c, ab], [c, a, ab])
    }
    const more = next.length > tris.length
    tris = next
    if (!more) break
  }
  const normals = points.map((): Vec3 => [0, 0, 0])
  for (const t of tris) {
    const n = cross(sub(points[t[1]], points[t[0]]), sub(points[t[2]], points[t[0]]))
    for (const v of t) normals[v] = add(normals[v], n)
  }
  const rand = mulberry32(seed)
  const positions = new Float32Array(points.length * 3)
  points.forEach((p, i) => positions.set(addScaled(p, normalize(normals[i]) ?? [0, 0, 0], noise * gaussian(rand)), i * 3))
  const kept = without ? tris.filter((t) => !without(scale(add(add(points[t[0]], points[t[1]]), points[t[2]]), 1 / 3))) : tris
  return { positions, indices: Uint32Array.from(kept.flat()) }
}

export const scanOf = (k: ReKernel, body: Shape, how: ScanOf = {}): NominalSurface => {
  const { positions, indices } = meshOf(k, body, how)
  return new NominalSurface(positions, indices)
}
