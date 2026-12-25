// SPDX-License-Identifier: AGPL-3.0-only
// Whether a network's body is the scan it was laid out over, read both ways:
// how far every point of the scan lies off the body, the pieces of it the
// body has nothing by — a pin, a blind hole the layout went past — how far
// the body stands off the scan, how much of it closes over what the scan
// does not show, and where it lies folded over. A body can be a closed solid
// the kernel finds nothing wrong with and be another part. The kernel's
// worker reads it with every build, so that the feature's row, its box and
// an agent's answer say the same (bodyWords).

import { emptyHit, NominalSurface } from '../../../src/core/deviation/surface'
import type { Vec3 } from '../../../src/core/types'
import { filledOf, leftOf } from './evenPiece'
import { type FoldedOver, foldedOver, type Meeting, partings } from './regionCheck'
import { OF_SCAN, type RegionMesh, triangleArea } from './regionMesh'
import { checkTime } from './timeLimit'

/** A piece of the scan further off the body than the limit: where it is
 *  furthest, how far that is, and its area, mm². */
export interface Missed {
  at: Vec3
  off: number
  area: number
}

export interface BodyCheck {
  /** Further off than this is said, mm (offLimit). */
  limit: number
  /** The scan against the body, evenly by area; the most over every point. */
  points: number
  rms: number
  p95: number
  max: number
  within: { mm: number; share: number }[]
  /** The pieces of the scan past the limit, the furthest first, and the
   *  area of them all, mm², and as a share. */
  missed: { places: number; area: number; share: number; worst: Missed[] }
  /** The body against the scan as it was closed. */
  back: { rms: number; p95: number; max: number; at: Vec3 }
  /** The share of the closed scan that closes its holes, and of the scan in
   *  pieces apart that are not in it. */
  filled: number
  left: number
  /** Patches folded over, and the sides others are turned over along. */
  folded: FoldedOver
  sides: { over: Meeting[]; worst: Meeting | null }
}

type Mesh = { positions: ArrayLike<number>; indices: ArrayLike<number> }

/** Off by more than this share of its size a body is said to be, */
const OFF_SHARE = 0.005
/** more than this at any size, mm, */
const OFF_MOST_MM = 0.5
/** and by no less than so many of the scan's edges: between two of its
 *  points a scan says nothing. */
const OFF_EDGES = 1
/** A piece of the scan further off than so many times the limit is one the
 *  body has not, a pin or a hole, and not only followed loosely. */
export const LOST_LIMITS = 2
/** Places read evenly by area. */
const SAMPLES = 20_000
/** Read beside the limit, mm. */
const BANDS = [0.05, 0.1, 0.25]
const WORST = 4
/** A scan closed over by more than this share is said, */
export const FILLED_SAID = 0.01
/** and one more of which than this lies in pieces apart. */
export const LEFT_SAID = 0.002

/** How far off the scan a body may lie anywhere with nothing said, mm: by
 *  the part's size and the scan's own spacing. One limit in mm for all said
 *  nothing of a part of 2 mm, and always something of one of 2 m. */
export function offLimit(m: Pick<RegionMesh, 'min' | 'max' | 'edge'>): number {
  const diagonal = Math.hypot(...m.max.map((x, k) => x - m.min[k]))
  return Math.max(OFF_EDGES * m.edge, Math.min(OFF_MOST_MM, OFF_SHARE * diagonal))
}

const surfaceOf = (m: Mesh) => new NominalSurface(Float32Array.from(m.positions), Uint32Array.from(m.indices))

/** How far each point of the mesh lies off a surface. */
function offs(p: ArrayLike<number>, s: NominalSurface): Float32Array {
  const hit = emptyHit()
  const out = new Float32Array(p.length / 3)
  for (let v = 0; v < out.length; v++) {
    if ((v & 4095) === 0) checkTime()
    if (s.closest(p[v * 3], p[v * 3 + 1], p[v * 3 + 2], hit)) out[v] = hit.distance
  }
  return out
}

