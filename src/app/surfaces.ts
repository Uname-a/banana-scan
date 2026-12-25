// SPDX-License-Identifier: AGPL-3.0-only
// The scan surface each fitted element rests on, kept for whoever needs the
// points and not just the fit — a form tolerance's minimum zone, a tolerance
// on a plane's surface (see core/tolerances). A fit result carries its
// region, the vertex indices it was measured on, which the scene takes to
// tint the part, and which of them its cut-off left. This keeps those, so
// the coordinates can be read back off the viewport's own scan buffer — the
// buffer the elements were fitted in, and the one a datum alignment is baked
// into, so the frame comes for free.
//
// A version counter is bumped whenever a surface comes, goes or moves. The
// evaluations that read surfaces hang on it, so a fit that lands after its
// element was listed, or an alignment baked into the buffer after the
// elements moved, is read again rather than shown from the old frame.

import { create } from 'zustand'
import type { MeshBVH } from 'three-mesh-bvh'
import { readCaliper, type CaliperSurface } from '../core/caliper'
import type { CaliperReader, SurfaceSource } from '../core/dimensions'
import { caliperSurface } from '../core/mesh/caliperMesh'
import type { FitOutput } from '../core/types'
import { msg } from '../i18n'
import type { SceneManager } from '../viewer/SceneManager'

const regions = new Map<number, Uint32Array>()
let sceneOf: () => SceneManager | null = () => null

interface SurfaceState {
  version: number
}

/** Bumped whenever a surface comes, goes or moves — subscribe to re-read. */
export const useSurfaces = create<SurfaceState>(() => ({ version: 0 }))

const bump = () => useSurfaces.setState((s) => ({ version: s.version + 1 }))

/** Where the coordinates are read from — the viewport's scene, reached
 *  through a getter so the viewport's own lifetime governs it. */
export function attachSurfaceScene(getScene: () => SceneManager | null): void {
  sceneOf = getScene
  bump()
}

/** The scan as a caliper asks for it, made once for as long as the scan's
 *  tree and coordinates are the same. */
let caliperOver: { tree: MeshBVH; positions: ArrayLike<number>; normals: ArrayLike<number>; surface: CaliperSurface } | null = null

function scanForCaliper(): CaliperSurface | 'preparing' | null {
  const g = sceneOf()?.scanGeometry()
  const positions = g?.getAttribute('position')?.array
  const normals = g?.getAttribute('normal')?.array
  const index = g?.getIndex()?.array
  if (!g || !positions || !normals || !index) return null
  const tree = (g as { boundsTree?: MeshBVH }).boundsTree
  if (!tree) return 'preparing'
  if (caliperOver?.tree !== tree || caliperOver.positions !== positions || caliperOver.normals !== normals) {
    caliperOver = { tree, positions, normals, surface: caliperSurface(tree, positions, normals, index) }
  }
  return caliperOver.surface
}

/** Reads a caliper off the scan in the viewport — on its own bounds tree, so
 *  a reading costs no more than what lies under the jaws. */
export const caliperReader: CaliperReader = (def, elements, units) => {
  const scan = scanForCaliper()
  if (scan === 'preparing') return { warnings: [], invalid: msg('caliper.invalid.notReady') }
  return readCaliper(def, elements, scan, units)
}

/** A fit landed: this is the surface it rests on. */
export function rememberSurface(elementId: number, fit: Pick<FitOutput, 'region' | 'used'>): void {
  regions.set(elementId, fit.used ?? fit.region)
  bump()
}

/** The element went, or stopped being fitted. */
export function forgetSurface(elementId: number): void {
  if (regions.delete(elementId)) bump()
}

/** The scan was replaced: every region indexed into it is void. */
export function forgetAllSurfaces(): void {
  regions.clear()
  bump()
}

/** The scan moved under the elements — the same vertices, new coordinates. */
export function surfacesMoved(): void {
  bump()
}

/** For tests and diagnostics: whether a surface is on record. */
export function hasSurface(elementId: number): boolean {
  return regions.has(elementId)
}

/** The points an element's fit rests on, packed x y z: its region, less the
 *  outliers the fit's cut-off left out — the same points its sigma and its
 *  form error were taken over, so a tolerance read off them agrees with the
 *  form error the element reports. Null for an element without a surface, or
 *  before the viewport is up. */
export const surfaceSource: SurfaceSource = (elementId) => surfaceOfElement(elementId)?.points ?? null

/** The scan vertices an element's fit rests on, or null where none are on
 *  record. */
export const surfaceVertices = (elementId: number): Uint32Array | null => regions.get(elementId) ?? null

/** The same surface as scan vertex numbers beside their points, for a fit
 *  that is to be made on it. */
export function surfaceOfElement(elementId: number): { vertices: Uint32Array; points: Float32Array } | null {
  const vertices = regions.get(elementId)
  const positions = sceneOf()?.scanGeometry()?.getAttribute('position')?.array as
    | Float32Array
    | undefined
  if (!vertices || !positions) return null
  const points = new Float32Array(vertices.length * 3)
  vertices.forEach((v, i) => {
    for (let k = 0; k < 3; k++) points[i * 3 + k] = positions[v * 3 + k]
  })
  return { vertices, points }
}
