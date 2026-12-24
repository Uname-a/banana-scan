// SPDX-License-Identifier: AGPL-3.0-only
// i18n-ok-file: English from before the workspace had a word list (../words), to be moved there.
// The texture seen flat, beside the 3D view (the `split` slot): the height
// field shaded or coloured by height, panned with a drag and zoomed with the
// wheel, the height under the pointer read in the display units, a crop
// rectangle with handles to drag, the repeat's lattice drawn over it, and
// the tile shown three by three to judge its seams.

import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { useLength } from '../../../src/app/useUnits'
import type { HeightField, Period } from '../core/types'
import { fieldRange, fieldRgba, type FieldLook } from './fieldPicture'

/** A rectangle on the field, mm from its low corner: its centre, width,
 *  height and turn (degrees, counter-clockwise). */
export interface Crop {
  center: [number, number]
  width: number
  height: number
  angle: number
}

interface View {
  /** The field's point at the canvas's centre, mm. */
  center: [number, number]
  /** Pixels per mm. */
  zoom: number
}

type Drag = { kind: 'pan'; x: number; y: number; view: View } | { kind: 'move' | 'corner'; x: number; y: number; crop: Crop }

export function HeightView({
  field,
  crop,
  onCrop,
  period,
  repeat = false,
  look: lookIn,
}: {
  field: HeightField | null
  crop?: Crop | null
  onCrop?: (crop: Crop) => void
  period?: Period | null
  /** The field is a tile: show it three by three. */
  repeat?: boolean
  look?: FieldLook
}) {
  const len = useLength()
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState<[number, number]>([400, 400])
  const [look, setLook] = useState<FieldLook>(lookIn ?? 'shade')
  const [view, setView] = useState<View | null>(null)
  const [reading, setReading] = useState<{ u: number; v: number; h: number } | null>(null)
  const drag = useRef<Drag | null>(null)

  const tileW = field ? field.cols * field.cell : 1
  const tileH = field ? field.rows * field.cell : 1
  const spanW = repeat ? 3 * tileW : tileW
  const spanH = repeat ? 3 * tileH : tileH

  // The view fits the field whenever another field comes in.
  useEffect(() => {
    if (!field) return
    setView({ center: [spanW / 2, spanH / 2], zoom: Math.min(size[0] / spanW, size[1] / spanH) * 0.92 })
    // Only a new field, or a change between one tile and nine, refits.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [field, repeat])

  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const ro = new ResizeObserver(() => setSize([Math.max(50, el.clientWidth), Math.max(50, el.clientHeight)]))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const toField = (px: number, py: number, v: View): [number, number] => [v.center[0] + (px - size[0] / 2) / v.zoom, v.center[1] - (py - size[1] / 2) / v.zoom]
  const toPx = (u: number, w: number, v: View): [number, number] => [size[0] / 2 + (u - v.center[0]) * v.zoom, size[1] / 2 - (w - v.center[1]) * v.zoom]

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const dpr = window.devicePixelRatio || 1
    const w = Math.round(size[0] * dpr)
    const h = Math.round(size[1] * dpr)
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d')
    if (!ctx || !field || !view) return
    const from = toField(0, size[1], view)
    const rgba = fieldRgba(field, w, h, look, {
      from,
      span: [size[0] / view.zoom, size[1] / view.zoom],
      repeat: repeat ? Number.POSITIVE_INFINITY : 1,
      range: fieldRange(field),
    })
    ctx.putImageData(new ImageData(rgba as Uint8ClampedArray<ArrayBuffer>, w, h), 0, 0)
    ctx.scale(dpr, dpr)
    const css = getComputedStyle(canvas)
    const accent = css.getPropertyValue('--accent').trim() || '#1877c0'
    if (repeat) {
      // The middle tile's outline: the one the file keeps.
      const [x0, y0] = toPx(tileW, 2 * tileH, view)
      ctx.strokeStyle = accent
      ctx.lineWidth = 1.5
      ctx.strokeRect(x0, y0, tileW * view.zoom, tileH * view.zoom)
    }
    if (period && period.confidence > 0) {
      ctx.fillStyle = accent
      const [a, b] = [period.a, period.b]
      for (let i = -6; i <= 6; i++) {
        for (let j = -6; j <= 6; j++) {
          const [x, y] = toPx(spanW / 2 + i * a[0] + j * b[0], spanH / 2 + i * a[1] + j * b[1], view)
          ctx.beginPath()
          ctx.arc(x, y, 2.5, 0, 2 * Math.PI)
          ctx.fill()
        }
      }
    }
    if (crop) {
      ctx.save()
      const [cx, cy] = toPx(crop.center[0], crop.center[1], view)
      ctx.translate(cx, cy)
      ctx.rotate((-crop.angle * Math.PI) / 180)
      ctx.strokeStyle = accent
      ctx.lineWidth = 2
      ctx.setLineDash([6, 4])
      const cw = crop.width * view.zoom
      const ch = crop.height * view.zoom
      ctx.strokeRect(-cw / 2, -ch / 2, cw, ch)
      ctx.setLineDash([])
      ctx.fillStyle = accent
      ctx.fillRect(cw / 2 - 5, -ch / 2 - 5, 10, 10)
      ctx.restore()
    }
    // toField and toPx read size and view, both in the list.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [field, view, size, look, crop, period, repeat])

  const cropCorner = (c: Crop, v: View): [number, number] => {
    const t = (c.angle * Math.PI) / 180
    const du = c.width / 2
    const dv = c.height / 2
    return toPx(c.center[0] + du * Math.cos(t) - dv * Math.sin(t), c.center[1] + du * Math.sin(t) + dv * Math.cos(t), v)
  }

  const onDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!view) return
    const rect = e.currentTarget.getBoundingClientRect()
    const x = e.clientX - rect.left
    const y = e.clientY - rect.top
    e.currentTarget.setPointerCapture(e.pointerId)
    if (crop && onCrop) {
      const [kx, ky] = cropCorner(crop, view)
      if (Math.hypot(x - kx, y - ky) < 10) {
        drag.current = { kind: 'corner', x, y, crop }
        return
      }
      const [cu, cv] = toField(x, y, view)
      const t = (-crop.angle * Math.PI) / 180
      const du = (cu - crop.center[0]) * Math.cos(t) - (cv - crop.center[1]) * Math.sin(t)
      const dv = (cu - crop.center[0]) * Math.sin(t) + (cv - crop.center[1]) * Math.cos(t)
      if (Math.abs(du) <= crop.width / 2 && Math.abs(dv) <= crop.height / 2) {
        drag.current = { kind: 'move', x, y, crop }
        return
      }
    }
    drag.current = { kind: 'pan', x, y, view }
  }

  const onMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!view || !field) return
    const rect = e.currentTarget.getBoundingClientRect()
    const x = e.clientX - rect.left
    const y = e.clientY - rect.top
    const d = drag.current
    if (d?.kind === 'pan') {
      setView({ ...d.view, center: [d.view.center[0] - (x - d.x) / d.view.zoom, d.view.center[1] + (y - d.y) / d.view.zoom] })
      return
    }
    if (d && onCrop) {
      const [u0, v0] = toField(d.x, d.y, view)
      const [u1, v1] = toField(x, y, view)
      if (d.kind === 'move') {
        onCrop({ ...d.crop, center: [d.crop.center[0] + u1 - u0, d.crop.center[1] + v1 - v0] })
      } else {
        // The corner sets the size, and the turn from the centre.
        const du = u1 - d.crop.center[0]
        const dv = v1 - d.crop.center[1]
        const half = Math.hypot(d.crop.width, d.crop.height) / 2
        const r = Math.max(field.cell * 4, Math.hypot(du, dv))
        const s = r / half
        const turn = Math.atan2(dv, du) - Math.atan2(d.crop.height, d.crop.width)
        onCrop({ ...d.crop, width: d.crop.width * s, height: d.crop.height * s, angle: (turn * 180) / Math.PI })
      }
      return
    }
    const [u, v] = toField(x, y, view)
    const c = Math.floor((((u % tileW) + tileW) % tileW) / field.cell)
    const r = Math.floor((((v % tileH) + tileH) % tileH) / field.cell)
    const inside = repeat || (u >= 0 && v >= 0 && u < tileW && v < tileH)
    const h = inside ? field.heights[r * field.cols + c] : NaN
    setReading(Number.isNaN(h) ? null : { u, v, h })
  }

  const onUp = () => {
    drag.current = null
  }

  const onWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    if (!view) return
    const rect = e.currentTarget.getBoundingClientRect()
    const x = e.clientX - rect.left
    const y = e.clientY - rect.top
    const [u, v] = toField(x, y, view)
    const zoom = view.zoom * Math.exp(-e.deltaY * 0.0015)
    // Zoom about the point under the pointer, which stays where it is.
    setView({ zoom, center: [u - (x - size[0] / 2) / zoom, v + (y - size[1] / 2) / zoom] })
  }

  return (
    <div className="texture-heightview" ref={wrapRef} data-test="texture-heightview">
      {field ? (
        <canvas
          ref={canvasRef}
          style={{ width: size[0], height: size[1] }}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerLeave={() => setReading(null)}
          onWheel={onWheel}
        />
      ) : (
        <p className="hint">The texture shows here once it is lifted off the scan.</p>
      )}
      {field && (
        <div className="texture-heightview-bar">
          <div className="moderow" role="radiogroup" aria-label="Height view look">
            {(['shade', 'ramp'] as const).map((l) => (
              <button key={l} role="radio" aria-checked={look === l} className={look === l ? 'on' : undefined} onClick={() => setLook(l)}>
                {l === 'shade' ? 'Shaded' : 'By height'}
              </button>
            ))}
          </div>
          <span className="texture-heightview-size">
            {len.fmt(tileW, 2)} × {len.fmt(tileH, 2)}
          </span>
          {reading && (
            <span className="texture-heightview-reading" data-test="texture-reading">
              {len.fmt(reading.h, 4, { signed: true })}
            </span>
          )}
        </div>
      )}
    </div>
  )
}
