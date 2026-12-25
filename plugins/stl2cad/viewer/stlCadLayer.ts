// SPDX-License-Identifier: AGPL-3.0-only
// What the STL to CAD workspace draws in the viewport: the mesh's faces, each
// in its kind's colour with the borders between faces in black, or the solid
// built from them with its edges, or how far the two lie apart as colours on
// one of them (core/deviationMap.ts). Each stands in the scan's place — the
// layer rides the part group, so an alignment moves it with the scan — and a
// click on a triangle is handed on, to select by.

import * as THREE from 'three'
import type { SceneLayer, SceneLayerHost } from '../../../src/viewer/sceneLayers'
import { colormapById, paintField, type FieldScale } from '../../../src/core/field/colormap'
import type { SolidMesh } from '../worker/stlCadWorker'
import type { SurfaceKind } from '../core/surfaces'

/** Each kind's colour, as the panel's legend shows it. */
export const KIND_COLORS: Record<SurfaceKind, string> = {
  plane: '#aab2bc',
  cylinder: '#5b8fd6',
  cone: '#9a6fd0',
  sphere: '#5fb48a',
  torus: '#d7a24a',
  helix: '#4fb3bf',
  freeform: '#d06b6b',
}

/** The patches over the mesh's openings. */
export const PATCH_COLOR = '#ff9d3d'
/** A triangle on no face. */
export const LOOSE_COLOR = '#6b6b6b'
const PICKED = '#ffd34d'
const BORDER = 0x101010

/** The kernel's surface names, as the legend's kinds. The spline surfaces of
 *  a solid built here are its threads' flanks: no other face is made of one. */
export function kernelKind(name: string): SurfaceKind {
  if (name === 'bspline') return 'helix'
  return name === 'plane' || name === 'cylinder' || name === 'cone' || name === 'sphere' || name === 'torus' ? name : 'freeform'
}

export interface FacesPicture {
  positions: Float32Array
  indices: Uint32Array
  faceOf: Int32Array
  kindOf: (face: number) => SurfaceKind
}

/** The deviation on one side's surface. */
export interface MapPicture {
  positions: Float32Array
  indices: Uint32Array
  /** One for each vertex, as the value is; null for flat triangles. */
  normals: Float32Array | null
  /** One for each vertex. */
  values: Float32Array
}

/** Colours across the scale, its caps at both ends included. */
const RAMP = 1024

export class StlCadLayer implements SceneLayer {
  readonly order = 40
  private group = new THREE.Group()
  private faces: { mesh: THREE.Mesh; lines: THREE.LineSegments; picture: FacesPicture } | null = null
  private solid: THREE.Group | null = null
  private map: { mesh: THREE.Mesh; ramp: THREE.DataTexture; low: number; span: number } | null = null
  private marker: THREE.Points | null = null
  private patches: THREE.Group | null = null
  private shown: 'faces' | 'solid' | 'map' | 'patches' | null = null
  private selected = new Uint32Array(0)
  /** A click on the map: the place, and the value there. */
  onRead: ((at: [number, number, number], value: number) => void) | null = null
  /** A click on a triangle of the faces. */
  onPick: ((triangle: number, additive: boolean) => void) | null = null
  /** A click beside the part. */
  onAway: (() => void) | null = null

  constructor(private host: SceneLayerHost) {
    this.group.name = 'stl2cad'
    host.partGroup.add(this.group)
  }

