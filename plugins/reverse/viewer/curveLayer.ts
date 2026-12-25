// SPDX-License-Identifier: AGPL-3.0-only
// The curves in 3D (core/curveBuild.ts) in the viewport: every one shown as
// a line, and, while a Curve's box is open, the one being made with the
// points it goes by as dots. A click on the scan is that box's then; a point
// is dragged along the scan, and Ctrl-click takes one out. A layer of the
// SceneManager (src/viewer/sceneLayers.ts), ahead of the grips and the
// sketches while the box is open and out of their way when it is not.

import * as THREE from 'three'
import { Line2 } from 'three/addons/lines/Line2.js'
import { LineGeometry } from 'three/addons/lines/LineGeometry.js'
import { LineMaterial } from 'three/addons/lines/LineMaterial.js'
import type { Vec3 } from '../../../src/core/types'
import { sparingRays } from '../../../src/viewer/bvh'
import { SECTION_LINE_DEFAULT } from '../../../src/viewer/lineWidths'
import { LineWidthRegistry } from '../../../src/viewer/lineWidthRegistry'
import type { SceneManager } from '../../../src/viewer/SceneManager'
import type { SceneLayer, SceneLayerHost } from '../../../src/viewer/sceneLayers'

/** How near the cursor a point has to be to be under it, px. */
const SPOT_PX = 11
/** How far a press on a point moves before it is a drag, px. */
const DRAG_SLACK_PX = 6
const SPOT_COLOR = '#f2a516'
const LIT_COLOR = '#ffffff'

export interface CurveLine {
  id: number
  points: Float32Array
  color: string
}

/** What the open box lends: its points, and where the clicks go. */
export interface CurveDraftView {
  spots: { index: number; at: Vec3 }[]
  clicked(at: Vec3, normal: Vec3 | null): void
  moved(index: number, at: Vec3): void
  removed(index: number): void
}

export class CurveLayer {
  private host: SceneLayerHost
  private group = new THREE.Group()
  private fat = new LineWidthRegistry(SECTION_LINE_DEFAULT)
  private lines: { line: Line2; geo: LineGeometry; mat: LineMaterial; letGo: () => void }[] = []
  private spots: THREE.Points | null = null
  private draft: CurveDraftView | null = null
  private lit: number | null = null
  private dragging = false
  private claimed = false

  constructor(scene: SceneManager) {
    this.host = scene.layerHost()
    this.group.name = 'curves'
    this.host.partGroup.add(this.group)
    scene.addLayer(this.layer())
  }

  private layer(): SceneLayer {
    return {
      order: 14,
      covers: true,
      pointerDown: (e) => this.pointerDown(e),
      click: (x, y, ctrl) => this.click(x, y, ctrl),
      hover: (at) => this.hover(at),
      tick: (w, h) => {
        if (this.fat.setResolution(w, h)) this.host.invalidate()
      },
      lineWidthChanged: (px) => {
        if (this.fat.setLineWidth(px)) this.host.invalidate()
      },
      dispose: () => {
        this.clearLines()
        this.clearSpots()
        this.host.partGroup.remove(this.group)
      },
    }
  }

  /** The lines shown. */
  setLines(lines: readonly CurveLine[]): void {
    this.clearLines()
    for (const l of lines) {
      if (l.points.length < 6) continue
      const geo = new LineGeometry()
      geo.setPositions(l.points)
      const width = SECTION_LINE_DEFAULT + 1
      const mat = new LineMaterial({ color: new THREE.Color(l.color).getHex(), linewidth: width * this.fat.scale, transparent: true, opacity: 0.95, depthTest: false, depthWrite: false, worldUnits: false })
      const line = new Line2(geo, mat)
      line.renderOrder = 12
      this.group.add(line)
      this.lines.push({ line, geo, mat, letGo: this.fat.track(mat, width) })
    }
    this.host.invalidate()
  }

  /** The curve being made, or null with no box open. */
  setDraft(d: CurveDraftView | null): void {
    if (!d && !this.draft) return
    this.draft = d
    if (!d) {
      this.lit = null
      this.claim(false)
      this.host.setCursor('')
    } else if (this.lit !== null && !d.spots.some((s) => s.index === this.lit)) this.lit = null
    this.drawSpots()
    this.host.requestHover()
  }

