// SPDX-License-Identifier: AGPL-3.0-only
//
// GD&T tolerances — the second family of dimensions (see dimensions.ts). A
// form tolerance asks how far one element's surface strays from its ideal
// shape; an orientation or a location tolerance asks how the element stands
// to a datum. Every value is the width — or, about an axis, the diameter —
// of the narrowest tolerance zone that would still hold the feature: the
// number a feature control frame is compared against.
//
// What the feature *is* follows ISO 1101. A plane is its measured surface,
// so a plane's parallelism is read off the scan points its fit rests on and
// includes the face's own flatness. A cylinder, a cone or a line is its axis,
// the derived feature, taken as the fitted straight line over the fitted
// length. A sphere or a circle stands by its centre. A form tolerance is the
// minimum zone of the points the fit rests on (fit/minZone), which the
// least-squares fit's own peak-to-peak only bounds from above. A fit that
// keeps no points (a circle through picked points, or off a section's sheet)
// carries the zone it took when it was made; one with neither (a fit whose
// surface is not on the scan yet) falls back on the peak to peak and says
// so.
//
// Straightness and run-out are read off the scan's points in sections and
// lines (fit/turned), and a scan does not always see the whole of one. A
// value is then the least it can be — a wall over its limit is over it
// whatever the unseen part does, but one under it is not known to pass — and
// says so (DimensionValue.atLeast). With no section seen whole there is no
// value at all. A position is read in the frame its datums make
// (datumFrame).

import type { DimensionTypeInfo, DimensionValue } from './dimensions'
import type { ElementKind, FitData, PlaneFit, Vec3 } from './types'
import { EXTENT_MARGIN, locatingPoint, refAxis, refPoint, type AxisRef } from './elements/refs'
import { orthoBasis } from './fit/linalg'
import { minimumZone, type ZoneShape } from './fit/minZone'
import {
  axisStraightness,
  faceStraightness,
  runout,
  seenEnough,
  wallStraightness,
  type Runout,
  type Straightness,
} from './fit/turned'
import { datumFrame, dirInFrame, inFrame, type DatumFrame, type Freedom } from './datumFrame'
import { fmtLen, type DisplayUnits } from './units'
import { msg, type Message } from '../i18n'
import {
  acuteAngle,
  addScaled,
  cross,
  dot,
  footOnLine,
  len,
  normalize,
  paramOnLine,
  scale,
  sub,
} from './vec'

