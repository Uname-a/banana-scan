// SPDX-License-Identifier: AGPL-3.0-only
// i18n-ok-file: an agent's commands — their descriptions and answers are English.
// The Texture workspace's commands, texture.*, for an agent: the library,
// the Capture half's steps — lift, find the repeat, make the tile, keep it —
// and the Apply half's — what the layers are painted on, a layer, the bucket
// from a place, the export. Each does what the panel's button does, and
// answers what it made; one that changes the session is one step of the
// undo history, one that changes only the library is none.

import { english } from '../../../src/i18n'
import { fileResult, invalid } from '../../../src/commands/core/common'
import { commandHost } from '../../../src/commands/host'
import { locationSchema, requireScan, resolveLocation, type Location } from '../../../src/commands/refs'
import { arr, bool, enumOf, int, num, obj, str, vec3 } from '../../../src/commands/schema'
import { CommandError, type Command } from '../../../src/plugins/api'
import { useShell } from '../../../src/state/shellStore'
import { useStore } from '../../../src/state/store'
import { useMark } from '../../../src/state/markStore'
import type { BaseChoice } from '../core/baseSurface'
import type { TileMode } from '../core/finish'
import { PROCEDURAL_TEXTURES, resolveParams, type ProceduralKind } from '../core/procedural'
import { activeLayer, maskCount, useApply } from '../state/applyStore'
import { recipeOf, useCapture, type Cleanup } from '../state/captureStore'
import { useLibrary } from '../state/libraryStore'
import { TEXTURE_WORKSPACE, useTexture } from '../state/textureStore'
import { bakeFile } from './applyExport'
import type { Vec3 } from '../../../src/core/types'
import { slidBy, textureAxes, turnAlong, turnedAbout, unit as unit3 } from '../core/place'
import { fitLayerMapping } from './applyMapping'
import { bucketFill, showActiveMask } from './applyPaint'
import { readFrame } from './placeTexture'
import { applySmartPart, findSmartParts, useSmart } from './smartActions'
import { addTextureLayer, describePart, partAsItIs, refinePart } from './workingPart'
import { describeWarnings, findRepeat, keepTexture, liftTexture, makeTexture } from './captureActions'
import { deleteFromLibrary, makeStarter, refreshLibrary, renameInLibrary } from './libraryActions'

const session = () => commandHost().session
/** What the status line says, in English. */
const said = () => english(useStore.getState().statusText ?? '')
const mm = (x: number) => `${Math.round(x * 1e4) / 1e4} mm`

/** The workspace shown, on the half asked for. */
function open(half: 'capture' | 'apply') {
  if (useShell.getState().workspace !== TEXTURE_WORKSPACE) useShell.getState().setWorkspace(TEXTURE_WORKSPACE)
  if (useTexture.getState().half !== half) useTexture.getState().setHalf(half)
}

function requireIdle() {
  const r = useTexture.getState().running
  if (r) throw new CommandError('busy', `The Texture workspace is busy ${r}.`)
}

const entryOut = (id: string) => {
  const e = useLibrary.getState().entries.find((x) => x.id === id)
  return e ? { id: e.id, name: e.name, width: e.width, height: e.height, depth: e.depth } : null
}

const library: Command<Record<string, never>> = {
  name: 'library',
  title: 'List the texture library',
  description: 'The textures kept in this browser: id, name, the tile’s width and height and its depth, mm. Read-only.',
  input: obj({}),
  readOnly: true,
  run: async () => {
    const entries = await refreshLibrary()
    return { textures: entries.map((e) => ({ id: e.id, name: e.name, width: e.width, height: e.height, depth: e.depth })) }
  },
}

