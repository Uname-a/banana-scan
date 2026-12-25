// SPDX-License-Identifier: AGPL-3.0-only
// Refit body: the faces of a solid — one brought in from a STEP file, most
// often — moved onto the scan. What lies under each face is read off the
// scan, each surface fitted to it (refitSurfaces.ts), and the body made
// again on the surfaces so found (kernelRefit.ts).
//
// A face is held tightly: its place, its direction and its size are the
// scan's; loosely: its place alone, its direction and size the body's own;
// or left where it is. A face too little of which was scanned stays, and one
// whose direction or radius the points under it cannot tell keeps its own.
// Rounds are taken off first and put back at the radius they had.

import { emptyHit, type NominalSurface } from '../../../src/core/deviation/surface'
import type { Vec3 } from '../../../src/core/types'
import { add, addScaled, cross, dot, len, normalize, scale, sub } from '../../../src/core/vec'
import type { ReKernel } from './kernel'
import { holdsTangent, insidePoints, offStretch, type Read, readSolid, refaced, RefitBroke, type Round, roundedAgain, roundsOf, surfOf } from './kernelRefit'
import { composeHistory, faceKindOf, parseHistory, vec, xyz } from './kernelMath'
import { HASH_BOUND, isTrap } from './kernelOps'
import type { FaceHistory, Shape, Tracked } from './kernelTypes'
import type { OcctLike } from './occtTypes'
import { directionOf, fitOf, fitSurf, type Free, LEAST_POINTS, offSurface, type RefitFace, refitSurfaces, type Relation, shiftOf, sureness, type Surf, type Tolerance, toldFrom } from './refitSurfaces'
import type { FaceKind } from './topo'

export type RefitHold = 'tight' | 'loose' | 'left'
export const REFIT_HOLDS: readonly RefitHold[] = ['tight', 'loose', 'left']

/** What a relation may be off by on the scan and still be meant, unless
 *  asked. */
export const REFIT_TOLERANCE: Tolerance = { mm: 0.05, deg: 0.1 }
/** The least of a face that has to be scanned for it to be moved, percent. */
export const REFIT_COVER_PCT = 25
/** How far off a face the scan is looked for, unless asked: this share of
 *  the body's size, within these, mm. */
const REACH_SHARE = 0.02
const REACH_MM: [number, number] = [1.5, 5]
/** The scan counts as a face's own where it faces within this of it. */
const FACING_COS = Math.cos((40 * Math.PI) / 180)
/** Places each face is looked under at. */
const PLACES = 900
/** A direction, a radius or a place less sure than this is not the scan's to
 *  give. */
const SURE_DEG = 0.2
const SURE_MM = 0.05
/** A fit whose own points are fewer than this share of what lies there is
 *  of something else. */
const OWN_SHARE = 0.5
/** A face the fit would turn further than this ran away. */
const MOST_TURN_DEG = 10

export interface RefitAsk {
  /** By the hash of a face of the body: how it is held; the rest by `rest`. */
  holds: ReadonlyMap<number, RefitHold>
  rest: RefitHold
  tolerance: Tolerance
  /** How far off a face the scan is looked for, mm. */
  reach?: number
  coverPct: number
  scan: NominalSurface
  /** Faces taken off a solid, those round them run on. */
  without: (shape: Shape, faces: readonly number[]) => Tracked
  /** What a face of the body is called in a refusal, by its hash. */
  named: (hash: number) => string
}

/** One face of the body, as it was moved. */
export interface RefitFaceReport {
  /** The face on the body made, by hash; the first of them where the body
   *  as it came had it in pieces. */
  hash: number
  /** The faces of the body as it came that it is made of. */
  from: number[]
  kind: FaceKind
  /** A point on it. */
  at: Vec3
  /** 'round' for one healed and put back. */
  hold: RefitHold | 'round'
  moved: boolean
  /** Why it stayed, or what of it did. */
  why?: string
  /** How far it was moved, mm: a plane along its normal at its middle, a
   *  round one's axis or centre; how far it was turned, degrees. */
  shift: number
  turn: number
  /** Its radius before and after, mm. */
  radius?: [number, number]
  /** A cone's half angle before and after, degrees. */
  half?: [number, number]
  /** How much of it the scan lies under, percent, and by how many points. */
  coverPct: number
  points: number
  /** How far the scan lies off it, before and after, mm. */
  before?: { rms: number; max: number }
  after?: { rms: number; max: number }
}

