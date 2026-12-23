// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest'
import { buildMeshGraph } from '../src/core/geometry/buildGraph'
import { computeDeviation } from '../src/core/deviation/deviation'
import { FACING_TIED, NO_FACING_FACE, facingFacesOnCard, gpuNearestFaces, nearestFacesOnCard } from '../src/core/deviation/gpuNearest'
import { facingSearches, readReference, subdivideForMap } from '../src/core/deviation/onReference'
import { identityRigid, rigidApply, rigidFromAxisAngle } from '../src/core/deviation/rigid'
import { NominalSurface } from '../src/core/deviation/surface'
import { boxMesh, icosphere } from './helpers'

/**
 * The compute shader's search, line for line in JS and single precision: the
 * same walk over the same flattened node buffer, so the layout it reads and
 * the faces it settles on are checked where no GPU is to hand.
 */
function shaderNearestFaces(surface: NominalSurface, points: Float32Array): Int32Array {
  const nodes = surface.flatTree()!
  const f = new Float32Array(nodes.buffer, nodes.byteOffset, nodes.length)
  const pos = surface.positions
  const tris = surface.index
  const n = points.length / 3
  const faces = new Int32Array(n)
  const box = (node: number, x: number, y: number, z: number) => {
    const dx = Math.max(f[node] - x, x - f[node + 3], 0)
    const dy = Math.max(f[node + 1] - y, y - f[node + 4], 0)
    const dz = Math.max(f[node + 2] - z, z - f[node + 5], 0)
    return Math.fround(dx * dx + dy * dy + dz * dz)
  }
  const normals = surface.flatNormals()
  const at = (a: Float32Array, v: number): V => [a[v * 3], a[v * 3 + 1], a[v * 3 + 2]]
  for (let i = 0; i < n; i++) {
    const x = points[i * 3], y = points[i * 3 + 1], z = points[i * 3 + 2]
    let best = Infinity
    let bestFace = -1
    const stack = [0]
    while (stack.length) {
      const node = stack.pop()!
      if (box(node, x, y, z) >= best) continue
      const meta = nodes[node + 7]
      if (meta >>> 16 === 0xffff) {
        for (let t = nodes[node + 6], end = t + (meta & 0xffff); t < end; t++) {
          const d = triDist2([x, y, z], at(pos, tris[t * 3]), at(pos, tris[t * 3 + 1]), at(pos, tris[t * 3 + 2]), at(normals, t))
          if (d < best) { best = d; bestFace = t }
        }
      } else {
        const l = node + 8, r = node + nodes[node + 6] * 8
        const dl = box(l, x, y, z), dr = box(r, x, y, z)
        const [far, dFar, near, dNear] = dl < dr ? [r, dr, l, dl] : [l, dl, r, dr]
        if (dFar < best) stack.push(far)
        if (dNear < best) stack.push(near)
      }
    }
    faces[i] = bestFace
  }
  return faces
}

type V = [number, number, number]
const F = Math.fround
const sub = (a: V, b: V): V => [F(a[0] - b[0]), F(a[1] - b[1]), F(a[2] - b[2])]
const dot = (a: V, b: V) => F(F(F(a[0] * b[0]) + F(a[1] * b[1])) + F(a[2] * b[2]))
const cross = (a: V, b: V): V => [
  F(F(a[1] * b[2]) - F(a[2] * b[1])),
  F(F(a[2] * b[0]) - F(a[0] * b[2])),
  F(F(a[0] * b[1]) - F(a[1] * b[0])),
]

/** The shader's segDist2 and triDist2, every step rounded as it rounds. */
function segDist2(p: V, a: V, b: V): number {
  const ab = sub(b, a), ap = sub(p, a)
  const l = dot(ab, ab)
  const t = l > 0 ? Math.min(1, Math.max(0, F(dot(ap, ab) / l))) : 0
  const e = sub(ap, [F(ab[0] * t), F(ab[1] * t), F(ab[2] * t)])
  return dot(e, e)
}

function triDist2(p: V, a: V, b: V, c: V, n: V): number {
  const ap = sub(p, a), bp = sub(p, b), cp = sub(p, c)
  if (dot(n, n) > 0.5 && dot(cross(n, sub(b, a)), ap) >= 0 && dot(cross(n, sub(c, b)), bp) >= 0 && dot(cross(n, sub(a, c)), cp) >= 0) {
    const la = dot(ap, ap), lb = dot(bp, bp), lc = dot(cp, cp)
    const h = dot(la <= lb && la <= lc ? ap : lb <= lc ? bp : cp, n)
    return F(h * h)
  }
  return Math.min(segDist2(p, a, b), segDist2(p, b, c), segDist2(p, c, a))
}