const makeStarterCommand: Command<{ kind: ProceduralKind; width?: number; height?: number; depth?: number; name?: string }> = {
  name: 'make_starter',
  title: 'Make a starter texture',
  description: `Makes one of the generated textures into the library: ${PROCEDURAL_TEXTURES.map((p) => `${p.kind} (${p.name})`).join(', ')}. width and height are the tile asked for, mm — the tile made is the nearest whole number of repeats; depth its peak to valley, mm. Returns the library entry.`,
  input: obj(
    {
      kind: enumOf(PROCEDURAL_TEXTURES.map((p) => p.kind)),
      width: num('The tile’s width, mm.', { exclusiveMinimum: 0 }),
      height: num('The tile’s height, mm.', { exclusiveMinimum: 0 }),
      depth: num('Peak to valley, mm.', { exclusiveMinimum: 0 }),
      name: str('The name in the library.', { minLength: 1 }),
    },
    ['kind'],
  ),
  history: false,
  run: async ({ kind, width, height, depth, name }) => {
    const given: Record<string, number> = {}
    if (width !== undefined) given.width = width
    if (height !== undefined) given.height = height
    if (depth !== undefined) given.depth = depth
    const e = await makeStarter(kind, resolveParams(kind, given), name)
    return { texture: entryOut(e.id) }
  },
}

const renameCommand: Command<{ id: string; name: string }> = {
  name: 'rename',
  title: 'Rename a texture',
  description: 'Renames a texture of the library (id from texture.library).',
  input: obj({ id: str('The texture’s id.', { minLength: 1 }), name: str('Its new name.', { minLength: 1 }) }, ['id', 'name']),
  history: false,
  run: async ({ id, name }) => {
    if (!entryOut(id)) await refreshLibrary()
    if (!entryOut(id)) throw new CommandError('not_found', `No texture ${id} in the library.`)
    await renameInLibrary(id, name)
    return { texture: entryOut(id) }
  },
}

const deleteCommand: Command<{ id: string }> = {
  name: 'delete',
  title: 'Delete a texture',
  description: 'Deletes a texture from the library (id from texture.library). It cannot be undone; a copy saved as a file is not touched. Layers made of it keep working until the page is reloaded.',
  input: obj({ id: str('The texture’s id.', { minLength: 1 }) }, ['id']),
  history: false,
  run: async ({ id }) => {
    if (!entryOut(id)) await refreshLibrary()
    if (!entryOut(id)) throw new CommandError('not_found', `No texture ${id} in the library.`)
    await deleteFromLibrary(id)
    return { deleted: id }
  },
}

const captureLift: Command<{ box?: { min: number[]; max: number[] }; base?: BaseChoice; cell?: number }> = {
  name: 'capture_lift',
  title: 'Lift a texture off the scan',
  description:
    'Capture: lifts the relief of the scan inside box ({ min: [x, y, z], max: [x, y, z] } mm, the current frame), or of the region the person marked with the panel’s brush when box is left out, off its base surface — auto (the simplest that holds), plane, curved, cylinder, cone, or follow (everything wider than the texture is shape). cell is the grid spacing, mm; left out, half the scan’s edge length. Returns the base taken, the relief’s size, depth and the scan’s scatter, and warnings in words.',
  input: obj({
    box: obj({ min: vec3('[x, y, z] mm.'), max: vec3('[x, y, z] mm.') }, ['min', 'max'], 'The scan inside this box.'),
    base: enumOf(['auto', 'plane', 'curved', 'cylinder', 'cone', 'follow'] as const),
    cell: num('Grid spacing, mm.', { exclusiveMinimum: 0 }),
  }),
  run: async ({ box, base, cell }) => {
    requireScan()
    requireIdle()
    open('capture')
    const c = useCapture.getState()
    if (base) c.setBase(base)
    if (cell !== undefined) c.setCell(cell)
    if (box && box.min.some((v, i) => !(v < box.max[i]))) invalid('box.min must be below box.max on every axis.')
    if (!box && (session().sceneRef.current?.paintedVertices().length ?? 0) < 3) throw new CommandError('invalid_state', 'Nothing is marked: give a box, or have the textured surface marked with the brush.')
    await liftTexture(session().clientRef, session().sceneRef.current, box ? { min: box.min as [number, number, number], max: box.max as [number, number, number] } : undefined)
    const r = useCapture.getState().relief
    if (!r) throw new CommandError('failed', said() || 'The lift failed.')
    return {
      base: r.base.kind,
      cols: r.field.cols,
      rows: r.field.rows,
      cell: r.field.cell,
      depth: r.depth,
      noise: r.noise,
      emptyShare: r.emptyShare,
      warnings: describeWarnings(r.warnings, mm),
    }
  },
}

