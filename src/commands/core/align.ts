// SPDX-License-Identifier: AGPL-3.0-only
// The part's coordinate system: a 3-2-1 datum alignment, the pose the scan
// suggests for itself, that pose settled on the mirror plane, and the way
// back. Each is set up in the panel's alignment box and confirmed, as a
// person does it — the elements, dimensions and sections move with the part.

import { ALIGN_PICK_COUNT, AlignmentError, axisIndex, fitFromAlignPicks, HOLDS, parallelFaceNear, type AxisDir, type HoldId } from '../../core/alignment'
import type { AutoAlignLevel, AutoAlignTilts } from '../../core/autoAlign'
import { rigidApply, rigidInvert, type Rigid } from '../../core/deviation/rigid'
import { orthoBasis } from '../../core/fit/linalg'
import { roundTo } from '../../core/round'
import type { Vec3 } from '../../core/types'
import { normalize } from '../../core/vec'
import { english, wordsOf } from '../../i18n'
import { providesRole, type RefRole } from '../../core/elements/refs'
import { alignCenterOf, alignmentPreview, framePreview, freshReference, useStore, type AlignPreview, type AlignSlot, type FrameSlot } from '../../state/store'
import { commandHost } from '../host'
import { elementRefSchema, measuredElement, requireScan, type ElementRef } from '../refs'
import { projectSections } from '../../app/projectSections'
import { poseOf, SCANNER_SYSTEM } from '../../core/systems'
import { arr, bool, enumOf, num, obj, oneOf, str, vec3, type JsonSchema } from '../schema'
import { describeSystem, systemNamed, systemTaken } from '../systems'
import { describeElement, referencesOut, rigidJson } from '../state'
import { CommandError, type Command } from '../types'
import { lastError, requireMeasureFree, showWorkspace } from './common'

const AXES: readonly AxisDir[] = ['x+', 'x-', 'y+', 'y-', 'z+', 'z-']

type Slot =
  | { element: ElementRef }
  | { points: Vec3[] }
  | { point: Vec3 }
  | { plane: { origin: Vec3; normal: Vec3 } }

const slotSchema = (what: string, count: number, points: string): JsonSchema =>
  oneOf(
    [
      obj({ element: elementRefSchema(`An element for ${what}.`) }, ['element']),
      count === 1
        ? obj({ point: vec3(`A point for ${what}, mm.`) }, ['point'])
        : obj({ points: arr(vec3('A point, mm.'), `${count} points, mm — ${points}.`, { minItems: count, maxItems: count }) }, ['points']),
    ],
    `${what[0].toUpperCase()}${what.slice(1)}: an element, or ${count === 1 ? 'a point' : `${count} points`} on the scan.`,
  )

/** The primary's slot: as any other, or a plane given by a point and its
 *  outward normal — a level's plane from scan.heightmap { levels }. */
const primarySchema: JsonSchema = oneOf(
  [
    obj({ element: elementRefSchema('An element for levelling.') }, ['element']),
    obj({ points: arr(vec3('A point, mm.'), '3 points, mm — they span the face.', { minItems: 3, maxItems: 3 }) }, ['points']),
    obj(
      { plane: obj({ origin: vec3('A point on the plane, mm; it lands on 0 along primaryAxis.'), normal: vec3('Its outward normal: out of the face, away from the material.') }, ['origin', 'normal'], 'A plane as given — a level’s plane from scan.heightmap { levels: true }.') },
      ['plane'],
    ),
  ],
  'Levelling: an element, 3 points on the scan, or a plane { origin, normal }.',
)

/** The outward normal at a point on the scan, from the vertex nearest it. */
async function normalAt(p: Vec3): Promise<Vec3> {
  const spot = await commandHost().session.clientRef.current!.nearest({ point: p })
  return spot.normal
}

