// SPDX-License-Identifier: AGPL-3.0-only
// Rounds told by the faces they lie between, not by edges: a full round over
// the top of a wall, and a round between two sets of faces.
//
// A full round is the kernel's round on both long edges of the top, at the
// radius whose two halves meet: the top closes up to nothing between them
// and the two are one (kernelRounds.ts fullWidth). The radius is read off
// the top's width and the lean of its sides, along the edge where it tapers.
//
// Between two sets the edges are found where a face of one meets a face of
// the other, at every build; a narrow face that keeps them apart — an old
// chamfer or round, a step's rim — is taken off first, its neighbours run on.

import type { Vec3 } from '../../../src/core/types'
import { add, cross, dot, len, normalize, scale, sub } from '../../../src/core/vec'
import type { ReKernel } from './kernel'
import { composeHistory } from './kernelMath'
import { isTrap } from './kernelOps'
import type { RawEdge, Shape, Tracked } from './kernelTypes'
import { largestSizeWhile } from './kernelShell'

/** Ends nearer than this are one corner. */
const MEET_MM = 1e-4
/** Chains of a face's outline break where it turns by more. */
const SMOOTH_COS = Math.cos((1 * Math.PI) / 180)
/** How long the largest radius that builds is looked for, when one fails. */
const LOOK_MS = 12_000

/** What names a face in a refusal, by its hash. */
type Named = (hash: number) => string
const r2 = (v: number) => Math.round(v * 100) / 100

const pointsOf = (e: RawEdge): Vec3[] => {
  const p = e.path ?? e.polyline
  return Array.from({ length: p.length / 3 }, (_, i) => [p[3 * i], p[3 * i + 1], p[3 * i + 2]] as Vec3)
}
/** An edge's middle, on it: a whole circle's `mid` is not. */
const middleOf = (e: RawEdge): Vec3 => {
  const p = pointsOf(e)
  return e.kind === 'line' ? e.mid : p[Math.floor(p.length / 2)]
}

/** The nearest point of a circular edge's circle — not of its chords. */
function onCircle(p: Vec3, e: RawEdge): Vec3 | null {
  const at = pointsOf(e)
  if (e.kind !== 'circle' || at.length < 4) return null
  const third = Math.floor(at.length / 3)
  const [a, b, c] = [at[0], at[third], at[2 * third]]
  const [u, v] = [sub(b, a), sub(c, a)]
  const n = cross(u, v)
  const nn = dot(n, n)
  if (nn < 1e-18) return null
  const centre = add(a, scale(add(scale(cross(v, n), -dot(u, u)), scale(cross(u, n), dot(v, v))), -1 / (2 * nn)))
  const out = sub(p, centre)
  const flat = normalize(sub(out, scale(n, dot(out, n) / nn)))
  return flat && add(centre, scale(flat, len(sub(a, centre))))
}
const meets = (a: RawEdge, b: RawEdge) => a.ends.some((p) => b.ends.some((q) => len(sub(p, q)) < MEET_MM))

/** The edges of a face in runs that go on smoothly, the longest first. */
function runsOf(edges: readonly RawEdge[]): RawEdge[][] {
  const left = new Set(edges)
  const runs: RawEdge[][] = []
  while (left.size > 0) {
    const run = [left.values().next().value!]
    left.delete(run[0])
    for (let i = 0; i < run.length; i++)
      for (const e of left) {
        const on = run[i].ends.some((p, a) => e.ends.some((q, b) => len(sub(p, q)) < MEET_MM && Math.abs(dot(run[i].endTangents[a], e.endTangents[b])) > SMOOTH_COS))
        if (on) {
          run.push(e)
          left.delete(e)
        }
      }
    runs.push(run)
  }
  const long = (r: RawEdge[]) => r.reduce((n, e) => n + e.length, 0)
  return runs.sort((a, b) => long(b) - long(a))
}

