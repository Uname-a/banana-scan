// SPDX-License-Identifier: AGPL-3.0-only
// A body's faces moved onto the scan (core/refitBody.ts): a drawn part and
// the scan of one made off it by known amounts, each face held to where the
// made one's truly is.
import { describe, expect, it, vi } from 'vitest'
import type { Vec3 } from '../../../src/core/types'
import { add, addScaled, len } from '../../../src/core/vec'
import { NominalSurface } from '../../../src/core/deviation/surface'
import { arcPiece, ReKernel, type LoopPiece, type Shape, type Tracked } from '../core/kernel'
import { sameSurface } from '../core/kernelMath'
import { insidePoints, surfOf } from '../core/kernelRefit'
import type { OcctLike } from '../core/occtTypes'
import { REFIT_COVER_PCT, REFIT_TOLERANCE, type RefitAsk, type RefitHold, type RefitMade } from '../core/refitBody'
import { angleTo, directionOf, offSurface, type Surf } from '../core/refitSurfaces'
import { asMade, drawn, facesOf, madeOf, meshOf, type PartSpec, scanOf, shifted } from './refitPart'

vi.setConfig({ testTimeout: 180_000 })
const kernelPromise = ReKernel.load()
const occtOf = (k: ReKernel) => (k as unknown as { occt: OcctLike }).occt

/** As the builder takes faces off (build.ts, withoutFaces). */
const without = (k: ReKernel) => (from: Shape, hashes: readonly number[]): Tracked => {
  const before = k.faces(from)
  const shape = k.deleteFaces(from, hashes)
  const after = k.faces(shape)
  const history = new Map<number, number[]>()
  for (const f of before) {
    if (hashes.includes(f.hash) || after.some((x) => x.hash === f.hash)) continue
    const now = sameSurface(f, after)
    if (now) history.set(f.hash, [now.hash])
  }
  return { shape, history }
}

/** The surfaces of a body's faces, each with points inside it. */
const surfacesOf = (k: ReKernel, shape: Shape) => {
  const occt = occtOf(k)
  return occt.getSubShapes(shape, 'face').map((f) => ({ hash: occt.hashCode(f, 0x7fffffff), surf: surfOf(occt, f)?.surf ?? null, inner: insidePoints(occt, f, 40).map((x) => x.p) }))
}

/** The face of a body that lies on a surface, and how far from it at most. */
const faceOn = (faces: ReturnType<typeof surfacesOf>, on: Surf) => {
  const like = faces.filter((f) => f.surf?.kind === on.kind).map((f) => ({ ...f, off: Math.max(...f.inner.map((p) => Math.abs(offSurface(on, p)))) }))
  return like.sort((a, b) => a.off - b.off)[0]
}

const refit = (k: ReKernel, cad: Shape, scan: NominalSurface, more: Partial<RefitAsk> = {}): RefitMade => {
  const names = new Map(k.faces(cad).map((f) => [f.hash, `the ${f.kind} at (${f.centroid.map((x) => x.toFixed(0)).join(', ')})`]))
  return k.refitTracked(cad, { holds: new Map(), rest: 'tight', tolerance: REFIT_TOLERANCE, coverPct: REFIT_COVER_PCT, scan, without: without(k), named: (h) => names.get(h) ?? `face ${h}`, ...more })
}
const holding = (faces: ReturnType<typeof surfacesOf>, list: [Surf, RefitHold][]) => new Map(list.map(([s, h]) => [faceOn(faces, s).hash, h]))

/** Every face told held to where it truly is. */
const holdsTo = (k: ReKernel, made: RefitMade, truth: Record<string, Surf>, mm = 0.02, deg = 0.05) => {
  const faces = surfacesOf(k, made.shape)
  for (const [name, on] of Object.entries(truth)) {
    const f = faceOn(faces, on)
    expect(f.off, `${name} off ${f.off}`).toBeLessThan(mm)
    const [a, b] = [directionOf(f.surf!), directionOf(on)]
    if (a && b) expect(angleTo(a, b), `${name} turned`).toBeLessThan(deg)
    if (on.kind === 'cylinder') expect(Math.abs((f.surf as typeof on).r - on.r), `${name} radius`).toBeLessThan(mm)
  }
  expect(k.isClosedSolid(made.shape)).toBe(true)
  const { counts } = k.oddEdges(made.shape)
  expect([counts.free, counts.nonManifold]).toEqual([0, 0])
}

