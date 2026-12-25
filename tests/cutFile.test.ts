// SPDX-License-Identifier: AGPL-3.0-only
// Mesh files cut short: an STL opened as the few triangles that were whole
// without a word, a PLY refused with a line about its elements. Now each
// opens with what came of it and says so, and is refused under half; an STL
// whose count is merely wrong opens as ever.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { cutWarning } from '../src/core/parsers/cut'
import { parsePLY } from '../src/core/parsers/ply'
import { parseSTL } from '../src/core/parsers/stl'
import { english } from '../src/i18n'
import { useStore } from '../src/state/store'
import { bracketMesh, scanOf } from './besideKit'
import { refused, run, startHeadless, stlBytes, type Headless } from './commandKit'
import { identityRigid } from '../src/core/deviation/rigid'

const buffer = (b: Uint8Array | string): ArrayBuffer => (typeof b === 'string' ? new TextEncoder().encode(b) : b).slice().buffer as ArrayBuffer
const SOUP = scanOf(bracketMesh(), identityRigid(), 0.01, 3)
const COUNT = SOUP.length / 9
const STL = stlBytes(SOUP)
/** The first `share` of the file, ending inside a triangle. */
const cutStl = (share: number, count = COUNT) => {
  const out = STL.slice(0, 84 + 50 * Math.floor(share * COUNT) + 23)
  new DataView(out.buffer).setUint32(80, count, true)
  return out
}

const asciiStl = (n: number, end = 'endsolid part\n') =>
  `solid part\n${Array.from({ length: n }, (_, t) => `facet normal 0 0 1\nouter loop\nvertex ${t} 0 0\nvertex ${t + 1} 0 0\nvertex ${t} 1 0.125\nendloop\nendfacet\n`).join('')}${end}`

/** A strip of `n` triangles, or of quads, as a PLY. */
function ply(format: 'ascii' | 'binary_little_endian' | 'binary_big_endian', n: number, corners = 3): Uint8Array {
  const points = Array.from({ length: n + 3 }, (_, i) => [i, i % 2, 0])
  const faces = Array.from({ length: n }, (_, i) => Array.from({ length: corners }, (_, k) => i + k))
  const header = ['ply', `format ${format} 1.0`, `element vertex ${points.length}`, 'property float x', 'property float y', 'property float z', `element face ${n}`, 'property list uchar int vertex_indices', 'end_header', ''].join('\n')
  const head = new TextEncoder().encode(header)
  if (format === 'ascii') return new TextEncoder().encode(header + points.map((p) => p.join(' ') + '\n').join('') + faces.map((f) => `${corners} ${f.join(' ')}\n`).join(''))
  const little = format === 'binary_little_endian'
  const out = new Uint8Array(head.length + points.length * 12 + n * (1 + 4 * corners))
  out.set(head)
  const dv = new DataView(out.buffer)
  let at = head.length
  for (const p of points) for (const c of p) { dv.setFloat32(at, c, little); at += 4 }
  for (const f of faces) { out[at++] = corners; for (const v of f) { dv.setInt32(at, v, little); at += 4 } }
  return out
}

