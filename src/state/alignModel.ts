// SPDX-License-Identifier: AGPL-3.0-only
// The 3-2-1 alignment being set up, as data: its draft, the proposal a search
// hands it, what each slot holds, and the preview of where the part would go.
// The actions that change it are the store's.

import {
  AlignmentError,
  type AlignSlot,
  type AppliedReferences,
  type AxisDir,
  computeDatumAlignment,
  computeFrameAlignment,
  computeReferenceAlignment,
  datumDirection,
  describeRigid,
  fitFromAlignPicks,
  holdDirections,
  type HoldId,
  translationToOrigin,
} from '../core/alignment'
import type { Rigid } from '../core/deviation/rigid'
import type { FitData, Vec3 } from '../core/types'
import type { Element } from './elementModel'
import { roleOf } from '../core/elements/refs'
import { msg, t, type Words } from '../i18n'

/** The 3-2-1 alignment being set up: per slot either an existing element or
 *  points picked straight on the scan (3 span the levelling plane, 2 the
 *  rotation line, 1 the origin), plus the global axis each direction becomes.
 *  Nothing moves until it is applied. */
export interface AlignDraft {
  primary: number | null
  primaryPicks: Vec3[]
  /** Surface normal at each primary pick, so the levelling plane knows which
   *  side of it is outside the part — see fitFromAlignPicks. */
  primaryPickNormals: Vec3[]
  primaryAxis: AxisDir
  secondary: number | null
  secondaryPicks: Vec3[]
  secondaryAxis: AxisDir
  origin: number | null
  originPicks: Vec3[]
  /** The slot currently collecting clicks on the scan, or null. */
  pickSlot: AlignSlot | null
  /** What an automatic proposal read off the scan, in a sentence — there
   *  while the slots hold what it filled in, gone once one is filled by hand. */
  proposal?: Words
  /** Laid on reference points instead of on datums: the slots above stand
   *  empty, but for `pickSlot`, which is 'origin' while a row takes the
   *  next click on the scan. */
  references?: ReferenceRow[]
  /** The row taking it. */
  pickRow?: number
  /** Or laid on a coordinate system made by hand, likewise. */
  frame?: FrameDraft
}

/** One reference of the box: an element or a point picked on the scan, where
 *  the drawing puts it — null while a field is empty — what holds it there,
 *  and its weight. */
export interface ReferenceRow {
  ref: number | null
  pick: Vec3 | null
  nominal: [number | null, number | null, number | null]
  hold: HoldId
  /** The direction of its own, for `hold: 'dir'`; of any length. */
  dir: Vec3
  weight: number
}

export const freshReference = (): ReferenceRow => ({ ref: null, pick: null, nominal: [null, null, null], hold: 'xyz', dir: [0, 0, 1], weight: 1 })

/** One part of a coordinate system made by hand: an element's centre or
 *  direction, or the numbers typed. */
export interface FrameSlot {
  ref: number | null
  typed: Vec3
}

export type FramePart = 'origin' | 'z' | 'x'

/** `x` null leaves the turn about Z as near to the part's own as Z lets it. */
export interface FrameDraft {
  origin: FrameSlot
  z: FrameSlot
  x: FrameSlot | null
}

export const freshFrame = (): FrameDraft => ({
  origin: { ref: null, typed: [0, 0, 0] },
  z: { ref: null, typed: [0, 0, 1] },
  x: { ref: null, typed: [1, 0, 0] },
})

/** The alignment box, empty. */
export const freshAlignDraft = (): AlignDraft => ({
  primary: null,
  primaryPicks: [],
  primaryPickNormals: [],
  // The face the part stands on is the one beginners are told to pick, so
  // "bottom" — outward normal down — is the default reading of it.
  primaryAxis: 'z-',
  secondary: null,
  secondaryPicks: [],
  secondaryAxis: 'x+',
  origin: null,
  originPicks: [],
  pickSlot: null,
})

/** Every element the box stands on, for the viewport to mark. */
export const alignDraftRefs = (ad: AlignDraft): (number | null)[] => [
  ad.primary,
  ad.secondary,
  ad.origin,
  ...(ad.references ?? []).map((r) => r.ref),
  ...(ad.frame ? [ad.frame.origin.ref, ad.frame.z.ref, ad.frame.x?.ref ?? null] : []),
]