export const TOLERANCE_TYPES: readonly DimensionTypeInfo[] = [
  {
    id: 'form-flatness',
    family: 'tolerance',
    group: 'form',
    label: msg('tol.type.form-flatness'),
    stem: msg('tol.type.form-flatness'),
    unit: 'mm', // units-ok: the value's kind, an id — printed through unitWord
    hint: msg('tol.type.form-flatness.hint'),
    slots: [{ roles: ['plane'], label: msg('kind.plane') }],
  },
  {
    id: 'form-cylindricity',
    family: 'tolerance',
    group: 'form',
    label: msg('tol.type.form-cylindricity'),
    stem: msg('tol.type.form-cylindricity'),
    unit: 'mm', // units-ok: the value's kind, an id — printed through unitWord
    hint: msg('tol.type.form-cylindricity.hint'),
    slots: [{ roles: ['axis'], kinds: ['cylinder'], label: msg('kind.cylinder') }],
  },
  {
    id: 'form-circularity',
    family: 'tolerance',
    group: 'form',
    label: msg('tol.type.form-circularity'),
    stem: msg('tol.type.form-circularity'),
    unit: 'mm', // units-ok: the value's kind, an id — printed through unitWord
    hint: msg('tol.type.form-circularity.hint'),
    slots: [{ roles: ['point'], kinds: ['circle'], label: msg('kind.circle') }],
  },
  {
    id: 'form-sphericity',
    family: 'tolerance',
    group: 'form',
    label: msg('tol.type.form-sphericity'),
    stem: msg('tol.type.form-sphericity'),
    unit: 'mm', // units-ok: the value's kind, an id — printed through unitWord
    hint: msg('tol.type.form-sphericity.hint'),
    slots: [{ roles: ['point'], kinds: ['sphere'], label: msg('kind.sphere') }],
  },
  {
    id: 'form-straightness',
    family: 'tolerance',
    group: 'form',
    label: msg('tol.type.form-straightness'),
    stem: msg('tol.type.form-straightness'),
    unit: 'mm', // units-ok: the value's kind, an id — printed through unitWord
    hint: msg('tol.type.form-straightness.hint'),
    slots: [
      { roles: ['plane', 'axis'], kinds: ['cylinder', 'cone', 'plane'], label: msg('dim.slot.feature') },
    ],
  },
  {
    id: 'form-straightness-axis',
    family: 'tolerance',
    group: 'form',
    label: msg('tol.type.form-straightness-axis'),
    stem: msg('tol.type.form-straightness-axis'),
    unit: 'mm', // units-ok: the value's kind, an id — printed through unitWord
    hint: msg('tol.type.form-straightness-axis.hint'),
    slots: [
      { roles: ['axis'], kinds: ['cylinder', 'cone'], label: msg('dim.slot.feature') },
    ],
  },
  {
    id: 'orient-parallelism',
    family: 'tolerance',
    group: 'orientation',
    label: msg('tol.type.orient-parallelism'),
    stem: msg('tol.type.orient-parallelism'),
    unit: 'mm', // units-ok: the value's kind, an id — printed through unitWord
    hint: msg('tol.type.orient-parallelism.hint'),
    slots: [
      { roles: ['plane', 'axis'], label: msg('dim.slot.feature') },
      { roles: ['plane', 'axis'], label: msg('dim.slot.datum') },
    ],
  },
  {
    id: 'orient-perpendicularity',
    family: 'tolerance',
    group: 'orientation',
    label: msg('tol.type.orient-perpendicularity'),
    stem: msg('tol.type.orient-perpendicularity'),
    unit: 'mm', // units-ok: the value's kind, an id — printed through unitWord
    hint: msg('tol.type.orient-perpendicularity.hint'),
    slots: [
      { roles: ['plane', 'axis'], label: msg('dim.slot.feature') },
      { roles: ['plane', 'axis'], label: msg('dim.slot.datum') },
    ],
  },
  {
    id: 'orient-angularity',
    family: 'tolerance',
    group: 'orientation',
    label: msg('tol.type.orient-angularity'),
    stem: msg('tol.type.orient-angularity'),
    unit: 'mm', // units-ok: the value's kind, an id — printed through unitWord
    hint: msg('tol.type.orient-angularity.hint'),
    slots: [
      { roles: ['plane', 'axis'], label: msg('dim.slot.feature') },
      { roles: ['plane', 'axis'], label: msg('dim.slot.datum') },
    ],
  },
  {
    id: 'loc-coaxiality',
    family: 'tolerance',
    group: 'location',
    label: msg('tol.type.loc-coaxiality'),
    stem: msg('tol.type.loc-coaxiality'),
    unit: 'mm', // units-ok: the value's kind, an id — printed through unitWord
    hint: msg('tol.type.loc-coaxiality.hint'),
    slots: [
      {
        roles: ['axis', 'point'],
        kinds: ['cylinder', 'cone', 'line', 'sphere', 'circle'],
        label: msg('dim.slot.feature'),
      },
      { roles: ['axis'], label: msg('dim.slot.datumAxis') },
    ],
  },
  {
    id: 'loc-position',
    family: 'tolerance',
    group: 'location',
    label: msg('tol.type.loc-position'),
    stem: msg('tol.type.loc-position'),
    unit: 'mm', // units-ok: the value's kind, an id — printed through unitWord
    hint: msg('tol.type.loc-position.hint'),
    slots: [
      { roles: ['axis', 'point', 'plane'], label: msg('dim.slot.feature') },
      { roles: ['plane', 'axis'], label: msg('tol.slot.datumA'), optional: true },
      { roles: ['plane', 'axis', 'point'], label: msg('tol.slot.datumB'), optional: true },
      { roles: ['plane', 'axis', 'point'], label: msg('tol.slot.datumC'), optional: true },
    ],
  },
  {
    id: 'runout-circular',
    family: 'tolerance',
    group: 'runout',
    label: msg('tol.type.runout-circular'),
    stem: msg('tol.type.runout-circular'),
    unit: 'mm', // units-ok: the value's kind, an id — printed through unitWord
    hint: msg('tol.type.runout-circular.hint'),
    slots: [
      { roles: ['axis', 'plane'], kinds: ['cylinder', 'cone', 'plane'], label: msg('dim.slot.feature') },
      { roles: ['axis'], label: msg('dim.slot.datumAxis') },
    ],
  },
  {
    id: 'runout-total',
    family: 'tolerance',
    group: 'runout',
    label: msg('tol.type.runout-total'),
    stem: msg('tol.type.runout-total'),
    unit: 'mm', // units-ok: the value's kind, an id — printed through unitWord
    hint: msg('tol.type.runout-total.hint'),
    slots: [
      { roles: ['axis', 'plane'], kinds: ['cylinder', 'plane'], label: msg('dim.slot.feature') },
      { roles: ['axis'], label: msg('dim.slot.datumAxis') },
    ],
  },
]

