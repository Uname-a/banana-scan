// SPDX-License-Identifier: AGPL-3.0-only
// Fixtures for the reference beside the part: a bracket no turn takes onto
// itself, a scan of it cut as finely as a scan is, with noise along its
// normals, and the undo history moving the worker's scan as the page's does
// (app/useProjectHistory).

import { subdivideForMap } from '../src/core/deviation/onReference'
import { identityRigid, rigidApply, rigidApplyToPoints, rigidCompose, rigidInvert, type Rigid } from '../src/core/deviation/rigid'
import type { AppSession } from '../src/app/session'
import { scanMoved } from '../src/app/scanEvents'
import { configureHistory } from '../src/state/historyStore'
import { useStore } from '../src/state/store'
import { mulberry32 } from '../src/core/fit/ransac'
import { gaussian } from './helpers'
import { soupOf } from './commandKit'

/** An L in plan, 60 by 40, and 12 high. */
export const OUTLINE: [number, number][] = [[0, 0], [60, 0], [60, 14], [18, 14], [18, 40], [0, 40]]
export const TOP = 12

/** The bracket as a mesh of few triangles; `taller` raises its top, mm. */
export function bracketMesh(taller = 0): { positions: Float32Array; indices: Uint32Array } {
  const n = OUTLINE.length
  const pos: number[] = []
  const idx: number[] = []
  for (const z of [0, TOP + taller]) for (const [x, y] of OUTLINE) pos.push(x, y, z)
  // The L as a fan about its inner corner.
  for (const [a, b, c] of [[3, 4, 5], [3, 5, 0], [3, 0, 1], [3, 1, 2]]) idx.push(a, c, b, n + a, n + b, n + c)
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n
    idx.push(i, j, n + j, i, n + j, n + i)
  }
  return { positions: Float32Array.from(pos), indices: Uint32Array.from(idx) }
}

/** A scan of it: cut to `spacing`, moved by `pose`, `noise` mm (one sigma)
 *  along the normals. As a triangle soup. */
export function scanOf(mesh: { positions: Float32Array; indices: Uint32Array }, pose: Rigid, noise = 0.02, spacing = 1): Float32Array {
  const cut = subdivideForMap(mesh.positions, mesh.indices, null, spacing)
  const rand = mulberry32(7)
  // One reading a place: the faces meeting at an edge share it.
  const off = new Map<string, number>()
  const positions = cut.positions.slice()
  const p = cut.positions
  for (let v = 0; v < p.length; v += 3) {
    const key = [p[v], p[v + 1], p[v + 2]].map((c) => c.toFixed(4)).join()
    if (!off.has(key)) off.set(key, gaussian(rand) * noise)
  }
  // Along the first normal met there, so the faces stay joined.
  const way = new Map<string, number[]>()
  for (let v = 0; v < p.length; v += 3) {
    const key = [p[v], p[v + 1], p[v + 2]].map((c) => c.toFixed(4)).join()
    if (!way.has(key)) way.set(key, [cut.normals[v], cut.normals[v + 1], cut.normals[v + 2]])
    for (let k = 0; k < 3; k++) positions[v + k] += way.get(key)![k] * off.get(key)!
  }
  rigidApplyToPoints(pose, positions)
  return soupOf({ positions, indices: cut.indices })
}

/** How far two poses set the bracket's corners apart at most, mm. */
export function apart(a: Rigid, b: Rigid): number {
  const p = new Float64Array(3)
  const q = new Float64Array(3)
  return Math.max(...OUTLINE.flatMap(([x, y]) => [0, TOP].map((z) => {
    rigidApply(a, x, y, z, p)
    rigidApply(b, x, y, z, q)
    return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2])
  })))
}

/** The history's own part of the page: a step across an alignment moves the
 *  worker's scan, and the map lost with it is measured again. */
export function historyMovesScan(session: AppSession): () => void {
  return configureHistory({
    runRestore: (job) => session.imports.run(job),
    beforeRestore: async (patch) => {
      const from = useStore.getState().appliedAlignment
      if (!patch.measure || patch.measure.appliedAlignment === from) return
      const by = rigidCompose(patch.measure.appliedAlignment ?? identityRigid(), rigidInvert(from ?? identityRigid()))
      await session.clientRef.current!.transform(by)
      scanMoved(by)
    },
    afterRestore: async (patch, previous) => {
      if (patch.measure && patch.measure.appliedAlignment !== previous.measure.appliedAlignment) await session.deviation.runDeviation()
    },
  })
}