/** The box with the elements that are gone out of it. */
export function alignWithoutRefs(ad: AlignDraft, keep: (ref: number | null) => number | null): AlignDraft {
  const slot = (s: FrameSlot): FrameSlot => ({ ...s, ref: keep(s.ref) })
  return {
    ...ad,
    primary: keep(ad.primary),
    secondary: keep(ad.secondary),
    origin: keep(ad.origin),
    ...(ad.references ? { references: ad.references.map((r) => ({ ...r, ref: keep(r.ref) })) } : {}),
    ...(ad.frame ? { frame: { origin: slot(ad.frame.origin), z: slot(ad.frame.z), x: ad.frame.x && slot(ad.frame.x) } } : {}),
  }
}

/** The box after a click on an element in the viewport: it goes where it
 *  fits, and comes out of where it already is. */
export function withElement(ad: AlignDraft, el: Element): AlignDraft {
  const point = roleOf(el.kind) === 'point'
  if (ad.references) {
    if (ad.references.some((r) => r.ref === el.id)) return { ...ad, references: ad.references.map((r) => (r.ref === el.id ? { ...r, ref: null } : r)) }
    if (!point) return ad
    const empty = ad.references.findIndex((r) => r.ref === null && r.pick === null)
    const row = { ...(empty >= 0 ? ad.references[empty] : freshReference()), ref: el.id }
    return { ...ad, references: empty >= 0 ? ad.references.map((r, i) => (i === empty ? row : r)) : [...ad.references, row] }
  }
  if (ad.frame) {
    const { origin, z, x } = ad.frame
    const set = (part: Partial<FrameDraft>): AlignDraft => ({ ...ad, frame: { ...ad.frame!, ...part } })
    if (origin.ref === el.id) return set({ origin: { ...origin, ref: null } })
    if (z.ref === el.id) return set({ z: { ...z, ref: null } })
    if (x?.ref === el.id) return set({ x: { ...x, ref: null } })
    if (point) return set({ origin: { ...origin, ref: el.id } })
    return z.ref === null ? set({ z: { ...z, ref: el.id } }) : set({ x: { typed: x?.typed ?? [1, 0, 0], ref: el.id } })
  }
  return ad
}

/** A proposed alignment as the picks of the three slots — see
 *  core/autoAlign autoAlignPicks. */
export interface AlignmentProposal {
  primary: Vec3[]
  primaryNormals: Vec3[]
  secondary: Vec3[]
  origin: Vec3
}

export function alignSlotPicks(ad: AlignDraft, slot: AlignSlot): Vec3[] {
  return slot === 'primary' ? ad.primaryPicks : slot === 'secondary' ? ad.secondaryPicks : ad.originPicks
}

/** The point a datum alignment centres on the origin, or null for none: only
 *  the *first* alignment centres, because a part fresh from the scanner sits
 *  at an arbitrary offset nobody wants to keep — while a part that has already
 *  been aligned or moved is exactly where its user put it. */
export function alignCenterOf(s: {
  appliedAlignment: Rigid | null
  modelCenter: Vec3
}): Vec3 | null {
  return s.appliedAlignment === null ? s.modelCenter : null
}

/** What an alignment draft would do to the part right now: the transform and
 *  how far it moves, or why it cannot be computed yet. Read by the panel for
 *  its preview numbers and by the viewport for the live preview, so the two
 *  can never disagree. Null with no error means the levelling slot is still
 *  empty — there is nothing to say yet. */
export interface AlignPreview {
  rigid: Rigid
  rotationDeg: number
  translation: number
  /** What a reference-point alignment stands on and how each came out. */
  references?: AppliedReferences
}

/** The rows of the box that name a point and all of its coordinates, laid
 *  out; null while there is none. */