/** Where a position tolerance's feature should be, in its datums' frame. */
export interface TruePosition {
  /** The basic X, Y and Z, mm; null for one the drawing does not hold. */
  at: [number | null, number | null, number | null]
  /** The basic direction of an axis, or of a face's normal, in the frame —
   *  the frame's own axis nearest the feature's where there is none. Its
   *  length says nothing. */
  dir?: Vec3
}

export interface ToleranceOptions {
  /** The basic angle of an angularity, in degrees. */
  basic?: number
  /** The basic dimensions of a position. */
  position?: TruePosition
  /** Per slot: the scan points the element's fit rests on, packed x y z in
   *  the frame the elements are in — or null where there are none. A form
   *  tolerance reads them for its minimum zone, an orientation tolerance on a
   *  plane for the face's spread. */
  surfaces?: readonly (Float32Array | null)[]
  /** What the value and its detail are written in — millimetres unless the
   *  screen asks otherwise. */
  units?: DisplayUnits
}

const DEG = Math.PI / 180
/** Under this much arc a fitted axis is only weakly placed — the same
 *  threshold the element panel warns at. */
const WEAK_ARC_DEG = 90
/** Of a slot's round end, half a turn of it there to be seen. */
export const WEAK_END_DEG = 120

const lengthIn = (units: DisplayUnits) => (v: number): string => fmtLen(v, units, 3)
const deg = (v: number): string => `${v.toFixed(3)}°`
const invalid = (label: Message, why: Message): DimensionValue => ({ label, invalid: why })

/** Several caveats as one: sentence after sentence, each its own entry.
 *  Undefined for none. */
export function sentences(parts: readonly Message[]): Message | undefined {
  return parts.length ? parts.reduce((a, b) => msg('dim.join.sentences', { a, b })) : undefined
}

/** Rodrigues: `v` turned by `angle` about the unit axis `k`. */
function rotate(v: Vec3, k: Vec3, angle: number): Vec3 {
  const c = Math.cos(angle)
  const s = Math.sin(angle)
  const kv = cross(k, v)
  const kd = dot(k, v) * (1 - c)
  return [
    v[0] * c + kv[0] * s + k[0] * kd,
    v[1] * c + kv[1] * s + k[1] * kd,
    v[2] * c + kv[2] * s + k[2] * kd,
  ]
}

/** The spread of a point set along a direction: max minus min projection. */
function extentAlong(points: Float32Array, u: Vec3): number {
  let lo = Infinity
  let hi = -Infinity
  for (let i = 0; i + 2 < points.length; i += 3) {
    const d = points[i] * u[0] + points[i + 1] * u[1] + points[i + 2] * u[2]
    if (d < lo) lo = d
    if (d > hi) hi = d
  }
  return hi > lo ? hi - lo : 0
}

/** The spread of a plane's drawn patch along a direction — its four corners. */
function extentOfPatch(plane: PlaneFit, u: Vec3): number {
  return 2 * (Math.abs(dot(plane.basisU, u)) * plane.extentU + Math.abs(dot(plane.basisV, u)) * plane.extentV)
}

function axisEnds(axis: AxisRef): [Vec3, Vec3] {
  return [
    addScaled(axis.origin, axis.dir, -axis.halfLength),
    addScaled(axis.origin, axis.dir, axis.halfLength),
  ]
}

/** The arc warning for a fitted axis that rests on too little wall. */
function weakArc(fit: FitData, what: 'feature' | 'datum'): Message | undefined {
  if ((fit.kind === 'cylinder' || fit.kind === 'cone') && fit.coverage < WEAK_ARC_DEG)
    return msg(`tol.warn.weakArc.${what}`, { deg: Math.round(fit.coverage) })
  if (fit.kind === 'slot' && Math.min(...fit.endCoverage) < WEAK_END_DEG)
    return msg(`tol.warn.weakEnds.${what}`, { deg: Math.round(Math.min(...fit.endCoverage)) })
  return undefined
}

type FormType = 'form-flatness' | 'form-cylindricity' | 'form-circularity' | 'form-sphericity'

/** The kind of element each form tolerance is a property of. */
const FORM_KIND: Record<FormType, ElementKind> = {
  'form-flatness': 'plane',
  'form-cylindricity': 'cylinder',
  'form-circularity': 'circle',
  'form-sphericity': 'sphere',
}

/** The shape a form tolerance's zone is built round, from the fit. */
function zoneShape(fit: FitData): ZoneShape | null {
  if (fit.kind === 'plane') return { kind: 'plane', center: fit.center, normal: fit.normal }
  if (fit.kind === 'sphere') return { kind: 'sphere', center: fit.center }
  if (fit.kind === 'cylinder') return { kind: 'cylinder', center: fit.center, axis: fit.axis }
  return null
}

/** Minimum zones already found, per fit and the number of points they were
 *  found on: the dimensions are evaluated again on every change to the
 *  store, and a fit's points only change with the fit. */
