// SPDX-License-Identifier: AGPL-3.0-only
// The STL to CAD worker behind promises, one worker for the life of the app.

import { WorkerRpc, WorkerStopped } from '../../../src/core/workerRpc'
import { MessageError } from '../../../src/i18n'
import type { FaceEdit, PickUnit } from '../core/edit'
import type { MapSide } from '../core/deviationMap'
import type { FindFacesOptions } from '../core/faces'
import type { ClosingOptions } from '../core/openings'
import type { FaceSummary, StlCadRequest, StlCadResponse } from './stlCadWorker'
import { msg } from '../words'

/** The faces as the app keeps them. */
export interface HeldFaces {
  faceOf: Int32Array
  faces: FaceSummary[]
  tolerance: number
  smoothDeg: number
}

type Answer<T extends StlCadResponse['type']> = Extract<StlCadResponse, { type: T }>
/** A request as the caller writes it: the id is the client's to give. */
type Ask<T extends StlCadRequest['type']> = T extends StlCadRequest['type'] ? Omit<Extract<StlCadRequest, { type: T }>, 'requestId'> : never

export class StlCadClient {
  // i18n-ok: the worker's name, in a fault of the program
  private rpc = new WorkerRpc(() => new Worker(new URL('./stlCadWorker.ts', import.meta.url), { type: 'module' }), 'STL to CAD worker')
  private nextId = 1
  /** The faces the worker has, by the app's own object for them: after an
   *  undo the app has others, and hands them over before it asks for more. */
  private holds: HeldFaces | null = null

  private ask<T extends StlCadResponse['type']>(message: Ask<StlCadRequest['type']>, transfer: Transferable[] = []): Promise<Answer<T>> {
    if (this.rpc.dead) {
      this.rpc.restart()
      this.holds = null
    }
    return this.rpc.request<Answer<T>>({ ...message, requestId: this.nextId++ } as StlCadRequest, transfer).catch((e: unknown) => {
      throw e instanceof WorkerStopped ? new MessageError(msg('stl2cad.stopped')) : e
    })
  }

  /** How the openings of a welded mesh would be closed. */
  openings(positions: Float32Array, indices: Uint32Array, options: ClosingOptions): Promise<Answer<'openings'>> {
    const p = positions.slice()
    const i = indices.slice()
    return this.ask<'openings'>({ type: 'openings', positions: p, indices: i, options }, [p.buffer, i.buffer])
  }

  /** Find the faces of a welded mesh. The arrays are copied for the worker:
   *  the caller's stay where they are. */
  find(positions: Float32Array, indices: Uint32Array, options: FindFacesOptions): Promise<Answer<'found'>> {
    const p = positions.slice()
    const i = indices.slice()
    this.holds = null
    return this.ask<'found'>({ type: 'find', positions: p, indices: i, options }, [p.buffer, i.buffer])
  }

  /** The faces last answered are these, as the app keeps them. */
  nowHolds(found: HeldFaces): void {
    this.holds = found
  }

  /** See that the worker has these faces of this mesh. */
  async hold(mesh: { positions: Float32Array; indices: Uint32Array }, found: HeldFaces): Promise<void> {
    if (this.holds === found && !this.rpc.dead) return
    const positions = mesh.positions.slice(), indices = mesh.indices.slice(), faceOf = found.faceOf.slice()
    await this.ask<'held'>({ type: 'hold', positions, indices, faceOf, faces: found.faces, tolerance: found.tolerance, smoothDeg: found.smoothDeg }, [positions.buffer, indices.buffer, faceOf.buffer])
    this.holds = found
  }

  edit(edit: FaceEdit): Promise<Answer<'edited'>> {
    return this.ask<'edited'>({ type: 'edit', edit })
  }

  async reach(from: { triangle: number; unit: PickUnit } | { triangles: Uint32Array; smoothDeg: number }): Promise<Uint32Array> {
    return (await this.ask<'reached'>({ type: 'reach', from })).triangles
  }

  build(): Promise<Answer<'built'>> {
    return this.ask<'built'>({ type: 'build' })
  }

  step(): Promise<Answer<'step'>> {
    return this.ask<'step'>({ type: 'step' })
  }

  deviation(side: MapSide): Promise<Answer<'deviation'>> {
    return this.ask<'deviation'>({ type: 'deviation', side })
  }

  forget(): Promise<Answer<'forgot'>> {
    this.holds = null
    return this.ask<'forgot'>({ type: 'forget' })
  }

  /** Stop whatever the worker is at; the next request starts it afresh. */
  stop(): void {
    this.holds = null
    this.rpc.stop()
  }
}

let client: StlCadClient | null = null

/** The one client, made on first use. */
export function stlCadClient(): StlCadClient {
  client ??= new StlCadClient()
  return client
}