describe('a body refitted', () => {
  it('comes back on every face of the part as made, from a STEP file of the drawn one', async () => {
    const k = await kernelPromise
    const cad = k.importStep(k.exportStep([madeOf(k, drawn())]))
    const real = madeOf(k, asMade())
    const made = refit(k, cad, scanOf(k, real))
    holdsTo(k, made, facesOf(asMade()))
    // The rounds back, at the radius they had, on the skin of the part made.
    expect(k.faces(made.shape).filter((f) => f.kind === 'torus')).toHaveLength(1)
    expect(k.faces(made.shape)).toHaveLength(k.faces(cad).length)
    expect(Math.abs(k.volume(made.shape) / k.volume(real) - 1)).toBeLessThan(1e-3)
    // Each told with its shift, its turn, its cover and how the scan lies.
    const { faces, relations } = made.report
    const at = (kind: string, near: Vec3) => faces.filter((f) => f.kind === kind && f.hold !== 'round').sort((a, b) => len(add(a.at, [-near[0], -near[1], -near[2]])) - len(add(b.at, [-near[0], -near[1], -near[2]])))[0]
    const right = at('plane', [81, 25, 10])
    expect(right).toMatchObject({ moved: true, hold: 'tight' })
    expect(right.shift).toBeCloseTo(1, 1)
    expect(right.turn).toBeLessThan(0.05)
    expect(right.coverPct).toBeGreaterThan(95)
    expect(right.before!.rms).toBeCloseTo(1, 1)
    expect(right.after!.rms).toBeLessThan(0.025)
    expect(at('plane', [40, 0, 10]).turn).toBeCloseTo(1, 1)
    for (const f of faces) {
      expect(f.moved, `${f.kind} at ${f.at.join(', ')}: ${f.why}`).toBe(true)
      expect(f.after!.rms).toBeLessThan(0.03)
    }
    const rounds = faces.filter((f) => f.hold === 'round')
    expect(rounds).toHaveLength(6)
    for (const f of rounds) expect(f.radius![1]).toBe(f.radius![0])
    // What the maker kept is kept, and what he did not let go.
    const said = (kind: string, kept: boolean) => relations.filter((r) => r.kind === kind && r.kept === kept)
    expect(said('same axis', true)).toHaveLength(1)
    expect(said('same radius', true).some((r) => r.of.length === 2)).toBe(true)
    expect(said('parallel', false).some((r) => Math.abs(r.off - 0.6) < 0.05)).toBe(true)
    expect(said('square', false).some((r) => Math.abs(r.off - 1) < 0.05)).toBe(true)
  })

  it('moves a face held loosely alone, keeps one left, and one with too little scan', async () => {
    const k = await kernelPromise
    const spec: PartSpec = { ...drawn(), rounds: { upright: 0, foot: 0, rim: 0 } }
    const off: PartSpec = { ...asMade(), rounds: spec.rounds }
    const cad = madeOf(k, spec)
    // No scan of the left wall.
    const scan = scanOf(k, madeOf(k, off), { without: (p) => p[0] < 0.2 })
    const faces = surfacesOf(k, cad)
    const made = refit(k, cad, scan, { holds: holding(faces, [[spec.walls.front, 'loose'], [spec.walls.floor, 'left'], [spec.holes[0], 'loose']]) })
    const { left: _l, front: _f, floor: _o, hole1: _h, ...rest } = facesOf(off)
    void [_l, _f, _o, _h]
    holdsTo(k, made, { ...rest, left: spec.walls.left, floor: spec.walls.floor, front: shifted(spec.walls.front, [0, 0.4, 0]), hole1: { ...off.holes[0], r: 3 } })
    const by = (words: RegExp) => made.report.faces.filter((f) => f.why && words.test(f.why))
    expect(by(/too little scan under it \(\d+ %\)/)).toHaveLength(1)
    expect(by(/too little/)[0]).toMatchObject({ moved: false, shift: 0 })
    expect(by(/left, as asked/)).toHaveLength(1)
    expect(made.report.faces.filter((f) => f.hold === 'loose').every((f) => f.moved && f.turn < 1e-6)).toBe(true)
  })

  it('takes a hole in two halves as one, and a slot with its round ends', async () => {
    const k = await kernelPromise
    const up: Vec3 = [0, 0, 1]
    const half = (c: Vec3, r: number, a: number): LoopPiece => arcPiece(c, up, addScaled(c, [Math.cos(a), Math.sin(a), 0], r), addScaled(c, [Math.cos(a), Math.sin(a), 0], -r), Math.PI)
    const body = (hole: Vec3, r: number, slot: Vec3, w: number, long: number) => {
      const outline = [[0, 0], [70, 0], [70, 40], [0, 40]].map(([x, y]): Vec3 => [x, y, 0])
      const [a, b] = [addScaled(slot, [1, 0, 0], -long / 2), addScaled(slot, [1, 0, 0], long / 2)]
      const round: LoopPiece[] = [
        { kind: 'line', a: add(a, [0, -w, 0]), b: add(b, [0, -w, 0]) },
        arcPiece(b, up, add(b, [0, -w, 0]), add(b, [0, w, 0]), Math.PI),
        { kind: 'line', a: add(b, [0, w, 0]), b: add(a, [0, w, 0]) },
        arcPiece(a, up, add(a, [0, w, 0]), add(a, [0, -w, 0]), Math.PI),
      ]
      return k.extrude(k.face({ outer: outline.map((p, i) => ({ kind: 'line', a: p, b: outline[(i + 1) % 4] })), holes: [[half(hole, r, 0), half(hole, r, Math.PI)], round] }), up, 0, 12)
    }
    const cad = body([15, 20, 0], 5, [45, 20, 0], 4, 20)
    expect(k.faces(cad).filter((f) => f.kind === 'cylinder')).toHaveLength(4)
    const made = refit(k, cad, scanOf(k, body([15.3, 20.2, 0], 5.15, [45.2, 19.7, 0], 4.1, 20.6)))
    const tube = (at: Vec3, r: number): Surf => ({ kind: 'cylinder', at, dir: up, r })
    holdsTo(k, made, { hole: tube([15.3, 20.2, 0], 5.15), low: tube([34.9, 19.7, 0], 4.1), high: tube([55.5, 19.7, 0], 4.1), side: { kind: 'plane', at: [45, 15.6, 5], dir: [0, 1, 0] } })
    // Six sides, the hole one face, the slot's four.
    expect(k.faces(made.shape)).toHaveLength(11)
    expect(made.report.relations.filter((r) => r.kind === 'smooth' && r.kept)).toHaveLength(2)
  })

  it('leaves a freeform face where it is and says so', async () => {
    const k = await kernelPromise
    // A block whose top is a lofted wave.
    const wave = (lift: number) => {
      const pts: number[] = []
      for (let i = 0; i <= 8; i++) for (let j = 0; j <= 8; j++) pts.push(-5 + i * 6.25, -5 + j * 5, 12 + lift + Math.sin(i / 2) * Math.cos(j / 3))
      return k.surfaceThrough(Float64Array.from(pts), 9, 9)
    }
    const body = (lift: number, right: number) => {
      const [low] = k.split(k.box([0, 0, 0], [right, 30, 30]), [wave(lift)]).sort((a, b) => k.centroid(a)[2] - k.centroid(b)[2])
      return low
    }
    const cad = body(0, 40)
    const made = refit(k, cad, scanOf(k, body(0.3, 40.5)))
    const free = made.report.faces.filter((f) => /freeform/.test(f.why ?? ''))
    expect(free).toHaveLength(1)
    expect(free[0]).toMatchObject({ moved: false, shift: 0 })
    holdsTo(k, made, { right: { kind: 'plane', at: [40.5, 15, 5], dir: [1, 0, 0] } })
  })

  it('refuses what does not come out a closed solid with the face it broke at, and a scan with nothing under the body', async () => {
    const k = await kernelPromise
    const box = (step: number) => {
      const low = k.box([0, 0, 0], [40, 30, 10])
      const high = k.box([0, 0, 10], [20, 30, 10 + step])
      return k.fuse(low, high)
    }
    // A step a third of a millimetre high the scan has none of: it is gone.
    const cad = box(0.4)
    const flat = scanOf(k, k.box([0, 0, 0], [40, 30, 10.2]))
    let said = ''
    try {
      refit(k, cad, flat)
    } catch (e) {
      said = (e as Error).message
    }
    expect(said).toMatch(/It breaks at .*the plane at/)
    expect(k.isClosedSolid(cad)).toBe(true)
    const { positions, indices } = meshOf(k, k.box([200, 0, 0], [210, 10, 10]))
    expect(() => refit(k, cad, new NominalSurface(positions, indices))).toThrow(/No face of the body is moved: too little scan/)
  })
})
