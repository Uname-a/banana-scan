// SPDX-License-Identifier: AGPL-3.0-only
// A sheet offset along its normal (ReKernel.offsetSheet): every face moved
// the same distance, sewn as the sheet was — the inner skin of a wall, or a
// surface to cut a clearance by.

import type { Vec3 } from '../../../src/core/types'
import { parseHistory } from './kernelMath'
import { HASH_BOUND, isTrap, KernelError } from './kernelOps'
import { rawRefusal } from './kernelShell'
import type { Shape } from './kernelTypes'
import type { OcctLike } from './occtTypes'
import type { ReKernel } from './kernel'

/** How far a point of the offset may lie off the distance asked, mm. */
const OFF_MM = 5e-3

/** How many points of the offset, and of each face, are held to it. */
const HELD_POINTS = 120

/**
 * A sheet offset by `distance` along its faces' normals, against them where
 * negative: the kernel's own offset of the sheet; where that does not come
 * back whole, the far skin of the sheet thickened by the distance. What is
 * handed back is a sheet of the pieces the sheet was, passes the kernel's
 * check, lies the distance off the sheet everywhere, and has every one of
 * its faces — refused otherwise, in words. A face that curves tighter than
 * the distance is the caller's to look for first (faceOffsetLimits). The
 * sheet stays the caller's.
 */
export function offsetSheet(occt: OcctLike, kernel: ReKernel, sheet: Shape, distance: number): Shape {
  if (!(Math.abs(distance) > 1e-9)) throw new KernelError('the offset needs a distance.')
  // units-ok: build message, also the agent's answer
  const said = `the kernel's offset of the sheet ${distance > 0 ? 'along' : 'against'} its normal by ${Math.abs(distance)} mm`
  const reasons: string[] = []
  for (const make of [() => ownOffset(occt, sheet, distance), () => farSkin(occt, kernel, sheet, distance)]) {
    let made: Shape | null = null
    try {
      made = make()
      const fault = sheetFault(kernel, sheet, made, distance)
      if (fault === null) return made
      reasons.push(`came out broken: ${fault}`)
    } catch (e) {
      if (isTrap(e)) throw e
      reasons.push(`failed (${rawRefusal(e)})`)
    }
    if (made !== null) occt.release(made)
  }
  throw new KernelError(`${said} ${reasons[0]}.`)
}

function ownOffset(o: OcctLike, sheet: Shape, distance: number): Shape {
  const made = o.offset(sheet, distance, 1e-3) as Shape
  // A compound of one shell or one face is that shell or face.
  if (!o.isNull(made) && o.getShapeType(made) === 'compound') {
    const shells = o.getSubShapes(made, 'shell')
    const faces = o.getSubShapes(made, 'face')
    const one = shells.length === 1 && o.subShapeCount(shells[0], 'face') === faces.length ? shells[0] : shells.length === 0 && faces.length === 1 ? faces[0] : null
    for (const s of [...shells, ...faces]) if (s !== one) o.release(s)
    if (one !== null) {
      o.release(made)
      return one as Shape
    }
  }
  return made
}

/** The far side of the sheet thickened by the distance: the faces of that
 *  solid neither the sheet's own nor the walls round its rim. */
function farSkin(o: OcctLike, kernel: ReKernel, sheet: Shape, distance: number): Shape {
  const thick = kernel.thickenTracked(sheet, Math.abs(distance), distance > 0 ? 'out' : 'in')
  const faces = o.getSubShapes(thick.shape, 'face')
  try {
    const near = new Set(thick.skin.keys())
    const walls = new Set<number>()
    for (const hs of parseHistory(o.edgeToFaceMap(thick.shape, HASH_BOUND)).values()) if (hs.some((h) => near.has(h))) for (const h of hs) walls.add(h)
    const far = faces.filter((f) => !walls.has(o.hashCode(f, HASH_BOUND)))
    if (far.length === 0) throw new KernelError('the sheet thickened has no far side')
    const sewn = kernel.sewSheet(far as Shape[], 1e-3)
    // The solid's far side looks out of it: along the sheet's normal for an
    // offset out, against it for one in.
    if (distance > 0) return sewn.shape
    const turned = o.reverseShape(sewn.shape) as Shape
    o.release(sewn.shape)
    return turned
  } finally {
    for (const f of faces) o.release(f)
    o.release(thick.shape)
  }
}

/** What is wrong with a sheet's offset, or null: see offsetSheet. */
function sheetFault(k: ReKernel, sheet: Shape, made: Shape, distance: number): string | null {
  if (!k.isSurface(made)) return "the kernel's own check finds it no sheet"
  const pieces = [made, sheet].map((s) => k.sheetPieceCount(s))
  if (pieces[0] !== pieces[1]) return `it is ${pieces[0]} pieces, where the sheet is ${pieces[1]}`
  const d = Math.abs(distance)
  const e = k.extent(sheet)
  const chord = Math.max(0.02, 2e-3 * Math.hypot(...[0, 1, 2].map((i) => e.max[i] - e.min[i])))
  const tol = Math.max(OFF_MM, 1e-3 * d)
  const p = k.mesh(made, chord, undefined, { copy: true }).positions
  const n = p.length / 3
  const step = Math.max(1, Math.floor(n / HELD_POINTS))
  for (let i = 0; i < n; i += step) {
    const at: Vec3 = [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]]
    const off = k.distanceToPoint(sheet, at)
    // units-ok: build message, also the agent's answer
    if (Math.abs(off - d) > tol) return `at (${at.map((v) => v.toFixed(2)).join(', ')}) it lies ${off.toFixed(3)} mm off the sheet, not ${d}`
  }
  // Every face of the sheet has its own beside it: a face the offset ate
  // leaves a hole nothing else tells of. On its far side, or on both.
  const faces = k.facesOf(sheet)
  try {
    const lost = faces.filter((f) => {
      const m = k.mesh(f, chord, undefined, { copy: true })
      const count = m.indices.length / 3
      const by = Math.max(1, Math.floor(count / 12))
      for (let t = 0; t < count; t += by) {
        const [a, b, c] = [m.indices[t * 3] * 3, m.indices[t * 3 + 1] * 3, m.indices[t * 3 + 2] * 3]
        const at = [0, 1, 2].map((i) => (m.positions[a + i] + m.positions[b + i] + m.positions[c + i]) / 3) as Vec3
        if (Math.abs(k.distanceToPoint(made, at) - d) <= tol + chord) return false
      }
      return true
    })
    if (lost.length > 0) return `${lost.length === 1 ? 'a face' : `${lost.length} faces`} of the sheet ${lost.length === 1 ? 'is' : 'are'} gone from it — narrower than the distance takes in a corner`
  } finally {
    k.release(...faces)
  }
  return null
}