const zones = new WeakMap<FitData, { points: number; width: number | null }>()

function zoneWidth(fit: FitData, surface: Float32Array): number | null {
  const points = Math.floor(surface.length / 3)
  const kept = zones.get(fit)
  if (kept && kept.points === points) return kept.width
  const shape = zoneShape(fit)
  const width = shape ? (minimumZone(surface, shape)?.width ?? null) : null
  zones.set(fit, { points, width })
  return width
}

function formValue(
  type: FormType,
  fit: FitData | undefined,
  units: DisplayUnits,
  surface: Float32Array | null | undefined,
): DimensionValue {
  const label = msg(`tol.type.${type}`)
  if (!fit) return invalid(label, msg('dim.invalid.missing'))
  if (fit.kind !== FORM_KIND[type]) return invalid(label, msg(`tol.invalid.kind.${type}`))
  if (fit.formError === undefined) return invalid(label, msg('tol.invalid.noFormError'))
  // Off the points the fit kept on the scan; else as the fit took it, for
  // one that keeps no points (picked, or off a section's sheet).
  const fromSurface = surface ? zoneWidth(fit, surface) : null
  const width = fromSurface ?? fit.zoneWidth ?? null
  if (width !== null) {
    const points = fromSurface !== null ? Math.floor(surface!.length / 3) : fit.usedPoints
    return {
      label,
      value: fmtLen(width, units, 3),
      raw: width,
      anchor: fit.center,
      detail: msg('tol.detail.minZone', { n: points, peak: fmtLen(fit.formError, units, 3) }),
    }
  }
  return {
    label,
    value: fmtLen(fit.formError, units, 3),
    raw: fit.formError,
    anchor: fit.center,
    detail: msg('tol.detail.peak', { n: fit.usedPoints }),
  }
}

/** A toleranced feature or a datum, reduced to the direction the zone is
 *  built from: a plane's normal, or an axis. */
type Oriented =
  | { kind: 'plane'; dir: Vec3; plane: PlaneFit }
  | { kind: 'axis'; dir: Vec3; axis: AxisRef }

function orientedOf(fit: FitData | undefined): Oriented | null {
  if (!fit) return null
  if (fit.kind === 'plane') return { kind: 'plane', dir: fit.normal, plane: fit }
  const axis = refAxis(fit)
  return axis ? { kind: 'axis', dir: axis.dir, axis } : null
}

/**
 * Parallelism, perpendicularity and angularity are one measurement at three
 * basic angles: 0°, 90°, or the one typed. From the datum's direction and
 * the basic angle comes the ideal direction the feature should have; the
 * zone is bounded by two planes normal to it (a plane feature) or containing
 * it (an axis feature), and the value is how far the feature spreads across
 * that zone. The angle is unsigned, as on a drawing: the feature's direction
 * is folded onto the datum's side first, so a face at 150° reads as one at
 * 30°, and the ideal is turned from the datum *towards* the feature. The
 * basic angle is folded the same way: 150° is 30°.
 */
function orientation(
  type: 'orient-parallelism' | 'orient-perpendicularity' | 'orient-angularity',
  basic: number,
  fits: readonly FitData[],
  surfaces: ToleranceOptions['surfaces'],
  units: DisplayUnits,
): DimensionValue {
  const label = msg(`tol.type.${type}`)
  const feature = orientedOf(fits[0])
  const datum = orientedOf(fits[1])
  if (!feature || !datum) return invalid(label, msg('dim.invalid.missing'))

  const f = dot(feature.dir, datum.dir) < 0 ? scale(feature.dir, -1) : feature.dir
  // Directions folded onto one side lie within 90° of each other: so does
  // the basic angle, folded.
  const turn = ((basic % 180) + 180) % 180
  const folded = turn > 90 ? 180 - turn : turn
  // A plane against a plane, or an axis against an axis, sit at the basic
  // angle by their own directions; mixed pairs are a quarter turn off it —
  // an axis parallel to a plane is perpendicular to the plane's normal.
  const rho = (feature.kind === datum.kind ? folded : 90 - folded) * DEG
  const hinge = normalize(cross(datum.dir, f)) ?? orthoBasis(datum.dir)[0]
  const ideal = rotate(datum.dir, hinge, rho)
  // A plane spreads across its zone along the ideal normal; an axis across
  // the planes that contain the ideal line, so at right angles to it within
  // the plane it is tilted in.
  const zoneNormal = feature.kind === 'plane' ? ideal : cross(hinge, ideal)
  const off = acuteAngle(f, ideal)

  let raw: number
  const warnings: Message[] = []
  if (feature.kind === 'plane') {
    const surface = surfaces?.[0]
    if (surface && surface.length >= 3) raw = extentAlong(surface, zoneNormal)
    else {
      raw = extentOfPatch(feature.plane, zoneNormal)
      warnings.push(msg('tol.warn.patchCorners'))
    }
  } else {
    const [a, b] = axisEnds(feature.axis)
    raw = Math.abs(dot(sub(b, a), zoneNormal))
  }
  const weakFeature = weakArc(fits[0], 'feature')
  const weakDatum = weakArc(fits[1], 'datum')
  if (weakFeature) warnings.push(weakFeature)
  if (weakDatum) warnings.push(weakDatum)

  const detail =
    type === 'orient-parallelism'
      ? msg('tol.detail.offParallel', { angle: deg(off) })
      : type === 'orient-perpendicularity'
        ? msg('tol.detail.offSquare', { angle: deg(off) })
        : msg('tol.detail.offBasic', { angle: deg(off), basic: basic.toFixed(2) })
  return {
    label,
    value: fmtLen(raw, units, 3),
    raw,
    anchor: feature.kind === 'plane' ? feature.plane.center : feature.axis.origin,
    detail,
    warning: sentences(warnings),
  }
}

