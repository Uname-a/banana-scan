// SPDX-License-Identifier: AGPL-3.0-only
// Fill holes' Tangent patch, measured against the ball, the bore and the
// plate a hole was cut in; the rims listed and filled by number; and a
// bridge across a hole too large to patch in one go.
import { describe, expect, it } from 'vitest'
import { boundaryLoops, halfEdges, loopSize } from '../core/boundary'
import { bridgeHole, fillHoles, listRims, type FillMode } from '../core/fillHoles'
import { withoutTriangles } from '../core/pieces'
import { icosphere } from '../../../tests/helpers'
import { lBracket } from './scanLike'

type Mesh = { positions: Float32Array; indices: Uint32Array; vertexCount: number }

/** The mesh without the triangles whose middle `drop` says. */
function without(g: Mesh, drop: (x: number, y: number, z: number) => boolean): Mesh {
  const mask = new Uint8Array(g.indices.length / 3)
  for (let t = 0; t < mask.length; t++) {
    let cx = 0, cy = 0, cz = 0
    for (let k = 0; k < 3; k++) {
      const v = g.indices[t * 3 + k] * 3
      cx += g.positions[v] / 3
      cy += g.positions[v + 1] / 3
      cz += g.positions[v + 2] / 3
    }
    mask[t] = drop(cx, cy, cz) ? 1 : 0
  }
  const kept = withoutTriangles(g.positions, g.indices, g.vertexCount, mask)
  return { positions: kept.positions, indices: kept.indices, vertexCount: kept.positions.length / 3 }
}

/** A deterministic random stream, −½ to ½. */
function stream(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 0x100000000 - 0.5
  }
}

/** A ball of radius 10, 0.75 mm triangles; with `noise`, each vertex moved
 *  along its radius by up to that much. */
function ball(noise = 0): Mesh {
  const s = icosphere(4, 10)
  const rand = stream(3)
  if (noise > 0) {
    for (let v = 0; v < s.positions.length / 3; v++) {
      const k = 1 + (2 * rand() * noise) / 10
      for (let a = 0; a < 3; a++) s.positions[v * 3 + a] *= k
    }
  }
  return { ...s, vertexCount: s.positions.length / 3 }
}

/** An open tube of radius 10 round Z, 40 long, 64 round and 40 up, its
 *  rings staggered; with `noise`, each vertex moved along its radius. */
function bore(noise = 0): Mesh {
  const m = 64, rings = 40
  const rand = stream(9)
  const pos: number[] = []
  const idx: number[] = []
  for (let j = 0; j <= rings; j++) {
    for (let i = 0; i < m; i++) {
      const a = (2 * Math.PI * (i + (j % 2) * 0.5)) / m
      const r = 10 + 2 * rand() * noise
      pos.push(r * Math.cos(a), r * Math.sin(a), j)
    }
  }
  for (let j = 0; j < rings; j++) {
    for (let i = 0; i < m; i++) {
      const a = j * m + i, b = j * m + ((i + 1) % m), c = (j + 1) * m + i, d = (j + 1) * m + ((i + 1) % m)
      if (j % 2 === 0) idx.push(a, b, c, b, d, c)
      else idx.push(a, b, d, a, d, c)
    }
  }
  return { positions: Float32Array.from(pos), indices: Uint32Array.from(idx), vertexCount: pos.length / 3 }
}

/** A torus, 20 round its middle and 6 round its tube: no quadric. */
function torus(): Mesh {
  const M = 96, N = 32
  const pos: number[] = []
  const idx: number[] = []
  for (let i = 0; i < M; i++) {
    for (let j = 0; j < N; j++) {
      const u = (2 * Math.PI * i) / M, w = (2 * Math.PI * j) / N
      pos.push((20 + 6 * Math.cos(w)) * Math.cos(u), (20 + 6 * Math.cos(w)) * Math.sin(u), 6 * Math.sin(w))
    }
  }
  for (let i = 0; i < M; i++) {
    for (let j = 0; j < N; j++) {
      const a = i * N + j, b = ((i + 1) % M) * N + j, c = ((i + 1) % M) * N + ((j + 1) % N), d = i * N + ((j + 1) % N)
      idx.push(a, b, c, a, c, d)
    }
  }
  return { positions: Float32Array.from(pos), indices: Uint32Array.from(idx), vertexCount: pos.length / 3 }
}

