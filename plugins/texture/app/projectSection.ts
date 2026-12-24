// SPDX-License-Identifier: AGPL-3.0-only
// i18n-ok-file: English from before the workspace had a word list (../words), to be moved there.
// The Texture workspace's part of a project file, under the key `texture`:
// which half was open and the Apply half's layers. Each layer's mask is a
// member of its own, a byte per vertex of the part — kept only with the
// scan, which it is about — and each texture a layer uses goes in as a
// .bananatex member, so the project opens on another computer whose library
// lacks it: it is put back into the library there. Layers on a finer copy
// of the part keep how it was cut (core/partCut) as two members more. Absent in projects saved
// before the workspace existed, and in one saved with nothing of it to keep.

import type { ProjectSection } from '../../../src/app/projectSections'
import { array, fields, invalid, isMemberName, object, vector } from '../../../src/core/project/validation'
import { cutVertices, soundCut, type PartCut } from '../core/partCut'
import { readTextureFile, writeTextureFile } from '../core/textureFile'
import { LAYER_COLORS, useApply, type LayerState } from '../state/applyStore'
import type { Mapping } from '../core/types'
import { TEXTURE_HALVES, useTexture, type TextureHalf } from '../state/textureStore'
import { cachedTexture, refreshLibrary } from './libraryActions'
import { loadTexture, saveTexture } from './library'

interface LayerPart {
  id: number
  name: string
  textureId: string
  /** The member holding the texture, or null when it was not in hand at
   *  the save: the library is looked in on open. */
  texture: string | null
  mask: string
  color: string
  visible: boolean
  direction: LayerState['direction']
  blend: LayerState['blend']
  depth?: number
  placement: LayerState['placement']
  falloff: LayerState['falloff']
  /** How the tile goes on; triplanar when absent. A uv mapping is not kept. */
  mapping?: Exclude<Mapping, { kind: 'uv' }>
}

export interface TexturePart {
  half: TextureHalf
  layers?: LayerPart[]
  active?: number | null
  /** The vertex count the masks are for. */
  vertexCount?: number
  /** The finer copy of the part the layers are on; absent on the part
   *  itself. */
  cut?: { edge: number; base: number; print: number; parents: string; indices: string }
}

const CUT_PARENTS = 'texture-part-parents.u32'
const CUT_INDICES = 'texture-part-indices.u32'

const bytesOf = (a: Uint32Array) => new Uint8Array(a.buffer, a.byteOffset, a.byteLength).slice()
const wordsOfBytes = (b: Uint8Array) => new Uint32Array(b.slice().buffer)

/** The copy as read from a file, checked. */
function cutOf(value: unknown, members: ReadonlyMap<string, Uint8Array>): PartCut {
  const c = object(value, 'texture.cut')
  fields(c, 'edge base print', 'number', 'texture.cut')
  const read = (name: 'parents' | 'indices') => {
    const member = c[name]
    const bytes = typeof member === 'string' && isMemberName(member) ? members.get(member) : undefined
    if (!bytes || bytes.length % 4 !== 0) invalid(`texture.cut.${name}`)
    return wordsOfBytes(bytes!)
  }
  const cut: PartCut = { edge: c.edge as number, base: c.base as number, print: c.print as number, parents: read('parents'), indices: read('indices') }
  if (!(cut.edge > 0) || !soundCut(cut)) invalid('texture.cut')
  return cut
}

const textureMember = (id: string) => `texture-${id.replace(/[^\w.-]+/g, '_')}.bananatex`
const maskMember = (id: number) => `texture-layer-${id}.mask`

/** A mapping as read from a file, checked: every vector three numbers. */
function mappingOf(value: unknown, path: string): void {
  const m = object(value, path)
  const vectors = (names: string, optional = '') => {
    for (const n of names.split(' ').filter(Boolean)) vector(m[n], 3, `${path}.${n}`)
    for (const n of optional.split(' ').filter(Boolean)) if (m[n] !== undefined) vector(m[n], 3, `${path}.${n}`)
  }
  switch (m.kind) {
    case 'triplanar':
      if (m.sharpness !== undefined) fields(m, 'sharpness', 'number', path)
      return
    case 'planar':
      return vectors('origin normal', 'u')
    case 'cylindrical':
      vectors('origin axis', 'seam')
      if (m.repeats !== undefined) fields(m, 'repeats', 'number', path)
      return
    case 'unrolled':
      vectors('origin axis', 'front')
      fields(m, 'radius halfAngle', 'number', path)
      return
    case 'flattened':
      return vectors('origin normal u')
    case 'wrapped':
      vectors('origin axis', 'seam')
      fields(m, 'repeats', 'number', path)
      return
    default:
      invalid(`${path}.kind`)
  }
}

const DIRECTIONS = ['out', 'in', 'both'] as const
const BLENDS = ['cover', 'add'] as const
const CURVES = ['linear', 'smooth', 'ease'] as const

