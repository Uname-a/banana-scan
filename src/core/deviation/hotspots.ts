// SPDX-License-Identifier: AGPL-3.0-only
// Where a deviation map lies past its tolerance, as patches: the vertices
// over tolerance gathered into connected regions, each with its centre, its
// box, its area, its mean and its extreme reading. One number over a part
// says that something is off; a list of patches says where, how large and
// how far — what a review of a model against a scan reads first.
//
// Connectivity is by distance, not by the scan's triangles: two vertices
// over tolerance within `grain` of each other, on the same side of the
// surface, are one patch. The grain is a few point spacings, so a patch
// survives the odd vertex under tolerance inside it and two patches a wall
// apart stay two. The spacing is read off the points themselves — the
// median distance to the nearest other vertex over tolerance — and gives
// the area too, as count × spacing², the area a vertex stands for on an
// evenly sampled surface.
//
// Each patch says how deep it lies (the median reading), how much lies
// past the tolerance in mm³, and so whether it is a feature or texture
// (patchKind.ts).

import type { Vec3 } from '../types'
import { kthSmallest } from '../fit/linalg'
import { makeUnionFind } from '../geometry/unionFind'
import { FEATURE_DEPTH, patchKind, type PatchKind } from './patchKind'

export interface Hotspot {
  /** How many entries of the field lie in the patch. */
  count: number
  centroid: Vec3
  min: Vec3
  max: Vec3
  /** The mean signed reading over the patch, and the one farthest from
   *  zero — positive outside the surface, as the field has it. */
  mean: number
  extreme: number
  /** What lies past the tolerance, summed over the patch: Σ (|d| −
   *  tolerance). The patches are ranked by it — large and far first. */
  excess: number
  /** mm², from the point spacing. */
  area: number
  /** mm³ past the tolerance: the excess times the area a vertex stands
   *  for — the ranking key in units a person reads. */
  volume: number
  /** The median |reading| over the patch: how deep it lies, the odd spike
   *  aside. */
  depth: number
  /** A feature (broad and deep — patchKind.ts) or texture. */
  kind: PatchKind
  /** Where the extreme reading is, and which field entry it is. */
  at: Vec3
  index: number
  /** Every field entry in the patch. */
  members: Uint32Array
}

export interface HotspotOptions {
  /** How close two vertices over tolerance have to be to be one patch,
   *  mm; a few point spacings by default (GRAIN_SPACINGS). */
  grain?: number
  /** How many patches to give, the largest excess first; 8 by default. */
  limit?: number
  /** A patch of fewer vertices is noise and left out; 3 by default. */
  minCount?: number
  /** Which entries to consider at all — every finite one by default. */
  only?: (i: number) => boolean
  /** A key that keeps entries apart: two entries with different keys are
   *  never one patch, whatever their distance — the face each lies nearest,
   *  say, so a patch never runs off one face onto the next. */
  group?: (i: number) => number
  /** How deep a patch has to lie, median |reading|, to be a feature;
   *  FEATURE_DEPTH × the tolerance by default. A caller gathering what lies
   *  past some other line than the tolerance — the search distance — gives
   *  the map's own here. */
  featureDepth?: number
}

export interface HotspotReport {
  patches: Hotspot[]
  /** How many patches there were in all, the small ones included. */
  found: number
  /** How many entries lie over the tolerance. */
  over: number
  /** The feature patches among all found, and their share of everything
   *  past the tolerance (Σ excess over every entry over it), 0–1. */
  features: { count: number; shareOfExcess: number }
  /** The point spacing read, mm, and the grain used. */
  spacing: number
  grain: number
}

/** The grain, as a multiple of the point spacing: two spacings would make
 *  a hole of one missing vertex a seam; three keep a patch whole across the
 *  gaps a scan has and still part what lies a wall away. */
const GRAIN_SPACINGS = 3
const DEFAULT_LIMIT = 8
const DEFAULT_MIN_COUNT = 3
/** How many vertices the spacing is read off, at most. */
const SPACING_SAMPLE = 2000

/**
 * The patches of `points` (x, y, z per entry) whose `values` lie past
 * `tolerance` either way.
 */
