// SPDX-License-Identifier: AGPL-3.0-only
// Deflating a hundred-megabyte scan takes seconds; it happens off the main
// thread so the viewport keeps answering while a project is written or read.

import { MessageError, type Message } from '../../i18n'
import type { ArchiveFile } from './archive'
import type { ProjectManifest } from './manifest'
import { handleProject } from './projectService'
import { reply } from '../workerRpc'

/** A member's deflated bytes as the page keeps them: a Blob, which goes to
 *  and fro without being copied and need not lie in the tab's memory. */
export interface KeptMember {
  size: number
  crc: number
  data: Blob
}

/** A member to pack: its bytes — `keep` to have them back deflated — or what
 *  was kept of it. */
export type MemberToPack = (ArchiveFile & { keep: boolean }) | { name: string; kept: KeptMember }

export type ProjectWorkerRequest =
  | { type: 'pack'; requestId: number; manifest: ProjectManifest; members: MemberToPack[] }
  | { type: 'unpack'; requestId: number; bytes: Uint8Array }
  /** The deflated bytes of members of the project file, to be kept for what
   *  the session holds each in. */
  | { type: 'keep'; requestId: number; project: Blob; held: { member: string; source: Blob }[] }

export type ProjectWorkerResponse =
  | { type: 'pack-ok'; requestId: number; bytes: Uint8Array; kept: [number, KeptMember][] }
  | { type: 'unpack-ok'; requestId: number; manifest: ProjectManifest; members: [string, Uint8Array][] }
  | { type: 'keep-ok'; requestId: number; kept: [number, KeptMember][] }
  | { type: 'error'; requestId: number; message: string; words?: Message }

self.onmessage = async (e: MessageEvent<ProjectWorkerRequest>) => {
  try {
    const { response, transfer } = await handleProject(e.data)
    reply(response, transfer)
  } catch (err) {
    // The error's own words go with it, to be shown in the language on screen.
    reply({ type: 'error', requestId: e.data.requestId, message: err instanceof Error ? err.message : String(err), ...(err instanceof MessageError ? { words: err.words } : {}) } satisfies ProjectWorkerResponse)
  }
}
