// SPDX-License-Identifier: AGPL-3.0-only
// What a fitted element rests on, read for whoever works out how far to
// trust it: how its numbers move when its points do, how much of the feature
// was seen, and the points themselves (core/fit/evidence).

import { surfaceOfElement } from '../../app/surfaces'
import { fitEvidence } from '../../core/fit/evidence'
import { commandHost } from '../host'
import { elementRefSchema, measuredElement, requireScan, type ElementRef } from '../refs'
import { int, obj } from '../schema'
import { CommandError, type Command } from '../types'

/** The most points one answer gives: some 800 KB of numbers. */
const POINTS_MOST = 6000

/** Whether the scan's own normals face the way out of a round surface
 *  (outside: a shaft) or into it (inside: a bore); undefined where the
 *  viewport has none. */
function sideOf(vertices: Uint32Array, normals: Float32Array): 'inside' | 'outside' | undefined {
  const own = commandHost().session.sceneRef.current?.scanGeometry?.()?.getAttribute('normal')?.array
  if (!own) return undefined
  let vote = 0
  vertices.forEach((v, i) => {
    for (let k = 0; k < 3; k++) vote += own[v * 3 + k] * normals[i * 3 + k]
  })
  return vote >= 0 ? 'outside' : 'inside'
}

export const evidence: Command<{ element: ElementRef; points?: number }> = {
  name: 'evidence',
  title: 'What a fit rests on',
  description:
    'Read what a fitted element rests on, to work out a ± for it: a plane, sphere, cylinder, cone, torus or slot fitted on the scan (others are refused). Returns parameters (key, unit), named by directions { u, v, w } (w: a plane’s normal, else the axis; a sphere’s are X, Y, Z) about at, the fit’s middle — plane: offset, slopeU, slopeV; sphere: radius, moveU, moveV, moveW; cylinder: radius, moveU, moveV, tiltU, tiltV; cone: those and slope, the radius gained per mm; torus: tubeRadius, ringRadius, moves and tilts; slot: endRadius (half the width), halfSpine (half between the ends’ centres), moveU, moveV, tilts, turn (about w); a tilt is mm across per mm along the axis; a radius held at knownDiameter is not among them. covariance: theirs, in that order, for an error of one of every point, each on its own (null where the points do not hold them all): a point off by e outward changes parameter j by e · Σk covariance[j][k] · row[k], row being that point’s of rows below. Trap: neighbouring points of a scan err together, so scatter × √covariance is the least a value can be off, not its ±. coverage: how much was seen — share (0 to 1) of a plane’s patch box or of a whole ball, roundDeg of a cylinder or cone, tubeDeg and spineDeg of a torus, endsDeg of a slot’s two ends. Also used and regionSize (points), sigma (their scatter, mm), side (round kinds: inside, a bore, or outside), and with points: that many of the points used, evenly picked — vertices (scan vertex numbers), at and normals (x, y, z in turn; the fit’s outward normal), residuals (mm, outward positive) and rows (per point and in the parameters’ order, how far the surface moves along the normal there for one of each). Not a step of the history.',
  input: obj(
    {
      element: elementRefSchema('The fitted element.'),
      points: int(`Points to give, at most ${POINTS_MOST}; none by default. Some 130 bytes each.`, { minimum: 0, maximum: POINTS_MOST }),
    },
    ['element'],
  ),
  readOnly: true,
  run: async ({ element, points = 0 }) => {
    requireScan()
    const el = measuredElement(element)
    // As measured: an element turned to a direction still rests on the same
    // points, and its fit is the one made on them.
    const fit = el.measured ?? el.fit!
    const surface = el.source.type === 'fitted' ? surfaceOfElement(el.id) : null
    if (el.source.type !== 'fitted') {
      throw new CommandError('invalid_input', `${el.name} was ${el.source.type === 'picked' ? 'picked' : 'made from other elements or numbers'}, not fitted to a surface of the scan: it rests on no points of its own.`)
    }
    if (!surface) throw new CommandError('unavailable', `The surface ${el.name} was fitted on is not at hand — this needs the page with the scan shown, and the element fitted.`)
    const r = fitEvidence(fit, surface.points, el.source.settings)
    if (!r) throw new CommandError('invalid_input', `A ${fit.kind} is not fitted to a surface.`)
    const count = r.used.length
    const given = Math.min(points, count)
    const pick = Array.from({ length: given }, (_, i) => Math.floor(((i + 0.5) * count) / given))
    const three = (a: Float32Array, i: number) => [a[i * 3], a[i * 3 + 1], a[i * 3 + 2]]
    const side = fit.kind === 'plane' ? undefined : sideOf(r.used.map((i) => surface.vertices[i]), r.normals)
    return {
      element: { id: el.id, name: el.name, kind: el.kind },
      at: r.at,
      directions: r.directions,
      parameters: r.parameters,
      covariance: r.covariance,
      ...(r.covariance ? {} : { note: 'The points used do not hold every parameter of this fit: they lie too close together, or too few of them.' }),
      coverage: r.coverage,
      used: count,
      regionSize: fit.regionSize,
      sigma: fit.sigma,
      ...(side ? { side } : {}),
      ...(given > 0
        ? {
            points: {
              given,
              of: count,
              vertices: pick.map((i) => surface.vertices[r.used[i]]),
              at: pick.flatMap((i) => three(surface.points, r.used[i])),
              normals: pick.flatMap((i) => three(r.normals, i)),
              residuals: pick.map((i) => r.residuals[i]),
              rows: pick.flatMap((i) => Array.from(r.rows.subarray(i * r.parameters.length, (i + 1) * r.parameters.length))),
            },
          }
        : {}),
    }
  },
}