/** Fill a slot of the open alignment box, by element or by points. */
async function fillSlot(slot: AlignSlot, value: Slot) {
  if ('element' in value) {
    useStore.getState().setAlignmentRef(slot, measuredElement(value.element).id)
    return
  }
  if ('plane' in value) {
    // Three points round the origin on the plane, each with the normal
    // given — the plane they span is the one given, its centre the origin,
    // facing the way it was told to.
    const n = normalize(value.plane.normal)
    if (!n) throw new CommandError('invalid_input', 'plane.normal: give a direction, not a zero vector.')
    const [u, v] = orthoBasis(n)
    const r = Math.max(1, useStore.getState().modelSize / 4)
    const o = value.plane.origin
    useStore.getState().beginAlignmentPick(slot)
    for (let i = 0; i < 3; i++) {
      const a = (2 * Math.PI * i) / 3
      const p = [0, 1, 2].map((j) => o[j] + r * (Math.cos(a) * u[j] + Math.sin(a) * v[j])) as Vec3
      useStore.getState().addAlignmentPick(p, n)
    }
    return
  }
  const points = 'points' in value ? value.points : [value.point]
  if (points.length !== ALIGN_PICK_COUNT[slot]) {
    throw new CommandError('invalid_input', `The ${slot} slot takes ${ALIGN_PICK_COUNT[slot]} point${ALIGN_PICK_COUNT[slot] === 1 ? '' : 's'}.`)
  }
  useStore.getState().beginAlignmentPick(slot)
  for (const p of points) useStore.getState().addAlignmentPick(p, slot === 'primary' ? await normalAt(p) : [0, 0, 1])
}

/** Confirm the pose the box holds — the Confirm alignment button. With
 *  `keepFree`, a first alignment leaves the coordinates no datum sets where
 *  they are instead of centring the part on them. */
const applyOpenBox = async (opts: { keepFree?: boolean; carry?: boolean } = {}): Promise<Rigid> => (await confirmBox(opts)).rigid

async function confirmBox({ keepFree = false, carry = false }: { keepFree?: boolean; carry?: boolean } = {}): Promise<AlignPreview> {
  const s = useStore.getState()
  const ad = s.alignDraft
  if (!ad) throw new CommandError('internal', 'The alignment box is not open.')
  const { preview, error } = alignmentPreview(ad, s.elements, s.modelSize, keepFree ? null : alignCenterOf(s))
  if (!preview) throw new CommandError('invalid_input', error ? english(error) : 'The alignment needs a levelling face or a zero point.')
  if (!(await commandHost().session.alignment.applyAlignment(preview.rigid, preview.references, carry))) {
    throw new CommandError('failed', lastError('The alignment could not be applied.'))
  }
  return preview
}

const closeBox = () => {
  if (useStore.getState().alignDraft) useStore.getState().cancelAlignment()
}

type Detail = 'brief' | 'full'

const detailIn = enumOf(['brief', 'full'], 'brief (the default): the transform and how many elements moved. full: every element where it now is.')

const carryIn = bool('Carry the model with the scan: every feature goes, so that the bodies are the same, moved, and fit the scan as before — what is told on the axes (a coordinate plane, an axis, a Move’s numbers, an imported STEP) keeps its numbers, on the axes it was made on. Without it only the sketches and what they hold go. Off by default.')

/** What is open in another workspace cannot be carried, and would be left
 *  behind. */
function requireCarried(carry: boolean | undefined): void {
  if (!carry) return
  const open = projectSections().filter((p) => p.hasDraft?.()).map((p) => p.key)
  if (open.length > 0) throw new CommandError('invalid_state', `Finish or cancel what is open in ${open.join(', ')} first: it cannot be carried with the scan.`)
}

/** What an alignment that carries the model took along. */
function carriedOut(carry: boolean | undefined): { carried?: Record<string, number> } {
  if (!carry) return {}
  const s = useStore.getState()
  const held: Record<string, number> = Object.assign({ features: 0, notes: 0 }, ...projectSections().map((p) => p.holds?.() ?? {}))
  return { carried: { features: held.features, elements: s.elements.length, sections: s.sections.length, notes: held.notes, systems: s.systems.length } }
}

/** The elements after an alignment: how many moved with the part — or,
 *  with detail full, each where it now is. */
const elementsOut = (detail: Detail | undefined) => {
  const elements = useStore.getState().elements
  return detail === 'full' ? elements.map(describeElement) : elements.length
}

/** What an alignment leaves: the step applied, the whole alignment the part
 *  now carries when that is more than the step, and the elements. */
