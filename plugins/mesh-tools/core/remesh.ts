// SPDX-License-Identifier: AGPL-3.0-only
// Remesh: the surface on even triangles of a size given, its sharp edges and
// its rims kept — what a smoothing, a flattening or a simulation wants in
// place of a scan's crowded patches or a CAD export's long slivers.
//
// The way of Botsch and Kobbelt ("A remeshing approach to multiresolution
// modeling", 2004), written from the paper: every edge longer than 4/3 of the
// size is split at its middle, every one shorter than 4/5 of it closed up,
// edges are turned where that brings the number of triangles round their
// points nearer to six, and each point is moved towards the middle of its
// neighbours along the surface and set back down on the mesh it began as.
// Eight rounds of that settle it.
//
// A sharp edge — two triangles meeting at more than the angle given — and a
// rim are followed: a point on one moves along it only and is closed up only
// with the next one on it, and where such edges meet or turn a corner the
// point stays where it is.
// i18n-ok-file: an agent's command reaches this — its refusals are English.

import type { Words } from '../../../src/i18n'
import type { Vec3 } from '../../../src/core/types'
import { cross, dot, len, sub } from '../../../src/core/vec'
import { emptyHit, NominalSurface } from '../../../src/core/deviation/surface'
import type { EditedMesh } from './edit'

export interface RemeshReport {
  trianglesBefore: number
  triangles: number
  /** The edges as they are now, mm. */
  meanEdge: number
  shortest: number
  longest: number
  /** Sharp edges and rims followed, their length, mm. */
  kept: number
  /** The furthest the new triangles' middles stand off the old surface, mm. */
  maxOff: number
}

const ROUNDS = 8
/** More triangles than this and the size is refused as too small. */
const MOST_TRIANGLES = 4_000_000
/** A sharp line that turns by more than this at a point has a corner there. */
const CORNER_COS = Math.cos((40 * Math.PI) / 180)
/** A run of sharp edges shorter than this many sizes is the scan's noise. */
const LEAST_RUN = 4
const KEY = 2 ** 26

