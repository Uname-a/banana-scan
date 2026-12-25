// SPDX-License-Identifier: AGPL-3.0-only
// Whether the parts of a region say what was found for the whole of it. A
// least squares always answers, and its standard error tells only how far the
// points scatter: two walls that lean by 0° and 1° come out as one lean of
// half a degree, told to a hundredth, and no wall leans so. So the region is
// parted — a turned one along its axis and round it, a pulled one wall by
// wall — and each part asked for its own answer, one step of the same least
// squares from the one found. What they stand apart by, beyond what their
// scatter allows, is the error the line has.

import { solveCells, type Folded, type RegionPoints } from './profileCells'

const DEG = Math.PI / 180
const SECTORS = 8
/** A part of fewer points is not asked. */
const LEAST = 40
/** A turn less than this is parted round the axis too: there a shape that is
 *  nearly round, an oval, has another axis on each side. All round, its
 *  sides cancel and the axis is the middle one. */
const WHOLE_TURN_DEG = 270

/** Walls whose own leans gain less than this over the shared one, against
 *  the scatter, only scatter. */
const WALLS_APART = 2
/** The same for a turned region. A strip of another surface that lies within
 *  the scatter comes to some four and does not move the axis; two bores a
 *  tenth of a millimetre aside of each other come to six. */
const TURNED_APART = 5

/** How the parts of a region stand to the whole's answer. */
export interface Apart {
  /** How many times the scatter's own error the parts are apart, 1 at the
   *  least. */
  factor: number
  /** How far their own lines stand off the whole's, root mean square, less
   *  what their scatter explains: degrees, and mm in the region's middle.
   *  Nothing where they only scatter. */
  deg: number
  mm: number
}

interface Part {
  n: number
  step: number[]
  cov: number[][]
  gain: number
  rank: number
}

/** Each part's own answer. `part`: every point's part, or −1. */
function byPart(f: Folded, cell: number, part: Int32Array, count: number): Part[] {
  const sizes = new Int32Array(count + 1)
  for (const p of part) if (p >= 0) sizes[p + 1]++
  for (let p = 0; p < count; p++) sizes[p + 1] += sizes[p]
  const next = sizes.slice()
  const order = new Int32Array(sizes[count])
  part.forEach((p, i) => {
    if (p >= 0) order[next[p]++] = i
  })
  const out: Part[] = []
  for (let p = 0; p < count; p++) {
    const own = order.subarray(sizes[p], sizes[p + 1])
    const n = own.length
    if (n < LEAST) continue
    const pick = (a: Float64Array, k = 1) => {
      const b = new Float64Array(n * k)
      for (let i = 0; i < n; i++) for (let j = 0; j < k; j++) b[i * k + j] = a[own[i] * k + j]
      return b
    }
    const { step, cov, gain, rank } = solveCells(
      { x: pick(f.x), y: pick(f.y), nx: pick(f.nx), ny: pick(f.ny), dx: pick(f.dx, f.k), dy: pick(f.dy, f.k), k: f.k },
      cell,
      new Uint8Array(n).fill(1),
    )
    out.push({ n, step, cov, gain, rank })
  }
  return out
}

/** The points used parted into `k` of a size by a value. */
function parted(v: Float64Array, use: Uint8Array, k: number): Int32Array {
  const list = v.filter((_, i) => use[i]).sort()
  const cuts = Array.from({ length: k - 1 }, (_, j) => list[Math.floor(((j + 1) * list.length) / k)])
  return Int32Array.from(v, (x, i) => (use[i] ? cuts.filter((c) => x >= c).length : -1))
}

/** What the parts gain by answers of their own over the one they share, to
 *  each unknown they have more, as a standard deviation against the scatter:
 *  about 1 where they agree. */
function factorOf(parts: readonly Part[], unknowns: number, scatter: number): number {
  let gain = 0
  let rank = -unknowns
  for (const p of parts) {
    gain += p.gain
    rank += p.rank
  }
  return rank > 0 ? Math.max(1, Math.sqrt(gain / rank) / scatter) : 1
}

/** The root mean square of what the parts are off by, less what they may be
 *  by scatter: `off` and `error` squared, NaN for a part that is not told. */
function beyond(parts: readonly Part[], square: (p: Part) => { off: number; error: number }): number {
  let [w, s] = [0, 0]
  for (const p of parts) {
    const { off, error } = square(p)
    if (!Number.isFinite(off) || !Number.isFinite(error)) continue
    w += p.n
    s += p.n * (off - error)
  }
  return w > 0 ? Math.sqrt(Math.max(0, s / w)) : 0
}

/** The parts of a turned region: its halves and thirds along the axis, and
 *  its two sides. The unknowns are the axis put aside by the first two and
 *  tipped by the other two over the region's size, all in mm. */
