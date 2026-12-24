// SPDX-License-Identifier: AGPL-3.0-only
// Dimensions and tolerances: measured between elements, held to limits,
// removed. Each goes through the panel's dimension box — opened, filled,
// added and closed again.

import { CALIPER_MODES, isAxisLike, jawWidthFor, type CaliperDirection, type CaliperJaw, type CaliperMode } from '../../core/caliper'
import {
  assignDimensionRefs,
  dimensionTypeInfo,
  dimensionTypes,
  draftRefs,
  evaluateDraft,
  type Dimension,
  type Limit,
  type SphereAnchor,
} from '../../core/dimensions'
import type { TruePosition } from '../../core/tolerances'
import type { Vec3 } from '../../core/types'
import { normalize } from '../../core/vec'
import { useStore, type Section } from '../../state/store'
import { dimensionRefsOf, sectionMeasureRefs, type MeasureRef } from '../../state/sectionModel'
import { caliperReader } from '../../app/surfaces'
import { caliperOf } from '../../state/elementModel'
import { elementRefSchema, locationSchema, measuredElement, refOf, resolveLocation, type ElementRef, type Location } from '../refs'
import { arr, enumOf, int, num, obj, oneOf, str, vec3, type JsonSchema } from '../schema'
import { describeDimension, evaluatedDimensions } from '../state'
import { CommandError, type Command } from '../types'
import { surfaceSource } from '../../app/surfaces'
import { requireMeasureFree, showWorkspace } from './common'
import { findSection } from './section'
import { english } from '../../i18n'

/** The types measured between elements: a caliper is read at a spot, and has
 *  a command of its own. */
const typeIds = () => dimensionTypes().map((t) => t.id).filter((id) => id !== 'caliper')

/** A reference of a dimension or of a construction: an element, or — where
 *  no element answers to it — a section, standing in as the plane it was cut
 *  on. */
export function measureRef(given: ElementRef): MeasureRef {
  const { elements, sections } = useStore.getState()
  const ref = refOf([...elements, ...sections], given)
  const want = typeof ref === 'string' ? ref.trim().toLowerCase() : null
  const isSection = (sec: Section) => (want === null ? sec.id === ref : sec.name.trim().toLowerCase() === want)
  const isElement = (e: { id: number; name: string }) => (want === null ? e.id === ref : e.name.trim().toLowerCase() === want)
  if (!elements.some(isElement) && sections.some(isSection)) {
    return sectionMeasureRefs(sections).find((r) => r.id === findSection(ref).id)!
  }
  return measuredElement(ref)
}

const limitSchema: JsonSchema = oneOf(
  [
    obj({ kind: enumOf(['max'], 'A ceiling.'), max: num('The most the value may be, mm or degrees.') }, ['kind', 'max']),
    obj(
      {
        kind: enumOf(['band'], 'A nominal with an allowance either side.'),
        nominal: num('The nominal value, mm or degrees.'),
        plus: num('Allowed above it.', { minimum: 0 }),
        minus: num('Allowed below it (positive).', { minimum: 0 }),
      },
      ['kind', 'nominal', 'plus', 'minus'],
    ),
  ],
  'What the value is checked against, for a pass or fail verdict.',
)

/** A true position as a caller gives it. */
interface PositionIn {
  x?: number
  y?: number
  z?: number
  dir?: Vec3
}

const positionSchema: JsonSchema = obj(
  {
    x: num('Basic X, mm.'),
    y: num('Basic Y, mm.'),
    z: num('Basic Z, mm.'),
    dir: vec3('The basic direction of an axis or of a face’s normal, for one that runs along no axis of the frame; the nearest axis by default.'),
  },
  [],
  'Where a loc-position’s feature should be, in the frame its datums make — in the part’s coordinates without datums. Give what the zone is held by: the two coordinates across an axis, the one along a face’s normal, up to three for a point.',
)

function positionOf({ x, y, z, dir }: PositionIn): TruePosition {
  const unit = dir && normalize(dir)
  if (dir && !unit) throw new CommandError('invalid_input', 'position.dir: give a direction, not a zero vector.')
  return { at: [x ?? null, y ?? null, z ?? null], ...(unit ? { dir: unit } : {}) }
}

export const dimensionRefSchema = (description: string): JsonSchema =>
  oneOf([int('Its id.', { minimum: 1 }), str('Its name — "Distance 1".', { minLength: 1 })], description)