const captureTile: Command<{ mode?: TileMode; crop?: { center: number[]; width: number; height: number; angle?: number }; cleanup?: Partial<Cleanup>; findRepeat?: boolean }> = {
  name: 'capture_tile',
  title: 'Make the tile',
  description:
    'Capture, after texture.capture_lift: crops, cleans and makes the tile. mode: repeat (stack every repeat of a regular texture into the smallest tile its lattice closes; quilts instead when none closes), quilt (close an irregular texture’s edges), none (the crop as is). crop is a rectangle on the relief, mm from its low corner: center [u, v], width, height, angle (degrees); left out, the one set. cleanup: level (0, 1 tilt, 2 bow), waviness (mm; 0 none), spikes (bool), denoise (none, gaussian, median, bilateral) with denoiseWidth (mm), depth (peak to valley, mm; 0 keeps it), invert. findRepeat reads the lattice again first. Returns the tile’s size, repeats, readouts (Sa, Sq, Sz, steepest slope, narrowest feature) and how the seams closed.',
  input: obj({
    mode: enumOf(['repeat', 'quilt', 'none'] as const),
    crop: obj(
      { center: arr(num(), '[u, v] mm.', { minItems: 2, maxItems: 2 }), width: num('mm.', { exclusiveMinimum: 0 }), height: num('mm.', { exclusiveMinimum: 0 }), angle: num('Degrees.') },
      ['center', 'width', 'height'],
    ),
    cleanup: obj({
      level: int('0, 1 or 2.', { minimum: 0, maximum: 2 }),
      waviness: num('mm.', { minimum: 0 }),
      spikes: bool(),
      denoise: enumOf(['none', 'gaussian', 'median', 'bilateral'] as const),
      denoiseWidth: num('mm.', { exclusiveMinimum: 0 }),
      depth: num('mm.', { minimum: 0 }),
      invert: bool(),
    }),
    findRepeat: bool('Read the lattice again before stacking.'),
  }),
  run: async ({ mode, crop, cleanup, findRepeat: again }) => {
    requireIdle()
    open('capture')
    const c = useCapture.getState()
    if (!c.relief) throw new CommandError('invalid_state', 'No relief yet — texture.capture_lift first.')
    if (mode) c.setMode(mode)
    if (crop) c.setCrop({ center: [crop.center[0], crop.center[1]], width: crop.width, height: crop.height, angle: crop.angle ?? 0 })
    if (cleanup) c.setCleanup(cleanup as Partial<Cleanup>)
    if ((again || !c.period) && useCapture.getState().mode === 'repeat') await findRepeat(session().clientRef)
    await makeTexture(session().clientRef)
    const f = useCapture.getState().finished
    if (!f) throw new CommandError('failed', said() || 'The tile was not made.')
    return {
      width: f.field.cols * f.field.cell,
      height: f.field.rows * f.field.cell,
      cell: f.field.cell,
      repeats: f.repeats,
      angleDeg: f.angleDeg,
      quiltedInstead: f.fellBack ?? false,
      stats: f.stats,
      seams: f.seam ? { u: f.seam.u.kind, v: f.seam.v.kind } : undefined,
      recipe: recipeOf(useCapture.getState().cleanup),
    }
  },
}

const captureKeep: Command<{ name?: string }> = {
  name: 'capture_keep',
  title: 'Keep the tile in the library',
  description: 'Capture, after texture.capture_tile: keeps the tile in the library under name. Returns the library entry.',
  input: obj({ name: str('The name in the library.', { minLength: 1 }) }),
  history: false,
  run: async ({ name }) => {
    requireIdle()
    const c = useCapture.getState()
    if (!c.finished) throw new CommandError('invalid_state', 'No tile yet — texture.capture_tile first.')
    if (name) c.setName(name)
    const before = new Set(useLibrary.getState().entries.map((e) => e.id))
    await keepTexture()
    const made = useLibrary.getState().entries.find((e) => !before.has(e.id))
    if (!made) throw new CommandError('failed', said() || 'The texture was not kept.')
    return { texture: entryOut(made.id) }
  },
}