/** How far the points a fill added stand off the true surface — the
 *  furthest, and the RMS — by `off`, the signed distance from it. */
function offSurface(before: Mesh, after: { positions: Float32Array }, off: (x: number, y: number, z: number) => number) {
  let max = 0, ss = 0, n = 0
  for (let v = before.vertexCount; v < after.positions.length / 3; v++) {
    const e = Math.abs(off(after.positions[v * 3], after.positions[v * 3 + 1], after.positions[v * 3 + 2]))
    max = Math.max(max, e)
    ss += e * e
    n++
  }
  return { max, rms: Math.sqrt(ss / n), points: n }
}

const fromBall = (x: number, y: number, z: number) => Math.hypot(x, y, z) - 10
const fromBore = (x: number, y: number) => Math.hypot(x, y) - 10

/** Open edges, either way round — zero for a closed mesh. */
function openEdges(indices: Uint32Array, vertexCount: number): number {
  const he = halfEdges(indices, vertexCount)
  let open = 0
  for (let a = 0; a < vertexCount; a++) {
    for (let h = he.offsets[a]; h < he.offsets[a + 1]; h++) {
      const b = he.to[h]
      let back = false
      for (let k = he.offsets[b]; k < he.offsets[b + 1]; k++) if (he.to[k] === a) back = true
      if (!back) open++
    }
  }
  return open
}

