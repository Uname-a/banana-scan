// SPDX-License-Identifier: AGPL-3.0-only
// The Texture workspace's part of the mesh worker: the ops of core/protocol,
// on the scan the worker holds or on meshes handed over with the request.

import type { WorkerContext, WorkerPlugin, WorkerReply } from '../../src/core/workerPluginApi'
import { TEXTURE, type TextureOps } from './core/protocol'
import { floodByNormal } from '../../src/core/fit/regionGrow'
import { bucketSurface } from './core/bucket'
import { mappingForRegion } from './core/fitMapping'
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

type Handler = (payload: unknown, ctx: WorkerContext) => WorkerReply | Promise<WorkerReply>

const handlers: { [K in keyof TextureOps]: Handler } = {
  ping: () => ({ result: { ops: Object.keys(handlers) } satisfies TextureOps['ping']['result'] }),
  flood: (payload, ctx) => {
    const { seed, angleDeg } = payload as TextureOps['flood']['payload']
    const vertices = floodByNormal(scanOf(ctx, 'The bucket'), seed, angleDeg)
    return { result: { vertices } satisfies TextureOps['flood']['result'], transfer: [vertices.buffer] }
  },
  fillSurface: (payload, ctx) => {
    const { seed } = payload as TextureOps['fillSurface']['payload']
    const found = bucketSurface(scanOf(ctx, 'The bucket'), seed)
    return { result: found satisfies TextureOps['fillSurface']['result'], transfer: found ? [found.vertices.buffer] : [] }
  },
  fitMapping: (payload, ctx) => {
    const { vertices, kind } = payload as TextureOps['fitMapping']['payload']
    let result: TextureOps['fitMapping']['result']
    try {
      result = mappingForRegion(scanOf(ctx, 'Fitting the mapping'), vertices, kind)
    } catch (e) {
      result = { error: e instanceof Error ? e.message : String(e) }
    }
    return { result }
  },
  bake: async (payload, ctx) => {
    const { layers, weights, options, title } = payload as TextureOps['bake']['payload']
    const g = scanOf(ctx, 'Baking the textures')
    const run = await bakeTextures({ positions: g.positions, indices: g.indices }, layers, weights, {
      ...options,
      onProgress: (stage, fraction) => ctx.progress(STAGE_SAYS[stage], fraction),
    })
    const stl = run.mesh ? new Uint8Array(buildBinaryStl(run.mesh.positions, run.mesh.indices, null, title)) : null
    const result: TextureOps['bake']['result'] = { stl, triangles: run.mesh ? run.mesh.indices.length / 3 : 0, report: run.report }
    return { result, transfer: stl ? [stl.buffer] : [] }
  },
  heights: (payload, ctx) => {
    const { layers, weights } = payload as TextureOps['heights']['payload']
    const g = scanOf(ctx, 'The preview')
    ctx.progress('Reading the textures onto the part')
    const { heights, spacing, tooFine } = previewRead(g.positions, g.indices, g.normals, layers, weights)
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
    const { tileWidth, up, front } = payload as TextureOps['smart']['payload']
    const g = scanOf(ctx, 'The smart tool')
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
}

export default plugin
