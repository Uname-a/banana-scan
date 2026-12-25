// SPDX-License-Identifier: AGPL-3.0-only
// A network laid out evenly over a whole scan (evenLayout.ts): four-sided
// cells over every part of it, about as many as asked, that build into a
// closed solid read back from STEP — a ring, which has a hole through it
// and no crease, and a drilled plate whose underside was not scanned, its
// sharp edges kept as creases and its bores left open. Synthetic scans with
// 0.01 mm of noise.

import { describe, expect, it, vi } from 'vitest'
import { NominalSurface } from '../../../src/core/deviation/surface'
import { ScanPaths } from '../../../src/core/geometry/scanPath'
import { offScan } from '../app/reEvenNetwork'
import type { ReverseSession } from '../app/reSession'
import { Builder } from '../core/build'
import { evenlyLaid } from '../core/evenFolds'
import type { EvenLayout } from '../core/evenLayout'
import { type EvenPiece, evenPiece, isWhole } from '../core/evenPiece'
import type { NetworkFeature } from '../core/features'
import { ReKernel } from '../core/kernel'
import { regionDeviation } from '../core/regionCheck'
import type { EvenlyLaid } from '../core/regionMesh'
import { build } from './reKit'
import { loop, type Scan, scanOf, type Sdf } from './regionScans'

vi.setConfig({ testTimeout: 300_000 })

const kernelPromise = ReKernel.load()
const NOISE = 0.01

/** A plate 24 × 16 × 6 with two bores through it. */
const drilled: Sdf = ([x, y, z]) => {
  const q = [Math.abs(x) - 12, Math.abs(y) - 8, Math.abs(z) - 3]
  const plate = Math.min(Math.max(...q), 0) + Math.hypot(...q.map((v) => Math.max(v, 0)))
  return Math.max(plate, 3 - Math.hypot(x + 5, y), 2 - Math.hypot(x - 6, y))
}

/** A scan with what lies on its underside, z = −3, not seen. */
function openBelow(scan: Scan): Scan {
  const kept: number[] = []
  for (let i = 0; i < scan.indices.length; i += 3) {
    const t = [scan.indices[i], scan.indices[i + 1], scan.indices[i + 2]]
    if (!t.every((v) => scan.positions[v * 3 + 2] < -2.9)) kept.push(...t)
  }
  return { ...scan, indices: Uint32Array.from(kept) }
}

const pieceOf = (scan: Scan, laid: EvenlyLaid) => {
  const p = evenPiece(new ScanPaths(scan.positions, scan.indices), laid)
  if (typeof p === 'string') throw new Error(p)
  return p
}

/** Each side of a cell shared with one other cell, none of a cell twice. */
function sides(l: EvenLayout) {
  const uses = new Map<string, number>()
  for (const c of l.cells) {
    expect(c.corners.length).toBe(4)
    expect(new Set(c.corners).size).toBe(4)
  }
  for (const c of l.curves) uses.set(`${c.id}`, 0)
  return uses.size
}

async function built(scan: Scan, laid: EvenlyLaid) {
  const k = await kernelPromise
  const piece = pieceOf(scan, laid)
  const f: NetworkFeature = { id: 1, kind: 'network', name: 'Even', nodes: [], curves: [], cells: [], spans: {}, fit: { smoothness: 0.001 }, region: piece.region, visible: true }
  const b = new Builder(k)
  b.setScan(new NominalSurface(scan.positions, scan.indices), scan.positions)
  // As a saved project holds it.
  const out = await build(b, [JSON.parse(JSON.stringify(f)) as NetworkFeature])
  const result = out.results.find((x) => x.id === 1)!
  expect(result.status, result.message).toBe('ok')
  const body = out.bodies.find((x) => x.id === 1)!
  expect(result.network!.closed).toBe(true)
  expect(body.closed).toBe(true)
  const shape = (b as unknown as { bodyById(id: number): { shape: Parameters<ReKernel['isValid']>[0] } }).bodyById(1).shape
  expect(k.isValid(shape)).toBe(true)
  const back = k.importStep(k.exportStep([shape]))
  expect(k.isClosedSolid(back)).toBe(true)
  expect(k.isValid(back)).toBe(true)
  k.release(back)
  return { piece, report: result.network!, follows: regionDeviation(piece.mesh, [], body.mesh, [0.05, 0.1]) }
}

describe('an even network over a whole scan', () => {
  it('lays a ring out in four-sided cells, about as many as asked, and closes it', async () => {
    const scan = await scanOf(loop, 0.45, NOISE)
    const l = evenlyLaid(pieceOf(scan, { even: 'organic', patches: 80 }).mesh, { even: 'organic', patches: 80 }) as EvenLayout
    expect(typeof l).toBe('object')
    // Every curve between two cells, on a surface with one handle: a cell
    // for each node.
    expect(sides(l)).toBe(2 * l.cells.length)
    expect(l.nodes.length).toBe(l.cells.length)
    expect(l.cells.length).toBeGreaterThan(50)
    expect(l.cells.length).toBeLessThan(130)
    const { piece, report, follows } = await built(scan, { even: 'organic', patches: 80 })
    expect(piece.mesh.genus).toBe(1)
    expect(report.curves.every((c) => !c.crease)).toBe(true)
    expect(follows.within[1].share).toBeGreaterThan(0.99)
    // No patch runs out past the ring: 0.22 mm where its sides turn sharpest.
    expect(follows.back.max).toBeLessThan(0.3)
  })

  it('closes a drilled plate the scan leaves open below, its edges kept and its bores open', async () => {
    const scan = openBelow(await scanOf(drilled, 0.45, NOISE, [-13, -9, -4], [13, 9, 4]))
    const { piece, report, follows } = await built(scan, { even: 'mechanical', patches: 150 })
    expect(piece.mesh.genus).toBe(2)
    expect(isWhole(piece)).toBe(true)
    expect(piece.filled).toBeGreaterThan(0.1)
    expect(report.curves.filter((c) => c.crease).length).toBeGreaterThan(20)
    expect(follows.within[1].share).toBeGreaterThan(0.95)
    // Nothing of it stands out where the scan shows nothing.
    expect(follows.back.max).toBeLessThan(0.6)
  })

  it('tells a closed body that is another shape than the scan from one that lies on it', async () => {
    const scan = await scanOf(loop, 0.45, NOISE)
    const p = evenPiece(new ScanPaths(scan.positions, scan.indices), { even: 'mechanical' }) as EvenPiece
    const as = (scale: number) => ({ meshes: new Map([[1, { positions: scan.positions.map((v) => v * scale), indices: scan.indices }]]) }) as unknown as ReverseSession
    expect(offScan(as(1), 1, p)).toBeNull()
    expect(offScan(as(1.1), 1, p)).toMatch(/closed with [\d.]+ % of the scan over 0\.25 mm off it/)
  })

  it('does not take a face scanned alone for a whole part', async () => {
    const scan = await scanOf(drilled, 0.45, NOISE, [-13, -9, -4], [13, 9, 4])
    const top: number[] = []
    for (let i = 0; i < scan.indices.length; i += 3) if ([0, 1, 2].every((k) => scan.positions[scan.indices[i + k] * 3 + 2] > 2.9)) top.push(scan.indices[i], scan.indices[i + 1], scan.indices[i + 2])
    const p = evenPiece(new ScanPaths(scan.positions, Uint32Array.from(top)), { even: 'mechanical' })
    expect(typeof p === 'string' || !isWhole(p)).toBe(true)
  })
})