const layerAdd: Command<{ texture: string; name?: string }> = {
  name: 'layer_add',
  title: 'Add a layer',
  description: 'Apply: adds a layer of a library texture (id from texture.library) and makes it the active one; it covers nothing until painted (texture.fill, or the panel’s brush). The first layer on a coarse part — one from CAD, with no points inside its faces — also makes a finer copy of the part to paint on (texture.part). Returns the layer, and what the layers are on.',
  input: obj({ texture: str('The texture’s id.', { minLength: 1 }), name: str('The layer’s name.', { minLength: 1 }) }, ['texture']),
  long: true,
  run: async ({ texture, name }) => {
    requireScan()
    if (!entryOut(texture)) await refreshLibrary()
    const e = entryOut(texture)
    if (!e) throw new CommandError('not_found', `No texture ${texture} in the library.`)
    requireIdle()
    open('apply')
    const id = await addTextureLayer(session().clientRef, e.id, name ?? e.name)
    if (id === null) throw new CommandError('failed', 'The layer was not added.')
    showActiveMask(session().sceneRef.current)
    return { layer: { id, name: name ?? e.name, texture: e.id }, part: describePart() }
  },
}

const layerRemove: Command<{ layer: number }> = {
  name: 'layer_remove',
  title: 'Remove a layer',
  description: 'Apply: removes a layer (id from texture.layers), with what was painted for it. history.undo brings it back. Returns the layers left and the active one.',
  input: obj({ layer: int('The layer’s id.') }, ['layer']),
  run: async ({ layer }) => {
    requireIdle()
    requireLayer(layer)
    useApply.getState().removeLayer(layer)
    showActiveMask(session().sceneRef.current)
    return layersOut()
  },
}

const layerMove: Command<{ layer: number; by: number }> = {
  name: 'layer_move',
  title: 'Move a layer',
  description: 'Apply: moves a layer one place earlier (by -1) or later (by 1). A later layer covers an earlier one where both are painted. Returns the layers in their order.',
  input: obj({ layer: int('The layer’s id.'), by: enumOf([-1, 1] as const, '-1 earlier, 1 later.') }, ['layer', 'by']),
  run: async ({ layer, by }) => {
    requireIdle()
    requireLayer(layer)
    useApply.getState().moveLayer(layer, by as -1 | 1)
    return layersOut()
  },
}

const partCommand: Command<{ edge?: number; asItIs?: boolean }> = {
  name: 'part',
  title: 'Choose what the layers are painted on',
  description:
    'Apply: a layer is painted point by point, and a part from CAD has points only at its corners. This puts the layers on a finer copy of the part, its edges cut to at most edge, mm — left out, one that suits the part’s size, and only when the part is coarse — or with asItIs back on the part’s own points, where what was painted between them goes. What is painted is carried along. The part itself is never changed. Made on its own with the first layer of a coarse part. Returns the vertices the layers number, and copy: its edge (longer than asked where that would make too many triangles) and triangles, or null for the part itself.',
  input: obj({ edge: num('The longest edge of the copy, mm.', { exclusiveMinimum: 0 }), asItIs: bool('Paint the part itself.') }),
  long: true,
  run: async ({ edge, asItIs }) => {
    requireScan()
    requireIdle()
    if (asItIs && edge !== undefined) invalid('Give edge or asItIs, not both.')
    open('apply')
    if (asItIs) partAsItIs()
    else await refinePart(session().clientRef, edge, 'finer copy')
    return describePart()
  },
}