/** Twice the furthest the feature strays from the datum axis: a sphere or a
 *  circle by its centre, anything with an axis by the two ends of its fitted
 *  length — a tilted axis strays most at an end. */
function coaxiality(fits: readonly FitData[], units: DisplayUnits): DimensionValue {
  const mm = lengthIn(units)
  const feature = fits[0]
  const datum = fits[1] ? refAxis(fits[1]) : null
  if (!feature || !datum) return invalid(msg('tol.type.loc-coaxiality'), msg('dim.invalid.missing'))
  const centre =
    feature.kind === 'sphere' || feature.kind === 'circle' || feature.kind === 'point'
      ? refPoint(feature)
      : null
  const axis = centre ? null : refAxis(feature)
  if (!centre && !axis) return invalid(msg('tol.type.loc-coaxiality'), msg('tol.invalid.noAxisOrCentre'))
  const label = centre ? msg('tol.label.concentricity') : msg('tol.type.loc-coaxiality')
  const probes = centre ? [centre] : axisEnds(axis!)

  let worst = -1
  let at: Vec3 = probes[0]
  let beyond = false
  const offsets: number[] = []
  for (const p of probes) {
    const d = len(sub(p, footOnLine(p, datum.origin, datum.dir)))
    offsets.push(d)
    if (d > worst) {
      worst = d
      at = p
    }
    if (Math.abs(paramOnLine(p, datum.origin, datum.dir)) > datum.halfLength * EXTENT_MARGIN)
      beyond = true
  }
  const raw = 2 * worst
  const warnings: Message[] = []
  if (beyond) warnings.push(msg('tol.warn.beyondDatum'))
  const weakFeature = weakArc(feature, 'feature')
  const weakDatum = weakArc(fits[1], 'datum')
  if (weakFeature) warnings.push(weakFeature)
  if (weakDatum) warnings.push(weakDatum)
  return {
    label,
    value: `Ø ${mm(raw)}`,
    raw,
    anchor: at,
    detail: centre
      ? msg('tol.detail.centreOff', { offset: mm(offsets[0]) })
      : msg('tol.detail.axisEndsOff', { a: mm(offsets[0]), b: mm(offsets[1]) }),
    warning: sentences(warnings),
  }
}

/** The surface a feature was fitted on, mm² — what its points' spacing is
 *  worked out from. */
function surfaceArea(fit: FitData): number {
  if (fit.kind === 'plane') return 4 * fit.extentU * fit.extentV
  if (fit.kind === 'cylinder' || fit.kind === 'cone')
    return ((2 * Math.PI * fit.radius * fit.length) / Math.cos(coneAngle(fit))) * (Math.max(fit.coverage, 1) / 360)
  return 0
}

const coneAngle = (fit: FitData): number => (fit.kind === 'cone' ? fit.halfAngle * DEG : 0)

/** What a reading off a feature's surface came to, kept per fit as the zones
 *  above are, and per what it was read about. */
const readings = new WeakMap<FitData, Map<string, { points: number; about: FitData | null; got: unknown }>>()

function kept<T>(fit: FitData, what: string, about: FitData | null, surface: Float32Array, read: () => T): T {
  const mine = readings.get(fit) ?? new Map<string, { points: number; about: FitData | null; got: unknown }>()
  readings.set(fit, mine)
  const old = mine.get(what)
  if (old && old.points === surface.length && old.about === about) return old.got as T
  const got = read()
  mine.set(what, { points: surface.length, about, got })
  return got
}

/** A value that may only be the least the feature strays: said so, and why,
 *  where too little of it was seen for the worst place to be known. */
