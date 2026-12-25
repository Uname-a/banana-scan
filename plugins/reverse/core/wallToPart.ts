// SPDX-License-Identifier: AGPL-3.0-only
// A wall along a sketch's lines whose open ends run on to the part, as a
// rib's do: each end carried on the way it goes there, the part cut away
// from what comes of it, and the piece that holds the wall as drawn kept.
//
// An end that meets nothing on its way, over the wall's whole height, stays
// where it was drawn, and is told of. So does one drawn onto another line of
// the sketch: it has met what it runs to.

import type { Vec2 } from '../../../src/core/flat/types'
import type { Vec3 } from '../../../src/core/types'
import { addScaled } from '../../../src/core/vec'
import type { SketchFeature, ThinWall } from './features'
import type { ReKernel } from './kernel'
import type { Profile, Shape } from './kernelTypes'
import { drawnFlat, flatChains, type FlatPiece, runOnBy, thinProfiles, thinStrip } from './thinWall'

/** An end on another line of the sketch lies this near it, mm. */
const MEET_MM = 2e-3
/** How far of the way an end runs on is looked at for its having met
 *  nothing: the last share of it. */
const TIP = 0.05
/** Less of a piece than this share of the wall's own is a touch. */
const TOUCHES = 1e-9

type Walled = Pick<SketchFeature, 'frame' | 'sketch'>

const gap = (a: Vec2, b: Vec2) => Math.hypot(a[0] - b[0], a[1] - b[1])
function off(p: Vec2, a: Vec2, b: Vec2): number {
  const d: Vec2 = [b[0] - a[0], b[1] - a[1]]
  const l2 = d[0] * d[0] + d[1] * d[1]
  const t = l2 > 0 ? Math.min(1, Math.max(0, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / l2)) : 0
  return gap(p, [a[0] + d[0] * t, a[1] + d[1] * t])
}
const onOne = (p: Vec2, pieces: readonly FlatPiece[]) => pieces.some((q) => drawnFlat(q).some((x, i, all) => i > 0 && off(p, all[i - 1], x) < MEET_MM))

/** The walls run on to the bodies, one solid a line, and where an end met
 *  nothing. `extrude` makes a solid of a profile as the feature asks. */
export function wallsToPart(k: ReKernel, sketch: Walled, thin: ThinWall, bodies: readonly Shape[], extrude: (profile: Profile) => Shape): { walls: Shape[]; free: Vec3[] } {
  const chains = flatChains(sketch)
  const at = (p: Vec2): Vec3 => addScaled(addScaled(sketch.frame.origin, sketch.frame.basisU, p[0]), sketch.frame.basisV, p[1])
  const profilesOf = (on?: ReadonlyMap<number, readonly [number, number]>): Profile[] => {
    const p = thinProfiles(sketch, thin, on)
    if (typeof p === 'string') throw new Error(p)
    return p
  }
  const walls: Shape[] = []
  const free: Vec3[] = []
  const bin: Shape[] = []
  const keep = (s: Shape) => (bin.push(s), s)
  try {
    const drawn = profilesOf()
    chains.forEach((chain, i) => {
      const own = extrude(drawn[i])
      const points = chain.pieces.flatMap(drawnFlat)
      const ends = [points[0], points[points.length - 1]]
      let going = ([0, 1] as const).filter((e) => !chain.closed && !chains.some((o) => o !== chain && onOne(ends[e], o.pieces)))
      if (going.length === 0 || bodies.length === 0) {
        walls.push(own)
        return
      }
      keep(own)
      // As far as the far side of all there is, from anywhere in it.
      const boxes = [own, ...bodies].map((s) => k.bounds(s))
      const reach = 1.1 * Math.hypot(...[0, 1, 2].map((c) => Math.max(...boxes.map((b) => b.max[c])) - Math.min(...boxes.map((b) => b.min[c]))))
      const volume = k.volume(own)
      const share = (a: Shape, b: Shape) => {
        const both = keep(k.common(a, b))
        return k.solidCount(both) > 0 ? k.volume(both) : 0
      }
      while (going.length > 0) {
        const long: [number, number] = [going.includes(0) ? reach : 0, going.includes(1) ? reach : 0]
        let left = keep(extrude(profilesOf(new Map([[i, long]]))[i]))
        for (const b of bodies) left = keep(k.cut(left, b))
        const pieces = k.solids(left)
        bin.push(...pieces)
        const mine = pieces.filter((s) => share(s, own) > TOUCHES * volume)
        const loose = going.filter((e) => {
          const strip = keep(extrude(thinStrip(sketch, thin, runOnBy(chain.pieces, e, reach * (1 - TIP), reach))))
          return mine.some((s) => share(s, strip) > TOUCHES * volume)
        })
        if (loose.length === 0) {
          // All of the wall inside the part: it is what was drawn.
          for (const s of mine.length > 0 ? mine : [own]) walls.push(bin.splice(bin.indexOf(s), 1)[0])
          return
        }
        free.push(...loose.map((e) => at(ends[e])))
        going = going.filter((e) => !loose.includes(e))
      }
      walls.push(bin.splice(bin.indexOf(own), 1)[0])
    })
    return { walls, free }
  } catch (e) {
    k.release(...walls)
    throw e
  } finally {
    k.release(...bin)
  }
}
