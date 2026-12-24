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

  // ---- The virtual caliper (core/caliper): a dimension of its own ----------------
  'dim.type.caliper': 'Caliper',
  'dim.type.caliper.hint': 'Two flat jaws closed onto the part at one spot, or opened against the walls of a gap — read where each first touches, as a hand caliper reads it. Click the spot on the scan; no element is needed.',
  'dim.stem.caliper': 'Caliper',
  'dim.label.caliper.outside': 'Outside caliper',
  'dim.label.caliper.inside': 'Inside caliper',
  // Of the vertices under each jaw: how far the lowest is from the highest.
  'dim.detail.caliper': 'Under jaw A: {spreadA} high and low over {a} · under jaw B: {spreadB} over {b}',
  'dim.detail.caliper.mean': 'Mean to mean {mean} · {rest}',
  // The line over the stage while one is set up.
  'stage.caliper.first': 'Click the scan where the first jaw goes — the second finds the far side by itself',
  'stage.caliper.second': 'Click the scan where the second jaw goes',
  'stage.caliper.ready': 'Enter or middle-click to add the caliper · click the far side to put the second jaw there yourself · Esc to cancel',
  'stage.caliper.save': 'Enter or middle-click to save the caliper · click the far side to put the second jaw there yourself · Esc to cancel',
  // Its box in the panel.
  'caliper.mode': 'Mode',
  'caliper.mode.outside': 'Outside',
  'caliper.mode.outside.title': 'Jaws closed onto the part from outside: a width, a wall, a diameter',
  'caliper.mode.inside': 'Inside',
  'caliper.mode.inside.title': 'Jaws opened against the walls of a gap: a slot, a groove, a bore',
  'caliper.direction': 'Direction',
  'caliper.direction.normal': 'Square to the surface',
  'caliper.direction.along': 'Along {name}',
  'caliper.direction.square': 'Across {name}',
  'caliper.direction.world': 'Along {axis}',
  'caliper.direction.chord': 'Between the two spots',
  'caliper.width': 'Jaw width',
  'caliper.width.title': 'How wide the jaws are across. Wide jaws bridge ridges and read their tops; narrow ones read the surface at the spot, and in a round bore only narrow ones reach its wall.',
  'caliper.jaw.a': 'Jaw A',
  'caliper.jaw.b': 'Jaw B',
  'caliper.jaw.none': 'click the scan',
  'caliper.jaw.put': 'on the scan',
  'caliper.jaw.found': 'found by itself',
  'caliper.jaw.byHand': 'put by hand',
  'caliper.jaw.pick': 'Pick',
  'caliper.jaw.picking': 'Click the scan…',
  'caliper.jaw.find': 'Find it again',
  'caliper.info': 'A <b>Caliper</b> needs no element: point at the scan to read the part there, click to put the first jaw, and the far side is found by itself. It rests on the highest points under its jaws, as a hand caliper does, so on a noisy scan it reads a little large outside and a little small inside.',
  'caliper.points': { one: '{n} point', other: '{n} points' },
  'caliper.invalid.noScan': 'There is no scan to read.',
  'caliper.invalid.notReady': 'The scan is still being prepared.',
  'caliper.invalid.noSpot': 'Click the spot on the scan the caliper goes on.',
  'caliper.invalid.width': 'The jaws need a width.',
  'caliper.invalid.element': 'The element that gives the direction is unavailable.',
  'caliper.invalid.direction': 'There is no direction here to close the jaws along.',
  'caliper.invalid.noFarSide': 'There is no far side straight across from here.',
  'caliper.invalid.noGap': 'There is no wall opposite this one: the inside jaws need a gap.',
  'caliper.invalid.sameSide': 'The two jaws are not on opposite sides — put the second across from the first.',
  'caliper.invalid.nothing': 'Nothing under jaw {jaw} faces it.',
  'caliper.warn.offFacing': 'The two spots face {angle} away from each other, so the caliper stands along the line between them.',
  'caliper.warn.tilt': 'The surface under jaw {jaw} is {angle} off square to it.',
  'caliper.warn.few': { one: 'Only {n} point of the scan is under jaw {jaw}: take a wider jaw.', other: 'Only {n} points of the scan are under jaw {jaw}: take a wider jaw.' },
  'caliper.warn.hollow': 'The wall curves in under jaw {jaw}, which touches at its edges, {by} above the middle: take a narrower jaw.',
} as const
