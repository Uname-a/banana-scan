// SPDX-License-Identifier: AGPL-3.0-only
// rebrand:off — names the app Banana Scan is a fork of
// Mesh Tools: the words of what Banana Scan adds to ScanRuler's tools — the
// Tangent patch, chosen rims and bridges of Fill holes, Mesh Doctor, Merge
// scans and Unroll / flatten. In a file of their own so that a merge from
// ScanRuler does not meet them (docs/upstream.md). A sentence of ScanRuler's
// that Banana Scan changed is changed where it stands, in the other files.
// rebrand:on

export default {
  // ---- The edits that change the scan's shape: a line of the list of edits,
  // and the undo step's name --------------------------------------------------
  'mesh.copy.edit.shape.defeature': 'Feature taken off, the surface carried across',
  'mesh.copy.edit.shape.sharpen': 'Edge made sharp',
  'mesh.copy.edit.shape.remesh': 'Remeshed evenly',
  'mesh.copy.edit.shape.rim': 'Rim put right',
  'mesh.copy.edit.shape.split': 'Mesh parted',
  'mesh.status.shaping': 'Working on the mesh…',

  // ---- The panel -------------------------------------------------------------
  'mesh.panel.tool.merge': 'Merge scans',
  'mesh.panel.tool.merge.title': 'Add another scan of the part — its underside, scanned on its own — placed where the two share surface, so the part is whole',
  'mesh.panel.tool.flatten': 'Unroll/flatten',
  'mesh.panel.tool.flatten.title': 'A flat pattern of the scan, true to size, as a DXF or an SVG — a cylinder or cone unrolled by the element fitted to it, or a bent sheet flattened to its blank',
  /** Why a command must wait: "… because a flat pattern is being made". */
  'mesh.status.busy.flattening': 'a flat pattern is being made',

  // ---- Fill holes: the Tangent patch, chosen rims, bridges ---------------------
  'mesh.holes.patch.tangent': 'Tangent',
  'mesh.holes.patch.tangent.title': 'Lay the patch on the ball, bore, cone or plane the scan around the hole lies on, meeting it at its slope',
  'mesh.copy.edit.fill.tangent': { one: 'Filled {n} hole under {size}, tangent', other: 'Filled {n} holes under {size}, tangent' },
  'mesh.copy.edit.fill.chosen': { one: 'Filled {n} chosen hole', other: 'Filled {n} chosen holes' },
  'mesh.copy.edit.fill.chosen.flat': { one: 'Filled {n} chosen hole, flat', other: 'Filled {n} chosen holes, flat' },
  'mesh.copy.edit.fill.chosen.tangent': { one: 'Filled {n} chosen hole, tangent', other: 'Filled {n} chosen holes, tangent' },
  'mesh.copy.edit.bridge': 'Bridged a hole, {length} across',
  /** An undo step, after "Mesh Tools: ". */
  'mesh.history.bridge': 'bridge a hole',
  'mesh.status.bridging': 'Bridging the hole…',
  /** {rim} is the hole's number in the list of rims. */
  'mesh.status.bridged': 'Bridged hole {rim}, {length} across, with {triangles} triangles — two holes now, for Fill holes. Ctrl+Z takes the bridge away.',
  'mesh.worker.bridge': 'Bridging the hole…',

  // ---- Mesh Doctor -------------------------------------------------------------
  'mesh.copy.edit.repair': { one: 'Repaired {n} fault', other: 'Repaired {n} faults' },
  /** An undo step, after "Mesh Tools: ". */
  'mesh.history.repair': 'repair the mesh',
  'mesh.status.repairing': 'Repairing the mesh…',
  'mesh.status.repaired': { one: 'Repaired {n} fault in the mesh.', other: 'Repaired {n} faults in the mesh.' },
  'mesh.status.repaired.left': { one: '{n} of the kinds asked is left.', other: '{n} of the kinds asked are left.' },
  'mesh.worker.doctor': 'Looking the mesh over…',
  'mesh.worker.repair': 'Repairing the mesh…',
  'mesh.doctor.progress.degenerate': 'Mending triangles with no area…',
  'mesh.doctor.progress.duplicate': 'Dropping duplicate triangles…',
  'mesh.doctor.progress.edges': 'Taking the triangles past two off each edge…',
  'mesh.doctor.progress.vertices': 'Splitting vertices where fans meet…',
  'mesh.doctor.progress.flipped': 'Turning triangles to agree with their neighbours…',
  'mesh.doctor.progress.pieces': 'Taking small pieces off…',

  // ---- Merge scans -------------------------------------------------------------
  'mesh.merge.name': 'Merge scans',
  'mesh.merge.info.title': 'Merging scans',
  'mesh.merge.info.what': 'A part scanned in two goes — its top, then turned over for its underside — comes as two files, each with surface the other lacks. <b>Merge scans</b> brings the second onto this one and adds it, so the part is whole.',
  'mesh.merge.info.place': "It is placed where the two share surface, and only there: a band round the middle that both scans saw is enough. Its file's own position is tried first, for two scans exported in one frame; then the shape the two have in common is searched for. The scan shows in orange where it lands, with how much of it lies on this one.",
  'mesh.merge.info.merge': '<b>Merge</b> adds it to the edited copy. With <b>Leave out what doubles the scan</b>, its triangles that only scan again what is here are left out, so the shared band is not there twice; the two then meet along a seam, which <b>Fill holes</b> closes, or a <b>Wrap</b> makes one skin of. <b>Ctrl+Z</b> takes the merge back.',
  /** mesh.merge_place is an agent's command: leave it as it is. */
  'mesh.merge.info.unsure': 'Where it cannot tell where the scan goes — two scans that share too little, or a part that sits two ways — it says so. An agent can then place it from three points picked on each (mesh.merge_place).',
  'mesh.merge.none': 'Open the other scan of this part — the side this one does not show.',
  'mesh.merge.placing': 'Placing it…',
  'mesh.merge.overlap': 'Lies on this scan',
  'mesh.merge.rms': 'RMS there',
  /** How the other scan was placed, by where the placement came from. */
  'mesh.merge.placed': {
    $by: 'source',
    frame: 'Placed where its file put it. Check it in orange before merging.',
    points: 'Placed from picked points. Check it in orange before merging.',
    other: 'Placed by the shape the two share. Check it in orange before merging.',
  },
  'mesh.merge.placed.ambiguous': {
    $by: 'source',
    frame: 'Placed where its file put it. Another placement fits nearly as well — check it in orange before merging.',
    points: 'Placed from picked points. Another placement fits nearly as well — check it in orange before merging.',
    other: 'Placed by the shape the two share. Another placement fits nearly as well — check it in orange before merging.',
  },
  'mesh.merge.drop': 'Leave out what doubles the scan',
  'mesh.merge.open': 'Open the other scan…',
  'mesh.merge.open.another': 'Open another…',
  'mesh.merge.open.title': 'Open the other scan of this part',
  'mesh.merge.place': 'Place again',
  'mesh.merge.place.title': 'Find again where it lies on this scan',
  'mesh.merge.run': 'Merge',
  'mesh.merge.run.title': 'Add it to the edited copy, as placed',
  'mesh.merge.running': 'Merging…',
  'mesh.merge.close.title': 'Close the other scan without merging it',
  'mesh.status.merge.reading': 'Reading {file}…',
  'mesh.status.merge.opened': '{file} is open beside the mesh: {triangles} triangles. Place it on the mesh next.',
  'mesh.status.merge.placing': 'Placing the other scan on the mesh…',
  'mesh.status.merge.placing.points': 'Placing it from the picked points…',
  'mesh.status.merge.placing.search': 'Looking for where it lies on the mesh…',
  /** {overlap} is a whole number of per cent, {rms} a length. */
  'mesh.status.merge.placed': {
    $by: 'source',
    frame: '{name} placed where its file put it: {overlap} % of it lies on the mesh, {rms} RMS there.',
    points: '{name} placed from the picked points: {overlap} % of it lies on the mesh, {rms} RMS there.',
    other: '{name} placed by the shape the two share: {overlap} % of it lies on the mesh, {rms} RMS there.',
  },
  'mesh.status.merge.placed.ambiguous': 'Another placement fits nearly as well — check it in orange, or pick three points on each.',
  'mesh.session.merge.open': 'Open the other scan first.',
  'mesh.session.merge.place': 'Place the other scan on the mesh first.',
  'mesh.session.merge.moved': 'The mesh has moved since the other scan was placed on it — place it again.',
  /** An undo step, after "Mesh Tools: ". */
  'mesh.history.merge': 'merge {name}',
  'mesh.status.merging': 'Merging {name}…',
  'mesh.status.merged': 'Merged {name}: {triangles} triangles added.',
  'mesh.status.merged.doubled': 'Merged {name}: {triangles} triangles added, {doubled} left out where they scanned the mesh again (within {gate}).',
  'mesh.status.merged.next': 'Where the two meet, Fill holes or a Wrap makes one skin of them. Ctrl+Z takes it back.',
  'mesh.copy.edit.merge': 'Merged {name}',
  'mesh.worker.merge': 'Merging the other scan…',
  'mesh.worker.merge.scan': 'Preparing the scan to find what the other one doubles…',
  'mesh.worker.place.scan': 'Preparing the scan to place the other one on…',
  'mesh.worker.error.noOther.merge': 'There is no other scan to merge: open one first.',
  'mesh.worker.error.noOther.place': 'There is no other scan to place: open one first.',

  // ---- Unroll / flatten ----------------------------------------------------------
  'mesh.flat.name': 'Unroll / flatten',
  'mesh.flat.info.title': 'Flat patterns',
  'mesh.flat.info.what': 'A flat pattern of a region of the scan, to cut it from sheet: drawn here and saved as a DXF or an SVG, true to size. It is made beside the scan, not an edit of it.',
  'mesh.flat.info.unroll': "<b>Unroll</b> lays a cylinder or a cone out by the element fitted to it in 3D Measure: the arc round the axis becomes the width and the height along it the height, so an outline and the holes in it come out the size they are on the part. A cone unrolls to its sector. Each point is taken at the fitted surface, so the scatter does not stretch it; <b>Offset</b> lays out a surface that far outside it (inside, negative) — half the sheet's thickness, for its neutral fibre. Without a marking it takes the scan lying on the element, facing off it.",
  'mesh.flat.info.flatten': '<b>Flatten</b> lays a marked sheet out with the least distortion — a bent sheet-metal part flattens to its blank — and says how far it had to stretch the surface: near nothing for a sheet bent without stretching, more for a dished or drawn one, which no flat blank makes exactly.',
  'mesh.flat.preview': 'The flat pattern',
  'mesh.flat.make': 'Make',
  'mesh.flat.make.label': 'How to lay it out',
  'mesh.flat.mode.unroll': 'Unroll',
  'mesh.flat.mode.unroll.title': 'Lay a cylinder or a cone out by the element fitted to it',
  'mesh.flat.mode.flatten': 'Flatten',
  'mesh.flat.mode.flatten.title': 'Lay a marked sheet out flat with the least distortion',
  'mesh.flat.by': 'By',
  'mesh.flat.by.none': 'No cylinder or cone',
  'mesh.flat.by.pick': 'Pick one',
  'mesh.flat.by.hint': 'Fit a cylinder or a cone on the part in 3D Measure first.',
  'mesh.flat.region': 'Region',
  'mesh.flat.region.label': 'What to unroll',
  'mesh.flat.scope.surface': 'On the element',
  'mesh.flat.scope.surface.title': 'The scan lying on the element, facing off it',
  'mesh.flat.scope.marked': 'Marked region',
  'mesh.flat.scope.marked.title': 'Only a region you mark on the part',
  'mesh.flat.offset': 'Offset',
  'mesh.flat.offset.hint': "Lay out the surface this far outside the fitted one, or inside it when negative — half the sheet's thickness, to the inside of a part scanned from outside, for the neutral fibre a blank is cut to.",
  'mesh.flat.mark.escape': 'The marking stays until it is cleared.',
  'mesh.flat.mark.hint': 'Mark the surface to lay out — pick Window, Brush or Lasso above.',
  'mesh.flat.unrolling': 'Unrolling…',
  'mesh.flat.flattening': 'Flattening…',
  /** The button: {name} is the element the unroll goes by. */
  'mesh.flat.run.unroll': 'Unroll {name}',
  'mesh.flat.run.unroll.marked': 'Unroll {name}, the marked region',
  'mesh.flat.run.unroll.none': 'Unroll',
  'mesh.flat.run.flatten': 'Flatten the marked region',
  'mesh.flat.result.unrolled': '{name}, unrolled',
  'mesh.flat.result.flattened': 'Flattened',
  'mesh.flat.area': 'Area',
  'mesh.flat.holes': 'Holes',
  /** Where a hole lies on the pattern: two lengths, without their unit. */
  'mesh.flat.hole.at': 'at {x}, {y}',
  'mesh.flat.sector': 'Sector',
  'mesh.flat.radius': 'At radius',
  'mesh.flat.off': 'Off surface',
  'mesh.flat.off.title': {
    $by: 'surface',
    cone: 'How far the region lies off the fitted cone: RMS, and the most',
    other: 'How far the region lies off the fitted cylinder: RMS, and the most',
  },
  /** After the RMS: "0.012 · 0.040 mm most". */
  'mesh.flat.off.most': '· {max} most',
  'mesh.flat.stretch.mean': 'Stretch, mean',
  'mesh.flat.stretch.most': 'Stretch, most',
  'mesh.flat.stretch.info.title': 'How true the pattern is',
  /** {mean}, {max} and {total} are shares in per cent, written with their sign: "0.012 %". */
  'mesh.flat.stretch.info.more': "How far laying the surface out stretched or shrank it, triangle by triangle: a length on the pattern against the same length on the scan, in the direction it changed most — the most anywhere, and on average over the surface. The area changed {mean} on average, {max} at most; the whole pattern's area is {total} more than the scan's.",
  'mesh.flat.stretch.info.less': "How far laying the surface out stretched or shrank it, triangle by triangle: a length on the pattern against the same length on the scan, in the direction it changed most — the most anywhere, and on average over the surface. The area changed {mean} on average, {max} at most; the whole pattern's area is {total} less than the scan's.",
  'mesh.flat.flipped': {
    one: '{n} triangle came out turned over — the pattern overlaps itself there.',
    other: '{n} triangles came out turned over — the pattern overlaps itself there.',
  },
  /** {n} is the count of pieces, {triangles} of the triangles in them. */
  'mesh.flat.leftOut': {
    one: '{triangles} triangles in {n} piece apart from the rest were left out.',
    other: '{triangles} triangles in {n} pieces apart from the rest were left out.',
  },
  'mesh.flat.export.dxf': 'Export DXF',
  'mesh.flat.export.dxf.title': 'Save the pattern as a DXF, in the display units, for CAD or a laser',
  'mesh.flat.export.svg': 'Export SVG',
  'mesh.flat.export.svg.title': 'Save the pattern as an SVG at true scale, for a vector editor or a cutter',
  'mesh.flat.error.noGeometry': '{name} has no geometry to unroll by.',
  'mesh.flat.error.kind': '{name} is neither a cylinder nor a cone — an unroll goes by one of those.',
  'mesh.flat.count.holes': { 0: 'no holes', one: '{n} hole', other: '{n} holes' },
  'mesh.flat.status.unrolling': 'Unrolling {name}…',
  'mesh.flat.status.flattening': 'Flattening the region…',
  /** {holes} is mesh.flat.count.holes; the rest are lengths and an area. */
  'mesh.flat.status.unrolled.on': {
    $by: 'surface',
    cone: 'Unrolled {name}: {width} × {height}, {area}, {holes} — the region lies on the cone.',
    other: 'Unrolled {name}: {width} × {height}, {area}, {holes} — the region lies on the cylinder.',
  },
  'mesh.flat.status.unrolled.off': {
    $by: 'surface',
    cone: 'Unrolled {name}: {width} × {height}, {area}, {holes} — the region lies within {off} of the cone.',
    other: 'Unrolled {name}: {width} × {height}, {area}, {holes} — the region lies within {off} of the cylinder.',
  },
  'mesh.flat.status.flattened': 'Flattened the region: {width} × {height}, {area}, {holes} — length stretched {max} at most, {mean} on average.',
  'mesh.flat.status.exported': 'Flat pattern exported to {file} — {width} × {height}, {holes}.',
  'mesh.session.mark.flat': 'Mark the surface to lay out on the part first — with a window, the brush or a lasso.',
  'mesh.session.flat.pick': 'Pick the cylinder or cone to unroll by.',
  'mesh.worker.flatten': 'Flattening…',
  'mesh.worker.flatten.round': 'Flattening — round {round}…',
} as const
