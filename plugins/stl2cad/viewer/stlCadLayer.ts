// SPDX-License-Identifier: AGPL-3.0-only
// What the STL to CAD workspace draws in the viewport: the mesh's faces, each
// in its kind's colour with the borders between faces in black, or the solid
// built from them with its edges. Either stands in the scan's place — the
// layer rides the part group, so an alignment moves it with the scan — and a
// click on a triangle is handed on, to select by.

import * as THREE from 'three'
import type { SceneLayer, SceneLayerHost } from '../../../src/viewer/sceneLayers'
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

export class StlCadLayer implements SceneLayer {
  readonly order = 40
  private group = new THREE.Group()
  private faces: { mesh: THREE.Mesh; lines: THREE.LineSegments; picture: FacesPicture } | null = null
  private solid: THREE.Group | null = null
  private selected = new Uint32Array(0)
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

  /** Which of the two is on screen: 'faces', 'solid', or neither. */
  setShown(which: 'faces' | 'solid' | null): void {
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
  }

  frameBox(): THREE.Box3 | null {
    const shown = this.solid?.visible ? this.solid : this.faces?.mesh.visible ? this.faces.mesh : null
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

function disposeTree(o: THREE.Object3D): void {
  o.traverse((x) => {
    const m = x as THREE.Mesh
    m.geometry?.dispose()
    const mat = m.material as THREE.Material | THREE.Material[] | undefined
    if (Array.isArray(mat)) mat.forEach((q) => q.dispose())
    else mat?.dispose()
  })
}