  /** The faces found, drawn over the mesh; null takes them away. */
  setFaces(picture: FacesPicture | null): void {
    this.clearFaces()
    if (picture) {
      const { positions, indices, faceOf } = picture
      const tris = Math.floor(indices.length / 3)
      // Unshared vertices, so each triangle takes its face's colour whole.
      const pos = new Float32Array(tris * 9)
      for (let t = 0; t < tris; t++) {
        for (let c = 0; c < 3; c++) {
          const v = 3 * indices[3 * t + c]
          pos.set(positions.subarray(v, v + 3), 9 * t + 3 * c)
        }
      }
      const geometry = new THREE.BufferGeometry()
      geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3))
      geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(tris * 9), 3))
      geometry.computeVertexNormals()
      const mesh = new THREE.Mesh(
        geometry,
        new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.65, metalness: 0.05, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }),
      )
      mesh.name = 'stl2cad-faces'
      const lines = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: BORDER }))
      lines.geometry.setAttribute('position', new THREE.BufferAttribute(bordersOf(positions, indices, faceOf), 3))
      this.group.add(mesh, lines)
      this.faces = { mesh, lines, picture }
      this.paint()
    }
    this.host.invalidate()
  }

  /** The solid built, drawn in its faces' kinds' colours with its edges; null
   *  takes it away. */
  setSolid(solid: SolidMesh | null): void {
    if (this.solid) {
      this.group.remove(this.solid)
      disposeTree(this.solid)
      this.solid = null
    }
    if (solid) {
      const g = new THREE.Group()
      const geometry = new THREE.BufferGeometry()
      geometry.setAttribute('position', new THREE.BufferAttribute(solid.positions, 3))
      geometry.setAttribute('normal', new THREE.BufferAttribute(solid.normals, 3))
      geometry.setIndex(new THREE.BufferAttribute(solid.indices, 1))
      const colors = new Float32Array(solid.positions.length)
      const c = new THREE.Color()
      for (let t = 0; t < solid.faceOf.length; t++) {
        c.set(KIND_COLORS[kernelKind(solid.faceKinds[solid.faceOf[t]])])
        for (let k = 0; k < 3; k++) {
          const v = solid.indices[3 * t + k]
          colors[3 * v] = c.r
          colors[3 * v + 1] = c.g
          colors[3 * v + 2] = c.b
        }
      }
      geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
      const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.1, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }))
      const lines = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: BORDER }))
      lines.geometry.setAttribute('position', new THREE.BufferAttribute(bordersOf(solid.positions, solid.indices, solid.faceOf, true), 3))
      g.add(mesh, lines)
      g.name = 'stl2cad-solid'
      this.solid = g
      this.group.add(g)
    }
    this.host.invalidate()
  }

  /**
   * The map of a deviation; null takes it away. The value rides each corner
   * as a texture coordinate and the colour is looked up in the ramp pixel by
   * pixel: a CAD mesh's triangles are long, and colours blended between
   * their corners would show ones the scale has not got.
   */
  setMap(picture: MapPicture | null): void {
    if (this.map) {
      this.group.remove(this.map.mesh)
      this.map.mesh.geometry.dispose()
      ;(this.map.mesh.material as THREE.Material).dispose()
      this.map.ramp.dispose()
      this.map = null
    }
    if (picture) {
      const { positions, indices, normals, values } = picture
      const pos = new Float32Array(indices.length * 3)
      const uv = new Float32Array(indices.length * 2)
      const nor = normals && new Float32Array(indices.length * 3)
      for (let i = 0; i < indices.length; i++) {
        const v = indices[i]
        pos.set(positions.subarray(3 * v, 3 * v + 3), 3 * i)
        uv[2 * i] = values[v]
        if (nor) nor.set(normals.subarray(3 * v, 3 * v + 3), 3 * i)
      }
      const geometry = new THREE.BufferGeometry()
      geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3))
      geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
      if (nor) geometry.setAttribute('normal', new THREE.BufferAttribute(nor, 3))
      else geometry.computeVertexNormals()
      const ramp = new THREE.DataTexture(new Uint8Array(4 * RAMP), RAMP, 1)
      ramp.colorSpace = THREE.SRGBColorSpace
      const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ map: ramp, roughness: 0.8, metalness: 0, side: THREE.DoubleSide, clippingPlanes: this.host.clipPlanes() }))
      mesh.name = 'stl2cad-map'
      mesh.visible = this.shown === 'map'
      this.map = { mesh, ramp, low: 0, span: 1 }
      this.group.add(mesh)
    }
    this.host.invalidate()
  }

  /** The colours the map is read in — the app's own ramps and rules. */
  setMapScale(scale: FieldScale, colormap: string): void {
    if (!this.map) return
    const { ramp } = this.map
    // A step past each end of the scale, so that the caps are in it and the
    // clamping beyond them carries on in the caps' colours.
    const past = (scale.high - scale.low) / 64
    const low = scale.low - past, span = scale.high - scale.low + 2 * past
    const values = Float32Array.from({ length: RAMP }, (_, i) => low + ((i + 0.5) / RAMP) * span)
    const rgb = new Uint8Array(3 * RAMP)
    paintField(values, scale, colormapById(colormap), rgb)
    const data = ramp.image.data as Uint8Array
    for (let i = 0; i < RAMP; i++) {
      data.set(rgb.subarray(3 * i, 3 * i + 3), 4 * i)
      data[4 * i + 3] = 255
    }
    ramp.repeat.set(1 / span, 1)
    ramp.offset.set(-low / span, 0)
    ramp.needsUpdate = true
    this.host.invalidate()
  }

  /** The patches over the mesh's openings, drawn with their edges on the mesh
   *  as loaded; null takes them away. Shown with that mesh. */
  setPatches(positions: Float32Array | null, triangles: Uint32Array): void {
    if (this.patches) {
      this.group.remove(this.patches)
      disposeTree(this.patches)
      this.patches = null
    }
    if (positions && triangles.length > 0) {
      const pos = new Float32Array(triangles.length * 3)
      for (let i = 0; i < triangles.length; i++) pos.set(positions.subarray(3 * triangles[i], 3 * triangles[i] + 3), 3 * i)
      const geometry = new THREE.BufferGeometry()
      geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3))
      geometry.computeVertexNormals()
      this.patches = new THREE.Group()
      this.patches.add(
        new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: PATCH_COLOR, roughness: 0.65, metalness: 0.05, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 })),
        new THREE.LineSegments(new THREE.WireframeGeometry(geometry), new THREE.LineBasicMaterial({ color: BORDER })),
      )
      this.patches.visible = this.shown === 'patches'
      this.group.add(this.patches)
    }
    this.host.invalidate()
  }

  /** A place on the map marked, seen through the part. */
  setMarker(at: readonly number[] | null): void {
    if (this.marker) {
      this.group.remove(this.marker)
      disposeTree(this.marker)
      this.marker = null
    }
    if (at) {
      const geometry = new THREE.BufferGeometry()
      geometry.setAttribute('position', new THREE.BufferAttribute(Float32Array.from(at), 3))
      this.marker = new THREE.Points(geometry, new THREE.PointsMaterial({ map: ringTexture(), size: 34, sizeAttenuation: false, transparent: true, depthTest: false }))
      this.marker.renderOrder = 50
      this.marker.visible = this.shown === 'map'
      this.group.add(this.marker)
    }
    this.host.invalidate()
  }

  /** Which of them is on screen: 'faces', 'solid', 'map', the 'patches' with
   *  the mesh as loaded, or none. */
  setShown(which: 'faces' | 'solid' | 'map' | 'patches' | null): void {
    this.shown = which
    if (this.patches) this.patches.visible = which === 'patches'
    if (this.map) this.map.mesh.visible = which === 'map'
    if (this.marker) this.marker.visible = which === 'map'
    if (this.faces) {
      this.faces.mesh.visible = which === 'faces'
      this.faces.lines.visible = which === 'faces'
    }
    if (this.solid) this.solid.visible = which === 'solid'
    this.host.invalidate()
  }

  setSelected(triangles: Uint32Array): void {
    this.selected = triangles as Uint32Array<ArrayBuffer>
    this.paint()
    this.host.invalidate()
  }

  private paint(): void {
    if (!this.faces) return
    const { picture, mesh } = this.faces
    const attr = mesh.geometry.getAttribute('color') as THREE.BufferAttribute
    const colors = attr.array as Float32Array
    const c = new THREE.Color()
    const cache = new Map<number, THREE.Color>()
    for (let t = 0; t < picture.faceOf.length; t++) {
      const f = picture.faceOf[t]
      let col = cache.get(f)
      if (!col) {
        col = new THREE.Color(f < 0 ? LOOSE_COLOR : KIND_COLORS[picture.kindOf(f)])
        cache.set(f, col)
      }
      c.copy(col)
      for (let k = 0; k < 3; k++) {
        colors[9 * t + 3 * k] = c.r
        colors[9 * t + 3 * k + 1] = c.g
        colors[9 * t + 3 * k + 2] = c.b
      }
    }
    c.set(PICKED)
    for (const t of this.selected) {
      if (t >= picture.faceOf.length) continue
      for (let k = 0; k < 3; k++) {
        colors[9 * t + 3 * k] = c.r
        colors[9 * t + 3 * k + 1] = c.g
        colors[9 * t + 3 * k + 2] = c.b
      }
    }
    attr.needsUpdate = true
  }

  // An arrow, not a method: the viewport calls it detached from the layer.
  click = (clientX: number, clientY: number, additive: boolean): boolean => {
    if (this.map?.mesh.visible) {
      this.host.setPickRay(clientX, clientY)
      const hit = this.host.raycaster.intersectObject(this.map.mesh, false)[0]
      if (!hit?.uv) return false
      const at = this.group.worldToLocal(hit.point.clone())
      this.onRead?.([at.x, at.y, at.z], hit.uv.x)
      return true
    }
    if (!this.faces || !this.faces.mesh.visible) return false
    this.host.setPickRay(clientX, clientY)
    const hit = this.host.raycaster.intersectObject(this.faces.mesh, false)[0]
    if (!hit || hit.faceIndex === undefined || hit.faceIndex === null) return false
    this.onPick?.(hit.faceIndex, additive)
    return true
  }

  clickedAway(): void {
    if (this.faces?.mesh.visible) this.onAway?.()
  }

  clippingChanged(planes: THREE.Plane[] | null): void {
    this.group.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.Material | undefined
      if (m) {
        m.clippingPlanes = planes
        m.needsUpdate = true
      }
    })
    this.host.invalidate()
  }

  scanReplaced(): void {
    this.setFaces(null)
    this.setSolid(null)
    this.setMap(null)
    this.setMarker(null)
    this.setPatches(null, new Uint32Array(0))
  }

  frameBox(): THREE.Box3 | null {
    const shown = this.solid?.visible ? this.solid : this.map?.mesh.visible ? this.map.mesh : this.faces?.mesh.visible ? this.faces.mesh : null
    return shown ? new THREE.Box3().setFromObject(shown) : null
  }

  private clearFaces(): void {
    if (!this.faces) return
    this.group.remove(this.faces.mesh, this.faces.lines)
    this.faces.mesh.geometry.dispose()
    ;(this.faces.mesh.material as THREE.Material).dispose()
    this.faces.lines.geometry.dispose()
    ;(this.faces.lines.material as THREE.Material).dispose()
    this.faces = null
  }

  dispose(): void {
    this.clearFaces()
    this.setSolid(null)
    this.setMap(null)
    this.setMarker(null)
    this.setPatches(null, new Uint32Array(0))
    this.host.partGroup.remove(this.group)
  }
}