describe('a tangent patch', () => {
  it('lies on the ball a cap was cut from, where a curved one sags inside it', () => {
    // Caps 8, 12 and 16 mm across off a ball 20 across.
    for (const [cut, curvedAtLeast] of [[9.3, 0.05], [8, 0.4], [6, 0.9]] as const) {
      const g = without(ball(), (_x, _y, z) => z > cut)
      const curved = offSurface(g, fillHoles(g.positions, g.indices, g.vertexCount, 30, 'curved'), fromBall)
      const tangent = offSurface(g, fillHoles(g.positions, g.indices, g.vertexCount, 30, 'tangent'), fromBall)
      expect(curved.max).toBeGreaterThan(curvedAtLeast)
      expect(tangent.max).toBeLessThan(1e-3)
    }
  })

  it('lies on the bore a hole was cut through', () => {
    for (const r of [3, 5, 7]) {
      const g = without(bore(), (x, y, z) => x > 0 && Math.hypot(y, z - 20) < r)
      const curved = offSurface(g, fillHoles(g.positions, g.indices, g.vertexCount, 30, 'curved', undefined, [10, 0, 20]), fromBore)
      const tangent = offSurface(g, fillHoles(g.positions, g.indices, g.vertexCount, 30, 'tangent', undefined, [10, 0, 20]), fromBore)
      expect(curved.max).toBeGreaterThan(0.03)
      expect(tangent.max).toBeLessThan(1e-3)
    }
  })

  it('stays within the scan’s own scatter on a noisy ball and bore, and carries no spike in', () => {
    // ±0.02 mm along the radius.
    const b = without(ball(0.02), (_x, _y, z) => z > 8)
    const onBall = offSurface(b, fillHoles(b.positions, b.indices, b.vertexCount, 30, 'tangent'), fromBall)
    expect(onBall.max).toBeLessThan(0.03)
    expect(onBall.rms).toBeLessThan(0.01)
    const c = without(bore(0.02), (x, y, z) => x > 0 && Math.hypot(y, z - 20) < 5)
    const onBore = offSurface(c, fillHoles(c.positions, c.indices, c.vertexCount, 30, 'tangent', undefined, [10, 0, 20]), fromBore)
    expect(onBore.max).toBeLessThan(0.03)
    expect(onBore.rms).toBeLessThan(0.01)
    // The bracket's upright plate, X = 0, with 0.02 mm of scatter and a
    // 0.1 mm spike in two hundred: the patch keeps flat.
    const plate = lBracket()
    const flat = offSurface(plate, fillHoles(plate.positions, plate.indices, plate.vertexCount, 10, 'tangent'), (x) => x)
    expect(flat.max).toBeLessThan(0.02)
  })

  it('is the curved patch where no quadric fits the scan round the hole', () => {
    const g = without(torus(), (x, y, z) => Math.hypot(x - 20, y, z - 6) < 4)
    const curved = fillHoles(g.positions, g.indices, g.vertexCount, 30, 'curved', undefined, [20, 0, 6])
    const tangent = fillHoles(g.positions, g.indices, g.vertexCount, 30, 'tangent', undefined, [20, 0, 6])
    expect(Array.from(tangent.positions)).toEqual(Array.from(curved.positions))
    expect(Array.from(tangent.indices)).toEqual(Array.from(curved.indices))
  })

  it('closes the mesh as the others do, the scan’s vertices untouched', () => {
    const g = without(ball(), (_x, _y, z) => z > 8)
    const filled = fillHoles(g.positions, g.indices, g.vertexCount, 30, 'tangent')
    expect(filled.report).toMatchObject({ filled: 1, failed: 0, left: 0 })
    expect(openEdges(filled.indices, filled.positions.length / 3)).toBe(0)
    for (let v = 0; v < g.vertexCount; v++) {
      expect(filled.vertexMap[v]).toBe(v)
      for (let k = 0; k < 3; k++) expect(filled.positions[v * 3 + k]).toBe(g.positions[v * 3 + k])
    }
    // The same every time.
    const again = fillHoles(g.positions, g.indices, g.vertexCount, 30, 'tangent')
    expect(Array.from(again.positions)).toEqual(Array.from(filled.positions))
  })
})

describe('the rims, listed and filled by number', () => {
  /** A bore with three round holes through its wall, 2, 4 and 8 across. */
  const holed = () =>
    without(bore(), (x, y, z) => x > 0 && (Math.hypot(y, z - 8) < 1 || Math.hypot(y, z - 18) < 2 || Math.hypot(y, z - 30) < 4))

  it('lists every rim with its size, middle, and whether a fill at the size closes it', () => {
    const g = holed()
    const rims = listRims(g.positions, g.indices, g.vertexCount, 5)
    // Three holes and the tube's two open ends.
    expect(rims).toHaveLength(5)
    expect(rims.map((r) => r.number)).toEqual([1, 2, 3, 4, 5])
    const ends = rims.filter((r) => r.across > 19)
    expect(ends).toHaveLength(2)
    for (const e of ends) {
      expect(e.hole).toBe(false)
      expect(e.diameter).toBeCloseTo(20, 0)
      expect(e.perimeter).toBeCloseTo(2 * Math.PI * 10, 0)
    }
    const holes = rims.filter((r) => r.across < 19).sort((p, q) => p.centre[2] - q.centre[2])
    expect(holes.map((h) => Math.round(h.centre[2]))).toEqual([8, 18, 30])
    expect(holes.map((h) => h.hole)).toEqual([true, true, false])
    // The rim runs round the triangles left, so a little larger than the
    // circle cut; its diameter reads near its span.
    holes.forEach((h, i) => {
      expect(h.across).toBeGreaterThan([2, 4, 8][i])
      expect(h.across).toBeLessThan([2, 4, 8][i] + 2.5)
      expect(Math.abs(h.diameter - h.across)).toBeLessThan(0.35 * h.across)
      expect(h.edges).toBeGreaterThan(3)
    })
  })

  it('fills the rims named, whatever their size, and refuses one there is not', () => {
    const g = holed()
    const rims = listRims(g.positions, g.indices, g.vertexCount, 5)
    const big = rims.find((r) => r.across > 8 && r.across < 19)!
    const filled = fillHoles(g.positions, g.indices, g.vertexCount, 5, 'tangent', undefined, undefined, [big.number])
    expect(filled.report).toMatchObject({ filled: 1, left: 4 })
    const after = listRims(filled.positions, filled.indices, filled.positions.length / 3, 5)
    expect(after).toHaveLength(4)
    expect(after.some((r) => Math.abs(r.centre[2] - big.centre[2]) < 1e-6)).toBe(false)
    expect(offSurface(g, filled, fromBore).max).toBeLessThan(1e-3)
    expect(() => fillHoles(g.positions, g.indices, g.vertexCount, 5, 'tangent', undefined, undefined, [6])).toThrow(/no rim 6/)
    expect(() => fillHoles(g.positions, g.indices, g.vertexCount, 5, 'tangent', undefined, undefined, [])).toThrow(/at least one/)
  })
})

