// SPDX-License-Identifier: AGPL-3.0-only
// i18n-ok-file: English from before the workspace had a word list (./words), to be moved there.
// The Texture workspace's part of the mesh worker: the ops of core/protocol,
// on the scan the worker holds or on meshes handed over with the request.

import type { WorkerContext, WorkerPlugin, WorkerReply } from '../../src/core/workerPluginApi'
import { rigidApplyToPoints, rigidRotateVectors } from '../../src/core/deviation/rigid'
import { buildMeshGraph } from '../../src/core/geometry/buildGraph'
import { looksTessellated, scanRender } from '../../src/core/geometry/crease'
import type { MeshGraph } from '../../src/core/types'
import { MessageError, wordsOf } from '../../src/i18n'
import { msg } from './words'
import { TEXTURE, type PartKey, type Seed, type TextureOps } from './core/protocol'
import { cutPositions, makeCut, maskOntoCut, meshPrint, nearestOf, planCut, type PartCut } from './core/partCut'
import { floodByNormal } from '../../src/core/fit/regionGrow'
import { bucketSurface } from './core/bucket'
import { mappingForRegion } from './core/fitMapping'
import { flattenPainted, followLayers, FollowError, FOLLOW_MOST, type Flattened, type Followed } from './core/follow'
import { frameAt } from './core/place'
import type { Layer } from './core/types'
import { bakeTextures, type BakeStage } from './core/bake'
import { previewRead } from './core/preview'
import { captureTexture } from './core/capture'
import { finishTexture, periodOf } from './core/finish'
import { findParts } from './core/smart'
import { buildBinaryStl } from '../../src/core/exportStl'

const STAGE_SAYS: Record<BakeStage, string> = {
  prepare: 'Getting the layers ready',
  refine: 'Refining the part where the textures go',
  masks: 'Fading the layers in',
  check: 'Checking walls and rounds',
  displace: 'Pressing the textures in',
  verify: 'Checking the result',
  reduce: 'Reducing the flat areas',
}

/** The scan the worker holds, or a refusal naming what wanted it. */
const scanOf = (ctx: WorkerContext, what: string) => {
  const g = ctx.scan()
  if (!g) throw new Error(`${what} needs a model open.`)
  return g
}

/** The scan's finer copy the layers are painted on, under the number the
 *  page knows it by. It is made of the scan, moves with it and goes with it. */
let held: { key: number; cut: PartCut; mesh: MeshGraph } | null = null

const hold = (key: number, cut: PartCut, scan: MeshGraph): MeshGraph => {
  const mesh = buildMeshGraph({ kind: 'indexed', positions: cutPositions(cut, scan.positions), indices: cut.indices, keepWinding: true })
  held = { key, cut, mesh }
  return mesh
}

/** The layouts of flattened patches made last, for the paint they were made
 *  of: a preview, the bake and the handle read the same one. */
let laid: { mesh: MeshGraph; mapping: string; paint: number; followed: Followed }[] = []
const LAID_KEPT = 8

function layOut(ctx: WorkerContext, mesh: MeshGraph, mapping: Flattened, weights: ArrayLike<number>): Followed {
  let paint = 2166136261
  for (let v = 0; v < weights.length; v++) if (weights[v] > 0) paint = Math.imul(paint ^ v, 16777619)
  const key = JSON.stringify(mapping)
  const had = laid.find((l) => l.mesh === mesh && l.paint === paint && l.mapping === key)
  if (had) return had.followed
  try {
    const followed = flattenPainted(mesh, weights, mapping, (round) => ctx.progress(msg('texture.follow.progress', { round })))
    laid = [{ mesh, mapping: key, paint, followed }, ...laid].slice(0, LAID_KEPT)
    return followed
  } catch (e) {
    if (e instanceof FollowError) throw new MessageError(msg(`texture.follow.error.${e.code}`, { n: msg('number.count', { n: FOLLOW_MOST }) }))
    throw e
  }
}

/** The layers with the texture's place on every flattened patch worked out. */
const ready = (ctx: WorkerContext, mesh: MeshGraph, layers: Layer[], weights: Float32Array[]) =>
  followLayers(mesh, layers, weights, (mapping, w) => layOut(ctx, mesh, mapping, w))

/** The mesh the layers are on: the copy named, or the scan. */
const partOf = (ctx: WorkerContext, part: PartKey, what: string) => {
  const scan = scanOf(ctx, what)
  if (part === null) return scan
  if (held?.key !== part) throw new Error(`${what} needs the copy of the part the layers are on, and it is gone.`)
  return held.mesh
}

