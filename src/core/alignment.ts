// SPDX-License-Identifier: AGPL-3.0-only
// Datum alignment: carry the part into the global coordinate system using
// measured elements as datums — the 3-2-1 / plane-line-point workflow of CMM
// software. A primary datum levels the part onto one axis, an optional
// secondary datum clocks the remaining rotation, and an origin point (or the
// datums themselves) fixes the translation.

import type { FitData, PlaneFit, Vec3 } from './types'
import {
  identityRigid,
  reorthonormalize,
  rigidApply,
  rigidCompose,
  rigidFromAxisAngle,
  rigidFromTwist,
  rigidRotate,
  rigidRotationAngle,
  type Rigid,
} from './deviation/rigid'
import { acuteAngle, addScaled, cross, dot, normalize } from './vec'
import { choleskySolve, orthoBasis } from './fit/linalg'
import { absoluteOrientation } from './deviation/absoluteOrientation'
import { freedomWords, openFreedoms, type Hold } from './freedoms'
import { ConstructionError, evaluateConstruction } from './elements/construct'
import { MessageError, msg } from '../i18n'

/** A degenerate datum combination — its words are written for the user. */
export class AlignmentError extends MessageError {}

/** The three roles of a 3-2-1 alignment: level the part, stop it turning,
 *  set the zero point. */
export type AlignSlot = 'primary' | 'secondary' | 'origin'

/** How many points picked on the scan stand in for an element per slot —
 *  three span the levelling plane, two the rotation line, one the origin. */
export const ALIGN_PICK_COUNT: Record<AlignSlot, number> = {
  primary: 3,
  secondary: 2,
  origin: 1,
}

/** The stand-in geometry for a slot filled by picking on the scan: a plane
 *  through three points, a line through two, the point itself. Null while the
 *  picks are still incomplete.
 *
 *  The three-point plane's normal sign would otherwise depend on the order the
 *  points were clicked in — so when the surface normals at the picks come
 *  along (`towards`), the plane is turned to face the way the scanned surface
 *  does. That is what lets the UI talk about the picked face becoming the
 *  bottom or the top of the part and be right every time. */
export function fitFromAlignPicks(
  slot: AlignSlot,
  picks: Vec3[],
  modelSize: number,
  towards?: Vec3[],
): FitData | null {
  if (picks.length < ALIGN_PICK_COUNT[slot]) return null
  const pts: FitData[] = picks.map((center) => ({
    kind: 'point',
    center,
    sigma: 0,
    usedPoints: 0,
    regionSize: 0,
  }))
  try {
    if (slot === 'primary') {
      const plane = evaluateConstruction('plane-three-points', pts, [], modelSize) as PlaneFit
      const out: Vec3 = (towards ?? []).reduce<Vec3>(
        (acc, n) => [acc[0] + n[0], acc[1] + n[1], acc[2] + n[2]],
        [0, 0, 0],
      )
      if (dot(plane.normal, out) >= 0) return plane
      // Flip the normal and one basis vector together, so U × V stays N.
      return {
        ...plane,
        normal: [-plane.normal[0], -plane.normal[1], -plane.normal[2]],
        basisV: [-plane.basisV[0], -plane.basisV[1], -plane.basisV[2]],
      }
    }
    if (slot === 'secondary') return evaluateConstruction('line-two-points', pts, [], modelSize)
    return pts[0]
  } catch (e) {
    if (!(e instanceof ConstructionError)) throw e
    throw new AlignmentError(msg(slot === 'primary' ? 'align.error.pointsOnLine' : 'align.error.pointsCoincide'))
  }
}

/** A signed global axis a datum direction is mapped onto. */
export type AxisDir = 'x+' | 'x-' | 'y+' | 'y-' | 'z+' | 'z-'

export function axisIndex(a: AxisDir): number {
  return a[0] === 'x' ? 0 : a[0] === 'y' ? 1 : 2
}

function axisVector(a: AxisDir): Vec3 {
  const v: Vec3 = [0, 0, 0]
  v[axisIndex(a)] = a[1] === '+' ? 1 : -1
  return v
}

/** The direction an element contributes as a datum: a plane or circle its
 *  normal, a line, cylinder, cone or slot its axis. Points and spheres have
 *  none. */
export function datumDirection(fit: FitData): Vec3 | null {
  if (fit.kind === 'plane') return fit.normal
  if (fit.kind === 'line') return fit.dir
  if (fit.kind === 'cylinder' || fit.kind === 'cone' || fit.kind === 'slot') return fit.axis
  if (fit.kind === 'circle') return fit.normal
  return null
}

