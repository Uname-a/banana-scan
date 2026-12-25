// SPDX-License-Identifier: AGPL-3.0-only
// STL to CAD's benchmark on real exported parts — not a test, so no limit on
// any figure: whether each comes back as a solid, how it was built, its
// volume and the time, and where the STEP file the mesh was exported from
// lies beside it (part.stl, part.step), how much of the mesh's area is on the
// surface the part truly has there.
//
//   npx vite-node plugins/stl2cad/scripts/bench-parts.ts -- [--out folder] [--list] [--faces-only] [--tolerance mm] part.stl | folder/ …
//
// A triangle's true face is the one nearest its middle among those facing the
// way it does. It is right when the face found has the same kind and the same
// figures: a radius, a tube, within 0.01 mm, an angle or a direction within
// 0.05°, and the true face's surface passes within 0.01 mm of its corners.
// --list prints every face found, --out keeps the STEP files built.

import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { weldTriangleSoup } from '../../../src/core/geometry/weld'
import { parseSTL } from '../../../src/core/parsers/stl'
import { faceCounts, findFaces, type FaceFinding } from '../core/faces'
import { closeOpenings } from '../core/openings'
import { buildSolid } from '../core/solid'
import { checkedStep, type StepKernel } from '../core/stepBack'
import type { Surface } from '../core/surfaces'

type V = { x: number; y: number; z: number }
interface Data {
  kind: string
  normal?: V
  axis?: V
  location?: V
  radius?: number
  refRadius?: number
  semiAngle?: number
  majorRadius?: number
  minorRadius?: number
}
type Kernel = StepKernel & { surfaceData(face: number): Data; releaseAll(): void }

const args = process.argv.slice(2).filter((a) => a !== '--')
const flag = (name: string) => {
  const at = args.indexOf(name)
  if (at >= 0) args.splice(at, 1)
  return at >= 0
}
const list = flag('--list')
const facesOnly = flag('--faces-only')
const option = (name: string): string | null => {
  const at = args.indexOf(name)
  return at >= 0 ? args.splice(at, 2)[1] : null
}
const out = option('--out')
const within = option('--tolerance')
const sewn = flag('--sewn')
if (out) mkdirSync(out, { recursive: true })

const files = args.flatMap((a) => (statSync(a).isDirectory() ? readdirSync(a).filter((f) => /\.stl$/i.test(f)).map((f) => join(a, f)) : [a]))

const words = (s: Surface): string => {
  switch (s.kind) {
    case 'cylinder':
      return `r ${s.cylinder.r.toFixed(4)}`
    case 'sphere':
      return `r ${s.sphere.r.toFixed(4)}`
    case 'torus':
      return `R ${s.torus.R.toFixed(4)} r ${s.torus.r.toFixed(4)}`
    case 'cone':
      return `half ${((s.cone.half * 180) / Math.PI).toFixed(3)}`
    default:
      return ''
  }
}

const RADIUS = 0.01
const TURN = Math.sin((0.05 * Math.PI) / 180)

/** Whether the surface found is the true face's. */
function same(s: Surface, d: Data): boolean {
  const across = (a: V, x: number, y: number, z: number) => Math.hypot(a.y * z - a.z * y, a.z * x - a.x * z, a.x * y - a.y * x) < TURN
  const near = (a: number | undefined, b: number) => a !== undefined && Math.abs(a - b) < RADIUS
  if (s.kind === 'plane') return d.kind === 'plane' && across(d.normal!, s.plane.nx, s.plane.ny, s.plane.nz)
  if (s.kind === 'cylinder') return d.kind === 'cylinder' && near(d.radius, s.cylinder.r) && across(d.axis!, s.cylinder.ax, s.cylinder.ay, s.cylinder.az)
  if (s.kind === 'sphere') return d.kind === 'sphere' && near(d.radius, s.sphere.r)
  if (s.kind === 'torus') return d.kind === 'torus' && near(d.majorRadius, s.torus.R) && near(d.minorRadius, s.torus.r)
  if (s.kind === 'cone') return d.kind === 'cone' && Math.abs(Math.abs(d.semiAngle!) - s.cone.half) < TURN && across(d.axis!, ...s.cone.axis)
  // The kernel has no helical surface: a thread's flank is a B-spline there.
  return s.kind === 'helix' && d.kind === 'bspline'
}

