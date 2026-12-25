// SPDX-License-Identifier: AGPL-3.0-only
// The sharp edges an even layout (evenLayout.ts) keeps as sides. On a scan
// they are the creases Suggest creases finds, but for those on the flat
// pieces its holes were closed with, which are nobody's edges; a mesh
// without noise — a part's own export — has them on its triangles' edges,
// and is read there, to the last corner.

import { ScanPaths } from '../../../src/core/geometry/scanPath'
import type { Vec3 } from '../../../src/core/types'
import { CoarseMesh } from './coarseMesh'
import { type EvenLayout, evenLayout } from './evenLayout'
import { MIN_CREASE_DEG } from './networkAuto'
import { suggestCreases } from './networkCreases'
import { type EvenlyLaid, OF_FILL, type RegionMesh } from './regionMesh'
import { at3, dist } from './regionTube'
import { checkTime } from './timeLimit'

/** A mesh half of whose edges turn less than this is without noise, deg. */
const CLEAN_DEG = 0.25
/** A run of sharp edges with a loose end and shorter than this many of the
 *  mesh's edges is let go. */
const CHIP_EDGES = 6
/** A crease is read from this many edges off either end: nearer, the runs
 *  that meet there lean into each other. */
const END_EDGES = 3
/** A run turns a corner where it turns by more than this over so many edges
 *  either way, deg. */
const CORNER_DEG = 40
const CORNER_EDGES = 3
/** A crease that leaps farther than this many edges, across a hole of the
 *  scan, is one either side of it. */
const LEAP_EDGES = 8
/** The share of a crease that may lie on a closed hole. */
const FILL_SHARE = 0.5

/** The layout a feature keeps by its kind alone, made again from the scan. */
export function evenlyLaid(m: RegionMesh, laid: EvenlyLaid): EvenLayout | string {
  return evenLayout(m, { ...(laid.patches !== undefined ? { patches: laid.patches } : {}), ...(laid.even === 'mechanical' ? { folds: evenFolds(m) } : {}) })
}

/** The sharp edges of a closed mesh, each a run of points on it; two that
 *  meet end in the same point. */
export function evenFolds(m: RegionMesh, minDeg = MIN_CREASE_DEG): Vec3[][] {
  const runs = isClean(m) ? ownEdges(m, minDeg) : creases(m, minDeg)
  return runs.flatMap((r) => cornered(r, m.edge))
}