function seenValue(raw: number, seen: { sections: number; whole: number } | null, diameter: boolean, units: DisplayUnits, why: (n: { n: number; of: number }) => Message) {
  const part = seen && !seenEnough(seen) ? why({ n: seen.sections - seen.whole, of: seen.sections }) : undefined
  const text = `${diameter ? 'Ø ' : ''}${fmtLen(raw, units, 3)}`
  return { value: part ? `≥ ${text}` : text, raw, ...(part ? { atLeast: part } : {}) }
}

/** The straightness of a surface's lines: a wall's along its axis, a face's
 *  along and across its patch, the worse of the two standing. */
function lineStraightness(fit: FitData | undefined, units: DisplayUnits, surface: Float32Array | null | undefined): DimensionValue {
  const label = msg('tol.type.form-straightness')
  const mm = lengthIn(units)
  if (!fit) return invalid(label, msg('dim.invalid.missing'))
  if (fit.kind !== 'cylinder' && fit.kind !== 'cone' && fit.kind !== 'plane') return invalid(label, msg('tol.invalid.kind.form-straightness'))
  if (!surface?.length) return invalid(label, msg('tol.invalid.noSurface'))
  if (fit.kind === 'plane') {
    const [u, v] = kept(fit, 'lines', null, surface, () =>
      [fit.basisU, fit.basisV].map((along) => faceStraightness(surface, fit.center, fit.normal, along, surfaceArea(fit))),
    )
    if (!u || !v) return invalid(label, msg('tol.invalid.fewPoints'))
    const [long, short] = fit.extentU >= fit.extentV ? [u, v] : [v, u]
    return {
      label,
      ...seenValue(Math.max(u.width, v.width), null, false, units, () => label),
      anchor: fit.center,
      detail: msg('tol.detail.lines.face', { long: mm(long.width), short: mm(short.width) }),
    }
  }
  const got: Straightness | null = kept(fit, 'lines', null, surface, () =>
    wallStraightness(surface, fit.center, fit.axis, fit.radius, Math.tan(coneAngle(fit)), surfaceArea(fit)),
  )
  if (!got) return invalid(label, msg('tol.invalid.noLine'))
  return {
    label,
    ...seenValue(got.width, got, false, units, (n) => msg('tol.warn.unseen.lines', n)),
    anchor: fit.center,
    detail: msg('tol.detail.lines.wall', { n: got.sections }),
  }
}

/** The straightness of a bore's or a pin's axis: the diameter that holds the
 *  centres of its sections. */
function medianStraightness(fit: FitData | undefined, units: DisplayUnits, surface: Float32Array | null | undefined): DimensionValue {
  const label = msg('tol.type.form-straightness-axis')
  if (!fit) return invalid(label, msg('dim.invalid.missing'))
  if (fit.kind !== 'cylinder' && fit.kind !== 'cone') return invalid(label, msg('tol.invalid.kind.form-straightness-axis'))
  if (!surface?.length) return invalid(label, msg('tol.invalid.noSurface'))
  const got = kept(fit, 'axis', null, surface, () =>
    axisStraightness(surface, fit.center, fit.axis, Math.tan(coneAngle(fit)), surfaceArea(fit)),
  )
  if (!got) return invalid(label, msg('tol.invalid.noCentres'))
  return {
    label,
    ...seenValue(got.width, got, true, units, (n) => msg('tol.warn.unseen.centres', n)),
    anchor: fit.center,
    detail: msg('tol.detail.centres', { n: got.whole }),
  }
}

/** A feature leaning further than this off its datum axis does not turn
 *  about it, degrees: its run-out would be the lean and nothing else. */
const TURNED_MAX_DEG = 10

/** Circular and total run-out: the feature's surface as a dial reads it with
 *  the part turned about the datum axis. */
