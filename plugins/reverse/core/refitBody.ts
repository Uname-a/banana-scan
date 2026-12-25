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
import { holdsTangent, insidePoints, offStretch, overFace, type Read, readSolid, refaced, RefitBroke, type Round, roundedAgain, roundsOf, surfOf, togetherOf } from './kernelRefit'
import { composeHistory, faceKindOf, parseHistory, vec, xyz } from './kernelMath'
import { HASH_BOUND, isTrap } from './kernelOps'
import type { FaceHistory, Shape, Tracked } from './kernelTypes'
import type { OcctLike } from './occtTypes'
import { meetInCorners } from './refitCorners'
import { angleTo, directionOf, driftOf, fitOf, fitSurf, type Free, LEAST_POINTS, offSurface, type RefitFace, refitSurfaces, type Relation, shiftOf, sureness, type Surf, type Tolerance, toldFrom } from './refitSurfaces'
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
/** The walls a round end runs between may lean towards one another along it
 *  by this and be taken for a taper across it, degrees. */
const TAPER_ALONG_DEG = 0.5
/** A relation holds in the body made where it is off by less than this, mm
 *  or degrees: the kernel's own rounding. */
const HOLDS = 1e-4
/** What scan a face with too little of it has further off is looked for this
 *  many times as far. */
const FURTHER = 5
/** A wall that comes out thinner or thicker by more than this share of it,
 *  with one side of it alone scanned, is told. */
const WALL_SHARE = 0.1
/** The scan of a face bows by this at least before it is called of another
 *  shape, however tight the tolerance, mm. */
const LEAST_UNLIKE_MM = 0.02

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
  /** The scan is of another shape than the face as it stands now — bowed,
   *  stepped, of another radius —, by more than the tolerance. */
  unlike?: boolean
}

/** A face too small to be one, which the refit broke at. */
export interface RefitSliver {
  /** By its hash on the body as it came. */
  from: number
  at: Vec3
  /** mm². */
  area: number
  /** Taken off, those beside it run on over it; or left where it was, and
   *  those with it. */
  way: 'off' | 'left'
}