/** The nearest point of a run to a point. */
function nearest(p: Vec3, run: readonly Vec3[][]): Vec3 {
  let best: Vec3 = run[0][0]
  let far = Infinity
  for (const line of run)
    for (let i = 1; i < line.length; i++) {
      const d = sub(line[i], line[i - 1])
      const t = Math.min(1, Math.max(0, dot(sub(p, line[i - 1]), d) / (dot(d, d) || 1)))
      const q: Vec3 = [line[i - 1][0] + d[0] * t, line[i - 1][1] + d[1] * t, line[i - 1][2] + d[2] * t]
      const l = len(sub(p, q))
      if (l < far) {
        far = l
        best = q
      }
    }
  return best
}

/** The radius round each long edge of a wall's top for the two rounds to
 *  meet over it — or why there is none. */
function fullRadii(k: ReKernel, shape: Shape, all: readonly RawEdge[], top: number, named: Named): { hash: number; radius: number | [number, number] }[] {
  const own = all.filter((e) => e.faceHashes.includes(top))
  const runs = runsOf(own)
  const no = (why: string) => new Error(`No full round over ${named(top)}: ${why}.`)
  if (runs.length < 2) throw no('it has no two sides to run round from')
  const [a, b] = runs
  const sides = new Map(k.edgeSides(shape, [...a, ...b].map((e) => e.hash)).map((s, i) => [[...a, ...b][i].hash, s]))
  const [la, lb] = [a, b].map((r) => r.map(pointsOf))
  /** Half the turn from the top to the side, as the round takes it — read
   *  at the edge's middle, where the kernel gives the faces' normals. */
  const halves = new Map<number, number>()
  const half = (e: RawEdge, over: readonly Vec3[][]): number => {
    const had = halves.get(e.hash)
    if (had !== undefined) return had
    const m = middleOf(e)
    const across = normalize(sub(nearest(m, over), m)) ?? [0, 0, 0]
    const s = sides.get(e.hash)
    if (!s) throw no('a side of it has no face beyond')
    const [i, j] = s.faces[0] === top ? [0, 1] : [1, 0]
    if (dot(s.normals[j], across) > -1e-6) throw no(`${named(s.faces[j])} stands up from it, so it is no top there`)
    const t = Math.tan(Math.acos(Math.max(-1, Math.min(1, dot(s.normals[i], s.normals[j])))) / 2)
    halves.set(e.hash, t)
    return t
  }
  /** The other run's edge facing a point, for its lean. */
  const facing = (q: Vec3, run: readonly RawEdge[]) => run.reduce((m, e) => (len(sub(nearest(q, [pointsOf(e)]), q)) < len(sub(nearest(q, [pointsOf(m)]), q)) ? e : m))
  const out: { hash: number; radius: number | [number, number] }[] = []
  for (const [run, mine, other, lines] of [[a, la, b, lb], [b, lb, a, la]] as const)
    for (const e of run) {
      const at = (p: Vec3) => {
        const near = nearest(p, lines)
        const f = facing(near, other)
        const w = sub(onCircle(p, f) ?? near, p)
        if (len(w) < 1e-6) throw no('its two sides touch')
        return len(w) / (half(e, lines) + half(f, mine))
      }
      const pts = pointsOf(e)
      const middle = at(middleOf(e))
      // Read in from the ends, where the nearest of the other side lies past
      // its end on a top cut off askew.
      const inset = (i: number, j: number): Vec3 => [0, 1, 2].map((c) => pts[i][c] + (pts[j][c] - pts[i][c]) * 0.1) as Vec3
      const straight = e.kind === 'line'
      const [s, t] = straight ? [at(inset(0, pts.length - 1)), at(inset(pts.length - 1, 0))] : [at(pts[Math.floor(pts.length / 4)]), at(pts[Math.floor((3 * pts.length) / 4)])]
      if (Math.max(Math.abs(s - middle), Math.abs(t - middle)) < 1e-6 * middle + 1e-6) out.push({ hash: e.hash, radius: middle })
      else if (straight && Math.abs((s + t) / 2 - middle) < 1e-3 * middle) out.push({ hash: e.hash, radius: [s + (s - t) / 8, t + (t - s) / 8] })
      else if (!straight && Math.max(Math.abs(s - middle), Math.abs(t - middle)) < 1e-3 * middle) out.push({ hash: e.hash, radius: middle })
      // units-ok: build message, also the agent's answer
      else throw no(`its width does not run evenly, from ${r2(2 * s)} over ${r2(2 * middle)} to ${r2(2 * t)} mm`)
    }
  return out
}

