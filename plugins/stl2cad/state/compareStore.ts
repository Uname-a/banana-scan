// SPDX-License-Identifier: AGPL-3.0-only
// The deviation between the mesh and the solid, as the workspace shows it:
// the maps measured, whose surface is painted, and how the colours are read.
// The maps stand for one solid of one mesh: built again, they are measured
// again.

import { create } from 'zustand'
import type { FieldScale } from '../../../src/core/field/colormap'
import { deviationScale, type DeviationStats } from '../../../src/core/deviation/deviation'
import type { Vec3 } from '../../../src/core/types'
import { defaultMapTolerance, mapFigures, mapPlaces, mapRange, type MapPlace, type MapSide } from '../core/deviationMap'
import { useStlCad, type BuiltSolid } from './stlCadStore'

/** One side's map: its triangles and the value at each of their vertices. */
export interface SideMap {
  side: MapSide
  positions: Float32Array
  indices: Uint32Array
  /** One for each vertex; null where the triangles are flat. */
  normals: Float32Array | null
  values: Float32Array
  /** The most the solid's triangles stand off its surfaces, mm. */
  within: number
  /** The part's size, mm. */
  size: number
  /** The solid measured. */
  of: BuiltSolid
}

interface CompareState {
  side: MapSide
  maps: Partial<Record<MapSide, SideMap>>
  /** Null for the tolerance the part's size suggests. */
  tolerance: number | null
  /** Half the scale's width, or null for what the map suggests. */
  range: number | null
  bands: number | null
  histogram: boolean
  /** A place looked at: a worst place gone to, or a click's reading. */
  looked: { at: Vec3; value: number } | null
  setSide(side: MapSide): void
  setMap(map: SideMap): void
  setTolerance(mm: number | null): void
  setRange(mm: number | null): void
  setBands(bands: number | null): void
  setHistogram(on: boolean): void
  setLooked(looked: { at: Vec3; value: number } | null): void
}

export const useCompare = create<CompareState>()((set) => ({
  side: 'mesh',
  maps: {},
  tolerance: null,
  range: null,
  bands: null,
  histogram: false,
  looked: null,
  setSide: (side) => set({ side, looked: null }),
  setMap: (map) => set((s) => ({ maps: { ...(s.maps[map.side === 'mesh' ? 'solid' : 'mesh']?.of === map.of ? s.maps : {}), [map.side]: map }, looked: null })),
  setTolerance: (tolerance) => set({ tolerance, looked: null }),
  setRange: (range) => set({ range }),
  setBands: (bands) => set({ bands }),
  setHistogram: (histogram) => set({ histogram }),
  setLooked: (looked) => set({ looked }),
}))

// The maps of a solid that went are a few megabytes nobody can see.
useStlCad.subscribe((s, was) => {
  if (s.solid !== was.solid) useCompare.setState({ maps: {}, looked: null, range: null })
})

/** The map of the solid that stands, on the side shown or the one named. */
export function mapOf(s: Pick<CompareState, 'maps' | 'side'>, solid: BuiltSolid | null, side = s.side): SideMap | null {
  const map = s.maps[side]
  return map && map.of === solid ? map : null
}

/** What a map comes to under the settings that stand. */
export interface MapReading {
  tolerance: number
  stats: DeviationStats
  scale: FieldScale
  places: MapPlace[]
  /** The patches past the tolerance, of which `places` are the worst. */
  found: number
}

export function readingOf(map: SideMap, s: Pick<CompareState, 'tolerance' | 'range' | 'bands'>, places = 8): MapReading {
  const tolerance = s.tolerance ?? defaultMapTolerance(map.size, map.within)
  return {
    tolerance,
    stats: mapFigures(map.values, tolerance),
    scale: deviationScale(s.range ?? mapRange(map.values, tolerance), Infinity, s.bands),
    ...mapPlaces(map, map.values, tolerance, places),
  }
}

/** The farthest of a map, with its sign. */
export const farthest = (s: DeviationStats): number => (Math.abs(s.min) > Math.abs(s.max) ? s.min : s.max)