/** Evenly by area over the triangles taken: the distances of their middles. */
function evenly(m: Mesh, take: (t: number) => boolean, s: NominalSurface): { d: number[]; most: number; at: Vec3 } {
  const list: number[] = []
  const area: number[] = []
  let total = 0
  for (let t = 0; t < m.indices.length / 3; t++) {
    if (!take(t)) continue
    const a = triangleArea(m.positions, m.indices[t * 3], m.indices[t * 3 + 1], m.indices[t * 3 + 2])
    list.push(t)
    area.push(a)
    total += a
  }
  const each = total / Math.min(SAMPLES, Math.max(1, list.length))
  const hit = emptyHit()
  const d: number[] = []
  let most = 0
  let at: Vec3 = [0, 0, 0]
  let carried = each / 2
  list.forEach((t, i) => {
    carried += area[i]
    if (carried < each) return
    const q = [0, 1, 2].map((k) => (m.positions[m.indices[t * 3] * 3 + k] + m.positions[m.indices[t * 3 + 1] * 3 + k] + m.positions[m.indices[t * 3 + 2] * 3 + k]) / 3) as Vec3
    if (!s.closest(q[0], q[1], q[2], hit)) return
    // A triangle worth several places counts for as many.
    while (carried >= each) {
      carried -= each
      d.push(hit.distance)
    }
    if (hit.distance > most) [most, at] = [hit.distance, q]
  })
  return { d: d.sort((x, y) => x - y), most, at }
}

const spreadOf = (d: readonly number[]) => ({ rms: Math.sqrt(d.reduce((s, x) => s + x * x, 0) / Math.max(1, d.length)), p95: d[Math.floor(d.length * 0.95)] ?? 0 })

/** The pieces of the scan with a point further off than the limit, joined
 *  over the triangles between such points. */
export function missedOf(m: Mesh & { of?: ArrayLike<number> }, off: ArrayLike<number>, limit: number): BodyCheck['missed'] {
  const parent = new Int32Array(m.positions.length / 3).map((_, i) => i)
  const root = (i: number) => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]]
    return i
  }
  const taken = (t: number) => m.of === undefined || m.of[t] === OF_SCAN
  let all = 0
  const past: number[] = []
  for (let t = 0; t < m.indices.length / 3; t++) {
    if (!taken(t)) continue
    const v = [m.indices[t * 3], m.indices[t * 3 + 1], m.indices[t * 3 + 2]]
    all += triangleArea(m.positions, v[0], v[1], v[2])
    const far = v.filter((x) => off[x] > limit)
    if (far.length === 0) continue
    past.push(t)
    for (const x of far) parent[root(x)] = root(far[0])
  }
  const pieces = new Map<number, Missed>()
  for (const t of past) {
    const v = [m.indices[t * 3], m.indices[t * 3 + 1], m.indices[t * 3 + 2]]
    const far = v.filter((x) => off[x] > limit)
    const key = root(far[0])
    const had = pieces.get(key) ?? pieces.set(key, { at: [0, 0, 0], off: 0, area: 0 }).get(key)!
    // As much of the triangle as has corners past it.
    had.area += (triangleArea(m.positions, v[0], v[1], v[2]) * far.length) / 3
    for (const x of far) if (off[x] > had.off) [had.off, had.at] = [off[x], [0, 1, 2].map((k) => m.positions[x * 3 + k]) as Vec3]
  }
  const list = [...pieces.values()].sort((a, b) => b.off - a.off)
  const area = list.reduce((s, x) => s + x.area, 0)
  return { places: list.length, area, share: area / Math.max(1e-12, all), worst: list.slice(0, WORST) }
}

/** The body against the scan it was laid out over, read both ways. */
export function bodyCheck(m: RegionMesh, scan: Mesh, body: Mesh, net: { grids: readonly ArrayLike<number>[]; side: number; meets: readonly { angle: number; at?: Vec3; crease: boolean; curve: number }[]; sides: readonly (readonly number[][])[] }, tolerance?: number): BodyCheck {
  const limit = offLimit(m)
  const onBody = surfaceOf(body)
  const off = offs(m.positions, onBody)
  // The points of the scan's own triangles: those of a hole's closing alone
  // are nobody's.
  const own = new Uint8Array(off.length)
  for (let t = 0; t < m.of.length; t++) if (m.of[t] === OF_SCAN) for (let k = 0; k < 3; k++) own[m.indices[t * 3 + k]] = 1
  let max = 0
  for (let v = 0; v < off.length; v++) if (own[v]) max = Math.max(max, off[v])
  const go = evenly(m, (t) => m.of[t] === OF_SCAN, onBody)
  const onScan = surfaceOf(m)
  const back = offs(body.positions, onScan)
  const come = evenly(body, () => true, onScan)
  let most = come.most
  let at = come.at
  for (let v = 0; v < back.length; v++) if (back[v] > most) [most, at] = [back[v], [0, 1, 2].map((k) => body.positions[v * 3 + k]) as Vec3]
  const folded = foldedOver(m, net.grids, net.side)
  const over = new Set(folded.patches.flatMap((i) => net.sides[i].flat()))
  return {
    limit,
    points: go.d.length,
    ...spreadOf(go.d),
    max: Math.max(max, go.most),
    within: [...new Set([...BANDS, limit / 2, limit, ...(tolerance !== undefined ? [tolerance] : [])])].sort((a, b) => a - b).map((mm) => ({ mm, share: go.d.filter((x) => x <= mm).length / Math.max(1, go.d.length) })),
    missed: missedOf(m, off, limit),
    back: { ...spreadOf(come.d), max: most, at },
    filled: filledOf(m),
    left: leftOf(m, scan),
    folded,
    sides: partings(m, net.meets.filter((c) => !c.crease && !over.has(c.curve))),
  }
}

