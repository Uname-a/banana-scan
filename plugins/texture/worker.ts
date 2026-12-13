// SPDX-License-Identifier: AGPL-3.0-only
// The Texture workspace's part of the mesh worker: the ops of core/protocol,
// on the scan the worker holds or on meshes handed over with the request.

import type { WorkerContext, WorkerPlugin, WorkerReply } from '../../src/core/workerPluginApi'
import { TEXTURE, type TextureOps } from './core/protocol'
import { floodByNormal } from '../../src/core/fit/regionGrow'
import { bucketSurface } from './core/bucket'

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
