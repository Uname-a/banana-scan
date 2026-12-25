// SPDX-License-Identifier: AGPL-3.0-only
// A face as a surface without its boundaries (core/kernelUntrim.ts), held to
// areas worked out by hand.
import { describe, expect, it, vi } from 'vitest'
import type { Vec3 } from '../../../src/core/types'
import { ReKernel, type LoopPiece, type RawEdge, type Shape } from '../core/kernel'

vi.setConfig({ testTimeout: 120_000 })
const kernelPromise = ReKernel.load()
const PI = Math.PI
const up: Vec3 = [0, 0, 1]
const circle = (center: Vec3, radius: number): LoopPiece[] => [{ kind: 'circle', center, normal: up, radius }]
const outline = (pts: readonly (readonly [number, number])[]): LoopPiece[] => pts.map(([x, y], i) => ({ kind: 'line', a: [x, y, 0], b: [...pts[(i + 1) % pts.length], 0] as unknown as Vec3 }))
const block = (k: ReKernel, outer: LoopPiece[], holes: LoopPiece[][], height = 10) => k.extrude(k.face({ outer, holes }), up, 0, height)
/** 40 × 30 with holes of radius 4 and 3. */
const plate = (k: ReKernel) => block(k, outline([[0, 0], [40, 0], [40, 30], [0, 30]]), [circle([12, 15, 0], 4), circle([28, 15, 0], 3)])
const faceAt = (k: ReKernel, s: Shape, at: Vec3) => k.facesAt(s, at, 1e-3)[0]
const edgesOf = (k: ReKernel, s: Shape, face: number, which: (e: RawEdge) => boolean) => k.edges(s, 0.05).filter((e) => e.faceHashes.includes(face) && which(e)).map((e) => e.hash)
const round = (r: number) => (e: RawEdge) => e.kind === 'circle' && Math.abs(e.radius! - r) < 1e-6

