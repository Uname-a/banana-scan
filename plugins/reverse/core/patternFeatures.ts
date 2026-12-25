// SPDX-License-Identifier: AGPL-3.0-only
// Features repeated on the body they work on. A feature's own geometry is
// what it changed: what the body lost by it and what it gained, read off the
// body as it stood before it and after it. Each copy takes the same away and
// puts the same on where the pattern's motion carries it — a hole with its
// chamfer, a boss with the round at its foot — feature by feature, in the
// order they were built.

import type { Rigid } from '../../../src/core/deviation/rigid'
import type { Feature, PatternFeature } from './features'
import type { ReKernel } from './kernel'
import { composeHistory } from './kernelMath'
import { isTrap } from './kernelOps'
import type { FaceHistory, Shape } from './kernelTypes'

/** The kinds a pattern can repeat on their body: those that take away from
 *  it or add to it where they stand. */
const REPEATED = new Set<Feature['kind']>(['extrude', 'revolve', 'loft', 'sweep', 'wrap', 'gear', 'extract', 'thicken', 'hole', 'thread', 'rib', 'fillet', 'chamfer', 'boolean', 'moveFace', 'deleteFace', 'draft', 'pattern'])

/** Why a feature cannot be repeated by a pattern, or null. */
export function notRepeated(f: Feature): string | null {
  if (f.kind === 'pattern') return f.features?.length ? null : `${f.name} makes copies of a whole body: name the features it copies instead.`
  if (!REPEATED.has(f.kind)) return `${f.name} is ${f.kind === 'sketch' ? 'a sketch' : `a ${f.kind}`}, which takes nothing from a body and adds nothing to it where it stands.`
  if ('op' in f && f.op === 'new') return `${f.name} makes a body of its own: pattern that body, and join or cut with it after.`
  return null
}

/** How many copies a pattern makes, the original counted. */
export const copiesOf = (f: Pick<PatternFeature, 'mode' | 'count'> & { count2?: number; axis2?: unknown }): number => f.count * (f.mode === 'linear' && f.axis2 && (f.count2 ?? 1) >= 2 ? f.count2! : 1)

/** A motion as the kernel takes it, row-major 3 × 4. */
export const matrixOf = (m: Rigid): number[] => [m.r[0], m.r[1], m.r[2], m.t[0], m.r[3], m.r[4], m.r[5], m.t[1], m.r[6], m.r[7], m.r[8], m.t[2]]

/** A piece smaller than this is what rounding leaves, mm³. */
const NOTHING_MM3 = 1e-6
/** What is taken and put on has to make up the change in volume to this
 *  share of the body. */
const VOLUME_SHARE = 1e-7
/** A piece nearer the body than this touches it, mm. */
const TOUCH_MM = 1e-6

/** What a feature changed: the pieces the body lost, and those it gained. */
export interface Change { name: string; lost: Shape[]; gained: Shape[] }

/** What a feature changed, by the body before it and after it. The two stay
 *  the caller's; the pieces are the caller's to release. */
export function changeOf(k: ReKernel, name: string, before: Shape, after: Shape): Change {
  const less = (a: Shape, b: Shape): Shape[] => {
    let cut: Shape
    try {
      cut = k.cutTracked(a, b).shape
    } catch (e) {
      // Nothing left is no failure; what is missing shows in the volumes.
      if (isTrap(e)) throw e
      return []
    }
    const solids = k.solids(cut)
    k.release(cut)
    return solids.filter((s) => {
      if (Math.abs(k.volume(s)) > NOTHING_MM3) return true
      k.release(s)
      return false
    })
  }
  const lost = less(before, after)
  const gained = less(after, before)
  const sum = (s: Shape[]) => s.reduce((v, x) => v + k.volume(x), 0)
  const whole = k.volume(before)
  const change = whole - k.volume(after)
  if (Math.abs(sum(lost) - sum(gained) - change) > Math.max(1e-4, VOLUME_SHARE * Math.abs(whole))) {
    k.release(...lost, ...gained)
    throw new Error(`What ${name} changed on the body cannot be told apart from the rest of it, so it cannot be repeated. Make its tool a body of its own, pattern that, and join or cut with it.`)
  }
  if (lost.length === 0 && gained.length === 0) throw new Error(`${name} changes nothing on the body, so there is nothing to repeat.`)
  return { name, lost, gained }
}