export interface DatumSpec {
  fit: FitData
  axis: AxisDir
  /** Only its direction counts: it sets the zero of no coordinate. */
  bare?: true
}

/** Below this angle two datum directions cannot clock a rotation. Matches the
 *  plane-intersection threshold in the constructions. */
const MIN_CLOCK_ANGLE = 0.2

/**
 * The rigid transform that carries the part into the global system defined by
 * the datums:
 *
 * - The primary datum's direction becomes the chosen signed axis. A plane also
 *   sets the zero of that axis (the plane lands on coordinate 0); a cylinder
 *   or line axis sets the zero of both perpendicular coordinates (the datum
 *   axis lands on the global axis line).
 * - The secondary datum's direction, projected perpendicular to the primary,
 *   becomes its chosen axis and clocks the rotation. It sets any of its
 *   coordinates the primary left open the same way.
 * - The origin point sets the zero of every coordinate the datums left open.
 *
 * With `centerOf` given (the part's bounding-box centre), any coordinate still
 * open after that is moved so the part ends up centred on it — a part fresh
 * from the scanner lands on the coordinate planes instead of keeping an
 * arbitrary offset. Without it, anything unconstrained keeps its position:
 * the rotation pivots about the primary datum's centre so the part does not
 * fly off screen.
 */
export function computeDatumAlignment(
  primary: DatumSpec,
  secondary: DatumSpec | null,
  origin: FitData | null,
  centerOf?: Vec3 | null,
): Rigid {
  const d1raw = datumDirection(primary.fit)
  if (!d1raw)
    throw new AlignmentError(msg('align.error.levelDirection'))
  const d1 = normalize(d1raw)!
  const e1 = axisVector(primary.axis)

  const m = identityRigid()

  if (secondary) {
    const d2raw = datumDirection(secondary.fit)
    if (!d2raw)
      throw new AlignmentError(msg('align.error.rotationDirection'))
    if (axisIndex(secondary.axis) === axisIndex(primary.axis))
      throw new AlignmentError(msg('align.error.sameAxis'))
    if (acuteAngle(d1, d2raw) < MIN_CLOCK_ANGLE)
      throw new AlignmentError(msg('align.error.parallel'))
    // Project the secondary direction perpendicular to the primary: the
    // primary always wins exactly, the secondary only clocks.
    const d2 = normalize(addScaled(d2raw, d1, -dot(d2raw, d1)))!
    const e2 = axisVector(secondary.axis)
    const d3 = cross(d1, d2)
    const e3 = cross(e1, e2)
    // R = Σₖ eₖ ⊗ dₖ maps the datum frame onto the global one.
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) {
        m.r[i * 3 + j] = e1[i] * d1[j] + e2[i] * d2[j] + e3[i] * d3[j]
      }
    }
  } else {
    // Minimal rotation carrying d1 onto e1.
    const axis = cross(d1, e1)
    const sin = Math.hypot(...axis)
    const cos = dot(d1, e1)
    if (sin < 1e-12) {
      if (cos < 0) {
        // Antiparallel: a half-turn about any perpendicular.
        setRotationAxisAngle(m, orthoBasis(d1)[0], Math.PI)
      }
    } else {
      setRotationAxisAngle(m, axis, Math.atan2(sin, cos))
    }
  }
  const rigid = reorthonormalize(m)

  // Translation: pivot about the primary centre, then let each datum zero the
  // coordinates it owns, and the origin point everything still open.
  const c1 = primary.fit.center
  const out = new Float64Array(3)
  rigidRotate(rigid, c1[0], c1[1], c1[2], out)
  rigid.t[0] = c1[0] - out[0]
  rigid.t[1] = c1[1] - out[1]
  rigid.t[2] = c1[2] - out[2]

  const constrained = new Set<number>()
  const zeroAt = (anchor: Vec3, coords: number[]) => {
    rigidApply(rigid, anchor[0], anchor[1], anchor[2], out)
    for (const k of coords) {
      if (constrained.has(k)) continue
      rigid.t[k] -= out[k]
      constrained.add(k)
    }
  }
  const datumCoords = (spec: DatumSpec): number[] => {
    const k = axisIndex(spec.axis)
    if (spec.bare) return []
    // A plane owns the coordinate along its normal; an axis the two across it.
    return spec.fit.kind === 'plane' ? [k] : [0, 1, 2].filter((i) => i !== k)
  }
  zeroAt(c1, datumCoords(primary))
  if (secondary) zeroAt(secondary.fit.center, datumCoords(secondary))
  if (origin) zeroAt(origin.center, [0, 1, 2])
  if (centerOf) zeroAt(centerOf, [0, 1, 2])

  return rigid
}