export function turnedApart(r: RegionPoints, f: Folded, phi: Float64Array, use: Uint8Array, cell: number, scatter: number, turnDeg: number): Apart {
  const ways: [Int32Array, number][] = [
    [parted(f.y, use, 2), 2],
    [parted(f.y, use, 3), 3],
  ]
  if (turnDeg < WHOLE_TURN_DEG) {
    let [x, y] = [0, 0]
    for (let i = 0; i < r.n; i++) {
      if (!use[i]) continue
      x += Math.cos(phi[i])
      y += Math.sin(phi[i])
    }
    const mid = Math.atan2(y, x)
    ways.push([parted(phi.map((a) => Math.atan2(Math.sin(a - mid), Math.cos(a - mid))), use, 2), 2])
  }
  const all: Apart = { factor: 1, deg: 0, mm: 0 }
  const square = scatter * scatter
  for (const [part, count] of ways) {
    const parts = byPart(f, cell, part, count)
    const factor = factorOf(parts, 4, scatter)
    all.factor = Math.max(all.factor, factor)
    if (factor < TURNED_APART) continue
    all.deg = Math.max(all.deg, beyond(parts, ({ step: [, , c, d], cov }) => ({ off: c * c + d * d, error: square * (cov[2][2] + cov[3][3]) })) / r.size / DEG)
    all.mm = Math.max(all.mm, beyond(parts, ({ step: [a, b], cov }) => ({ off: a * a + b * b, error: square * (cov[0][0] + cov[1][1]) })))
  }
  return all
}

/** The parts of a pulled region: each wall, and the lower and the upper half
 *  of each. A wall alone does not tell which way it is pulled, so each is
 *  asked for its lean along the way found. `h`: every point's height along
 *  it. */
export function pulledApart(r: RegionPoints, f: Folded, h: Float64Array, use: Uint8Array, cell: number, scatter: number): Apart {
  const { wall, count } = wallsOf(r, f, use, cell)
  const lean: Folded = { ...f, k: 1, dx: h.map((v, i) => (f.nx[i] * v) / r.size), dy: h.map((v, i) => (f.ny[i] * v) / r.size) }
  const upper = parted(h, use, 2)
  const all: Apart = { factor: 1, deg: 0, mm: 0 }
  const ways: [Int32Array, number][] = [
    [wall, count],
    [wall.map((w, i) => (w < 0 ? -1 : w * 2 + upper[i])), count * 2],
  ]
  for (const [part, many] of ways) {
    const parts = byPart(lean, cell, part, many)
    // One lean and the two ways the direction can be tipped are shared.
    const factor = factorOf(parts, 3, scatter)
    all.factor = Math.max(all.factor, factor)
    if (factor < WALLS_APART) continue
    all.deg = Math.max(all.deg, beyond(parts, ({ step, cov }) => ({ off: step[0] ** 2, error: scatter * scatter * cov[0][0] })) / r.size / DEG)
  }
  return all
}

/** The outline's walls: its cells joined with the neighbours that face the
 *  same way, to an eighth of a turn. */
function wallsOf(r: RegionPoints, f: Folded, use: Uint8Array, cell: number): { wall: Int32Array; count: number } {
  const ids = new Map<number, number>()
  const cells: [x: number, y: number, facing: number][] = []
  const keyOf = (x: number, y: number, facing: number) => ((x + 1e4) * 2e4 + y + 1e4) * SECTORS + facing
  const of = new Int32Array(r.n).fill(-1)
  for (let i = 0; i < r.n; i++) {
    if (!use[i] || (f.nx[i] === 0 && f.ny[i] === 0)) continue
    const facing = Math.floor(((Math.atan2(f.ny[i], f.nx[i]) + Math.PI) / (2 * Math.PI)) * SECTORS) % SECTORS
    const [x, y] = [Math.floor(f.x[i] / cell), Math.floor(f.y[i] / cell)]
    const key = keyOf(x, y, facing)
    let c = ids.get(key)
    if (c === undefined) {
      ids.set(key, (c = ids.size))
      cells.push([x, y, facing])
    }
    of[i] = c
  }
  const wall = new Int32Array(cells.length).fill(-1)
  let count = 0
  for (let c = 0; c < cells.length; c++) {
    if (wall[c] >= 0) continue
    wall[c] = count
    const queue = [c]
    while (queue.length > 0) {
      const [x, y, facing] = cells[queue.pop()!]
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          const o = ids.get(keyOf(x + dx, y + dy, facing))
          if (o === undefined || wall[o] >= 0) continue
          wall[o] = count
          queue.push(o)
        }
      }
    }
    count++
  }
  return { wall: of.map((c) => (c < 0 ? -1 : wall[c])), count }
}

/** Facings within this of one another are one. */
const FACING_DEG = 6
/** A facing with less of the points than this does not count. */
const FACING_SHARE = 0.03

/** Whether the walls face only three ways or fewer: any three leans at all
 *  are met by some direction with one lean, so nothing in the region says
 *  whether the walls lean alike. */
export function unchecked(f: Folded, use: Uint8Array): boolean {
  const turn = 360 / FACING_DEG
  const at = new Float64Array(turn)
  let n = 0
  for (let i = 0; i < f.nx.length; i++) {
    if (!use[i] || (f.nx[i] === 0 && f.ny[i] === 0)) continue
    n++
    at[Math.floor(((Math.atan2(f.ny[i], f.nx[i]) + Math.PI) / (2 * Math.PI)) * turn) % turn]++
  }
  // Told where most lie, with what is beside it, and those let go.
  for (let ways = 0; ways <= 3; ways++) {
    let top = 0
    const round = (b: number) => at[b] + at[(b + 1) % turn] + at[(b + turn - 1) % turn]
    for (let b = 1; b < turn; b++) if (round(b) > round(top)) top = b
    if (round(top) < FACING_SHARE * n) return true
    at[top] = at[(top + 1) % turn] = at[(top + turn - 1) % turn] = 0
  }
  return false
}
