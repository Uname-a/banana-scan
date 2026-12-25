// SPDX-License-Identifier: AGPL-3.0-only
// What the project worker does with a request, apart from the worker, so
// the tests can ask the same of it in their own thread.

import { packProjectNatively, unpackProject } from './archive'
import type { KeptMember, ProjectWorkerRequest, ProjectWorkerResponse } from './projectWorker'
import { crc32, deflatedIn } from './zip'

const bytesOf = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer())

export async function handleProject(msg: ProjectWorkerRequest): Promise<{ response: ProjectWorkerResponse; transfer: Transferable[] }> {
  const { requestId } = msg
  switch (msg.type) {
    case 'pack': {
      const members = await Promise.all(msg.members.map(async (m) => ('kept' in m ? { name: m.name, packed: { ...m.kept, data: await bytesOf(m.kept.data) } } : m)))
      const packed = await packProjectNatively(msg.manifest, members)
      const kept = msg.members.flatMap((m, i): [number, KeptMember][] => {
        if ('kept' in m || !m.keep) return []
        const { size, crc, data } = packed.members[i].packed
        return [[i, { size, crc, data: new Blob([data as BlobPart]) }]]
      })
      return { response: { type: 'pack-ok', requestId, bytes: packed.bytes, kept }, transfer: [packed.bytes.buffer] }
    }
    case 'unpack': {
      const { manifest, members } = unpackProject(msg.bytes)
      const list = [...members.entries()]
      return { response: { type: 'unpack-ok', requestId, manifest, members: list }, transfer: list.map(([, b]) => b.buffer) }
    }
    case 'keep': {
      const archive = await bytesOf(msg.project)
      const lying = deflatedIn(archive)
      const kept: [number, KeptMember][] = []
      for (const [i, { member, source }] of msg.held.entries()) {
        const at = lying?.get(member)
        // The archive's word on the bytes, held against the bytes the session
        // has: what is kept is those and no others.
        if (!at || at.size !== source.size || crc32(await bytesOf(source)) !== at.crc) continue
        kept.push([i, { size: at.size, crc: at.crc, data: new Blob([archive.subarray(at.start, at.end) as BlobPart]) }])
      }
      return { response: { type: 'keep-ok', requestId, kept }, transfer: [] }
    }
  }
}
