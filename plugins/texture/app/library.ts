// SPDX-License-Identifier: AGPL-3.0-only
// The texture library, in this browser's IndexedDB: "My textures", kept
// between visits so a texture lifted off one scan can be put on a part
// opened another day. The textures themselves are big — a height field of
// up to millions of cells — so they sit in an object store of their own,
// and the list the grid draws (names, sizes, a small picture) in another,
// read without them. A browser may clear its storage when it runs short;
// a texture worth keeping is also saved as a .bananatex file.

import type { Texture } from '../core/types'
import { fieldRgba } from '../ui/fieldPicture'

/** A texture as the library's grid lists it. */
export interface LibraryEntry {
  id: string
  name: string
  /** The tile's size and the relief's peak to valley, mm. */
  width: number
  height: number
  depth: number
  savedAt: number
  /** A shaded picture, THUMB × THUMB pixels, RGBA. */
  thumb: Uint8ClampedArray
}

export const THUMB = 96

const DB = 'banana-scan-textures'
const TEXTURES = 'textures'
const INDEX = 'index'

let db: Promise<IDBDatabase> | null = null

function open(): Promise<IDBDatabase> {
  return (db ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, 1)
    request.onupgradeneeded = () => {
      for (const name of [TEXTURES, INDEX]) request.result.createObjectStore(name)
    }
    request.onsuccess = () => {
      const d = request.result
      d.onversionchange = () => {
        d.close()
        db = null
      }
      resolve(d)
    }
    request.onerror = () => {
      db = null
      reject(request.error)
    }
    request.onblocked = () => reject(new Error('The texture library is held by another page.'))
  }))
}

function run<T>(mode: IDBTransactionMode, body: (tx: IDBTransaction) => IDBRequest<T> | void): Promise<T | undefined> {
  return open().then(
    (d) =>
      new Promise<T | undefined>((resolve, reject) => {
        const tx = d.transaction([TEXTURES, INDEX], mode)
        const req = body(tx)
        tx.oncomplete = () => resolve(req ? req.result : undefined)
        tx.onerror = () => reject(tx.error)
        tx.onabort = () => reject(tx.error ?? new Error('The texture library could not be written.'))
      }),
  )
}

/** The tile's peak to valley, mm. */
export function textureDepth(t: Texture): number {
  let lo = Infinity
  let hi = -Infinity
  for (const h of t.field.heights) {
    if (h < lo) lo = h
    if (h > hi) hi = h
  }
  return hi > lo ? hi - lo : 0
}

/** The grid's entry for a texture. */
export function entryOf(id: string, t: Texture, savedAt = Date.now()): LibraryEntry {
  const { cols, rows, cell } = t.field
  return {
    id,
    name: t.name,
    width: cols * cell,
    height: rows * cell,
    depth: textureDepth(t),
    savedAt,
    thumb: fieldRgba(t.field, THUMB, THUMB, 'shade'),
  }
}

const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, '0')).join('')

/** The library's textures, newest first — without their height fields. */
export async function listTextures(): Promise<LibraryEntry[]> {
  const all = (await run<LibraryEntry[]>('readonly', (tx) => tx.objectStore(INDEX).getAll() as IDBRequest<LibraryEntry[]>)) ?? []
  return all.sort((a, b) => b.savedAt - a.savedAt)
}

/** Keep a texture in the library — under `id` in place of the one there,
 *  or as a new one. Resolves to its entry. */
export async function saveTexture(texture: Texture, id = newId()): Promise<LibraryEntry> {
  const entry = entryOf(id, texture)
  await run('readwrite', (tx) => {
    tx.objectStore(TEXTURES).put(texture, id)
    tx.objectStore(INDEX).put(entry, id)
  })
  return entry
}

/** A texture of the library, whole, or undefined for none by that id. */
export async function loadTexture(id: string): Promise<Texture | undefined> {
  return run<Texture>('readonly', (tx) => tx.objectStore(TEXTURES).get(id) as IDBRequest<Texture>)
}

export async function renameTexture(id: string, name: string): Promise<void> {
  const texture = await loadTexture(id)
  if (!texture) return
  const entry = (await run<LibraryEntry>('readonly', (tx) => tx.objectStore(INDEX).get(id) as IDBRequest<LibraryEntry>)) ?? entryOf(id, texture)
  await run('readwrite', (tx) => {
    tx.objectStore(TEXTURES).put({ ...texture, name }, id)
    tx.objectStore(INDEX).put({ ...entry, name }, id)
  })
}

export async function deleteTexture(id: string): Promise<void> {
  await run('readwrite', (tx) => {
    tx.objectStore(TEXTURES).delete(id)
    tx.objectStore(INDEX).delete(id)
  })
}
