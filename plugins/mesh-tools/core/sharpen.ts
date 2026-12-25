// SPDX-License-Identifier: AGPL-3.0-only
// Sharpen: an edge the scanner rounded over made sharp, by carrying the
// surfaces on either side of it on until they meet.
//
// The two sides are named by a region on each. A quadric — a plane, a bore,
// a cone, a ball — is fitted to either (fillHoles' fitQuadric), and the
// material between them says whether the edge stands out or lies in a
// corner. The rounding is the band where the mesh stands off both. Half way
// across it, where a point is as far from the one surface as from the
// other, the mesh's edges are split (core/splitAtZero); the vertices on that
// line are put where the two surfaces meet, and those on either side of it
// onto their own surface. A point that already lies on its surface, within
// three times the scan's scatter off it, stays as scanned.
// i18n-ok-file: an agent's command reaches this — its refusals are English.

import type { Vec3 } from '../../../src/core/types'
import { cross, dot, sub } from '../../../src/core/vec'
import { buildAdjacency } from '../../../src/core/geometry/adjacency'
import { compactEdit, type EditedMesh } from './edit'
import { fitQuadric, type QuadricFit } from './fillHoles'
import { vertexNormals } from './smooth'
import { splitAtZero } from './splitAtZero'

export interface SharpenReport {
  /** The new edge's length and its two ends or, `closed`, any point of it. */
  length: number
  closed: boolean
  ends: Vec3[]
  /** The angle the material is turned through at it, degrees, and whether
   *  it stands out (a corner of the part) or lies in. */
  turnDeg: number
  convex: boolean
  /** How far the rounding stood off the edge, mm, at the most. */
  stood: number
  /** The scatter of each side about the surface fitted to it, mm. */
  scatter: [number, number]
  /** Points put on a surface or on the edge, and the furthest any went. */
  moved: number
  maxMove: number
}

/** Points a side is fitted to at the most, spread evenly over it. */
const FIT_POINTS = 4000
/** Fewer than this say nothing of a surface. */
const FIT_LEAST = 12
/** Two surfaces that meet nearer to flat than this have no edge to find. */
const LEAST_TURN = Math.sin((5 * Math.PI) / 180)
/** The band reaches this many times as far off the surfaces as the rounding
 *  stands off them half way across it: past the tangent line of a round of
 *  any turn from thirty degrees to a hundred and fifty. */
const REACH = 8
/** Passes the band's points are evened out in where one has turned over. */
const EVEN_PASSES = 40
/** Passes the points of those still turned over are put back in, a ring more
 *  each time it takes. */
const LEAVE_PASSES = 6