function runoutValue(type: 'runout-circular' | 'runout-total', fits: readonly FitData[], surfaces: ToleranceOptions['surfaces'], units: DisplayUnits): DimensionValue {
  const label = msg(`tol.type.${type}`)
  const fit = fits[0]
  const datum = fits[1] ? refAxis(fits[1]) : null
  const surface = surfaces?.[0]
  const mm = lengthIn(units)
  const total = type === 'runout-total'
  if (!fit || !datum) return invalid(label, msg('dim.invalid.missing'))
  if (fit.kind !== 'plane' && fit.kind !== 'cylinder' && (total || fit.kind !== 'cone')) return invalid(label, msg(`tol.invalid.kind.${type}`))
  const dir = fit.kind === 'plane' ? fit.normal : fit.axis
  const off = acuteAngle(dir, datum.dir)
  const aside = fit.kind === 'plane' ? 0 : len(sub(fit.center, footOnLine(fit.center, datum.origin, datum.dir)))
  if (off > TURNED_MAX_DEG || (fit.kind !== 'plane' && aside >= fit.radius)) return invalid(label, msg('tol.invalid.notTurned'))
  if (!surface?.length) return invalid(label, msg('tol.invalid.noSurface'))
  const got: Runout | null = kept(fit, 'runout', fits[1], surface, () =>
    runout(
      surface,
      fit.kind === 'cone'
        ? { kind: 'cone', slope: Math.tan(coneAngle(fit)) * (dot(fit.axis, datum.dir) < 0 ? -1 : 1) }
        : { kind: fit.kind },
      datum.origin,
      datum.dir,
      surfaceArea(fit),
    ),
  )
  if (!got) return invalid(label, msg('tol.invalid.noTurn'))
  const warnings: Message[] = []
  const reach = fit.kind === 'plane' ? [fit.center] : axisEnds(refAxis(fit)!)
  if (reach.some((p) => Math.abs(paramOnLine(p, datum.origin, datum.dir)) > datum.halfLength * EXTENT_MARGIN)) warnings.push(msg('tol.warn.beyondDatum'))
  const weakDatum = weakArc(fits[1], 'datum')
  if (weakDatum) warnings.push(weakDatum)
  return {
    label,
    ...seenValue(total ? got.total : got.circular, got, false, units, (n) => msg('tol.warn.unseen.turns', n)),
    anchor: got.at,
    detail: total
      ? msg('tol.detail.runout.total', { n: got.points, worst: mm(got.circular) })
      : fit.kind === 'plane'
        ? msg('tol.detail.runout.face', { n: got.sections, at: mm(2 * got.place) })
        : msg('tol.detail.runout.wall', { n: got.sections, at: mm(got.place) }),
    warning: sentences(warnings),
  }
}

const COORDS = ['X', 'Y', 'Z'] as const

/** What a frame leaves open, written out: X, Y, the turn about Z. */
const freedomWords = (open: readonly Freedom[]): Message =>
  open.map((f) => msg(`tol.freedom.${f}`)).reduce((a, b) => msg('tol.join.list', { a, b }))

/** True position: twice the furthest the feature strays from where the
 *  drawing puts it in its datums' frame — the diameter of the zone about a
 *  true point or axis, the width of the one about a true face. */
function positionValue(fits: readonly FitData[], at: TruePosition | undefined, surfaces: ToleranceOptions['surfaces'], units: DisplayUnits): DimensionValue {
  const label = msg('tol.type.loc-position')
  const mm = lengthIn(units)
  const fit = fits[0]
  if (!fit) return invalid(label, msg('dim.invalid.missing'))
  const frame = datumFrame(fits.slice(1))
  if ('problem' in frame) return invalid(label, msg(`tol.invalid.datum.${frame.problem}`, { datum: 'ABC'[frame.datum] }))

  const plane = fit.kind === 'plane' ? fit : null
  const centre = locatingPoint(fit)
  const measured = plane?.normal ?? refAxis(fit)?.dir ?? null
  const place = inFrame(frame, plane?.center ?? centre ?? refAxis(fit)!.origin)
  const true0 = at?.at ?? [null, null, null]

  // The direction the drawing gives an axis or a face: its own, or the
  // frame's axis nearest to it.
  let dir: Vec3 | null = null
  if (measured) {
    const d = dirInFrame(frame, measured)
    if (at?.dir) dir = normalize(at.dir)
    else {
      const k = [0, 1, 2].reduce((a, b) => (Math.abs(d[b]) > Math.abs(d[a]) ? b : a))
      const e: Vec3 = [0, 0, 0]
      e[k] = 1
      const off = acuteAngle(d, e)
      if (off > TURNED_MAX_DEG) return invalid(label, msg('tol.invalid.oblique', { angle: deg(off) }))
      dir = e
    }
    if (!dir) return invalid(label, msg('tol.invalid.noDirection'))
  }
  // The coordinates the zone hangs on: of a face the one along its normal,
  // of an axis the two across it, of a point those the drawing gives.
  const matters = [0, 1, 2].filter((k) => {
    if (!dir) return true0[k] !== null
    const along = Math.abs(dir[k])
    return plane ? along > 1e-6 : along < 1 - 1e-6
  })
  const stands = matters.length || dir ? matters : [0, 1, 2]
  const where = stands.map((k) => `${COORDS[k]} ${mm(place[k])}`).join(' · ')
  if (matters.length === 0 || matters.some((k) => true0[k] === null))
    return invalid(label, msg('tol.invalid.position', { coords: stands.map((k) => COORDS[k]).join(', '), at: where }))
  const open = openFor(frame, matters, true0, dir)
  if (open.length) return invalid(label, msg('tol.invalid.datumsOpen', { open: freedomWords(open) }))

  const nominal: Vec3 = [true0[0] ?? 0, true0[1] ?? 0, true0[2] ?? 0]
  /** How far a centre or an axis's end lies off its true place. */
  const stray = (p: Vec3): number => {
    const d = sub(inFrame(frame, p), nominal)
    if (dir) return len(sub(d, scale(dir, dot(d, dir))))
    return Math.hypot(...matters.map((k) => d[k]))
  }

  const warnings: Message[] = []
  let worst = 0
  let anchor: Vec3 = fit.center
  const probe = (p: Vec3) => {
    const s = stray(p)
    if (s > worst) {
      worst = s
      anchor = p
    }
  }
  if (plane) {
    // The furthest of the face's points either side of its true plane.
    const surface = surfaces?.[0]
    const square = frame.axes.reduce<Vec3>((n, a, k) => addScaled(n, a, dir![k]), [0, 0, 0])
    const height = dot(frame.origin, square) + dot(nominal, dir!)
    if (surface && surface.length >= 3) {
      for (let i = 0; i + 2 < surface.length; i += 3)
        worst = Math.max(worst, Math.abs(surface[i] * square[0] + surface[i + 1] * square[1] + surface[i + 2] * square[2] - height))
    } else {
      warnings.push(msg('tol.warn.patchCorners'))
      worst = Math.abs(dot(plane.center, square) - height) + extentOfPatch(plane, square) / 2
    }
  } else if (centre) probe(centre)
  else axisEnds(refAxis(fit)!).forEach(probe)

  const weakFeature = weakArc(fit, 'feature')
  if (weakFeature) warnings.push(weakFeature)
  const weakDatum = fits.slice(1).map((d) => weakArc(d, 'datum')).find(Boolean)
  if (weakDatum) warnings.push(weakDatum)
  const raw = 2 * worst
  return {
    label,
    // Between two planes, for a face or for a point held one way; else a
    // cylinder or a ball.
    value: plane || (!dir && matters.length === 1) ? mm(raw) : `Ø ${mm(raw)}`,
    raw,
    anchor,
    detail: msg(fits.length > 1 ? 'tol.detail.position' : 'tol.detail.position.part', { at: where, off: mm(worst) }),
    warning: sentences(warnings),
  }
}

