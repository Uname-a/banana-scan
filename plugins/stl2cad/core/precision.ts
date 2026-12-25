// SPDX-License-Identifier: AGPL-3.0-only
// How exactly a mesh's vertices lie on the part it was exported from, read
// off the mesh itself.
//
// A tolerance by the part's size alone takes the coarsest file there might
// be. A binary STL holds a part of a hand's width to a few millionths of a
// millimetre, a thousand times closer; read at the coarse figure, a flat face
// and the fine fillet along it lie on one shallow cone, and three strips of a
// round on some ball. The flat faces say which it is: the triangles of one
// lie in one plane to the file's precision. Gathered within less than that
// they fall apart, within more they come together at once, and from there on
// they grow no further until the figure reaches the chords of the rounds. The
// first figure they stay whole at is the file's.

/** The steps the figure is tried in, each this many times the last. */
const STEP = 3
/** How much the flat faces may still grow over a step for them to be whole. */
const STILL = 1.02

/** What single precision leaves a vertex off by where the mesh lies: all
 *  three coordinates, and those of a plane through three such vertices. */
export function roundings(positions: Float32Array): number {
  let far = 0
  for (let i = 0; i < positions.length; i++) {
    const v = Math.abs(positions[i])
    if (v > far && v < Infinity) far = v
  }
  return 4 * far * 2 ** -23
}

/**
 * The least tolerance the mesh's flat faces hold together at: between `least`,
 * its roundings, and `most`. `size` gives the average size of the flat groups
 * the triangles make at a tolerance, every triangle counted by its area.
 */
export function measuredTolerance(least: number, most: number, size: (tolerance: number) => number): number {
  let now = size(least)
  for (let at = least; at * STEP < most; at *= STEP) {
    const next = size(at * STEP)
    if (next <= STILL * now) return at
    now = next
  }
  return most
}

/** The least different coordinates along an axis that say anything, and the
 *  share of them, those off the steps counted against it, that must keep to
 *  the steps: a mesh cut and joined after it was rounded has new corners. */
const LEAST_COORDINATES = 40
const KEPT = 0.4
/** How far a corner may be off for every step its coordinates were rounded
 *  to: half a step along each of the three, and as much again for a surface
 *  laid through such corners. */
const OFF_A_STEP = 1.5

/**
 * How far off the corners are where the file's coordinates were rounded to
 * whole steps, of a hundredth or a five-hundredth of a millimetre say; 0
 * where they were not. The flat faces do not tell: one that lies along the
 * axes is flat all the same, and only the rounds are off.
 */
export function roundedOff(positions: Float32Array, least: number, most: number): number {
  const axes = [0, 1, 2]
    .map((k) => {
      const seen = new Set<number>()
      for (let i = k; i < positions.length; i += 3) seen.add(positions[i])
      return [...seen]
    })
    .filter((values) => values.length >= LEAST_COORDINATES)
  if (axes.length === 0) return 0
  /** How far the coordinates agree on where the steps lie, 0 to 1. */
  const agree = (values: number[], step: number): number => {
    let x = 0, y = 0
    for (const v of values) {
      const a = 2 * Math.PI * ((v / step) % 1)
      x += Math.cos(a)
      y += Math.sin(a)
    }
    return Math.hypot(x, y) / values.length
  }
  for (let ten = 10 ** Math.floor(Math.log10(most)); ten > least; ten /= 10) {
    for (const step of [5 * ten, 2 * ten, ten]) {
      if (step < most && step > 2 * least && axes.filter((values) => agree(values, step) > KEPT).length >= Math.min(2, axes.length)) return OFF_A_STEP * step
    }
  }
  return 0
}