export function hotspots(points: Float32Array, values: Float32Array, tolerance: number, options: HotspotOptions = {}): HotspotReport {
  const n = values.length
  const only = options.only
  const all = new Uint32Array(n)
  let m = 0
  for (let i = 0; i < n; i++) {
    const v = values[i]
    if (!Number.isFinite(v) || Math.abs(v) <= tolerance) continue
    if (only && !only(i)) continue
    all[m++] = i
  }
  const sel = all.subarray(0, m)
  const empty = { patches: [], found: 0, over: sel.length, features: { count: 0, shareOfExcess: 0 }, spacing: 0, grain: options.grain ?? 0 }
  if (sel.length === 0) return empty
  const spacing = pointSpacing(points, sel)
  const grain = options.grain ?? Math.max(spacing * GRAIN_SPACINGS, 1e-6)
  if (!(grain > 0)) return { ...empty, spacing }

  const patchOf = joined(points, values, sel, grain, options.group)
  // The patches, gathered: each patch's entries in the order of the field,
  // the patches in the order of their first entries.
  let patchCount = 0
  for (let i = 0; i < m; i++) if (patchOf[i] >= patchCount) patchCount = patchOf[i] + 1
  const { starts, members: gathered } = gatheredBy(patchOf, patchCount)
  const minCount = options.minCount ?? DEFAULT_MIN_COUNT
  const featureDepth = options.featureDepth ?? FEATURE_DEPTH * tolerance
  const patches: Hotspot[] = []
  let allExcess = 0
  for (const e of sel) allExcess += Math.abs(values[e]) - tolerance
  let featureExcess = 0
  let featureCount = 0
  for (let patch = 0; patch < patchCount; patch++) {
    const list = gathered.subarray(starts[patch], starts[patch + 1])
    if (list.length < minCount) continue
    const min: Vec3 = [Infinity, Infinity, Infinity]
    const max: Vec3 = [-Infinity, -Infinity, -Infinity]
    const centroid: Vec3 = [0, 0, 0]
    let sum = 0, excess = 0, extreme = 0, index = -1
    const members = new Uint32Array(list.length)
    const abs = new Float64Array(list.length)
    for (let k = 0; k < list.length; k++) {
      const e = sel[list[k]]
      members[k] = e
      const v = values[e]
      sum += v
      abs[k] = Math.abs(v)
      excess += Math.abs(v) - tolerance
      if (Math.abs(v) > Math.abs(extreme)) {
        extreme = v
        index = e
      }
      for (let c = 0; c < 3; c++) {
        const p = points[e * 3 + c]
        centroid[c] += p / list.length
        if (p < min[c]) min[c] = p
        if (p > max[c]) max[c] = p
      }
    }
    const depth = medianOf(abs)
    const area = list.length * spacing * spacing
    const kind = patchKind(area, depth, spacing, featureDepth)
    if (kind === 'feature') {
      featureCount++
      featureExcess += excess
    }
    patches.push({
      count: list.length,
      centroid,
      min,
      max,
      mean: sum / list.length,
      extreme,
      excess,
      area,
      volume: excess * spacing * spacing,
      depth,
      kind,
      at: [points[index * 3], points[index * 3 + 1], points[index * 3 + 2]],
      index,
      members,
    })
  }
  patches.sort((a, b) => b.excess - a.excess)
  const features = { count: featureCount, shareOfExcess: allExcess > 0 ? featureExcess / allExcess : 0 }
  return { patches: patches.slice(0, options.limit ?? DEFAULT_LIMIT), found: patches.length, over: m, features, spacing, grain }
}

/** The median, as sorting would read it. `a` is moved about in place. */
function medianOf(a: Float64Array): number {
  const half = a.length >> 1
  const upper = kthSmallest(a, half)
  if (a.length % 2) return upper
  // What lies before the middle now is no larger than it: the largest of
  // that is the other middle one.
  let lower = -Infinity
  for (let i = 0; i < half; i++) if (a[i] > lower) lower = a[i]
  return (lower + upper) / 2
}

/** The entries by the key each has, 0 to `keys` − 1: those of key k lie at
 *  starts[k] … starts[k + 1], in order. */