describe('a bridge across a hole', () => {
  it('splits a large cap off a ball into two holes, bowing out with the ball, and the halves fill onto it', () => {
    const g = without(ball(), (_x, _y, z) => z > 6)
    const bridged = bridgeHole(g.positions, g.indices, g.vertexCount, [-8, 0, 6], [8, 0, 6])
    expect(bridged.report.rim).toBe(1)
    expect(bridged.report.length).toBeGreaterThan(14)
    expect(bridged.report.vertices).toBeGreaterThan(20)
    // The strip's own points lie on the ball, not on the chord under it.
    const strip = offSurface(g, bridged, fromBall)
    expect(strip.max).toBeLessThan(0.05)
    const n = bridged.positions.length / 3
    const rims = listRims(bridged.positions, bridged.indices, n, 30)
    expect(rims).toHaveLength(2)
    const filled = fillHoles(bridged.positions, bridged.indices, n, 30, 'tangent', undefined, undefined, [1, 2])
    expect(filled.report).toMatchObject({ filled: 2, failed: 0 })
    expect(openEdges(filled.indices, filled.positions.length / 3)).toBe(0)
    expect(offSurface(g, filled, fromBall).max).toBeLessThan(0.05)
    for (let v = 0; v < g.vertexCount; v++) expect(filled.vertexMap[v]).toBe(v)
  })

  it('bows round a bore, and takes rim vertices by number', () => {
    const g = without(bore(), (x, y, z) => x > 0 && Math.hypot(y, z - 20) < 7)
    // The hole's rim, its lowest and highest vertex.
    const rim = boundaryLoops(g.indices, g.vertexCount).loops.find((l) => loopSize(g.positions, l.vertices) < 19)!.vertices
    const byZ = Array.from(rim).sort((p, q) => g.positions[p * 3 + 2] - g.positions[q * 3 + 2])
    const across = bridgeHole(g.positions, g.indices, g.vertexCount, [7, -7, 20], [7, 7, 20])
    expect(offSurface(g, across, fromBore).max).toBeLessThan(0.02)
    const below = byZ[0]
    const above = byZ[byZ.length - 1]
    const up = bridgeHole(g.positions, g.indices, g.vertexCount, below, above)
    expect([up.report.from, up.report.to].sort()).toEqual([below, above].sort())
    // The tube's two ends stay open; the two halves are filled.
    const halves = listRims(up.positions, up.indices, up.positions.length / 3, 30).filter((r) => r.across < 19)
    expect(halves).toHaveLength(2)
    const filled = fillHoles(up.positions, up.indices, up.positions.length / 3, 30, 'tangent', undefined, undefined, halves.map((h) => h.number))
    expect(filled.report.filled).toBe(2)
    expect(offSurface(g, filled, fromBore).max).toBeLessThan(0.02)
  })

  it('refuses ends next to each other round the rim, or on different rims, or off every rim', () => {
    const g = without(ball(), (_x, _y, z) => z > 8)
    const rim = listRims(g.positions, g.indices, g.vertexCount, 30)[0]
    expect(rim.edges).toBeGreaterThan(6)
    const tube = without(bore(), (x, y, z) => x > 0 && Math.hypot(y, z - 20) < 3)
    expect(() => bridgeHole(tube.positions, tube.indices, tube.vertexCount, 0, 64 * 40)).toThrow(/different rims/)
    expect(() => bridgeHole(g.positions, g.indices, g.vertexCount, 0, 1)).toThrow(/not on a rim|too close/)
    const closed = ball()
    expect(() => bridgeHole(closed.positions, closed.indices, closed.vertexCount, [0, 0, 10], [0, 0, -10])).toThrow(/no open rim/)
  })
})

