// SPDX-License-Identifier: AGPL-3.0-only
// The STL to CAD worker behind promises, one worker for the life of the app.

import { WorkerRpc } from '../../../src/core/workerRpc'
import type { FindFacesOptions } from '../core/faces'
import type { StlCadRequest, StlCadResponse } from './stlCadWorker'

type Answer<T extends StlCadResponse['type']> = Extract<StlCadResponse, { type: T }>
/** A request as the caller writes it: the id is the client's to give. */
type Ask<T extends StlCadRequest['type']> = T extends StlCadRequest['type'] ? Omit<Extract<StlCadRequest, { type: T }>, 'requestId'> : never

export class StlCadClient {
  private rpc = new WorkerRpc(() => new Worker(new URL('./stlCadWorker.ts', import.meta.url), { type: 'module' }), 'STL to CAD worker')
  private nextId = 1

  private ask<T extends StlCadResponse['type']>(message: Ask<StlCadRequest['type']>, transfer: Transferable[] = []): Promise<Answer<T>> {
    if (this.rpc.dead) this.rpc.restart()
    return this.rpc.request<Answer<T>>({ ...message, requestId: this.nextId++ } as StlCadRequest, transfer)
  }

  /** Find the faces of a welded mesh. The arrays are copied for the worker:
   *  the caller's stay where they are. */
  find(positions: Float32Array, indices: Uint32Array, options: FindFacesOptions): Promise<Answer<'found'>> {
    const p = positions.slice()
    const i = indices.slice()
    return this.ask<'found'>({ type: 'find', positions: p, indices: i, options }, [p.buffer, i.buffer])
  }

  build(): Promise<Answer<'built'>> {
    return this.ask<'built'>({ type: 'build' })
  }

  step(): Promise<Answer<'step'>> {
    return this.ask<'step'>({ type: 'step' })
  }

  forget(): Promise<Answer<'forgot'>> {
    return this.ask<'forgot'>({ type: 'forget' })
  }

  /** Stop whatever the worker is at; the next request starts it afresh. */
  stop(): void {
    this.rpc.stop()
  }
}

let client: StlCadClient | null = null

/** The one client, made on first use. */
export function stlCadClient(): StlCadClient {
  client ??= new StlCadClient()
  return client
}