function gatheredBy(keyOf: Int32Array, keys: number): { starts: Uint32Array; members: Uint32Array } {
  const starts = new Uint32Array(keys + 1)
  for (let i = 0; i < keyOf.length; i++) starts[keyOf[i] + 1]++
  for (let k = 0; k < keys; k++) starts[k + 1] += starts[k]
  const next = starts.slice(0, keys)
  const members = new Uint32Array(keyOf.length)
  for (let i = 0; i < keyOf.length; i++) members[next[keyOf[i]]++] = i
  return { starts, members }
}

/** The cells of a cubic grid that hold selected entries — with `kindOf`, a cell for each kind of entry in it. An
 *  open hash in typed arrays: a map of arrays a cell costs a scan of
 *  millions of vertices seconds. */
function cellsOf(points: Float32Array, sel: ArrayLike<number>, cell: number, kindOf?: Int32Array) {
  const m = sel.length
  let size = 16
  while (size < m * 2) size *= 2
  const mask = size - 1
  const slots = new Int32Array(size).fill(-1)
  // A bit for each slot taken: most of what is asked for is not there, and
  // that is told from a thirty-second of the memory.
  const taken = new Uint32Array(size >>> 5 || 1)
  /** Where each cell lies in the grid, and its kind: four numbers a cell. */
  let place = new Float64Array(m * 4)
  const cellOf = new Int32Array(m)
  let count = 0
  // Four by four by four cells go together in the table, block by block:
  // what is asked for next is a cell beside the last one, and a slot of its
  // own far off would be a wait on the memory for each of them.
  const slotOf = (cx: number, cy: number, cz: number, kind: number): number => {
    let h = Math.imul(cx >> 2, 0x9e3779b1) ^ Math.imul(cy >> 2, 0x85ebca77) ^ Math.imul(cz >> 2, 0xc2b2ae3d) ^ Math.imul(kind, 0x27d4eb2f)
    h = Math.imul(h ^ (h >>> 16), 0x7feb352d)
    h ^= h >>> 15
    let at = ((h << 6) | ((cx & 3) << 4) | ((cy & 3) << 2) | (cz & 3)) & mask
    for (;;) {
      if (((taken[at >>> 5] >>> (at & 31)) & 1) === 0) return at
      const p = slots[at] * 4
      if (place[p] === cx && place[p + 1] === cy && place[p + 2] === cz && place[p + 3] === kind) return at
      // On to another block: the slots beside this one are the cells beside
      // it, and taken. An odd step comes by every slot.
      at = (at + 65) & mask
    }
  }
  for (let i = 0; i < m; i++) {
    const e = sel[i] * 3
    const cx = Math.floor(points[e] / cell), cy = Math.floor(points[e + 1] / cell), cz = Math.floor(points[e + 2] / cell)
    const kind = kindOf ? kindOf[i] : 0
    const at = slotOf(cx, cy, cz, kind)
    let c = slots[at]
    if (c < 0) {
      c = slots[at] = count++
      taken[at >>> 5] |= 1 << (at & 31)
      place[c * 4] = cx
      place[c * 4 + 1] = cy
      place[c * 4 + 2] = cz
      place[c * 4 + 3] = kind
    }
    cellOf[i] = c
  }
  // Numbered anew as they stand in the table, so that a cell's neighbours
  // are near it in every list there is of them: a merge of scans has its
  // vertices in no order at all.
  const numbered = new Int32Array(count)
  const placed = new Float64Array(count * 4)
  let next = 0
  for (let at = 0; at < size; at++) {
    const c = slots[at]
    if (c < 0) continue
    numbered[c] = next
    for (let k = 0; k < 4; k++) placed[next * 4 + k] = place[c * 4 + k]
    slots[at] = next++
  }
  place = placed
  for (let i = 0; i < m; i++) cellOf[i] = numbered[cellOf[i]]
  return {
    count,
    place,
    ...gatheredBy(cellOf, count),
    cellOf,
    /** The cell there, or -1 where no entry lies. */
    at: (cx: number, cy: number, cz: number, kind = 0): number => {
      const at = slotOf(cx, cy, cz, kind)
      return ((taken[at >>> 5] >>> (at & 31)) & 1) === 0 ? -1 : slots[at]
    },
  }
}