export interface RefitReport {
  faces: RefitFaceReport[]
  /** The relations it came with, by the faces' places in `faces`. */
  relations: { kind: Relation['kind'] | 'smooth'; of: number[]; to?: number[]; kept: boolean; off: number }[]
}

export interface RefitMade extends Tracked {
  report: RefitReport
}

/** What the scan has under a face. */
interface Under {
  /** The scan's own points there, x, y, z each. */
  xyz: Float64Array
  coverPct: number
}

/** The scan read under a face of a body: at places over it, off its edges,
 *  the nearest scan facing as it does within `reach`, square to it. */
function under(occt: OcctLike, face: number, rims: readonly Vec3[][], scan: NominalSurface, reach: number): Under {
  const all = insidePoints(occt, face, PLACES)
  // Off the edges: a neighbour that has moved, or a worn edge, lies there.
  const area = occt.getSurfaceArea(face)
  const round = rims.reduce((s, r) => s + r.slice(1).reduce((n, p, i) => n + len(sub(p, r[i])), 0), 0)
  const inset = Math.min(reach / 2, round > 0 ? (0.3 * area) / round : Infinity)
  const clear = all.filter(({ p }) => !rims.some((r) => r.slice(1).some((b, i) => offStretch(p, r[i], b) < inset)))
  const places = clear.length >= LEAST_POINTS ? clear : all
  const hit = emptyHit()
  const seen = new Set<number>()
  const flat: number[] = []
  const { positions, index } = scan
  let hits = 0
  const feet: number[] = []
  for (const { p, n } of places) {
    if (!scan.closestFacing(p[0], p[1], p[2], n[0], n[1], n[2], FACING_COS, hit, reach)) continue
    const d: Vec3 = [hit.px - p[0], hit.py - p[1], hit.pz - p[2]]
    const along = dot(d, n)
    // To the side of the place, not under it: the rim of a hole in the scan.
    if (len(addScaled(d, n, -along)) > 0.05 * reach + 0.3 * Math.abs(along)) continue
    hits++
    feet.push(hit.px, hit.py, hit.pz)
    for (let c = 0; c < 3; c++) {
      const v = index[hit.faceIndex * 3 + c]
      if (seen.has(v)) continue
      seen.add(v)
      flat.push(positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2])
    }
  }
  // The scan's own points lie on the part; the places between them on its
  // chords, which are taken only of a mesh with next to no points there.
  const own = seen.size >= Math.max(LEAST_POINTS * 3, 0.05 * hits)
  return { xyz: Float64Array.from(own ? flat : feet), coverPct: places.length > 0 ? (100 * hits) / places.length : 0 }
}

const offsOf = (s: Surf, xyz: ArrayLike<number>): number[] => Array.from({ length: xyz.length / 3 }, (_, i) => offSurface(s, [xyz[3 * i], xyz[3 * i + 1], xyz[3 * i + 2]]))

/** How far points lie off a face's surface as the kernel has it, no more
 *  than a few hundred of them asked. */
function offsOfFace(occt: OcctLike, face: number, points: ArrayLike<number>): number[] {
  const count = points.length / 3
  const each = Math.max(1, Math.floor(count / 300))
  const out: number[] = []
  for (let i = 0; i < count; i += each) {
    const p: Vec3 = [points[3 * i], points[3 * i + 1], points[3 * i + 2]]
    out.push(len(sub(vec(occt.projectPointOnFace(face, xyz(p))), p)))
  }
  return out
}

/** A cylinder held to the planes it runs on from: its axis along them all,
 *  and as far from each as its radius. */
