// SPDX-License-Identifier: AGPL-3.0-only
// Where on a texture each vertex of a part reads its height: the (u, v), mm,
// that a mapping gives a vertex, turned into the tile's own frame by the
// layer's placement, and the height a layer puts there.
//
// The mappings are the textbook ones. Planar: the point's coordinates in a
// plane's frame. Cylindrical: the angle round an axis and the height along
// it. Triplanar: three planar projections square to the axes, blended by how
// squarely the surface faces each (the blend weights are the normal's
// components raised to a power and summed to one, as in GPU Gems 3, ch. 1).
// Wrapped: as cylindrical, but the angle measured as arc length along each
// section of the part, so a handle whose sections are not round carries the
// pattern evenly round it. Unrolled: a cylinder or cone rolled out flat, as
// src/core/develop/unroll lays a pattern out, but about a point's own
// place, so that it holds for any vertex. Each vertex is mapped from its own position — a
// refined mesh's new vertices read the texture where they are, never a value
// interpolated from coarser ones.

import type { Vec3 } from '../../../src/core/types'
import type { Layer, Mapping, Placement } from './types'
import { sampleTile, tileSampler, type TileSampler } from './sample'

/** A tile's size on the texture, mm. */
export interface TileSize {
  width: number
  height: number
}

/** The triplanar blend's power when the mapping does not say: high enough
 *  that a face square to an axis reads one projection alone, low enough
 *  that a 45° bevel blends two evenly. */
export const DEFAULT_SHARPNESS = 4

/** A unit vector square to `n`: `hint` with its share along `n` taken off,
 *  or, without a hint or with one along `n`, the axis least along `n`'s. */
export function squareTo(n: Vec3, hint?: Vec3): Vec3 {
  if (hint) {
    const d = hint[0] * n[0] + hint[1] * n[1] + hint[2] * n[2]
    const x = hint[0] - d * n[0], y = hint[1] - d * n[1], z = hint[2] - d * n[2]
    const len = Math.hypot(x, y, z)
    if (len > 1e-9) return [x / len, y / len, z / len]
  }
  const ax = Math.abs(n[0]), ay = Math.abs(n[1]), az = Math.abs(n[2])
  const pick: Vec3 = ax <= ay && ax <= az ? [1, 0, 0] : ay <= az ? [0, 1, 0] : [0, 0, 1]
  return squareTo(n, pick)
}

function unit(v: Vec3): Vec3 {
  const len = Math.hypot(v[0], v[1], v[2])
  if (!(len > 0)) throw new Error('A mapping needs a direction that is not zero.')
  return [v[0] / len, v[1] / len, v[2] / len]
}

const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]

/** A placement as the numbers its use needs. */
export interface PlacementMath {
  cos: number
  sin: number
  su: number
  sv: number
  ou: number
  ov: number
}

export function placementMath(p: Placement): PlacementMath {
  const a = (p.rotationDeg * Math.PI) / 180
  const su = p.scale[0], sv = p.scale[1]
  if (!(su > 0 && sv > 0)) throw new Error('A placement needs a scale above zero.')
  return { cos: Math.cos(a), sin: Math.sin(a), su, sv, ou: p.offset[0], ov: p.offset[1] }
}

/**
 * A point (u, v) on the part, mm, in the tile's own frame: the offset taken
 * off, turned back by the rotation, divided by the scale — so a scale of 2
 * lays the texture on twice as large, a rotation turns it that way on the
 * part, and an offset moves it that far. Written into `out` at `o`.
 */
export function toTile(p: PlacementMath, u: number, v: number, out: Float64Array, o: number): void {
  const du = u - p.ou, dv = v - p.ov
  out[o] = (p.cos * du + p.sin * dv) / p.su
  out[o + 1] = (-p.sin * du + p.cos * dv) / p.sv
}

/** A mapping made ready for one mesh: its frame, and for the mappings that
 *  need the whole mesh to work out, the per-vertex coordinates. */
export interface PreparedMapping {
  kind: Mapping['kind']
  placement: PlacementMath
  /** Planar: the plane's u, v and normal; cylindrical and wrapped: the
   *  seam's direction, the third axis, and the axis. */
  origin: Vec3
  e1: Vec3
  e2: Vec3
  axis: Vec3
  sharpness: number
  /** Cylindrical: the mm of u one turn makes when it closes on whole
   *  repeats (0 for the arc at each point's own radius). */
  turn: number
  /** Unrolled: the radius at the origin, and a cone's half-angle's sine and
   *  cosine (0 and 1 for a cylinder). */
  radius: number
  sin: number
  cos: number
  /** Wrapped and uv: (u, v) on the part per vertex, mm. */
  perVertex: Float32Array | null
}