export function remeshMesh(
  positions: Float32Array,
  indices: Uint32Array,
  vertexCount: number,
  settings: { size: number; sharpDeg: number | null },
  progress?: (text: Words) => void,
): EditedMesh & { report: RemeshReport } {
  const { size, sharpDeg } = settings
  if (!(size > 0)) throw new Error('The size must be more than zero.')
  let area = 0
  for (let t = 0; t < indices.length; t += 3) {
    const [a, b, c] = [indices[t], indices[t + 1], indices[t + 2]].map((v): Vec3 => [positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2]])
    area += len(cross(sub(b, a), sub(c, a))) / 2
  }
  const wanted = area / ((Math.sqrt(3) / 4) * size * size)
  if (wanted > MOST_TRIANGLES) {
    throw new Error(`Triangles of that size would number about ${Math.round(wanted / 1e6)} million — ${Number(Math.sqrt(area / MOST_TRIANGLES / (Math.sqrt(3) / 4)).toPrecision(2))} mm is the smallest this mesh takes.`) // units-ok: an agent's answer, in mm
  }

  const ground = new NominalSurface(positions.slice(0, vertexCount * 3), indices.slice())
  const p: number[] = Array.from(positions.subarray(0, vertexCount * 3))
  const tri: number[] = Array.from(indices)
  const round: (number[] | null)[] = Array.from({ length: vertexCount }, () => [])
  for (let t = 0; t < tri.length / 3; t++) for (let k = 0; k < 3; k++) round[tri[t * 3 + k]]!.push(t)
  const at = (v: number): Vec3 => [p[v * 3], p[v * 3 + 1], p[v * 3 + 2]]
  const far = (a: number, b: number) => Math.hypot(p[a * 3] - p[b * 3], p[a * 3 + 1] - p[b * 3 + 1], p[a * 3 + 2] - p[b * 3 + 2])
  const normal = (a: Vec3, b: Vec3, c: Vec3) => cross(sub(b, a), sub(c, a))
  const triNormal = (t: number) => normal(at(tri[t * 3]), at(tri[t * 3 + 1]), at(tri[t * 3 + 2]))
  const has = (t: number, v: number) => tri[t * 3] === v || tri[t * 3 + 1] === v || tri[t * 3 + 2] === v
  const across = (a: number, b: number) => round[a]!.filter((t) => has(t, b))
  const third = (t: number, a: number, b: number) => tri[t * 3] + tri[t * 3 + 1] + tri[t * 3 + 2] - a - b
  const key = (a: number, b: number) => (a < b ? a * KEY + b : b * KEY + a)
  const edges = function* (): Generator<[number, number]> {
    for (let v = 0; v < round.length; v++) {
      if (!round[v]) continue
      for (const t of [...round[v]!]) {
        for (let k = 0; k < 3; k++) {
          // Read as it stands: the round may have changed since the list was made.
          const a = tri[t * 3 + k]
          const b = tri[t * 3 + ((k + 1) % 3)]
          if (a < 0 || (a !== v && b !== v)) continue
          const w = a === v ? b : a
          if (w > v || !round[w]) if (round[w]) yield [v, w]
        }
      }
    }
  }

  // ---- the lines to follow ----------------------------------------------------------
  const lines = new Map<number, [number, number]>()
  const sharp = sharpDeg === null ? -2 : Math.cos((sharpDeg * Math.PI) / 180)
  const rim = new Set<number>()
  for (const [a, b] of edges()) {
    const ts = across(a, b)
    if (ts.length > 2) throw new Error('The mesh has edges with more than two triangles on them — mesh.repair mends them first.')
    if (ts.length === 1) {
      lines.set(key(a, b), [a, b])
      rim.add(key(a, b))
      continue
    }
    const n = triNormal(ts[0])
    const m = triNormal(ts[1])
    if (dot(n, m) < sharp * len(n) * len(m)) lines.set(key(a, b), [a, b])
  }
  dropShortRuns(lines, rim, far, LEAST_RUN * size)
  const onLine = new Map<number, number[]>()
  const link = (a: number, b: number) => {
    onLine.set(a, [...(onLine.get(a) ?? []), b])
    onLine.set(b, [...(onLine.get(b) ?? []), a])
  }
  for (const [a, b] of lines.values()) link(a, b)
  const fixed = new Set<number>()
  for (const [v, to] of onLine) {
    if (to.length !== 2) {
      fixed.add(v)
      continue
    }
    const [a, b] = to.map((w) => sub(at(w), at(v)))
    if (-dot(a, b) < CORNER_COS * len(a) * len(b)) fixed.add(v)
  }
  // A point where two sheets touch cannot be closed up into either.
  for (let v = 0; v < vertexCount; v++) if (round[v]!.length > 0 && fans(round[v]!, tri, v) > 1) fixed.add(v)
  const follow = segmentGrid([...lines.values()].map(([a, b]) => [at(a), at(b)]), size)
  const kept = [...lines.values()].reduce((sum, [a, b]) => sum + far(a, b), 0)

  // ---- the rounds -------------------------------------------------------------------
  const long = (4 / 3) * size
  const short = (4 / 5) * size
  const unlink = (a: number, b: number) => {
    onLine.set(a, onLine.get(a)!.filter((w) => w !== b))
    onLine.set(b, onLine.get(b)!.filter((w) => w !== a))
  }

  const splitLong = () => {
    // An edge is halved at most each pass; the passes go on until none is long.
    for (let again = true; again; ) {
      again = false
      for (const [a, b] of edges()) {
        if (far(a, b) <= long) continue
        const ts = across(a, b)
        if (ts.length === 0) continue
        again = true
        const m = p.length / 3
        for (let k = 0; k < 3; k++) p.push((p[a * 3 + k] + p[b * 3 + k]) / 2)
        round.push([])
        for (const t of ts) {
          const made = tri.length / 3
          for (let k = 0; k < 3; k++) tri.push(tri[t * 3 + k] === a ? m : tri[t * 3 + k])
          for (let k = 0; k < 3; k++) if (tri[t * 3 + k] === b) tri[t * 3 + k] = m
          const c = third(t, a, m)
          round[b] = round[b]!.filter((x) => x !== t)
          round[b]!.push(made)
          round[c]!.push(made)
          round[m]!.push(t, made)
        }
        const k = key(a, b)
        if (lines.delete(k)) {
          lines.set(key(a, m), [a, m])
          lines.set(key(m, b), [m, b])
          unlink(a, b)
          link(a, m)
          link(m, b)
        }
        if (p.length / 3 > MOST_TRIANGLES) throw new Error('The mesh would grow past what can be held — give a larger size.')
      }
    }
  }

  /** Whether a triangle on `v`, but for those also on `other`, would turn or
   *  flatten with `v` at `to`. */
  const turns = (v: number, to: Vec3, other = -1): boolean => {
    for (const t of round[v]!) {
      if (other >= 0 && has(t, other)) continue
      const old = triNormal(t)
      const c = [0, 1, 2].map((k) => (tri[t * 3 + k] === v ? to : at(tri[t * 3 + k])))
      const now = normal(c[0], c[1], c[2])
      const l = len(now)
      if (!(l > 1e-3 * size * 1e-3 * size) || dot(old, now) < 0.5 * len(old) * l) return true
    }
    return false
  }

  const closeShort = () => {
    for (const [x, y] of edges()) {
      if (!round[x] || !round[y] || far(x, y) >= short) continue
      const ts = across(x, y)
      if (ts.length === 0) continue
      const lined = lines.has(key(x, y))
      // Which goes: a point of the open surface into any, a point on a line
      // along its line, a corner never.
      const goes = (v: number) => !fixed.has(v) && (!onLine.get(v)?.length || lined)
      let [gone, stays] = goes(x) ? [x, y] : [y, x]
      if (!goes(gone)) continue
      const both = goes(x) && goes(y) && (onLine.get(x)?.length ?? 0) === (onLine.get(y)?.length ?? 0)
      if (both && round[x]!.length > round[y]!.length) [gone, stays] = [y, x]
      const to: Vec3 = both ? [(p[x * 3] + p[y * 3]) / 2, (p[x * 3 + 1] + p[y * 3 + 1]) / 2, (p[x * 3 + 2] + p[y * 3 + 2]) / 2] : at(stays)
      const ringOf = (v: number) => new Set(round[v]!.flatMap((t) => [tri[t * 3], tri[t * 3 + 1], tri[t * 3 + 2]]))
      const g = ringOf(gone)
      const s = ringOf(stays)
      let shared = 0
      let tooFar = false
      for (const w of g) {
        if (w === gone || w === stays) continue
        if (s.has(w)) shared++
        if (Math.hypot(p[w * 3] - to[0], p[w * 3 + 1] - to[1], p[w * 3 + 2] - to[2]) > long) tooFar = true
      }
      // More neighbours in common than the triangles between them: closing it
      // up would lay two sheets on one another.
      if (shared !== ts.length || tooFar) continue
      if (turns(gone, to, stays) || (both && turns(stays, to, gone))) continue
      // Nor onto a triangle there already: the last four of a closed bit
      // would end as two back to back.
      const laid = round[gone]!.some((t) => {
        if (has(t, stays)) return false
        const [a, b] = [0, 1, 2].map((k) => tri[t * 3 + k]).filter((v) => v !== gone)
        return round[stays]!.some((u) => !has(u, gone) && has(u, a) && has(u, b))
      })
      if (laid) continue
      for (const t of round[gone]!) {
        if (has(t, stays)) {
          for (let k = 0; k < 3; k++) {
            const v = tri[t * 3 + k]
            if (v !== gone) round[v] = round[v]!.filter((u) => u !== t)
            tri[t * 3 + k] = -1
          }
          continue
        }
        for (let k = 0; k < 3; k++) if (tri[t * 3 + k] === gone) tri[t * 3 + k] = stays
        round[stays]!.push(t)
      }
      round[gone] = null
      for (const w of onLine.get(gone) ?? []) {
        lines.delete(key(gone, w))
        onLine.set(w, onLine.get(w)!.filter((u) => u !== gone))
        if (w === stays) continue
        lines.set(key(stays, w), [stays, w])
        link(stays, w)
      }
      onLine.delete(gone)
      for (let k = 0; k < 3; k++) p[stays * 3 + k] = to[k]
    }
  }

  const turnEdges = () => {
    const best = (v: number) => (onLine.get(v)?.some((w) => across(v, w).length === 1) ? 4 : 6)
    const count = (v: number) => new Set(round[v]!.flatMap((t) => [tri[t * 3], tri[t * 3 + 1], tri[t * 3 + 2]])).size - 1
    for (const [a, b] of edges()) {
      if (lines.has(key(a, b))) continue
      const ts = across(a, b)
      if (ts.length !== 2) continue
      const [t, u] = ts
      const c = third(t, a, b)
      const d = third(u, a, b)
      if (c === d || across(c, d).length > 0) continue
      const off = (v: number, by: number) => (count(v) + by - best(v)) ** 2
      const now = off(a, 0) + off(b, 0) + off(c, 0) + off(d, 0)
      if (off(a, -1) + off(b, -1) + off(c, 1) + off(d, 1) >= now) continue
      const n = triNormal(t)
      const m = triNormal(u)
      // Wound as the first: a → b in t, or b → a.
      const k = [0, 1, 2].find((i) => tri[t * 3 + i] === a)!
      const [x, y] = tri[t * 3 + ((k + 1) % 3)] === b ? [a, b] : [b, a]
      const one = normal(at(x), at(d), at(c))
      const two = normal(at(y), at(c), at(d))
      const fair = (q: Vec3) => len(q) > 1e-6 * size * size && [n, m].every((o) => dot(q, o) > 0.7 * len(q) * len(o))
      if (!fair(one) || !fair(two)) continue
      tri.splice(t * 3, 3, x, d, c)
      tri.splice(u * 3, 3, y, c, d)
      round[y] = round[y]!.filter((q) => q !== t)
      round[x] = round[x]!.filter((q) => q !== u)
      round[c]!.push(u)
      round[d]!.push(t)
    }
  }

  const hit = emptyHit()
  const relax = () => {
    for (let v = 0; v < round.length; v++) {
      if (!round[v] || round[v]!.length === 0 || fixed.has(v)) continue
      const q = at(v)
      const line = onLine.get(v)
      let to: Vec3 | null
      if (line?.length) {
        const [a, b] = line.map(at)
        to = follow([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2])
      } else {
        const m: Vec3 = [0, 0, 0]
        const n: Vec3 = [0, 0, 0]
        let w = 0
        for (const t of round[v]!) {
          const tn = triNormal(t)
          const l = len(tn)
          w += l
          for (let k = 0; k < 3; k++) {
            n[k] += tn[k]
            m[k] += (l * (p[tri[t * 3] * 3 + k] + p[tri[t * 3 + 1] * 3 + k] + p[tri[t * 3 + 2] * 3 + k])) / 3
          }
        }
        const l = len(n)
        if (!(w > 0) || !(l > 0)) continue
        const d: Vec3 = [m[0] / w - q[0], m[1] / w - q[1], m[2] / w - q[2]]
        const up = dot(d, n) / l
        ground.closest(q[0] + d[0] - (up * n[0]) / l, q[1] + d[1] - (up * n[1]) / l, q[2] + d[2] - (up * n[2]) / l, hit)
        // Not through a thin wall onto its other side.
        to = hit.nx * n[0] + hit.ny * n[1] + hit.nz * n[2] > 0 ? [hit.px, hit.py, hit.pz] : null
      }
      if (!to || turns(v, to)) continue
      for (let k = 0; k < 3; k++) p[v * 3 + k] = to[k]
    }
  }

  for (let i = 0; i < ROUNDS; i++) {
    progress?.(`Remeshing, round ${i + 1} of ${ROUNDS}…`)
    splitLong()
    closeShort()
    turnEdges()
    relax()
  }

  // ---- what came of it --------------------------------------------------------------
  const number = new Int32Array(round.length).fill(-1)
  let n = 0
  const out: number[] = []
  for (let v = 0; v < round.length; v++) if (round[v] && round[v]!.length > 0) (number[v] = n++), out.push(...at(v))
  const outIndices: number[] = []
  let maxOff = 0
  for (let t = 0; t < tri.length; t += 3) {
    if (tri[t] < 0) continue
    outIndices.push(number[tri[t]], number[tri[t + 1]], number[tri[t + 2]])
    const [a, b, c] = [at(tri[t]), at(tri[t + 1]), at(tri[t + 2])]
    ground.closest((a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3, hit)
    maxOff = Math.max(maxOff, hit.distance)
  }
  let sum = 0
  let count = 0
  let shortest = Infinity
  let longest = 0
  for (const [a, b] of edges()) {
    const l = far(a, b)
    sum += l
    count++
    shortest = Math.min(shortest, l)
    longest = Math.max(longest, l)
  }
  return {
    positions: Float32Array.from(out),
    indices: Uint32Array.from(outIndices),
    vertexMap: number.slice(0, vertexCount),
    report: { trianglesBefore: indices.length / 3, triangles: outIndices.length / 3, meanEdge: sum / count, shortest, longest, kept, maxOff },
  }
}