const applied = (step: Rigid, detail: Detail | undefined, extra: Record<string, unknown> = {}) => {
  const now = rigidJson(useStore.getState().appliedAlignment)
  const out = rigidJson(step)
  return {
    applied: out,
    ...(detail === 'full' || JSON.stringify(now) !== JSON.stringify(out) ? { appliedAlignment: now } : {}),
    ...extra,
    elements: elementsOut(detail),
  }
}

/** Which coordinates the origin sets: those the datums leave open — a plane
 *  owns the one along its normal, an axis or a line the two across it (as
 *  core/alignment zeroes them). */
function originCoords(input: { primary?: Slot; primaryAxis?: AxisDir; secondary?: Slot; secondaryAxis?: AxisDir }): number[] {
  const owned = new Set<number>()
  const own = (slot: Slot | undefined, axis: AxisDir, pickedPlane: boolean) => {
    if (!slot) return
    const kind = 'element' in slot ? measuredElement(slot.element).kind : pickedPlane ? 'plane' : 'line'
    const k = axisIndex(axis)
    for (const i of kind === 'plane' ? [k] : [0, 1, 2].filter((i) => i !== k)) owned.add(i)
  }
  own(input.primary, input.primaryAxis ?? 'z-', true)
  own(input.secondary, input.secondaryAxis ?? 'x+', false)
  return [0, 1, 2].filter((i) => !owned.has(i))
}

/** The note on the proposal standing in the alignment box, as the agent reads it. */
function proposalNote(): string | undefined {
  const note = useStore.getState().alignDraft?.proposal
  return note === undefined ? undefined : english(note)
}

/** Where the origin's point stands before the alignment: an element's
 *  centre, or the point given. */
function originPoint(origin: Slot): Vec3 | null {
  if ('point' in origin) return origin.point
  if ('points' in origin) return origin.points[0] ?? null
  if ('plane' in origin) return origin.plane.origin
  const fit = measuredElement(origin.element).fit as { center?: Vec3 } | null
  return fit?.center ?? null
}

/** What the origin did: the coordinates it set and where its point now
 *  stands, with a note when the datums kept it off zero. */
function originReport(input: Parameters<typeof originCoords>[0] & { origin?: Slot }, before: Vec3 | null, step: Rigid) {
  if (!input.origin) return {}
  const set = originCoords(input)
  const names = set.map((i) => 'xyz'[i])
  if (!before) return { origin: { set: names } }
  const out = new Float64Array(3)
  rigidApply(step, before[0], before[1], before[2], out)
  const at = Array.from(out, (v) => roundTo(v, 4))
  const off = [0, 1, 2].filter((i) => !set.includes(i) && Math.abs(out[i]) > 1e-3)
  return {
    origin: {
      set: names,
      at,
      ...(off.length
        ? { note: `The datums own ${off.map((i) => 'xyz'[i]).join(' and ')}: the origin point stands at ${off.map((i) => `${'xyz'[i]} ${at[i]}`).join(', ')}. To put it at 0, 0, 0, call align.datum again with origin alone (the same place) — that moves the datums off zero along those axes.` }
        : {}),
    },
  }
}

/** The coordinates a first alignment centres the part on: those neither
 *  the datums nor an origin set. None once the part has been aligned or
 *  moved, or when told to keep them. */
function centredCoords(input: Parameters<typeof originCoords>[0] & { origin?: Slot; keepFree?: boolean }): string[] {
  if (input.keepFree || !input.primary || input.origin || !alignCenterOf(useStore.getState())) return []
  return originCoords(input).map((i) => 'xyz'[i])
}

/** At most this many scan points facing the levelling plane's way are read
 *  to look for a face parallel to it, and how far their normals may lean. */
const PARALLEL_SAMPLE = 20_000
const PARALLEL_WITHIN_DEG = 5

/** A note when the levelling plane has a parallel face a few millimetres off
 *  it that holds more of the scan — the plane may be a pad's floor or a
 *  step, not the face the part stands on. Read before the part moves, off
 *  the plane the box holds. */
