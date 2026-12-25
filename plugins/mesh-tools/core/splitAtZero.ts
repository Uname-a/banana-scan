// SPDX-License-Identifier: AGPL-3.0-only
// The mesh's edges split where a value read at its vertices changes sign, so
// that the line it is zero along is made of the mesh's own edges: what
// Sharpen lays the new edge on and Split parts the mesh along. The surface
// stays: a new vertex lies on the edge it splits.

/** A crossing this near an end of its edge, as a share of it, is made by the
 *  vertex there, drawn along the edge to it: a new one so near would leave a
 *  sliver. */
const SNAP = 0.15

export interface SplitAtZero {
  /** The old vertices, then the new ones. */
  positions: Float32Array
  indices: Uint32Array
  /** 1 for each vertex the zero line runs through, new or old. */
  online: Uint8Array
  /** Old triangles cut. */
  cut: number
}

/** Split every edge `take`s whose ends have `value` on either side of zero.
 *  Asked of each edge the same way round, lower vertex first. */
export function splitAtZero(
  positions: Float32Array,
  indices: Uint32Array,
  vertexCount: number,
  value: Float64Array,
  take: (a: number, b: number) => boolean,
): SplitAtZero {
  const crosses = (a: number, b: number) => value[a] > 0 !== value[b] > 0 && Number.isFinite(value[a]) && Number.isFinite(value[b]) && (a < b ? take(a, b) : take(b, a))
  const old = new Uint8Array(vertexCount)
  const drawn = new Map<number, [number, number]>()
  const share = (a: number, b: number) => Math.abs(value[a]) / (Math.abs(value[a]) + Math.abs(value[b]))
  for (let t = 0; t < indices.length; t += 3) {
    for (let k = 0; k < 3; k++) {
      const a = indices[t + k]
      const b = indices[t + ((k + 1) % 3)]
      if (!crosses(a, b)) continue
      const at = share(a, b)
      if (at < SNAP) (old[a] = 1), drawn.set(a, [b, at])
      else if (at > 1 - SNAP) (old[b] = 1), drawn.set(b, [a, 1 - at])
    }
  }
  // A triangle with all three corners on the line would have no width once
  // they are put there: the one that stands furthest off it is let go.
  for (let t = 0; t < indices.length; t += 3) {
    const c = [indices[t], indices[t + 1], indices[t + 2]]
    if (!c.every((v) => old[v])) continue
    c.sort((p, q) => Math.abs(value[q]) - Math.abs(value[p]))
    old[c[0]] = 0
  }
  const extra: number[] = []
  const made = new Map<number, number>()
  const between = (a: number, b: number): number => {
    const [p, q] = a < b ? [a, b] : [b, a]
    const key = p * vertexCount + q
    const had = made.get(key)
    if (had !== undefined) return had
    const at = share(p, q)
    for (let k = 0; k < 3; k++) extra.push(positions[p * 3 + k] + at * (positions[q * 3 + k] - positions[p * 3 + k]))
    const id = vertexCount + extra.length / 3 - 1
    made.set(key, id)
    return id
  }
  const splits = (a: number, b: number) => !old[a] && !old[b] && crosses(a, b)
  const far = (a: number, b: number) => {
    const p = (v: number, k: number) => (v < vertexCount ? positions[v * 3 + k] : extra[(v - vertexCount) * 3 + k])
    return Math.hypot(p(a, 0) - p(b, 0), p(a, 1) - p(b, 1), p(a, 2) - p(b, 2))
  }
  const out: number[] = []
  let cut = 0
  for (let t = 0; t < indices.length; t += 3) {
    let a = indices[t], b = indices[t + 1], c = indices[t + 2]
    const m = [splits(a, b), splits(b, c), splits(c, a)]
    const n = m.filter(Boolean).length
    if (n === 0) {
      out.push(a, b, c)
      continue
    }
    cut++
    if (n === 1) {
      while (!m[0]) {
        m.push(m.shift()!)
        ;[a, b, c] = [b, c, a]
      }
      const ab = between(a, b)
      out.push(a, ab, c, ab, b, c)
      continue
    }
    // Two of its edges, the corner b between them on a side of its own.
    while (!(m[0] && m[1])) {
      m.push(m.shift()!)
      ;[a, b, c] = [b, c, a]
    }
    const ab = between(a, b)
    const bc = between(b, c)
    out.push(ab, b, bc)
    if (far(a, bc) <= far(ab, c)) out.push(a, ab, bc, a, bc, c)
    else out.push(a, ab, c, ab, bc, c)
  }
  const all = new Float32Array(vertexCount * 3 + extra.length)
  all.set(positions.subarray(0, vertexCount * 3))
  all.set(extra, vertexCount * 3)
  for (const [v, [to, by]] of drawn) {
    if (old[v]) for (let k = 0; k < 3; k++) all[v * 3 + k] += by * (positions[to * 3 + k] - positions[v * 3 + k])
  }
  const online = new Uint8Array(all.length / 3).fill(1)
  online.set(old)
  return { positions: all, indices: Uint32Array.from(out), online, cut }
}