/** Two tents side by side over a square, a wall between them on its
 *  diagonal a–b, open below: the square's rim a, x, b, y has a and b joined
 *  already, through the wall. x and y stand 0.3 up, so the patch that
 *  bends least would take the diagonal a–b. With `fin`, a flap of two
 *  triangles joins x and y too, and the square has no way across left. */
function tents(fin = false): Mesh {
  const points = [0, 0, 0, 1, 0, 0.3, 1, 1, 0, 0, 1, 0.3, 0.67, 0.33, 1, 0.33, 0.67, 1]
  const [a, x, b, y, p, q] = [0, 1, 2, 3, 4, 5]
  const idx = [a, x, p, x, b, p, b, a, p, b, y, q, y, a, q, a, b, q]
  if (fin) {
    points.push(0.5, 0.5, -1, 0.6, 0.4, -1.2)
    idx.push(x, y, 6, y, x, 7)
  }
  return { positions: new Float32Array(points), indices: Uint32Array.from(idx), vertexCount: points.length / 3 }
}

/** The most triangles on any one edge. */
function crowdedEdge(indices: Uint32Array): number {
  const on = new Map<string, number>()
  for (let t = 0; t < indices.length; t += 3) {
    for (let k = 0; k < 3; k++) {
      const u = indices[t + k], v = indices[t + ((k + 1) % 3)]
      const key = u < v ? `${u},${v}` : `${v},${u}`
      on.set(key, (on.get(key) ?? 0) + 1)
    }
  }
  return Math.max(...on.values())
}

describe('a patch beside the scan', () => {
  it('never joins two rim vertices the scan joins already — it goes the other way across', () => {
    for (const mode of ['curved', 'tangent', 'flat'] as const) {
      const g = tents()
      const f = fillHoles(g.positions, g.indices, g.vertexCount, 5, mode)
      expect(f.report).toMatchObject({ filled: 1, failed: 0 })
      expect(crowdedEdge(f.indices)).toBe(2)
      expect(boundaryLoops(f.indices, f.positions.length / 3).loops).toHaveLength(0)
    }
  })

  it('leaves a rim open, and counts it, when every way across would join two joined already', () => {
    const g = tents(true)
    const f = fillHoles(g.positions, g.indices, g.vertexCount, 5, 'curved')
    // The square cannot be closed; the fin's own rim can, across r–s.
    expect(f.report).toMatchObject({ filled: 1, failed: 1 })
    expect(crowdedEdge(f.indices)).toBe(2)
  })
})

/** Every mode the panel offers fills the same holes. */
it('offers three patch shapes', () => {
  const modes: FillMode[] = ['curved', 'tangent', 'flat']
  const g = without(ball(), (_x, _y, z) => z > 9.3)
  for (const mode of modes) expect(fillHoles(g.positions, g.indices, g.vertexCount, 30, mode).report.filled).toBe(1)
})