async function parallelFace(): Promise<Record<string, unknown>> {
  const s = useStore.getState()
  const ad = s.alignDraft
  const client = commandHost().session.clientRef.current
  if (!ad || !client) return {}
  const fit =
    ad.primary !== null
      ? (s.elements.find((e) => e.id === ad.primary)?.fit ?? null)
      : fitFromAlignPicks('primary', ad.primaryPicks, s.modelSize, ad.primaryPickNormals)
  if (fit?.kind !== 'plane') return {}
  const inf = Infinity
  const cosLimit = Math.cos((PARALLEL_WITHIN_DEG * Math.PI) / 180)
  const { positions } = await client.query({ min: [-inf, -inf, -inf], max: [inf, inf, inf], normal: { dir: fit.normal, cosLimit }, limit: PARALLEL_SAMPLE })
  const found = parallelFaceNear(positions, fit.center, fit.normal)
  if (!found) return {}
  const offset = roundTo(found.offset, 2)
  const times = roundTo(found.times, 1)
  return {
    parallelFace: {
      offset,
      times,
      note: `A face parallel to the levelling plane, ${Math.abs(offset)} mm ${offset < 0 ? 'behind it' : 'out from it'} along its outward normal, has about ${times}× its area on the scan. If the part stands on that face — or the plane sits on bead crowns or a warp's high spots — level on it instead: scan.heightmap { levels: true } gives each level's plane for primary: { plane }.`,
    },
  }
}

const datum: Command<{
  primary?: Slot
  primaryAxis?: AxisDir
  secondary?: Slot
  secondaryAxis?: AxisDir
  origin?: Slot
  keepFree?: boolean
  carry?: boolean
  detail?: Detail
}> = {
  name: 'datum',
  title: 'Align the part to datums',
  description:
    'A 3-2-1 alignment, as the panel’s alignment box sets it up: primary levels the part — a plane (or 3 points, or plane { origin, normal }: a level’s plane from scan.heightmap { levels: true }) whose outward normal becomes primaryAxis (default z-); secondary turns it — a line or axis (or 2 points) laid along secondaryAxis (default x+), or a plane; origin is the zero point — a point, sphere or circle (or 1 point). Elements by id or name, or points in mm used as given, not snapped. Trap: a plane as secondary puts its outward NORMAL on secondaryAxis, not its face along it. Each datum zeroes the coordinates it owns, the origin only those left open; an origin alone moves without turning. On a first alignment the coordinates nothing sets are centred on the scan’s box (keepFree: true leaves them). Returns the transform applied, how many elements moved, centred, origin { set, at, note } and parallelFace when a face parallel to the levelling plane, 0.3 to 5 mm off it (further on a noisy scan), holds more of the scan. Trap: on an embossed or warped sheet a plane fitted to the outermost faces lies on the bead crowns or the high spots, not the sheet — level on the largest level’s plane instead. carry: true takes the model along whole, and answers carried { features, elements, sections, notes, systems }. One undo step.',
  input: obj({
    primary: primarySchema,
    primaryAxis: enumOf(AXES, 'The axis the primary’s outward normal becomes; default z-.'),
    secondary: slotSchema('rotation', 2, 'they run along the edge'),
    secondaryAxis: enumOf(AXES, 'The axis the secondary runs along (a plane: its normal); default x+.'),
    origin: slotSchema('the zero point', 1, ''),
    keepFree: bool('First alignment: leave the coordinates nothing sets where they are instead of centring.'),
    carry: carryIn,
    detail: detailIn,
  }),
  label: () => 'datum alignment',
  run: async (input) => {
    requireScan()
    requireMeasureFree()
    requireCarried(input.carry)
    if (!input.primary && !input.origin) throw new CommandError('invalid_input', 'Give a primary (levelling) datum, an origin, or both.')
    showWorkspace('elements')
    try {
      useStore.getState().startAlignment()
      if (input.primary) await fillSlot('primary', input.primary)
      if (input.primaryAxis) useStore.getState().setAlignmentAxis('primary', input.primaryAxis)
      if (input.secondary) await fillSlot('secondary', input.secondary)
      if (input.secondaryAxis) useStore.getState().setAlignmentAxis('secondary', input.secondaryAxis)
      if (input.origin) await fillSlot('origin', input.origin)
      const before = input.origin ? originPoint(input.origin) : null
      const centred = centredCoords(input)
      const parallel = await parallelFace()
      const step = await applyOpenBox({ keepFree: input.keepFree, carry: input.carry })
      return applied(step, input.detail, { ...carriedOut(input.carry), ...(centred.length ? { centred } : {}), ...originReport(input, before, step), ...parallel })
    } finally {
      closeBox()
    }
  },
}

