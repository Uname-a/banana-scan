// SPDX-License-Identifier: AGPL-3.0-only
// A line read off a region of the scan — the axis it is turned about, the
// way it is pulled — as its construction carries it: a row of plain numbers,
// like every other construction's, so that it saves, moves, scales and steps
// through the history as they do. With the line go the numbers that say how
// far to believe it; and where the region has no answer, the number of the
// reason, so that a region changed into one says so instead of standing on
// what it was.

import type { FindingKind, FoundLine } from '../fit/regionLine'
import type { NoFinding, TurnedAxis } from '../fit/turnedRegion'
import type { PulledWay } from '../fit/pulledRegion'
import type { ElementSource, LineFit, Vec3 } from '../types'
import { fmtLen, type DisplayUnits } from '../units'
import { msg, type Message } from '../../i18n'

export const FOUND_KEYS = ['state', 'px', 'py', 'pz', 'dx', 'dy', 'dz', 'length', 'spread', 'spreadDeg', 'share', 'points', 'errorMm', 'errorDeg', 'extra', 'assumed', 'parts'] as const

/** Where a construction's place, direction and lengths stand in the row, for
 *  whoever moves or scales it. */
export const FOUND_POINT = 1
export const FOUND_DIR = 4
export const FOUND_LENGTHS: readonly number[] = [1, 2, 3, 7, 8, 12]

/** The method each finder makes a line by. */
export const FOUND_METHODS: Readonly<Record<string, FindingKind>> = { 'line-turned-axis': 'turned', 'line-pull-direction': 'pulled' }

/** `surface`: something it is made from holds no surface of the scan now. */
export type WhyNot = NoFinding | 'surface'
/** By number, as saved: only ever added to. */
const REASONS: readonly WhyNot[] = ['flat', 'ball', 'none', 'shallow', 'few', 'opposite', 'surface']

/** What the region's parts say, by number, as saved: only ever added to. */
const PARTS: readonly FoundLine['parts'][] = ['agree', 'apart', 'unchecked']

export function foundParams(found: FoundLine | { why: WhyNot }): number[] {
  if ('why' in found) return FOUND_KEYS.map((_, i) => (i === 0 ? -1 - REASONS.indexOf(found.why) : 0))
  const extra = 'turnDeg' in found ? found.turnDeg : found.leanDeg
  const assumed = 'assumed' in found && found.assumed ? 1 : 0
  return [found.guess ? 2 : 1, ...found.at, ...found.dir, found.length, found.spreadMm, found.spreadDeg, found.share, found.points, found.errorMm, found.errorDeg, extra, assumed, PARTS.indexOf(found.parts)]
}

/** What a construction found, or why it found nothing; null for one of
 *  another method, or not looked for yet. */
export function foundOf(method: string, p: readonly number[]): FoundLine | { why: WhyNot } | null {
  const kind = FOUND_METHODS[method]
  if (!kind || p.length < FOUND_KEYS.length || !p.every(Number.isFinite)) return null
  if (p[0] <= 0) return { why: REASONS[-1 - p[0]] ?? 'none' }
  const base = {
    guess: p[0] === 2,
    at: p.slice(1, 4) as Vec3,
    dir: p.slice(4, 7) as Vec3,
    length: p[7],
    spreadMm: p[8],
    spreadDeg: p[9],
    share: p[10],
    points: p[11],
    errorMm: p[12],
    errorDeg: p[13],
    parts: PARTS[p[16]] ?? 'agree',
  }
  return kind === 'turned' ? ({ ...base, turnDeg: p[14] } satisfies TurnedAxis) : ({ ...base, leanDeg: p[14], assumed: p[15] === 1 } satisfies PulledWay)
}

/** How well a line was told, in a sentence or two; null where it was not. */
export function foundWords(method: string, params: readonly number[], units: DisplayUnits): Message | null {
  const f = foundOf(method, params)
  if (!f || 'why' in f) return null
  const told = {
    spread: fmtLen(f.spreadMm, units, 3),
    turned: f.spreadDeg.toFixed(1),
    share: Math.round(f.share * 100),
    deg: f.errorDeg.toFixed(2),
  }
  if ('turnDeg' in f) {
    const more = { ...told, turn: Math.round(f.turnDeg), error: fmtLen(f.errorMm, units, 3) }
    if (f.parts === 'apart') return msg('status.found.turned.apart', more)
    return f.guess ? msg('status.found.turned.guess', more) : msg('status.found.turned', more)
  }
  if (f.assumed) return msg('status.found.pulled.assumed', told)
  const more = { ...told, lean: f.leanDeg.toFixed(2) }
  if (f.parts === 'apart') return msg('status.found.pulled.apart', more)
  if (f.guess) return msg('status.found.pulled.guess', more)
  return f.parts === 'unchecked' ? msg('status.found.pulled.unchecked', more) : msg('status.found.pulled', more)
}

/** The line among an element and all it is made from that is only a guess,
 *  or null: what stands on one is no better than it. */
export function guessUnder<E extends { id: number; source: ElementSource }>(id: number, elements: readonly E[]): E | null {
  const seen = new Set<number>()
  const look = (n: number): E | null => {
    const el = seen.has(n) ? undefined : elements.find((e) => e.id === n)
    seen.add(n)
    if (el?.source.type !== 'constructed') return null
    const f = foundOf(el.source.method, el.source.params)
    if (f && 'guess' in f && f.guess) return el
    for (const ref of el.source.refs) {
      const under = look(ref)
      if (under) return under
    }
    return null
  }
  return look(id)
}

/** The line itself: its scatter is the points' about the shape it was read
 *  from. */
export const foundLine = (f: FoundLine): LineFit => ({
  kind: 'line',
  center: f.at,
  dir: f.dir,
  length: f.length,
  sigma: f.spreadMm,
  usedPoints: f.points,
  regionSize: Math.round(f.points / Math.max(f.share, 1e-9)),
})