function besidePlanes(tube: Extract<Surf, { kind: 'cylinder' }>, was: Extract<Surf, { kind: 'cylinder' }>, planes: readonly { was: Surf; now: Surf }[], points: ArrayLike<number>, free: Free | null): Surf {
  const at = planes.map(({ was: w, now }) => {
    const p = now as Extract<Surf, { kind: 'plane' }>
    return { n: p.dir, d: dot(p.at, p.dir), side: Math.sign(offSurface(w, was.at)) || 1 }
  })
  const [a] = at
  const other = at.find((x) => Math.abs(dot(x.n, a.n)) < 0.999)
  let dir = other ? normalize(cross(a.n, other.n))! : normalize(addScaled(tube.dir, a.n, -dot(tube.dir, a.n)))!
  if (dot(dir, tube.dir) < 0) dir = scale(dir, -1)
  let r = tube.r
  let c = tube.at
  const facing = at.find((x) => x !== a && Math.abs(dot(x.n, a.n)) >= 0.999)
  const to = (x: { n: Vec3; d: number; side: number }) => (c = addScaled(c, x.n, x.d + x.side * r - dot(c, x.n)))
  if (facing) {
    // Between two that face one another: half the gap.
    const e = dot(facing.n, a.n) < 0 ? -facing.d : facing.d
    r = Math.abs(a.d - e) / 2
    to(a)
  } else if (other) {
    // In a corner: as far from both.
    for (let i = 0; i < 200; i++) {
      to(a)
      to(other)
    }
  } else to(a)
  const held: Surf = { kind: 'cylinder', at: c, dir, r }
  if (other || points.length < LEAST_POINTS * 3) return held
  // The one way left to it, along the planes and across its axis.
  const across = normalize(cross(dir, a.n))!
  const fit = free ? fitSurf(held, points, { dir: false, place: true, r: false, half: false }, across) : null
  return fit && len(sub(toldFrom(fit.surf, c).at, c)) < 5 ? { ...held, at: toldFrom(fit.surf, c).at } : held
}

const why = {
  scan: (pct: number) => `too little scan under it (${Math.round(pct)} %)`,
  other: 'what the scan has there is no such face',
  ran: 'the scan under it does not settle where it lies',
  freeform: 'a freeform face is left where it is',
  smooth: 'it runs on smoothly from a face that stays',
  left: 'left, as asked',
}