/** How square the pose came out, as the answer gives it: degrees to three
 *  places, areas in whole mm², middles to a tenth. */
const squareOut = (t: AutoAlignTilts) => ({
  largest: t.largest && { axis: t.largest.axis, area: Math.round(t.largest.area), tiltDeg: roundTo(t.largest.tiltDeg, 3) },
  axes: t.axes.map((a) => ({
    axis: a.axis,
    tiltDeg: roundTo(a.tiltDeg, 3),
    area: Math.round(a.area),
    faces: a.faces.map((f) => ({ area: Math.round(f.area), tiltDeg: roundTo(f.tiltDeg, 3), center: f.center.map((v) => roundTo(v, 1)) })),
  })),
})

/** Rays cast from the largest face out along its normal: a 3 × 3 patch
 *  about its middle. Most of them meeting the scan within the part's size
 *  is a face that looks into the part — a rib's or a pocket's wall, which a
 *  housing's largest flat face often is (issue 77) — not one it stands or
 *  mates on. */
const INSIDE_RAYS = 3
const INSIDE_HITS = 6

async function facesIn(largest: NonNullable<AutoAlignTilts['largest']>): Promise<{ clear: number; hits: number } | null> {
  const client = commandHost().session.clientRef.current
  const size = useStore.getState().modelSize
  const n = normalize(largest.normal)
  if (!client || !n || !(size > 0)) return null
  const [u, v] = orthoBasis(n)
  const cell = Math.sqrt(largest.area) / (INSIDE_RAYS + 1)
  const off = Math.max(0.3, 0.002 * size)
  const half = (INSIDE_RAYS * cell) / 2
  const origin: Vec3 = [0, 1, 2].map((k) => largest.at[k] + n[k] * off - (u[k] + v[k]) * half) as Vec3
  const values = await client.heights({ origin, dir: n, u, v, cell, cols: INSIDE_RAYS, rows: INSIDE_RAYS, far: 2 * size })
  const hit = Array.from(values).filter((x) => Number.isFinite(x)).sort((a, b) => a - b)
  return hit.length >= INSIDE_HITS ? { clear: hit[Math.floor(hit.length / 2)] + off, hits: hit.length } : null
}

const auto: Command<{ level?: AutoAlignLevel; carry?: boolean; detail?: Detail }> = {
  name: 'auto',
  title: 'Auto-align the part',
  description:
    'Read a coordinate system off the scan and apply it, as Auto-align then Confirm alignment do: the directions most faces are square to and the axis round walls run along, the part standing on its base, its long side along X. level: settled (the default) lays all the faces on the axes at once, by area; largest squares the largest flat face exactly and settles the rest about its normal. Returns what the pose was read from, the transform, how many elements moved, and square — how square it came out: largest (the largest flat face’s axis, area, tiltDeg) and per axis the faces square to it with their tilts; largestInside when that face looks into the part (the scan stands in front of it: a rib’s wall, not a mating face — level on the mating face with align.datum). Trap: a drafted wall reads as its draft, not as an alignment error. One undo step.',
  input: obj({
    level: enumOf(['settled', 'largest'], 'settled (the default): all faces at once, by area. largest: the largest flat face exactly, the rest settled about its normal.'),
    carry: carryIn,
    detail: detailIn,
  }),
  label: () => 'auto-align',
  run: async ({ level, carry, detail }) => {
    requireScan()
    requireMeasureFree()
    requireCarried(carry)
    showWorkspace('elements')
    try {
      const tilts = await commandHost().session.alignment.proposeAutoAlign({ level })
      if (!tilts) {
        throw new CommandError('failed', lastError('Auto-align found no pose.'))
      }
      const note = proposalNote()
      // Looked at in the scan's frame as it stands, before the pose moves it.
      const inside = tilts.largest ? await facesIn(tilts.largest) : null
      const square = squareOut(tilts)
      const warning = inside
        ? {
            largestInside: {
              clearMm: roundTo(inside.clear, 1),
              note: `The largest flat face (${Math.round(tilts.largest!.area)} mm², square to ${tilts.largest!.axis}) faces into the part: the scan stands about ${roundTo(inside.clear, 1)} mm in front of it along its outward normal — an inside wall, a rib's or a pocket's, not a face the part stands or mates on. Check the datums before modelling: align.datum on the face it mates on (a flange, a base).`,
            },
          }
        : {}
      return applied(await applyOpenBox({ carry }), detail, { note, square, ...warning, ...carriedOut(carry) })
    } finally {
      closeBox()
    }
  },
}

