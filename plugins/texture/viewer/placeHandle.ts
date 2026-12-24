// SPDX-License-Identifier: AGPL-3.0-only
// The handle a texture is turned and slid by (T45), on the part where the
// layer is taken hold of: the tile's own outline, true to size, an arrow
// the way the texture runs with a knob at its end to turn it by — anywhere
// on the ring does — and a dot in the middle to slide it by. Drawn over
// everything, the ring at one size on screen.

import * as THREE from 'three'
import type { Vec3 } from '../../../src/core/types'
import type { SceneManager } from '../../../src/viewer/SceneManager'
import { LAYER_ORDER, type SceneLayer, type SceneLayerHost } from '../../../src/viewer/sceneLayers'
import type { TileSize } from '../core/mapping'
import { plainAngle, textureAxes, tileOutline, type PlaceFrame } from '../core/place'
import type { Placement } from '../core/types'

const RING_PX = 52
const DOT_PX = 7
const GRAB_PX = 12
/** With Shift held a turn goes in steps of this many degrees. */
const STEP_DEG = 15
const LIT = 0xffffff

export interface HandleSpec {
  frame: PlaceFrame
  placement: Placement
  tile: TileSize
  color: string
}

type Grip = 'turn' | 'slide'

const line = (points: Vec3[], loop: boolean, material: THREE.LineBasicMaterial): THREE.Line => {
  const g = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(points.flat(), 3))
  const l = loop ? new THREE.LineLoop(g, material) : new THREE.Line(g, material)
  l.renderOrder = 30
  l.frustumCulled = false
  return l
}

export class PlaceHandle {
  /** The texture turned to this many degrees, held at the place. */
  onTurn: ((rotationDeg: number) => void) | null = null
  /** The place dragged to this point on the part. */
  onSlide: ((to: Vec3) => void) | null = null
  /** The drag ended. */
  onDone: (() => void) | null = null

  private readonly root = new THREE.Group()
  /** What is held at one size on screen: the ring, the arrow, the dot. */
  private readonly sized = new THREE.Group()
  private readonly flat = new THREE.LineBasicMaterial({ depthTest: false, transparent: true })
  private readonly grips: Record<Grip, THREE.MeshBasicMaterial>
  private spec: HandleSpec | null = null
  private lit: Grip | null = null
  private held: Grip | null = null

  constructor(private readonly host: SceneLayerHost) {
    const grip = () => new THREE.MeshBasicMaterial({ depthTest: false, transparent: true, side: THREE.DoubleSide })
    this.grips = { turn: grip(), slide: grip() }
    this.root.visible = false
    host.partGroup.add(this.root)
  }

  layer(): SceneLayer {
    return {
      order: LAYER_ORDER.grips,
      covers: true,
      hover: (at, covered) => {
        if (this.held) return true
        const hit = at && !covered ? this.gripAt(at.x, at.y) : null
        if (hit !== this.lit) {
          this.lit = hit
          this.host.claimDrag(hit !== null)
          this.host.setCursor(hit === null ? '' : hit === 'turn' ? 'grab' : 'move')
          this.colours()
        }
        return hit !== null
      },
      pointerDown: (e) => this.pointerDown(e),
      tick: () => this.size(),
      dispose: () => this.dispose(),
    }
  }