function referencePreview(rows: ReferenceRow[], elements: Element[]): AlignPreview | null {
  const filled = rows.flatMap((r, i) => {
    const el = r.ref !== null ? elements.find((e) => e.id === r.ref) : undefined
    const at = el?.fit?.center ?? r.pick
    const [x, y, z] = r.nominal
    if (!at || x === null || y === null || z === null) return []
    return [{ at, nominal: [x, y, z] as Vec3, hold: r.hold, dir: r.dir, weight: r.weight, name: el?.name ?? t('align.refs.point', { no: i + 1 }) }]
  })
  if (filled.length === 0) return null
  const { rigid, residuals, rms } = computeReferenceAlignment(filled.map((r) => ({ at: r.at, nominal: r.nominal, hold: holdDirections(r.hold, r.dir), weight: r.weight })))
  return {
    rigid,
    ...describeRigid(rigid),
    references: {
      rms,
      references: filled.map(({ name, nominal, hold, dir, weight }, i) => ({ name, nominal, hold, ...(hold === 'dir' ? { dir } : {}), weight, ...residuals[i] })),
    },
  }
}

/** A coordinate system made by hand, as the move that lays it on X, Y, Z. */
export function framePreview(frame: FrameDraft, elements: Element[]): AlignPreview {
  const fitOf = (s: FrameSlot) => (s.ref !== null ? elements.find((e) => e.id === s.ref)?.fit : undefined)
  const direction = (s: FrameSlot): Vec3 => {
    const fit = fitOf(s)
    const dir = fit ? datumDirection(fit) : s.typed
    if (!dir) throw new AlignmentError(msg('align.error.noDirection'))
    return dir
  }
  const rigid = computeFrameAlignment({ origin: fitOf(frame.origin)?.center ?? frame.origin.typed, z: direction(frame.z), x: frame.x && direction(frame.x) })
  return { rigid, ...describeRigid(rigid) }
}

export function alignmentPreview(
  ad: AlignDraft,
  elements: Element[],
  modelSize: number,
  centerOf: Vec3 | null = null,
): { preview: AlignPreview | null; error: Words | null } {
  const slotFit = (slot: AlignSlot, ref: number | null): FitData | null => {
    if (ref !== null) return elements.find((e) => e.id === ref)?.fit ?? null
    return fitFromAlignPicks(
      slot,
      alignSlotPicks(ad, slot),
      modelSize,
      slot === 'primary' ? ad.primaryPickNormals : undefined,
    )
  }
  try {
    if (ad.references) return { preview: referencePreview(ad.references, elements), error: null }
    if (ad.frame) return { preview: framePreview(ad.frame, elements), error: null }
    const primary = slotFit('primary', ad.primary)
    if (!primary) {
      // A zero point on its own is a valid alignment: the part keeps its
      // orientation and that point becomes 0, 0, 0.
      const origin = slotFit('origin', ad.origin)
      if (!origin) return { preview: null, error: null }
      const rigid = translationToOrigin(origin.center)
      return { preview: { rigid, ...describeRigid(rigid) }, error: null }
    }
    const secondary = slotFit('secondary', ad.secondary)
    const origin = slotFit('origin', ad.origin)
    const rigid = computeDatumAlignment(
      { fit: primary, axis: ad.primaryAxis },
      secondary ? { fit: secondary, axis: ad.secondaryAxis } : null,
      origin,
      centerOf,
    )
    return { preview: { rigid, ...describeRigid(rigid) }, error: null }
  } catch (e) {
    return {
      preview: null,
      error: e instanceof AlignmentError ? e.words : msg('align.error.failed'),
    }
  }
}

/** The slot with the given element reference and its picks discarded — the
 *  two ways of filling a slot are exclusive. */
export function withSlotRef(ad: AlignDraft, slot: AlignSlot, id: number | null): AlignDraft {
  const base = { ...ad, pickSlot: ad.pickSlot === slot ? null : ad.pickSlot, proposal: undefined }
  if (slot === 'primary')
    return { ...base, primary: id, primaryPicks: [], primaryPickNormals: [] }
  if (slot === 'secondary') return { ...base, secondary: id, secondaryPicks: [] }
  return { ...base, origin: id, originPicks: [] }
}

export function withSlotPicks(
  ad: AlignDraft,
  slot: AlignSlot,
  picks: Vec3[],
  normals: Vec3[] = [],
): AlignDraft {
  const base = { ...ad, proposal: undefined }
  if (slot === 'primary')
    return { ...base, primary: null, primaryPicks: picks, primaryPickNormals: normals }
  if (slot === 'secondary') return { ...base, secondary: null, secondaryPicks: picks }
  return { ...base, origin: null, originPicks: picks }
}
