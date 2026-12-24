// SPDX-License-Identifier: AGPL-3.0-only
// The Texture workspace: the words in English — see docs/translating.md.

export default {
  // ---- The steps of the undo history ----------------------------------------------
  'texture.step.label': 'Texture',
  'texture.step.addLayer': 'Texture: add the layer {name}',
  'texture.step.fill': 'Texture: fill {name}',
  'texture.step.smart': 'Texture: put {name} on a part found',
  'texture.step.removeLayer': 'remove a layer',
  'texture.step.updateLayer': 'change a layer',
  'texture.step.setMask': 'paint a layer',
  'texture.step.moveLayer': 'change the order of the layers',
  'texture.step.keepClear': 'keep parts clear',
  'texture.step.base': 'choose the base surface',
  'texture.step.cell': 'change the grid',
  'texture.step.lift': 'lift the texture',
  'texture.step.crop': 'change the crop',
  'texture.step.period': 'find the repeat',
  'texture.step.mode': 'change how it tiles',
  'texture.step.cleanup': 'change the cleanup',
  'texture.step.tile': 'make the tile',
  'texture.step.name': 'name the texture',

  // ---- The copy of a coarse part the layers are painted on ----------------------------
  'texture.part.title': 'Paint on',
  'texture.part.info':
    'A part from CAD has points only at its corners and rims, none inside its faces, and a layer is painted point by point. Such a part is given a finer copy to paint on with its first layer: the same surface, its long edges cut. The part itself is never changed. The preview, the bucket and the export read the copy.',
  'texture.part.on.copy': 'A finer copy of the part: {triangles} triangles, points at most {edge} apart. The part itself is unchanged.',
  'texture.part.on.scan': 'The part as it is, on its own points.',
  'texture.part.edge': 'Points at most',
  'texture.part.edge.hint': 'How far apart the points of the copy may lie. What is painted already is carried onto the new copy.',
  'texture.part.make': 'Make a finer copy',
  'texture.part.make.title': 'Cut the long edges of a copy of the part, so that there are points to paint on all over it',
  'texture.part.asIs': 'Use the part as it is',
  'texture.part.asIs.title': 'Put the layers back on the part’s own points; what was painted between them goes',
  'texture.part.step.asIs': 'Texture: paint the part as it is',
  'texture.part.step.finer': 'Texture: make a finer copy of the part',
  'texture.part.progress': 'Making a finer copy of the part to paint on…',
  'texture.part.status.made': 'The layers are on a finer copy of the part, its points at most {edge} apart: {triangles} triangles. The part itself is unchanged.',
  'texture.part.status.held': 'Points at most {edge} apart is as fine as the copy can be made here: {triangles} triangles. The part itself is unchanged.',
  'texture.part.status.fine': 'The part’s points already lie close enough to paint on: no copy is needed.',
} as const
