// SPDX-License-Identifier: AGPL-3.0-only
// The texture file, `.bananatex` (section 5 of docs/texture-plan.md): a zip
// holding the manifest, the tile as a 16-bit greyscale PNG, a shaded
// preview, and optionally the grid as extracted. A zip with a PNG inside so
// any tool can open it and the PNG alone is a height map others take; the
// manifest says what the PNG cannot, the tile's size and depth in mm.
// Reading trusts nothing: every member's size is checked in the zip's
// directory before it is inflated (as the project file does), and every
// size the manifest gives is checked against the members.

import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate'
import type { CleanStep, HeightField, Period, SurfaceStats, Texture, TextureSource } from './types'
import { decodePng, encodePng, TextureFormatError, type PngLimits } from './png'
import { fieldFromLevels, quantiseField } from './heightImage'

export const MANIFEST_MEMBER = 'texture.json'
export const HEIGHT_MEMBER = 'height.png'
export const PREVIEW_MEMBER = 'preview.png'
export const RAW_MEMBER = 'raw.f32'

export type ZeroLevel = 'mean' | 'floor' | 'peak'

/** `texture.json`, version 1. Lengths in mm. */
export interface TextureManifest {
  format: 'bananatex'
  version: 1
  name: string
  tile: { width: number; height: number; cols: number; rows: number }
  depth: { min: number; max: number; zero: ZeroLevel }
  tiles: { u: boolean; v: boolean }
  period?: Period
  /** As section 5 shows, with the narrowest feature beside them when the
   *  texture knows it. */
  stats?: { sa: number; sq: number; sz: number; maxSlopeDeg: number; narrowest?: number }
  source?: TextureSource
  recipe?: CleanStep[]
  raw?: { file: typeof RAW_MEMBER; cols: number; rows: number; cell: number }
  credit: { author: string; licence: string }
}

export interface TextureFileLimits {
  members: number
  manifestBytes: number
  /** Any one member once inflated. */
  memberBytes: number
  totalBytes: number
  /** Cells of the tile or of the raw grid. */
  cells: number
  png: PngLimits
}

/** A 2000 × 2000 tile is 8 MB as PNG samples and 16 MB as raw float32; a
 *  texture file is a few hundred kB. These leave room for a very large
 *  texture and still refuse a zip that claims gigabytes. */
export const TEXTURE_FILE_LIMITS: TextureFileLimits = {
  members: 16,
  manifestBytes: 4 * 1024 * 1024,
  memberBytes: 256 * 1024 * 1024,
  totalBytes: 600 * 1024 * 1024,
  cells: 64 * 1024 * 1024,
  png: { side: 32_768, pixels: 64 * 1024 * 1024, inflatedBytes: 256 * 1024 * 1024 },
}

const PREVIEW_SIDE = 256

/** A manifest while it is put together: the credit comes last in the
 *  written order, so it is added last. */
type Building = Omit<TextureManifest, 'credit'> & { credit?: TextureManifest['credit'] }

/** Lengths to a nanometre in the manifest: a tile's width read back as
 *  cols × (width / cols) can come out a hair off in its last bit, and the
 *  manifest is to read the same each time it is written. */
function nm(x: number): number {
  return Math.round(x * 1e9) / 1e9
}

function zeroOf(texture: Texture, min: number, max: number): ZeroLevel {
  const steps = texture.recipe ?? []
  for (let i = steps.length - 1; i >= 0; i--) {
    const s = steps[i]
    if (s.step === 'depth' && s.zero) return s.zero
  }
  if (min >= 0 && max > 0) return 'floor'
  if (max <= 0 && min < 0) return 'peak'
  return 'mean'
}