/** The tops of walls each closed by one round from side to side. */
export function fullRound(k: ReKernel, shape: Shape, tops: readonly number[], named: Named): Tracked & { radii: number[]; rounded: RawEdge[] } {
  const all = k.edges(shape, 0.02)
  const radii = tops.flatMap((t) => fullRadii(k, shape, all, t, named))
  const sizes = radii.map((r) => (typeof r.radius === 'number' ? r.radius : Math.max(...r.radius)))
  const words = tops.map(named).join('; ')
  const scaled = (f: number) => radii.map((r) => ({ hash: r.hash, radius: typeof r.radius === 'number' ? r.radius * f : ([r.radius[0] * f, r.radius[1] * f] as [number, number]) }))
  const ask = (f: number): Tracked | null => {
    try {
      const made = k.filletRadii(shape, scaled(f))
      if (k.isClosedSolid(made.shape)) return made
      k.release(made.shape)
    } catch (e) {
      if (isTrap(e) || k.trapped !== null) throw e
    }
    return null
  }
  const made = ask(1)
  const most = Math.max(...sizes)
  if (!made) {
    const end = Date.now() + LOOK_MS
    const upTo = largestSizeWhile(1, (f) => {
      const m = ask(f)
      if (m) k.release(m.shape)
      return m !== null
    }, () => Date.now() < end).size
    const taper = radii.find((r): r is { hash: number; radius: [number, number] } => typeof r.radius !== 'number')
    // units-ok: build message, also the agent's answer
    if (taper && upTo > 0) throw new Error(`The full round over ${words} does not build: its top tapers, from ${r2(2 * taper.radius[0])} to ${r2(2 * taper.radius[1])} mm across, and the two rounds do not close over it. Its edges do round from R${r2(Math.floor(upTo * taper.radius[0] * 100) / 100)} to R${r2(Math.floor(upTo * taper.radius[1] * 100) / 100)} along them, a narrow flat left between: give each { edge, radius: [start, end] }.`)
    // units-ok: build message, also the agent's answer
    throw new Error(`The full round over ${words} does not build at R${r2(most)}. ${upTo > 0 ? `Its two edges round up to R${r2(Math.floor(upTo * most * 100) / 100)}, a flat left between them: give those edges that radius` : 'Neither of its edges takes a round: what else meets them stops it. Round before that is made, or draw the round in the profile'}.`)
  }
  // The top is gone, or the round is none.
  const area = new Map(k.faces(made.shape).map((f) => [f.hash, f]))
  for (const t of tops)
    for (const h of made.history.get(t) ?? (area.has(t) ? [t] : [])) {
      const f = area.get(h)
      if (f && f.kind === 'plane' && f.area > 1e-3) {
        k.release(made.shape)
        throw new Error(`The full round over ${named(t)} leaves some of it flat: its sides do not run alongside one another all the way.`)
      }
    }
  return { ...made, radii: sizes, rounded: all.filter((e) => radii.some((r) => r.hash === e.hash)) }
}