const symmetry: Command<{ carry?: boolean; detail?: Detail }> = {
  name: 'symmetry',
  title: 'Align the part on its symmetry plane',
  description:
    'Settle the part’s pose on its mirror plane and apply it, as Use symmetry then Confirm alignment do: the pose is Auto-align’s, the mirror plane a measured symmetry plane or one searched for on the scan; the axis nearest its normal is turned onto it and the zero point put on it. Refuses when the scan has no symmetry plane. Returns the note on what it settled on, the transform and how many elements moved. One undo step.',
  input: obj({ carry: carryIn, detail: detailIn }),
  label: () => 'symmetry alignment',
  run: async ({ carry, detail }) => {
    requireScan()
    requireMeasureFree()
    requireCarried(carry)
    showWorkspace('elements')
    try {
      if (!(await commandHost().session.alignment.proposeSymmetry())) {
        throw new CommandError('failed', lastError('No symmetry plane was found.'))
      }
      const note = proposalNote()
      return applied(await applyOpenBox({ carry }), detail, { note, ...carriedOut(carry) })
    } finally {
      closeBox()
    }
  },
}

const clear: Command<{ carry?: boolean; detail?: Detail }> = {
  name: 'clear',
  title: 'Reset the alignment',
  description: 'Put the part back in the coordinates the scanner delivered it in, with everything measured on it. Returns how many elements moved with it. One undo step.',
  input: obj({ carry: carryIn, detail: detailIn }),
  label: () => 'reset alignment',
  run: async ({ carry, detail }) => {
    requireScan()
    requireMeasureFree()
    requireCarried(carry)
    const total = useStore.getState().appliedAlignment
    if (!total) throw new CommandError('invalid_state', 'The part is in scan coordinates already.')
    showWorkspace('elements')
    if (!(await commandHost().session.alignment.resetAlignment(carry))) {
      throw new CommandError('failed', lastError('The alignment could not be reset.'))
    }
    return { appliedAlignment: null, ...carriedOut(carry), elements: elementsOut(detail) }
  },
}

/** An element that stands in a slot of the box, or a refusal that says what
 *  the slot takes. */
function elementFor(ref: ElementRef, roles: readonly RefRole[], what: string): number {
  const el = measuredElement(ref)
  if (!roles.some((role) => providesRole(el.kind, role))) throw new CommandError('invalid_input', `${el.name} is a ${el.kind}: ${what}.`)
  return el.id
}

interface ReferenceIn {
  element?: ElementRef
  point?: Vec3
  nominal: Vec3
  hold?: HoldId
  direction?: Vec3
  weight?: number
}

