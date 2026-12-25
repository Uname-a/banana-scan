// SPDX-License-Identifier: AGPL-3.0-only
// The zip a project is written as, put together from members deflated
// already: a scan of a hundred megabytes takes seconds to deflate and is the
// same from one save to the next, so its deflated bytes are kept
// (projectClient.ts) and only written out again. The archive is as any tool
// writes one — local headers, a central directory, the UTF-8 flag on a name
// that needs it — and stays under 4 GB by the project's own limits, so there
// is no zip64 here.

import { deflateSync, strToU8 } from 'fflate'

/** A member's bytes deflated, with what the archive says of them: their
 *  length and CRC-32 before. */
export interface Deflated {
  size: number
  crc: number
  data: Uint8Array
}

/** CRC-32 tables for eight bytes at a time (Intel's slicing-by-8): a scan is
 *  checked in a tenth of a second rather than half of one. */
let tables: Uint32Array | null = null
function crcTables(): Uint32Array {
  if (tables) return tables
  const t = new Uint32Array(8 * 256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c
  }
  for (let n = 0; n < 256; n++) for (let k = 1; k < 8; k++) t[k * 256 + n] = (t[(k - 1) * 256 + n] >>> 8) ^ t[t[(k - 1) * 256 + n] & 255]
  return (tables = t)
}

export function crc32(bytes: Uint8Array): number {
  const t = crcTables()
  const n = bytes.length
  let c = -1
  let i = 0
  for (; i + 8 <= n; i += 8) {
    const a = c ^ (bytes[i] | (bytes[i + 1] << 8) | (bytes[i + 2] << 16) | (bytes[i + 3] << 24))
    c = t[1792 + (a & 255)] ^ t[1536 + ((a >>> 8) & 255)] ^ t[1280 + ((a >>> 16) & 255)] ^ t[1024 + (a >>> 24)] ^
      t[768 + bytes[i + 4]] ^ t[512 + bytes[i + 5]] ^ t[256 + bytes[i + 6]] ^ t[bytes[i + 7]]
  }
  for (; i < n; i++) c = t[(c ^ bytes[i]) & 255] ^ (c >>> 8)
  return ~c >>> 0
}

/** Bytes deflated here and now — the level that gets most of the gain
 *  without waiting on the last few percent. */
export const deflated = (bytes: Uint8Array): Deflated => ({ size: bytes.byteLength, crc: crc32(bytes), data: deflateSync(bytes, { level: 6 }) })

/** The same by the browser's own compressor, about three times as quick on a
 *  scan; by `deflated` where there is none. */
export async function deflatedNatively(bytes: Uint8Array): Promise<Deflated> {
  if (typeof CompressionStream === 'undefined') return deflated(bytes)
  // A gzip stream is the deflated bytes between a header of ten bytes — no
  // name, no extras: the flags say so — and the CRC-32 and the length.
  const gzip = new Uint8Array(await new Response(new Blob([bytes as BlobPart]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer())
  const view = new DataView(gzip.buffer)
  const end = gzip.length - 8
  if (end < 10 || view.getUint16(0) !== 0x1f8b || gzip[3] !== 0 || view.getUint32(end + 4, true) !== bytes.byteLength >>> 0) return deflated(bytes)
  return { size: bytes.byteLength, crc: view.getUint32(end, true), data: gzip.subarray(10, end) }
}

const LOCAL = 0x04034b50
const CENTRAL = 0x02014b50
const END = 0x06054b50
/** The method both kinds of header name for a deflated member. */
const DEFLATE = 8

/** The archive of the members, in order. */
export function writeZip(members: readonly { name: string; content: Deflated }[], now = new Date()): Uint8Array {
  const names = members.map((m) => strToU8(m.name))
  const locals = members.reduce((sum, m, i) => sum + 30 + names[i].length + m.content.data.length, 0)
  const directory = names.reduce((sum, n) => sum + 46 + n.length, 0)
  const out = new Uint8Array(locals + directory + 22)
  const view = new DataView(out.buffer)
  const year = Math.min(Math.max(now.getFullYear(), 1980), 2107)
  const time = ((year - 1980) << 25) | ((now.getMonth() + 1) << 21) | (now.getDate() << 16) | (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1)
  // What a local header and a directory entry say alike, from the version
  // needed to read the member to the length of its extra field.
  const header = (at: number, name: Uint8Array, { size, crc, data }: Deflated) => {
    view.setUint16(at, 20, true)
    view.setUint16(at + 2, name.some((c) => c > 127) ? 0x800 : 0, true)
    view.setUint16(at + 4, DEFLATE, true)
    view.setUint32(at + 6, time >>> 0, true)
    view.setUint32(at + 10, crc, true)
    view.setUint32(at + 14, data.length, true)
    view.setUint32(at + 18, size, true)
    view.setUint16(at + 22, name.length, true)
  }
  let at = 0
  let entry = locals
  members.forEach(({ content }, i) => {
    const name = names[i]
    view.setUint32(entry, CENTRAL, true)
    view.setUint16(entry + 4, 20, true)
    header(entry + 6, name, content)
    view.setUint32(entry + 42, at, true)
    out.set(name, entry + 46)
    entry += 46 + name.length
    view.setUint32(at, LOCAL, true)
    header(at + 4, name, content)
    out.set(name, at + 30)
    out.set(content.data, at + 30 + name.length)
    at += 30 + name.length + content.data.length
  })
  view.setUint32(entry, END, true)
  view.setUint16(entry + 8, members.length, true)
  view.setUint16(entry + 10, members.length, true)
  view.setUint32(entry + 12, directory, true)
  view.setUint32(entry + 16, locals, true)
  return out
}

/** Where a member's deflated bytes lie in an archive, and what the archive
 *  says of them. */
export interface Lying {
  size: number
  crc: number
  start: number
  end: number
}

/** The deflated members of an archive by name — null for one that is not
 *  laid out the plain way (zip64, a comment that hides the directory, a size
 *  past the file): the caller goes without. */
export function deflatedIn(archive: Uint8Array): Map<string, Lying> | null {
  const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength)
  const n = archive.length
  let end = n - 22
  while (end >= 0 && n - end < 65558 && view.getUint32(end, true) !== END) end--
  if (end < 0 || view.getUint32(end, true) !== END) return null
  const count = view.getUint16(end + 10, true)
  let at = view.getUint32(end + 16, true)
  const out = new Map<string, Lying>()
  for (let i = 0; i < count; i++) {
    if (at + 46 > n || view.getUint32(at, true) !== CENTRAL) return null
    const nameLength = view.getUint16(at + 28, true)
    const local = view.getUint32(at + 42, true)
    const packed = view.getUint32(at + 20, true)
    if (local + 30 > n || view.getUint32(local, true) !== LOCAL) return null
    // The local header's own name and extra field may be longer than the
    // directory's.
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true)
    if (start + packed > n) return null
    if (view.getUint16(at + 10, true) === DEFLATE) {
      const name = new TextDecoder().decode(archive.subarray(at + 46, at + 46 + nameLength))
      out.set(name, { size: view.getUint32(at + 24, true), crc: view.getUint32(at + 16, true), start, end: start + packed })
    }
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true)
  }
  return out
}