/** A round between two sets of faces, wherever one of each meet. */
export function roundBetween(k: ReKernel, shape: Shape, sets: readonly [readonly number[], readonly number[]], radius: number, named: Named, without: (shape: Shape, faces: readonly number[]) => Tracked): Tracked & { rounded: RawEdge[]; taken: number[] } {
  const [a, b] = sets.map((s) => new Set(s))
  const all = k.edges(shape, 0.02)
  const joins = (e: RawEdge, x: ReadonlySet<number>, y: ReadonlySet<number>) => e.faceHashes.some((h) => x.has(h)) && e.faceHashes.some((h) => y.has(h))
  /** Faces of neither set lying along both, narrower than the round. */
  const between = new Map<number, number>()
  for (const f of new Set(all.flatMap((e) => e.faceHashes))) {
    if (a.has(f) || b.has(f)) continue
    const own = all.filter((e) => e.faceHashes.includes(f))
    const [ea, eb] = [a, b].map((x) => own.filter((e) => e.faceHashes.some((h) => x.has(h))))
    for (const e of ea)
      for (const g of eb) {
        // Alongside one another: a face past the end of both meets each too.
        if (meets(e, g) || (e.kind === g.kind && Math.abs(dot(e.dir, g.dir)) < 0.9)) continue
        const wide = len(sub(nearest(middleOf(e), [pointsOf(g)]), middleOf(e)))
        between.set(f, Math.min(wide, between.get(f) ?? Infinity))
      }
  }
  const tooWide = [...between].filter(([, w]) => w > 3 * radius).map(([f]) => f)
  const narrow = [...between.keys()].filter((f) => !tooWide.includes(f))
  const straight = all.filter((e) => joins(e, a, b))
  if (straight.length === 0 && narrow.length === 0) throw new Error(tooWide.length > 0 ? `Between the two sets lies ${tooWide.map(named).join('; ')}, wider than the round: give it to one of them.` : 'No face of the one set meets a face of the other: there is no edge between them to round.')
  let base: Tracked | null = null
  let [fa, fb] = [a, b]
  let edges = straight
  if (narrow.length > 0) {
    try {
      base = without(shape, narrow)
    } catch (e) {
      if (isTrap(e) || k.trapped !== null) throw e
      throw new Error(`Between the two sets lies ${narrow.map(named).join('; ')}, which does not come off for the round to run there: the faces beside it do not run on to one another.`)
    }
    const stands = new Set(k.faceHashes(base.shape))
    const now = (s: ReadonlySet<number>) => new Set([...s].flatMap((h) => base!.history.get(h) ?? (stands.has(h) ? [h] : [])))
    ;[fa, fb] = [now(a), now(b)]
    edges = k.edges(base.shape, 0.02).filter((e) => joins(e, fa, fb))
  }
  const from = base?.shape ?? shape
  const hashes = edges.map((e) => e.hash)
  try {
    if (hashes.length === 0) throw new Error('With what lay between them taken off, the two sets do not meet.')
    let why = ''
    const ask = (r: number): Tracked | null => {
      try {
        const m = k.filletTracked(from, hashes, r)
        if (k.isClosedSolid(m.shape)) return m
        k.release(m.shape)
      } catch (e) {
        if (isTrap(e) || k.trapped !== null) throw e
        why ||= e instanceof Error ? e.message : ''
      }
      return null
    }
    const made = ask(radius)
    if (!made) {
      const end = Date.now() + LOOK_MS
      const upTo = largestSizeWhile(radius, (r) => {
        const m = ask(r)
        if (m) k.release(m.shape)
        return m !== null
      }, () => Date.now() < end).size
      const short = edges.filter((e) => e.length < radius).sort((x, y) => x.length - y.length)[0]
      // units-ok: build message, also the agent's answer
      const step = short ? ` The shortest of its ${edges.length} edges is ${r2(short.length)} mm, at (${short.mid.map(r2).join(', ')}): a step that small stops a round as a rule — move one face level with the other first (moveFace), or split no step there.` : ''
      // units-ok: build message, also the agent's answer
      throw new Error(`The round of R${r2(radius)} between the two sets does not build along their ${edges.length} edge${edges.length === 1 ? '' : 's'}. ${upTo > 0 ? `The largest that does is R${r2(Math.floor(upTo * 100) / 100)}.` : 'No smaller one does either.'}${step}`)
    }
    return { shape: made.shape, history: base ? composeHistory(base.history, made.history) : made.history, rounded: edges, taken: narrow }
  } finally {
    if (base) k.release(base.shape)
  }
}