export function sharpenEdge(
  positions: Float32Array,
  indices: Uint32Array,
  vertexCount: number,
  settings: { a: Uint32Array; b: Uint32Array; reach?: number },
): EditedMesh & { report: SharpenReport; changed: Uint32Array } {
  const normals = new Float32Array(vertexCount * 3)
  vertexNormals(positions, indices, normals)
  const at = (p: ArrayLike<number>, v: number): Vec3 => [p[v * 3], p[v * 3 + 1], p[v * 3 + 2]]
  const A = sideOf(positions, normals, settings.a, 'a')
  const B = sideOf(positions, normals, settings.b, 'b')

  // ---- which way it turns ----------------------------------------------------------
  const middle = (side: Side, points: number[]) => {
    const d = points.map((v) => side.read(at(positions, v))?.off ?? NaN).filter(Number.isFinite).sort((p, q) => p - q)
    return d.length > 0 ? d[Math.floor(d.length / 2)] : NaN
  }
  const bOfA = middle(B, A.sample)
  const aOfB = middle(A, B.sample)
  if (!(bOfA * aOfB > 0)) throw new Error('The two regions do not meet in an edge: name one on each side of it, on the surfaces themselves, clear of the rounding.')
  const convex = bOfA < 0

  // ---- the band --------------------------------------------------------------------
  const offA = new Float64Array(vertexCount).fill(NaN)
  const offB = new Float64Array(vertexCount).fill(NaN)
  const value = new Float64Array(vertexCount).fill(NaN)
  const fits = new Uint8Array(vertexCount)
  for (let v = 0; v < vertexCount; v++) {
    const p = at(positions, v)
    const a = A.read(p)
    const b = B.read(p)
    if (!a || !b) continue
    offA[v] = a.off
    offB[v] = b.off
    value[v] = convex ? a.off - b.off : b.off - a.off
    // On a rounding the surface faces somewhere between its two sides, and
    // not along the edge: that is another face, at the edge's end.
    const n = at(normals, v)
    const c = dot(a.normal, b.normal)
    const s = 1 - c * c
    if (s < LEAST_TURN * LEAST_TURN) continue
    const na = (dot(n, a.normal) - c * dot(n, b.normal)) / s
    const nb = (dot(n, b.normal) - c * dot(n, a.normal)) / s
    const along = dot(n, cross(a.normal, b.normal)) / Math.sqrt(s)
    if (na > -0.3 && nb > -0.3 && Math.abs(along) < 0.5) fits[v] = 1
  }
  const standing = (v: number) => Math.max(Math.abs(offA[v]), Math.abs(offB[v]))
  const crossing: number[] = []
  for (let t = 0; t < indices.length; t += 3) {
    for (let k = 0; k < 3; k++) {
      const a = indices[t + k]
      const b = indices[t + ((k + 1) % 3)]
      if (fits[a] && fits[b] && value[a] > 0 !== value[b] > 0) crossing.push(Math.min(standing(a), standing(b)))
    }
  }
  if (crossing.length === 0) throw new Error('There is no rounded edge between the two regions: no part of the mesh turns from the one to the other.')
  crossing.sort((p, q) => p - q)
  const scatter = Math.max(A.rms, B.rms)
  const edge = meanEdge(positions, indices, crossing.length)
  const near = settings.reach ?? REACH * Math.max(crossing[Math.floor(crossing.length / 10)], scatter, edge / 4)
  const inBand = (v: number) => fits[v] === 1 && standing(v) <= near

  const split = splitAtZero(positions, indices, vertexCount, value, (a, b) => inBand(a) && inBand(b))
  const total = split.positions.length / 3
  const { offsets, list } = buildAdjacency(split.indices, total)
  // From the line outwards, over every point that stands off its surface.
  const still = 3 * scatter
  const move = new Uint8Array(total)
  const queue: number[] = []
  for (let v = 0; v < total; v++) if (split.online[v]) queue.push(v), (move[v] = 2)
  if (queue.length === 0) throw new Error(`No part of the mesh within ${round3(near)} mm of both surfaces turns from the one to the other — give reach, how far the rounding stands off the edge.`) // units-ok: an agent's answer, in mm
  for (let i = 0; i < queue.length; i++) {
    const v = queue[i]
    for (let k = offsets[v]; k < offsets[v + 1]; k++) {
      const w = list[k]
      if (move[w] || w >= vertexCount || !inBand(w)) continue
      if (Math.abs(value[w] > 0 ? offA[w] : offB[w]) <= still) continue
      move[w] = 1
      queue.push(w)
    }
  }

  // ---- onto the surfaces, and onto the edge ----------------------------------------
  const out = Float64Array.from(split.positions)
  const put = (v: number, p: Vec3) => {
    out[v * 3] = p[0]
    out[v * 3 + 1] = p[1]
    out[v * 3 + 2] = p[2]
  }
  const own = (v: number) => (value[v] > 0 ? A : B)
  let stood = 0
  let turn = 0
  for (const v of queue) {
    const p = at(split.positions, v)
    if (move[v] === 2) {
      const met = meet(A, B, p)
      if (!met) throw new Error('The two surfaces do not meet where the edge is — name regions nearer to it.')
      stood = Math.max(stood, Math.hypot(met.p[0] - p[0], met.p[1] - p[1], met.p[2] - p[2]))
      turn = Math.max(turn, met.turn)
      put(v, met.p)
    } else {
      const hit = own(v).read(p)
      if (hit) put(v, hit.foot)
    }
  }

  // ---- no triangle turned over ------------------------------------------------------
  const moving = () => {
    const of: number[] = []
    for (let t = 0; t < split.indices.length; t += 3) {
      if (move[split.indices[t]] || move[split.indices[t + 1]] || move[split.indices[t + 2]]) of.push(t)
    }
    return of
  }
  let touched = moving()
  const turnedOver = (t: number): boolean => {
    const [a, b, c] = [0, 1, 2].map((k) => split.indices[t + k])
    // One as scanned is not turned over, whichever face it is on.
    if ([a, b, c].every((v) => [0, 1, 2].every((k) => out[v * 3 + k] === split.positions[v * 3 + k]))) return false
    const n = cross(sub(at(out, b), at(out, a)), sub(at(out, c), at(out, a)))
    const m: Vec3 = [(out[a * 3] + out[b * 3] + out[c * 3]) / 3, (out[a * 3 + 1] + out[b * 3 + 1] + out[c * 3 + 1]) / 3, (out[a * 3 + 2] + out[b * 3 + 2] + out[c * 3 + 2]) / 3]
    const side = [a, b, c].find((v) => move[v] !== 2 && v < vertexCount)
    const hit = side === undefined ? null : own(side).read(m)
    return hit !== null && dot(n, hit.normal) <= 0
  }
  let folded = touched.filter(turnedOver)
  for (let pass = 0; pass < EVEN_PASSES && folded.length > 0; pass++) {
    const here = new Set<number>()
    for (const t of folded) {
      for (let k = 0; k < 3; k++) {
        const v = split.indices[t + k]
        here.add(v)
        for (let i = offsets[v]; i < offsets[v + 1]; i++) here.add(list[i])
      }
    }
    for (const v of here) {
      // A point as scanned beside the band may have to give way too; one of
      // the edge goes along it.
      if (move[v] === 0) {
        if (v >= vertexCount || !inBand(v)) continue
        move[v] = 1
        queue.push(v)
      }
      const round: number[] = []
      for (let i = offsets[v]; i < offsets[v + 1]; i++) if (move[v] === 1 || split.online[list[i]]) round.push(list[i])
      if (round.length === 0) continue
      const m: Vec3 = [0, 0, 0]
      for (const w of round) for (let k = 0; k < 3; k++) m[k] += out[w * 3 + k] / round.length
      const to = move[v] === 2 ? meet(A, B, m)?.p : own(v).read(m)?.foot
      if (to) put(v, to)
    }
    touched = moving()
    folded = touched.filter(turnedOver)
  }
  // At an end of the edge, in a corner of the part, there may be no way to lay
  // them flat: there the rounding is left as it was.
  const stays = new Set<number>()
  for (let pass = 0; pass < LEAVE_PASSES && folded.length > 0; pass++) {
    for (const t of folded) for (let k = 0; k < 3; k++) stays.add(split.indices[t + k])
    for (const v of stays) put(v, at(split.positions, v))
    folded = touched.filter(turnedOver)
  }
  if (stays.size > 0.1 * queue.length) folded.push(...stays)
  if (folded.length > 0) throw new Error(`Carried on, the two surfaces fold the band's triangles over — smooth the band first (mesh.smooth), or give reach, how far off both surfaces the rounding stands.`)

  // ---- the edge as it lies ----------------------------------------------------------
  const { length, ends, closed } = edgeOf(out, split.indices, split.online, (v) => value[v] > 0, vertexCount)
  let moved = 0
  let maxMove = 0
  for (const v of queue) {
    const d = Math.hypot(out[v * 3] - split.positions[v * 3], out[v * 3 + 1] - split.positions[v * 3 + 1], out[v * 3 + 2] - split.positions[v * 3 + 2])
    if (d > 0) moved++
    maxMove = Math.max(maxMove, d)
  }
  const edited = compactEdit(Float32Array.from(out), split.indices, vertexCount)
  return {
    ...edited,
    report: { length, closed, ends, turnDeg: turn, convex, stood, scatter: [A.rms, B.rms], moved, maxMove },
    changed: Uint32Array.from(touched, (t) => t / 3),
  }
}