describe('an STL cut short', () => {
  it('says what its header promises and what came', () => {
    const mesh = parseSTL(buffer(cutStl(0.7)))
    const came = Math.floor(0.7 * COUNT)
    expect(mesh.cut).toEqual({ file: 'stl', promised: COUNT, came })
    expect(mesh.positions.length).toBe(came * 9)
    expect(Array.from(mesh.positions.slice(-9))).toEqual(Array.from(SOUP.slice((came - 1) * 9, came * 9)))
    expect(english(cutWarning({ file: 'stl', promised: 12000, came: 8123 }))).toBe(
      'This STL is cut short: its header promises 12,000 triangles and 8,123 came. The rest of the part is missing — copy or export the file again.')
  })

  it('is not one whose count is wrong and whose length is a whole number of triangles', () => {
    for (const count of [0, 1e6, 0xffffffff]) {
      const bytes = STL.slice()
      new DataView(bytes.buffer).setUint32(80, count, true)
      const mesh = parseSTL(buffer(bytes))
      expect(mesh.positions.length, `count ${count}`).toBe(SOUP.length)
      expect(mesh.cut).toBeUndefined()
    }
    // Nor one with bytes after its last triangle, nor one that counts none.
    const longer = new Uint8Array(STL.length + 31)
    longer.set(STL)
    expect(parseSTL(buffer(longer)).cut).toBeUndefined()
    expect(parseSTL(buffer(cutStl(0.7, 0))).cut).toBeUndefined()
  })

  it('with not one triangle whole is refused', () => {
    expect(() => parseSTL(buffer(STL.slice(0, 84 + 30)))).toThrow(/cut short: its header promises .* and only 0 came/)
  })

  it('as text has no end to its solid, and gives the facets surely whole', () => {
    const whole = asciiStl(10)
    expect(parseSTL(buffer(whole)).cut).toBeUndefined()
    for (const end of ['endsolid', 'end solid part', 'endsolid part\nsolid empty\nendsolid empty\n']) expect(parseSTL(buffer(asciiStl(10, end))).cut, end).toBeUndefined()
    const facet = whole.indexOf('facet normal', whole.indexOf('vertex 7 0 0'))
    const lastNumber = whole.indexOf('0.125', facet) + 3
    for (const [at, came, where] of [
      [facet, 7, 'between two facets'],
      [whole.indexOf('vertex 8 0 0', facet) + 9, 7, 'inside a facet'],
      [lastNumber, 7, 'through the last number of a facet'],
      [whole.indexOf('endfacet', facet), 8, 'after a facet’s loop'],
      [whole.indexOf('endsolid'), 10, 'before the end of the solid'],
    ] as const) {
      const mesh = parseSTL(buffer(whole.slice(0, at)))
      expect(mesh.cut, where).toEqual({ file: 'stl', promised: null, came })
      expect(mesh.positions.length, where).toBe(came * 9)
      expect(Array.from(mesh.positions.slice(-9)), where).toEqual([came - 1, 0, 0, came, 0, 0, came - 1, 1, 0.125])
    }
    // The second of two solids broken off before its first vertex.
    expect(parseSTL(buffer(`${whole}solid two\nfacet normal 0 0 1\n`)).cut?.came).toBe(10)
  })
})

describe('a PLY cut short', () => {
  for (const format of ['ascii', 'binary_little_endian', 'binary_big_endian'] as const) {
    it(`${format}: opens with the faces that came, and says so`, () => {
      for (const corners of [3, 4]) {
        const whole = ply(format, 100, corners)
        const all = parsePLY(buffer(whole))
        expect(all.cut).toBeUndefined()
        const per = corners - 2
        // Ends inside a face, wherever in it.
        const last = format === 'ascii' ? whole.lastIndexOf(10, whole.length - 200) + 1 : whole.length - 20 * (1 + 4 * corners)
        const cames = new Set<number>()
        for (let at = last; at < last + (format === 'ascii' ? 8 : 1 + 4 * corners); at++) {
          const mesh = parsePLY(buffer(whole.slice(0, at)))
          expect(mesh.cut).toMatchObject({ file: 'ply', promised: 100 })
          cames.add(mesh.cut!.came)
          expect(Array.from(mesh.indices!)).toEqual(Array.from(all.indices!.slice(0, mesh.cut!.came * per * 3)))
          expect(mesh.positions).toEqual(all.positions)
        }
        expect(cames.size).toBe(1)
      }
    })

    it(`${format}: is refused under half, and where it ends among its points`, () => {
      const whole = ply(format, 100)
      const body = new TextDecoder('latin1').decode(whole).indexOf('end_header') + 11
      const points = format === 'ascii' ? new TextDecoder().decode(whole).indexOf('\n3 0 1 2') + 1 - body : 103 * 12
      expect(() => parsePLY(buffer(whole.slice(0, body + points + 100)))).toThrow(/PLY is cut short: its header promises 100 faces and only \d+ came, under half/)
      expect(() => parsePLY(buffer(whole.slice(0, body + points)))).toThrow(/only 0 came/)
      expect(() => parsePLY(buffer(whole.slice(0, body + points / 2)))).toThrow(/ends before the 103 points/)
    })
  }

  it('leaves out an ASCII face whose last number the cut went through', () => {
    const text = new TextDecoder().decode(ply('ascii', 100))
    // Face 90 reads 3 90 91 92, cut to 3 90 91 9.
    const mesh = parsePLY(buffer(text.slice(0, text.indexOf('3 90 91 92') + 9)))
    expect(mesh.cut).toEqual({ file: 'ply', promised: 100, came: 90 })
  })
})

