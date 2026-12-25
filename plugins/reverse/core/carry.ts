// SPDX-License-Identifier: AGPL-3.0-only
// The model moved with the scan. What a feature holds as a place on the
// part — a frame, a point, a direction, a face or an edge by its
// fingerprint — is moved. What it holds as a coordinate — the XY plane at
// 5, the Z axis, a Move's distance along X, the box a query looks in — is
// left as it reads, so the expressions that drive it still do, and is given
// the pose of the axes it is told on (src/core/systems.ts): the frame the
// model was made in, wherever the scan has been laid since. The part comes
// out the same solid, moved.

import type { Rigid } from '../../../src/core/deviation/rigid'
import { transformFrame } from '../../../src/core/section/frame'
import { applied, movedPose, turned, type Pose } from '../../../src/core/systems'
import type { Vec3 } from '../../../src/core/types'
import type { AxisRef, CurveSide, CurveSource, Feature, MirrorPlane, NetworkFeature, PlaneRef } from './features'
import { movedFingerprints } from './topo'
import type { StoredPick, StoredWhere } from './where'

/** `x` with its pose moved: one that has a pose already always, any other
 *  only when the model is `carried`. */
function reposed<T extends { pose?: Pose }>(x: T, by: Rigid, carried: boolean): T {
  if (!x.pose && !carried) return x
  const { pose: _was, ...rest } = x
  void _was
  const pose = movedPose(x.pose, by)
  return (pose ? { ...rest, pose } : rest) as T
}

/** A plane reference as the part moves. A plane fitted on a face belongs to
 *  no element and moves here, as a sketch's own frame does; so does the
 *  frame of a body's face. */
export function movedPlane<P extends MirrorPlane>(p: P, by: Rigid, carried = false): P {
  if (p.kind === 'face') return p
  if (p.kind === 'fitted' || p.kind === 'bodyFace') return { ...p, frame: transformFrame(p.frame, by) }
  return reposed(p as Exclude<PlaneRef, { kind: 'fitted' | 'bodyFace' }>, by, carried) as P
}

const movedAxis = (a: AxisRef, by: Rigid, carried: boolean): AxisRef => (a.kind === 'world' ? reposed(a, by, carried) : a)

/** A network's points are on the scan, in its frame: they go with it. */
export const movedNetwork = <T extends Pick<NetworkFeature, 'nodes' | 'curves' | 'cells' | 'region'>>(n: T, by: Rigid): T => ({
  ...n,
  nodes: n.nodes.map((x) => ({ ...x, at: applied(by, x.at) })),
  curves: n.curves.map((c) => ({ ...c, via: c.via.map((p) => applied(by, p)) })),
  cells: n.cells.map((c) => ({ ...c, seed: applied(by, c.seed), ...(c.centre ? { centre: applied(by, c.centre) } : {}) })),
  ...(n.region ? { region: { ...n.region, seed: applied(by, n.region.seed), planes: n.region.planes.map((q) => ({ origin: applied(by, q.origin), normal: turned(by, q.normal) })) } } : {}),
})

/** A curve's points are on the scan, and go with it; so do the planes. */
function movedCurve(s: CurveSource, by: Rigid, carried: boolean): CurveSource {
  switch (s.by) {
    case 'points':
    case 'crease':
      return { ...s, points: s.points.map((p) => applied(by, p)) }
    case 'rim':
      return { ...s, at: applied(by, s.at), ...(s.near ? { near: applied(by, s.near) } : {}) }
    case 'tube':
      return { ...s, start: applied(by, s.start), dir: turned(by, s.dir) }
    case 'meet': {
      const side = (x: CurveSide): CurveSide => ('at' in x ? { ...x, at: applied(by, x.at) } : 'plane' in x ? { plane: movedPlane(x.plane, by, carried) } : x)
      return { ...s, sides: [side(s.sides[0]), side(s.sides[1])], ...(s.near ? { near: applied(by, s.near) } : {}) }
    }
    default:
      return s
  }
}

/** A kept query as the part moves: its points and directions moved, its box
 *  posed. */
export function movedWhere(w: StoredWhere, by: Rigid): StoredWhere {
  const { box: _box, pose: _pose, ...rest } = w
  void _box
  void _pose
  return {
    ...rest,
    ...(w.box ? reposed({ box: w.box, ...(w.pose ? { pose: w.pose } : {}) }, by, true) : {}),
    ...(w.near ? { near: { ...w.near, at: applied(by, w.near.at) } } : {}),
    ...(w.through ? { through: { ...w.through, at: applied(by, w.through.at) } } : {}),
    ...(w.between ? { between: w.between.map((d) => turned(by, d)) } : {}),
    ...(w.coaxial ? { coaxial: { ...w.coaxial, at: applied(by, w.coaxial.at), dir: turned(by, w.coaxial.dir) } } : {}),
    ...(w.exclude && !('prints' in w.exclude) ? { exclude: movedWhere(w.exclude, by) } : {}),
  }
}