function checkField(field: HeightField, what: string, limits: TextureFileLimits): void {
  const { cols, rows, cell, heights } = field
  if (!Number.isInteger(cols) || !Number.isInteger(rows) || cols < 1 || rows < 1 || !(cell > 0) || !Number.isFinite(cell)) {
    throw new TextureFormatError('texture-bad-grid', { grid: what, cols, rows, cell })
  }
  if (cols * rows > limits.cells) throw new TextureFormatError('texture-too-large', { grid: what, cols, rows, limit: limits.cells })
  if (heights.length !== cols * rows) throw new TextureFormatError('texture-bad-grid', { grid: what, expected: cols * rows, found: heights.length })
}

/** The manifest for a texture, the depth range from its heights. */
export function textureManifest(texture: Texture): TextureManifest {
  const { field } = texture
  checkField(field, 'tile', TEXTURE_FILE_LIMITS)
  let min = Infinity
  let max = -Infinity
  for (let i = 0; i < field.heights.length; i++) {
    const h = field.heights[i]
    if (!Number.isFinite(h)) throw new TextureFormatError('texture-empty-cell', { cell: i })
    if (h < min) min = h
    if (h > max) max = h
  }
  const manifest: Building = {
    format: 'bananatex',
    version: 1,
    name: texture.name,
    tile: { width: nm(field.cols * field.cell), height: nm(field.rows * field.cell), cols: field.cols, rows: field.rows },
    depth: { min, max, zero: zeroOf(texture, min, max) },
    tiles: { u: texture.tiles.u, v: texture.tiles.v },
  }
  if (texture.period) manifest.period = { a: [...texture.period.a], b: [...texture.period.b], confidence: texture.period.confidence }
  if (texture.stats) {
    const { sa, sq, sz, maxSlopeDeg, narrowest } = texture.stats
    manifest.stats = { sa, sq, sz, maxSlopeDeg }
    if (Number.isFinite(narrowest)) manifest.stats.narrowest = narrowest
  }
  if (texture.source) manifest.source = { ...texture.source }
  if (texture.recipe) manifest.recipe = texture.recipe.map((s) => ({ ...s }))
  if (texture.raw) manifest.raw = { file: RAW_MEMBER, cols: texture.raw.cols, rows: texture.raw.rows, cell: texture.raw.cell }
  manifest.credit = { author: texture.credit?.author ?? '', licence: texture.credit?.licence ?? '' }
  return manifest as TextureManifest
}

/** A small shaded picture of the tile, 8-bit grey, at most `maxSide` pixels
 *  on its long side, row by row from the high v: the heights averaged down
 *  to the picture's pixels, then lit from the upper left. A texture is
 *  shallow against its width, so the relief is exaggerated until its slopes
 *  average 45° — enough to read the pattern in a thumbnail whatever its
 *  depth. */