const layerSet: Command<{ layer: number; visible?: boolean; direction?: 'out' | 'in' | 'both'; blend?: 'cover' | 'add'; depth?: number; scale?: number[]; rotation?: number; offset?: number[] }> = {
  name: 'layer_set',
  title: 'Change a layer',
  description:
    'Apply: changes a layer (id from texture.layer_add or texture.layers) and makes it active. direction: out (raised), in (cut in), both (about its mean). blend: cover (covers earlier layers) or add. depth: peak to valley on the part, mm. scale [u, v], rotation (degrees) and offset [u, v] mm place the tile. How the texture is laid onto the surface is texture.layer_lay; turned and slid from a place on the part, texture.layer_place. Returns the layer.',
  input: obj(
    {
      layer: int('The layer’s id.'),
      visible: bool(),
      direction: enumOf(['out', 'in', 'both'] as const),
      blend: enumOf(['cover', 'add'] as const),
      depth: num('mm.', { exclusiveMinimum: 0 }),
      scale: arr(num(), '[u, v].', { minItems: 2, maxItems: 2 }),
      rotation: num('Degrees.'),
      offset: arr(num(), '[u, v] mm.', { minItems: 2, maxItems: 2 }),
    },
    ['layer'],
  ),
  run: async ({ layer, visible, direction, blend, depth, scale, rotation, offset }) => {
    const a = useApply.getState()
    const l = requireLayer(layer)
    const placement = {
      scale: (scale as [number, number] | undefined) ?? l.placement.scale,
      rotationDeg: rotation ?? l.placement.rotationDeg,
      offset: (offset as [number, number] | undefined) ?? l.placement.offset,
    }
    if (placement.scale.some((s) => !(s > 0))) invalid('scale must be above zero.')
    a.updateLayer(layer, { visible: visible ?? l.visible, direction: direction ?? l.direction, blend: blend ?? l.blend, depth: depth ?? l.depth, placement })
    a.setActive(layer)
    showActiveMask(session().sceneRef.current)
    return { layer: layerOut(layer) }
  },
}

/** The mappings by the panel's names, for an agent. */
const LAY = ['triplanar', 'planar', 'cylindrical', 'unrolled', 'flattened'] as const

const layerLay: Command<{ layer: number; as: (typeof LAY)[number] }> = {
  name: 'layer_lay',
  title: 'Lay a layer on',
  description:
    'Apply: how a painted layer’s texture is laid onto the part (id from texture.layers). triplanar: projected along the three axes and blended, any shape, blurred on a slope. Fitted to what the layer covers: planar, square onto a plane; cylindrical, round an axis in whole repeats, no seam; unrolled, true to size on a cylinder or cone, with a seam; flattened, over any other surface, laid out flat with the least stretch (a patch with an edge, not a closed surface; a patch of 100,000 points takes about ten seconds). Returns the layer, and what was fitted: radius and offBy (mm, one sigma) for a round one; stretch {mean, max} (per cent a length is off) and pieces for flattened.',
  input: obj({ layer: int('The layer’s id.'), as: enumOf(LAY) }, ['layer', 'as']),
  long: true,
  run: async ({ layer, as }) => {
    requireIdle()
    requireLayer(layer)
    open('apply')
    const a = useApply.getState()
    a.setActive(layer)
    showActiveMask(session().sceneRef.current)
    if (as === 'triplanar') {
      a.updateLayer(layer, { mapping: { kind: 'triplanar' } })
      return { layer: layerOut(layer) }
    }
    const fitted = await fitLayerMapping(as, session().clientRef)
    if (!fitted) throw new CommandError('failed', said() || 'The texture was not laid.')
    return { layer: layerOut(layer), radius: fitted.radius, offBy: fitted.sigma, stretch: fitted.follow?.stretch, pieces: fitted.follow?.pieces }
  },
}

const layerPlace: Command<{ layer: number; at?: Vec3; along?: Vec3; turn?: number; by?: Vec3 }> = {
  name: 'layer_place',
  title: 'Turn and slide a texture on the part',
  description:
    'Apply: turns a layer’s texture about a place on the part, then slides it from there, as the panel’s Place tool does by hand. at: the place (mm, the nearest painted point is taken; left out, the middle of what is painted). along: a direction on the part the texture’s width is to run along. turn: degrees further. by: how far to slide it, mm on the part, as a vector. Returns the layer; at, the place held; along and across, the directions its width and height now run there. With none of along, turn and by it only answers those.',
  input: obj(
    {
      layer: int('The layer’s id.'),
      at: vec3('The place, mm.'),
      along: vec3('A direction in the part’s coordinates.'),
      turn: num('Degrees.'),
      by: vec3('mm.'),
    },
    ['layer'],
  ),
  run: async ({ layer, at, along, turn = 0, by }) => {
    requireIdle()
    const l = requireLayer(layer)
    const worker = session().clientRef.current
    const got = worker && (await readFrame(worker, l, at))
    if (!got) throw new CommandError('invalid_state', 'The layer covers nothing yet — texture.fill first.')
    const { frame } = got
    let { placement } = l
    if (along) {
      const to = turnAlong(frame, along)
      if (to === null) throw new CommandError('invalid_input', 'along points off the surface there: give a direction that runs along it.')
      placement = turnedAbout(placement, frame.uv, to)
    }
    if (turn) placement = turnedAbout(placement, frame.uv, placement.rotationDeg + turn)
    if (by) placement = slidBy(placement, frame, by)
    if (placement !== l.placement) useApply.getState().updateLayer(layer, { placement })
    useApply.getState().setActive(layer)
    showActiveMask(session().sceneRef.current)
    const { u, v } = textureAxes(frame, placement.rotationDeg)
    return { layer: layerOut(layer), at: frame.at, along: unit3(u), across: unit3(v) }
  },
}