/** A body with the changes repeated. */
export interface Repeated {
  shape: Shape
  history: FaceHistory
  /** The copies that take nothing from the body, off its material. */
  idle: number[]
}

/** The copies with a piece standing apart from the body they were joined
 *  to: in a solid of `after` that shares nothing with `before` — one that
 *  touches it along an edge or in a point is no part of it, one held by
 *  another copy is. */
function standingApart(k: ReKernel, before: Shape, after: Shape, on: readonly { instance: number; piece: Shape }[]): number[] {
  const made = k.solids(after)
  if (made.length === 1) {
    k.release(...made)
    return []
  }
  const shares = (a: Shape, b: Shape): boolean => {
    let both: Shape
    try {
      both = k.common(a, b)
    } catch (e) {
      // Nothing in common is no failure.
      if (isTrap(e)) throw e
      return false
    }
    const some = Math.abs(k.volume(both)) > NOTHING_MM3
    k.release(both)
    return some
  }
  try {
    const loose = made.filter((s) => !shares(s, before))
    return [...new Set(on.filter(({ piece }) => loose.some((s) => shares(s, piece))).map((x) => x.instance))]
  } finally {
    k.release(...made)
  }
}

/** `body` with every change repeated at each motion, in turn. A copy that
 *  adds any material standing apart from the body is refused; one that would
 *  take some where there is none is said. The body stays the caller's. */
export function repeatChanges(k: ReKernel, body: Shape, changes: readonly Change[], motions: readonly { instance: number; m: Rigid }[]): Repeated {
  let shape = body
  let history: FaceHistory = new Map()
  const busy = new Set<number>()
  const step = (next: { shape: Shape; history: FaceHistory }) => {
    if (shape !== body) k.release(shape)
    shape = next.shape
    history = composeHistory(history, next.history)
  }
  const moved: Shape[] = []
  const placed = (pieces: readonly Shape[], m: Rigid) => pieces.map((p) => {
    const at = k.transformTracked(p, matrixOf(m)).shape
    moved.push(at)
    return at
  })
  const all = (tools: Shape[]): Shape => {
    if (tools.length === 1) return tools[0]
    const one = k.fuseAll(tools)
    moved.push(one)
    return one
  }
  try {
    for (const c of changes) {
      const off: Shape[] = []
      const on: { instance: number; piece: Shape }[] = []
      for (const { instance, m } of motions) {
        const lost = placed(c.lost, m)
        if (lost.some((s) => k.distanceBetween(shape, s) <= TOUCH_MM)) {
          busy.add(instance)
          off.push(...lost)
        }
        if (c.gained.length > 0) busy.add(instance)
        on.push(...placed(c.gained, m).map((piece) => ({ instance, piece })))
      }
      if (off.length > 0) step(k.cutTracked(shape, all(off)))
      if (on.length === 0) continue
      const joined = k.fuseTracked(shape, all(on.map((x) => x.piece)))
      const apart = standingApart(k, shape, joined.shape, on)
      if (apart.length === 0) {
        step(joined)
        continue
      }
      k.release(joined.shape)
      throw new Error(`Cop${apart.length === 1 ? 'y' : 'ies'} ${apart.join(', ')} of ${c.name} would stand apart from the body. Leave ${apart.length === 1 ? 'it' : 'them'} out — skip: [${apart.join(', ')}] — or change the count or the spacing.`)
    }
  } catch (e) {
    if (shape !== body) k.release(shape)
    throw e
  } finally {
    k.release(...moved)
  }
  return { shape, history, idle: motions.map((m) => m.instance).filter((i) => !busy.has(i)) }
}