/** The longest edge of a mesh. */
const longest = (g: MeshGraph): number => {
  let most = 0
  for (let t = 0; t < g.indices.length; t += 3) {
    for (let k = 0; k < 3; k++) {
      const a = g.indices[t + k] * 3, b = g.indices[t + ((k + 1) % 3)] * 3
      most = Math.max(most, Math.hypot(g.positions[a] - g.positions[b], g.positions[a + 1] - g.positions[b + 1], g.positions[a + 2] - g.positions[b + 2]))
    }
  }
  return most
}

const seedOn = (g: MeshGraph, seed: Seed): number => {
  if (typeof seed === 'number') return seed
  let best = 0
  let near = Infinity
  for (let v = 0; v < g.vertexCount; v++) {
    const d = (g.positions[v * 3] - seed[0]) ** 2 + (g.positions[v * 3 + 1] - seed[1]) ** 2 + (g.positions[v * 3 + 2] - seed[2]) ** 2
    if (d < near) (near = d), (best = v)
  }
  return best
}

type Handler = (payload: unknown, ctx: WorkerContext) => WorkerReply | Promise<WorkerReply>

const handlers: { [K in keyof TextureOps]: Handler } = {
  ping: () => ({ result: { ops: Object.keys(handlers) } satisfies TextureOps['ping']['result'] }),
  partPlan: (payload, ctx) => {
    const { edge } = payload as TextureOps['partPlan']['payload']
    const g = scanOf(ctx, 'Reading the part')
    return { result: planCut(g.positions, g.indices, g.bboxDiag, edge) satisfies TextureOps['partPlan']['result'] }
  },
  partMake: (payload, ctx) => {
    const { edge, key, from, masks } = payload as TextureOps['partMake']['payload']
    const scan = scanOf(ctx, 'A finer copy')
    const before = partOf(ctx, from, 'A finer copy')
    ctx.progress(msg('texture.part.progress'))
    const cut = makeCut(scan.positions, scan.indices, edge)
    if (!cut) return { result: null satisfies TextureOps['partMake']['result'] }
    const mesh = hold(key, cut, scan)
    let carried: Uint8Array[]
    if (from === null) carried = masks.map((m) => maskOntoCut(m, cut))
    else {
      // From one copy to another by place: a point takes what the nearest
      // point of the copy before had.
      const reach = masks.length ? 2 * Math.max(edge, longest(before)) : 0
      const near = masks.length ? nearestOf(before.positions, mesh.positions, reach) : new Int32Array(0)
      carried = masks.map((m) => Uint8Array.from(near, (v) => (v < 0 ? 0 : m[v])))
    }
    return { result: { cut, masks: carried } satisfies TextureOps['partMake']['result'], transfer: carried.map((m) => m.buffer as ArrayBuffer) }
  },
  partHeld: (payload) => ({ result: (held?.key === (payload as TextureOps['partHeld']['payload']).key) satisfies TextureOps['partHeld']['result'] }),
  partSet: (payload, ctx) => {
    const { key, cut } = payload as TextureOps['partSet']['payload']
    const scan = scanOf(ctx, 'The copy the layers are on')
    const same = scan.vertexCount === cut.base && meshPrint(scan.indices) === cut.print
    if (same) hold(key, cut, scan)
    return { result: same satisfies TextureOps['partSet']['result'] }
  },
  partRender: (payload, ctx) => {
    const { key, crease } = payload as TextureOps['partRender']['payload']
    const g = partOf(ctx, key, 'Showing the copy')
    // Its short edges make the copy look like a scan: whether its sharp ones
    // are split is for the mesh it was cut from to say.
    const scan = scanOf(ctx, 'Showing the copy')
    const r = scanRender(g, crease.mode === 'auto' && looksTessellated(scan.positions, scan.indices) ? { ...crease, mode: 'on' } : crease)
    const result: TextureOps['partRender']['result'] = { ...r, vertexCount: g.vertexCount, triangleCount: g.triangleCount }
    return { result, transfer: [r.positions.buffer, r.indices.buffer, r.normals.buffer, r.copyOf.buffer] }
  },
  flood: (payload, ctx) => {
    const { part, seed, angleDeg } = payload as TextureOps['flood']['payload']
    const g = partOf(ctx, part, 'The bucket')
    const vertices = floodByNormal(g, seedOn(g, seed), angleDeg)
    return { result: { vertices } satisfies TextureOps['flood']['result'], transfer: [vertices.buffer] }
  },
  fillSurface: (payload, ctx) => {
    const { part, seed } = payload as TextureOps['fillSurface']['payload']
    const g = partOf(ctx, part, 'The bucket')
    const found = bucketSurface(g, seedOn(g, seed))
    return { result: found satisfies TextureOps['fillSurface']['result'], transfer: found ? [found.vertices.buffer] : [] }
  },
  fitMapping: (payload, ctx) => {
    const { part, vertices, kind } = payload as TextureOps['fitMapping']['payload']
    let result: TextureOps['fitMapping']['result']
    try {
      const g = partOf(ctx, part, 'Fitting the mapping')
      const fitted = mappingForRegion(g, vertices, kind)
      if (fitted.mapping.kind === 'flattened') {
        const weights = new Uint8Array(g.vertexCount)
        for (const v of vertices) weights[v] = 1
        const { stretch, pieces } = layOut(ctx, g, fitted.mapping, weights)
        result = { ...fitted, follow: { stretch, pieces } }
      } else result = fitted
    } catch (e) {
      result = { error: wordsOf(e) }
    }
    return { result }
  },
  place: (payload, ctx) => {
    const { part, mapping, mask, tile, near } = payload as TextureOps['place']['payload']
    const g = partOf(ctx, part, 'The handle')
    const on = mapping.kind === 'flattened' ? { kind: 'uv' as const, uv: layOut(ctx, g, mapping, mask).uv } : mapping
    return { result: frameAt(g, on, mask, tile, near) satisfies TextureOps['place']['result'] }
  },
  bake: async (payload, ctx) => {
    const { part, layers, weights, options, title } = payload as TextureOps['bake']['payload']
    const g = partOf(ctx, part, 'Baking the textures')
    const run = await bakeTextures({ positions: g.positions, indices: g.indices }, ready(ctx, g, layers, weights), weights, {
      ...options,
      onProgress: (stage, fraction) => ctx.progress(STAGE_SAYS[stage], fraction),
    })
    const stl = run.mesh ? new Uint8Array(buildBinaryStl(run.mesh.positions, run.mesh.indices, null, title)) : null
    const result: TextureOps['bake']['result'] = { stl, triangles: run.mesh ? run.mesh.indices.length / 3 : 0, report: run.report }
    return { result, transfer: stl ? [stl.buffer] : [] }
  },
  heights: (payload, ctx) => {
    const { part, layers, weights } = payload as TextureOps['heights']['payload']
    const g = partOf(ctx, part, 'The preview')
    ctx.progress('Reading the textures onto the part')
    const { heights, spacing, tooFine } = previewRead(g.positions, g.indices, g.normals, ready(ctx, g, layers, weights), weights)
    // The colour scale's ends: the 1st and 99th percentiles, not the extremes,
    // so a few vertices along a scan's edge, read sharper than the face, do
    // not squash the face's own heights into one band.
    const read: number[] = []
    for (const h of heights) if (!Number.isNaN(h)) read.push(h)
    read.sort((p, q) => p - q)
    const at = (f: number) => (read.length > 0 ? read[Math.round(f * (read.length - 1))] : 0)
    const result: TextureOps['heights']['result'] = { heights, low: at(0.01), high: at(0.99), spacing, tooFine }
    return { result, transfer: [heights.buffer] }
  },
  capture: (payload, ctx) => {
    const { region, box, base, cell } = payload as TextureOps['capture']['payload']
    const g = scanOf(ctx, 'Lifting a texture')
    ctx.progress('Lifting the texture off the scan')
    const r = captureTexture(g, { region, box, base, cell })
    const result: TextureOps['capture']['result'] = { field: r.field, base: r.base, warnings: r.warnings, noise: r.noise, depth: r.depth, emptyShare: r.emptyShare, edge: r.edge }
    return { result, transfer: [r.field.heights.buffer] }
  },
  period: (payload, ctx) => {
    const { field, recipe } = payload as TextureOps['period']['payload']
    ctx.progress('Looking for the repeat')
    return { result: periodOf(field, recipe) satisfies TextureOps['period']['result'] }
  },
  finish: (payload, ctx) => {
    const { field, options } = payload as TextureOps['finish']['payload']
    ctx.progress('Cleaning the texture and making the tile')
    const result = finishTexture(field, options)
    return { result: result satisfies TextureOps['finish']['result'], transfer: [result.field.heights.buffer] }
  },
  smart: (payload, ctx) => {
    const { part, tileWidth, up, front } = payload as TextureOps['smart']['payload']
    const g = partOf(ctx, part, 'The smart tool')
    ctx.progress('Finding the handles, knobs and faces')
    const parts = findParts(g, { tileWidth, up, front })
    return { result: parts satisfies TextureOps['smart']['result'], transfer: parts.map((p) => p.vertices.buffer) }
  },
}

const plugin: WorkerPlugin = {
  id: TEXTURE,
  handle(op, payload, ctx) {
    const handler = (handlers as Record<string, Handler | undefined>)[op]
    if (!handler) throw new Error(`The Texture workspace's worker has no op "${op}".`)
    return handler(payload, ctx)
  },
  scanReplaced() {
    laid = []
    held = null
  },
  transformed(transform) {
    laid = []
    if (!held) return
    rigidApplyToPoints(transform, held.mesh.positions)
    rigidRotateVectors(transform, held.mesh.normals)
  },
}

export default plugin
