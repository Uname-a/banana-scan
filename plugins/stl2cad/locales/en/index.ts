// SPDX-License-Identifier: AGPL-3.0-only
// The STL to CAD workspace: the words in English — see docs/translating.md.

export default {
  'stl2cad.tab.label': 'STL to CAD',
  'stl2cad.tab.title': 'Find the faces of an STL exported from CAD — planes, cylinders, cones, spheres, tori, thread flanks — and build them into a solid saved as STEP',

  // ---- What it is busy with ------------------------------------------------------
  'stl2cad.busy.find': 'Finding the faces…',
  'stl2cad.busy.build': 'Building the solid…',
  'stl2cad.busy.step': 'Writing the STEP file…',
  'stl2cad.busy.edit': 'Changing the faces…',
  'stl2cad.progress.find': 'Finding the faces',
  'stl2cad.progress.kernel': 'Loading the CAD kernel',
  'stl2cad.progress.sew': { one: 'Sewing {n} face', other: 'Sewing {n} faces together' },
  'stl2cad.progress.cut': { one: 'Cutting the space round the part by {n} surface', other: 'Cutting the space round the part by {n} surfaces' },
  'stl2cad.progress.sort': { one: 'Sorting {n} piece into inside and outside', other: 'Sorting {n} pieces into inside and outside' },
  'stl2cad.progress.join': { one: 'Joining {n} piece into the solid', other: 'Joining {n} pieces into the solid' },
  'stl2cad.progress.step': 'Writing the STEP file',

  // ---- The start pane ---------------------------------------------------------------
  'stl2cad.start.title': 'Open an STL exported from CAD',
  'stl2cad.start.blurb': 'Its faces are found — planes, cylinders, cones, spheres, tori, thread flanks — and built into a solid with every face on its exact surface, saved as STEP.',

  // ---- The mesh ------------------------------------------------------------------------
  'stl2cad.mesh.title': 'Mesh',
  'stl2cad.mesh.info.title': 'The mesh to convert',
  'stl2cad.mesh.info':
    'An STL exported from CAD: its vertices lie on the part’s true surfaces, which is what the faces are read from. A 3D scan is not that — its surface is measured, noise and all, and has no faces to find. Model a scan in the Reverse engineer instead.',
  'stl2cad.mesh.triangles': { one: '{n} triangle', other: '{n} triangles' },
  'stl2cad.mesh.none': 'No mesh loaded',
  'stl2cad.mesh.scan': 'This mesh looks like a scan, not an export from CAD: next to none of its neighbouring triangles lie in one plane. Its faces will not be found exactly.',

  // ---- The faces -------------------------------------------------------------------------
  'stl2cad.faces.title': 'Faces',
  'stl2cad.faces.info.title': 'Finding the faces',
  'stl2cad.faces.info.find':
    '<b>Find faces</b> splits the mesh into the faces of the CAD part it came from, and names the surface each lies on: plane, cylinder, cone, sphere, torus or the flank of a thread, or freeform where none of them holds every vertex. Each kind is drawn in its own colour, with the borders between faces in black. Click a face to see what it lies on.',
  'stl2cad.faces.info.settings':
    '<b>Smooth up to</b> is the sharpest edge still read as one facet of a round running into the next; a round cut more coarsely comes out as flat faces. <b>Tolerance</b> is how far a vertex may lie off its face’s surface; 0 takes a fifty-thousandth of the part’s size.',
  'stl2cad.faces.smooth': 'Smooth up to',
  'stl2cad.faces.tolerance': 'Tolerance',
  'stl2cad.faces.find': 'Find faces',
  'stl2cad.faces.again': 'Find faces again',
  'stl2cad.faces.found': '{faces} on {triangles} · {seconds} s · within {tolerance}',
  'stl2cad.faces.count': { one: '{n} face', other: '{n} faces' },
  'stl2cad.kind.plane': 'Planes',
  'stl2cad.kind.cylinder': 'Cylinders',
  'stl2cad.kind.cone': 'Cones',
  'stl2cad.kind.sphere': 'Spheres',
  'stl2cad.kind.torus': 'Tori',
  'stl2cad.kind.helix': 'Thread flanks',
  'stl2cad.kind.freeform': 'Freeform',
  'stl2cad.kind.loose': 'On no face',

  // ---- A face in words ---------------------------------------------------------------------
  'stl2cad.surface.plane': 'a plane',
  'stl2cad.surface.cylinder': 'a cylinder, Ø {d}',
  'stl2cad.surface.cone': 'a cone, {angle}° included',
  'stl2cad.surface.sphere': 'a sphere, Ø {d}',
  'stl2cad.surface.torus': 'a torus, R {R}, r {r}',
  'stl2cad.surface.helix.right': 'the flank of a right-hand thread, lead {lead}, {angle}° to the plane square to its axis, Ø {d0} to {d1}',
  'stl2cad.surface.helix.left': 'the flank of a left-hand thread, lead {lead}, {angle}° to the plane square to its axis, Ø {d0} to {d1}',
  'stl2cad.surface.freeform': 'freeform',
  'stl2cad.picked.exact': 'Face {id}: {surface} · {triangles} · farthest vertex {off} off',
  'stl2cad.picked.freeform': 'Face {id}: {surface} · {triangles}',

  // ---- Faces edited by hand -------------------------------------------------------------------
  'stl2cad.edit.title': 'Edit faces',
  'stl2cad.edit.info.select':
    'Click in the view to select: a whole <b>face</b>, the <b>flat patch</b> under the pointer or a single <b>triangle</b>. Ctrl and a click adds to the selection, or takes from it. <b>Grow</b> adds all that is reached over edges no sharper than Smooth up to.',
  'stl2cad.edit.info.make':
    '<b>Make a face</b> puts what is selected on one new face — select two faces to merge them. As “the simplest that fits”, it lies on the first kind that holds its vertices within the tolerance, else it is freeform; choose a kind to have it whatever the distance, which is then said. <b>Add to a face</b> gives the selection to the face clicked next. <b>Take out</b> leaves it on no face, drawn grey: a solid is built only when no triangle is left so. <b>Give to neighbours</b> puts all such triangles on the faces beside them that hold them best.',
  'stl2cad.edit.pick': 'Click selects',
  'stl2cad.edit.pick.face': 'Face',
  'stl2cad.edit.pick.flat': 'Flat patch',
  'stl2cad.edit.pick.triangle': 'Triangle',
  'stl2cad.edit.none': 'Nothing selected.',
  'stl2cad.edit.selected': '{triangles} selected, {faces}',
  'stl2cad.edit.selected.loose': '{triangles} selected, on no face',
  'stl2cad.edit.of': { one: 'on {n} face', other: 'on {n} faces' },
  'stl2cad.edit.grow': 'Grow',
  'stl2cad.edit.grow.title': 'Add all that is reached over edges no sharper than Smooth up to',
  'stl2cad.edit.clear': 'Select none',
  'stl2cad.edit.kind': 'New face lies on',
  'stl2cad.edit.kind.auto': 'The simplest that fits',
  'stl2cad.edit.kind.plane': 'A plane',
  'stl2cad.edit.kind.cylinder': 'A cylinder',
  'stl2cad.edit.kind.cone': 'A cone',
  'stl2cad.edit.kind.sphere': 'A sphere',
  'stl2cad.edit.kind.torus': 'A torus',
  'stl2cad.edit.kind.helix': 'A thread’s flank',
  'stl2cad.edit.kind.freeform': 'Freeform',
  'stl2cad.edit.make': 'Make a face',
  'stl2cad.edit.make.title': 'Put what is selected on one new face; whole faces selected are merged',
  'stl2cad.edit.merge': 'Merge faces',
  'stl2cad.edit.add': 'Add to a face…',
  'stl2cad.edit.add.title': 'Give what is selected to the face clicked next',
  'stl2cad.edit.add.now': 'Click the face to add the selection to. Esc or the button again leaves it.',
  'stl2cad.edit.remove': 'Take out',
  'stl2cad.edit.remove.title': 'Take what is selected out of its faces and leave it on none',
  'stl2cad.edit.absorb': 'Give to neighbours',
  'stl2cad.edit.absorb.title': 'Give every triangle on no face to the face beside it that holds it best',
  'stl2cad.edit.loose': { one: '{n} triangle is on no face. No solid can be built until it is on one.', other: '{n} triangles are on no face. No solid can be built until they are on one.' },
  'stl2cad.edit.did.held': 'The face lies on {surface}, its farthest vertex {off} off.',
  'stl2cad.edit.did.off': 'The face lies on {surface}, but its farthest vertex is {off} off, more than the tolerance of {tolerance}.',
  'stl2cad.edit.did.freeform': 'The face is freeform.',
  'stl2cad.edit.did.nearest': 'No surface holds these triangles within {tolerance}: the face is freeform. The nearest was {surface}, {off} off.',
  'stl2cad.edit.did.pieces': { one: 'It is {n} face.', other: 'Its parts do not touch: they are {n} faces.' },
  'stl2cad.edit.fault.nothing': 'There is nothing in the selection this would change.',
  'stl2cad.edit.fault.noFace': 'There is no such face.',
  'stl2cad.edit.fault.noFit': 'No surface of this kind goes through the selection: it is too small or too flat for one.',

  // ---- The steps of the undo history ----------------------------------------------------------
  'stl2cad.step.area': 'STL to CAD',
  'stl2cad.step.find': 'find the faces',
  'stl2cad.step.make': 'make a face',
  'stl2cad.step.add': 'add to a face',
  'stl2cad.step.remove': 'take triangles out of their face',
  'stl2cad.step.absorb': 'give loose triangles to the faces beside them',

  // ---- The solid ---------------------------------------------------------------------------------
  'stl2cad.solid.title': 'Solid',
  'stl2cad.solid.info.title': 'Building the solid',
  'stl2cad.solid.info':
    '<b>Build solid</b> makes the faces into one closed solid, every face on its exact surface. Each face is put on its surface and trimmed there by its edges, which the mesh gives — its vertices lie on the CAD model’s edges — and the faces are sewn together. Where they will not sew shut, the space round the part is cut up by the faces’ surfaces instead and the pieces inside the mesh put together. A thread’s flank is written as a spline surface within a few millionths of its size, as CAD programs write theirs. A face of no simple surface — freeform — cannot be built exactly, so a mesh with one is refused.',
  'stl2cad.solid.build': 'Build solid',
  'stl2cad.solid.again': 'Build solid again',
  'stl2cad.solid.save': 'Save STEP…',
  'stl2cad.solid.closed': 'closed, valid',
  'stl2cad.solid.invalid': 'not valid',
  'stl2cad.solid.bodies': { one: '{n} body', other: '{n} bodies' },
  'stl2cad.solid.volume': 'Volume',
  'stl2cad.solid.volume.beside': '{volume} (mesh {mesh}, {percent} %)',
  'stl2cad.solid.by': 'Built by',
  'stl2cad.solid.by.sewn': 'sewing its faces together',
  'stl2cad.solid.by.cut': 'cutting the space round it — {inside} of {all} pieces inside',
  'stl2cad.solid.time': 'Time',
  'stl2cad.solid.why.freeform': {
    one: '{n} face is freeform: a solid is built only from faces on planes, cylinders, cones, spheres, tori and thread flanks.',
    other: '{n} faces are freeform: a solid is built only from faces on planes, cylinders, cones, spheres, tori and thread flanks.',
  },
  'stl2cad.solid.why.loose': { one: '{n} triangle is on no face: put it on one first.', other: '{n} triangles are on no face: put them on one first.' },
  'stl2cad.solid.why.none': 'No faces have been found.',
  'stl2cad.solid.why.sew': 'The faces would not sew together into a closed solid.',
  'stl2cad.solid.why.many': 'The surfaces cut the space round the part into {cells} pieces, more than the {most} allowed.',
  'stl2cad.solid.why.outside': 'No piece of the cut space lies inside the mesh: is it closed and wound outward?',
  'stl2cad.solid.why.kernel': 'The CAD kernel could not build the solid: {reason}',
  'stl2cad.saved': 'Saved {name}.',

  // ---- What is shown ------------------------------------------------------------------------------
  'stl2cad.show.title': 'Show',
  'stl2cad.show.faces': 'Faces found',
  'stl2cad.show.mesh': 'Mesh as loaded',

  // ---- What went wrong ----------------------------------------------------------------------------
  'stl2cad.error.noMesh': 'Open an STL first.',
  'stl2cad.error.noFaces': 'Find the faces first.',
  'stl2cad.error.noSolid': 'Build the solid first.',
  'stl2cad.error.solidGone': 'The solid is gone — build it again.',
} as const
