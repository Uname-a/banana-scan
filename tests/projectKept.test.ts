// SPDX-License-Identifier: AGPL-3.0-only
// A scan already deflated is not deflated again by the next save — and what
// is saved is the scan the session holds, whatever was kept before it, in a
// zip any reader opens.
import { unzipSync, zipSync } from 'fflate'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { blankManifest, collectProject } from '../src/app/project'
import { unpackProject, type ArchiveMember } from '../src/core/project/archive'
import type { ProjectManifest } from '../src/core/project/manifest'
import { ProjectClient, type ProjectTransport } from '../src/core/project/projectClient'
import { handleProject } from '../src/core/project/projectService'
import type { ProjectWorkerRequest } from '../src/core/project/projectWorker'
import { fresh, sources } from './projectKit'
import { crc32, deflated, deflatedIn, deflatedNatively, writeZip } from '../src/core/project/zip'

/** Bytes that deflate a little, like a scan's. */
function scanBytes(n: number, seed: number): Uint8Array {
  const out = new Uint8Array(n)
  let x = seed
  for (let i = 0; i < n; i++) out[i] = (x = (Math.imul(x, 1103515245) + 12345) >>> 0) >>> (i % 3 === 0 ? 24 : 29)
  return out
}

/** The client over the worker's own handler, with what was asked of it. */
function client() {
  const asked: ProjectWorkerRequest[] = []
  const transport: ProjectTransport = {
    dead: false,
    restart() {},
    dispose() {},
    async request<T>(msg: ProjectWorkerRequest) {
      asked.push(msg)
      return (await handleProject(msg)).response as T
    },
  }
  return { client: new ProjectClient(transport), asked }
}
/** A session's manifest, told apart from another by the scan's name. */
const manifest = (fileName: string): ProjectManifest => {
  const { manifest: m } = collectProject(sources(), null, '0.0.0')
  return { ...m, scan: { ...m.scan!, fileName, member: 'scan.ply' } }
}
const members = (scan: Blob): ArchiveMember[] => [{ name: 'scan.ply', bytes: scan }]
const deflating = (msg: ProjectWorkerRequest) => msg.type === 'pack' && msg.members.some((m) => 'bytes' in m)

describe('the zip', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('has the CRC-32 everyone else has, at every length', async () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926)
    for (const n of [0, 1, 7, 8, 9, 31, 1000]) {
      const bytes = scanBytes(n, 7 + n)
      expect(crc32(bytes)).toBe((await deflatedNatively(bytes)).crc)
    }
  })

  it('is read by a plain unzip, whichever way the members were deflated', async () => {
    const a = scanBytes(50_000, 3)
    const b = new Uint8Array(0)
    const zip = writeZip([{ name: 'a.ply', content: await deflatedNatively(a) }, { name: 'b.mtl', content: deflated(b) }])
    expect(unzipSync(zip)).toEqual({ 'a.ply': a, 'b.mtl': b })
    vi.stubGlobal('CompressionStream', undefined)
    expect(unzipSync(writeZip([{ name: 'a.ply', content: await deflatedNatively(a) }]))).toEqual({ 'a.ply': a })
  })

  it('finds the deflated members of an archive, and none in one laid out another way', () => {
    const a = scanBytes(5000, 3)
    const other = zipSync({ 'a.ply': a, 'stored.txt': [new Uint8Array(3), { level: 0 }] })
    const lying = deflatedIn(other)!
    expect([...lying.keys()]).toEqual(['a.ply'])
    const { size, crc, start, end } = lying.get('a.ply')!
    expect(unzipSync(writeZip([{ name: 'x', content: { size, crc, data: other.slice(start, end) } }]))).toEqual({ x: a })
    expect(deflatedIn(other.slice(0, -30))).toBeNull()
    expect(deflatedIn(new Uint8Array(10))).toBeNull()
  })
})

describe('saving a project again', () => {
  beforeEach(fresh)

  it('deflates an unchanged scan once, and writes it whole each time', async () => {
    const { client: c, asked } = client()
    const bytes = scanBytes(200_000, 5)
    const scan = new Blob([bytes as BlobPart])
    const first = await c.pack(manifest('one'), members(scan))
    const second = await c.pack(manifest('two'), members(scan))
    expect(asked.map(deflating)).toEqual([true, false])
    for (const [zip, name] of [[first, 'one'], [second, 'two']] as const) {
      const back = unpackProject(zip)
      expect(back.manifest.scan?.fileName).toBe(name)
      expect(back.members.get('scan.ply')).toEqual(bytes)
    }
  })

  it('saves a scan edited after the packed copy was kept as edited, and one put back as it was', async () => {
    const { client: c } = client()
    const before = scanBytes(100_000, 5)
    const after = before.slice()
    after[50_000] ^= 1
    const scan = new Blob([before as BlobPart])
    await c.pack(manifest('a'), members(scan))
    // An edit is another Blob, the same length and all but the same bytes.
    const edited = new Blob([after as BlobPart])
    expect(unpackProject(await c.pack(manifest('a'), members(edited))).members.get('scan.ply')).toEqual(after)
    expect(unpackProject(await c.pack(manifest('a'), members(scan))).members.get('scan.ply')).toEqual(before)
  })

  it('takes members held as bytes as they stand now', async () => {
    const { client: c } = client()
    const image = scanBytes(1000, 9)
    const save = async () => unpackProject(await c.pack(blankManifest('0.0.0'), [{ name: 'image.png', bytes: image }])).members.get('image.png')
    expect(await save()).toEqual(image)
    image[0] ^= 1
    expect(await save()).toEqual(image)
  })

  it('takes the scan over from the project just opened', async () => {
    const { client: c, asked } = client()
    const bytes = scanBytes(100_000, 11)
    const project = new Blob([(await c.pack(manifest('a'), members(new Blob([bytes as BlobPart])))) as BlobPart])
    const held = new Blob([bytes as BlobPart])
    asked.length = 0
    c.keepFrom(project, [{ member: 'scan.ply', source: held }])
    const zip = await c.pack(manifest('b'), members(held))
    expect(asked.some(deflating)).toBe(false)
    expect(unpackProject(zip).members.get('scan.ply')).toEqual(bytes)
  })

  it('does not take over a member that is not what the session holds', async () => {
    const { client: c, asked } = client()
    const bytes = scanBytes(100_000, 11)
    const project = new Blob([(await c.pack(manifest('a'), members(new Blob([bytes as BlobPart])))) as BlobPart])
    const other = bytes.slice()
    other[3] ^= 4
    const held = new Blob([other as BlobPart])
    asked.length = 0
    c.keepFrom(project, [{ member: 'scan.ply', source: held }])
    const zip = await c.pack(manifest('b'), members(held))
    expect(asked.some(deflating)).toBe(true)
    expect(unpackProject(zip).members.get('scan.ply')).toEqual(other)
  })
})
