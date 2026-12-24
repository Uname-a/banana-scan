// SPDX-License-Identifier: AGPL-3.0-only
// i18n-ok-file: English from before the workspace had a word list (../words), to be moved there.
// What the library's buttons and the agent's texture.* library commands do:
// open a .bananatex or a height-map image into the library, make one of the
// generated starter set, save one as a file, rename and delete. Each keeps
// the panel's list (libraryStore) in step with the browser's store
// (library.ts), and the textures in use are cached here so a layer's
// texture is read from IndexedDB once.

import { decodePng, TextureFormatError } from '../core/png'
import { textureFromImage, textureToPng, type ImageSamples } from '../core/heightImage'
import { makeProcedural, type ProceduralKind, type ProceduralValues } from '../core/procedural'
import { readTextureFile, writeTextureFile } from '../core/textureFile'
import type { Texture } from '../core/types'
import type { BuiltFile } from '../../../src/app/exports'
import { useLibrary } from '../state/libraryStore'
import { deleteTexture, listTextures, loadTexture, renameTexture, saveTexture, type LibraryEntry } from './library'

/** The file extension a texture is saved under. */
export const TEXTURE_EXTENSION = 'bananatex'

const cache = new Map<string, Texture>()

/** Read the library's list again into the panel. */
export async function refreshLibrary(): Promise<LibraryEntry[]> {
  const entries = await listTextures()
  useLibrary.getState().setEntries(entries)
  return entries
}

/** A texture already read, or undefined: what a synchronous reader — the
 *  project's save — can have. The workspace reads every layer's texture
 *  as the layer is made (useTexturePlugin), so it is there. */
export const cachedTexture = (id: string): Texture | undefined => cache.get(id)

/** A texture of the library, whole — from the cache once it has been read. */
export async function textureOf(id: string): Promise<Texture> {
  const kept = cache.get(id)
  if (kept) return kept
  const t = await loadTexture(id)
  if (!t) throw new Error('That texture is no longer in the library.')
  cache.set(id, t)
  return t
}

/** Keep a texture in the library and pick it. */
export async function addTexture(texture: Texture): Promise<LibraryEntry> {
  const entry = await saveTexture(texture)
  cache.set(entry.id, texture)
  await refreshLibrary()
  useLibrary.getState().pick(entry.id)
  return entry
}

const isPng = (bytes: Uint8Array) => bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47

/** An image the browser decodes (JPEG, WebP, an 8-bit PNG) as RGBA samples. */
async function browserImage(bytes: Uint8Array): Promise<ImageSamples> {
  const bitmap = await createImageBitmap(new Blob([bytes as BlobPart]))
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('This browser cannot read the image.')
  ctx.drawImage(bitmap, 0, 0)
  const data = ctx.getImageData(0, 0, bitmap.width, bitmap.height).data
  return { width: bitmap.width, height: bitmap.height, channels: 4, bitDepth: 8, samples: data }
}

/** How an image is read as a texture: its size and the depth of white over
 *  black, mm. */
export interface ImageImport {
  width: number
  height?: number
  depth: number
  invert?: boolean
}

/** A height-map image into the library. A PNG is read by the app's own
 *  decoder, which keeps 16 bits; anything else the browser decodes. */
export async function importImage(name: string, bytes: Uint8Array, how: ImageImport): Promise<LibraryEntry> {
  const image: ImageSamples = isPng(bytes) ? decodePng(bytes) : await browserImage(bytes)
  const stem = name.replace(/\.[^.]+$/, '')
  return addTexture(textureFromImage(image, { ...how, name: stem }))
}

/** A .bananatex into the library. */
export async function openTextureBytes(bytes: Uint8Array): Promise<LibraryEntry> {
  const { texture } = readTextureFile(bytes)
  return addTexture(texture)
}

/** One of the generated starter set into the library. */
export async function makeStarter(kind: ProceduralKind, params?: ProceduralValues, name?: string): Promise<LibraryEntry> {
  const t = makeProcedural({ kind, params })
  return addTexture(name ? { ...t, name } : t)
}

/** A texture of the library as a .bananatex file. */
export async function textureFileOf(id: string, raw = true): Promise<BuiltFile> {
  const t = await textureOf(id)
  const stem = t.name.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'texture'
  const name = `${stem}.${TEXTURE_EXTENSION}`
  return { name, mimeType: 'application/zip', bytes: writeTextureFile(t, { raw }), status: `Texture saved as ${name}` }
}

/** A texture of the library as a 16-bit greyscale PNG height map, white
 *  high. A PNG holds neither the tile's size nor its depth: the status says
 *  them, in `len`'s words, for whoever opens it elsewhere. */
export async function texturePngOf(id: string, len: (mm: number) => string): Promise<BuiltFile> {
  const t = await textureOf(id)
  const png = textureToPng(t, { bitDepth: 16 })
  const stem = t.name.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'texture'
  const name = `${stem}.png`
  return {
    name,
    mimeType: 'image/png',
    bytes: png.bytes,
    status: `Height map saved as ${name}: the tile is ${len(png.width)} by ${len(png.height)}, black ${len(png.min)} and white ${len(png.max)}.`,
  }
}

export async function renameInLibrary(id: string, name: string): Promise<void> {
  await renameTexture(id, name)
  const kept = cache.get(id)
  if (kept) cache.set(id, { ...kept, name })
  await refreshLibrary()
}

export async function deleteFromLibrary(id: string): Promise<void> {
  await deleteTexture(id)
  cache.delete(id)
  await refreshLibrary()
}

/** A file handed to the workspace — dropped, opened from a link or picked:
 *  a .bananatex goes straight in; an image needs its size and depth, which
 *  the panel asks for (null is answered). */
export async function openTextureFile(file: File): Promise<LibraryEntry | null> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  if (file.name.toLowerCase().endsWith(`.${TEXTURE_EXTENSION}`)) return openTextureBytes(bytes)
  return null
}

/** Why a library action failed, as a person reads it. The file core
 *  answers codes and facts; the words are the panel's. */
export function libraryError(e: unknown): string {
  if (e instanceof TextureFormatError) {
    const c = e.code
    if (c.startsWith('png-')) return 'The image could not be read as a PNG: it is damaged, or of a kind the app does not read.'
    if (c.endsWith('-too-large') || c.includes('limit')) return 'The file is larger than the library takes.'
    if (c === 'texture-unknown-version') return 'The texture was saved by a newer version of Banana Scan — reload the app to open it.'
    if (c.startsWith('texture-') || c.startsWith('zip-')) return 'The file is not a texture this app can read, or it is damaged.'
    if (c.startsWith('image-')) return 'The image has no channel to read heights from.'
    return `The texture could not be read (${c}).`
  }
  if (e instanceof DOMException && e.name === 'QuotaExceededError') return 'The browser has no room left for the library: delete a texture, or save it as a file.'
  return e instanceof Error ? e.message : String(e)
}