/** The dimension an id or a name stands for. */
export function findDimension(given: number | string): Dimension {
  const { dimensions } = useStore.getState()
  const ref = refOf(dimensions, given)
  const hits =
    typeof ref === 'number'
      ? dimensions.filter((d) => d.id === ref)
      : dimensions.filter((d) => d.name.trim().toLowerCase() === ref.trim().toLowerCase())
  if (hits.length === 0) throw new CommandError('not_found', `There is no dimension ${typeof ref === 'number' ? ref : `named "${ref}"`}.`)
  if (hits.length > 1) throw new CommandError('invalid_input', `${hits.length} dimensions are named "${ref}" — name it by its id.`)
  return hits[0]
}

const described = (id: number) => {
  const row = evaluatedDimensions().find((r) => r.dim.id === id)
  if (!row) throw new CommandError('internal', 'The dimension is not in the list.')
  return describeDimension(row)
}

/** Close the box the panel leaves open for the next dimension. */
const closeBox = () => {
  if (useStore.getState().dimDraft) useStore.getState().cancelDimension()
}

/** Re-open a dimension, change it with `change`, save it — the edit the
 *  panel's row opens. */
function editDimension(id: number, change: () => void) {
  useStore.getState().editDimension(id)
  try {
    change()
    useStore.getState().commitDimension()
  } finally {
    closeBox()
  }
}

const add: Command<{
  refs: ElementRef[]
  type?: string
  anchor?: SphereAnchor
  limit?: Limit
  basic?: number
  position?: PositionIn
  name?: string
}> = {
  name: 'add',
  title: 'Add a dimension',
  description:
    'Measure between elements, or a size or tolerance of one, as the panel’s dimension box does. refs are the elements by id or name, in slot order (a section counts as the plane it was cut on). Without type, the type follows the elements as clicking them does — two planes their distance, a plane and an axis theirs, and so on; with type, one of ' +
    typeIds().join(', ') +
    ' (the measure-reference guide lists each one’s slots). A width read at one spot, with no element, is dimension.caliper’s. anchor, for two spheres: center (default), gap or span; limit holds the value to a ceiling or a nominal ± band. A loc-position takes the feature, then up to three datums in order (none: the part’s coordinate system), and position. Returns the dimension with its value (mm or degrees, finer than the panel shows), the formatted value and the verdict. Trap: straightness and run-out read whole sections of the scan — atLeast says some were not seen, the value is then the least it can be, and a verdict within its limit answers pass null (untold), not true; with none seen whole the tolerance is refused. One undo step.',
  input: obj(
    {
      refs: arr(elementRefSchema('An element.'), 'The elements, in slot order.', { minItems: 1, maxItems: 4 }),
      type: str('The dimension type — see the description.', { minLength: 1 }),
      anchor: enumOf(['center', 'gap', 'span'] as SphereAnchor[], 'Two spheres: centre to centre (the default), the gap between them, or the span across them.'),
      limit: limitSchema,
      basic: num('An angularity’s basic angle, degrees.'),
      position: positionSchema,
      name: str('A name; otherwise numbered — "Distance 2".', { minLength: 1 }),
    },
    ['refs'],
  ),
  label: () => 'add dimension',
  run: async (input) => {
    requireMeasureFree()
    if (input.type !== undefined && !typeIds().includes(input.type)) {
      throw new CommandError('invalid_input', `There is no dimension type "${input.type}" — there are ${typeIds().join(', ')}.`)
    }
    const els = input.refs.map((ref) => measureRef(ref))
    const cut = els.find((e) => e.section)
    if (cut && input.type !== undefined && dimensionTypeInfo(input.type).family === 'tolerance') {
      throw new CommandError('invalid_input', `${cut.name} is a section — a tolerance reads a measured surface, and a cut has none. Take it on a fitted plane.`)
    }
    showWorkspace('elements')
    const before = useStore.getState().nextDimensionId
    try {
      const store = useStore.getState()
      if (input.type) {
        const refs = assignDimensionRefs(input.type, els.map((e) => ({ id: e.id, kind: e.kind })))
        const info = dimensionTypeInfo(input.type)
        if (!draftRefs(input.type, refs) || els.some((e) => !refs.includes(e.id))) {
          throw new CommandError(
            'invalid_input',
            `A ${english(info.label)} ${info.family === 'tolerance' ? 'tolerance' : 'dimension'} takes ${info.slots.map((s) => english(s.label) + (s.optional ? ' (optional)' : '')).join(info.slots.length > 2 ? ', ' : ' and ')} — ${els.map((e) => e.name).join(', ')} do not seat in it.`,
          )
        }
        store.startDimension(input.type)
        refs.forEach((id, slot) => useStore.getState().setDimensionRef(slot, id))
      } else {
        // The viewport's way: each element clicked in turn, the type
        // following what has been picked.
        store.startDimension('dist-point-point')
        for (const el of els) useStore.getState().selectDimensionElement(el.id)
        const dd = useStore.getState().dimDraft!
        if (dd.refs.some((r) => r === null) || els.some((e) => !dd.refs.includes(e.id))) {
          throw new CommandError('invalid_input', `${els.map((e) => e.name).join(' and ')} make no dimension on their own — name a type.`)
        }
      }
      if (input.anchor) useStore.getState().setDimensionAnchor(input.anchor)
      if (input.limit) useStore.getState().setDimensionLimit(input.limit)
      if (input.basic !== undefined) useStore.getState().setDimensionBasic(input.basic)
      if (input.position) useStore.getState().setDimensionPosition(positionOf(input.position))
      // What the Add button is held to: a value to show.
      const dd = useStore.getState().dimDraft!
      const pool = dimensionRefsOf(useStore.getState().elements, useStore.getState().sections)
      const preview = evaluateDraft(dd, pool, surfaceSource)
      if (!preview) throw new CommandError('internal', 'The dimension box has an empty slot.')
      if (preview.invalid) throw new CommandError('invalid_input', `${english(dimensionTypeInfo(dd.type).label)}: ${english(preview.invalid)}`)
      useStore.getState().commitDimension()
    } finally {
      closeBox()
    }
    const id = before
    if (!useStore.getState().dimensions.some((d) => d.id === id)) throw new CommandError('failed', 'The dimension could not be added.')
    if (input.name) editDimension(id, () => useStore.getState().setDimensionName(input.name!))
    return { dimension: described(id) }
  },
}