/** Runs of lines, rims aside, shorter in all than `least` let go. */
function dropShortRuns(lines: Map<number, [number, number]>, rim: Set<number>, far: (a: number, b: number) => number, least: number): void {
  const parent = new Map<number, number>()
  const find = (v: number): number => {
    let r = v
    while (parent.has(r) && parent.get(r) !== r) r = parent.get(r)!
    parent.set(v, r)
    return r
  }
  for (const [a, b] of lines.values()) parent.set(find(a), find(b))
  const length = new Map<number, number>()
  for (const [k, [a, b]] of lines) length.set(find(a), (length.get(find(a)) ?? 0) + (rim.has(k) ? Infinity : far(a, b)))
  for (const [k, [a]] of [...lines]) if (length.get(find(a))! < least) lines.delete(k)
}

/** The fans of triangles round a point: one, but where sheets touch in it. */
function fans(ts: number[], tri: number[], v: number): number {
  const left = new Set(ts)
  let n = 0
  while (left.size > 0) {
    n++
    const queue = [left.values().next().value as number]
    left.delete(queue[0])
    while (queue.length > 0) {
      const t = queue.pop()!
      const mine = [0, 1, 2].map((k) => tri[t * 3 + k]).filter((w) => w !== v)
      for (const u of [...left]) {
        if (![0, 1, 2].some((k) => mine.includes(tri[u * 3 + k]))) continue
        left.delete(u)
        queue.push(u)
      }
    }
  }
  return n
}