interface Cut { cutShort?: { promised: number | null; came: number; warning: string } }

describe('a file cut short, opened', () => {
  let headless: Headless
  beforeAll(async () => { headless = await startHeadless() }, 60_000)
  afterAll(() => headless.stop())
  const came = Math.floor(0.7 * COUNT)
  const cutShort = { promised: COUNT, came, warning: english(cutWarning({ file: 'stl', promised: COUNT, came })) }
  const open = (bytes: Uint8Array) => run<{ scan: Cut }>('scan.open', { bytes, name: 'scan.stl', discard: true })
  const reference = (bytes: Uint8Array, beside: boolean) => run<{ deviation?: { reference: Cut }; beside?: Cut }>('deviation.open_reference', { bytes, name: 'part.stl', beside })

  it('as the scan: in the answer, the status line and the state, until another is opened', async () => {
    expect((await open(cutStl(0.7))).scan.cutShort).toEqual(cutShort)
    expect(english(useStore.getState().statusText)).toContain(cutShort.warning)
    expect((await run<{ scan: Cut }>('session.state')).scan.cutShort).toEqual(cutShort)
    expect((await refused('scan.open', { bytes: cutStl(0.4), name: 'worse.stl', discard: true })).message).toMatch(/cut short: .* under half/)
    // The one there was is still there.
    expect((await run<{ scan: Cut }>('session.state')).scan.cutShort).toEqual(cutShort)
    expect((await open(STL)).scan.cutShort).toBeUndefined()
  }, 60_000)

  it('as the reference and as the one beside the part: in the answer and as an error on the page', async () => {
    await open(STL)
    for (const beside of [false, true]) {
      const of = (r: { deviation?: { reference: Cut }; beside?: Cut }) => (beside ? r.beside! : r.deviation!.reference)
      useStore.setState({ errorText: null })
      expect(of(await reference(cutStl(0.7), beside)).cutShort).toEqual(cutShort)
      expect(english(useStore.getState().errorText!)).toBe(cutShort.warning)
      expect((await refused('deviation.open_reference', { bytes: cutStl(0.4), name: 'worse.stl', beside })).message).toMatch(/under half/)
      const state = await run<{ deviation: { reference: Cut; beside?: Cut } }>('session.state')
      expect((beside ? state.deviation.beside! : state.deviation.reference).cutShort).toEqual(cutShort)
      expect(of(await reference(STL, beside)).cutShort).toBeUndefined()
      expect(useStore.getState().errorText).toBe(null)
    }
  }, 60_000)

  it('is still read out of a project that has one from before', async () => {
    const { mesh, id } = await headless.session.clientRef.current!.prepareScan('scan.stl', buffer(cutStl(0.4)), { mode: 'off', angleDeg: 30 } as never)
    expect(mesh.cut).toMatchObject({ came: Math.floor(0.4 * COUNT) })
    await headless.session.clientRef.current!.discardImport([id])
  })
})