const movedPicks = <F>(picks: StoredPick<F>[], by: Rigid): StoredPick<F>[] => picks.map((p) => ({ ...p, where: movedWhere(p.where, by) }))

/** What moves of a feature under any alignment, as it always has. */
function framed(f: Feature, by: Rigid, carried: boolean): Feature {
  switch (f.kind) {
    case 'network':
      return movedNetwork(f, by)
    case 'sketch':
      return { ...f, frame: transformFrame(f.frame, by), plane: movedPlane(f.plane, by, carried) }
    case 'cutPlane':
      return { ...f, plane: movedPlane(f.plane, by, carried) }
    case 'mirror':
      return { ...f, plane: movedPlane(f.plane, by, carried) }
    case 'curve':
      return { ...f, source: movedCurve(f.source, by, carried) }
    case 'splitFace':
      return f.plane ? { ...f, plane: movedPlane(f.plane, by, carried) } : f
    case 'sweep':
      return { ...f, ...(f.route ? { route: { ...f.route, points: f.route.points.map((p) => applied(by, p)) } } : {}), ...(typeof f.stand === 'object' ? { stand: { up: turned(by, f.stand.up) } } : {}) }
    case 'revolve':
      return { ...f, axis: movedAxis(f.axis, by, carried) }
    case 'pattern':
      return { ...f, ...(f.axis ? { axis: movedAxis(f.axis, by, carried) } : {}), ...(f.axis2 ? { axis2: movedAxis(f.axis2, by, carried) } : {}), ...(f.turnAbout ? { turnAbout: movedAxis(f.turnAbout, by, carried) } : {}) }
    case 'draft':
      return carried || !('frame' in f.neutral) ? { ...f, neutral: movedPlane(f.neutral, by, carried) } : f
    case 'extrude': {
      const limit = (p: PlaneRef): PlaneRef => (carried || !('frame' in p) ? movedPlane(p, by, carried) : p)
      const extent = f.extent.kind === 'toPlane' ? { ...f.extent, plane: limit(f.extent.plane) } : f.extent.kind === 'betweenPlanes' ? { ...f.extent, a: limit(f.extent.a), b: limit(f.extent.b) } : f.extent
      return { ...f, extent, ...(carried && f.direction ? { direction: turned(by, f.direction) } : {}) }
    }
    default:
      return f
  }
}

/** What else is a place, or is told on the axes, once the model is carried. */
function carriedOver(f: Feature, by: Rigid): Feature {
  const g = {
    ...f,
    ...('edgesWhere' in f && f.edgesWhere ? { edgesWhere: movedPicks(f.edgesWhere, by) } : {}),
    ...('facesWhere' in f && f.facesWhere ? { facesWhere: movedPicks(f.facesWhere, by) } : {}),
  } as Feature
  switch (g.kind) {
    case 'gear':
      return { ...g, origin: applied(by, g.origin), dir: turned(by, g.dir), zeroDir: turned(by, g.zeroDir) }
    case 'split':
      return typeof g.keep === 'object' ? { ...g, keep: { at: g.keep.at.map((p): Vec3 => applied(by, p)) } } : g
    case 'surface':
      return {
        ...g,
        ...(g.fit.normal || g.fit.along ? { fit: { ...g.fit, ...(g.fit.normal ? { normal: turned(by, g.fit.normal) } : {}), ...(g.fit.along ? { along: turned(by, g.fit.along) } : {}) } } : {}),
        ...(g.regionBox ? { regionBox: reposed(g.regionBox, by, true) } : {}),
      }
    default:
      return g
  }
}

/** The features whose own numbers, or whose build, are told on the axes: a
 *  Move's distances and angles, a STEP file's coordinates, the coordinate
 *  planes a plane or a cylinder fitted is held to, and the way round its
 *  axis a thread starts. */
const POSED = new Set<Feature['kind']>(['moveBody', 'import', 'surface', 'thread'])

/** A feature as the part moves. `carried`: all of it goes, so that it makes
 *  the same solid, moved. Without, what always went: the sketches with
 *  their planes, the networks, the routes and the picks — and whatever was
 *  carried once, which would be left behind otherwise. */
export function movedFeature(f: Feature, by: Rigid, carried: boolean): Feature {
  const g = framed(f, by, carried)
  const h = carried ? carriedOver(g, by) : g
  return movedFingerprints(POSED.has(h.kind) ? reposed(h, by, carried) : h, by)
}