/** The nearest place on the lines' segments to a point no more than a cell or
 *  two off them. */
export function segmentGrid(segments: [Vec3, Vec3][], cell: number): (q: Vec3) => Vec3 | null {
  const cells = new Map<string, number[]>()
  const of = (x: number) => Math.floor(x / cell)
  segments.forEach(([a, b], i) => {
    const steps = Math.max(1, Math.ceil(len(sub(b, a)) / (cell / 2)))
    let last = ''
    for (let s = 0; s <= steps; s++) {
      const k = [0, 1, 2].map((d) => of(a[d] + ((b[d] - a[d]) * s) / steps)).join()
      if (k === last) continue
      last = k
      const list = cells.get(k)
      if (!list) cells.set(k, [i])
      else if (list.at(-1) !== i) list.push(i)
    }
  })
  return (q) => {
    let best = Infinity
    let foot: Vec3 | null = null
    for (let reach = 1; reach <= 2 && !foot; reach++) {
      for (let x = -reach; x <= reach; x++) for (let y = -reach; y <= reach; y++) for (let z = -reach; z <= reach; z++) {
        for (const i of cells.get(`${of(q[0]) + x},${of(q[1]) + y},${of(q[2]) + z}`) ?? []) {
          const [a, b] = segments[i]
          const d = sub(b, a)
          const s = Math.max(0, Math.min(1, dot(sub(q, a), d) / (dot(d, d) || 1)))
          const f: Vec3 = [a[0] + s * d[0], a[1] + s * d[1], a[2] + s * d[2]]
          const off = len(sub(q, f))
          if (off < best) (best = off), (foot = f)
        }
      }
    }
    return foot
  }
}
