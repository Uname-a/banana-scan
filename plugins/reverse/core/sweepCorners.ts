// SPDX-License-Identifier: AGPL-3.0-only
// A profile swept round sharp corners. The kernel's sweep turns no corner:
// round one its skin comes open. So the path is taken apart at its corners,
// the profile swept along each stretch and on past its ends, and each end cut
// off by the plane that halves the corner — where the two sides, being each
// other's mirror image in it, meet edge to edge, as a picture frame's do.

import type { Vec3 } from '../../../src/core/types'
import { add, addScaled, cross, dot, len, normalize, scale, sub } from '../../../src/core/vec'
import type { ReKernel } from './kernel'
import { mmWords } from './kernelSew'
import type { LoopPiece, Profile, Shape } from './kernelTypes'
import { piecePoints } from './loops'
import { turnedOnto } from './pathPieces'
import { curveOfPieces, type PathCurve } from './pathPlanes'
import { moveProfiles, profileMiddle } from './profiles'

/** The path turns a corner from this on, degrees: under it, it runs on. */
const CORNER_DEG = 1
/** Between two lines from this on: a round drawn as many short lines turns
 *  by less than a degree at each, and by all of it in the end. */
const LINES_CORNER_DEG = 0.05
/** A corner turning back by more than this comes to no mitre, degrees. */
const MOST_DEG = 150
/** Round a closed path the section comes back this near itself, mm. */
const BACK_MM = 1e-3

const r3 = (x: number) => Math.round(x * 1000) / 1000 || 0
const place = (p: Vec3) => `(${p.map(r3).join(', ')})`
// units-ok: build message, also the agent's answer
const mm = (d: number) => `${mmWords(d)} mm`
const turnOf = (a: Vec3, b: Vec3) => (Math.acos(Math.max(-1, Math.min(1, dot(a, b)))) * 180) / Math.PI

type Span = PathCurve['spans'][number]
const leaves = (s: Span) => s.at(0).tangent
const comes = (s: Span) => s.at(s.length).tangent

/** How far a path turns where each of its pieces starts, degrees — its first
 *  too where it is closed; 0 where it runs on. */
export function cornersOn(path: PathCurve, pieces: readonly LoopPiece[]): number[] {
  return path.spans.map((s, i) => {
    if (i === 0 && !path.closed) return 0
    const before = (i || path.spans.length) - 1
    const turn = turnOf(comes(path.spans[before]), leaves(s))
    return turn > (pieces[before].kind === 'line' && pieces[i].kind === 'line' ? LINES_CORNER_DEG : CORNER_DEG) ? turn : 0
  })
}

/** How far off square to the path the kernel's own sweep lets a section get
 *  at most, degrees: it turns with every round, and at no corner. */
export function mostLean(path: PathCurve): number {
  let way = leaves(path.spans[0])
  let most = 0
  for (const s of path.spans) {
    most = Math.max(most, turnOf(way, leaves(s)))
    let was = leaves(s)
    for (const f of [0.25, 0.5, 0.75, 1]) {
      const next = s.at(s.length * f).tangent
      way = turnedOnto(was, next, s.start, s.start).dir(way)
      was = next
    }
  }
  return most
}

/** The profile swept along lines and arcs with corners among them, each
 *  mitred, or an error saying which cannot be. */