describe('a face untrimmed', () => {
  it('is the whole surface: a holed plane its box carried on, its holes closed', async () => {
    const k = await kernelPromise
    const body = plate(k)
    const top = faceAt(k, body, [2, 2, 10])
    const whole = k.untrimFace(body, top, [], 5)
    expect(whole).toMatchObject({ kind: 'plane', holes: 2, outer: 'all', by: 5 })
    expect(whole.area).toBeCloseTo(50 * 40, 6)
    expect(whole.from).toBeCloseTo(1200 - 25 * PI, 6)
    expect(k.isSurface(whole.shape)).toBe(true)
    expect(k.faces(whole.shape)).toHaveLength(1)
    // Unasked a tenth of its longest side; none at 0.
    expect(k.untrimFace(body, top, [], null)).toMatchObject({ by: 4, area: expect.closeTo(48 * 38, 6) })
    expect(k.untrimFace(body, top, [], 0).area).toBeCloseTo(1200, 6)
    // The body is what it was.
    expect(k.volume(body)).toBeCloseTo((1200 - 25 * PI) * 10, 5)
  })

  it('closes one hole and keeps the other, takes the outer boundary off and keeps the holes, or carries one side on', async () => {
    const k = await kernelPromise
    const body = plate(k)
    const top = faceAt(k, body, [2, 2, 10])
    const one = k.untrimFace(body, top, edgesOf(k, body, top, round(4)), null)
    expect(one).toMatchObject({ holes: 1, outer: 'kept' })
    expect(one.by).toBeUndefined()
    expect(one.area).toBeCloseTo(1200 - 9 * PI, 5)
    expect(k.faces(one.shape)).toHaveLength(1)
    const rim = edgesOf(k, body, top, (e) => e.kind === 'line')
    const out = k.untrimFace(body, top, rim, 5)
    expect(out).toMatchObject({ holes: 0, outer: 'all', by: 5 })
    expect(out.area).toBeCloseTo(2000 - 25 * PI, 5)
    const side = k.untrimFace(body, top, edgesOf(k, body, top, (e) => e.kind === 'line' && Math.abs(e.mid[0] - 40) < 1e-6), 5)
    expect(side).toMatchObject({ holes: 0, outer: 'part', by: 5 })
    expect(side.area).toBeCloseTo(45 * 30 - 25 * PI, 4)
    expect(() => k.untrimFace(body, top, edgesOf(k, body, faceAt(k, body, [2, 2, 0]), round(4)), null)).toThrow(/not on the face’s boundary/)
  })

  it('turns a piece of a cylinder, a cone or a ball into the whole of it', async () => {
    const k = await kernelPromise
    const half = (r: number, h: number): Shape => k.cut(block(k, circle([0, 0, 0], r), [], h), k.box([0, -50, -50], [50, 50, 50]))
    const tube = half(6, 20)
    const wall = k.faces(tube).find((f) => f.kind === 'cylinder')!
    const whole = k.untrimFace(tube, wall.hash, [], 3)
    expect(whole).toMatchObject({ kind: 'cylinder', by: 3, from: expect.closeTo(PI * 6 * 20, 5) })
    expect(whole.area).toBeCloseTo(2 * PI * 6 * 26, 5)
    // A cone 5 to 3 over 10: along its side, and to its point at most.
    const flat = k.face({ outer: outline([[0, 0], [5, 0], [3, 10], [0, 10]]), holes: [] })
    const cone = k.revolve(flat, [0, 0, 0], [0, 1, 0], 2 * PI)
    const skin = k.faces(cone).find((f) => f.kind === 'cone')!
    const side = Math.hypot(10, 2)
    const wide = k.untrimFace(cone, skin.hash, [], side / 10)
    expect(wide.area).toBeCloseTo(PI * (5.2 + 2.8) * side * 1.2, 4)
    expect(wide.toPoint).toBeUndefined()
    expect(k.untrimFace(cone, skin.hash, [], 40).toPoint).toBe(true)
    const ball = k.revolve(k.face({ outer: [{ kind: 'arc', a: [0, -4, 0], m: [4, 0, 0], b: [0, 4, 0] }, { kind: 'line', a: [0, 4, 0], b: [0, -4, 0] }], holes: [] }), [0, 0, 0], [0, 1, 0], 2 * PI)
    const cap = k.cut(ball, k.box([-9, -9, -9], [9, 1, 9]))
    const dome = k.untrimFace(cap, k.faces(cap).find((f) => f.kind === 'sphere')!.hash, [], null)
    expect(dome.area).toBeCloseTo(4 * PI * 16, 4)
    expect(dome.by).toBeUndefined()
  })

  it('closes a hole bored through a cylinder’s wall', async () => {
    const k = await kernelPromise
    const bored = k.cut(block(k, circle([0, 0, 0], 10), [], 40), k.extrude(k.face({ outer: [{ kind: 'circle', center: [0, 0, 20], normal: [1, 0, 0], radius: 3 }], holes: [] }), [1, 0, 0], 5, 30))
    const wall = k.faces(bored).filter((f) => f.kind === 'cylinder').sort((a, b) => b.area - a.area)[0]
    const rim = edgesOf(k, bored, wall.hash, (e) => e.kind !== 'line' && Math.abs(e.mid[2] - 20) < 5)
    const made = k.untrimFace(bored, wall.hash, rim, null)
    expect(made).toMatchObject({ holes: 1, outer: 'kept' })
    expect(made.area).toBeCloseTo(2 * PI * 10 * 40, 3)
  })

  it('gives back the whole of a freeform surface a face was cut from', async () => {
    const k = await kernelPromise
    const pts: number[] = []
    for (let i = 0; i <= 8; i++) for (let j = 0; j <= 8; j++) pts.push(-5 + i * 6.25, -5 + j * 5, 12 + Math.sin(i / 2) * Math.cos(j / 3))
    const wave = k.surfaceThrough(Float64Array.from(pts), 9, 9)
    const [low] = k.split(k.box([0, 0, 0], [40, 30, 30]), [wave]).sort((a, b) => k.centroid(a)[2] - k.centroid(b)[2])
    const top = k.faces(low).find((f) => f.kind !== 'plane')!
    const whole = k.untrimFace(low, top.hash, [], null)
    expect(whole.area).toBeCloseTo(k.surfaceArea(wave), 4)
    expect(whole.by).toBeUndefined()
    // Asked to go on past its own end it does.
    const on = k.untrimFace(low, top.hash, [], 3)
    expect(on.area).toBeGreaterThan(1.1 * whole.area)
    expect(on.by).toBe(3)
  })

  it('closes a hole bored in a ring, whose own boundaries go round its tube', async () => {
    const k = await kernelPromise
    const ring = k.revolve(k.face({ outer: [{ kind: 'circle', center: [10, 0, 0], normal: [0, 1, 0], radius: 2 }], holes: [] }), [0, 0, 0], up, 2 * PI)
    // Half of it, an end each side; and the whole, which has none.
    for (const body of [k.cut(ring, k.box([-20, -20, -20], [20, 0, 20])), ring]) {
      const bored = k.cut(body, k.extrude(k.face({ outer: circle([0, 10, 0], 0.7), holes: [] }), up, 0, 9))
      const skin = k.faces(bored).filter((f) => f.kind === 'torus').sort((a, b) => b.area - a.area)[0]
      const rim = edgesOf(k, bored, skin.hash, (e) => new Set(e.faceHashes).size === 2 && Math.hypot(e.mid[0], e.mid[1] - 10) < 1)
      const made = k.untrimFace(bored, skin.hash, rim, null)
      expect(made.area).toBeCloseTo((body === ring ? 4 : 2) * PI * PI * 20, 2)
      if (body !== ring) expect(made).toMatchObject({ holes: 1, outer: 'kept' })
    }
  })
})