/** A coordinate system made by hand: its zero point, its Z and, where the
 *  turn about Z matters, its X — in the coordinates the part is in now.
 *  Directions of any length. */
export interface HandFrame {
  origin: Vec3
  z: Vec3
  x: Vec3 | null
}

/** The transform that lays a coordinate system made by hand onto the global
 *  one. Z is kept exactly and X squared to it, as a primary datum and a
 *  secondary are; without an X the part is turned no further than Z asks. */
export function computeFrameAlignment({ origin, z, x }: HandFrame): Rigid {
  const along = (v: Vec3): FitData => {
    const dir = normalize(v)
    if (!dir) throw new AlignmentError(msg('align.error.noDirection'))
    return { kind: 'line', center: origin, dir, length: 0, sigma: 0, usedPoints: 0, regionSize: 0 }
  }
  return computeDatumAlignment(
    { fit: along(z), axis: 'z+', bare: true },
    x ? { fit: along(x), axis: 'x+', bare: true } : null,
    { kind: 'point', center: origin, sigma: 0, usedPoints: 0, regionSize: 0 },
  )
}

/** A reference of a reference-point alignment: a point measured on the part
 *  — a picked point, a circle's or a sphere's centre — and where the drawing
 *  puts it. */
export interface AlignReference {
  /** As measured, in the coordinates the part is in now. */
  at: Vec3
  /** Where it belongs, in the coordinates the part is to have. */
  nominal: Vec3
  /** The directions it is held along there, of unit length and square to one
   *  another: three hold it to its place, one to a plane. */
  hold: Vec3[]
  /** How much its error counts for, against the others'. Zero is read and
   *  reported, and holds nothing. */
  weight: number
}

/** The directions a reference can be held along: the new axes by their
 *  letters, or one of its own. */
export type HoldId = 'xyz' | 'xy' | 'xz' | 'yz' | 'x' | 'y' | 'z' | 'dir'

export const HOLDS: readonly HoldId[] = ['xyz', 'x', 'y', 'z', 'xy', 'xz', 'yz', 'dir']

/** The held directions a choice stands for; `dir` is of any length. */
export function holdDirections(hold: HoldId, dir?: Vec3 | null): Vec3[] {
  if (hold !== 'dir') return [...hold].map((c) => axisVector(`${c}+` as AxisDir))
  const unit = dir && normalize(dir)
  if (!unit) throw new AlignmentError(msg('align.error.noDirection'))
  return [unit]
}

/** A reference-point alignment as the session keeps it after it is applied:
 *  what the part was laid on and how each came out. */
export interface AppliedReferences {
  rms: number
  references: {
    name: string
    nominal: Vec3
    hold: HoldId
    dir?: Vec3
    weight: number
    off: Vec3
    held: number
  }[]
}

/** How a reference came out: how far it stands from its nominal place. */
export interface ReferenceResidual {
  /** Measured less nominal, along the new X, Y and Z. */
  off: Vec3
  /** How much of that is along the directions it is held by. */
  held: number
}

export interface ReferenceAlignment {
  rigid: Rigid
  residuals: ReferenceResidual[]
  /** RMS over every held direction of the references that count. */
  rms: number
}

/** The share of the best-held freedom the least-held one must have, as a mean
 *  square: references a fortieth as wide apart one way as another still hold
 *  the turn. */
const REFERENCES_HOLD = 1 / 1600
/** Below this share of their longest spread the measured points stand on one
 *  line, whatever the drawing says. */
const REFERENCES_SPREAD = 1e-4
const REFERENCE_ITERATIONS = 60

/**
 * The part laid on its references — the reference point system of a car
 * body's drawing: each held only along the directions the drawing holds it
 * by, the weighted squares of what is left there made least. Six held
 * directions placed as a 3-2-1 are met exactly; more share the error out.
 *
 * What the references leave open is asked of the drawing's own layout, not
 * of the scan, and refused by name. The start is the pose that best lays all
 * the points on their nominal places, which is why each reference has all
 * three coordinates even where it is held along one.
 */