export const textureSection: ProjectSection<TexturePart> = {
  key: 'texture',
  collect({ scanSaved, addMember }) {
    const { half } = useTexture.getState()
    const a = useApply.getState()
    // Masks are about the scan's vertices: without the scan they mean nothing.
    const layers = scanSaved ? a.layers : []
    if (half === 'capture' && layers.length === 0) return undefined
    const part: TexturePart = { half }
    if (layers.length > 0) {
      const written = new Set<string>()
      part.layers = layers.map((l) => {
        addMember(maskMember(l.id), l.mask)
        const t = cachedTexture(l.textureId)
        const member = t ? textureMember(l.textureId) : null
        if (t && member && !written.has(member)) {
          addMember(member, writeTextureFile(t, { raw: false }))
          written.add(member)
        }
        return {
          id: l.id,
          name: l.name,
          textureId: l.textureId,
          texture: member,
          mask: maskMember(l.id),
          color: l.color,
          visible: l.visible,
          direction: l.direction,
          blend: l.blend,
          depth: l.depth,
          placement: l.placement,
          falloff: l.falloff,
          mapping: l.mapping.kind === 'uv' ? undefined : l.mapping,
        }
      })
      part.active = a.active
      part.vertexCount = a.vertexCount
      if (a.cut) {
        addMember(CUT_PARENTS, bytesOf(a.cut.parents))
        addMember(CUT_INDICES, bytesOf(a.cut.indices))
        part.cut = { edge: a.cut.edge, base: a.cut.base, print: a.cut.print, parents: CUT_PARENTS, indices: CUT_INDICES }
      }
    }
    return part
  },
  members: (value) => [
    ...(value.layers ?? []).flatMap((l) => (l.texture ? [l.mask, l.texture] : [l.mask])),
    ...(value.cut ? [value.cut.parents, value.cut.indices] : []),
  ],
  prepare(value, ctx) {
    if (value === undefined) {
      return () => {
        useTexture.setState({ half: 'capture' })
        useApply.getState().reset()
      }
    }
    const part = object(value, 'texture')
    fields(part, 'half', 'string', 'texture')
    const half = part.half as TextureHalf
    if (!TEXTURE_HALVES.includes(half)) invalid('texture.half')
    const layers: LayerPart[] = []
    if (part.layers !== undefined) {
      fields(part, 'vertexCount', 'number', 'texture')
      const vertexCount = part.vertexCount as number
      if (!Number.isInteger(vertexCount) || vertexCount < 0) invalid('texture.vertexCount')
      array(part.layers, 'texture.layers').forEach((raw, i) => {
        const path = `texture.layers[${i}]`
        const l = object(raw, path)
        fields(l, 'id', 'number', path)
        fields(l, 'name textureId mask color direction blend', 'string', path)
        fields(l, 'visible', 'boolean', path)
        if (!isMemberName(l.mask as string) || !ctx.members.has(l.mask as string)) invalid(`${path}.mask`)
        if (ctx.members.get(l.mask as string)!.length !== vertexCount) invalid(`${path}.mask`)
        if (l.texture !== null && (typeof l.texture !== 'string' || !isMemberName(l.texture) || !ctx.members.has(l.texture))) invalid(`${path}.texture`)
        if (!DIRECTIONS.includes(l.direction as never)) invalid(`${path}.direction`)
        if (!BLENDS.includes(l.blend as never)) invalid(`${path}.blend`)
        if (l.depth !== undefined && !(typeof l.depth === 'number' && l.depth > 0)) invalid(`${path}.depth`)
        const p = object(l.placement, `${path}.placement`)
        vector(p.scale, 2, `${path}.placement.scale`)
        vector(p.offset, 2, `${path}.placement.offset`)
        fields(p, 'rotationDeg', 'number', `${path}.placement`)
        const f = object(l.falloff, `${path}.falloff`)
        fields(f, 'distance', 'number', `${path}.falloff`)
        if (!CURVES.includes(f.curve as never)) invalid(`${path}.falloff.curve`)
        if (l.mapping !== undefined) mappingOf(l.mapping, `${path}.mapping`)
        layers.push(l as unknown as LayerPart)
      })
    }
    const active = typeof part.active === 'number' && layers.some((l) => l.id === part.active) ? (part.active as number) : (layers.at(-1)?.id ?? null)
    const vertexCount = (part.vertexCount as number | undefined) ?? 0
    const cut = part.cut === undefined ? null : cutOf(part.cut, ctx.members)
    if (cut && cutVertices(cut) !== vertexCount) invalid('texture.cut')
    return () => {
      useTexture.setState({ half })
      useApply.setState({
        layers: layers.map((l, i) => ({
          id: l.id,
          name: l.name,
          textureId: l.textureId,
          color: l.color || LAYER_COLORS[i % LAYER_COLORS.length],
          visible: l.visible,
          direction: l.direction,
          blend: l.blend,
          depth: l.depth,
          placement: l.placement,
          falloff: l.falloff,
          mapping: l.mapping ?? { kind: 'triplanar' },
          mask: ctx.members.get(l.mask)!.slice(),
        })),
        active,
        vertexCount,
        cut,
        asIs: false,
        nextId: layers.reduce((m, l) => Math.max(m, l.id), 0) + 1,
        tool: layers.length ? 'brush' : null,
      })
    }
  },
  async restore(value, ctx) {
    // A texture the library here lacks is put back into it, under its id.
    for (const l of value.layers ?? []) {
      if (!l.texture || (await loadTexture(l.textureId))) continue
      const { texture } = readTextureFile(ctx.members.get(l.texture)!)
      await saveTexture(texture, l.textureId)
    }
    if (value.layers?.length) await refreshLibrary()
  },
  hasContent: (value) => (value.layers?.length ?? 0) > 0,
  holds: (): Record<string, number> => {
    const n = useApply.getState().layers.length
    return n ? { 'texture layers': n } : {}
  },
  watch(changed) {
    const a = useTexture.subscribe((s, prev) => {
      if (s.half !== prev.half) changed()
    })
    const b = useApply.subscribe((s, prev) => {
      if (s.layers !== prev.layers || s.active !== prev.active || s.cut !== prev.cut) changed()
    })
    return () => {
      a()
      b()
    }
  },
}
