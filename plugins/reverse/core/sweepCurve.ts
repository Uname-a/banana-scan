// SPDX-License-Identifier: AGPL-3.0-only
// A profile set onto a curve read off the scan, for a sweep along it. A
// sketched path starts where it was drawn and leaves the way it was drawn; a
// curve off a scan starts at the end of what was read, along whatever way
// the part runs there, and both shift a little at every build. So the curve
// is run from the end nearest the profile — a closed one from the place
// nearest it — and the profile, which has only to be near square to it near
// its start, is turned the last bit onto it. Pure numbers.

import type { Vec3 } from '../../../src/core/types'
import { dot, len, scale, sub } from '../../../src/core/vec'
import type { LoopPiece, Profile } from './kernelTypes'
import { mmWords } from './kernelSew'
import { nearestOnPath, reversedPieces, splitPath, turnedOnto } from './pathPieces'
import { curveOfPieces } from './pathPlanes'
import { moveProfiles, profileMiddle } from './profiles'
import { piecePoints } from './loops'

/** The most a profile is turned to stand square to a curve, degrees. */
const TURN_MOST_DEG = 15
/** Turned by more than this it is said, degrees; and moved, mm. */
const TURN_SAID_DEG = 0.5
const MOVE_SAID_MM = 0.05

const r3 = (x: number) => Math.round(x * 1000) / 1000 || 0
const place = (p: Vec3) => `(${p.map(r3).join(', ')})`

/** A curve run from where the profile stands: its pieces, where it starts
 *  and the way it leaves. */
export function runFrom(pieces: readonly LoopPiece[], middle: Vec3): { pieces: LoopPiece[]; closed: boolean; start: Vec3; tangent: Vec3 } | string {
  const path = curveOfPieces(pieces)
  if (typeof path === 'string') return path
  let run = [...pieces]
  if (path.closed) {
    const [before, after] = splitPath(pieces, nearestOnPath(path, middle).s)
    run = [...after, ...before]
  } else {
    const [a, b] = [path.spans[0].start, path.spans[path.spans.length - 1].end]
    if (len(sub(b, middle)) < len(sub(a, middle))) run = reversedPieces(pieces)
  }
  const own = curveOfPieces(run)
  if (typeof own === 'string') return own
  return { pieces: run, closed: path.closed, start: own.spans[0].start, tangent: own.spans[0].at(0).tangent }
}

const START = 'where it starts'

/** The profile set square onto a curve where it starts, with what was done
 *  to it, or why it is not near enough. */
export function profileOnCurve(sketch: string, curve: string, profile: Profile, normal: Vec3, run: { start: Vec3; tangent: Vec3 }, there = START): { profile: Profile; note?: string } | string {
  const from = profileMiddle(profile)
  const n = dot(normal, run.tangent) < 0 ? scale(normal, -1) : normal
  const lean = (Math.acos(Math.min(1, dot(n, run.tangent))) * 180) / Math.PI
  const where = `${there === START ? `${curve} starts at ${place(run.start)} and leaves along ${place(run.tangent)}` : `${curve} runs by ${place(run.start)} there, along ${place(run.tangent)}`} — reverse.plane.along_path { path: { curve } } gives the plane square to it there.`
  if (lean > TURN_MOST_DEG) return `${sketch}'s plane stands ${lean.toFixed(1)}° off square to it ${there}, more than the ${TURN_MOST_DEG}° it is turned by. ${where}`
  const along = dot(sub(run.start, from), n)
  // units-ok: build message, also the agent's answer
  const far = (d: number) => `${mmWords(d)} mm`
  const reach = Math.max(...profile.outer.flatMap((p) => piecePoints(p)).map((q) => len(sub(q, from))))
  if (Math.abs(along) > reach) return `${sketch}'s plane lies ${far(Math.abs(along))} off it ${there}, more than the profile's own reach of ${far(reach)}. ${where}`
  const apart = len(sub(sub(run.start, from), scale(n, along)))
  if (apart > 2 * reach) return `${sketch}'s profile stands ${far(apart)} aside of it ${there} and reaches only ${far(reach)}. ${where}`
  // Turned about the place where the curve's start stands over its plane.
  const about = sub(run.start, scale(n, along))
  const [moved] = moveProfiles([profile], turnedOnto(n, run.tangent, about, run.start))
  const said = [...(lean > TURN_SAID_DEG ? [`turned ${lean.toFixed(1)}°`] : []), ...(Math.abs(along) > MOVE_SAID_MM ? [`moved ${far(Math.abs(along))}`] : [])]
  return { profile: moved, ...(said.length > 0 ? { note: there === START ? `The profile was ${said.join(' and ')} onto the curve's start, to stand square to it there.` : `${sketch} was ${said.join(' and ')} onto it ${there}, to stand square to it.` } : {}) }
}
