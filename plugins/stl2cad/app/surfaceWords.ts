// SPDX-License-Identifier: AGPL-3.0-only
// A face's surface in words, its sizes through the display units.

import type { Message } from '../../../src/i18n'
import type { Surface } from '../core/surfaces'
import { msg } from '../words'

/** A flank's angle to the plane square to its axis, degrees: 30 for the 60°
 *  profile of a metric thread. */
export const flankAngle = (slope: number): number => (Math.atan(Math.abs(slope)) * 180) / Math.PI

export function surfaceWords(s: Surface, fmt: (mm: number) => string): Message {
  switch (s.kind) {
    case 'plane':
      return msg('stl2cad.surface.plane')
    case 'cylinder':
      return msg('stl2cad.surface.cylinder', { d: fmt(2 * s.cylinder.r) })
    case 'cone':
      return msg('stl2cad.surface.cone', { angle: ((2 * s.cone.half * 180) / Math.PI).toFixed(2) })
    case 'sphere':
      return msg('stl2cad.surface.sphere', { d: fmt(2 * s.sphere.r) })
    case 'torus':
      return msg('stl2cad.surface.torus', { R: fmt(s.torus.R), r: fmt(s.torus.r) })
    case 'helix': {
      const h = s.helix
      const params = { lead: fmt(Math.abs(h.lead)), angle: flankAngle(h.slope).toFixed(2), d0: fmt(2 * h.r0), d1: fmt(2 * h.r1) }
      return h.lead < 0 ? msg('stl2cad.surface.helix.left', params) : msg('stl2cad.surface.helix.right', params)
    }
    case 'freeform':
      return msg('stl2cad.surface.freeform')
  }
}
