// SPDX-License-Identifier: AGPL-3.0-only
// The STEP file read back: what was written is opened again by the CAD kernel
// and held to the solid it was written from, so that a file is offered only
// when another program will find the part in it. A solid the kernel calls
// valid can still come back from its own file with a face lost, or as loose
// faces, where the file's precision does not hold two edges together.

import { closedShells } from '../../../src/core/geometry/closedShells'
import type { Message } from '../../../src/i18n'
import { msg } from '../words'
import { facesByKind, solidStep, type SolidKernel, type SolidReport } from './solid'

/** The kernel as the reading back speaks to it. */
export type StepKernel = SolidKernel & { importStep(text: string): number }

/** The most the volume read back may differ from the solid's, as a share: a
 *  hundred-thousandth. The two are the same surfaces trimmed by the same
 *  edges, written with fifteen digits; a face trimmed otherwise shows. */
export const STEP_VOLUME_SHARE = 1e-5

export interface StepCheck {
  /** Whether the file holds the solid. */
  ok: boolean
  /** Why not, when not. */
  why: Message | null
  /** The faces read back, all kinds together. */
  faces: number
  /** How far the volume read back is from the solid's, as a share of it. */
  volumeOff: number
  /** The file's length in characters. */
  length: number
  seconds: number
}

export interface CheckedStep {
  /** The file, or null when it does not hold the solid. */
  text: string | null
  check: StepCheck
}

const total = (kinds: Record<string, number>): number => Object.values(kinds).reduce((n, k) => n + k, 0)

/** The solid written as STEP and read back. */
export function checkedStep(k: StepKernel, shape: number, report: Pick<SolidReport, 'faces' | 'solids' | 'volume'>, size: number): CheckedStep {
  const started = performance.now()
  const text = solidStep(k, shape)
  const check: StepCheck = { ok: false, why: null, faces: 0, volumeOff: NaN, length: text.length, seconds: 0 }
  let back: number | null = null
  const why = (() => {
    try {
      back = k.importStep(text)
    } catch (e) {
      return msg('stl2cad.step.why.unread', { reason: e instanceof Error ? e.message : String(e) })
    }
    const solids = k.getSubShapes(back, 'solid')
    const kinds = facesByKind(k, back)
    check.faces = total(kinds)
    if (solids.length !== report.solids) return msg('stl2cad.step.why.bodies', { read: solids.length, n: report.solids })
    const lost = [...new Set([...Object.keys(kinds), ...Object.keys(report.faces)])].some((kind) => (kinds[kind] ?? 0) !== (report.faces[kind] ?? 0))
    if (lost) return msg('stl2cad.step.why.faces', { read: check.faces, n: total(report.faces) })
    if (!k.isValid(back)) return msg('stl2cad.step.why.invalid')
    // Closed as its picture is: every edge of its triangles shared by two.
    const mesh = k.meshShape(back, { linearDeflection: Math.max(size * 2e-3, 1e-3), angularDeflection: 0.5 })
    if (closedShells(mesh.positions, mesh.indices).count < mesh.indices.length / 3) return msg('stl2cad.step.why.open')
    check.volumeOff = Math.abs(Math.abs(k.getVolume(back)) / report.volume - 1)
    if (!(check.volumeOff <= STEP_VOLUME_SHARE)) return msg('stl2cad.step.why.volume', { percent: (check.volumeOff * 100).toPrecision(2) })
    return null
  })()
  if (back !== null) k.release(back)
  check.why = why
  check.ok = why === null
  check.seconds = (performance.now() - started) / 1000
  return { text: check.ok ? text : null, check }
}