/** The true part's triangles, each with its face, in a grid of cells. */
function truth(k: Kernel, text: string) {
  const shape = k.importStep(text)
  const faces = k.getSubShapes(shape, 'face')
  const tris: { p: number[]; n: number[]; f: number }[] = []
  faces.forEach((f, i) => {
    const m = k.meshShape(f, { linearDeflection: 0.002, angularDeflection: 0.1 })
    for (let t = 0; t + 2 < m.indices.length; t += 3) {
      const p = [0, 1, 2].flatMap((c) => [...m.positions.slice(3 * m.indices[t + c], 3 * m.indices[t + c] + 3)])
      tris.push({ p, n: normalOf(p), f: i })
    }
  })
  const data = faces.map((f) => k.surfaceData(f))
  const kinds: Record<string, number> = {}
  for (const d of data) kinds[d.kind] = (kinds[d.kind] ?? 0) + 1
  return { data, tris, kinds, volume: Math.abs(k.getVolume(shape)) }
}

function normalOf(p: number[]): number[] {
  const u = [p[3] - p[0], p[4] - p[1], p[5] - p[2]], v = [p[6] - p[0], p[7] - p[1], p[8] - p[2]]
  const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
  const l = Math.hypot(...n) || 1
  return n.map((x) => x / l)
}

/** The square of the distance from q to a triangle. */
function apart(q: number[], p: number[]): number {
  const s = (i: number, j: number) => [p[3 * j] - p[3 * i], p[3 * j + 1] - p[3 * i + 1], p[3 * j + 2] - p[3 * i + 2]]
  const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
  const n = normalOf(p)
  let inside = true, best = Infinity
  for (let i = 0; i < 3; i++) {
    const e = s(i, (i + 1) % 3), w = [q[0] - p[3 * i], q[1] - p[3 * i + 1], q[2] - p[3 * i + 2]]
    const c = [e[1] * w[2] - e[2] * w[1], e[2] * w[0] - e[0] * w[2], e[0] * w[1] - e[1] * w[0]]
    if (dot(c, n) < 0) inside = false
    const t = Math.min(1, Math.max(0, dot(w, e) / (dot(e, e) || 1)))
    best = Math.min(best, (w[0] - t * e[0]) ** 2 + (w[1] - t * e[1]) ** 2 + (w[2] - t * e[2]) ** 2)
  }
  return inside ? dot([q[0] - p[0], q[1] - p[1], q[2] - p[2]], n) ** 2 : best
}

/** The mesh's area by the true face's kind, and how much of it is right. */
function judged(positions: Float32Array, indices: Uint32Array, found: FaceFinding, of: ReturnType<typeof truth>) {
  const REACH = 0.25
  const cells = new Map<string, number[]>()
  const key = (x: number, y: number, z: number) => `${Math.floor(x)},${Math.floor(y)},${Math.floor(z)}`
  of.tris.forEach(({ p }, i) => {
    const lo = [0, 1, 2].map((c) => Math.floor(Math.min(p[c], p[3 + c], p[6 + c]) - REACH)), hi = [0, 1, 2].map((c) => Math.floor(Math.max(p[c], p[3 + c], p[6 + c]) + REACH))
    // A large triangle of a flat face is in many cells of its box it does
    // not reach: only those near its plane are kept.
    for (let x = lo[0]; x <= hi[0]; x++)
      for (let y = lo[1]; y <= hi[1]; y++)
        for (let z = lo[2]; z <= hi[2]; z++) {
          if (Math.abs((x + 0.5 - p[0]) * of.tris[i].n[0] + (y + 0.5 - p[1]) * of.tris[i].n[1] + (z + 0.5 - p[2]) * of.tris[i].n[2]) > 0.87 + REACH) continue
          const c = key(x, y, z)
          const l = cells.get(c)
          if (l) l.push(i)
          else cells.set(c, [i])
        }
  })
  const byKind: Record<string, { area: number; right: number }> = {}
  const wrong = new Map<string, number>()
  let all = 0, right = 0
  for (let t = 0; t < indices.length / 3; t++) {
    const p = [0, 1, 2].flatMap((c) => [...positions.slice(3 * indices[3 * t + c], 3 * indices[3 * t + c] + 3)])
    const e = [p[3] - p[0], p[4] - p[1], p[5] - p[2]], g = [p[6] - p[0], p[7] - p[1], p[8] - p[2]]
    const area = Math.hypot(e[1] * g[2] - e[2] * g[1], e[2] * g[0] - e[0] * g[2], e[0] * g[1] - e[1] * g[0]) / 2
    if (!(area > 0)) continue
    const q = [0, 1, 2].map((c) => (p[c] + p[3 + c] + p[6 + c]) / 3)
    const n = normalOf(p)
    let near = REACH * REACH, f = -1
    for (const i of cells.get(key(q[0], q[1], q[2])) ?? []) {
      const o = of.tris[i]
      if (o.n[0] * n[0] + o.n[1] * n[1] + o.n[2] * n[2] < 0.7) continue
      const d = apart(q, o.p)
      if (d < near) {
        near = d
        f = o.f
      }
    }
    const kind = f < 0 ? 'none near' : of.data[f].kind
    const s = found.faceOf[t] < 0 ? null : found.faces[found.faceOf[t]].surface
    const ok = f >= 0 && s !== null && same(s, of.data[f])
    byKind[kind] ??= { area: 0, right: 0 }
    byKind[kind].area += area
    all += area
    if (ok) {
      byKind[kind].right += area
      right += area
    } else {
      const d = f >= 0 ? of.data[f] : null
      const w = `true ${kind} #${f} ${d ? [d.radius, d.majorRadius, d.minorRadius, d.semiAngle].filter((x) => x !== undefined).map((x) => x!.toFixed(3)).join('/') : ''} read ${s ? `${s.kind} #${found.faceOf[t]} ${words(s)}` : 'nothing'}`
      wrong.set(w, (wrong.get(w) ?? 0) + area)
    }
  }
  return { share: right / all, byKind, wrong: [...wrong].sort((a, b) => b[1] - a[1]).slice(0, list ? 40 : 6) }
}