/**
 * The edges between triangles of different faces, and the open edges, as
 * line segments. `byPosition`: the triangles do not share vertices across
 * faces (a kernel's mesh, cut face by face), so edges are matched by where
 * their ends are rather than by vertex.
 */
export function bordersOf(positions: Float32Array, indices: Uint32Array, faceOf: Int32Array, byPosition = false): Float32Array {
  const key = (v: number) => (byPosition ? `${positions[3 * v]},${positions[3 * v + 1]},${positions[3 * v + 2]}` : String(v))
  const seen = new Map<string, { face: number; a: number; b: number; count: number }>()
  const tris = Math.floor(indices.length / 3)
  for (let t = 0; t < tris; t++) {
    for (let c = 0; c < 3; c++) {
      const a = indices[3 * t + c], b = indices[3 * t + ((c + 1) % 3)]
      const ka = key(a), kb = key(b)
      const k = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`
      const was = seen.get(k)
      if (!was) seen.set(k, { face: faceOf[t], a, b, count: 1 })
      else {
        was.count++
        if (was.face !== faceOf[t]) was.face = -2
      }
    }
  }
  const out: number[] = []
  for (const e of seen.values()) {
    if (e.face !== -2 && e.count > 1) continue
    if (byPosition && e.count === 1) continue
    out.push(positions[3 * e.a], positions[3 * e.a + 1], positions[3 * e.a + 2], positions[3 * e.b], positions[3 * e.b + 1], positions[3 * e.b + 2])
  }
  return new Float32Array(out)
}

/** A ring to mark a place with: dark round light, to stand on any colour. */
function ringTexture(): THREE.DataTexture {
  const n = 68
  const data = new Uint8Array(4 * n * n)
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const r = Math.hypot(x - (n - 1) / 2, y - (n - 1) / 2)
      const ring = 1 - Math.min(1, Math.max(0, Math.abs(r - 26) - 6))
      const light = 1 - Math.min(1, Math.max(0, Math.abs(r - 26) - 2.5))
      const i = 4 * (y * n + x)
      data.fill(Math.round(255 * light), i, i + 3)
      data[i + 3] = Math.round(255 * ring)
    }
  }
  const texture = new THREE.DataTexture(data, n, n)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.magFilter = THREE.LinearFilter
  texture.minFilter = THREE.LinearFilter
  texture.needsUpdate = true
  return texture
}

function disposeTree(o: THREE.Object3D): void {
  o.traverse((x) => {
    const m = x as THREE.Mesh
    m.geometry?.dispose()
    const mat = m.material as THREE.Material | THREE.Material[] | undefined
    if (Array.isArray(mat)) mat.forEach((q) => q.dispose())
    else mat?.dispose()
  })
}