export function computeReferenceAlignment(references: readonly AlignReference[]): ReferenceAlignment {
  const counted = references.filter((r) => r.weight > 0)
  if (counted.length === 0) throw new AlignmentError(msg('align.error.noReferences'))
  const holds: (Hold & { from: Vec3; weight: number })[] = counted.flatMap((r) =>
    r.hold.map((dir) => ({ at: r.nominal, dir, from: r.at, weight: r.weight })),
  )
  const open = openFreedoms(holds, REFERENCES_HOLD)
  if (open) throw new AlignmentError(msg('align.error.referencesOpen', { open: freedomWords(open) }))
  const start = absoluteOrientation(counted.map((r) => r.at), counted.map((r) => r.nominal))
  if (!start || start.conditioning < REFERENCES_SPREAD) throw new AlignmentError(msg('align.error.referencesInLine'))

  // Worked out about the middle of the nominal places, with turns measured
  // by the arm the points have there, so the steps are well scaled wherever
  // the part lies and however large it is.
  const c = [0, 1, 2].map((k) => counted.reduce((s, r) => s + r.nominal[k], 0) / counted.length) as Vec3
  const arm = Math.sqrt(counted.reduce((s, r) => s + (r.nominal[0] - c[0]) ** 2 + (r.nominal[1] - c[1]) ** 2 + (r.nominal[2] - c[2]) ** 2, 0) / counted.length)
  let rigid = start.transform
  rigid.t[0] -= c[0]
  rigid.t[1] -= c[1]
  rigid.t[2] -= c[2]
  const heaviest = Math.max(...holds.map((h) => h.weight))
  let settled = false
  for (let pass = 0; pass < REFERENCE_ITERATIONS && !settled; pass++) {
    const a = new Float64Array(36)
    const b = new Float64Array(6)
    for (const h of holds) {
      const p = movePoint(rigid, h.from)
      const e = dot(p, h.dir) - (dot(h.at, h.dir) - dot(c, h.dir))
      const turn = cross(p, h.dir)
      const row = [turn[0] / arm, turn[1] / arm, turn[2] / arm, ...h.dir]
      const w = h.weight / heaviest
      for (let i = 0; i < 6; i++) {
        b[i] -= w * row[i] * e
        for (let j = 0; j < 6; j++) a[i * 6 + j] += w * row[i] * row[j]
      }
    }
    const step = choleskySolve(6, a, b)
    if (!step) throw new AlignmentError(msg('align.error.referencesUnsettled'))
    rigid = rigidCompose(rigidFromTwist([step[0] / arm, step[1] / arm, step[2] / arm], [step[3], step[4], step[5]]), rigid)
    settled = Math.hypot(...step) < 1e-10 * arm
  }
  if (!settled) throw new AlignmentError(msg('align.error.referencesUnsettled'))
  rigid = reorthonormalize(rigid)
  rigid.t[0] += c[0]
  rigid.t[1] += c[1]
  rigid.t[2] += c[2]

  const residuals = references.map((r): ReferenceResidual => {
    const p = movePoint(rigid, r.at)
    const off: Vec3 = [p[0] - r.nominal[0], p[1] - r.nominal[1], p[2] - r.nominal[2]]
    return { off, held: Math.hypot(...r.hold.map((d) => dot(off, d))) }
  })
  const squares = references.reduce((s, r, i) => s + (r.weight > 0 ? residuals[i].held ** 2 : 0), 0)
  return { rigid, residuals, rms: Math.sqrt(squares / holds.length) }
}

/** How far either side of a levelling plane another face is looked for,
 *  mm, and the widest and the narrowest half-width of the band a face's
 *  points are gathered in: three times the plane's own scatter, between
 *  the two. */
const PARALLEL_REACH = 5
const PARALLEL_BAND = 0.3
const PARALLEL_BAND_MIN = 0.1

/**
 * A face parallel to a levelling plane, a few tenths to a few millimetres
 * off it, that holds more of the scan than the plane itself — the plane may
 * be a pad's floor, a step, or a sheet's bead crowns, and the face the part
 * stands on the other one.
 *
 * `points` are scan points facing the way the plane does (thinned evenly, so
 * their count stands for area). The band is three times the scatter of the
 * points on the plane (the median distance of those within PARALLEL_BAND, as
 * a standard deviation), so a clean plane sees a face 0.3 mm off and a noisy
 * or warped one does not find its own spread; those within it are the
 * plane's own, and the densest window as wide, clear of it, is the other
 * face. Returns that face's offset along the plane's normal (mm, negative
 * behind it) and how many times the plane's points it holds — or null when
 * no such face holds half as many again.
 */