interface Side {
  sample: number[]
  rms: number
  /** How far off the surface a point is, out of the material positive, its
   *  foot there and the surface's outward normal at it. */
  read(p: Vec3): { off: number; foot: Vec3; normal: Vec3 } | null
}

function sideOf(positions: Float32Array, normals: Float32Array, region: Uint32Array, name: string): Side {
  if (region.length < FIT_LEAST) throw new Error(`Region ${name} holds ${region.length} points; a surface needs ${FIT_LEAST} at least.`)
  const every = Math.max(1, region.length / FIT_POINTS)
  const sample: number[] = []
  for (let i = 0; i < region.length; i += every) sample.push(region[Math.floor(i)])
  const facing = (f: QuadricFit) =>
    sample.reduce((sum, v) => {
      const hit = f.project([positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2]])
      return hit ? sum + hit.normal[0] * normals[v * 3] + hit.normal[1] * normals[v * 3 + 1] + hit.normal[2] * normals[v * 3 + 2] : sum
    }, 0) / sample.length
  let fit = fitQuadric(positions, sample)
  let agree = fit ? facing(fit) : 0
  // Nearest to a flat face's scatter is a pair of planes, one on either side
  // of it: its normals turn from point to point, and the face is a plane.
  if (fit && Math.abs(agree) < 0.8) {
    fit = fitQuadric(positions, sample, true)
    agree = fit ? facing(fit) : 0
  }
  if (!fit || !Number.isFinite(fit.rms)) throw new Error(`No flat or evenly curved surface lies on region ${name} — take less of it.`)
  if (Math.abs(agree) < 0.5) throw new Error(`Region ${name} faces both ways: it holds more than one face.`)
  const way = agree > 0 ? 1 : -1
  return {
    sample,
    rms: fit.rms,
    read(p) {
      const hit = fit.project(p)
      if (!hit) return null
      const normal: Vec3 = [way * hit.normal[0], way * hit.normal[1], way * hit.normal[2]]
      return { foot: hit.foot, normal, off: dot(sub(p, hit.foot), normal) }
    },
  }
}