/** Whether the body is the whole of the part: it has all the scan shows, and
 *  nothing of it is made up where the scan shows nothing. */
export const isWholePart = (c: BodyCheck): boolean => c.max <= LOST_LIMITS * c.limit && c.back.max <= LOST_LIMITS * c.limit && c.left < LEFT_SAID && c.filled < FILLED_SAID

/** A closed network that leaves more of the scan than this further off than
 *  half the limit is another shape: one round of six patches came of a wedge
 *  with a pocket, closed, 27 mm out. */
const FOLLOWS_LEAST = 0.95

/** Why a closed network drawn by the scan's creases is not the part, or
 *  null: too much of the scan off it, or a piece of the scan it has not. */
export function offScan(c: BodyCheck): string | null {
  const { share } = c.within.find((w) => w.mm === c.limit / 2)!
  const closed = 'laid out by the creases, the network closed'
  if (share < FOLLOWS_LEAST) return `${closed} with ${pct(1 - share)} of the scan over ${IN_MM.len(c.limit / 2)} off it`
  return c.max > LOST_LIMITS * c.limit ? `${closed} without a piece of the scan near (${IN_MM.at(c.missed.worst[0].at)}), ${IN_MM.len(c.max)} off it` : null
}

const pct = (share: number) => `${Number((100 * share).toFixed(share < 0.01 ? 2 : 1))} %`
/** Three figures of a length: a part of 2 mm is off by hundredths. */
const IN_MM = {
  len: (v: number) => `${Number(v.toPrecision(3))} mm`, // units-ok: build message, also the agent's answer
  at: (p: readonly number[]) => p.map((x) => x.toFixed(1)).join(', '),
}

/** What is wrong with a body, a sentence each, the worst first; none where
 *  it follows the scan both ways. `patches`: how many it has; `say`: how
 *  a length and a place are told. */
export function bodyWords(c: BodyCheck, patches: number, say: { len: (mm: number) => string; at: (p: readonly number[]) => string } = IN_MM): string[] {
  const mm = say.len
  const where = (p: ArrayLike<number>) => `(${say.at(Array.from(p))})`
  const out: string[] = []
  const { missed, folded, sides } = c
  if (c.max > c.limit) {
    const worst = missed.worst[0]
    const at = worst ? `, the furthest ${mm(c.max)}, near ${where(worst.at)}` : ` by up to ${mm(c.max)}`
    const places = `${missed.places} place${missed.places === 1 ? '' : 's'}, ${pct(missed.share)} of its area`
    out.push(c.max > LOST_LIMITS * c.limit
      ? `This is not the whole part: the body has nothing where the scan has something (${places}${at}) — a pin, a hole or a rib the patches went past. Ask for more patches, or model that place by itself.`
      : `The scan lies over ${mm(c.limit)} off the body in places (${places}${at}): look there, and try another count of patches.`)
  }
  if (c.back.max > c.limit) out.push(`The body stands up to ${mm(c.back.max)} off the scan, near ${where(c.back.at)}: look at it, and try another count of patches.`)
  if (c.left >= LEFT_SAID) out.push(`${pct(c.left)} of the scan lies in pieces apart from the largest, and is not in the body.`)
  if (c.filled >= FILLED_SAID) out.push(`${pct(c.filled)} of the body closes over what the scan does not show, flat: made up, not measured.`)
  if (folded.patches.length > 0) out.push(`${folded.patches.length} of ${patches} patches lie folded over somewhere, two sheets of the body one on the other (${pct(folded.share)} of its area, the most near ${where(folded.worst[0].at)}): the kernel finds such a body closed and valid all the same. Try another count of patches, or model that place by itself.`)
  if (sides.over.length > 0) {
    const [w] = sides.over
    out.push(`Along ${sides.over.length} side${sides.over.length === 1 ? '' : 's'} a patch is turned over in a strip too narrow to measure, the worst near ${where(w.at)}: the two there part by ${w.angle.toFixed(0)}°, the scan turns by ${w.scan.toFixed(0)}°.`)
  }
  return out
}
