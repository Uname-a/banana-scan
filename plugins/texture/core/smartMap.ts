// SPDX-License-Identifier: AGPL-3.0-only
// T42: the mapping that suits a part. A handle or a knob is wrapped about its
// own axis with a whole number of repeats round it, so the pattern closes on
// itself with no seam — the tile stretched or squeezed round the girth to the
// nearest whole number of tiles — and the seam it does have, where the tile's
// two edges meet, is put where the part is least seen: underneath, or at the
// back when its axis stands upright. The texture fades out over a short way
// before the part's ends. A flat, a lever's broad side or the bed is mapped
// square onto its plane.

import type { Vec3 } from '../../../src/core/types'
import type { Mapping } from './types'
import type { Candidate } from './partClass'
import { across, dot3, unit3 } from './smartMesh'

export interface MapOptions {
  /** The tile's width round the part, mm. */
  tileWidth: number
  /** Which way is up, and which way the part's front faces (towards the
   *  viewer of the front view); the seam goes underneath, or at the back. */
  up?: Vec3
  front?: Vec3
}

/** How far the texture fades off a wrapped part's ends: this share of its
 *  length, within FADE_LEAST and FADE_MOST mm — a few mm on a knob, a
 *  finger's width on a long handle. */
const FADE_SHARE = 0.08
const FADE_LEAST = 1.5
const FADE_MOST = 10
/** An axis within this (cosine) of up has no underside; the seam goes to
 *  the back instead. */
const UPRIGHT_COS = 0.9

/** The whole number of tiles that go round a girth: the nearest to its
 *  circumference over the tile's width, one at least. */
export function wholeRepeats(girth: number, tileWidth: number): number {
  if (!(girth > 0) || !(tileWidth > 0)) return 1
  return Math.max(1, Math.round((Math.PI * girth) / tileWidth))
}

/** The mapping, and the fade off its ends, for a part found; nothing for
 *  the kinds a texture is kept off, or a part with no frame to map by. */
export function smartMapping(part: Candidate, options: MapOptions): { mapping: Mapping; fadeEnds?: number } | null {
  const up = unit3(options.up ?? [0, 0, 1])
  const front = unit3(options.front ?? [0, -1, 0])
  if ((part.kind === 'handle' || part.kind === 'knob') && part.axis && part.girth) {
    const axis = unit3(part.axis.direction)
    // Underneath: down, square to the axis; for an upright axis, the back.
    let seam = across([-up[0], -up[1], -up[2]], axis)
    if (Math.abs(dot3(axis, up)) > UPRIGHT_COS || Math.hypot(...seam) < 1e-6) seam = across([-front[0], -front[1], -front[2]], axis)
    if (Math.hypot(...seam) < 1e-6) seam = across([1, 0, 0], axis)
    const length = part.length ?? 0
    return {
      mapping: { kind: 'wrapped', origin: part.axis.origin, axis, repeats: wholeRepeats(part.girth, options.tileWidth), seam: unit3(seam) },
      fadeEnds: Math.min(FADE_MOST, Math.max(FADE_LEAST, FADE_SHARE * length)),
    }
  }
  if ((part.kind === 'face' || part.kind === 'lever' || part.kind === 'bed') && part.plane) {
    const n = unit3(part.plane.normal)
    return { mapping: { kind: 'planar', origin: part.plane.origin, normal: n, u: unit3(across(part.plane.u, n)) } }
  }
  return null
}

/**
 * Where a point falls round a wrapped mapping, in mm of texture: `u` round
 * the axis from the seam, the tile `tileWidth` wide and `repeats` of them
 * filling the turn, so u runs 0 to repeats × tileWidth and the two ends of
 * the turn meet on a whole tile; `v` along the axis from the origin. For a
 * sampler that lays the tile by these, and for the checks that it closes.
 */
export function wrappedAt(m: Extract<Mapping, { kind: 'wrapped' }>, tileWidth: number, p: Vec3): { u: number; v: number } {
  const a = unit3(m.axis)
  const q: Vec3 = [p[0] - m.origin[0], p[1] - m.origin[1], p[2] - m.origin[2]]
  const v = dot3(q, a)
  const r = across(q, a)
  const s = unit3(m.seam ? across(m.seam, a) : across([1, 0, 0], a))
  const t: Vec3 = [a[1] * s[2] - a[2] * s[1], a[2] * s[0] - a[0] * s[2], a[0] * s[1] - a[1] * s[0]]
  let turn = Math.atan2(dot3(r, t), dot3(r, s)) / (2 * Math.PI)
  if (turn < 0) turn += 1
  return { u: turn * m.repeats * tileWidth, v }
}