/** ReKernel.refitTracked (kernel.ts), whose comment says what it does. */
export function refitBody(occt: OcctLike, kernel: ReKernel, solid: Shape, ask: RefitAsk): RefitMade {
  const box = kernel.extent(solid)
  const size = len(sub(box.max, box.min))
  const reach = ask.reach ?? Math.min(REACH_MM[1], Math.max(REACH_MM[0], REACH_SHARE * size))
  const made: Shape[] = []
  let whole: Read | null = null
  let read: Read | null = null
  try {
    if (kernel.shellsPerSolid(solid).some((n) => n > 1)) throw new RefitBroke('The body has a hollow closed in it, and its faces are not refitted: fill it, or refit the body before it is hollowed.', [])
    // ---- the scan under every face as it came, the rounds' too ----
    whole = readSolid(occt, kernel, solid)
    const rims = new Map<number, Vec3[][]>()
    for (const e of kernel.edges(solid, 0.05)) {
      const line = Array.from({ length: e.polyline.length / 3 }, (_, i): Vec3 => [e.polyline[3 * i], e.polyline[3 * i + 1], e.polyline[3 * i + 2]])
      const sides = new Set(e.faceHashes)
      if (sides.size > 1) for (const h of sides) rims.set(h, [...(rims.get(h) ?? []), line])
    }
    const lies = new Map([...whole.faces].map(([h, f]) => [h, under(occt, f, rims.get(h) ?? [], ask.scan, reach)]))
    const rounds = roundsOf(occt, whole)
    const isRound = new Set(rounds.map((r) => r.hash))

    // ---- the rounds off, the faces of one surface one ----
    let base = solid
    let first: FaceHistory = new Map()
    if (rounds.length > 0) {
      let healed: Tracked
      try {
        healed = ask.without(solid, [...isRound])
      } catch (e) {
        if (isTrap(e) || kernel.trapped !== null) throw e
        const at = rounds.filter((r) => r.kind !== 'corner').sort((a, b) => b.radius - a.radius)[0] ?? rounds[0]
        throw new RefitBroke(`the ${rounds.length} rounds of the body are healed over first, and are not: the faces they run between do not run on to meet. The largest is ${ask.named(at.hash)}.`, rounds.map((r) => r.hash))
      }
      made.push(healed.shape)
      base = healed.shape
      first = healed.history
    }
    const merged = occt.unifySameDomainWithHistory(base, kernel.faceHashes(base), HASH_BOUND)
    if (kernel.isClosedSolid(merged.result as Shape)) {
      made.push(merged.result as Shape)
      base = merged.result as Shape
      first = composeHistory(first, parseHistory(merged.modified))
    } else occt.release(merged.result)
    read = readSolid(occt, kernel, base)

    // ---- each face with what the scan has under it ----
    const sources = new Map<number, number[]>([...read.faces.keys()].map((h) => [h, []]))
    for (const h of whole.faces.keys()) if (!isRound.has(h)) for (const to of first.get(h) ?? [h]) sources.get(to)?.push(h)
    interface Side { hash: number; from: number[]; face: number; surf: Surf | null; hollow: boolean; hold: RefitHold; free: Free | null; xyz: Float64Array; coverPct: number; says?: string; middle: Vec3 }
    const sides: Side[] = [...read.faces].map(([hash, face]) => {
      const from = sources.get(hash)!
      const parts = from.map((h) => lies.get(h)!)
      const areas = from.map((h) => occt.getSurfaceArea(whole!.faces.get(h)!))
      const holds = from.map((h) => ask.holds.get(h) ?? ask.rest)
      const hold: RefitHold = holds.includes('left') ? 'left' : holds.includes('loose') ? 'loose' : (holds[0] ?? ask.rest)
      const xyz = Float64Array.from(parts.flatMap((u) => [...u.xyz]))
      const coverPct = parts.reduce((s, u, i) => s + u.coverPct * areas[i], 0) / (areas.reduce((s, a) => s + a, 0) || 1)
      const of = surfOf(occt, face)
      const inner = insidePoints(occt, face, 60)
      const middle = scale(inner.reduce<Vec3>((m, x) => add(m, x.p), [0, 0, 0]), 1 / Math.max(1, inner.length))
      const side: Side = { hash, from, face, surf: of?.surf ?? null, hollow: of?.hollow ?? false, hold, free: null, xyz, coverPct, middle }
      if (hold === 'left') side.says = why.left
      else if (!of) side.says = why.freeform
      else if (coverPct < ask.coverPct || xyz.length < 3 * LEAST_POINTS) side.says = why.scan(coverPct)
      else side.free = freed(side.surf!, xyz, hold, side)
      return side
    })
    const byHash = new Map(sides.map((s, i) => [s.hash, i]))
    // A face that runs on smoothly from one that cannot follow it stays.
    const stay = () => {
      for (let more = true; more; ) {
        more = false
        for (const j of read!.joints) {
          if (!j.smooth) continue
          const [a, b] = [sides[byHash.get(j.a)!], sides[byHash.get(j.b)!]]
          if ((!a.free && !b.free) || holdsTangent(a.surf, b.surf)) continue
          for (const s of [a, b]) if (s.free) {
            s.free = null
            s.says = why.smooth
          }
          more = true
        }
      }
    }
    stay()
    if (!sides.some((s) => s.free)) throw new RefitBroke(`No face of the body is moved: ${[...new Set(sides.map((s) => s.says!))].join('; ')}.`, [])

    // ---- the surfaces ----
    let fitted: ReturnType<typeof refitSurfaces>
    for (;;) {
      const ofFit = sides.filter((s) => s.surf)
      fitted = refitSurfaces(ofFit.map((s): RefitFace => ({ cad: s.surf!, hollow: s.hollow, points: s.xyz, free: s.free })), ask.tolerance)
      // One whose fit does not settle, or runs off, stays; the rest again.
      const lost = ofFit.filter((s, i) => {
        if (!s.free) return false
        const now = fitted.surfs[i]
        if (!now) return true
        const d = shiftOf(s.surf!, now, s.middle)
        return d.mm > 1.5 * reach || d.deg > MOST_TURN_DEG
      })
      if (lost.length === 0) {
        const at = ofFit.map((s) => sides.indexOf(s))
        fitted = { surfs: sides.map((s) => (s.surf ? fitted.surfs[ofFit.indexOf(s)] : null)), relations: fitted.relations.map((r) => ({ ...r, of: r.of.map((i) => at[i]), ...(r.to ? { to: r.to.map((i) => at[i]) } : {}) })) }
        break
      }
      for (const s of lost) {
        s.free = null
        s.says = why.ran
      }
      stay()
      if (!sides.some((s) => s.free)) throw new RefitBroke('No face of the body is moved: the scan under its faces does not settle where they lie.', [])
    }
    const now = fitted.surfs
    const relations: RefitReport['relations'] = [...fitted.relations]
    // The round ends of slots, and every cylinder a plane runs on into.
    sides.forEach((s, i) => {
      if (s.surf?.kind !== 'cylinder') return
      const flat = [...new Set(read!.joints.filter((j) => j.smooth && (j.a === s.hash || j.b === s.hash)).map((j) => byHash.get(j.a === s.hash ? j.b : j.a)!))].filter((k) => sides[k].surf?.kind === 'plane')
      if (flat.length === 0 || (!s.free && flat.every((k) => !sides[k].free))) return
      now[i] = besidePlanes(now[i] as Extract<Surf, { kind: 'cylinder' }>, s.surf, flat.map((k) => ({ was: sides[k].surf!, now: now[k]! })), s.xyz, s.free)
      if (!s.free) s.says = `${s.says}; it goes with the faces it runs on from`
      relations.push({ kind: 'smooth', of: [i], to: flat, kept: true, off: 0 })
    })
    // The furthest any face goes, its corners' lean with it.
    const moves = new Map<number, Surf | null>()
    let most = 0
    sides.forEach((s, i) => {
      const to = now[i]
      if (!s.surf || !to || to === s.surf) return
      const inner = insidePoints(occt, s.face, 40).map((x) => Math.abs(offSurface(to, x.p)))
      const off = Math.max(0, ...inner)
      const axis = shiftOf(s.surf, to, s.middle).mm
      if (Math.max(off, axis) < 1e-7) return
      moves.set(s.hash, to)
      most = Math.max(most, off, axis)
    })

    // ---- the body on them, its rounds back ----
    const nameOf = (hashes: readonly number[]) => [...new Set(hashes.flatMap((h) => sources.get(h) ?? [h]))].map(ask.named)
    let standing: Tracked = { shape: base, history: new Map() }
    if (moves.size > 0) {
      try {
        standing = refaced(occt, kernel, base, moves, most)
      } catch (e) {
        if (isTrap(e) || kernel.trapped !== null) throw e
        if (!(e instanceof RefitBroke)) throw e
        const who = nameOf(e.faces)
        throw new RefitBroke(`Moved onto the scan ${e.message}${who.length > 0 ? ` It breaks at ${who.join('; ')}.` : ''} Leave ${who.length === 1 ? 'that face' : 'one of them'} where it is, or hold it loosely.`, e.faces)
      }
      made.push(standing.shape)
    }
    let last: Tracked & { faces?: Map<number, number[]> } = standing
    if (rounds.length > 0) {
      const after = standing.history
      const word = (r: Round) => `the round ${ask.named(r.hash)}`
      try {
        last = roundedAgain(occt, kernel, standing.shape, rounds, (h) => (first.get(h) ?? [h]).flatMap((x) => after.get(x) ?? [x]), most, word)
      } catch (e) {
        if (e instanceof RefitBroke) throw new RefitBroke(`Moved onto the scan, ${e.message}`, e.faces)
        throw e
      }
      made.push(last.shape)
      last = { ...last, history: composeHistory(after, last.history) }
    }
    if (!kernel.isClosedSolid(last.shape)) throw new RefitBroke('Moved onto the scan the body is no valid closed solid.', [])
    const { counts } = kernel.oddEdges(last.shape, { limit: 0 })
    if (counts.free > 0 || counts.nonManifold > 0) throw new RefitBroke('Moved onto the scan the body does not close: an edge of it is open.', [])

    // ---- what became of each ----
    const history = composeHistory(first, last.history)
    for (const [h, to] of last.faces ?? []) history.set(h, to)
    const handles = new Map(occt.getSubShapes(last.shape, 'face').map((f) => [occt.hashCode(f, HASH_BOUND), f]))
    try {
      const pointOn = (h: number): Vec3 => {
        const f = handles.get(h)
        const inner = f === undefined ? [] : insidePoints(occt, f, 30)
        return inner[inner.length >> 1]?.p ?? [0, 0, 0]
      }
      const faces: RefitFaceReport[] = sides.map((s, i) => {
        const hash = (last.history.get(s.hash) ?? [s.hash]).find((h) => handles.has(h)) ?? -1
        const to = now[i] ?? s.surf
        const moved = moves.has(s.hash)
        const d = s.surf && to ? shiftOf(s.surf, to, s.middle) : { mm: 0, deg: 0 }
        const some = s.xyz.length > 0 && s.surf && to
        return {
          hash,
          from: s.from,
          kind: faceKindOf(occt.surfaceType(s.face)),
          at: pointOn(hash),
          hold: s.hold,
          moved,
          ...(s.says ? { why: s.says } : {}),
          shift: d.mm,
          turn: d.deg,
          ...(s.surf && to && s.surf.kind !== 'plane' && s.surf.kind !== 'cone' ? { radius: [s.surf.r, (to as { r: number }).r] as [number, number] } : {}),
          ...(s.surf?.kind === 'cone' && to?.kind === 'cone' ? { half: [(s.surf.half * 180) / Math.PI, (to.half * 180) / Math.PI] as [number, number] } : {}),
          coverPct: s.coverPct,
          points: s.xyz.length / 3,
          ...(some ? { before: fitOf(offsOf(s.surf!, s.xyz)), after: fitOf(offsOf(to!, s.xyz)) } : {}),
        }
      })
      for (const r of rounds) {
        const u = lies.get(r.hash)!
        const hash = (last.faces?.get(r.hash) ?? []).find((h) => handles.has(h)) ?? -1
        const face = handles.get(hash)
        const [a, b] = [r.at, face === undefined ? r.at : vec(occt.projectPointOnFace(face, xyz(r.at)))]
        const lying = face === undefined ? [] : under(occt, face, [], ask.scan, reach).xyz
        faces.push({
          hash,
          from: [r.hash],
          kind: r.kind === 'corner' ? 'other' : r.kind,
          at: hash >= 0 ? pointOn(hash) : r.at,
          hold: 'round',
          moved: len(sub(a, b)) > 1e-7,
          shift: len(sub(a, b)),
          turn: 0,
          ...(r.kind !== 'corner' ? { radius: [r.radius, r.radius] as [number, number] } : {}),
          coverPct: u.coverPct,
          points: u.xyz.length / 3,
          // A round is too narrow for one set of points to be its own both
          // times: where it stood and where it stands are each read there.
          ...(u.xyz.length > 0 ? { before: fitOf(offsOfFace(occt, whole.faces.get(r.hash)!, u.xyz)) } : {}),
          ...(lying.length > 0 ? { after: fitOf(offsOfFace(occt, face!, lying)) } : {}),
        })
      }
      made.splice(made.indexOf(last.shape), 1)
      return { shape: last.shape, history, report: { faces, relations } }
    } finally {
      for (const f of handles.values()) occt.release(f)
    }
  } finally {
    whole?.release()
    read?.release()
    kernel.release(...made)
  }

  /** What of a face the scan gives, by how it is held and by what the
   *  points under it can tell; null, with why on `side`, where nothing. */
  function freed(surf: Surf, xyz: Float64Array, hold: RefitHold, side: { says?: string }): Free | null {
    const free: Free = hold === 'loose' ? { dir: false, place: true, r: false, half: false } : { dir: true, place: true, r: true, half: true }
    const kept: string[] = []
    for (;;) {
      const fit = fitSurf(surf, xyz, free)
      const sure = fit && sureness(fit, free)
      // Of what cannot be told the direction goes first, then the size.
      if (!fit || !sure || !(sure.deg <= SURE_DEG) || !(sure.r <= SURE_MM) || !(sure.place <= SURE_MM)) {
        if (free.dir && directionOf(surf) && (!sure || !(sure.deg <= SURE_DEG) || !(sure.place <= SURE_MM))) {
          free.dir = false
          kept.push('direction')
          continue
        }
        if (free.r && surf.kind !== 'plane') {
          free.r = false
          free.half = false
          kept.push('size')
          continue
        }
        side.says = why.ran
        return null
      }
      if (fit.share < OWN_SHARE) {
        side.says = why.other
        return null
      }
      if (kept.length > 0) side.says = `the scan under it is too small a piece to tell its ${kept.join(' and ')}, which it keeps`
      return free
    }
  }
}