export interface RefitReport {
  faces: RefitFaceReport[]
  /** Slivers the refit had to do something about. */
  slivers: RefitSliver[]
  /** The relations it came with, by the faces' places in `faces`. */
  relations: { kind: Relation['kind'] | 'smooth' | 'corner'; of: number[]; to?: number[]; kept: boolean; off: number }[]
  /** How much of the whole skin has scan within `reach` mm of it, percent. */
  coverPct: number
  reach: number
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

/** How far a relation is off between surfaces as they stand, the worst of
 *  its pairs: degrees, or mm for a place or a radius. */
function offRelation(r: RefitReport['relations'][number], surfs: readonly (Surf | null)[]): number {
  const own = (i: number) => surfs[i]
  if (r.kind === 'corner') return 0
  const pairs = r.to ? r.of.flatMap((a) => r.to!.map((b) => [a, b])) : r.of.slice(1).map((b) => [r.of[0], b])
  let most = 0
  for (const [i, k] of pairs) {
    const [a, b] = [own(i), own(k)]
    if (!a || !b) continue
    const [da, db] = [directionOf(a), directionOf(b)]
    const turn = da && db ? angleTo(da, db) : 0
    // An axis lies along the planes it is square to the normals of.
    const along = (a.kind === 'plane') === (b.kind === 'plane')
    const across = da ? len(addScaled(sub(a.at, b.at), da, -dot(sub(a.at, b.at), da))) : 0
    const by: Record<typeof r.kind, () => number> = {
      parallel: () => (along ? turn : 90 - turn),
      square: () => (along ? 90 - turn : turn),
      'same axis': () => Math.max(across, turn),
      'same plane': () => Math.max(Math.abs(offSurface(b, a.at)), turn),
      'same radius': () => Math.abs((a as { r: number }).r - (b as { r: number }).r),
      smooth: () => Math.max(Math.abs(Math.abs(offSurface(b, a.at)) - (a as { r: number }).r), 90 - turn),
    }
    most = Math.max(most, by[r.kind]())
  }
  return most
}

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

/** How far off a face the scan lies that is too far off to be its own, mm:
 *  the middle of what faces as it does over half of it or more. */
function furtherOff(occt: OcctLike, face: number, scan: NominalSurface, reach: number): number | null {
  const places = insidePoints(occt, face, 60)
  const hit = emptyHit()
  const offs: number[] = []
  for (const { p, n } of places) {
    if (!scan.closestFacing(p[0], p[1], p[2], n[0], n[1], n[2], FACING_COS, hit, FURTHER * reach)) continue
    const d: Vec3 = [hit.px - p[0], hit.py - p[1], hit.pz - p[2]]
    const along = dot(d, n)
    if (Math.abs(along) > 0.9 * reach && len(addScaled(d, n, -along)) < 0.3 * Math.abs(along)) offs.push(Math.abs(along))
  }
  return offs.length * 2 >= places.length && offs.length > 0 ? offs.sort((a, b) => a - b)[offs.length >> 1] : null
}

/** A cylinder held to the planes it runs on from: its axis along them all,
 *  and as far from each as its radius. Null between two that lean towards
 *  one another along it, where no cylinder runs on from both. */
function besidePlanes(tube: Extract<Surf, { kind: 'cylinder' }>, was: Extract<Surf, { kind: 'cylinder' }>, planes: readonly { was: Surf; now: Surf }[], points: ArrayLike<number>, free: Free | null): Surf | null {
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
  const slides = Boolean(free?.place) && points.length >= LEAST_POINTS * 3
  if (facing) {
    // Between two that face one another: as far from the one as from the
    // other, on the plane midway — which, where they taper, is of another
    // width at every place along them.
    const seam = cross(a.n, facing.n)
    if (len(seam) > 1e-7) {
      const along = normalize(seam)!
      if (angleTo(along, tube.dir) > TAPER_ALONG_DEG) return null
      dir = dot(along, tube.dir) < 0 ? scale(along, -1) : along
    }
    const q = addScaled(scale(a.n, a.side), facing.n, -facing.side)
    const e = a.side * a.d - facing.side * facing.d
    const across = normalize(cross(dir, q))!
    const settle = () => {
      c = addScaled(c, q, (e - dot(c, q)) / dot(q, q))
      r = a.side * (dot(c, a.n) - a.d)
    }
    settle()
    if (!(r > 0)) return null
    // The one way left to it, along the planes and across its axis.
    for (let round = 0; slides && !other && round < 20; round++) {
      const fit = fitSurf({ kind: 'cylinder', at: c, dir, r }, points, { dir: false, place: true, r: false, half: false }, across)
      if (!fit) break
      const next = toldFrom(fit.surf, c).at
      const step = len(sub(next, c))
      if (len(sub(next, tube.at)) > 5 + len(sub(c, tube.at))) break
      c = next
      settle()
      if (step < 1e-9) break
    }
    return { kind: 'cylinder', at: c, dir, r }
  } else if (other) {
    // In a corner: as far from both.
    for (let i = 0; i < 200; i++) {
      to(a)
      to(other)
    }
  } else to(a)
  const held: Surf = { kind: 'cylinder', at: c, dir, r }
  if (other || !slides) return held
  // The one way left to it, along the planes and across its axis.
  const across = normalize(cross(dir, a.n))!
  const fit = fitSurf(held, points, { dir: false, place: true, r: false, half: false }, across)
  return fit && len(sub(toldFrom(fit.surf, c).at, c)) < 5 ? { ...held, at: toldFrom(fit.surf, c).at } : held
}

const why = {
  scan: (pct: number) => `too little scan under it (${Math.round(pct)} %)`,
  // units-ok: build message, also the agent's answer
  further: (off: number, reach: number) => `; what faces as it does lies ${off.toFixed(1)} mm off, past the ${reach.toFixed(1)} mm it is looked for within`,
  // units-ok: build message, also the agent's answer
  wall: (was: number, is: number) => `; the wall from it to the scanned face behind it goes from ${was.toFixed(2)} to ${is.toFixed(2)} mm`,
  other: 'what the scan has there is no such face',
  ran: 'the scan under it does not settle where it lies',
  freeform: 'a freeform face is left where it is',
  torus: 'a torus is left where it is',
  smooth: 'it runs on smoothly from a face that stays',
  joined: 'it runs on smoothly into a face beside it, and the two are moved together only where one is flat and the other a cylinder along it',
  left: 'left, as asked',
  // units-ok: build message, also the agent's answer
  sliver: (area: number) => `a sliver of ${mm2(area)} mm² the refit breaks at when it or what it meets moves`,
  beside: 'it meets a sliver the refit breaks at when either moves',
}

/** A sliver's area in words. */
export const mm2 = (area: number) => (area < 0.001 ? 'less than 0.001' : String(Number(area.toFixed(3))))

/** A face narrower than this, twice its area over the way round it, or no
 *  larger than this, is a sliver where a refit breaks at it: what
 *  overlapping pieces, or a CAD's rounding, leave between two faces. */
const SLIVER_MM = 0.05
const SLIVER_MM2 = 0.1
/** How often a refit is tried again with one more sliver dealt with. */
const SLIVER_TRIES = 8
/** A sliver comes off where the body changes by no more than its area this
 *  thick, mm. */
const SLIVER_DEEP_MM = 1

/** What a try is told of slivers: those to take off, the faces to leave and
 *  why; and what the scan has under each face, read once for them all. */
interface Aside {
  off: ReadonlySet<number>
  leave: ReadonlyMap<number, string>
  lies: Map<number, Under>
}

/** ReKernel.refitTracked (kernel.ts), whose comment says what it does. A
 *  refit that breaks at a sliver, or beside one, is tried again with the
 *  sliver off; and where it does not come off, or that does not help, with
 *  it and the faces it meets left where they are. Nothing else is given up:
 *  one that breaks for another reason is refused with the first one's. */
export function refitBody(occt: OcctLike, kernel: ReKernel, solid: Shape, ask: RefitAsk): RefitMade {
  const lies: Aside['lies'] = new Map()
  let first: RefitBroke
  try {
    return refitOnce(occt, kernel, solid, ask, { off: new Set(), leave: new Map(), lies })
  } catch (e) {
    if (!(e instanceof RefitBroke) || !e.came) throw e
    first = e
  }
  const read = readSolid(occt, kernel, solid)
  try {
    const rounds = new Set(roundsOf(occt, read).map((r) => r.hash))
    const small = new Map<number, RefitSliver>()
    const thin = new Set(kernel.narrowFaces(solid, SLIVER_MM).map((f) => f.hash))
    for (const [h, f] of read.faces) {
      const area = occt.getSurfaceArea(f)
      if (!rounds.has(h) && (area <= SLIVER_MM2 || thin.has(h))) small.set(h, { from: h, at: vec(occt.getSurfaceCenterOfMass(f)), area, way: 'left' })
    }
    if (small.size === 0) throw first
    // The faces beside one, over a round to those the round runs between.
    const beside = (h: number): number[] => read.joints.flatMap((j) => (j.a === h ? [j.b] : j.b === h ? [j.a] : []))
    const near = (h: number): number[] => [...new Set(beside(h).flatMap((x) => (rounds.has(x) ? [x, ...beside(x)] : [x])))].filter((x) => x !== h)
    const volume = kernel.volume(solid)
    const comesOff = (hashes: readonly number[]): boolean => {
      let made: Tracked | null = null
      try {
        made = ask.without(solid, hashes)
        const area = hashes.reduce((s, h) => s + small.get(h)!.area, 0)
        return kernel.isClosedSolid(made.shape) && Math.abs(kernel.volume(made.shape) - volume) <= SLIVER_DEEP_MM * area
      } catch (e) {
        if (isTrap(e) || kernel.trapped !== null) throw e
        return false
      } finally {
        if (made) kernel.release(made.shape)
      }
    }
    // Those a sliver hangs together with, which come off with it or not at
    // all: a chamfer that runs out, and its end.
    const together = (h: number): number[] => {
      const all = [h]
      for (let i = 0; i < all.length; i++) for (const x of beside(all[i])) if (small.has(x) && !all.includes(x)) all.push(x)
      return all
    }
    for (const takes of [true, false]) {
      const off = new Set<number>()
      const left = new Set<number>()
      let broke = first
      for (let n = 0; n < SLIVER_TRIES; n++) {
        const at = broke.came ?? []
        const open = [...small.keys()].filter((h) => !off.has(h) && !left.has(h))
        const named = open.filter((h) => at.includes(h))
        const by = named.length > 0 ? named : open.filter((h) => near(h).some((x) => at.includes(x)))
        // One already left that it breaks at still: nothing more to do.
        if (by.length === 0) break
        for (const h of by) {
          if (off.has(h)) continue
          const group = [...new Set([...off, ...together(h).filter((x) => !left.has(x))])]
          if (takes && comesOff([...off, h])) off.add(h)
          else if (takes && group.length > off.size + 1 && comesOff(group)) for (const x of group) off.add(x)
          else left.add(h)
        }
        const leave = new Map<number, string>()
        for (const h of left) for (const x of near(h)) leave.set(x, why.beside)
        for (const h of left) leave.set(h, why.sliver(small.get(h)!.area))
        try {
          const made = refitOnce(occt, kernel, solid, ask, { off, leave, lies })
          made.report.slivers = [...off, ...left].map((h) => ({ ...small.get(h)!, way: off.has(h) ? 'off' : 'left' }))
          return made
        } catch (e) {
          if (!(e instanceof RefitBroke)) throw e
          broke = e
        }
      }
      // Left alone is what was tried already, where none came off.
      if (off.size === 0) break
    }
    throw first
  } finally {
    read.release()
  }
}

function refitOnce(occt: OcctLike, kernel: ReKernel, solid: Shape, ask: RefitAsk, aside: Aside): RefitMade {
  const box = kernel.extent(solid)
  const size = len(sub(box.max, box.min))
  const reach = ask.reach ?? Math.min(REACH_MM[1], Math.max(REACH_MM[0], REACH_SHARE * size))
  const made: Shape[] = []
  let whole: Read | null = null
  let read: Read | null = null
  let cameAs: ((hashes: readonly number[]) => number[]) | null = null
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
    const { lies } = aside
    for (const [h, f] of whole.faces) if (!lies.has(h)) lies.set(h, under(occt, f, rims.get(h) ?? [], ask.scan, reach))
    let rounds = roundsOf(occt, whole)

    // ---- the rounds off, the faces of one surface one ----
    let base = solid
    let first: FaceHistory = new Map()
    // The rounds that stay on the body as it is refitted, at their radius.
    let plain: readonly Round[] = []
    if (aside.off.size > 0) {
      const healed = ask.without(base, [...aside.off])
      made.push(healed.shape)
      base = healed.shape
      first = healed.history
    }
    if (rounds.length > 0) {
      const heal = (list: readonly Round[]): boolean => {
        try {
          const healed = ask.without(base, list.flatMap((r) => first.get(r.hash) ?? [r.hash]))
          made.push(healed.shape)
          base = healed.shape
          first = composeHistory(first, healed.history)
          return true
        } catch (e) {
          if (isTrap(e) || kernel.trapped !== null) throw e
          return false
        }
      }
      // All in one go; or those that run on from one another by themselves,
      // and the ones the faces do not close over — the bend of a step, whose
      // two flats never meet — kept as the cylinders they are.
      if (!heal(rounds)) {
        const kept = togetherOf(rounds, whole).filter((group, _, all) => all.length === 1 || !heal(group)).flat()
        plain = kept
        rounds = rounds.filter((r) => !kept.includes(r))
      }
    }
    const isRound = new Set(rounds.map((r) => r.hash))
    const merged = occt.unifySameDomainWithHistory(base, kernel.faceHashes(base), HASH_BOUND)
    if (kernel.isClosedSolid(merged.result as Shape)) {
      made.push(merged.result as Shape)
      base = merged.result as Shape
      first = composeHistory(first, parseHistory(merged.modified))
    } else occt.release(merged.result)
    read = readSolid(occt, kernel, base)

    // ---- each face with what the scan has under it ----
    const sources = new Map<number, number[]>([...read.faces.keys()].map((h) => [h, []]))
    for (const h of whole.faces.keys()) if (!isRound.has(h) && !aside.off.has(h)) for (const to of first.get(h) ?? [h]) sources.get(to)?.push(h)
    cameAs = (hashes) => [...new Set(hashes.flatMap((h) => sources.get(h) ?? [h]))]
    interface Side { hash: number; from: number[]; face: number; surf: Surf | null; hollow: boolean; hold: RefitHold; free: Free | null; xyz: Float64Array; coverPct: number; says?: string; middle: Vec3; blind?: boolean }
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
      const leave = from.map((h) => aside.leave.get(h)).find((x) => x !== undefined)
      if (hold === 'left') side.says = why.left
      else if (leave !== undefined) side.says = leave
      else if (!of) side.says = faceKindOf(occt.surfaceType(face)) === 'torus' ? why.torus : why.freeform
      else if (coverPct < ask.coverPct || xyz.length < 3 * LEAST_POINTS) {
        const off = coverPct < ask.coverPct ? furtherOff(occt, face, ask.scan, reach) : null
        side.says = why.scan(coverPct) + (off !== null ? why.further(off, reach) : '')
        side.blind = true
      }
      else side.free = freed(side.surf!, xyz, hold, side)
      return side
    })
    const byHash = new Map(sides.map((s, i) => [s.hash, i]))
    // Two faces that run on smoothly from one another, in a way no two moved
    // surfaces are held to, stay; and so does a plane a cylinder among them
    // runs on from, which would draw it along.
    const stuck = new Map<Side, string>()
    const joined = read.joints.filter((j) => j.smooth).map((j) => [sides[byHash.get(j.a)!], sides[byHash.get(j.b)!]])
    for (const pair of joined) if (!holdsTangent(pair[0].surf, pair[1].surf)) for (const s of pair) stuck.set(s, pair.every((x) => x.free) ? why.joined : why.smooth)
    for (const [a, b] of joined) for (const [flat, tube] of [[a, b], [b, a]]) if (holdsTangent(flat.surf, tube.surf) && flat.surf!.kind === 'plane' && stuck.has(tube) && !stuck.has(flat)) stuck.set(flat, why.smooth)
    for (const [s, says] of stuck) if (s.free) {
      s.free = null
      s.says = says
    }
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
        fitted = { surfs: sides.map((s) => (s.surf ? fitted.surfs[ofFit.indexOf(s)] : null)), relations: fitted.relations.map((r) => ({ ...r, of: r.of.map((i) => at[i]), ...(r.to ? { to: r.to.map((i) => at[i]) } : {}) })), giving: new Map([...fitted.giving].map(([i, g]) => [at[i], { ...g, ...(g.with ? { with: g.with.map((k) => at[k]) } : {}) }])) }
        break
      }
      for (const s of lost) {
        s.free = null
        s.says = why.ran
      }
      if (!sides.some((s) => s.free)) throw new RefitBroke('No face of the body is moved: the scan under its faces does not settle where they lie.', [])
    }
    const now = fitted.surfs
    const relations: RefitReport['relations'] = [...fitted.relations]
    // The planes each cylinder runs on into: the round ends of slots.
    const flats = sides.map((s) => (s.surf?.kind !== 'cylinder' ? [] : [...new Set(read!.joints.filter((j) => j.smooth && (j.a === s.hash || j.b === s.hash)).map((j) => byHash.get(j.a === s.hash ? j.b : j.a)!))].filter((k) => sides[k].surf?.kind === 'plane')))
    // Where four faces or more met in a corner, they meet in one again.
    const corners = meetInCorners(now, read.corners.map((c) => ({ at: c.at, of: c.faces.map((h) => byHash.get(h)!).filter((i) => flats[i].length === 0) })), fitted.giving, ask.tolerance)
    relations.push(...corners.map(({ of, kept, off }) => ({ kind: 'corner' as const, of, kept, off })))
    // Those of one cylinder beside the same planes — a round a notch parts —
    // are held together: a hair apart, the planes would be cut in slivers.
    const oneWith = sides.map((s, i) => {
      const own = s.surf
      if (own?.kind !== 'cylinder' || flats[i].length === 0) return i
      return sides.findIndex((o, k) => o.surf?.kind === 'cylinder' && Math.abs(o.surf.r - own.r) < 1e-6 && angleTo(o.surf.dir, own.dir) < 1e-5 && len(sub(toldFrom(o.surf, own.at).at, own.at)) < 1e-5 && flats[k].length === flats[i].length && flats[i].every((f) => flats[k].includes(f)))
    })
    const solved = new Map<number, Surf | null>()
    sides.forEach((s, i) => {
      const flat = flats[i]
      if (s.surf?.kind !== 'cylinder' || flat.length === 0 || (!s.free && flat.every((k) => !sides[k].free))) return
      const first = oneWith[i]
      if (!solved.has(first)) {
        const all = sides.filter((o, k) => oneWith[k] === first && o.free)
        const lead = all[0] ?? s
        const points = Float64Array.from(all.flatMap((o) => [...o.xyz]))
        const to = now[sides.indexOf(lead)] as Extract<Surf, { kind: 'cylinder' }>
        const asRound = plain.some((r) => s.from.includes(r.hash))
        solved.set(first, besidePlanes(asRound ? { ...to, r: s.surf.r } : to, s.surf, flat.map((k) => ({ was: sides[k].surf!, now: now[k]! })), points, lead.free))
      }
      const held = solved.get(first)!
      if (!held) throw new RefitBroke(`Moved onto the scan the two flats ${ask.named(s.from[0])} runs on from lean towards one another along it, and no cylinder runs on from both: hold them loosely, or give relations a wider angle.`, [s.hash])
      now[i] = held
      if (!s.free) s.says = `${s.says}; it goes with the faces it runs on from`
      relations.push({ kind: 'smooth', of: [i], to: flat, kept: true, off: 0 })
      // What was found on one axis with it goes there too: the hole in the
      // round end of a link.
      for (const r of fitted.relations) {
        if (r.kind !== 'same axis' || !r.kept || !r.of.includes(i)) continue
        for (const k of r.of) {
          const [own, side] = [now[k]!, sides[k]]
          if (held.kind !== 'cylinder' || k === i || flats[k].length > 0 || !side.free || (own.kind !== 'cylinder' && own.kind !== 'cone') || angleTo(own.dir, held.dir) > 1e-7) continue
          const to = toldFrom(held, own.at).at
          if (len(sub(to, own.at)) > Math.max(ask.tolerance.mm, r.off)) continue
          now[k] = fitSurf({ ...own, at: to }, side.xyz, { ...side.free, dir: false, place: false })?.surf ?? own
        }
      }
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
        // One that ran off with planes all but parallel, or is passed by
        // less than can be told, is not why.
        const inBox = (p: Vec3) => p.every((x, i) => x > box.min[i] - reach && x < box.max[i] + reach)
        const apart = corners.filter((c) => !c.kept && c.off >= 0.005 && inBox(c.at)).sort((a, b) => b.off - a.off)[0]
        // units-ok: build message, also the agent's answer
        const corner = apart ? ` The ${apart.of.length} faces that met in the corner at (${apart.at.map((x) => x.toFixed(1)).join(', ')}) pass one another there by ${apart.off.toFixed(2)} mm.` : ''
        throw new RefitBroke(`Moved onto the scan ${e.message}${corner}${who.length > 0 ? ` It breaks at ${who.join('; ')}.` : ''} ${who.length === 0 ? 'Leave some of its faces' : who.length === 1 ? 'Leave that face' : 'Leave one of them'} where ${who.length === 0 ? 'they are' : 'it is'}, ${e.faces.some((h) => sides[byHash.get(h) ?? -1]?.hold === 'tight') ? `or hold ${who.length === 0 ? 'them' : 'it'} loosely` : 'and the faces it meets with it'} (faces, in holds).`, e.faces)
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
      const stands = sides.map((s) => (last.history.get(s.hash) ?? [s.hash]).find((h) => handles.has(h)) ?? -1)
      // The walls a face with no scan of its own is one side of, the other
      // side moved.
      sides.forEach((s) => {
        if (!s.blind || s.surf?.kind !== 'plane') return
        const flat = s.surf
        let wall: [number, number] | null = null
        sides.forEach((o, k) => {
          const to = now[k]
          if (!moves.has(o.hash) || o.surf?.kind !== 'plane' || to?.kind !== 'plane' || dot(o.surf.dir, flat.dir) > -0.9999) return
          const thick = -offSurface(flat, o.middle)
          if (!(thick > 1e-6) || (wall && thick >= wall[0]) || (!overFace(occt, s.face, o.middle) && !overFace(occt, o.face, s.middle))) return
          wall = [thick, thick + offSurface(to, toldFrom(o.surf, o.middle).at) * -1]
        })
        if (wall && Math.abs(wall[1] - wall[0]) > WALL_SHARE * wall[0]) s.says += why.wall(wall[0], wall[1])
      })
      // What the relations come to in the body as it stands: a radius taken
      // from a slot's two walls, or a face the kernel made its own way, may
      // have undone one.
      const standing = stands.map((h, i) => (handles.has(h) ? surfOf(occt, handles.get(h)!)?.surf : null) ?? now[i] ?? sides[i].surf)
      for (const r of relations) {
        if (!r.kept) continue
        const off = offRelation(r, standing)
        if (off > HOLDS) Object.assign(r, { kept: false, off })
      }
      // Of what is not the shape its face is, the scan lies off it together.
      const unlike = (surf: Surf, xyz: Float64Array) => driftOf(surf, xyz) > Math.max(ask.tolerance.mm, LEAST_UNLIKE_MM)
      const faces: RefitFaceReport[] = sides.map((s, i) => {
        const hash = stands[i]
        const to = now[i] ?? s.surf
        const moved = moves.has(s.hash)
        const d = s.surf && to ? shiftOf(s.surf, to, s.middle) : { mm: 0, deg: 0 }
        const some = s.xyz.length > 0 && s.surf && to
        const face = handles.get(hash)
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
          ...(some ? { before: fitOf(offsOf(s.surf!, s.xyz)), after: fitOf(offsOf(to!, s.xyz)), ...(unlike(to!, s.xyz) ? { unlike: true } : {}) } : {}),
          // One that stays with no numbers of its own: as the kernel has it.
          ...(!s.surf && s.xyz.length > 0 && face !== undefined ? stayedOff(face, s.xyz) : {}),
        }
      })
      for (const r of rounds) {
        const u = lies.get(r.hash)!
        // A round may stand as several faces, by a seam or a notch in it.
        const own = (last.faces?.get(r.hash) ?? []).filter((h) => handles.has(h))
        const hash = own[0] ?? -1
        const face = handles.get(hash)
        const [a, b] = [r.at, face === undefined ? r.at : vec(occt.projectPointOnFace(face, xyz(r.at)))]
        const read = own.map((h) => ({ face: handles.get(h)!, xyz: under(occt, handles.get(h)!, [], ask.scan, reach).xyz })).filter((x) => x.xyz.length > 0)
        const lying = Float64Array.from(read.flatMap((x) => [...x.xyz]))
        const after = read.length > 0 ? fitOf(read.flatMap((x) => [...offsOfFace(occt, x.face, x.xyz)])) : null
        const tube = face === undefined ? null : surfOf(occt, face)?.surf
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
          ...(after ? { after } : {}),
          ...(after && r.kind !== 'corner' && (tube ? unlike(tube, lying) : after.rms > 2 * Math.max(ask.tolerance.mm, LEAST_UNLIKE_MM)) ? { unlike: true } : {}),
        })
      }
      made.splice(made.indexOf(last.shape), 1)
      const areas = [...whole.faces].map(([h, f]) => ({ h, area: occt.getSurfaceArea(f) }))
      const coverPct = areas.reduce((n, a) => n + a.area * lies.get(a.h)!.coverPct, 0) / (areas.reduce((n, a) => n + a.area, 0) || 1)
      return { shape: last.shape, history, report: { faces, slivers: [], relations, coverPct, reach } }
    } finally {
      for (const f of handles.values()) occt.release(f)
    }
  } catch (e) {
    if (e instanceof RefitBroke && cameAs) e.came = cameAs(e.faces)
    throw e
  } finally {
    whole?.release()
    read?.release()
    kernel.release(...made)
  }

  function stayedOff(face: number, points: Float64Array): Pick<RefitFaceReport, 'before' | 'after' | 'unlike'> {
    const off = fitOf(offsOfFace(occt, face, points))
    return { before: off, after: off, ...(off.rms > 2 * Math.max(ask.tolerance.mm, LEAST_UNLIKE_MM) ? { unlike: true } : {}) }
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
      if (kept.length > 0) side.says = `the scan under it does not settle its ${kept.join(' and ')}, which it keeps`
      return free
    }
  }
}