/** Half of the cells about one, so that each pair comes up once, the nearest
 *  first; two cells off is as far as the grain reaches. */
const CELLS_ABOUT = (() => {
  const out: Vec3[] = []
  for (let dx = 0; dx <= 2; dx++)
    for (let dy = dx === 0 ? 0 : -2; dy <= 2; dy++) for (let dz = dx === 0 && dy === 0 ? 1 : -2; dz <= 2; dz++) out.push([dx, dy, dz])
  return out.sort((a, b) => Math.hypot(...a) - Math.hypot(...b))
})()
/** Where among them those at a further distance begin: beside it, two off
 *  straight, and so on out to the corners. */
const RINGS = [0, 13, 16, 28, 40]
/** More pairs than this between two cells, and their boxes are asked first. */
const BOX_PAIRS = 24

/** The patch of each selected entry, numbered by first entry: entries on the
 *  same side of the surface and of one group, joined within the grain.
 *
 *  By cells whose diagonal is the grain: the entries of a cell are all within
 *  it of each other and need no measuring, and two cells are joined by the
 *  first pair near enough — cells joined already not looked at — where
 *  measuring every entry against every one about it costs a hundred
 *  distances an entry. The patches are the same. */
function joined(points: Float32Array, values: Float32Array, sel: Uint32Array, grain: number, group: ((i: number) => number) | undefined): Int32Array {
  const m = sel.length
  const kindOf = new Int32Array(m)
  const groups = new Map<number, number>()
  for (let i = 0; i < m; i++) {
    let g = 0
    if (group) {
      const key = group(sel[i])
      const had = groups.get(key)
      if (had === undefined) groups.set(key, (g = groups.size))
      else g = had
    }
    kindOf[i] = g * 2 + (values[sel[i]] > 0 ? 1 : 0)
  }
  // A hair under the grain, so that no rounding puts two entries of a cell
  // past it.
  const cells = cellsOf(points, sel, (0.999 * grain) / Math.sqrt(3), kindOf)
  const { starts, members, place } = cells
  const { find, union } = makeUnionFind(cells.count)
  const g2 = grain * grain
  const boxA = new Float64Array(6), boxB = new Float64Array(6)
  /** The box about a cell's own entries. */
  const boxOf = (c: number, box: Float64Array): void => {
    box[0] = box[1] = box[2] = Infinity
    box[3] = box[4] = box[5] = -Infinity
    for (let i = starts[c]; i < starts[c + 1]; i++) {
      const p = sel[members[i]] * 3
      for (let k = 0; k < 3; k++) {
        const x = points[p + k]
        if (x < box[k]) box[k] = x
        if (x > box[k + 3]) box[k + 3] = x
      }
    }
  }
  const touch = (a: number, b: number): boolean => {
    // Two full cells are a look at a hundred pairs: their boxes tell first
    // whether any of them can be near enough.
    if ((starts[a + 1] - starts[a]) * (starts[b + 1] - starts[b]) > BOX_PAIRS) {
      boxOf(a, boxA)
      boxOf(b, boxB)
      let gap = 0
      for (let k = 0; k < 3; k++) {
        const d = Math.max(0, boxA[k] - boxB[k + 3], boxB[k] - boxA[k + 3])
        gap += d * d
      }
      if (gap > g2 * 1.000001) return false
    }
    for (let i = starts[a]; i < starts[a + 1]; i++) {
      const p = sel[members[i]] * 3
      for (let j = starts[b]; j < starts[b + 1]; j++) {
        const q = sel[members[j]] * 3
        const dx = points[q] - points[p], dy = points[q + 1] - points[p + 1], dz = points[q + 2] - points[p + 2]
        if (dx * dx + dy * dy + dz * dz <= g2) return true
      }
    }
    return false
  }
  const join = (c: number, dx: number, dy: number, dz: number): void => {
    const p = c * 4
    const other = cells.at(place[p] + dx, place[p + 1] + dy, place[p + 2] + dz, place[p + 3])
    if (other >= 0 && find(c) !== find(other) && touch(c, other)) union(c, other)
  }
  // The nearest cells first, over the whole part: by then much of a surface
  // is one patch, and two cells within the largest have nothing left to
  // join. Where that is most of them, those farther off are asked for only
  // from the cells outside it, either way from them.
  const size = new Uint32Array(cells.count)
  for (const [ring, from] of RINGS.entries()) {
    const to = RINGS[ring + 1] ?? CELLS_ABOUT.length
    size.fill(0)
    for (let c = 0; c < cells.count; c++) size[find(c)]++
    let largest = 0
    for (let c = 1; c < cells.count; c++) if (size[c] > size[largest]) largest = c
    const inside = size[largest]
    if (inside === cells.count) break
    const few = inside * 2 > cells.count
    const outside = few ? new Uint32Array(cells.count - inside) : null
    if (outside) for (let c = 0, w = 0; c < cells.count; c++) if (find(c) !== largest) outside[w++] = c
    for (let i = 0; i < (outside ? outside.length : cells.count); i++) {
      const c = outside ? outside[i] : i
      for (let k = from; k < to; k++) {
        const by = CELLS_ABOUT[k]
        join(c, by[0], by[1], by[2])
        if (outside) join(c, -by[0], -by[1], -by[2])
      }
    }
  }
  const patchOf = new Int32Array(m)
  const named = new Int32Array(cells.count).fill(-1)
  let patches = 0
  for (let i = 0; i < m; i++) {
    const r = find(cells.cellOf[i])
    if (named[r] < 0) named[r] = patches++
    patchOf[i] = named[r]
  }
  return patchOf
}

