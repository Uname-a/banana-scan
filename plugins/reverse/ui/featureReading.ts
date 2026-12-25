// SPDX-License-Identifier: AGPL-3.0-only
// What a feature reads, in the feature list's row and in the playback's
// caption: the picture of its kind, the number it turns on, and what it did
// to its body, in a word and in a sentence. Lengths read in the display
// units; with none given, millimetres.

import { unitWord, type DisplayUnits } from '../../../src/core/units'
import { type ExtrudeExtent, type Feature, toolsOf } from '../core/features'
import { copiesOf } from '../core/patternFeatures'
import { describePlaneRef } from '../core/resolve'
import { threadName } from '../core/thread'
import { describeEdgeIn, describeFaceIn } from '../core/topo'
import type { KeyIconName } from './reIcons'
import { lenBare, lenShort } from './reLength'

/** A file's size as a person reads it. */
export const fileSize = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} kB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`)

/** The one number a feature row reads beside its body operation: how far
 *  an extrude reaches, how far a revolve turns. */
export function keyParameter(f: { kind: 'extrude'; extent: ExtrudeExtent } | { kind: 'revolve'; angleDeg: number }, units: DisplayUnits = 'mm'): string {
  if (f.kind === 'revolve') return `${Math.round(f.angleDeg * 100) / 100}°`
  const e = f.extent
  switch (e.kind) {
    case 'distance':
      return lenShort(Math.abs(e.to - e.from), units)
    case 'symmetric':
      return lenShort(e.total, units)
    case 'toPlane':
      return 'to a plane'
    case 'toFace':
      return 'to a face'
    case 'toBody':
      return 'to a body'
    case 'fromBody':
      return 'from a body'
    case 'toNext':
      return 'to next'
    case 'toLast':
      return 'to last'
    case 'betweenPlanes':
      return 'between planes'
  }
}

/** The icon each kind of feature carries in its row. */
export const FEATURE_ICONS: Record<Feature['kind'], KeyIconName> = {
  sketch: 'sketch',
  extrude: 'extrude',
  revolve: 'revolve',
  shell: 'shell',
  fillet: 'fillet',
  chamfer: 'chamfer',
  hole: 'hole',
  curve: 'spline',
  // A thread is a screw of a profile about an axis — Revolve's picture, as
  // a coil's is; the key that starts one has a picture of its own.
  thread: 'revolve',
  extract: 'extract',
  gear: 'gear',
  cutPlane: 'cutPlane',
  mirror: 'mirror',
  boolean: 'combine',
  sheet: 'sheet',
  split: 'split',
  loft: 'loft',
  // A section carried along a path: a loft's picture is the nearest.
  sweep: 'loft',
  // A profile stood out of a surface: an extrude's picture is the nearest.
  wrap: 'extrude',
  // A sheet made a wall: the wall of a shell is the nearest picture.
  thicken: 'shell',
  pattern: 'pattern',
  draft: 'draft',
  moveFace: 'moveFace',
  deleteFace: 'deleteFace',
  replaceFace: 'replaceFace',
  untrim: 'untrim',
  refitBody: 'refitBody',
  splitFace: 'splitFace',
  // A wall stood on a line: an extrude's picture is the nearest.
  rib: 'extrude',
  // A body grown all round: the wall of a shell is the nearest picture.
  offsetBody: 'shell',
  extend: 'extend',
  fill: 'fill',
  import: 'importStep',
  moveBody: 'moveBody',
  surface: 'surface',
  // Patches fitted to the scan: a fitted surface's picture.
  network: 'surface',
  trim: 'trim',
}

/** What a row reads for a feature on a body, and the tooltip behind it. */
export function bodyFeatureReading(f: Exclude<Feature, { kind: 'sketch' | 'extrude' | 'revolve' }>, names: (id: number) => string, ctx: { sections: readonly { id: number; name: string }[]; elements: readonly { id: number; name: string }[] }, units: DisplayUnits = 'mm'): { text: string; title: string } {
  /** A length with its unit, to the hundredth of a millimetre. */
  const len = (v: number) => lenShort(v, units)
  /** The same without the unit, where the unit follows a second figure. */
  const bare = (v: number) => lenBare(v, units, 2)
  const faceText = describeFaceIn(units)
  const edgeText = describeEdgeIn(units)
  switch (f.kind) {
    case 'shell':
      return { text: `${len(f.thickness)} wall${f.walls?.length ? `, ${f.walls.length} more` : ''}`, title: `${names(f.body)} hollowed to a ${len(f.thickness)} wall${(f.walls ?? []).map((w) => `, ${len(w.thickness)} under ${w.faces.map(faceText).join('; ')}`).join('')}, ${f.faces.length} face${f.faces.length === 1 ? '' : 's'} opened: ${f.faces.map(faceText).join('; ')}` }
    case 'fillet': {
      if (f.full) return { text: 'Full round', title: `${f.full.length} top${f.full.length === 1 ? '' : 's'} of ${names(f.body)} rounded from side to side: ${f.full.map(faceText).join('; ')}` }
      if (f.between) return { text: `R ${len(f.radius)}`, title: `${names(f.body)} rounded between ${f.between.map((x) => x.map(faceText).join('; ')).join(' and ')}` }
      const varying = f.variable ?? []
      const radii = [...(f.edges.length > 0 ? [`R ${len(f.radius)}`] : []), ...varying.map((v) => `R ${bare(v.radius[0])} → ${len(v.radius[1])}`)]
      const plain = f.edges.length > 0 ? `${f.edges.length} edge${f.edges.length === 1 ? '' : 's'} of ${names(f.body)} rounded${f.chain ? ', tangent chains along' : ''}: ${f.edges.map(edgeText).join('; ')}` : ''
      const vary = varying.length > 0 ? `${varying.length} edge${varying.length === 1 ? '' : 's'}${f.edges.length > 0 ? '' : ` of ${names(f.body)}`} rounded at a varying radius, start → end: ${varying.map((v) => `${edgeText(v.edge)} ${len(v.radius[0])} → ${len(v.radius[1])}`).join('; ')}` : ''
      return { text: radii.length > 2 ? `${radii[0]} · ${radii.length - 1} more` : radii.join(' · '), title: [plain, vary].filter(Boolean).join('; and ') }
    }
    case 'chamfer': {
      const size = f.mode === 'twoDistances' ? `${bare(f.distance)} × ${len(f.distance2 ?? f.distance)}` : f.mode === 'distanceAngle' ? `${len(f.distance)} × ${Math.round((f.angleDeg ?? 45) * 100) / 100}°` : len(f.distance)
      const how = f.mode === 'twoDistances' ? `, ${len(f.distance)} on the reference face and ${len(f.distance2 ?? f.distance)} on the other${f.flip ? ' (flipped)' : ''}` : f.mode === 'distanceAngle' ? `, ${len(f.distance)} on the reference face at ${f.angleDeg ?? 45}° to it${f.flip ? ' (flipped)' : ''}` : ''
      return { text: size, title: `${f.edges.length} edge${f.edges.length === 1 ? '' : 's'} of ${names(f.body)} chamfered${how}${f.chain ? ', tangent chains along' : ''}: ${f.edges.map(edgeText).join('; ')}` }
    }
    case 'hole': {
      const axis = f.axis
      const along = axis.kind === 'element' ? `along ${ctx.elements.find((e) => e.id === axis.id)?.name ?? 'a deleted element'}` : axis.kind === 'point' ? `into ${faceText(axis.face)} at its centre` : `along ${faceText(axis.face)}`
      return { text: `${f.insert ? `${f.insert} insert · ` : ''}Ø ${len(2 * f.radius)}${f.depth === null ? ' through' : ` × ${len(f.depth)}`}`, title: `A hole ${f.insert ? `for an ${f.insert} heat-set insert ` : ''}in ${names(f.body)}, ${along}` }
    }
    case 'thread': {
      const name = threadName(f.standard, f.diameter, f.pitch)
      const where = f.length === null ? 'the whole face' : `${len(f.length)} from ${len(f.start)} in`
      return { text: `${name}${f.leftHanded ? ' LH' : ''}${f.offset > 0 ? ` · −${len(f.offset)}` : ''}${f.chamfer ? ' · 45°' : ''}`, title: `A ${f.leftHanded ? 'left' : 'right'}-hand ${name} thread on ${faceText(f.face)} of ${names(f.body)}, ${where}${f.offset > 0 ? `, every face of it ${len(f.offset)} into the material for clearance` : ''}${f.chamfer ? ', chamfered at 45° where it comes out of the body' : ''}` }
    }
    case 'extract': {
      const op = f.op === 'new' ? 'New body' : f.op === 'join' ? 'Join' : 'Cut'
      if (f.section !== undefined) return { text: `${op} · ${ctx.sections.find((x) => x.id === f.section)?.name ?? 'deleted section'}`, title: 'The shadow section’s outline stood up through the part’s thickness' }
      return { text: `${op} · ${ctx.elements.find((e) => e.id === f.element)?.name ?? 'deleted element'}`, title: `The element as a solid at its fitted extents${f.thickness > 0 ? `, a plane as a ${len(f.thickness)} slab` : ''}` }
    }
    case 'gear': {
      const op = f.op === 'new' ? 'New body' : f.op === 'join' ? 'Join' : 'Cut'
      const hand = f.helixDeg > 0 ? `, ${Math.abs(f.helixDeg).toFixed(2)}° right-hand` : f.helixDeg < 0 ? `, ${Math.abs(f.helixDeg).toFixed(2)}° left-hand` : ''
      const shift = Math.abs(f.shift) > 1e-4 ? `, shift ${f.shift.toFixed(3)}` : ''
      return {
        text: `${op} · z ${f.teeth} · m ${+f.module.toFixed(4)} · ${+f.pressureDeg.toFixed(2)}°${f.helixDeg ? ` · β ${f.helixDeg.toFixed(2)}°` : ''}`,
        title: `An involute ${f.helixDeg ? 'helical' : 'spur'} gear: ${f.teeth} teeth, module ${+f.module.toFixed(4)}, pressure angle ${+f.pressureDeg.toFixed(2)}°${hand}${shift}; tip Ø${len(f.tipDiameter)}, root Ø${len(f.rootDiameter)}, ${len(f.to - f.from)} wide${f.bore ? `, bore Ø${len(f.bore)}` : ''}${f.rootFillet ? `, root fillet R${len(f.rootFillet)}` : ''}`,
      }
    }
    case 'cutPlane':
      return { text: `at ${describePlaneRef(f.plane, ctx, units)}`, title: `${names(f.body)} cut at the plane, the side ${f.keep > 0 ? 'along' : 'against'} its normal kept` }
    case 'mirror':
      return { text: `about ${f.plane.kind === 'face' ? faceText(f.plane.face) : describePlaneRef(f.plane, ctx, units)}${f.join ? ' · joined' : ''}`, title: `${names(f.body)} mirrored${f.join ? ' and joined with the source' : ' into a body of its own'}` }
    case 'boolean': {
      const tools = toolsOf(f).map(names).join(', ')
      const one = toolsOf(f).length === 1
      return { text: `${f.op === 'join' ? 'Join' : f.op === 'cut' ? 'Cut' : 'Intersect'} ${tools}${f.keep ? ' · kept' : ''}`, title: `${names(f.body)} ${f.op === 'join' ? 'joined with' : f.op === 'cut' ? 'cut by' : 'intersected with'} ${tools}${!one && f.op !== 'join' ? ' in turn' : ''}, ${f.keep ? `which stay${one ? 's' : ''} ${one ? 'a body' : 'bodies'} of ${one ? 'its' : 'their'} own` : `which go${one ? 'es' : ''} into it`}` }
    }
    case 'sheet':
      return { text: `Surface · ${len(Math.abs(f.to - f.from))}`, title: `${names(f.sketchId)}'s pieces extruded as a surface from ${len(f.from)} to ${len(f.to)} along its normal — a cutter, not exported on its own` }
    case 'split':
      return { text: `by ${f.tools.map(names).join(', ')} · ${f.keep === 'scan' ? 'on the scan' : typeof f.keep === 'object' ? 'by points' : f.keep}`, title: `${names(f.body)} split by ${f.tools.map(names).join(', ')}, the fragments ${f.keep === 'scan' ? `lying on the scan within ${len(f.tolerance)} over ${Math.round(f.overlap * 100)} % of their faces` : f.keep === 'between' ? 'lying between the sheets' : typeof f.keep === 'object' ? `named by ${f.keep.at.length} point${f.keep.at.length === 1 ? '' : 's'} on them` : `the ${f.keep}`} kept` }
    case 'curve': {
      const s = f.source
      const on = (at: string | number) => (typeof at === 'number' ? names(at) : 'the scan')
      const side = (x: (typeof s & { by: 'meet' })['sides'][number]) => ('at' in x ? 'a face of the scan' : 'plane' in x ? 'a plane' : names(x.body))
      switch (s.by) {
        case 'points':
          return { text: `${s.points.length} points${s.on === 'middle' ? ' · middle' : ''}${s.closed ? ' · closed' : ''}`, title: `A smooth curve through ${s.points.length} points ${s.on === 'middle' ? 'down the middle of a tube' : s.on === 'free' ? 'in space' : `on ${on(s.on)}`}` }
        case 'crease':
          return { text: 'Edge of the scan', title: 'A sharp edge of the scan, followed' }
        case 'rim':
          return { text: 'Rim', title: s.open ? 'The open rim of the scan' : `The rim of a face of ${on(s.on)}` }
        case 'meet':
          return { text: 'Where two faces meet', title: `Where ${side(s.sides[0])} and ${side(s.sides[1])} meet, each carried on past its edge` }
        case 'project':
          return { text: `${names(s.sketchId)} on ${on(s.on)}`, title: `${names(s.sketchId)} dropped onto ${on(s.on)}` }
        case 'tube':
          return { text: 'Middle of a tube', title: 'Down the middle of a bent tube of the scan' }
        case 'offset':
          return { text: `${names(s.curve)} · ${len(s.distance)}`, title: `${names(s.curve)} carried ${len(s.distance)} sideways along ${on(s.on)}` }
      }
    }
    case 'loft':
      return { text: `${f.op === 'new' ? 'New body' : f.op === 'join' ? 'Join' : 'Cut'} · ${f.sketches.length} sketches${f.ruled ? '' : f.closed ? ', closed' : f.guides?.length ? ', guided' : ', smooth'}`, title: `A ${f.ruled ? 'ruled' : 'smooth'} loft through ${f.sketches.map(names).join(', ')}` }
    case 'sweep':
      if (f.route) {
        const bends = f.route.points.length - 2
        return { text: `${f.op === 'new' ? 'New body' : f.op === 'join' ? 'Join' : 'Cut'} · 3D route, ${bends} bend${bends === 1 ? '' : 's'}`, title: `${names(f.profile)}'s largest region swept along a route of ${f.route.points.length} points in 3D, bends of radius ${len(f.route.bendRadius)}${f.route.radii?.some((r) => r !== null) ? ' or their own' : ''}` }
      }
      return { text: `${f.op === 'new' ? 'New body' : f.op === 'join' ? 'Join' : 'Cut'} · along ${names(f.path!)}`, title: `${names(f.profile)}'s largest region swept along ${names(f.path!)}` }
    case 'wrap': {
      const on = ctx.elements.find((e) => e.id === f.surface)?.name ?? `element ${f.surface}`
      const out = (f.op !== 'cut') !== Boolean(f.flip)
      return { text: `${f.op === 'new' ? 'New body' : f.op === 'join' ? 'Emboss' : 'Deboss'} · ${len(f.depth)} on ${on}`, title: `${f.regions.length} region${f.regions.length === 1 ? '' : 's'} of ${names(f.sketchId)} wrapped onto ${on}, lengths kept along it, ${len(f.depth)} ${out ? 'out of' : 'into'} the surface${f.op === 'new' ? ', a body of its own' : f.op === 'join' ? ', joined to what it meets' : ', cut from what it meets'}` }
    }
    case 'thicken':
      return { text: `${f.op === 'new' ? 'New body' : f.op === 'join' ? 'Join' : 'Cut'} · ${len(f.thickness)} ${f.side}`, title: `${names(f.sheet)} made a solid ${len(f.thickness)} thick, ${f.side === 'out' ? 'along its normal' : f.side === 'in' ? 'against its normal' : 'half each way'}${f.op === 'new' ? ', a body of its own' : f.op === 'join' ? ', joined to what it meets' : ', cut from what it meets'}` }
    case 'draft':
      return { text: `${Math.round(f.angleDeg * 100) / 100}° · ${f.faces.length} face${f.faces.length === 1 ? '' : 's'}`, title: `${f.faces.length} face${f.faces.length === 1 ? '' : 's'} of ${names(f.body)} leaned ${f.angleDeg}° about ${f.neutral.kind === 'face' ? faceText(f.neutral.face) : describePlaneRef(f.neutral, ctx, units)}: ${f.faces.map(faceText).join('; ')}` }
    case 'moveFace': {
      const sign = `${f.offset >= 0 ? '+' : '−'}${len(Math.abs(f.offset))}`
      if (f.faces.length !== 1) return { text: `${sign} · ${f.faces.length} faces`, title: `${f.faces.length} faces of ${names(f.body)} offset by ${len(f.offset)} — cylinders in radius, the rest along their outward normals: ${f.faces.map(faceText).join('; ')}` }
      const face = f.faces[0]
      return { text: sign, title: `${faceText(face)} of ${names(f.body)} ${face.kind === 'cylinder' ? `resized by ${len(f.offset)} in radius` : `moved ${len(Math.abs(f.offset))} ${f.offset >= 0 ? 'outward' : 'inward'} along its normal`}` }
    }
    case 'replaceFace':
      return { text: `by ${names(f.sheet)}`, title: `${f.faces.map(faceText).join('; ')} of ${names(f.body)} replaced by ${names(f.sheet)}, the faces round it carried on or cut back to meet it` }
    case 'untrim': {
      const n = f.edges?.length ?? 0
      const past = f.by !== undefined ? `, carried on ${len(f.by)} past it` : ''
      return { text: n === 0 ? 'whole' : `${n} edge${n === 1 ? '' : 's'} off`, title: `${f.faces.map(faceText).join('; ')} of ${names(f.body)} as a surface of its own${n === 0 ? ', the whole of it' : `, without the boundaries of ${f.edges!.map(edgeText).join('; ')}`}${past}` }
    }
    case 'refitBody': {
      const held = { tight: 'tightly', loose: 'loosely', left: 'left' }
      const others = (f.holds ?? []).map((h) => `${h.faces.length} ${held[h.hold]}`)
      return { text: ['to the scan', ...others].join(' · '), title: `The faces of ${names(f.body)} moved onto the scan, held ${f.hold === 'left' ? 'where they are' : held[f.hold]}${others.length > 0 ? `, but for ${others.join(' and ')}` : ''}; the rounds put back at their radius` }
    }
    case 'rib':
      return { text: `${len(f.thickness)} thick`, title: `A rib ${len(f.thickness)} thick along ${names(f.sketchId)}, filled to the faces of ${names(f.body)}${f.draftDeg ? `, its sides leaning ${Math.round(f.draftDeg * 100) / 100}°` : ''}` }
    case 'splitFace':
      return { text: `${f.faces.length} face${f.faces.length === 1 ? '' : 's'}`, title: `${f.faces.length} face${f.faces.length === 1 ? '' : 's'} of ${names(f.body)} split along ${f.sketchId !== undefined ? 'a sketch' : f.sheet !== undefined ? names(f.sheet) : 'a plane'}: ${f.faces.map(faceText).join('; ')}` }
    case 'deleteFace':
      return { text: `${f.faces.length} face${f.faces.length === 1 ? '' : 's'}`, title: `${f.faces.length} face${f.faces.length === 1 ? '' : 's'} taken off ${names(f.body)}, the faces round them run on over the gap: ${f.faces.map(faceText).join('; ')}` }
    case 'pattern':
      if (f.features || f.skip?.length) {
        const n = copiesOf(f)
        const out = f.skip?.length ? `, without ${f.skip.join(', ')}` : ''
        const what = f.features ? `${f.features.length} feature${f.features.length === 1 ? '' : 's'}` : 'the body'
        return { text: `${n - (f.skip?.length ?? 0)} of ${n}${f.features ? ` · ${what}` : ''}`, title: `${f.features ? `${what} of ${names(f.body)}` : names(f.body)} ${f.mode === 'circular' ? 'turned about the axis' : f.mode === 'curve' ? `along ${names(f.path!)}` : 'stepped along the axis'}, ${n} in all${out}` }
      }
      if (f.mode === 'curve') return { text: `${f.count} × ${f.step > 0 ? `every ${len(f.step)}` : 'evenly'}`, title: `${names(f.body)} along ${names(f.path!)}, ${f.count} in all, ${f.step > 0 ? `${len(f.step)} apart along it` : 'evenly to its end'}${f.back ? ', the other way along it' : ''}${f.turn ? (f.turnAbout ? ', each turned with it about one direction' : ', each turned with it') : ''}` }
      return f.mode === 'linear' && f.axis2 && (f.count2 ?? 1) > 1
        ? { text: `${f.count} × ${f.count2} · ${len(f.step)} × ${len(f.step2 ?? 0)}`, title: `${names(f.body)} in a grid: ${f.count} along its first direction every ${len(f.step)}, ${f.count2} rows every ${len(f.step2 ?? 0)}` }
        : { text: `${f.count} × ${f.mode === 'circular' ? `over ${Math.round(f.step * 100) / 100}°` : `every ${len(f.step)}`}`, title: `${names(f.body)} ${f.mode === 'circular' ? 'turned about' : 'stepped along'} its axis${f.back ? ' the other way' : ''}, ${f.count} in all` }
    case 'offsetBody':
      return { text: `${f.distance >= 0 ? '+' : '−'}${len(Math.abs(f.distance))}${f.keep ? ' · new body' : ''}`, title: `${names(f.body)} ${f.distance >= 0 ? 'grown' : 'shrunk'} ${len(Math.abs(f.distance))} all round${f.keep ? ', the body kept as it was and the offset a body of its own' : ''}` }
    case 'fill':
      return { text: `${f.edges.length} edge${f.edges.length === 1 ? '' : 's'} · ${f.hold}`, title: `An opening of ${names(f.body)} closed with a patch, ${f.hold === 'tangent' ? 'tangent to it' : 'in contact'} along ${f.edges.length} edge${f.edges.length === 1 ? '' : 's'}${f.except?.length ? `, ${f.except.length} the other way` : ''}: ${f.edges.map(edgeText).join('; ')}` }
    case 'extend':
      return { text: `+${len(f.distance)} · ${f.way} · ${f.edges.length} edge${f.edges.length === 1 ? '' : 's'}`, title: `${names(f.body)} carried on ${len(f.distance)} ${f.way === 'curved' ? 'as it bends' : 'straight'} past ${f.edges.length} edge${f.edges.length === 1 ? '' : 's'}: ${f.edges.map(edgeText).join('; ')}` }
    case 'trim':
      return { text: `${f.tools.length} surface${f.tools.length === 1 ? '' : 's'} · within ${len(f.tolerance)}`, title: `A box round the scan cut by ${f.tools.map((t) => (t.kind === 'body' ? names(t.id) : (ctx.elements.find((e) => e.id === t.id)?.name ?? 'a deleted element'))).join(', ')}; the faces lying on the scan within ${len(f.tolerance)} over ${Math.round(f.overlap * 100)} % of their samples kept and sewn` }
    case 'import':
      return { text: f.file.name, title: `${f.file.name} imported — ${fileSize(f.file.size)}: a body for every solid in it, named as the file names its parts` }
    case 'moveBody':
      return moveReading(f, names, units)
    case 'network': {
      const curves = f.curves.length
      const cells = f.cells.length
      return { text: `${cells} patch${cells === 1 ? '' : 'es'} · ${curves} curve${curves === 1 ? '' : 's'}`, title: `A patch network: ${curves} curve${curves === 1 ? '' : 's'} drawn on the scan, ${f.curves.filter((c) => c.crease).length} of them creases, and ${cells} region${cells === 1 ? '' : 's'} they close filled with B-spline patches fitted to the scan together — sharing the curves between them and meeting tangent across every one not marked a crease. A sheet, or a solid where the network closes` }
    }
    case 'surface':
      return { text: `Surface · ${f.region.length.toLocaleString('en-US')} points`, title: `A freeform surface fitted through ${f.region.length.toLocaleString('en-US')} points of the scan — a ${f.fit.net ? `${f.fit.net.u} × ${f.fit.net.v}` : 'self-sized'} net of degree ${f.fit.degree}, reaching ${f.fit.expandPct} % past the region. A surface body: trimmed with the others into a solid, not exported on its own` }
  }
}

