// SPDX-License-Identifier: AGPL-3.0-only
// A rib: an open line filled in its own plane as far as the part's next
// faces, a thickness to each side of the plane, joined to the body.
//
// The line is run on from its ends the way it goes there, and everything on
// one side of it taken as a slab; the body is cut away from the slab, and of
// what is left the pieces lying along the line are the rib. A piece that runs
// on past the part is one the part does not close, and is refused.

import type { Vec2 } from '../../../src/core/flat/types'
import type { Vec3 } from '../../../src/core/types'
import { add, addScaled, scale } from '../../../src/core/vec'
import type { RibFeature, SketchFeature } from './features'
import type { ReKernel } from './kernel'
import type { Shape, Tracked } from './kernelTypes'
import { crossesItself, drawnFlat, lifted, placedFlat, type FlatPiece } from './thinWall'

export type FlatChain = { pieces: FlatPiece[]; closed: boolean }

/** How near two ends lie to be one. */
const MEET_MM = 2e-3

const gap = (a: Vec2, b: Vec2) => Math.hypot(a[0] - b[0], a[1] - b[1])
const off = (p: Vec2, d: Vec2, s: number): Vec2 => [p[0] + d[0] * s, p[1] + d[1] * s]
const unit2 = (d: Vec2): Vec2 => {
  const l = Math.hypot(d[0], d[1]) || 1
  return [d[0] / l, d[1] / l]
}
const dot2 = (a: Vec2, b: Vec2) => a[0] * b[0] + a[1] * b[1]

interface Filled {
  /** Everything on the side filled, as far as `reach`. */
  loop: FlatPiece[]
  /** The way it is filled, and where along it the line first comes: there
   *  a drafted rib is as thick as asked, wider wherever it is deeper. */
  way: Vec2
  first: number
  /** Points just inside, along the line. */
  along: Vec2[]
}

/** The side of a chain to fill, out as far as `reach`: its ends run on, but
 *  where another line of the sketch is met. */
function filledSide(chain: FlatChain, others: readonly FlatChain[], left: boolean, reach: number): Filled | string {
  const drawn = chain.pieces.map(drawnFlat)
  const line = [drawn[0][0], ...drawn.flatMap((d) => d.slice(1))]
  const [a, b] = [line[0], line[line.length - 1]]
  const chord = unit2([b[0] - a[0], b[1] - a[1]])
  if (chain.closed || gap(a, b) < 1e-3) return 'A rib is drawn as an open line; this one closes on itself. Extrude a closed one, or give it a wall (thin).'
  const way: Vec2 = left ? [-chord[1], chord[0]] : [chord[1], -chord[0]]
  const met = (p: Vec2) => others.some((o) => o !== chain && o.pieces.some((q) => drawnFlat(q).some((x, i, all) => i > 0 && nearSegment(p, all[i - 1], x) < MEET_MM)))
  const tail = (p: Vec2, before: Vec2, out: number): { on: Vec2; far: Vec2 } => {
    if (met(p)) return { on: p, far: off(p, way, 3 * reach) }
    const on = off(p, unit2([p[0] - before[0], p[1] - before[1]]), reach)
    return { on, far: off(off(on, way, 3 * reach), chord, out * reach) }
  }
  const [s, e] = [tail(a, line[1], -1), tail(b, line[line.length - 2], 1)]
  const straight = (p: Vec2, q: Vec2): FlatPiece[] => (gap(p, q) > 1e-9 ? [{ kind: 'line', a: p, b: q }] : [])
  const loop = [...straight(s.on, a), ...chain.pieces, ...straight(b, e.on), ...straight(e.on, e.far), ...straight(e.far, s.far), ...straight(s.far, s.on)]
  if (crossesItself(loop.flatMap((p) => drawnFlat(p).slice(0, -1)))) return 'The rib’s line turns back on itself: run on from its ends it crosses itself. Draw it shorter, or as two.'
  const inset = 0.02
  return { loop, way, first: Math.min(...line.map((p) => dot2(p, way)), ...chain.pieces.flatMap((p) => crest(p, way))), along: drawn.flatMap((d) => pointsAlong(d, 12)).map((p) => off(p, way, inset)) }
}

/** Where an arc bulges furthest against a way, along that way, if it reaches
 *  so far round: between two of its drawn points, as a rule. */
function crest(p: FlatPiece, way: Vec2): number[] {
  if (p.kind !== 'arc') return []
  const turn = 2 * Math.PI
  const past = (Math.atan2(-way[1], -way[0]) - p.start) * Math.sign(p.sweep)
  return ((past % turn) + turn) % turn <= Math.abs(p.sweep) ? [dot2(p.c, way) - p.r] : []
}

function nearSegment(p: Vec2, a: Vec2, b: Vec2): number {
  const d: Vec2 = [b[0] - a[0], b[1] - a[1]]
  const t = Math.min(1, Math.max(0, dot2([p[0] - a[0], p[1] - a[1]], d) / (dot2(d, d) || 1)))
  return gap(p, off(a, d, t))
}

/** Points spread along drawn points, clear of both ends. */
function pointsAlong(line: readonly Vec2[], count: number): Vec2[] {
  const at = [0]
  for (let i = 1; i < line.length; i++) at.push(at[i - 1] + gap(line[i - 1], line[i]))
  return Array.from({ length: count }, (_, k) => {
    const s = (at[at.length - 1] * (k + 0.5)) / count
    const i = Math.max(1, at.findIndex((x) => x >= s))
    return off(line[i - 1], unit2([line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]]), s - at[i - 1])
  })
}