export function mitredSweep(k: ReKernel, profile: Profile, pieces: readonly LoopPiece[]): Shape {
  const path = curveOfPieces(pieces)
  if (typeof path === 'string') throw new Error(path)
  const n = pieces.length
  const spans = path.spans
  const turns = cornersOn(path, pieces)
  const cornerAt = (i: number) => turns[i] > 0
  // The profile in the plane square to the path where it starts, wherever
  // along the first side it was drawn.
  const start = spans[0].start
  const drawn = addScaled(start, leaves(spans[0]), dot(sub(profileMiddle(profile), start), leaves(spans[0])))
  let here = moveProfiles([profile], turnedOnto(leaves(spans[0]), leaves(spans[0]), drawn, start))[0]
  const turned = (from: Vec3, to: Vec3, at: Vec3, on: Vec3) => (here = moveProfiles([here], turnedOnto(from, to, at, on))[0])
  /** Carried along a piece, turning as little as it can: by halves, an arc
   *  of more than half a turn being two of less. */
  const along = (s: Span) => {
    let was = s.at(0)
    for (const f of [0.25, 0.5, 0.75, 1]) {
      const next = s.at(s.length * f)
      turned(was.tangent, next.tangent, was.point, next.point)
      was = next
    }
  }
  // A closed path begun at its first corner: it may start midway of a side.
  const first = path.closed ? spans.findIndex((_, i) => cornerAt(i)) : 0
  for (let i = 0; i < first; i++) {
    if (i > 0) turned(comes(spans[i - 1]), leaves(spans[i]), spans[i].start, spans[i].start)
    along(spans[i])
  }
  if (first > 0) turned(comes(spans[first - 1]), leaves(spans[first]), spans[first].start, spans[first].start)
  const begun = here
  const order = spans.map((_, i) => (i + first) % n)
  const stretches: number[][] = []
  for (const [j, i] of order.entries()) {
    if (j === 0 || cornerAt(i)) stretches.push([i])
    else stretches[stretches.length - 1].push(i)
  }
  // Round one corner alone, in two: a side cannot be joined to itself.
  if (path.closed && stretches.length === 1 && n > 1) stretches.push(stretches[0].splice(n >> 1))
  const points = (p: Profile) => p.outer.flatMap((x) => piecePoints(x))
  /** The plane halving the corner between two ways, and how far the
   *  section's points are carried on to it, or back, along the first. */
  const mitre = (from: Vec3, to: Vec3, at: Vec3, section: readonly Vec3[]) => {
    const turn = turnOf(from, to)
    if (turn > MOST_DEG) throw new Error(`The path turns back by ${turn.toFixed(0)}° at ${place(at)}: the two sides come to no mitre. Round the corner, or sweep each side on its own.`)
    const normal = normalize(add(from, to))!
    const run = section.map((q) => -dot(sub(q, at), normal) / dot(from, normal))
    return { at, normal, on: Math.max(0, ...run), back: Math.max(0, ...run.map((x) => -x)), reach: Math.max(...section.map((q) => len(sub(q, at)))) }
  }
  type Mitre = ReturnType<typeof mitre>
  const made: Shape[] = []
  const sides: Shape[] = []
  try {
    const ends: (Mitre | null)[] = []
    const sections = stretches.map((own, j) => {
      if (j > 0) {
        const [was, next] = [spans[stretches[j - 1][stretches[j - 1].length - 1]], spans[own[0]]]
        turned(comes(was), leaves(next), next.start, next.start)
      }
      const section = here
      own.forEach((i, h) => {
        if (h > 0) turned(comes(spans[i - 1 < 0 ? n - 1 : i - 1]), leaves(spans[i]), spans[i].start, spans[i].start)
        along(spans[i])
      })
      const next = j + 1 < stretches.length ? stretches[j + 1][0] : path.closed ? stretches[0][0] : null
      const last = spans[own[own.length - 1]]
      ends.push(next === null ? null : mitre(comes(last), leaves(spans[next]), spans[next].start, points(here)))
      return section
    })
    if (path.closed) {
      const back = moveProfiles([here], turnedOnto(comes(spans[(first || n) - 1]), leaves(spans[first]), spans[first].start, spans[first].start))[0]
      const [a, b] = [points(begun), points(back)]
      if (a.some((p, i) => len(sub(p, b[i])) > BACK_MM)) throw new Error('Round the closed path the section comes back turned against itself: it would not meet where it began. Leave the path open, or draw it in one plane.')
    }
    stretches.forEach((own, j) => {
      const [before, after] = [j > 0 ? ends[j - 1] : path.closed ? ends[ends.length - 1] : null, ends[j]]
      const straight = (i: number) => (pieces[i].kind === 'line' ? spans[i].length : 0)
      const [head, tail] = [own[0], own[own.length - 1]]
      // The inside of a corner is cut back out of the side beside it, which
      // has to be straight for as long, and long enough for both its ends.
      const need = (m: Mitre | null) => m?.back ?? 0
      const tight = (m: Mitre, room: number) =>
        new Error(`The path turns a corner at ${place(m.at)} and the section reaches ${mm(m.reach)} from it: on the inside the mitre takes ${mm(need(m))} of the side beside it, which is straight for ${mm(room)} there. A smaller profile, or the corner rounded.`)
      if (own.length === 1 && need(before) + need(after) > straight(head) + 1e-6) throw tight((need(before) > need(after) ? before : after)!, Math.max(0, straight(head) - Math.min(need(before), need(after))))
      if (need(before) > straight(head) + 1e-6) throw tight(before!, straight(head))
      if (need(after) > straight(tail) + 1e-6) throw tight(after!, straight(tail))
      const past = (m: Mitre | null) => (m ? m.on + 0.1 * m.reach + 1e-3 : 0)
      const [t0, t1] = [leaves(spans[head]), comes(spans[tail])]
      const [a, b] = [addScaled(spans[head].start, t0, -past(before)), addScaled(spans[tail].end, t1, past(after))]
      const run = own.map((i) => pieces[i])
      if (before) {
        if (run[0].kind === 'line') run[0] = { ...run[0], a }
        else run.unshift({ kind: 'line', a, b: spans[head].start })
      }
      if (after) {
        const end = run[run.length - 1]
        if (end.kind === 'line') run[run.length - 1] = { ...end, b }
        else run.push({ kind: 'line', a: spans[tail].end, b })
      }
      let side = k.sweep(moveProfiles([sections[j]], turnedOnto(t0, t0, spans[head].start, a))[0], run)
      made.push(side)
      for (const [m, out] of [[before, -1], [after, 1]] as const) {
        if (!m) continue
        const normal = scale(m.normal, out)
        // As far as the mitre itself reaches: on the inside of a sharp corner
        // well past the section.
        const size = 2 * (past(m) + m.back + m.reach) + 1e-3
        const block = k.extrude(...blockOn(k, m.at, normal, size, made))
        made.push(block)
        side = k.cut(side, block)
        made.push(side)
      }
      sides.push(side)
    })
    if (sides.length === 1) return made.splice(made.indexOf(sides[0]), 1)[0]
    const whole = k.fuseAll(sides)
    const sum = sides.reduce((v, s) => v + k.volume(s), 0)
    if (!k.isClosedSolid(whole) || Math.abs(k.volume(whole) - sum) > 1e-5 * sum) {
      k.release(whole)
      throw new Error('The sides of the path run into one another: the sweep would go through itself. A smaller profile, or a path further apart.')
    }
    return whole
  } finally {
    k.release(...made)
  }
}

/** What to extrude for a block standing on a plane: its square, the way and
 *  how far. */
function blockOn(k: ReKernel, at: Vec3, normal: Vec3, half: number, made: Shape[]): [Shape, Vec3, number, number] {
  const u = normalize(cross(normal, Math.abs(normal[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]))!
  const v = cross(normal, u)
  const corner = (x: number, y: number) => addScaled(addScaled(at, u, x * half), v, y * half)
  const square = [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)]
  const face = k.face({ outer: square.map((a, i) => ({ kind: 'line', a, b: square[(i + 1) % 4] })), holes: [] })
  made.push(face)
  return [face, normal, 0, half]
}
