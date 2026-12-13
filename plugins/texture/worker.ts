// SPDX-License-Identifier: AGPL-3.0-only
// The Texture workspace's part of the mesh worker: the ops of core/protocol,
// on the scan the worker holds or on meshes handed over with the request.

import type { WorkerContext, WorkerPlugin, WorkerReply } from '../../src/core/workerPluginApi'
import { TEXTURE, type TextureOps } from './core/protocol'

type Handler = (payload: unknown, ctx: WorkerContext) => WorkerReply | Promise<WorkerReply>

const handlers: { [K in keyof TextureOps]: Handler } = {
  ping: () => ({ result: { ops: Object.keys(handlers) } satisfies TextureOps['ping']['result'] }),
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