/** A mapping made ready for a mesh's vertices (`positions`, xyz each) and a
 *  tile of `tile` mm under `placement`. */
export function prepareMapping(mapping: Mapping, placement: Placement, tile: TileSize, positions: Float32Array): PreparedMapping {
  const pm = placementMath(placement)
  const base: PreparedMapping = {
    kind: mapping.kind, placement: pm, origin: [0, 0, 0], e1: [1, 0, 0], e2: [0, 1, 0], axis: [0, 0, 1],
    sharpness: DEFAULT_SHARPNESS, turn: 0, radius: 0, sin: 0, cos: 1, perVertex: null,
  }
  switch (mapping.kind) {
    case 'triplanar':
      base.sharpness = mapping.sharpness ?? DEFAULT_SHARPNESS
      return base
    case 'planar': {
      const n = unit(mapping.normal)
      const u = squareTo(n, mapping.u)
      return { ...base, origin: mapping.origin, e1: u, e2: cross(n, u), axis: n }
    }
    case 'cylindrical':
    case 'wrapped': {
      const a = unit(mapping.axis)
      const e1 = squareTo(a, mapping.seam)
      const repeats = mapping.repeats
      if (repeats !== undefined && !(Number.isInteger(repeats) && repeats > 0)) throw new Error('Repeats round an axis must be a whole number above zero.')
      // Whole repeats: one turn is that many tiles as laid on the part, so
      // in the tile's frame it advances a whole number of tile widths and
      // the pattern meets itself at the seam.
      const turn = repeats ? repeats * tile.width * pm.su : 0
      const prepared = { ...base, origin: mapping.origin, e1, e2: cross(a, e1), axis: a, turn }
      if (mapping.kind === 'wrapped') prepared.perVertex = wrappedCoordinates(positions, prepared)
      return prepared
    }
    case 'unrolled': {
      const a = unit(mapping.axis)
      const e1 = squareTo(a, mapping.front)
      const half = (mapping.halfAngle * Math.PI) / 180
      if (!(mapping.radius > 0) || !(half >= 0 && half < Math.PI / 2)) throw new Error('Unrolling needs a radius above zero and a half-angle under 90°.')
      return { ...base, origin: mapping.origin, e1, e2: cross(a, e1), axis: a, radius: mapping.radius, sin: Math.sin(half), cos: Math.cos(half) }
    }
    case 'flattened':
      throw new Error('A flattened patch has to be laid out before it is read (core/follow).')
    case 'uv':
      if (mapping.uv.length < (positions.length / 3) * 2) throw new Error('A uv mapping needs two numbers per vertex.')
      return { ...base, perVertex: mapping.uv }
  }
}

/** Angle bins round a section, at the most. */
const WRAP_BINS = 128

/**
 * The wrapped mapping's (u, v) per vertex. The part is cut into slices
 * along the axis; in each, the section's radius is read in angle bins
 * (each bin's mean, empty bins filled from their neighbours round the
 * turn), the section traced as the closed polygon through those radii, and
 * each angle's arc length from the seam taken along it. A vertex's u is its
 * share of the way round — between the two slices either side of it, by
 * where it lies between their middles — times the turn; v is its height
 * along the axis.
 */