  /** Show the handle, or take it away with null. */
  set(spec: HandleSpec | null): void {
    this.spec = spec
    for (const g of [this.root, this.sized]) {
      for (const child of [...g.children]) {
        if (child === this.sized) continue
        g.remove(child)
        ;(child as THREE.Mesh).geometry?.dispose()
      }
    }
    this.root.visible = spec !== null
    if (!spec) {
      if (this.lit) {
        this.lit = null
        this.host.claimDrag(false)
        this.host.setCursor('')
      }
      this.host.invalidate()
      return
    }
    this.root.add(this.sized)
    const { frame, placement } = spec
    this.root.add(line(tileOutline(frame, placement, spec.tile), true, this.flat))
    // The ring's own frame: x the way the texture runs, z off the surface.
    const x = new THREE.Vector3(...textureAxes(frame, placement.rotationDeg).u).normalize()
    const z = new THREE.Vector3(...frame.normal)
    const y = new THREE.Vector3().crossVectors(z, x).normalize()
    this.sized.position.set(...frame.at)
    this.sized.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, new THREE.Vector3().crossVectors(x, y)))
    const ring: Vec3[] = Array.from({ length: 64 }, (_, i) => [Math.cos((i / 32) * Math.PI), Math.sin((i / 32) * Math.PI), 0])
    this.sized.add(line(ring, true, this.flat), line([[0, 0, 0], [1, 0, 0]], false, this.flat))
    const disc = (grip: Grip, at: number, r: number) => {
      const m = new THREE.Mesh(new THREE.CircleGeometry(r, 24), this.grips[grip])
      m.position.x = at
      m.renderOrder = 31
      m.frustumCulled = false
      this.sized.add(m)
    }
    disc('slide', 0, DOT_PX / RING_PX)
    disc('turn', 1, DOT_PX / RING_PX)
    this.colours()
    this.size()
    this.host.invalidate()
  }

  private colours(): void {
    const c = this.spec?.color ?? '#ffffff'
    this.flat.color.set(c)
    for (const g of ['turn', 'slide'] as const) this.grips[g].color.set(this.lit === g || this.held === g ? LIT : c)
    this.host.invalidate()
  }

  private size(): void {
    if (this.spec) this.sized.scale.setScalar(Math.max(1e-6, RING_PX * this.host.worldPerPixel()))
  }

  /** Where a point of the ring's frame stands on the page. */
  private onPage(x: number, y: number): { x: number; y: number } {
    this.sized.updateWorldMatrix(true, false)
    const p = new THREE.Vector3(x, y, 0).applyMatrix4(this.sized.matrixWorld).project(this.host.camera())
    const r = this.host.canvasRect()
    return { x: r.left + ((p.x + 1) / 2) * r.width, y: r.top + ((1 - p.y) / 2) * r.height }
  }

  private gripAt(x: number, y: number): Grip | null {
    if (!this.spec) return null
    const off = (at: { x: number; y: number }) => Math.hypot(at.x - x, at.y - y)
    if (off(this.onPage(1, 0)) <= GRAB_PX) return 'turn'
    if (off(this.onPage(0, 0)) <= GRAB_PX) return 'slide'
    for (let i = 0; i < 64; i++) if (off(this.onPage(Math.cos((i / 32) * Math.PI), Math.sin((i / 32) * Math.PI))) <= GRAB_PX / 2) return 'turn'
    return null
  }

  /** The way from the place to where the pointer's ray meets its tangent
   *  plane, as an angle in the mapping's own (u, v), degrees. */
  private angleAt(x: number, y: number, frame: PlaceFrame): number | null {
    this.host.setPickRay(x, y)
    const world = this.host.partGroup.matrixWorld
    const at = new THREE.Vector3(...frame.at).applyMatrix4(world)
    const normal = new THREE.Vector3(...frame.normal).transformDirection(world)
    const hit = this.host.raycaster.ray.intersectPlane(new THREE.Plane().setFromNormalAndCoplanarPoint(normal, at), new THREE.Vector3())
    if (!hit) return null
    const d = this.host.partGroup.worldToLocal(hit).sub(new THREE.Vector3(...frame.at))
    const u = new THREE.Vector3(...frame.u), v = new THREE.Vector3(...frame.v)
    return (Math.atan2(d.dot(v) / v.lengthSq(), d.dot(u) / u.lengthSq()) * 180) / Math.PI
  }

  private pointerDown(e: PointerEvent): boolean {
    if (!this.spec || e.button !== 0) return false
    const grip = this.gripAt(e.clientX, e.clientY)
    if (!grip) return false
    const { frame, placement } = this.spec
    const from = this.angleAt(e.clientX, e.clientY, frame)
    this.held = grip
    this.colours()
    let latest: PointerEvent | null = null
    let frameId = 0
    const step = () => {
      frameId = 0
      const ev = latest
      latest = null
      if (!ev) return
      if (grip === 'slide') {
        const hit = this.host.pickScan(ev.clientX, ev.clientY)
        if (hit) this.onSlide?.([hit.point[0], hit.point[1], hit.point[2]])
        return
      }
      const now = this.angleAt(ev.clientX, ev.clientY, frame)
      if (now === null || from === null) return
      const to = placement.rotationDeg + now - from
      this.onTurn?.(plainAngle(ev.shiftKey ? Math.round(to / STEP_DEG) * STEP_DEG : Math.round(to * 10) / 10))
    }
    const move = (ev: PointerEvent) => {
      latest = ev
      if (!frameId) frameId = requestAnimationFrame(step)
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up, true)
      window.removeEventListener('pointercancel', up, true)
      if (frameId) {
        cancelAnimationFrame(frameId)
        step()
      }
      this.held = null
      this.colours()
      this.host.requestHover()
      this.onDone?.()
    }
    window.addEventListener('pointermove', move)
    // On its way down: the undo history closes the gesture's step on the
    // document, and the last move is of that step.
    window.addEventListener('pointerup', up, true)
    window.addEventListener('pointercancel', up, true)
    return true
  }

  private dispose(): void {
    this.set(null)
    this.host.partGroup.remove(this.root)
    this.flat.dispose()
    this.grips.turn.dispose()
    this.grips.slide.dispose()
  }
}

const handles = new WeakMap<SceneManager, PlaceHandle>()

/** The handle of a viewport, made on first use. */
export function placeHandleOf(scene: SceneManager): PlaceHandle {
  let handle = handles.get(scene)
  if (!handle) {
    handle = new PlaceHandle(scene.layerHost())
    scene.addLayer(handle.layer())
    handles.set(scene, handle)
  }
  return handle
}