/** A round bar `length` long, off the axes and away from the origin, its skin
 *  `sides` pairs of long thin triangles; and points just in and out of it. */
function thinBar(sides: number, length: number, count: number) {
  const place = rigidFromAxisAngle([1, 2, 3], 0.9)
  const out = new Float64Array(3)
  const at = (angle: number, r: number, z: number) => {
    rigidApply(place, r * Math.cos(angle), r * Math.sin(angle), z, out)
    return [out[0] + 40, out[1] - 25, out[2] + 60]
  }
  const positions: number[] = [], indices: number[] = [], points: number[] = []
  for (let i = 0; i < sides; i++) {
    const a = (2 * Math.PI * i) / sides
    positions.push(...at(a, 10, 0), ...at(a, 10, length))
    const p = 2 * i, q = 2 * ((i + 1) % sides)
    indices.push(p, q, q + 1, p, q + 1, p + 1)
  }
  for (let i = 0; i < count; i++) points.push(...at(i * 2.399963, 10 + 0.3 * (((i * 0.618034) % 1) - 0.5), length * ((i * 0.754878) % 1)))
  return { surface: new NominalSurface(new Float32Array(positions), new Uint32Array(indices)), points: new Float32Array(points) }
}

describe('the GPU deviation search', () => {
  const sphere = icosphere(4, 25)
  const reference = new NominalSurface(sphere.positions, sphere.indices)
  const scan = buildMeshGraph({ kind: 'soup', positions: boxMesh(30, 24, 0.4) })
  const transform = rigidFromAxisAngle([1, 2, 3], 0.4)
  const local = new Float32Array(scan.positions.length)
  const p = new Float64Array(3)
  for (let v = 0; v < local.length; v += 3) {
    rigidApply(transform, scan.positions[v], scan.positions[v + 1], scan.positions[v + 2], p)
    local.set(p, v)
  }
  const faces = shaderNearestFaces(reference, local)

  it('finds a face for every point', () => {
    expect(reference.flatTree()).not.toBeNull()
    expect(faces.every((face) => face >= 0)).toBe(true)
  })

  it('gives the CPU map with the faces it found', () => {
    const cpu = computeDeviation(reference, scan.positions, transform)
    const gpu = computeDeviation(reference, scan.positions, transform, { nearestFaces: faces })
    for (let i = 0; i < cpu.length; i++) expect(Math.abs(gpu[i] - cpu[i])).toBeLessThan(1e-4)
  })

  it('gives the CPU map under a facing limit too', () => {
    const options = { normals: scan.normals, maxNormalDeviation: Math.PI / 2 }
    const cpu = computeDeviation(reference, scan.positions, transform, options)
    const gpu = computeDeviation(reference, scan.positions, transform, { ...options, nearestFaces: faces })
    for (let i = 0; i < cpu.length; i++) {
      if (Number.isNaN(cpu[i])) expect(gpu[i]).toBeNaN()
      else expect(Math.abs(gpu[i] - cpu[i])).toBeLessThan(1e-4)
    }
  })

  it('searches the rest where a face is missing', () => {
    const cpu = computeDeviation(reference, scan.positions, transform)
    const some = faces.map((face, i) => (i % 3 === 0 ? -1 : face))
    const mixed = computeDeviation(reference, scan.positions, transform, { nearestFaces: some })
    for (let i = 0; i < cpu.length; i++) expect(Math.abs(mixed[i] - cpu[i])).toBeLessThan(1e-4)
  })

  it('finds the nearest of long thin faces too', () => {
    // A bent sheet's flats and rounds are such faces. With their planes taken
    // from the corners in single precision, one in five readings here was off
    // by more than 1e-5 mm, by up to 0.03.
    const { surface, points } = thinBar(720, 300, 2000)
    const cpu = computeDeviation(surface, points, identityRigid())
    const gpu = computeDeviation(surface, points, identityRigid(), { nearestFaces: shaderNearestFaces(surface, points) })
    for (let i = 0; i < cpu.length; i++) expect(Math.abs(gpu[i] - cpu[i])).toBeLessThan(3e-5)
  })

  it('measures a face with no area by its edges', () => {
    const surface = new NominalSurface(new Float32Array([0, 0, 0, 10, 0, 0, 5, 0, 0, 0, 10, 0]), new Uint32Array([0, 1, 2, 0, 1, 3]))
    const normals = surface.flatNormals()
    const flat = [0, 1].map((f) => Math.hypot(normals[f * 3], normals[f * 3 + 1], normals[f * 3 + 2])).sort()
    expect(flat[0]).toBe(0)
    expect(flat[1]).toBeCloseTo(1, 6)
    expect(triDist2([5, 0, 2], [0, 0, 0], [10, 0, 0], [5, 0, 0], [0, 0, 0])).toBeCloseTo(4, 5)
  })

  it('answers null with no WebGPU, for the CPU search to run', async () => {
    expect(await gpuNearestFaces(reference, scan.positions, transform)).toBeNull()
  })

  it('says why it did not run on the card, for the map to say which search ran', async () => {
    expect(await nearestFacesOnCard(reference, scan.positions, transform)).toEqual({ faces: null, why: 'this browser has no WebGPU' })
  })
})

