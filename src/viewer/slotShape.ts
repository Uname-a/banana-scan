// SPDX-License-Identifier: AGPL-3.0-only
// A slot as it is drawn: its outline — two straight sides closed by two half
// rounds — stood up through its depth and open at both ends, as a bore's tube
// is. The outline lies in XY with the length along X, the depth along Z, and
// the whole about the slot's centre.

import * as THREE from 'three'
import type { SlotFit } from '../core/types'

/** Steps round each half-round end. */
const END_STEPS = 32

/** The outline, once round: x, y of each corner. */
function outline(length: number, width: number): [number, number][] {
  const r = Math.max(width / 2, 1e-5)
  const h = Math.max(length / 2 - r, 0)
  const out: [number, number][] = []
  for (const side of [1, -1]) {
    for (let k = 0; k <= END_STEPS; k++) {
      const a = (k / END_STEPS - 0.5) * Math.PI + (side > 0 ? 0 : Math.PI)
      out.push([side * h + r * Math.cos(a), r * Math.sin(a)])
    }
  }
  return out
}

/** The wall. `grow` moves it out on every side, for the hull a selected
 *  element is drawn in. */
export function slotGeometry(fit: SlotFit, grow = 0): THREE.BufferGeometry {
  const ring = outline(fit.length + 2 * grow, fit.width + 2 * grow)
  const half = Math.max(fit.depth / 2, 1e-5) + grow
  const n = ring.length
  const position: number[] = []
  const index: number[] = []
  for (const z of [-half, half]) for (const [x, y] of ring) position.push(x, y, z)
  for (let k = 0; k < n; k++) {
    const next = (k + 1) % n
    index.push(k, next, n + next, k, n + next, n + k)
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(position, 3))
  geo.setIndex(index)
  geo.computeVertexNormals()
  return geo
}

/** Its two rims, as line segments. */
export function slotEdges(fit: SlotFit): THREE.BufferGeometry {
  const ring = outline(fit.length, fit.width)
  const half = Math.max(fit.depth / 2, 1e-5)
  const position: number[] = []
  for (const z of [-half, half]) {
    for (let k = 0; k < ring.length; k++) position.push(...ring[k], z, ...ring[(k + 1) % ring.length], z)
  }
  return new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(position, 3))
}

/** Puts a shape made by the two above where the slot is. */
export function placeSlot(object: THREE.Object3D, fit: SlotFit): void {
  const x = new THREE.Vector3(...fit.dir).normalize()
  const z = new THREE.Vector3(...fit.axis).normalize()
  object.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, z.clone().cross(x), z))
  object.position.set(...fit.center)
}

/** How far the slot reaches from its centre along a direction across its
 *  depth: to the wall, for a pin that floats beside it. */
export function slotReach(fit: SlotFit, along: { x: number; y: number; z: number }): number {
  const cos = Math.abs(fit.dir[0] * along.x + fit.dir[1] * along.y + fit.dir[2] * along.z)
  return cos * Math.max(0, (fit.length - fit.width) / 2) + fit.width / 2
}