  private drawSpots(): void {
    this.clearSpots()
    const spots = this.draft?.spots ?? []
    if (spots.length > 0) {
      const geo = new THREE.BufferGeometry()
      geo.setAttribute('position', new THREE.Float32BufferAttribute(spots.flatMap((s) => [...s.at]), 3))
      geo.setAttribute('color', new THREE.Float32BufferAttribute(spots.flatMap((s) => new THREE.Color(s.index === this.lit ? LIT_COLOR : SPOT_COLOR).toArray()), 3))
      this.spots = new THREE.Points(geo, new THREE.PointsMaterial({ size: 9, sizeAttenuation: false, vertexColors: true, transparent: true, depthTest: false, depthWrite: false }))
      this.spots.renderOrder = 14
      this.group.add(this.spots)
    }
    this.host.invalidate()
  }

  /** The point of the curve under a client point. */
  private spotAt(x: number, y: number): number | null {
    const rect = this.host.canvasRect()
    const camera = this.host.camera()
    let best: number | null = null
    let near = SPOT_PX
    for (const s of this.draft?.spots ?? []) {
      const v = new THREE.Vector3(...s.at).applyMatrix4(this.host.partGroup.matrixWorld).project(camera)
      if (v.z > 1) continue
      const d = Math.hypot(rect.left + ((v.x + 1) / 2) * rect.width - x, rect.top + ((1 - v.y) / 2) * rect.height - y)
      if (d < near) [near, best] = [d, s.index]
    }
    return best
  }

  private claim(on: boolean): void {
    if (this.claimed === on) return
    this.claimed = on
    this.host.claimDrag(on)
  }

  private hover(at: { x: number; y: number } | null): boolean {
    if (!this.draft || this.dragging) return this.dragging
    const lit = at ? this.spotAt(at.x, at.y) : null
    if (lit !== this.lit) {
      this.lit = lit
      this.drawSpots()
      this.host.setCursor(lit === null ? '' : 'grab')
      this.claim(lit !== null)
    }
    return lit !== null
  }

  private click(x: number, y: number, ctrl: boolean): boolean {
    if (!this.draft) return false
    const spot = this.spotAt(x, y)
    if (spot !== null) {
      if (ctrl) this.draft.removed(spot)
      return true
    }
    const hit = this.host.pickScan(x, y)
    if (!hit) return false
    this.draft.clicked([...hit.point] as Vec3, hit.normal ? ([...hit.normal] as Vec3) : null)
    return true
  }

  private pointerDown(e: PointerEvent): boolean {
    if (!this.draft || e.button !== 0) return false
    const index = this.spotAt(e.clientX, e.clientY)
    if (index === null || e.ctrlKey || e.metaKey) return false
    const from = { x: e.clientX, y: e.clientY }
    let latest: PointerEvent | null = null
    let frame = 0
    // Once a frame: each move goes through the store and the build.
    const step = () => {
      frame = 0
      const ev = latest
      latest = null
      const on = ev && sparingRays(() => this.host.pickScan(ev.clientX, ev.clientY))
      if (on) this.draft?.moved(index, [...on.point] as Vec3)
    }
    const move = (ev: PointerEvent) => {
      if (!this.dragging && Math.abs(ev.clientX - from.x) + Math.abs(ev.clientY - from.y) <= DRAG_SLACK_PX) return
      this.dragging = true
      latest = ev
      if (!frame) frame = requestAnimationFrame(step)
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
      if (frame) {
        cancelAnimationFrame(frame)
        step()
      }
      this.dragging = false
      this.host.requestHover()
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
    return true
  }

  private clearLines(): void {
    for (const l of this.lines) {
      this.group.remove(l.line)
      l.letGo()
      l.geo.dispose()
      l.mat.dispose()
    }
    this.lines = []
  }

  private clearSpots(): void {
    if (!this.spots) return
    this.group.remove(this.spots)
    this.spots.geometry.dispose()
    ;(this.spots.material as THREE.Material).dispose()
    this.spots = null
  }
}

const layers = new WeakMap<SceneManager, CurveLayer>()

/** The viewport's curve layer — made on first use, one per viewport. */
export function curveLayerOf(scene: SceneManager): CurveLayer {
  let layer = layers.get(scene)
  if (!layer) layers.set(scene, (layer = new CurveLayer(scene)))
  return layer
}

/** The layer of a viewport, if one was made. */
export const curveLayerIf = (scene: SceneManager | null): CurveLayer | null => (scene ? (layers.get(scene) ?? null) : null)