export function shadeField(field: HeightField, tiles: { u: boolean; v: boolean }, maxSide = PREVIEW_SIDE): { width: number; height: number; pixels: Uint8Array } {
  const { cols, rows, cell, heights } = field
  const scale = Math.min(1, maxSide / Math.max(cols, rows))
  const pw = Math.max(1, Math.round(cols * scale))
  const ph = Math.max(1, Math.round(rows * scale))
  const small = new Float64Array(pw * ph)
  for (let y = 0; y < ph; y++) {
    const r0 = Math.floor((y * rows) / ph)
    const r1 = Math.max(r0 + 1, Math.floor(((y + 1) * rows) / ph))
    for (let x = 0; x < pw; x++) {
      const c0 = Math.floor((x * cols) / pw)
      const c1 = Math.max(c0 + 1, Math.floor(((x + 1) * cols) / pw))
      let s = 0
      let n = 0
      for (let r = r0; r < r1; r++) {
        for (let c = c0; c < c1; c++) {
          const h = heights[r * cols + c]
          if (Number.isFinite(h)) {
            s += h
            n++
          }
        }
      }
      small[y * pw + x] = n ? s / n : 0
    }
  }
  const du = (cell * cols) / pw
  const dv = (cell * rows) / ph
  const gu = new Float64Array(pw * ph)
  const gv = new Float64Array(pw * ph)
  let sum = 0
  for (let y = 0; y < ph; y++) {
    for (let x = 0; x < pw; x++) {
      const xl = x > 0 ? x - 1 : tiles.u ? pw - 1 : x
      const xr = x < pw - 1 ? x + 1 : tiles.u ? 0 : x
      const yl = y > 0 ? y - 1 : tiles.v ? ph - 1 : y
      const yr = y < ph - 1 ? y + 1 : tiles.v ? 0 : y
      const spanU = (xr === x || xl === x ? 1 : 2) * du
      const spanV = (yr === y || yl === y ? 1 : 2) * dv
      const a = pw > 1 ? (small[y * pw + xr] - small[y * pw + xl]) / spanU : 0
      const b = ph > 1 ? (small[yr * pw + x] - small[yl * pw + x]) / spanV : 0
      gu[y * pw + x] = a
      gv[y * pw + x] = b
      sum += a * a + b * b
    }
  }
  const rms = Math.sqrt(sum / (pw * ph))
  const exaggerate = rms > 1e-12 ? 1 / rms : 1
  // Light from the upper left of the picture: low u, high v, and above.
  const lu = -1
  const lv = 1
  const lz = 1.4
  const ll = Math.hypot(lu, lv, lz)
  const pixels = new Uint8Array(pw * ph)
  for (let y = 0; y < ph; y++) {
    for (let x = 0; x < pw; x++) {
      const a = gu[y * pw + x] * exaggerate
      const b = gv[y * pw + x] * exaggerate
      const lambert = Math.max(0, (-a * lu - b * lv + lz) / (Math.hypot(a, b, 1) * ll))
      pixels[(ph - 1 - y) * pw + x] = Math.round(255 * (0.15 + 0.85 * lambert))
    }
  }
  return { width: pw, height: ph, pixels }
}

function rawBytes(field: HeightField): Uint8Array {
  const out = new Uint8Array(field.heights.length * 4)
  const view = new DataView(out.buffer)
  for (let i = 0; i < field.heights.length; i++) view.setFloat32(4 * i, field.heights[i], true)
  return out
}

export interface WriteOptions {
  /** Keep the grid as extracted, when the texture has one. Default true. */
  raw?: boolean
}

/** The texture as `.bananatex` bytes. The PNGs are stored, not deflated a
 *  second time; the manifest and the raw grid are deflated. */
export function writeTextureFile(texture: Texture, options: WriteOptions = {}): Uint8Array {
  const keepRaw = (options.raw ?? true) && !!texture.raw
  const manifest = textureManifest(keepRaw ? texture : { ...texture, raw: undefined })
  const { samples } = quantiseField(texture.field, 16)
  const height = encodePng({ width: texture.field.cols, height: texture.field.rows, channels: 1, bitDepth: 16, samples })
  const shade = shadeField(texture.field, texture.tiles)
  const preview = encodePng({ width: shade.width, height: shade.height, channels: 1, bitDepth: 8, samples: shade.pixels })
  const entries: Zippable = {
    [MANIFEST_MEMBER]: [strToU8(JSON.stringify(manifest, null, 2)), { level: 6 }],
    [HEIGHT_MEMBER]: [height, { level: 0 }],
    [PREVIEW_MEMBER]: [preview, { level: 0 }],
  }
  if (keepRaw) {
    checkField(texture.raw!, 'raw', TEXTURE_FILE_LIMITS)
    entries[RAW_MEMBER] = [rawBytes(texture.raw!), { level: 6 }]
  }
  return zipSync(entries)
}

/** The members asked for, each refused before it is inflated if the zip's
 *  directory says it is larger than `sizes` allows it (or than the limits
 *  do), duplicates and other compressions refused, other members skipped. */