function wrappedCoordinates(positions: Float32Array, m: PreparedMapping): Float32Array {
  const n = positions.length / 3
  const out = new Float32Array(n * 2)
  if (n === 0) return out
  const hs = new Float64Array(n), th = new Float64Array(n), rs = new Float64Array(n)
  let lo = Infinity, hi = -Infinity
  for (let v = 0; v < n; v++) {
    const dx = positions[v * 3] - m.origin[0], dy = positions[v * 3 + 1] - m.origin[1], dz = positions[v * 3 + 2] - m.origin[2]
    const h = dx * m.axis[0] + dy * m.axis[1] + dz * m.axis[2]
    const x = dx * m.e1[0] + dy * m.e1[1] + dz * m.e1[2]
    const y = dx * m.e2[0] + dy * m.e2[1] + dz * m.e2[2]
    let a = Math.atan2(y, x)
    if (a < 0) a += 2 * Math.PI
    hs[v] = h
    th[v] = a
    rs[v] = Math.hypot(x, y)
    if (h < lo) lo = h
    if (h > hi) hi = h
  }
  // Enough slices for the sections to change along the part, enough
  // vertices in each to trace one.
  const slices = Math.max(1, Math.min(256, Math.floor(Math.sqrt(n) / 4)))
  const bins = Math.max(8, Math.min(WRAP_BINS, Math.floor(n / slices / 4)))
  const span = Math.max(hi - lo, 1e-9)
  const sliceOf = (h: number) => Math.min(slices - 1, Math.max(0, Math.floor(((h - lo) / span) * slices)))
  const sum = new Float64Array(slices * bins), count = new Uint32Array(slices * bins)
  for (let v = 0; v < n; v++) {
    const b = Math.min(bins - 1, Math.floor((th[v] / (2 * Math.PI)) * bins))
    const k = sliceOf(hs[v]) * bins + b
    sum[k] += rs[v]
    count[k]++
  }
  // Each slice's cumulative arc at the bins' edges, as a share of its
  // perimeter; a slice with nothing in it takes its neighbour's.
  const share = new Float64Array(slices * (bins + 1))
  const has = new Uint8Array(slices)
  const radius = new Float64Array(bins)
  for (let s = 0; s < slices; s++) {
    let any = -1
    for (let b = 0; b < bins; b++) {
      const k = s * bins + b
      radius[b] = count[k] > 0 ? sum[k] / count[k] : NaN
      if (count[k] > 0) any = b
    }
    if (any < 0) continue
    has[s] = 1
    // Empty bins: straight between the nearest filled either way round.
    for (let b = 0; b < bins; b++) {
      if (!Number.isNaN(radius[b])) continue
      let back = 1, fwd = 1
      while (Number.isNaN(radius[(b - back + bins) % bins])) back++
      while (Number.isNaN(radius[(b + fwd) % bins])) fwd++
      const ra = radius[(b - back + bins) % bins], rb = radius[(b + fwd) % bins]
      radius[b] = ra + ((rb - ra) * back) / (back + fwd)
    }
    let total = 0
    let px = 0, py = 0
    for (let e = 0; e <= bins; e++) {
      // The radius at a bin edge: the mean of the bins either side.
      const r = (radius[(e - 1 + bins) % bins] + radius[e % bins]) / 2
      const a = (e / bins) * 2 * Math.PI
      const x = r * Math.cos(a), y = r * Math.sin(a)
      if (e > 0) total += Math.hypot(x - px, y - py)
      share[s * (bins + 1) + e] = total
      px = x
      py = y
    }
    for (let e = 0; e <= bins; e++) share[s * (bins + 1) + e] = total > 0 ? share[s * (bins + 1) + e] / total : e / bins
  }
  for (let s = 0; s < slices; s++) {
    if (has[s]) continue
    let near = -1
    for (let d = 1; d < slices && near < 0; d++) {
      if (s - d >= 0 && has[s - d]) near = s - d
      else if (s + d < slices && has[s + d]) near = s + d
    }
    if (near >= 0) share.copyWithin(s * (bins + 1), near * (bins + 1), (near + 1) * (bins + 1))
  }
  const turn = m.turn > 0 ? m.turn : 0
  for (let v = 0; v < n; v++) {
    const x = (th[v] / (2 * Math.PI)) * bins
    const e = Math.min(bins - 1, Math.floor(x))
    const f = x - e
    // Between the slices whose middles bracket the vertex.
    const c = ((hs[v] - lo) / span) * slices - 0.5
    const s0 = Math.max(0, Math.min(slices - 1, Math.floor(c)))
    const s1 = Math.min(slices - 1, s0 + 1)
    const t = Math.max(0, Math.min(1, c - s0))
    const at = (s: number) => share[s * (bins + 1) + e] + (share[s * (bins + 1) + e + 1] - share[s * (bins + 1) + e]) * f
    const sigma = at(s0) + (at(s1) - at(s0)) * t
    // Without repeats the turn is the vertex's own circumference.
    out[v * 2] = sigma * (turn > 0 ? turn : 2 * Math.PI * rs[v])
    out[v * 2 + 1] = hs[v]
  }
  return out
}

