// SPDX-License-Identifier: AGPL-3.0-only
// The Curve box's draft by clicks: where a click on the scan goes for each
// way a curve is read (CurveSource) — one more point of it, the face whose
// rim it is, one of two faces that meet, a tube's start and then the way it
// goes — and what a point dragged or taken out leaves. Numbers alone.

import type { Vec3 } from '../../../src/core/types'
import { addScaled, dot, normalize, sub } from '../../../src/core/vec'
import type { CurveSource } from '../core/features'

/** A place not clicked yet. */
const UNSET: Vec3 = [NaN, NaN, NaN]
const unset = (p: readonly number[]) => p.some(Number.isNaN)

/** How far under the wall clicked a tube's trace starts, mm: inside it, from
 *  where the loop round it is found. */
const UNDER_WALL_MM = 0.3

/** A source of a kind with nothing clicked yet: on the sketch or the curve
 *  given, where it takes one. */
export function emptySource(by: CurveSource['by'], given: { sketch?: number; curve?: number } = {}): CurveSource {
  switch (by) {
    case 'points':
      return { by, points: [], on: 'scan' }
    case 'crease':
      return { by, points: [] }
    case 'rim':
      return { by, at: UNSET, on: 'scan' }
    case 'meet':
      return { by, sides: [{ at: UNSET }, { at: UNSET }] }
    case 'tube':
      return { by, start: UNSET, dir: UNSET, both: true }
    case 'project':
      return { by, sketchId: given.sketch ?? 0, on: 'scan' }
    case 'offset':
      return { by, curve: given.curve ?? 0, distance: 5, on: 'scan' }
  }
}

/** The source with a click taken, or null where this kind takes none. */
export function clickedOn(s: CurveSource, at: Vec3, normal: Vec3 | null): CurveSource | null {
  switch (s.by) {
    case 'points':
    case 'crease':
      return { ...s, points: [...s.points, at] }
    case 'rim':
      return { ...s, at }
    case 'meet': {
      const [a, b] = s.sides
      const open = (x: typeof a) => 'at' in x && unset(x.at)
      if (open(a)) return { ...s, sides: [{ ...a, at } as typeof a, b] }
      if (open(b)) return { ...s, sides: [a, { ...b, at } as typeof b] }
      // Both there already: the last one clicked goes where this click is, as
      // when it went amiss; the first stays, to be dragged.
      return { ...s, near: undefined, sides: 'at' in b || !('at' in a) ? [a, { at }] : [{ at }, b] }
    }
    case 'tube': {
      if (unset(s.start) || !unset(s.dir)) return { ...s, start: normal ? addScaled(at, normal, -UNDER_WALL_MM) : at, dir: UNSET }
      const go = sub(at, s.start)
      // Along the wall, the second click being on it and the start under it.
      const dir = normalize(normal ? addScaled(go, normal, -dot(go, normal)) : go)
      return dir ? { ...s, dir } : null
    }
    default:
      return null
  }
}

/** The points of a source that are shown and dragged, in order; one not
 *  clicked yet is left out, by its index null. */
export function spotsOf(s: CurveSource): { index: number; at: Vec3 }[] {
  const all: (Vec3 | null)[] = s.by === 'points' || s.by === 'crease' ? s.points : s.by === 'rim' ? [s.at] : s.by === 'meet' ? s.sides.map((x) => ('at' in x ? x.at : null)) : s.by === 'tube' ? [s.start] : []
  return all.flatMap((at, index) => (at && !unset(at) ? [{ index, at }] : []))
}

/** The source with one of its points put elsewhere. */
export function spotMoved(s: CurveSource, index: number, at: Vec3): CurveSource {
  if (s.by === 'points' || s.by === 'crease') return { ...s, points: s.points.map((p, i) => (i === index ? at : p)) }
  if (s.by === 'rim') return { ...s, at }
  if (s.by === 'meet') return { ...s, sides: s.sides.map((x, i) => (i === index ? { ...x, at } : x)) as typeof s.sides }
  if (s.by === 'tube') return { ...s, start: at }
  return s
}

/** The source with one of its points taken out. */
export function spotRemoved(s: CurveSource, index: number): CurveSource {
  if (s.by === 'points' || s.by === 'crease') return { ...s, points: s.points.filter((_, i) => i !== index) }
  if (s.by === 'tube') return { ...s, start: UNSET, dir: UNSET }
  return spotMoved(s, index, UNSET)
}

/** What the box asks for next. */
export function nextClick(s: CurveSource): string | null {
  const left = (n: number) => (n === 1 ? 'Click the scan once more.' : `Click the scan at ${n} places.`)
  switch (s.by) {
    case 'points': {
      const least = (s.closed ? 3 : 2) - s.points.length
      return least > 0 ? (s.points.length === 0 ? 'Click along the scan where the curve goes: a point a click.' : left(least)) : null
    }
    case 'crease':
      return s.points.length === 0 ? 'Click a sharp edge of the scan.' : null
    case 'rim':
      return unset(s.at) ? 'Click the face whose rim it is.' : null
    case 'meet': {
      const n = s.sides.filter((x) => 'at' in x && unset(x.at)).length
      return n === 2 ? 'Click the one face, then the other, away from the round between them.' : n === 1 ? 'Click the other face.' : null
    }
    case 'tube':
      return unset(s.start) ? 'Click the tube, then once more further along it.' : unset(s.dir) ? 'Click once more, further along the tube.' : null
    case 'project':
      return s.sketchId > 0 ? null : 'Choose the sketch.'
    case 'offset':
      return s.curve > 0 ? null : 'Choose the curve.'
  }
}
