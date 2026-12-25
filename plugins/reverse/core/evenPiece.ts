// SPDX-License-Identifier: AGPL-3.0-only
// The piece of a scan an even layout is over (evenLayout.ts): its largest,
// closed, with the pieces that close with it.

import type { ScanPaths } from '../../../src/core/geometry/scanPath'
import type { Vec3 } from '../../../src/core/types'
import { type EvenlyLaid, type NetworkRegion, OF_FILL, type RegionMesh, regionMesh, triangleArea } from './regionMesh'

/** An even layout stands in for the creases' own on a scan no more of whose
 *  closed surface than this had to be closed over: a face scanned alone is
 *  a sheet, not a part with one side missing. */
export const OPEN_SHARE = 0.4

const r4 = (v: number) => Math.round(v * 1e4) / 1e4

/** The scan's largest piece as an even layout takes it. */
export interface EvenPiece {
  region: NetworkRegion
  mesh: RegionMesh
  /** The share of the scan's area in pieces that did not close with it. */
  left: number
  /** The share of the closed surface that closes the scan's holes. */
  filled: number
}

/** The largest piece of the scan closed, or why it cannot be. */
export function evenPiece(scan: ScanPaths, laid: EvenlyLaid): EvenPiece | string {
  const { indices, positions } = scan
  const parent = new Int32Array(positions.length / 3).map((_, i) => i)
  const root = (i: number) => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]]
    return i
  }
  for (let i = 0; i < indices.length; i += 3) {
    const a = root(indices[i])
    parent[root(indices[i + 1])] = a
    parent[root(indices[i + 2])] = a
  }
  const size = new Map<number, number>()
  const first = new Map<number, number>()
  for (let i = 0; i < indices.length; i += 3) {
    const a = root(indices[i])
    size.set(a, (size.get(a) ?? 0) + 1)
    if (!first.has(a)) first.set(a, i)
  }
  if (size.size === 0) return 'The scan has no triangles.'
  const [own] = [...size].reduce((a, b) => (b[1] > a[1] ? b : a))
  const at = first.get(own)!
  const seed = [0, 1, 2].map((c) => r4((positions[indices[at] * 3 + c] + positions[indices[at + 1] * 3 + c] + positions[indices[at + 2] * 3 + c]) / 3)) as Vec3
  const region: NetworkRegion = { seed, planes: [], sink: 0, laid }
  const mesh = regionMesh(scan, region)
  if (typeof mesh === 'string') return mesh
  return { region, mesh, left: leftOf(mesh, scan), filled: filledOf(mesh) }
}

/** How much of a closed scan's surface closes its holes, as a share. */
export function filledOf(m: RegionMesh): number {
  let all = 0
  let filled = 0
  for (let t = 0; t < m.indices.length / 3; t++) {
    const a = triangleArea(m.positions, m.indices[t * 3], m.indices[t * 3 + 1], m.indices[t * 3 + 2])
    all += a
    if (m.of[t] === OF_FILL) filled += a
  }
  return all > 0 ? filled / all : 0
}

/** The share of the scan's area that is not in the closed mesh made of it. */
export function leftOf(m: RegionMesh, scan: { positions: ArrayLike<number>; indices: ArrayLike<number> }): number {
  let all = 0
  let kept = 0
  for (let t = 0; t < scan.indices.length / 3; t++) all += triangleArea(scan.positions, scan.indices[t * 3], scan.indices[t * 3 + 1], scan.indices[t * 3 + 2])
  for (let t = 0; t < m.indices.length / 3; t++) if (m.of[t] !== OF_FILL) kept += triangleArea(m.positions, m.indices[t * 3], m.indices[t * 3 + 1], m.indices[t * 3 + 2])
  return all > 0 ? Math.max(0, 1 - kept / all) : 0
}

/** Whether an even layout may stand in for one by creases that did not
 *  close: the scan is of a whole part. */
export const isWhole = (p: EvenPiece): boolean => p.filled <= OPEN_SHARE