const references: Command<{ references: ReferenceIn[]; carry?: boolean; detail?: Detail }> = {
  name: 'references',
  title: 'Align the part on reference points',
  description:
    'Lay the part on reference points (RPS): each a sphere, a circle or a point — an element by id or name, or a point on the scan in mm, used as given — with nominal, where the drawing puts it. hold says along which of the new axes it is held there: xyz (the default), x, y, z, xy, xz, yz, or dir with direction, a vector of its own (a surface point: its normal). weight (1 by default) is how much its squared error counts; 0 reads it without holding anything. Six directions placed as a 3-2-1 are met exactly, more share the error out by least squares. nominal needs all three coordinates even where fewer are held: they give the starting pose. Refused, naming the freedom left open (moving along X, turning about Z), when the references do not hold the part. Returns the transform applied, rms over the held directions, and for each reference held (its error along what holds it) and off (measured less nominal, along the new X, Y, Z). Trap: a mirrored or swapped nominal still aligns — read the residuals. One undo step.',
  input: obj(
    {
      references: arr(
        obj(
          {
            element: elementRefSchema('A sphere, circle, torus, slot or point.'),
            point: vec3('Or a point on the scan, mm.'),
            nominal: vec3('Where it belongs, mm, in the new coordinates.'),
            hold: enumOf(HOLDS, 'The axes it is held along; xyz by default, dir when a direction is given.'),
            direction: vec3('A direction of its own to be held along.'),
            weight: num('How much it counts; 1 by default, 0 to be read only.', { minimum: 0 }),
          },
          ['nominal'],
        ),
        'The references, three or more that do not stand on one line.',
        { minItems: 3 },
      ),
      carry: carryIn,
      detail: detailIn,
    },
    ['references'],
  ),
  label: () => 'reference-point alignment',
  run: async ({ references: given, carry, detail }) => {
    requireScan()
    requireMeasureFree()
    requireCarried(carry)
    const rows = given.map((r, i) => {
      if ((r.element === undefined) === (r.point === undefined)) throw new CommandError('invalid_input', `Reference ${i + 1}: give an element or a point.`)
      if (r.direction && r.hold !== undefined && r.hold !== 'dir') throw new CommandError('invalid_input', `Reference ${i + 1}: a direction goes with hold "dir".`)
      if (r.hold === 'dir' && !r.direction) throw new CommandError('invalid_input', `Reference ${i + 1}: hold "dir" needs a direction.`)
      return {
        ...freshReference(),
        ref: r.element !== undefined ? elementFor(r.element, ['point'], 'a reference is a sphere, a circle, a torus, a slot or a point') : null,
        pick: r.point ?? null,
        nominal: r.nominal,
        hold: r.direction ? ('dir' as const) : (r.hold ?? 'xyz'),
        ...(r.direction ? { dir: r.direction } : {}),
        weight: r.weight ?? 1,
      }
    })
    showWorkspace('elements')
    try {
      useStore.getState().startAlignment('references')
      useStore.getState().setAlignmentReferences(rows)
      const done = await confirmBox({ carry })
      return applied(done.rigid, detail, { ...referencesOut(done.references!), ...carriedOut(carry) })
    } finally {
      closeBox()
    }
  },
}

type FrameIn<K extends string> = { element: ElementRef } | { [k in K]: Vec3 }

const directionSchema = (what: string): JsonSchema =>
  oneOf([obj({ element: elementRefSchema('A plane (its normal) or an axis.') }, ['element']), obj({ direction: vec3('A direction, of any length.') }, ['direction'])], what)

interface FrameInput {
  origin?: FrameIn<'point'>
  z?: FrameIn<'direction'>
  x?: FrameIn<'direction'> | null
}

/** What align.frame and align.system.add make a frame of. */
const frameFields = {
  origin: oneOf([obj({ element: elementRefSchema('A sphere, circle, torus, slot or point.') }, ['element']), obj({ point: vec3('A point, mm.') }, ['point'])], 'The zero point; 0, 0, 0 by default.'),
  z: directionSchema('The Z direction; the part’s own by default.'),
  x: oneOf(
    [
      obj({ element: elementRefSchema('A plane (its normal) or an axis.') }, ['element']),
      obj({ direction: vec3('A direction, of any length.') }, ['direction']),
      { type: 'null', description: 'No X: the least turn that brings Z round.' },
    ],
    'The X direction; the part’s own by default.',
  ),
}

/** The frame given, as the alignment box holds one made by hand. */
function frameSlots({ origin, z, x }: FrameInput) {
  const direction = (given: FrameIn<'direction'>): FrameSlot =>
    'element' in given
      ? { ref: elementFor(given.element, ['axis', 'plane'], 'a direction is a plane’s normal or an axis'), typed: [0, 0, 1] }
      : { ref: null, typed: given.direction }
  return {
    origin: !origin
      ? { ref: null, typed: [0, 0, 0] as Vec3 }
      : 'element' in origin
        ? { ref: elementFor(origin.element, ['point'], 'a zero point is a sphere, a circle, a torus, a slot or a point'), typed: [0, 0, 0] as Vec3 }
        : { ref: null, typed: origin.point },
    z: z ? direction(z) : { ref: null, typed: [0, 0, 1] as Vec3 },
    x: x === null ? null : x ? direction(x) : { ref: null, typed: [1, 0, 0] as Vec3 },
  }
}

