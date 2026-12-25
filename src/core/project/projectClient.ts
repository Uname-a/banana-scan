// SPDX-License-Identifier: AGPL-3.0-only
// The main thread's side of the project worker (projectWorker.ts): packing
// a project into its zip and reading one back happen off the main thread,
// so the viewport keeps answering while a large scan is deflated. The
// worker holds nothing between requests, so one that has died is simply
// started again on the next.
//
// The scan and the reference are the same from one save to the next, and
// deflating them is nearly all a save of a large scan costs: their deflated
// bytes are kept here, each by the very Blob the session holds it in. A Blob
// never changes, and a scan edited, scaled or opened anew is another one
// (scanSwap.ts), so what is kept is never of a scan that has changed; it
// goes with the Blob.

import { WorkerRpc } from '../workerRpc'
import { readMembers, type ArchiveMember, type UnpackedProject } from './archive'
import type { ProjectManifest } from './manifest'
import type { KeptMember, MemberToPack, ProjectWorkerRequest, ProjectWorkerResponse } from './projectWorker'

const kept = new WeakMap<Blob, KeptMember>()

/** What the client asks its requests of: the worker, or the same handler in
 *  a test's thread. */
export interface ProjectTransport {
  readonly dead: boolean
  restart(): void
  request<T>(msg: ProjectWorkerRequest, transfer: Transferable[]): Promise<T>
  dispose(): void
}

/** Main-thread handle on the project worker: one request in flight at a time
 *  is all the UI ever asks for, but the ids keep it honest regardless. */
export class ProjectClient {
  private rpc: ProjectTransport
  private nextId = 1
  /** The members of a project just opened being kept: a save waits for it
   *  rather than deflate them itself. */
  private keeping: Promise<unknown> = Promise.resolve()
  get dead(): boolean { return this.rpc.dead }

  constructor(transport?: ProjectTransport) {
    this.rpc = transport ?? new WorkerRpc(() => new Worker(new URL('./projectWorker.ts', import.meta.url), { type: 'module' }), 'Project worker') // i18n-ok: the worker's name in a fault's message
  }

  private request<T>(msg: ProjectWorkerRequest, transfer: Transferable[]): Promise<T> {
    if (this.rpc.dead) this.rpc.restart()
    return this.rpc.request<T>(msg, transfer)
  }

  dispose(): void { this.rpc.dispose() }

  /** Members held as bytes are copied in, not transferred: the session keeps
   *  them. Members held as files are read here, and that copy goes over —
   *  but for one whose deflated bytes are kept, which go in its place. */
  async pack(manifest: ProjectManifest, members: ArchiveMember[]): Promise<Uint8Array> {
    const requestId = this.nextId++
    await this.keeping
    const had = members.map(({ bytes }) => (bytes instanceof Blob ? kept.get(bytes) : undefined))
    const files = await readMembers(members.filter((_, i) => !had[i]))
    const read: Transferable[] = []
    const toPack = members.map(({ name, bytes }, i): MemberToPack => {
      const has = had[i]
      if (has) return { name, kept: has }
      const file = files.shift()!
      if (file.bytes !== bytes) read.push(file.bytes.buffer)
      return { name, bytes: file.bytes, keep: bytes instanceof Blob }
    })
    const res = await this.request<Extract<ProjectWorkerResponse, { type: 'pack-ok' }>>(
      { type: 'pack', requestId, manifest, members: toPack },
      read,
    )
    for (const [i, member] of res.kept) kept.set(members[i].bytes as Blob, member)
    return res.bytes
  }

  async unpack(bytes: Uint8Array): Promise<UnpackedProject> {
    const requestId = this.nextId++
    const res = await this.request<Extract<ProjectWorkerResponse, { type: 'unpack-ok' }>>(
      { type: 'unpack', requestId, bytes },
      [bytes.buffer],
    )
    return { manifest: res.manifest, members: new Map(res.members) }
  }

  /** The members of a project opened are deflated in its file already: kept
   *  from there under what the session holds them in, so the first save
   *  after opening does not deflate them again. One that is not to be had —
   *  the file laid out another way, the bytes not the same — is deflated by
   *  the save, as ever. */
  keepFrom(project: Blob, held: readonly { member: string; source: Blob }[]): void {
    if (held.length === 0) return
    const requestId = this.nextId++
    this.keeping = this.request<Extract<ProjectWorkerResponse, { type: 'keep-ok' }>>({ type: 'keep', requestId, project, held: [...held] }, [])
      .then((res) => {
        for (const [i, member] of res.kept) kept.set(held[i].source, member)
      })
      .catch(() => {})
  }
}
