// SPDX-License-Identifier: AGPL-3.0-only
// The scan surface each fitted element rests on, kept for whoever needs the
// points and not just the fit — a form tolerance's minimum zone, a tolerance
// on a plane's surface (see core/tolerances). A fit result carries its region, the vertex indices it
// was measured on; the scene takes them to tint the part, and this keeps
// them so the coordinates can be read back off the viewport's own scan
// buffer — the buffer the elements were fitted in, and the one a datum
// alignment is baked into, so the frame comes for free.
//
// A version counter is bumped whenever a surface comes, goes or moves. The
// evaluations that read surfaces hang on it, so a fit that lands after its
// element was listed, or an alignment baked into the buffer after the
// elements moved, is read again rather than shown from the old frame.

import { create } from 'zustand'
import type { MeshBVH } from 'three-mesh-bvh'
import { readCaliper, type CaliperSurface } from '../core/caliper'
import type { CaliperReader, SurfaceSource } from '../core/dimensions'
import { slotOf, slotResidual } from '../core/fit/slot'
import { caliperSurface } from '../core/mesh/caliperMesh'
import type { FitData, Vec3 } from '../core/types'
import { dot, len, scale, sub } from '../core/vec'
import { msg } from '../i18n'
import { useStore } from '../state/store'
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
export function rememberSurface(elementId: number, region: Uint32Array): void {
  regions.set(elementId, region)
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

/** How far a point lies off a fit, the way the fit's cut-off measured it:
 *  along a plane's normal, radially for a sphere or a cylinder, straight
 *  out of its wall for a slot. Null for a
 *  kind whose points are all kept. */
function residualOf(fit: FitData): ((p: Vec3) => number) | null {
  if (fit.kind === 'plane') return (p) => dot(sub(p, fit.center), fit.normal)
  if (fit.kind === 'sphere') return (p) => len(sub(p, fit.center)) - fit.radius
  if (fit.kind === 'cylinder') {
    return (p) => {
      const d = sub(p, fit.center)
      return len(sub(d, scale(fit.axis, dot(d, fit.axis)))) - fit.radius
    }
  }
  if (fit.kind === 'slot') {
    const s = slotOf(fit)
    return (p) => slotResidual(s, p[0], p[1], p[2])
  }
  return null
}

/** The points an element's fit rests on, packed x y z: its region, less the
 *  outliers the fit's cut-off left out — the same points its sigma and its
 *  form error were taken over, so a tolerance read off them agrees with the
 *  form error the element reports. A plane, a sphere, a cylinder and a slot
 *  are cut off; any other kind gets its whole region. Null for an element
 *  without a surface, or before the viewport is up. */
export const surfaceSource: SurfaceSource = (elementId) => surfaceOfElement(elementId)?.points ?? null

/** The same surface as scan vertex numbers beside their points, for a fit
 *  that is to be made on it. */
export function surfaceOfElement(elementId: number): { vertices: Uint32Array; points: Float32Array } | null {
  const region = regions.get(elementId)
  const positions = sceneOf()?.scanGeometry()?.getAttribute('position')?.array as
    | Float32Array
    | undefined
  if (!region || !positions) return null
  const el = useStore.getState().elements.find((e) => e.id === elementId)
  // The cut-off was applied to the fit as measured; an element turned to a
  // reference direction afterwards still rests on the same points. It is the
  // element's own — the one its fit was made with.
  const fit = el?.measured ?? el?.fit
  const sigma = el?.source.type === 'fitted' ? el.source.settings.sigma : 0
  const residual = fit ? residualOf(fit) : null
  const cutoff = residual && fit && sigma > 0 && fit.sigma > 0 ? sigma * fit.sigma : null
  const out = new Float32Array(region.length * 3)
  const vertices = new Uint32Array(region.length)
  let n = 0
  for (const v of region) {
    const x = positions[v * 3]
    const y = positions[v * 3 + 1]
    const z = positions[v * 3 + 2]
    if (cutoff !== null && residual && Math.abs(residual([x, y, z])) > cutoff) continue
    vertices[n / 3] = v
    out[n++] = x
    out[n++] = y
    out[n++] = z
  }
  return { vertices: vertices.subarray(0, n / 3), points: n === out.length ? out : out.subarray(0, n) }
}