function unzipMembers(bytes: Uint8Array, wanted: Record<string, number>, limits: TextureFileLimits): Record<string, Uint8Array> {
  const seen = new Set<string>()
  let members = 0
  let total = 0
  try {
    return unzipSync(bytes, {
      filter: ({ name, size, originalSize, compression }) => {
        if (++members > limits.members) throw new TextureFormatError('texture-too-many-members', { members, limit: limits.members })
        if (!Object.hasOwn(wanted, name)) return false
        if (seen.has(name)) throw new TextureFormatError('texture-duplicate-member', { member: name })
        seen.add(name)
        if (compression !== 0 && compression !== 8) throw new TextureFormatError('texture-bad-compression', { member: name, compression })
        // A stored member comes out as its stored bytes whatever size it
        // declares; a deflated one into a buffer of the size it declares,
        // which fflate allocates and stops at — so that size is what counts,
        // even where deflate made the member a little larger than it.
        const expanded = compression === 0 ? Math.max(size, originalSize) : originalSize
        total += expanded
        if (expanded > wanted[name] || total > limits.totalBytes) {
          throw new TextureFormatError('texture-member-too-large', { member: name, bytes: expanded, limit: Math.min(wanted[name], limits.totalBytes) })
        }
        return true
      },
    })
  } catch (error) {
    if (error instanceof TextureFormatError) throw error
    throw new TextureFormatError('texture-not-a-zip')
  }
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const isCount = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 1

function bad(field: string, found?: unknown): never {
  throw new TextureFormatError('texture-bad-manifest', { field, found: JSON.stringify(found) ?? 'undefined' })
}

const STEP_NAMES = new Set(['level', 'denoise', 'spikes', 'holes', 'seams', 'depth', 'resize', 'turn'])

/** A recipe as written: each step an object naming a step this build knows,
 *  its other values numbers, words, flags or pairs of numbers. Values a
 *  later build reads are kept as they are. */
function checkRecipe(v: unknown): CleanStep[] {
  if (!Array.isArray(v)) bad('recipe', v)
  return v.map((step, i) => {
    if (!isObject(step) || typeof step.step !== 'string' || !STEP_NAMES.has(step.step)) bad(`recipe[${i}].step`, isObject(step) ? step.step : step)
    for (const [key, value] of Object.entries(step)) {
      const ok = typeof value === 'string' || typeof value === 'boolean' || isNumber(value) ||
        (Array.isArray(value) && value.length === 2 && value.every(isNumber))
      if (!ok) bad(`recipe[${i}].${key}`, value)
    }
    return { ...step } as unknown as CleanStep
  })
}

/** Check the parsed manifest and build it afresh in the written order, so
 *  nothing but what version 1 names comes through. */
export function validateManifest(v: unknown, limits: TextureFileLimits = TEXTURE_FILE_LIMITS): TextureManifest {
  if (!isObject(v) || v.format !== 'bananatex') throw new TextureFormatError('texture-not-bananatex')
  if (v.version !== 1) throw new TextureFormatError('texture-unknown-version', { version: JSON.stringify(v.version) ?? 'undefined' })
  if (typeof v.name !== 'string') bad('name', v.name)
  const tile = v.tile
  if (!isObject(tile) || !isNumber(tile.width) || !isNumber(tile.height) || !(tile.width > 0) || !(tile.height > 0) ||
      !isCount(tile.cols) || !isCount(tile.rows)) bad('tile', tile)
  if (tile.cols * tile.rows > limits.cells) throw new TextureFormatError('texture-too-large', { grid: 'tile', cols: tile.cols, rows: tile.rows, limit: limits.cells })
  const cell = tile.width / tile.cols
  if (Math.abs(tile.rows * cell - tile.height) > 1e-6 * tile.height + 1e-9) {
    throw new TextureFormatError('texture-cells-not-square', { width: tile.width, height: tile.height, cols: tile.cols, rows: tile.rows })
  }
  const depth = v.depth
  if (!isObject(depth) || !isNumber(depth.min) || !isNumber(depth.max) || depth.max < depth.min ||
      (depth.zero !== 'mean' && depth.zero !== 'floor' && depth.zero !== 'peak')) bad('depth', depth)
  const tiles = v.tiles
  if (!isObject(tiles) || typeof tiles.u !== 'boolean' || typeof tiles.v !== 'boolean') bad('tiles', tiles)
  const out: Building = {
    format: 'bananatex',
    version: 1,
    name: v.name,
    tile: { width: tile.width, height: tile.height, cols: tile.cols, rows: tile.rows },
    depth: { min: depth.min, max: depth.max, zero: depth.zero as ZeroLevel },
    tiles: { u: tiles.u, v: tiles.v },
  }
  if (v.period !== undefined) {
    const p = v.period
    const pair = (q: unknown): q is [number, number] => Array.isArray(q) && q.length === 2 && q.every(isNumber)
    if (!isObject(p) || !pair(p.a) || !pair(p.b) || !isNumber(p.confidence)) bad('period', p)
    out.period = { a: [p.a[0], p.a[1]], b: [p.b[0], p.b[1]], confidence: p.confidence }
  }
  if (v.stats !== undefined) {
    const s = v.stats
    if (!isObject(s) || !isNumber(s.sa) || !isNumber(s.sq) || !isNumber(s.sz) || !isNumber(s.maxSlopeDeg) ||
        (s.narrowest !== undefined && !isNumber(s.narrowest))) bad('stats', s)
    out.stats = { sa: s.sa, sq: s.sq, sz: s.sz, maxSlopeDeg: s.maxSlopeDeg }
    if (s.narrowest !== undefined) out.stats.narrowest = s.narrowest as number
  }
  if (v.source !== undefined) {
    const s = v.source
    if (!isObject(s)) bad('source', s)
    const source: TextureSource = {}
    for (const key of ['scan', 'base', 'app', 'made'] as const) {
      if (s[key] === undefined) continue
      if (typeof s[key] !== 'string') bad(`source.${key}`, s[key])
      source[key] = s[key] as string
    }
    for (const key of ['cell', 'noise'] as const) {
      if (s[key] === undefined) continue
      if (!isNumber(s[key])) bad(`source.${key}`, s[key])
      source[key] = s[key] as number
    }
    out.source = source
  }
  if (v.recipe !== undefined) out.recipe = checkRecipe(v.recipe)
  if (v.raw !== undefined) {
    const r = v.raw
    if (!isObject(r) || r.file !== RAW_MEMBER || !isCount(r.cols) || !isCount(r.rows) || !isNumber(r.cell) || !(r.cell > 0)) bad('raw', r)
    if (r.cols * r.rows > limits.cells) throw new TextureFormatError('texture-too-large', { grid: 'raw', cols: r.cols, rows: r.rows, limit: limits.cells })
    out.raw = { file: RAW_MEMBER, cols: r.cols, rows: r.rows, cell: r.cell }
  }
  const credit = v.credit ?? { author: '', licence: '' }
  if (!isObject(credit) || typeof credit.author !== 'string' || typeof credit.licence !== 'string') bad('credit', credit)
  out.credit = { author: credit.author, licence: credit.licence }
  return out as TextureManifest
}

function readManifest(bytes: Uint8Array, limits: TextureFileLimits, alsoPreview: boolean): { manifest: TextureManifest; preview?: Uint8Array } {
  const wanted: Record<string, number> = { [MANIFEST_MEMBER]: limits.manifestBytes }
  if (alsoPreview) wanted[PREVIEW_MEMBER] = limits.memberBytes
  const files = unzipMembers(bytes, wanted, limits)
  const raw = files[MANIFEST_MEMBER]
  if (!raw) throw new TextureFormatError('texture-missing-member', { member: MANIFEST_MEMBER })
  let parsed: unknown
  try {
    parsed = JSON.parse(strFromU8(raw))
  } catch {
    throw new TextureFormatError('texture-bad-json', { member: MANIFEST_MEMBER })
  }
  return { manifest: validateManifest(parsed, limits), preview: files[PREVIEW_MEMBER] }
}

/** The manifest and the preview PNG's bytes alone, for a library listing:
 *  the height map is not inflated. */
export function readTextureSummary(bytes: Uint8Array, limits: TextureFileLimits = TEXTURE_FILE_LIMITS): { manifest: TextureManifest; preview: Uint8Array | null } {
  const { manifest, preview } = readManifest(bytes, limits, true)
  return { manifest, preview: preview ?? null }
}

/** Read a `.bananatex` back to a texture, with its manifest as read. The
 *  manifest is read first, so the height map and the raw grid are each
 *  held to the size it gives them before they are inflated. */
export function readTextureFile(bytes: Uint8Array, limits: TextureFileLimits = TEXTURE_FILE_LIMITS): { texture: Texture; manifest: TextureManifest } {
  const { manifest } = readManifest(bytes, limits, false)
  const { cols, rows } = manifest.tile
  // A 16-bit grey PNG of the tile cannot be larger than its samples, a
  // filter byte a row and the zlib and chunk framing round them, unless it
  // carries chunks a reader skips; those get a megabyte.
  const pngBound = Math.min(limits.memberBytes, rows * (2 * cols + 1) * 1.01 + (1 << 20))
  const wanted: Record<string, number> = { [HEIGHT_MEMBER]: pngBound }
  if (manifest.raw) wanted[RAW_MEMBER] = manifest.raw.cols * manifest.raw.rows * 4
  const files = unzipMembers(bytes, wanted, limits)
  const heightPng = files[HEIGHT_MEMBER]
  if (!heightPng) throw new TextureFormatError('texture-missing-member', { member: HEIGHT_MEMBER })
  const image = decodePng(heightPng, limits.png)
  if (image.channels !== 1) throw new TextureFormatError('texture-height-not-grey', { channels: image.channels })
  if (image.width !== cols || image.height !== rows) {
    throw new TextureFormatError('texture-size-mismatch', { member: HEIGHT_MEMBER, width: image.width, height: image.height, cols, rows })
  }
  const cell = manifest.tile.width / cols
  const full = image.bitDepth === 16 ? 65535 : 255
  const field = fieldFromLevels(image.samples, cols, rows, cell, manifest.depth.min, manifest.depth.max, full)

  const texture: Texture = {
    name: manifest.name,
    field,
    tiles: { u: manifest.tiles.u, v: manifest.tiles.v },
  }
  if (manifest.period) texture.period = { a: [...manifest.period.a], b: [...manifest.period.b], confidence: manifest.period.confidence }
  if (manifest.stats && manifest.stats.narrowest !== undefined) {
    const { sa, sq, sz, maxSlopeDeg, narrowest } = manifest.stats
    texture.stats = { sa, sq, sz, maxSlopeDeg, narrowest } satisfies SurfaceStats
  }
  if (manifest.source) texture.source = { ...manifest.source }
  if (manifest.recipe) texture.recipe = manifest.recipe.map((s) => ({ ...s }))
  if (manifest.raw) {
    const data = files[RAW_MEMBER]
    if (!data) throw new TextureFormatError('texture-missing-member', { member: RAW_MEMBER })
    const expected = manifest.raw.cols * manifest.raw.rows * 4
    if (data.length !== expected) throw new TextureFormatError('texture-size-mismatch', { member: RAW_MEMBER, bytes: data.length, expected })
    const heights = new Float32Array(expected / 4)
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
    for (let i = 0; i < heights.length; i++) heights[i] = view.getFloat32(4 * i, true)
    texture.raw = { cols: manifest.raw.cols, rows: manifest.raw.rows, cell: manifest.raw.cell, heights }
  }
  texture.credit = { ...manifest.credit }
  return { texture, manifest }
}