/** A run cut where it turns a corner, so that one stays there. */
function cornered(p: Vec3[], edge: number): Vec3[][] {
  const at = [0]
  for (let i = 1; i < p.length; i++) at.push(at[i - 1] + dist(p[i], p[i - 1]))
  const w = CORNER_EDGES * edge
  const turn = p.map((q, i) => {
    let j = i
    let k = i
    while (j > 0 && at[i] - at[j] < w) j--
    while (k + 1 < p.length && at[k] - at[i] < w) k++
    const [a, b] = [dist(q, p[j]), dist(p[k], q)]
    if (at[i] - at[j] < w / 2 || at[k] - at[i] < w / 2 || !(a > 0) || !(b > 0)) return 0
    const cos = [0, 1, 2].reduce((s, c) => s + (q[c] - p[j][c]) * (p[k][c] - q[c]), 0) / (a * b)
    return (Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI
  })
  const out: Vec3[][] = []
  let from = 0
  for (let i = 1; i + 1 < p.length; i++) {
    if (turn[i] < CORNER_DEG || at[i] - at[from] < w) continue
    // The sharpest within reach of it.
    let top = true
    for (let j = i - 1; j >= 0 && at[i] - at[j] <= w && top; j--) if (turn[j] > turn[i]) top = false
    for (let k = i + 1; k < p.length && at[k] - at[i] <= w && top; k++) if (turn[k] > turn[i]) top = false
    if (!top) continue
    out.push(p.slice(from, i + 1))
    from = i
  }
  out.push(p.slice(from))
  return out
}

/** The angle across each half-edge, deg. */
function turns(c: CoarseMesh): Float32Array {
  const n = new Float64Array(c.half)
  for (let f = 0; f * 3 < c.half; f++) {
    const x = c.cross(f)
    const l = Math.hypot(...x)
    for (let k = 0; k < 3; k++) n[f * 3 + k] = l > 0 ? x[k] / l : 0
  }
  const out = new Float32Array(c.half)
  for (let h = 0; h < c.half; h++) {
    const a = 3 * Math.floor(h / 3)
    const b = 3 * Math.floor(c.twin[h] / 3)
    const d = n[a] * n[b] + n[a + 1] * n[b + 1] + n[a + 2] * n[b + 2]
    out[h] = (Math.acos(Math.max(-1, Math.min(1, d))) * 180) / Math.PI
  }
  return out
}

function isClean(m: RegionMesh): boolean {
  const t = turns(new CoarseMesh(m.positions, m.indices)).filter((_, h) => m.of[Math.floor(h / 3)] !== OF_FILL)
  t.sort()
  return t.length > 0 && t[t.length >> 1] < CLEAN_DEG
}

/** The triangles' own edges that turn sharply, run end to end. */
function ownEdges(m: RegionMesh, minDeg: number): Vec3[][] {
  const c = new CoarseMesh(m.positions, m.indices)
  const t = turns(c)
  const sharp = (h: number) => t[h] >= minDeg
  const at = new Map<number, number[]>()
  for (let h = 0; h < c.half; h++) if (sharp(h)) at.set(c.vert[h], [...(at.get(c.vert[h]) ?? []), h])
  const used = new Set<number>()
  const runs: Vec3[][] = []
  const walk = (h: number) => {
    const run = [c.vert[h]]
    for (;;) {
      used.add(h).add(c.twin[h])
      const v = c.to(h)
      run.push(v)
      const on = at.get(v)!
      if (on.length !== 2 || v === run[0]) break
      const go = on.find((x) => !used.has(x))
      if (go === undefined) break
      h = go
    }
    const loose = at.get(run[0])!.length === 1 || at.get(run[run.length - 1])!.length === 1
    const p = run.map((v) => at3(m.positions, v))
    const length = p.reduce((s, q, i) => (i > 0 ? s + dist(q, p[i - 1]) : 0), 0)
    if (!loose || length >= CHIP_EDGES * m.edge) runs.push(p)
  }
  checkTime()
  for (const list of at.values()) if (list.length !== 2) for (const h of list) if (!used.has(h)) walk(h)
  // Rings nothing meets.
  for (const list of at.values()) for (const h of list) if (!used.has(h)) walk(h)
  return runs
}

/** The creases Suggest creases finds. */
function creases(m: RegionMesh, minDeg: number): Vec3[][] {
  const scan = new ScanPaths(m.positions, m.indices)
  const found = suggestCreases(scan)
  const nodes = new Map(found.nodes.map((n) => [n.id, n.at]))
  const out: Vec3[][] = []
  for (const c of found.curves) {
    if (c.angle < minDeg) continue
    const p = Array.from({ length: c.points.length / 3 }, (_, i) => at3(c.points, i))
    let filled = 0
    for (const q of p) if (m.of[scan.closest(q)?.triangle ?? 0] === OF_FILL) filled++
    if (filled > FILL_SHARE * p.length) continue
    const [a, b] = [nodes.get(c.from)!, nodes.get(c.to)!]
    const near = END_EDGES * m.edge
    const run = [a, ...p.filter((q) => dist(q, a) > near && dist(q, b) > near), b]
    let from = 0
    for (let i = 1; i <= run.length; i++) {
      if (i < run.length && dist(run[i], run[i - 1]) <= LEAP_EDGES * m.edge) continue
      if (i - from > 1) out.push(run.slice(from, i))
      from = i
    }
  }
  return out
}