/** The facing search's answers as the shader gives them, every face tried:
 *  the nearest facing each point's way, and those within `slack` mm of it. */
function shaderFacingFaces(surface: NominalSurface, rays: Float32Array, minDot: number, reach: number, slack: number): Int32Array {
  const normals = surface.flatNormals()
  const at = (a: Float32Array, v: number): V => [a[v * 3], a[v * 3 + 1], a[v * 3 + 2]]
  const out = new Int32Array((rays.length / 6) * FACING_TIED).fill(-1)
  for (let i = 0; i < rays.length / 6; i++) {
    const p: V = [rays[i * 6], rays[i * 6 + 1], rays[i * 6 + 2]]
    const way: V = [rays[i * 6 + 3], rays[i * 6 + 4], rays[i * 6 + 5]]
    const found: [number, number][] = []
    let limit = Infinity
    for (let t = 0; t < surface.triangleCount; t++) {
      const n = at(normals, t)
      const facing = dot(n, n) > 0.5 ? dot(n, way) : way[2]
      if (facing < minDot - 1e-6) continue
      const d = Math.sqrt(triDist2(p, at(surface.positions, surface.index[t * 3]), at(surface.positions, surface.index[t * 3 + 1]), at(surface.positions, surface.index[t * 3 + 2]), n))
      if (d >= reach + slack) continue
      if (facing < minDot + 1e-6) limit = Math.min(limit, d)
      else found.push([d, t])
    }
    const best = Math.min(reach, ...found.map(([d]) => d))
    const tied = found.filter(([d]) => d < best + slack)
    if (limit < best + slack || tied.length > FACING_TIED) continue
    if (!tied.length) out[i * FACING_TIED] = NO_FACING_FACE
    tied.forEach(([, t], k) => (out[i * FACING_TIED + k] = t))
  }
  return out
}

describe('the map on the reference with its facing searches from the card', () => {
  // A box the scan has no lid of, and half its floor: the lid's readings find
  // the inside of the walls and the floor, facing another way.
  const box = buildMeshGraph({ kind: 'soup', positions: boxMesh(20, 6, 0) })
  const kept: number[] = []
  for (let t = 0; t < box.indices.length; t += 3) {
    const corner = [0, 1, 2].map((k) => box.indices[t + k] * 3)
    const lid = corner.every((c) => box.positions[c + 2] > 9.999)
    const floor = corner.every((c) => box.positions[c + 2] < -9.999)
    if (!lid && !(floor && corner.some((c) => box.positions[c] > 0.001))) kept.push(...[0, 1, 2].map((k) => box.indices[t + k]))
  }
  const scan = new NominalSurface(box.positions.map((x) => x * 1.01), new Uint32Array(kept))
  const samples = subdivideForMap(box.positions, box.indices, null, 1)
  const nearestFaces = shaderNearestFaces(scan, samples.positions)

  it('reads what the CPU search reads, blanks and all', () => {
    let asked = 0
    let none = 0
    for (const facingDeg of [30, 60, 90]) {
      const options = { toScan: identityRigid(), reach: 8, facingDeg, nearestFaces }
      const cpu = readReference(scan, samples, options)
      const { readings, rays, minDot } = facingSearches(scan, samples, options)
      const faces = shaderFacingFaces(scan, rays, minDot, options.reach, 1e-5)
      const row = new Int32Array(cpu.length).fill(-1)
      readings.forEach((v, i) => (row[v] = i * FACING_TIED))
      const card = readReference(scan, samples, { ...options, facingFaces: { row, faces } })
      expect(card).toEqual(cpu)
      asked += readings.length
      for (let i = 0; i < faces.length; i += FACING_TIED) if (faces[i] === NO_FACING_FACE) none++
    }
    expect(asked).toBeGreaterThan(300)
    expect(none).toBeGreaterThan(50)
  })

  it('says why it did not run on the card', async () => {
    expect(await facingFacesOnCard(scan, new Float32Array(6), 0.5, 1)).toEqual({ faces: null, why: 'this browser has no WebGPU' })
  })
})
