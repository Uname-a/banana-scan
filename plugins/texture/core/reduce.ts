// SPDX-License-Identifier: AGPL-3.0-only
// Reducing a baked part: refinement cut the textured surface fine enough for
// its steepest feature, and much of it — the texture's flats, its gentle
// slopes — needs far fewer triangles to stay within a small share of the
// texture's depth. meshoptimizer's simplifier (MIT, already the app's; edge
// collapses ordered by the quadric error metric of Garland and Heckbert,
// "Surface simplification using quadric error metrics", SIGGRAPH 1997) does
// the collapsing within an absolute error. Untextured vertices are locked,
// so the faces the texture did not touch keep every vertex they had, and
// open rims are locked as the simplifier's own border flag has it.
//
// The simplifier only keeps or drops vertices — it never moves one — so what
// is left of the part lies exactly where the bake put it.

import type { MeshoptSimplifier as Simplifier } from 'meshoptimizer/simplifier'

/** The tolerance as a share of the texture's depth when none is given. */
export const DEFAULT_TOLERANCE_SHARE = 0.05

/** meshoptimizer's vertex flag for "never collapse this one". */
const LOCKED = 1

let loading: Promise<typeof Simplifier> | null = null

/** The simplifier, loaded on first use with its WebAssembly. A failed load
 *  is not kept, so the next call tries again. */
function loadSimplifier(): Promise<typeof Simplifier> {
  loading ??= import('meshoptimizer/simplifier')
    .then(async ({ MeshoptSimplifier }) => {
      await MeshoptSimplifier.ready
      return MeshoptSimplifier
    })
    .catch((error: unknown) => {
      loading = null
      throw error
    })
  return loading
}

export interface ReduceReport {
  trianglesBefore: number
  triangles: number
  /** The tolerance asked for, mm, and the error the simplifier reports it
   *  reached, mm. */
  tolerance: number
  error: number
  /** Vertices locked. */
  locked: number
}

/**
 * The baked mesh reduced within `tolerance` mm, to no fewer than
 * `targetTriangles` (none: as few as the tolerance allows). `locked` holds
 * 1 for each vertex that must stay (the untextured ones). The vertices left
 * are renumbered in their old order; `kept` gives each one's old number.
 */
export async function reduceBaked(
  positions: Float32Array,
  indices: Uint32Array,
  locked: Uint8Array | null,
  options: { tolerance: number; targetTriangles?: number },
): Promise<{ positions: Float32Array; indices: Uint32Array; kept: Uint32Array; report: ReduceReport }> {
  if (!(options.tolerance > 0)) throw new Error('Give a tolerance above zero.')
  const simplifier = await loadSimplifier()
  const n = positions.length / 3
  const lock = new Uint8Array(n)
  let lockedCount = 0
  if (locked) {
    for (let v = 0; v < n; v++) {
      if (!locked[v]) continue
      lock[v] = LOCKED
      lockedCount++
    }
  }
  const target = Math.max(0, Math.floor(options.targetTriangles ?? 0)) * 3
  const [reduced, error] = simplifier.simplifyWithAttributes(
    indices, positions, 3, new Float32Array(0), 0, [], lock, Math.min(indices.length, target), options.tolerance,
    ['ErrorAbsolute', 'LockBorder'],
  )
  // The vertices still named, kept in their old order.
  const map = new Int32Array(n).fill(-1)
  for (let i = 0; i < reduced.length; i++) map[reduced[i]] = 0
  let count = 0
  for (let v = 0; v < n; v++) if (map[v] === 0) map[v] = count++
  const kept = new Uint32Array(count)
  const outPositions = new Float32Array(count * 3)
  for (let v = 0; v < n; v++) {
    const to = map[v]
    if (to < 0) continue
    kept[to] = v
    outPositions[to * 3] = positions[v * 3]
    outPositions[to * 3 + 1] = positions[v * 3 + 1]
    outPositions[to * 3 + 2] = positions[v * 3 + 2]
  }
  const outIndices = new Uint32Array(reduced.length)
  for (let i = 0; i < reduced.length; i++) outIndices[i] = map[reduced[i]]
  return {
    positions: outPositions,
    indices: outIndices,
    kept,
    report: { trianglesBefore: indices.length / 3, triangles: reduced.length / 3, tolerance: options.tolerance, error, locked: lockedCount },
  }
}
