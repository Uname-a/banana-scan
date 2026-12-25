// SPDX-License-Identifier: AGPL-3.0-only
// The line a plane seen edge on is drawn by: while the open box waits for
// one, a plain drag over the 3D view draws it, and every other button and
// key turns the view as it does at any time.

import { useEffect, useRef, useState } from 'react'
import { viewLine } from '../core/elements/viewLine'
import type { Vec3 } from '../core/types'
import { msg } from '../i18n'
import { useStore } from '../state/store'

/** Shorter than this on the screen was a click, not a line. */
const LEAST_PIXELS = 12

/** A plane off the way the view looks by less than this is taken as square to
 *  the screen. */
const LEAN_SAID_DEG = 0.1

/** What the viewport gives: the line between two places on the screen, in
 *  the part's frame, and whether a place is its gizmo's. */
export interface AcrossView {
  lineAcrossView: (from: { x: number; y: number }, to: { x: number; y: number }) => { a: Vec3; b: Vec3; view: Vec3; ahead: Vec3 } | null
  overGizmo: (x: number, y: number) => boolean
}

export function ViewLineTool({ scene }: { scene: () => AcrossView | null }) {
  const waiting = useStore((s) => s.draft?.method === 'plane-view-line' && s.draft.params.every((p) => !Number.isFinite(p)))
  return waiting ? <Drawing scene={scene} /> : null
}

function Drawing({ scene }: { scene: () => AcrossView | null }) {
  const svg = useRef<SVGSVGElement>(null)
  const held = useRef(scene)
  useEffect(() => {
    held.current = scene
  })
  const [line, setLine] = useState<{ x1: number; y1: number; x2: number; y2: number } | null>(null)

  useEffect(() => {
    const stage = svg.current?.parentElement
    if (!stage) return
    let from: { x: number; y: number; id: number } | null = null
    const down = (e: PointerEvent) => {
      if (!(e.target instanceof HTMLCanvasElement) || e.button !== 0 || !e.isPrimary || e.shiftKey || e.ctrlKey || e.metaKey) return
      if (held.current()?.overGizmo(e.clientX, e.clientY)) return
      e.preventDefault()
      e.stopPropagation()
      from = { x: e.clientX, y: e.clientY, id: e.pointerId }
    }
    const move = (e: PointerEvent) => {
      if (!from || e.pointerId !== from.id) return
      const box = stage.getBoundingClientRect()
      setLine({ x1: from.x - box.left, y1: from.y - box.top, x2: e.clientX - box.left, y2: e.clientY - box.top })
    }
    const up = (e: PointerEvent) => {
      if (!from || e.pointerId !== from.id) return
      const start = from
      from = null
      setLine(null)
      if (e.type === 'pointercancel') return
      const end = { x: e.clientX, y: e.clientY }
      const s = useStore.getState()
      const drawn = Math.hypot(end.x - start.x, end.y - start.y) < LEAST_PIXELS ? null : held.current()?.lineAcrossView(start, end)
      const made = drawn && viewLine(drawn.a, drawn.b, drawn.view, drawn.ahead)
      if (!made) {
        s.setStatus(msg('status.viewLine.short'))
        return
      }
      const leans = made.leanDeg >= LEAN_SAID_DEG
      const lean = made.leanDeg.toFixed(1)
      const snapped = made.snapped && { axis: made.snapped.axis, deg: made.snapped.deg.toFixed(2) }
      s.setDraftParams(
        made.params,
        snapped
          ? leans
            ? msg('status.viewLine.snapped.leans', { ...snapped, lean })
            : msg('status.viewLine.snapped', snapped)
          : leans
            ? msg('status.viewLine.drawn.leans', { lean })
            : msg('status.viewLine.drawn'),
      )
    }
    stage.addEventListener('pointerdown', down, true)
    document.addEventListener('pointermove', move)
    document.addEventListener('pointerup', up)
    document.addEventListener('pointercancel', up)
    return () => {
      stage.removeEventListener('pointerdown', down, true)
      document.removeEventListener('pointermove', move)
      document.removeEventListener('pointerup', up)
      document.removeEventListener('pointercancel', up)
    }
  }, [])

  return (
    <svg ref={svg} className="marquee viewline" data-test="view-line" aria-hidden="true">
      {line && <line {...line} />}
    </svg>
  )
}