/** A hash grid over the selected entries, for asking what lies in the
 *  cell about a point and the 26 around it. */
export function gridOf(points: Float32Array, sel: ArrayLike<number>, cell: number) {
  const { at, starts, members } = cellsOf(points, sel, cell)
  return {
    /** Every selected index (into `sel`) in the 27 cells about a point. */
    near(x: number, y: number, z: number, visit: (j: number) => void): void {
      const cx = Math.floor(x / cell), cy = Math.floor(y / cell), cz = Math.floor(z / cell)
      for (let dx = -1; dx <= 1; dx++)
        for (let dy = -1; dy <= 1; dy++)
          for (let dz = -1; dz <= 1; dz++) {
            const c = at(cx + dx, cy + dy, cz + dz)
            if (c >= 0) for (let j = starts[c]; j < starts[c + 1]; j++) visit(members[j])
          }
    },
  }
}

/** The median distance from a selected entry to the nearest other one,
 *  over a sample — the scan's point spacing where it lies over
 *  tolerance. Zero when there is only one. */
export function pointSpacing(points: Float32Array, sel: ArrayLike<number>): number {
  if (sel.length < 2) return 0
  // A coarse grid first: the spacing is not known yet, so the cell is a
  // share of the box the entries span.
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < sel.length; i++)
    for (let c = 0; c < 3; c++) {
      const p = points[sel[i] * 3 + c]
      if (p < min[c]) min[c] = p
      if (p > max[c]) max[c] = p
    }
  const diag = Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2])
  // About as many cells along the box as there are entries per cell when
  // they lie on a surface: a cell holds a handful.
  const cell = Math.max(diag / Math.max(4, Math.cbrt(sel.length) * 2), 1e-9)
  const grid = gridOf(points, sel, cell)
  const stride = Math.max(1, Math.floor(sel.length / SPACING_SAMPLE))
  const nearest: number[] = []
  for (let i = 0; i < sel.length; i += stride) {
    const a = sel[i]
    const ax = points[a * 3], ay = points[a * 3 + 1], az = points[a * 3 + 2]
    let best = Infinity
    grid.near(ax, ay, az, (j) => {
      if (j === i) return
      const b = sel[j]
      const dx = points[b * 3] - ax, dy = points[b * 3 + 1] - ay, dz = points[b * 3 + 2] - az
      const d2 = dx * dx + dy * dy + dz * dz
      if (d2 < best) best = d2
    })
    if (Number.isFinite(best)) nearest.push(Math.sqrt(best))
  }
  if (nearest.length === 0) return cell
  nearest.sort((a, b) => a - b)
  return nearest[Math.floor(nearest.length / 2)]
}
