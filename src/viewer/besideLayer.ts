// SPDX-License-Identifier: AGPL-3.0-only
// The reference beside the part, drawn (app/besideWorkspace): the file as a
// ghost in a green of its own, off the scan's grey, the reference's slate and
// the maps' ramps, at its pose in the scan's frame — it rides the part group,
// so an alignment to the reference carries it with the scan — and the part's
// readings against it, coloured, in place of the scan while they are shown.

import * as THREE from 'three'
import { rigidToColumnMajor, type Rigid } from '../core/deviation/rigid'
import type { SceneLayer, SceneLayerHost } from './sceneLayers'
import { setSurfaceOpacity } from './surfaceModes'

/** The ghost's colour, the panel's dot too. */
export const BESIDE_COLOR = '#2f9e5f'
/** Seen through further than the reference's ghost: it stands over a part
 *  that is read, not one that is being fitted. */
const BESIDE_OPACITY = 0.35

export interface BesideGeometry {
  positions: Float32Array
  normals: Float32Array
  indices: Uint32Array
}

const geometryOf = (g: BesideGeometry): THREE.BufferGeometry => {
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(g.positions, 3))
  geometry.setAttribute('normal', new THREE.BufferAttribute(g.normals, 3))
  geometry.setIndex(new THREE.BufferAttribute(g.indices, 1))
  geometry.computeBoundingBox()
  return geometry
}

export class BesideLayer implements SceneLayer {
  readonly order = 90
  private group = new THREE.Group()
  private ghost: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial> | null = null
  private map: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial> | null = null
  private planes: THREE.Plane[] | null = null

  constructor(private host: SceneLayerHost) {
    this.group.name = 'beside'
    this.planes = host.clipPlanes()
    host.partGroup.add(this.group)
  }

  /** The file's surface, in its own coordinates; null takes it away. */
  setReference(geometry: BesideGeometry | null): void {
    this.drop(this.ghost)
    this.ghost = null
    if (geometry) {
      const material = new THREE.MeshStandardMaterial({ color: BESIDE_COLOR, side: THREE.DoubleSide, roughness: 0.8, metalness: 0 })
      setSurfaceOpacity(material, BESIDE_OPACITY)
      material.clippingPlanes = this.planes
      const mesh = new THREE.Mesh(geometryOf(geometry), material)
      mesh.name = 'beside-reference'
      mesh.matrixAutoUpdate = false
      // After the scan and the reference's ghost, which it is seen over.
      mesh.renderOrder = 2
      mesh.visible = false
      this.ghost = mesh
      this.group.add(mesh)
    }
    this.host.invalidate()
  }

  setPose(pose: Rigid): void {
    if (!this.ghost) return
    this.ghost.matrix.fromArray(rigidToColumnMajor(pose))
    this.ghost.matrixWorldNeedsUpdate = true
    this.host.invalidate()
  }

  setShown(on: boolean): void {
    if (!this.ghost || this.ghost.visible === on) return
    this.ghost.visible = on
    this.host.invalidate()
  }

  /** The part's readings, in the scan's frame, coloured by `rgb` (three
   *  bytes a vertex); null takes them away. The same readings painted again
   *  keep their geometry. */
  setMap(samples: BesideGeometry | null, rgb?: Uint8Array): void {
    if (!samples || !rgb) {
      this.drop(this.map)
      this.map = null
      this.host.invalidate()
      return
    }
    if (this.map?.geometry.getAttribute('position').array !== samples.positions) {
      this.drop(this.map)
      const geometry = geometryOf(samples)
      geometry.setAttribute('color', new THREE.BufferAttribute(new Uint8Array(rgb.length), 3, true))
      // Matte: a map is read by its colours, not by its highlights.
      const material = new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 1, metalness: 0 })
      material.clippingPlanes = this.planes
      this.map = new THREE.Mesh(geometry, material)
      this.map.name = 'beside-map'
      this.group.add(this.map)
    }
    const attr = this.map!.geometry.getAttribute('color') as THREE.BufferAttribute
    ;(attr.array as Uint8Array).set(rgb)
    attr.needsUpdate = true
    this.host.invalidate()
  }

  /** What of it is on the stage, for an answer that says what a picture
   *  shows. */
  drawn(): { reference: boolean; map: boolean } {
    return { reference: Boolean(this.ghost?.visible), map: Boolean(this.map) }
  }

  clippingChanged(planes: THREE.Plane[] | null): void {
    this.planes = planes
    for (const mesh of [this.ghost, this.map]) {
      if (!mesh) continue
      mesh.material.clippingPlanes = planes
      mesh.material.needsUpdate = true
    }
  }

  frameBox(): THREE.Box3 | null {
    const box = new THREE.Box3()
    if (this.ghost?.visible) box.union(this.ghost.geometry.boundingBox!.clone().applyMatrix4(this.ghost.matrix))
    if (this.map) box.union(this.map.geometry.boundingBox!)
    return box.isEmpty() ? null : box
  }

  /** It stands where its own coordinates say, past the scan or far off it:
   *  the clip range takes it in, or it is cut away. */
  reach(): THREE.Sphere | null {
    const box = this.frameBox()
    if (!box) return null
    this.host.partGroup.updateWorldMatrix(true, false)
    return box.applyMatrix4(this.host.partGroup.matrixWorld).getBoundingSphere(new THREE.Sphere())
  }

  dispose(): void {
    this.drop(this.ghost)
    this.drop(this.map)
    this.ghost = this.map = null
    this.group.removeFromParent()
  }

  private drop(mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial> | null): void {
    if (!mesh) return
    this.group.remove(mesh)
    mesh.geometry.dispose()
    mesh.material.dispose()
  }
}