const mod = (await import('occt-wasm')) as unknown as { OcctKernel: { init(): Promise<Kernel> } }
for (const file of files) {
  const k = await mod.OcctKernel.init()
  const name = basename(file).replace(/\.stl$/i, '')
  const b = readFileSync(file)
  let { positions, indices } = weldTriangleSoup(parseSTL(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer).positions)
  const closing = closeOpenings(positions, indices)
  if (closing.patches.length > 0) indices = Uint32Array.from([...indices, ...closing.patches])
  const started = performance.now()
  const found = findFaces(positions, indices, within ? { tolerance: Number(within) } : {})
  const seconds = (performance.now() - started) / 1000
  const counts = Object.entries(faceCounts(found)).filter(([, c]) => c.faces > 0).map(([kind, c]) => `${kind} ${c.faces}`).join(', ')
  console.log(`\n== ${name}: ${indices.length / 3} triangles, ${closing.closed.length} openings closed, ${closing.left.length} left; within ${found.tolerance.toPrecision(2)} mm`)
  console.log(`   faces ${found.faces.length}: ${counts}; ${seconds.toFixed(1)} s`)
  if (list) for (const f of found.faces) console.log(`     #${f.id} ${f.surface.kind} ${words(f.surface)} ${f.triangles.length} tri ${f.area.toFixed(3)} mm² off ${f.error.toPrecision(2)}`)
  const step = file.replace(/\.stl$/i, '.step')
  const of = existsSync(step) ? truth(k, readFileSync(step, 'utf8')) : null
  if (of) {
    const j = judged(positions, indices, found, of)
    console.log(`   true part: ${Object.entries(of.kinds).map(([kind, n]) => `${kind} ${n}`).join(', ')}; right on ${(100 * j.share).toFixed(2)} % of the area`)
    for (const [kind, a] of Object.entries(j.byKind)) console.log(`     ${kind}: ${a.right.toFixed(1)} of ${a.area.toFixed(1)} mm²`)
    for (const [w, a] of j.wrong) console.log(`     wrong ${a.toFixed(2)} mm²: ${w}`)
  }
  if (facesOnly) continue
  const built = buildSolid(k, positions, indices, found, sewn ? { route: 'sewn' } : { maxCells: 20000 })
  const r = built.report
  if (built.shape === null) {
    console.log(`   NOT BUILT: ${JSON.stringify(r.why)} after ${r.seconds.toFixed(1)} s`)
    continue
  }
  const written = checkedStep(k, built.shape, r)
  const total = (performance.now() - started) / 1000
  console.log(`   ${written.check.ok ? 'BUILT' : 'BUILT, STEP REFUSED'} (${r.route}), ${r.solids} solid, valid ${r.valid}; ${Object.entries(r.faces).map(([kind, n]) => `${kind} ${n}`).join(', ')}; ${r.facets} facets kept`)
  console.log(`   volume ${r.volume.toFixed(2)}, mesh ${r.meshVolume.toFixed(2)}${of ? `, true ${of.volume.toFixed(2)} (${(100 * (r.volume / of.volume - 1)).toFixed(4)} %)` : ''}; ${total.toFixed(1)} s in all${written.check.ok ? '' : ` ${JSON.stringify(written.check.why)}`}`)
  if (out && written.text) writeFileSync(join(out, `${name}-built.step`), written.text)
}