/** The freedoms a frame leaves open that the zone hangs on: the zero of a
 *  coordinate it is held by, and the turn about Z — but not for a true place
 *  on Z itself, which a turn leaves where it is. */
function openFor(frame: DatumFrame, matters: readonly number[], at: TruePosition['at'], dir: Vec3 | null): Freedom[] {
  const names = ['x', 'y', 'z'] as const
  const open: Freedom[] = matters.filter((k) => frame.open.includes(names[k])).map((k) => names[k])
  const across = matters.some((k) => k < 2)
  const onAxis = [0, 1].every((k) => (matters.includes(k) ? at[k] === 0 : !across)) && (!dir || Math.abs(dir[2]) > 1 - 1e-9)
  if (frame.open.includes('turn') && !onAxis) open.push('turn')
  return open
}

/** Evaluate a tolerance from the resolved geometries of its references, in
 *  slot order. Pure, like evaluateDimension: invalid rather than thrown. */
export function evaluateTolerance(
  type: string,
  fits: readonly FitData[],
  opts: ToleranceOptions = {},
): DimensionValue {
  const units = opts.units ?? 'mm' // units-ok: the default units, an id
  switch (type) {
    case 'form-flatness':
    case 'form-cylindricity':
    case 'form-circularity':
    case 'form-sphericity':
      return formValue(type, fits[0], units, opts.surfaces?.[0])
    case 'orient-parallelism':
      return orientation(type, 0, fits, opts.surfaces, units)
    case 'orient-perpendicularity':
      return orientation(type, 90, fits, opts.surfaces, units)
    case 'orient-angularity':
      if (opts.basic === undefined || !Number.isFinite(opts.basic))
        return invalid(msg('tol.type.orient-angularity'), msg('tol.invalid.basic'))
      return orientation(type, opts.basic, fits, opts.surfaces, units)
    case 'loc-coaxiality':
      return coaxiality(fits, units)
    case 'loc-position':
      return positionValue(fits, opts.position, opts.surfaces, units)
    case 'form-straightness':
      return lineStraightness(fits[0], units, opts.surfaces?.[0])
    case 'form-straightness-axis':
      return medianStraightness(fits[0], units, opts.surfaces?.[0])
    case 'runout-circular':
    case 'runout-total':
      return runoutValue(type, fits, opts.surfaces, units)
    default:
      return invalid(msg('tol.label.tolerance'), msg('tol.invalid.unknownType', { type }))
  }
}