const caliper: Command<{
  at: Location
  opposite?: Location
  mode?: CaliperMode
  direction?: 'normal' | 'x' | 'y' | 'z' | 'chord' | { along: ElementRef } | { across: ElementRef }
  width?: number
  limit?: Limit
  name?: string
}> = {
  name: 'caliper',
  title: 'Put a caliper on the scan',
  description:
    'Read a width at one spot the way a hand caliper does: two flat jaws, width across, square to a direction, closed onto the part (mode outside, the default) or opened against the two walls of a gap (inside), each resting on the highest points under it. No element is needed. at is where the first jaw goes; the second finds the far side straight across by itself, through the wall or across the gap, unless opposite puts it. direction: normal (the default, square to the surface at the two spots), x, y or z, chord (the line between the spots), { along } a plane’s normal or an axis, or { across } an axis, from it through at — how a bore’s two-point diameter is taken, with narrow jaws. It reads the scan’s peaks, so a noisy scan reads a little large outside and a little small inside: the answer carries mean (between the averages under the jaws) beside the reading, and for each jaw its contact, the number of points under it, their spread and how far the surface is off square. With too few points under a jaw the reading is only a bound — atLeast outside, atMost inside — and a verdict it does not settle answers pass null (untold). Returns the dimension, listed, limited and removed like every other. One undo step.',
  input: obj(
    {
      at: locationSchema('Where the first jaw goes: a spot on one side of the wall, or on one wall of the gap.'),
      opposite: locationSchema('Where the second jaw goes; found by itself when left out.'),
      mode: enumOf([...CALIPER_MODES], 'outside closes the jaws onto the part, inside opens them in a gap.'),
      direction: oneOf(
        [
          enumOf(['normal', 'x', 'y', 'z', 'chord'], 'Square to the surface, along a coordinate axis, or between the two spots.'),
          obj({ along: elementRefSchema('A plane, for its normal, or an element with an axis, for that.') }, ['along']),
          obj({ across: elementRefSchema('An element with an axis: the jaws close square to it.') }, ['across']),
        ],
        'What the jaws are square to.',
      ),
      width: num('How wide the jaws are across, mm; sized to the part when left out.', { minimum: 1e-4 }),
      limit: limitSchema,
      name: str('A name; otherwise numbered — "Caliper 2".', { minLength: 1 }),
    },
    ['at'],
  ),
  label: () => 'add caliper',
  run: async (input) => {
    requireMeasureFree()
    const jaw = async (at: Location): Promise<CaliperJaw> => {
      const { point, normal } = await resolveLocation(at)
      return { point, normal }
    }
    const a = await jaw(input.at)
    const b = input.opposite ? await jaw(input.opposite) : null
    const given = input.direction ?? 'normal'
    let direction: CaliperDirection
    if (typeof given === 'object') {
      const square = 'across' in given
      const el = measureRef(square ? given.across : (given as { along: ElementRef }).along)
      const fits = el.fit && (isAxisLike(el.fit) || (!square && el.fit.kind === 'plane'))
      if (!fits) throw new CommandError('invalid_input', `${el.name} has no ${square ? 'axis to stand across' : 'direction to stand along'}.`)
      direction = { kind: 'element', id: el.id, ...(square ? { square: true } : {}) }
    } else if (given === 'normal' || given === 'chord') direction = { kind: given }
    else direction = { kind: 'world', axis: given }
    showWorkspace('elements')
    const before = useStore.getState().nextDimensionId
    try {
      const store = useStore.getState()
      store.startDimension('caliper')
      const width = input.width ?? jawWidthFor(store.modelSize)
      store.setCaliper({ mode: input.mode ?? 'outside', direction, width, a, b })
      const { elements, sections } = useStore.getState()
      const read = caliperReader(caliperOf(useStore.getState().dimDraft)!, dimensionRefsOf(elements, sections), 'mm') // units-ok: the answer's units, an id
      if (read.invalid) throw new CommandError('invalid_input', english(read.invalid))
      if (input.limit) store.setDimensionLimit(input.limit)
      if (input.name) store.setDimensionName(input.name)
      store.commitDimension()
    } finally {
      closeBox()
    }
    if (!useStore.getState().dimensions.some((d) => d.id === before)) throw new CommandError('failed', 'The caliper could not be added.')
    return { dimension: described(before) }
  },
}

