// SPDX-License-Identifier: AGPL-3.0-only
// rebrand:off — names the app Banana Scan is a fork of
// The words of what Banana Scan adds to ScanRuler's app, in a file of their
// own so that a merge from ScanRuler does not meet them (docs/upstream.md).
// A sentence of ScanRuler's that Banana Scan changed is changed where it
// stands, in the other files.
// rebrand:on

export default {
  // ---- What the mesh worker says while it works ----------------------------------
  'worker.curvature.progress': 'Reading the curvature — {percent}%…',

  // ---- Straightness, position and run-out ---------------------------------------
  'dim.group.runout': 'Run-out',
  'tol.info.seen': 'Straightness and run-out read the scan section by section. Where some were not seen whole the value is the least it can be, written ≥: over the limit it fails, within it the verdict is that it cannot be told.',
  'limit.open': 'cannot be told: too little was seen to say it passes',

  'tol.type.form-straightness': 'Straightness of lines',
  'tol.type.form-straightness.hint': 'How far the lines of the surface stray from straight: a wall\'s lines along its axis, a face\'s along and across its patch. The worst single line counts.',
  'tol.type.form-straightness-axis': 'Straightness of an axis',
  'tol.type.form-straightness-axis.hint': 'How far a bore\'s or a pin\'s own axis bends: the diameter of the narrowest cylinder that holds the centres of its sections.',
  'tol.type.loc-position': 'Position',
  'tol.type.loc-position.hint': 'How far the feature lies from where the drawing puts it, in the frame its datums make: twice the furthest it strays. Without datums the part\'s own coordinate system is that frame.',
  'tol.type.runout-circular': 'Circular run-out',
  'tol.type.runout-circular.hint': 'What a dial held against the surface reads over one turn about the datum axis, in the worst single section.',
  'tol.type.runout-total': 'Total run-out',
  'tol.type.runout-total.hint': 'What a dial reads over the whole surface together, moved along it as the part turns about the datum axis.',

  'tol.slot.datumA': 'Datum A',
  'tol.slot.datumB': 'Datum B',
  'tol.slot.datumC': 'Datum C',
  'tol.position': 'True position',
  'tol.position.coord': 'True {axis}',
  'tol.position.info.frame': 'Datum A sets Z: a face\'s Z runs into the part from it, an axis is Z itself. B and C set what A leaves open, in that order: X runs into the part from a face across Z, along an axis across Z, or out to a second bore.',
  'tol.position.info.held': 'Fill in what the drawing holds the feature by: the two coordinates across an axis, the one square to a face, up to three for a point. The preview says where the feature stands now.',
  'tol.position.dir': 'True direction',
  'tol.position.dir.nearest': 'the nearest axis',
  'tol.position.dir.typed': 'typed',
  'tol.position.dir.part': 'Direction {axis}',
  'tol.freedom.x': 'X',
  'tol.freedom.y': 'Y',
  'tol.freedom.z': 'Z',
  'tol.freedom.turn': 'the turn about Z',
  'tol.join.list': '{a}, {b}',

  'tol.invalid.kind.form-straightness': 'Straightness of lines is a property of a cylinder, a cone or a plane.',
  'tol.invalid.kind.form-straightness-axis': 'Straightness of an axis is a property of a cylinder or a cone.',
  'tol.invalid.kind.runout-circular': 'Circular run-out is read on a cylinder, a cone or a plane.',
  'tol.invalid.kind.runout-total': 'Total run-out is read on a cylinder or a plane.',
  'tol.invalid.noSurface': 'The feature has no measured surface to read: it was constructed, or its fit has not landed yet.',
  'tol.invalid.fewPoints': 'Cannot be told: the scan has too few points on this face to follow a line.',
  'tol.invalid.noLine': 'Cannot be told: no line of the wall was seen along its length with enough points.',
  'tol.invalid.noCentres': 'Cannot be told: fewer than three sections were seen over half a turn with enough points to place their centres.',
  'tol.invalid.noTurn': 'Cannot be told: no section of the surface was seen all the way round with enough points.',
  'tol.invalid.notTurned': 'The feature does not turn about this datum axis: it leans more than 10° off it, or the axis runs outside it.',
  'tol.invalid.datum.primary': 'Datum {datum} has no direction: a face or an axis has to come first.',
  'tol.invalid.datum.redundant': 'Datum {datum} sets nothing the datums before it leave open.',
  'tol.invalid.datumsOpen': 'The datums leave open what the position hangs on: {open}. Add a datum that sets it.',
  'tol.invalid.position': 'Type the true position: {coords}. The feature stands at {at}.',
  'tol.invalid.oblique': 'The feature lies {angle} off the nearest axis of the datum frame: give its true direction.',
  'tol.invalid.noDirection': 'Type a true direction: all three parts are zero.',

  'tol.warn.unseen.turns': { one: '{n} of {of} sections was not seen all the way round: the run-out is at least this.', other: '{n} of {of} sections were not seen all the way round: the run-out is at least this.' },
  'tol.warn.unseen.lines': { one: '{n} of {of} lines was not seen along its length: the straightness is at least this.', other: '{n} of {of} lines were not seen along their length: the straightness is at least this.' },
  'tol.warn.unseen.centres': { one: '{n} of {of} sections was seen over less than half a turn and has no centre: the axis bends at least this much.', other: '{n} of {of} sections were seen over less than half a turn and have no centre: the axis bends at least this much.' },
  'tol.detail.lines.face': '{long} along the patch\'s long side · {short} along its short side',
  'tol.detail.lines.wall': { one: 'Worst of {n} line along the axis', other: 'Worst of {n} lines along the axis' },
  'tol.detail.centres': { one: 'Through the centre of {n} section', other: 'Through the centres of {n} sections' },
  'tol.detail.runout.wall': { one: 'Worst of {n} section, {at} along the datum axis from its middle', other: 'Worst of {n} sections, {at} along the datum axis from its middle' },
  'tol.detail.runout.face': { one: 'Worst of {n} ring, at Ø {at}', other: 'Worst of {n} rings, at Ø {at}' },
  'tol.detail.runout.total': { one: '{n} point together · {worst} in the worst single section', other: '{n} points together · {worst} in the worst single section' },
  'tol.detail.position': 'Stands at {at} in the datums\' frame · {off} off at most',
  'tol.detail.position.part': 'Stands at {at} in the part\'s coordinate system · {off} off at most',
} as const