export function parallelFaceNear(points: Float32Array, center: Vec3, normal: Vec3): { offset: number; times: number } | null {
  const n = normalize(normal)
  if (!n) return null
  const ds: number[] = []
  const near: number[] = []
  for (let i = 0; i + 2 < points.length; i += 3) {
    const d = (points[i] - center[0]) * n[0] + (points[i + 1] - center[1]) * n[1] + (points[i + 2] - center[2]) * n[2]
    if (Math.abs(d) > PARALLEL_REACH) continue
    ds.push(d)
    if (Math.abs(d) <= PARALLEL_BAND) near.push(Math.abs(d))
  }
  if (near.length === 0) return null
  near.sort((a, b) => a - b)
  const band = Math.min(PARALLEL_BAND, Math.max(PARALLEL_BAND_MIN, 3 * 1.4826 * near[Math.floor(near.length / 2)]))
  const offsets: number[] = []
  let own = 0
  for (const d of ds) {
    if (Math.abs(d) <= band) own++
    else offsets.push(d)
  }
  offsets.sort((a, b) => a - b)
  // The densest window two band-widths wide, by two pointers over the sorted
  // offsets (the plane's own band leaves a gap as wide, so none straddles it).
  let best = { count: 0, from: 0, to: 0 }
  for (let lo = 0, hi = 0; lo < offsets.length; lo++) {
    while (hi < offsets.length && offsets[hi] - offsets[lo] <= 2 * band) hi++
    if (hi - lo > best.count) best = { count: hi - lo, from: lo, to: hi }
  }
  // A handful of points is no face, and one barely larger is no reason to doubt.
  if (own === 0 || best.count < 20 || best.count < 1.5 * own) return null
  let sum = 0
  for (let i = best.from; i < best.to; i++) sum += offsets[i]
  return { offset: sum / best.count, times: best.count / own }
}

/** The translation that puts the given point at 0, 0, 0 — an alignment made of
 *  nothing but a zero point, for the user who only wants to say where zero is. */
export function translationToOrigin(point: Vec3): Rigid {
  const m = identityRigid()
  m.t.set([-point[0], -point[1], -point[2]])
  return m
}

function setRotationAxisAngle(m: Rigid, axis: Vec3, angle: number): void {
  const n = normalize(axis)!
  const c = Math.cos(angle)
  const s = Math.sin(angle)
  const t = 1 - c
  const [x, y, z] = n
  m.r.set([
    t * x * x + c, t * x * y - s * z, t * x * z + s * y,
    t * x * y + s * z, t * y * y + c, t * y * z - s * x,
    t * x * z - s * y, t * y * z + s * x, t * z * z + c,
  ])
}

/** The transform of the manual move / rotate box: turn the part about the
 *  global zero point — about X, then Y, then Z — then move it. */
export function manualRigid(move: Vec3, rotateDeg: Vec3): Rigid {
  const rot = (axis: Vec3, deg: number) => rigidFromAxisAngle(axis, (deg * Math.PI) / 180)
  const m = rigidCompose(
    rot([0, 0, 1], rotateDeg[2]),
    rigidCompose(rot([0, 1, 0], rotateDeg[1]), rot([1, 0, 0], rotateDeg[0])),
  )
  m.t.set(move)
  return m
}

/** How far a transform moves the part, for the preview readout. */
export function describeRigid(m: Rigid): { rotationDeg: number; translation: number } {
  return {
    rotationDeg: (rigidRotationAngle(m) * 180) / Math.PI,
    translation: Math.hypot(m.t[0], m.t[1], m.t[2]),
  }
}

const tmp = new Float64Array(3)

function movePoint(m: Rigid, p: Vec3): Vec3 {
  rigidApply(m, p[0], p[1], p[2], tmp)
  return [tmp[0], tmp[1], tmp[2]]
}

function moveDir(m: Rigid, d: Vec3): Vec3 {
  rigidRotate(m, d[0], d[1], d[2], tmp)
  return normalize([tmp[0], tmp[1], tmp[2]]) ?? [tmp[0], tmp[1], tmp[2]]
}

/** The same element geometry, carried through a rigid transform. Residual
 *  statistics are distances and survive a rigid motion unchanged. */
export function transformFit(fit: FitData, m: Rigid): FitData {
  switch (fit.kind) {
    case 'point':
    case 'sphere':
      return { ...fit, center: movePoint(m, fit.center) }
    case 'line':
      return { ...fit, center: movePoint(m, fit.center), dir: moveDir(m, fit.dir) }
    case 'cylinder':
    case 'cone':
    case 'torus':
      return { ...fit, center: movePoint(m, fit.center), axis: moveDir(m, fit.axis) }
    case 'slot':
      return { ...fit, center: movePoint(m, fit.center), axis: moveDir(m, fit.axis), dir: moveDir(m, fit.dir) }
    case 'circle':
      return { ...fit, center: movePoint(m, fit.center), normal: moveDir(m, fit.normal) }
    case 'plane':
      return {
        ...fit,
        center: movePoint(m, fit.center),
        normal: moveDir(m, fit.normal),
        basisU: moveDir(m, fit.basisU),
        basisV: moveDir(m, fit.basisV),
      }
  }
}
