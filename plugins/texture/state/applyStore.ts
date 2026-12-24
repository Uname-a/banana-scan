// SPDX-License-Identifier: AGPL-3.0-only
// The Apply half's state: the layers put on the part, each a texture of the
// library and where it goes, and the tool painting the active one. A
// layer's extent is a mask over the part's vertices, as the marking tools
// mark it: the brush strokes it, the bucket and the smart tool fill it. On a
// part too coarse to paint the vertices are those of a finer copy of it
// (core/partCut), which is held here as how it was cut.

import { create } from 'zustand'
import { cutVertices, type PartCut } from '../core/partCut'
import type { FalloffCurve, Layer, Mapping, Placement } from '../core/types'

export type ApplyTool = 'brush' | 'bucket' | 'smart' | 'place'
export type BucketMode = 'angle' | 'surface'

/** A layer as the panel keeps it: the core's Layer but for the texture
 *  itself, which is named by its library id and read when it is needed. */
export interface LayerState extends Omit<Layer, 'texture'> {
  textureId: string
  /** The marking colour the layer is painted in. */
  color: string
  /** 1 where the layer goes, one byte per vertex of the part — of its finer
   *  copy when there is one. */
  mask: Uint8Array
}

/** Colours the layers are marked in, in turn; far enough apart to tell. */
export const LAYER_COLORS = ['#e0a526', '#3fa7d6', '#d1495b', '#59cd90', '#9b72cf', '#ee964b'] as const

const DEFAULT_PLACEMENT: Placement = { scale: [1, 1], rotationDeg: 0, offset: [0, 0] }
const DEFAULT_MAPPING: Mapping = { kind: 'triplanar' } as Mapping

interface ApplyState {
  layers: LayerState[]
  active: number | null
  tool: ApplyTool | null
  bucketMode: BucketMode
  /** The bucket by angle's limit, degrees from one vertex's normal to the next. */
  bucketAngle: number
  /** The finer copy of the part the layers are on, or null for the part
   *  itself. */
  cut: PartCut | null
  /** The part is to be painted as it is, however coarse. */
  asIs: boolean
  /** The vertex count the masks were made for, the copy's when there is one: a part replaced with another
   *  of a different size leaves the masks meaningless. */
  vertexCount: number
  nextId: number

  /** A new layer of a library texture, made active; its mask empty. */
  addLayer: (textureId: string, name: string, vertexCount: number) => number
  removeLayer: (id: number) => void
  setActive: (id: number | null) => void
  updateLayer: (id: number, patch: Partial<Omit<LayerState, 'id' | 'mask'>>) => void
  /** The active layer's mask set to these vertices. */
  setMask: (id: number, vertices: Uint32Array, vertexCount: number) => void
  /** These vertices added to (or, with `erase`, taken from) a layer's mask. */
  fill: (id: number, vertices: Uint32Array, erase?: boolean) => void
  moveLayer: (id: number, by: -1 | 1) => void
  setTool: (tool: ApplyTool | null) => void
  setBucketMode: (mode: BucketMode) => void
  setBucketAngle: (deg: number) => void
  /** The layers moved onto a finer copy of the part, or off it with null:
   *  `masks` are theirs on it, in order. */
  setPart: (cut: PartCut | null, masks: Uint8Array[], vertexCount: number) => void
  setAsIs: (asIs: boolean) => void
  /** The part was replaced: the copy goes, and masks of another vertex count are cleared. */
  partChanged: (vertexCount: number) => void
  reset: () => void
}

/** The vertices a mask holds. */
export function maskVertices(mask: Uint8Array): Uint32Array {
  let n = 0
  for (let i = 0; i < mask.length; i++) n += mask[i]
  const out = new Uint32Array(n)
  let k = 0
  for (let i = 0; i < mask.length; i++) if (mask[i]) out[k++] = i
  return out
}

/** How many vertices a mask holds. */
export function maskCount(mask: Uint8Array): number {
  let n = 0
  for (let i = 0; i < mask.length; i++) n += mask[i]
  return n
}

const INITIAL = {
  layers: [] as LayerState[],
  active: null as number | null,
  tool: null as ApplyTool | null,
  bucketMode: 'surface' as BucketMode,
  bucketAngle: 30,
  cut: null as PartCut | null,
  asIs: false,
  vertexCount: 0,
  nextId: 1,
}

export const useApply = create<ApplyState>((set, get) => ({
  ...INITIAL,

  addLayer: (textureId, name, vertexCount) => {
    const s = get()
    const id = s.nextId
    const layer: LayerState = {
      id,
      name,
      textureId,
      mapping: DEFAULT_MAPPING,
      placement: DEFAULT_PLACEMENT,
      direction: 'out',
      blend: 'cover',
      falloff: { distance: 0, curve: 'smooth' as FalloffCurve },
      visible: true,
      color: LAYER_COLORS[s.layers.length % LAYER_COLORS.length],
      mask: new Uint8Array(vertexCount),
    }
    set({ layers: [...s.layers, layer], active: id, nextId: s.nextId + 1, vertexCount, tool: s.tool ?? 'brush' })
    return id
  },
  removeLayer: (id) =>
    set((s) => {
      const layers = s.layers.filter((l) => l.id !== id)
      return { layers, active: s.active === id ? (layers.at(-1)?.id ?? null) : s.active, tool: layers.length ? s.tool : null }
    }),
  setActive: (active) => set({ active }),
  updateLayer: (id, patch) => set((s) => ({ layers: s.layers.map((l) => (l.id === id ? { ...l, ...patch } : l)) })),
  setMask: (id, vertices, vertexCount) =>
    set((s) => ({
      layers: s.layers.map((l) => {
        if (l.id !== id) return l
        const mask = new Uint8Array(vertexCount)
        for (const v of vertices) if (v < vertexCount) mask[v] = 1
        return { ...l, mask }
      }),
    })),
  fill: (id, vertices, erase = false) =>
    set((s) => ({
      layers: s.layers.map((l) => {
        if (l.id !== id) return l
        const mask = l.mask.slice()
        const to = erase ? 0 : 1
        for (const v of vertices) if (v < mask.length) mask[v] = to
        return { ...l, mask }
      }),
    })),
  moveLayer: (id, by) =>
    set((s) => {
      const i = s.layers.findIndex((l) => l.id === id)
      const j = i + by
      if (i < 0 || j < 0 || j >= s.layers.length) return {}
      const layers = s.layers.slice()
      ;[layers[i], layers[j]] = [layers[j], layers[i]]
      return { layers }
    }),
  setTool: (tool) => set({ tool }),
  setBucketMode: (bucketMode) => set({ bucketMode }),
  setBucketAngle: (bucketAngle) => set({ bucketAngle: Math.min(89, Math.max(1, bucketAngle)) }),
  setPart: (cut, masks, vertexCount) =>
    set((s) => ({ cut, vertexCount: cut ? cutVertices(cut) : vertexCount, layers: s.layers.map((l, i) => ({ ...l, mask: masks[i] })) })),
  setAsIs: (asIs) => set({ asIs }),
  partChanged: (vertexCount) =>
    set((s) =>
      (s.cut ? s.cut.base : s.vertexCount) === vertexCount
        ? {}
        : { vertexCount, cut: null, asIs: false, layers: s.layers.map((l) => ({ ...l, mask: new Uint8Array(vertexCount) })) },
    ),
  reset: () => set({ ...INITIAL }),
}))

/** The active layer, or null. */
export const activeLayer = (s: Pick<ApplyState, 'layers' | 'active'> = useApply.getState()) => s.layers.find((l) => l.id === s.active) ?? null