/** One line's rib, clear of the body — or why there is none. */
function ribAlong(k: ReKernel, body: Shape, frame: SketchFeature['frame'], chain: FlatChain, all: readonly FlatChain[], left: boolean, rib: Pick<RibFeature, 'thickness' | 'side' | 'draftDeg'>): Shape[] | string {
  const lean = Math.tan(((rib.draftDeg ?? 0) * Math.PI) / 180)
  const t = rib.thickness
  const [lo, hi] = rib.side === 'left' ? [0, t] : rib.side === 'right' ? [-t, 0] : [-t / 2, t / 2]
  const box = k.bounds(body)
  const diagonal = Math.hypot(...[0, 1, 2].map((i) => box.max[i] - box.min[i]))
  const at = (p: Vec2): Vec3 => addScaled(addScaled(frame.origin, frame.basisU, p[0]), frame.basisV, p[1])
  const line = chain.pieces.flatMap(drawnFlat).map(at)
  const size = diagonal + Math.max(...line.map((p) => Math.hypot(...[0, 1, 2].map((i) => Math.max(0, box.min[i] - p[i], p[i] - box.max[i])))))
  const wide = t + 4 * size * lean
  const reach = 2 * size + 2 * wide
  const side = filledSide(chain, all, left, reach)
  if (typeof side === 'string') return side
  const made: Shape[] = []
  try {
    const keep = (s: Shape) => (made.push(s), s)
    const face = keep(k.face(placedFlat([{ outer: side.loop.map(lifted), holes: [] }], frame)[0]))
    const deep = 5 * reach
    let slab = keep(k.extrude(face, frame.normal, lo - (lean > 0 ? deep * lean : 0), hi + (lean > 0 ? deep * lean : 0)))
    if (lean > 0) {
      // The sides lean out from the line on, as the rib leaves a mould.
      const up = Math.min(1, (0.4 * t) / lean)
      const chord: Vec2 = [side.way[1], -side.way[0]]
      const [n, d, c] = [frame.normal, dir(frame, side.way), dir(frame, chord)]
      const corner = (s: number, w: number): Vec3 => addScaled(addScaled(addScaled(at([side.way[0] * side.first, side.way[1] * side.first]), d, s), n, w), c, -deep)
      const wedge = [corner(-up, lo + up * lean), corner(-up, hi - up * lean), corner(deep, hi + deep * lean), corner(deep, lo - deep * lean)]
      // Across, from the far side of the line to the other.
      const middle = keep(k.face({ outer: wedge.map((p, i) => ({ kind: 'line', a: p, b: wedge[(i + 1) % 4] })), holes: [] }))
      slab = keep(k.common(slab, keep(k.extrude(middle, c, 0, 2 * deep))))
    }
    const left_ = keep(k.cut(slab, body))
    const pieces = k.solids(left_)
    made.push(...pieces)
    const probes = side.along.map((p) => addScaled(at(p), frame.normal, (lo + hi) / 2))
    const own = pieces.filter((s) => probes.some((p) => k.containsPoint(s, p)))
    if (own.length === 0) return 'The rib’s line lies inside the body all along: there is nothing to fill beside it.'
    const room = wide + 1e-3 * size
    const lineBox = { min: [0, 1, 2].map((i) => Math.min(...line.map((p) => p[i]))), max: [0, 1, 2].map((i) => Math.max(...line.map((p) => p[i]))) }
    const past = own.some((s) => {
      const b = k.bounds(s)
      return [0, 1, 2].some((i) => b.min[i] < Math.min(box.min[i], lineBox.min[i]) - room || b.max[i] > Math.max(box.max[i], lineBox.max[i]) + room)
    })
    if (past) return `The part does not close the rib: filled from its line towards ${wayWords(dir(frame, side.way))}, it runs on past the part.`
    for (const s of own) made.splice(made.indexOf(s), 1)
    return own
  } finally {
    k.release(...made)
  }
}

const dir = (frame: SketchFeature['frame'], d: Vec2): Vec3 => add(scale(frame.basisU, d[0]), scale(frame.basisV, d[1]))
const wayWords = (d: Vec3) => `(${d.map((x) => Math.round(x * 100) / 100 + 0).join(', ')})`

/** The body with a rib along each of a sketch's lines. */
export function ribbed(k: ReKernel, body: Shape, frame: SketchFeature['frame'], chains: readonly FlatChain[], rib: Pick<RibFeature, 'thickness' | 'side' | 'draftDeg' | 'reverse'>): Tracked {
  if (chains.length === 0) throw new Error('The sketch has no lines to make a rib of.')
  const made: Shape[] = []
  try {
    for (const chain of chains) {
      // Not told which side: the line's left as it was drawn, or, where the
      // part does not close that, its right.
      const sides = rib.reverse === undefined ? [true, false] : [!rib.reverse]
      let why: string | null = null
      for (const left of sides) {
        const own = ribAlong(k, body, frame, chain, chains, left, rib)
        if (typeof own !== 'string') {
          made.push(...own)
          why = null
          break
        }
        why ??= own
      }
      if (why) throw new Error(`${why} Carry the ends of the line to faces of the body${rib.reverse === undefined ? '' : ', or fill its other side (reverse)'}.`)
    }
    const tool = made.length > 1 ? k.fuseAll(made) : made[0]
    if (made.length > 1) made.push(tool)
    const [was, added] = [k.volume(body), k.volume(tool)]
    const out = k.fuseTracked(body, tool)
    if (!k.isClosedSolid(out.shape) || k.solidCount(out.shape) !== k.solidCount(body) || Math.abs(k.volume(out.shape) - was - added) > 1e-5 * was) {
      k.release(out.shape)
      throw new Error('The rib and the body do not come out as one closed solid.')
    }
    return out
  } finally {
    k.release(...made)
  }
}