/** Where the two surfaces meet nearest to a point, and the angle they turn
 *  through there, degrees. */
function meet(A: Side, B: Side, from: Vec3): { p: Vec3; turn: number } | null {
  let p = from
  for (let i = 0; i < 40; i++) {
    const a = A.read(p)
    const b = B.read(p)
    if (!a || !b) return null
    const c = dot(a.normal, b.normal)
    const s = 1 - c * c
    if (s < LEAST_TURN * LEAST_TURN) return null
    if (Math.abs(a.off) + Math.abs(b.off) < 1e-9) return { p, turn: (Math.acos(Math.max(-1, Math.min(1, c))) * 180) / Math.PI }
    const x = (a.off - c * b.off) / s
    const y = (b.off - c * a.off) / s
    p = [p[0] - x * a.normal[0] - y * b.normal[0], p[1] - x * a.normal[1] - y * b.normal[1], p[2] - x * a.normal[2] - y * b.normal[2]]
  }
  return null
}

/** The line the mesh's edges between the two sides run in: its length, and
 *  where it ends. */
function edgeOf(p: Float64Array, indices: Uint32Array, online: Uint8Array, onA: (v: number) => boolean, vertexCount: number): { length: number; ends: Vec3[]; closed: boolean } {
  const total = online.length
  const sides = new Map<number, number>()
  for (let t = 0; t < indices.length; t += 3) {
    for (let k = 0; k < 3; k++) {
      const [a, b, c] = [indices[t + k], indices[t + ((k + 1) % 3)], indices[t + ((k + 2) % 3)]]
      if (!online[a] || !online[b] || online[c] || c >= vertexCount) continue
      const key = Math.min(a, b) * total + Math.max(a, b)
      sides.set(key, (sides.get(key) ?? 0) | (onA(c) ? 1 : 2))
    }
  }
  let length = 0
  const met = new Map<number, number>()
  for (const [key, both] of sides) {
    if (both !== 3) continue
    const a = Math.floor(key / total)
    const b = key % total
    length += Math.hypot(p[a * 3] - p[b * 3], p[a * 3 + 1] - p[b * 3 + 1], p[a * 3 + 2] - p[b * 3 + 2])
    for (const v of [a, b]) met.set(v, (met.get(v) ?? 0) + 1)
  }
  const ends = [...met].filter(([, n]) => n === 1).map(([v]): Vec3 => [p[v * 3], p[v * 3 + 1], p[v * 3 + 2]])
  const closed = ends.length === 0 && met.size > 0
  const first = [...met.keys()][0]
  return { length, closed, ends: closed ? [[p[first * 3], p[first * 3 + 1], p[first * 3 + 2]]] : ends }
}

function meanEdge(positions: Float32Array, indices: Uint32Array, least: number): number {
  let sum = 0
  let n = 0
  const step = Math.max(1, Math.floor(indices.length / 3 / Math.max(2000, least))) * 3
  for (let t = 0; t + 2 < indices.length; t += step) {
    const a = indices[t] * 3
    const b = indices[t + 1] * 3
    sum += Math.hypot(positions[a] - positions[b], positions[a + 1] - positions[b + 1], positions[a + 2] - positions[b + 2])
    n++
  }
  return n > 0 ? sum / n : 0
}

const round3 = (v: number) => Math.round(v * 1000) / 1000