/** Scratch for the coordinates of one vertex: up to three (u, v) pairs. */
const uvScratch = new Float64Array(6)

/**
 * The tile coordinates of vertex `v` at (x, y, z) with normal (nx, ny, nz),
 * into `out` — one (u, v) pair, or for triplanar three, their blend weights
 * into `weights`. Answers how many pairs were written.
 */
export function mapPoint(
  m: PreparedMapping, v: number, x: number, y: number, z: number, nx: number, ny: number, nz: number,
  out: Float64Array, weights: Float64Array,
): number {
  const p = m.placement
  switch (m.kind) {
    case 'triplanar': {
      // Each projection seen from outside the face it serves, so the
      // texture is not mirrored on the far side of the part.
      const sx = nx < 0 ? -1 : 1, sy = ny < 0 ? -1 : 1, sz = nz < 0 ? -1 : 1
      toTile(p, sx * y, z, out, 0)
      toTile(p, -sy * x, z, out, 2)
      toTile(p, sz * x, y, out, 4)
      const k = m.sharpness
      const ax = Math.abs(nx) ** k, ay = Math.abs(ny) ** k, az = Math.abs(nz) ** k
      const total = ax + ay + az
      if (total > 0) {
        weights[0] = ax / total
        weights[1] = ay / total
        weights[2] = az / total
      } else {
        weights[0] = weights[1] = 0
        weights[2] = 1
      }
      return 3
    }
    case 'planar': {
      const dx = x - m.origin[0], dy = y - m.origin[1], dz = z - m.origin[2]
      toTile(p, dx * m.e1[0] + dy * m.e1[1] + dz * m.e1[2], dx * m.e2[0] + dy * m.e2[1] + dz * m.e2[2], out, 0)
      weights[0] = 1
      return 1
    }
    case 'cylindrical': {
      const dx = x - m.origin[0], dy = y - m.origin[1], dz = z - m.origin[2]
      const h = dx * m.axis[0] + dy * m.axis[1] + dz * m.axis[2]
      const a = dx * m.e1[0] + dy * m.e1[1] + dz * m.e1[2]
      const b = dx * m.e2[0] + dy * m.e2[1] + dz * m.e2[2]
      let angle = Math.atan2(b, a)
      if (angle < 0) angle += 2 * Math.PI
      const u = m.turn > 0 ? (angle / (2 * Math.PI)) * m.turn : angle * Math.hypot(a, b)
      toTile(p, u, h, out, 0)
      weights[0] = 1
      return 1
    }
    case 'unrolled': {
      const dx = x - m.origin[0], dy = y - m.origin[1], dz = z - m.origin[2]
      const h = dx * m.axis[0] + dy * m.axis[1] + dz * m.axis[2]
      const a = dx * m.e1[0] + dy * m.e1[1] + dz * m.e1[2]
      const b = dx * m.e2[0] + dy * m.e2[1] + dz * m.e2[2]
      const angle = Math.atan2(b, a)
      // A cone rolls out to a sector about its apex: a point's way from the
      // apex along the cone is its radius there, its angle round the axis
      // shrunk by the sine of the half-angle.
      const apex = m.sin > 1e-6 ? m.radius / m.sin : 0
      if (apex > 0) {
        const far = apex + h * m.cos + (Math.hypot(a, b) - m.radius) * m.sin
        const turned = angle * m.sin
        // The arc and the drop of a shallow cone's vast sector, not as
        // the difference of two of them.
        toTile(p, far * Math.sin(turned), far - apex - 2 * far * Math.sin(turned / 2) ** 2, out, 0)
      } else toTile(p, m.radius * angle, h, out, 0)
      weights[0] = 1
      return 1
    }
    case 'wrapped':
    case 'flattened':
    case 'uv': {
      const uv = m.perVertex!
      toTile(p, uv[v * 2], uv[v * 2 + 1], out, 0)
      weights[0] = 1
      return 1
    }
  }
}

/** Every vertex's tile coordinates: `uv` two per projection per vertex
 *  (six for triplanar, two otherwise), `weights` one per projection. */
export interface MappedCoords {
  projections: 1 | 3
  uv: Float32Array
  weights: Float32Array
}

/** The tile coordinates of every vertex of a mesh under a mapping and a
 *  placement; `normals` (xyz per vertex) are needed by triplanar alone. */