/** What a Move's row reads: Copy where it copies, how far it carries the
 *  bodies, and the turn — the angle where it turns about one axis. */
function moveReading(f: Extract<Feature, { kind: 'moveBody' }>, names: (id: number) => string, units: DisplayUnits): { text: string; title: string } {
  const round = (v: number) => Math.round(v * 100) / 100
  const bare = (v: number) => lenBare(v, units, 2)
  const length = Math.hypot(...f.translate)
  const turns = f.rotate.filter((v) => v !== 0)
  const words = [length > 0 ? lenShort(length, units) : null, turns.length === 1 ? `${round(turns[0])}°` : turns.length > 1 ? 'turned' : null].filter((w): w is string => w !== null)
  const text = `${f.copy ? 'Copy · ' : ''}${words.join(' · ') || 'in place'}`
  const who = f.bodies.length === 1 ? names(f.bodies[0]) : `${f.bodies.length} bodies`
  const done = [length > 0 ? `carried ${f.translate.map(bare).join(', ')} ${unitWord(units)} along X, Y, Z` : null, turns.length > 0 ? `turned ${f.rotate.map(round).join(', ')}° about X, Y and Z through ${f.pivot.map(bare).join(', ')}` : null].filter((w): w is string => w !== null)
  return { text, title: `${who}${f.copy ? ' copied, the copy' : ''} ${done.join(', then ') || 'left where it stood'}` }
}