const frame: Command<FrameInput & { carry?: boolean; detail?: Detail }> = {
  name: 'frame',
  title: 'Align the part to a coordinate system made by hand',
  description:
    'Make a coordinate system by hand and lay it on X, Y, Z: origin its zero point (an element’s centre or a point, mm), z its Z and x its X (an element’s direction — a plane’s outward normal, a cylinder’s axis — or a vector), all in the coordinates the part is in now. What is left out stays as the part has it: the zero point, Z, X; x null turns the part no further about Z than Z itself asks. Z is kept exactly and X squared to it. Unlike align.datum an element here gives its direction alone and sets no coordinate: the origin sets all three. Returns the transform applied and how many elements moved. One undo step.',
  input: obj({
    ...frameFields,
    carry: carryIn,
    detail: detailIn,
  }),
  label: () => 'coordinate system alignment',
  run: async ({ origin, z, x, carry, detail }) => {
    requireScan()
    requireMeasureFree()
    requireCarried(carry)
    if (!origin && !z && !x) throw new CommandError('invalid_input', 'Give an origin, a z or an x: without any the coordinate system is the one the part has.')
    const slots = frameSlots({ origin, z, x })
    showWorkspace('elements')
    try {
      useStore.getState().startAlignment('frame')
      useStore.getState().setAlignmentFrame(slots)
      return applied(await applyOpenBox({ carry }), detail, carriedOut(carry))
    } finally {
      closeBox()
    }
  },
}

/** Every system there is, the scanner's own with them. */
const systemsOut = () => [...useStore.getState().systems, systemNamed(SCANNER_SYSTEM)].map(describeSystem)

const addSystem: Command<FrameInput & { name: string }> = {
  name: 'system.add',
  title: 'Name a coordinate system',
  description:
    'Make a coordinate system beside the part’s own and name it, moving nothing: origin its zero point, z its Z and x its X, as align.frame takes them, in the coordinates the part is in now. With a name alone it is the frame the part stands in now — keep the assembly’s before the part is laid square to its own faces. It goes with the scan under every alignment after and is saved with the project. A coordinate plane or axis takes it as system (a sketch on { kind: "world", axis: "z", system: "Assembly" } counts from its zero along its axes), and reverse.export.step { system } writes the file in it. The scanner’s own frame is always there as "scanner". Returns system { name, origin, x, y, z } — its zero and axes in the part’s coordinates — and systems, all of them. One undo step.',
  input: obj({ name: str('Its name, told apart from the others’ whatever the case.', { minLength: 1 }), ...frameFields }, ['name']),
  label: ({ name }) => `coordinate system ${name}`,
  run: async ({ name: given, origin, z, x }) => {
    requireScan()
    const name = given.trim()
    if (!name) throw new CommandError('invalid_input', 'name: give the system a name.')
    if (systemTaken(name)) throw new CommandError('invalid_input', `There is a coordinate system called ${name} already — give another name, or take it away first (align.system.remove).`)
    const slots = frameSlots({ origin, z, x })
    const elements = useStore.getState().elements
    let into: Rigid
    try {
      into = framePreview(slots, elements).rigid
    } catch (e) {
      if (e instanceof AlignmentError) throw new CommandError('invalid_input', english(wordsOf(e)))
      throw e
    }
    useStore.getState().addSystem({ name, pose: poseOf(rigidInvert(into)) })
    return { system: describeSystem(systemNamed(name)), systems: systemsOut() }
  },
}

const removeSystem: Command<{ name: string }> = {
  name: 'system.remove',
  title: 'Take a coordinate system away',
  description: 'Take a coordinate system made with align.system.add away. A sketch or a feature laid on it stays where it is: it keeps the frame it was given. Returns systems, those left. One undo step.',
  input: obj({ name: str('The system, by name.', { minLength: 1 }) }, ['name']),
  label: ({ name }) => `remove coordinate system ${name}`,
  run: async ({ name }) => {
    const system = systemNamed(name)
    if (system.name === SCANNER_SYSTEM) throw new CommandError('invalid_input', 'The scanner’s frame is the scan’s own and stays.')
    useStore.getState().removeSystem(system.name)
    return { systems: systemsOut() }
  },
}

export const alignCommands = [datum, auto, symmetry, references, frame, clear, addSystem, removeSystem]
