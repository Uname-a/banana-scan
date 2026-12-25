// SPDX-License-Identifier: AGPL-3.0-only
// The edges between two faces, where their surfaces meet.
//
// The mesh has an edge only at its corners, straight from one to the next. A
// curve laid through the corners alone strays from the edge the part had
// between them, and otherwise on each of the two faces: a circle of a few
// chords by a hundredth of a millimetre, a single chord by its whole height.
// The faces' surfaces say where the edge runs: so each chord is given points
// of its own, moved onto both.

import { solveLinear } from '../../../src/core/fit/linalg'
import type { Vec3 } from '../../../src/core/types'
import { signedDistance, surfaceNormal, type Surface } from './surfaces'

/** The turn of a surface between two points of an edge, radians, for a cubic
 *  through them to stray by less than a ten-millionth of its radius. */
const TURN = 0.08
/** The most points a chord is given. */
const MOST = 16
/** Corners of an edge nearer each other than this share of its middling chord
 *  are thinned: they say little more, and a hair's error at one of them would
 *  bend the curve much. */
const CLOSE = 0.05
/** The cosine of the sharpest bend of one curve, about 25°, and how many times
 *  longer than the next a chord of it may be. */
const KINK = 0.9
const UNEVEN = 4
/** Below this, as a share, two surfaces touch rather than cross, and a point
 *  stays where it is along the way they leave open. */
const TOUCH = 1e-6

/**
 * The point nearest a place that lies on all the surfaces, moved no further
 * than `most`; the place itself where there is none so near. Where they only
 * touch there, it goes onto them by the shortest way.
 */
export function meeting(surfaces: readonly Surface[], from: Vec3, most: number): Vec3 {
  let p = from
  for (let round = 0; round < 12; round++) {
    const m = Float64Array.of(TOUCH, 0, 0, 0, TOUCH, 0, 0, 0, TOUCH), b = new Float64Array(3)
    let off = 0
    for (const s of surfaces) {
      const d = signedDistance(s, ...p)
      const n = surfaceNormal(s, ...p)
      if (!n || !Number.isFinite(d)) continue
      off = Math.max(off, Math.abs(d))
      for (let r = 0; r < 3; r++) {
        b[r] -= n[r] * d
        for (let c = 0; c < 3; c++) m[3 * r + c] += n[r] * n[c]
      }
    }
    if (off < 1e-10) break
    const step = solveLinear(3, m, b)
    if (!step) return from
    p = [p[0] + step[0], p[1] + step[1], p[2] + step[2]]
    if (Math.hypot(p[0] - from[0], p[1] - from[1], p[2] - from[2]) > most) return from
    if (Math.hypot(step[0], step[1], step[2]) < 1e-11) break
  }
  return p
}

/** The edge between two faces: the points its curves are laid through, one
 *  curve after another, and the area between them and the chords from corner to
 *  corner. */
export interface Edge {
  curves: Vec3[][]
  /** Whether it is one curve running back into itself. */
  closed: boolean
  /** At most: as though the edge bulged off every chord to one side. */
  bulge: number
}

/**
 * The edge between two faces through the mesh's corners along it, with as
 * many points between them as the surfaces turn: `closed` runs back from the
 * last to the first. Corners nearer each other than `least` are one corner
 * the file's rounding made two of, in either order, and a curve through both
 * would turn back on itself: of those only one is kept. The two faces run
 * along it in opposite ways and get the same points.
 *
 * It is cut into several curves where it bends sharply — the edge of a face
 * whose triangles end in steps — and where long chords meet short ones: a
 * straight stretch, then a small round. One curve through both swings out.
 */
export function edgePoints(a: Surface, b: Surface, along: readonly Vec3[], closed: boolean, least: number): Edge {
  const chords = along.slice(1).map((p, i) => distance(p, along[i])).sort((x, y) => x - y)
  const apart = Math.max(least, CLOSE * (chords[chords.length >> 1] ?? 0))
  const corners: Vec3[] = []
  for (const p of along) if (corners.length === 0 || distance(p, corners[corners.length - 1]) >= apart) corners.push(p)
  if (closed) {
    while (corners.length > 3 && distance(corners[0], corners[corners.length - 1]) < apart) corners.pop()
  } else {
    // The ends are the corners of the faces, and stay.
    const end = along[along.length - 1]
    while (corners.length > 1 && distance(corners[corners.length - 1], end) < apart) corners.pop()
    corners.push(end)
  }
  const points: Vec3[] = []
  let bulge = 0
  const last = closed ? corners.length : corners.length - 1
  for (let i = 0; i < last; i++) {
    const p = corners[i], q = corners[(i + 1) % corners.length]
    points.push(p)
    let turn = 0
    for (const s of [a, b]) {
      const m = surfaceNormal(s, ...p), n = surfaceNormal(s, ...q)
      if (m && n) turn = Math.max(turn, distance(m, n))
    }
    const n = Math.min(MOST, Math.ceil(turn / TURN))
    const long = distance(p, q)
    let off = 0
    for (let j = 1; j < n; j++) {
      const at = j / n
      const on: Vec3 = [p[0] + at * (q[0] - p[0]), p[1] + at * (q[1] - p[1]), p[2] + at * (q[2] - p[2])]
      const moved = meeting([a, b, square(p, q, on)], on, (long * turn) / 4)
      off = Math.max(off, distance(on, moved))
      points.push(moved)
    }
    bulge += off * long
  }
  if (!closed) points.push(corners[corners.length - 1])
  const n = points.length
  const cuts: number[] = []
  for (let i = closed ? 0 : 1; i < (closed ? n : n - 1); i++) {
    const [p, q, r] = [points[(i + n - 1) % n], points[i], points[(i + 1) % n]]
    const u = distance(p, q), v = distance(q, r)
    const turn = ((q[0] - p[0]) * (r[0] - q[0]) + (q[1] - p[1]) * (r[1] - q[1]) + (q[2] - p[2]) * (r[2] - q[2])) / (u * v)
    if (turn < KINK || Math.max(u, v) > UNEVEN * Math.min(u, v)) cuts.push(i)
  }
  if (cuts.length === 0) return { curves: [points], closed, bulge }
  const from = closed ? [...points.slice(cuts[0]), ...points.slice(0, cuts[0] + 1)] : points
  const at = closed ? cuts.slice(1).map((c) => c - cuts[0]) : cuts
  return { curves: [...at, from.length - 1].map((end, i) => from.slice(i === 0 ? 0 : at[i - 1], end + 1)), closed: false, bulge }
}

/** The plane square to a chord at a point of it: an edge's points stay
 *  abreast of theirs, where the two surfaces touch and either way along the
 *  touch is as near. */
const square = (p: Vec3, q: Vec3, at: Vec3): Surface => {
  const l = distance(p, q)
  const [nx, ny, nz] = [(q[0] - p[0]) / l, (q[1] - p[1]) / l, (q[2] - p[2]) / l]
  return { kind: 'plane', plane: { nx, ny, nz, d: nx * at[0] + ny * at[1] + nz * at[2] } }
}

const distance = (p: Vec3, q: Vec3): number => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2])