function requireLayer(id: number) {
  const l = useApply.getState().layers.find((x) => x.id === id)
  if (!l) throw new CommandError('not_found', `No layer ${id}.`)
  return l
}

const layersOut = () => {
  const a = useApply.getState()
  return { layers: a.layers.map((l) => layerOut(l.id)), active: a.active, part: describePart() }
}

function layerOut(id: number) {
  const l = useApply.getState().layers.find((x) => x.id === id)
  if (!l) return null
  return { id: l.id, name: l.name, texture: l.textureId, covers: maskCount(l.mask), visible: l.visible, direction: l.direction, blend: l.blend, depth: l.depth, placement: l.placement, mapping: l.mapping.kind }
}

const layers: Command<Record<string, never>> = {
  name: 'layers',
  title: 'List the layers',
  description: 'Apply: the layers, earliest first — each one’s id, name, texture, how many vertices it covers, and how it is placed — the active one, and part: what they are painted on (texture.part). Read-only.',
  input: obj({}),
  readOnly: true,
  run: async () => layersOut(),
}

const fill: Command<{ at: Location; layer?: number; mode?: 'surface' | 'angle'; angle?: number; erase?: boolean }> = {
  name: 'fill',
  title: 'Fill with the bucket',
  description:
    'Apply: the bucket from a place on the part, on a layer (the active one by default). mode surface (to start) fills the whole plane, cylinder, cone or sphere under the place, however coarsely faceted — or a flat CAD face; angle spreads while the surface turns less than angle degrees from one vertex to the next. erase takes away instead. Returns the vertices filled and what the layer covers.',
  input: obj(
    {
      at: locationSchema('Where to fill from.'),
      layer: int('The layer’s id.'),
      mode: enumOf(['surface', 'angle'] as const),
      angle: num('Degrees, for mode angle.', { exclusiveMinimum: 0, maximum: 89 }),
      erase: bool('Take away instead of fill.'),
    },
    ['at'],
  ),
  run: async ({ at, layer, mode, angle, erase }) => {
    requireIdle()
    const a = useApply.getState()
    if (layer !== undefined) {
      if (!a.layers.some((l) => l.id === layer)) throw new CommandError('not_found', `No layer ${layer}.`)
      a.setActive(layer)
    }
    if (!activeLayer()) throw new CommandError('invalid_state', 'No layer — texture.layer_add first.')
    open('apply')
    // A place is looked up on the mesh the layers are on, which has points
    // where a coarse part has none.
    const seed = 'point' in at ? at.point : (await resolveLocation(at)).vertex
    if (mode) a.setBucketMode(mode)
    if (angle !== undefined) a.setBucketAngle(angle)
    const was = useMark.getState().erase
    useMark.getState().setErase(erase ?? false)
    try {
      const r = await bucketFill(seed, session().clientRef, session().sceneRef)
      if (!r) throw new CommandError('failed', said() || 'Nothing was filled.')
      return { filled: r.vertices, surface: r.kind, layer: layerOut(activeLayer()!.id) }
    } finally {
      useMark.getState().setErase(was)
    }
  },
}