const setLimit: Command<{ dimension: number | string; limit: Limit | null }> = {
  name: 'set_limit',
  title: 'Set a dimension’s limit',
  description: 'Hold a dimension to a limit — a ceiling, or a nominal ± band — or take it off with null. Returns the dimension with its verdict. One undo step.',
  input: obj(
    {
      dimension: dimensionRefSchema('The dimension.'),
      limit: oneOf([limitSchema, { type: 'null', description: 'No limit.' }], 'The limit, or null for none.'),
    },
    ['dimension', 'limit'],
  ),
  label: () => 'set limit',
  run: async ({ dimension, limit }) => {
    requireMeasureFree()
    const d = findDimension(dimension)
    editDimension(d.id, () => useStore.getState().setDimensionLimit(limit ?? undefined))
    return { dimension: described(d.id) }
  },
}

const setBasic: Command<{ dimension: number | string; basic: number | null }> = {
  name: 'set_basic',
  title: 'Set an angularity’s basic angle',
  description: 'The basic angle an angularity tolerance is read against, in degrees, or null to take it off. One undo step.',
  input: obj(
    {
      dimension: dimensionRefSchema('The angularity.'),
      basic: oneOf([num('Degrees.'), { type: 'null', description: 'None.' }], 'The basic angle.'),
    },
    ['dimension', 'basic'],
  ),
  label: () => 'set basic angle',
  run: async ({ dimension, basic }) => {
    requireMeasureFree()
    const d = findDimension(dimension)
    editDimension(d.id, () => useStore.getState().setDimensionBasic(basic ?? undefined))
    return { dimension: described(d.id) }
  },
}

const setPosition: Command<{ dimension: number | string; position: PositionIn }> = {
  name: 'set_position',
  title: 'Set a position’s basic dimensions',
  description:
    'Where a loc-position tolerance’s feature should be, in the frame its datums make (the part’s coordinates without datums); replaces the whole of what was given before. Refused where the coordinates the zone is held by are not all given — the refusal says which, and where the feature stands. Returns the dimension with its value and verdict. One undo step.',
  input: obj({ dimension: dimensionRefSchema('The position tolerance.'), position: positionSchema }, ['dimension', 'position']),
  label: () => 'set position',
  run: async ({ dimension, position }) => {
    requireMeasureFree()
    const d = findDimension(dimension)
    if (d.type !== 'loc-position') throw new CommandError('invalid_input', `${d.name} is a ${english(dimensionTypeInfo(d.type).label)} — only a loc-position has a true position.`)
    const to = positionOf(position)
    const { elements, sections } = useStore.getState()
    const value = evaluateDraft({ ...d, position: to }, dimensionRefsOf(elements, sections), surfaceSource)
    if (value?.invalid) throw new CommandError('invalid_input', `${d.name}: ${english(value.invalid)}`)
    editDimension(d.id, () => useStore.getState().setDimensionPosition(to))
    return { dimension: described(d.id) }
  },
}

const remove: Command<{ dimension: number | string }> = {
  name: 'remove',
  title: 'Delete a dimension',
  description: 'Delete a dimension or tolerance. One undo step.',
  input: obj({ dimension: dimensionRefSchema('The dimension.') }, ['dimension']),
  label: () => 'delete dimension',
  run: async ({ dimension }) => {
    const d = findDimension(dimension)
    useStore.getState().removeDimension(d.id)
    return { removed: { id: d.id, name: d.name } }
  },
}

export const dimensionCommands = [add, caliper, setLimit, setBasic, setPosition, remove]