export function mapVertices(
  positions: Float32Array, normals: Float32Array | null, mapping: Mapping, placement: Placement, tile: TileSize,
): MappedCoords {
  const m = prepareMapping(mapping, placement, tile, positions)
  const n = positions.length / 3
  const projections = m.kind === 'triplanar' ? 3 : 1
  if (projections === 3 && !normals) throw new Error('Triplanar mapping needs the normals.')
  const uv = new Float32Array(n * projections * 2)
  const weights = new Float32Array(n * projections)
  const w = new Float64Array(3)
  for (let v = 0; v < n; v++) {
    const nx = normals ? normals[v * 3] : 0, ny = normals ? normals[v * 3 + 1] : 0, nz = normals ? normals[v * 3 + 2] : 1
    mapPoint(m, v, positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2], nx, ny, nz, uvScratch, w)
    for (let k = 0; k < projections * 2; k++) uv[v * projections * 2 + k] = uvScratch[k]
    for (let k = 0; k < projections; k++) weights[v * projections + k] = w[k]
  }
  return { projections, uv, weights }
}

/** A layer made ready to read heights from on one mesh. */
export interface LayerField {
  sampler: TileSampler
  mapping: PreparedMapping
  /** mm of part height per unit of tile height. */
  gain: number
  /** The tile height that lands on the surface. */
  zero: number
  /** The finest a footprint is read at, in the tile's frame, per mm on the
   *  part: one over the smaller scale. */
  footprintScale: number
  /** The most the layer raises the surface, and the most it sinks it, mm
   *  (both zero or more). */
  outward: number
  inward: number
}

/**
 * A layer made ready for a mesh's vertices. The tile's heights are scaled to
 * the layer's depth, peak to valley (the tile's own when it gives none),
 * and set on the surface by its direction: `out`, the valleys on the
 * surface and the peaks standing out of it; `in`, the peaks on it and the
 * valleys sunk in; `both`, the tile's mean on it, so the part's volume is
 * kept as near as the sampling allows.
 */
export function prepareLayer(layer: Layer, positions: Float32Array, sampler?: TileSampler): LayerField {
  const s = sampler ?? tileSampler(layer.texture)
  const range = s.max - s.min
  const depth = layer.depth ?? range
  const gain = range > 0 && depth > 0 ? depth / range : 0
  const zero = layer.direction === 'out' ? s.min : layer.direction === 'in' ? s.max : s.mean
  const mapping = prepareMapping(layer.mapping, layer.placement, { width: s.width, height: s.height }, positions)
  return {
    sampler: s, mapping, gain, zero,
    footprintScale: 1 / Math.min(layer.placement.scale[0], layer.placement.scale[1]),
    outward: (s.max - zero) * gain,
    inward: (zero - s.min) * gain,
  }
}

const weightScratch = new Float64Array(3)
const pairScratch = new Float64Array(6)

/** The layer's height, mm along the normal, at vertex `v` at (x, y, z)
 *  seen from a surface facing (nx, ny, nz), read for a vertex spacing of
 *  `footprint` mm on the part. */
export function layerHeightAt(
  f: LayerField, v: number, x: number, y: number, z: number, nx: number, ny: number, nz: number, footprint: number,
): number {
  if (f.gain === 0) return 0
  const pairs = mapPoint(f.mapping, v, x, y, z, nx, ny, nz, pairScratch, weightScratch)
  const fp = footprint * f.footprintScale
  let h = 0
  for (let k = 0; k < pairs; k++) {
    const w = weightScratch[k]
    if (w < 1e-6) continue
    h += w * sampleTile(f.sampler, pairScratch[k * 2], pairScratch[k * 2 + 1], fp)
  }
  return (h - f.zero) * f.gain
}

/** The layer's height at every vertex, mm, each read along its own normal
 *  (`normals`, xyz per vertex) at its own spacing (`footprints`, mm per
 *  vertex, or one for all). */
export function layerHeights(
  f: LayerField, positions: Float32Array, normals: Float32Array, footprints: Float32Array | number = 0,
): Float32Array {
  const n = positions.length / 3
  const out = new Float32Array(n)
  for (let v = 0; v < n; v++) {
    const fp = typeof footprints === 'number' ? footprints : footprints[v]
    out[v] = layerHeightAt(f, v, positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2], normals[v * 3], normals[v * 3 + 1], normals[v * 3 + 2], fp)
  }
  return out
}