const exportStl: Command<{ bed?: boolean; edgeGuard?: number; reduce?: boolean }> = {
  name: 'export_stl',
  title: 'Export the textured part',
  description:
    'Apply: bakes the visible layers into the part — refined where textured, displaced, checked, flat areas reduced — and returns it as a binary STL. bed (to start true) keeps the face the part stands on flat; edgeGuard keeps every layer that far off sharp edges and open rims, mm; reduce (to start true). Returns the file, its triangle count and what the checks found, in words. Refused, with the triangle count it would make, past the budget.',
  input: obj({ bed: bool(), edgeGuard: num('mm.', { minimum: 0 }), reduce: bool() }),
  history: false,
  returnsFile: true,
  long: true,
  run: async ({ bed = true, edgeGuard = 0, reduce = true }) => {
    requireScan()
    requireIdle()
    const { file, report, triangles } = await bakeFile(session().clientRef, { bed, edgeGuard, reduce }, mm)
    if (!file) throw new CommandError('invalid_state', said() || 'Nothing was baked.')
    return { ...fileResult(file), triangles, targetEdge: report?.targetEdge, findings: report?.findings.map((f) => f.code) ?? [] }
  },
}

const smartFind: Command<Record<string, never>> = {
  name: 'smart_find',
  title: 'Find the handles, knobs and faces',
  description:
    'Apply: reads the part for its handles, knobs, levers and faces, and what a texture should keep off — bores, threads, lettering (detail), mating faces, the bed. The tile width wrapped mappings close on is the active layer’s texture’s. Returns each part: id, kind, score (0–1), vertex count, length and girth (mm) where it has an axis, and why (note). The keep-clear parts are kept out of every layer at the export while texture.smart_keep_clear is on (to start). Takes seconds on a large part.',
  input: obj({}),
  history: false,
  long: true,
  run: async () => {
    requireScan()
    requireIdle()
    open('apply')
    const parts = await findSmartParts(session().clientRef)
    if (!parts) throw new CommandError('failed', said() || 'The part could not be read.')
    return { parts: parts.map((p) => ({ id: p.id, kind: p.kind, score: p.score, vertices: p.vertices.length, length: p.length, girth: p.girth, mapping: p.mapping?.kind, note: p.note })) }
  },
}

const smartApply: Command<{ part: number; layer?: number }> = {
  name: 'smart_apply',
  title: 'Texture a part found',
  description: 'Apply, after texture.smart_find: puts a layer (the active one by default) on a part found — its vertices into the layer’s mask, its mapping (a handle or knob wrapped about its own axis in whole repeats, a face square to it) and its fade off the ends onto the layer. Returns the layer.',
  input: obj({ part: int('The part’s id from texture.smart_find.'), layer: int('The layer’s id.') }, ['part']),
  run: async ({ part, layer }) => {
    const a = useApply.getState()
    if (layer !== undefined) {
      if (!a.layers.some((l) => l.id === layer)) throw new CommandError('not_found', `No layer ${layer}.`)
      a.setActive(layer)
    }
    if (!activeLayer()) throw new CommandError('invalid_state', 'No layer — texture.layer_add first.')
    if (!useSmart.getState().parts) throw new CommandError('invalid_state', 'No parts found yet — texture.smart_find first.')
    if (!applySmartPart(part, session().sceneRef.current)) throw new CommandError('not_found', `No part ${part}.`)
    return { layer: layerOut(activeLayer()!.id) }
  },
}

const smartKeepClear: Command<{ on: boolean }> = {
  name: 'smart_keep_clear',
  title: 'Keep the found keep-clear parts clear',
  description: 'Apply: whether the bores, threads, details, mating faces and bed texture.smart_find found are kept out of every layer at the export and in the preview.',
  input: obj({ on: bool() }, ['on']),
  run: async ({ on }) => {
    useSmart.getState().setKeepClear(on)
    return { keepClear: on }
  },
}

export const textureCommands = [library, makeStarterCommand, renameCommand, deleteCommand, captureLift, captureTile, captureKeep, layers, partCommand, layerAdd, layerSet, layerLay, layerPlace, layerMove, layerRemove, fill, smartFind, smartApply, smartKeepClear, exportStl] as Command<never>[]
