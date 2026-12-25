// SPDX-License-Identifier: AGPL-3.0-only
// The project file is a plain zip: project.json beside the original model
// files, deflated. A zip rather than a private container so the scan can be
// pulled back out with any archive tool should the app ever go away.

import { MessageError, msg } from '../../i18n'
import { strFromU8, strToU8, unzipSync } from 'fflate'
import { MANIFEST_NAME, validateManifest, type ProjectManifest } from './manifest'
import { readSourceFile } from '../sourceFile'
import { isMemberName } from './validation'
import { deflated, deflatedNatively, writeZip, type Deflated } from './zip'

/** A member as the session hands it over: the scan and the reference are
 *  the files they were opened from (see core/sourceFile), read only when the
 *  archive is built. */
export interface ArchiveMember {
  name: string
  bytes: Uint8Array | Blob
}

/** A member with its bytes in hand, as the archive is built from. */
export interface ArchiveFile {
  name: string
  bytes: Uint8Array
}

/** A member deflated already: kept from an earlier save, or deflated by the
 *  worker's own compressor (projectWorker.ts). */
export interface PackedFile {
  name: string
  packed: Deflated
}

/** Every member's bytes, the files among them read now — a copy that lives
 *  only as long as the packing does. One that can no longer be read is
 *  reported by the name the person opened it under, not its member's. */
export async function readMembers(members: readonly ArchiveMember[]): Promise<ArchiveFile[]> {
  return Promise.all(members.map(async ({ name, bytes }) =>
    ({ name, bytes: bytes instanceof Uint8Array ? bytes : new Uint8Array(await readSourceFile(bytes, bytes instanceof File ? bytes.name : name)) })))
}

/** Past this many characters of compact JSON the manifest is written
 *  compact: indented, every index of a marked surface and every slice point
 *  of a fitted sketch piece takes a line of its own with its indentation —
 *  three times the text and more — and a large project's manifest has
 *  millions of them. */
const PRETTY_LIMIT = 2_000_000

/** The manifest as the archive holds it: indented to be read by eye while
 *  it is small, compact once it is not. */
export function manifestText(manifest: ProjectManifest, prettyLimit = PRETTY_LIMIT): string {
  const compact = JSON.stringify(manifest)
  return compact.length > prettyLimit ? compact : JSON.stringify(manifest, null, 2)
}

type ToPack = readonly (ArchiveFile | PackedFile)[]

/** The manifest's bytes, once it and the members are known to fit in a
 *  project — before anything of them is deflated. */
function manifestToPack(manifest: ProjectManifest, members: ToPack, limits: typeof PROJECT_LIMITS): Uint8Array {
  const manifestBytes = strToU8(manifestText(manifest))
  const total = members.reduce((sum, m) => sum + ('packed' in m ? m.packed.size : m.bytes.byteLength), manifestBytes.byteLength)
  if (members.length + 1 > limits.members || manifestBytes.byteLength > limits.manifestBytes || total > limits.totalBytes) {
    throw new MessageError(msg('project.tooLarge'))
  }
  // Refused here rather than written into a file that will not open.
  for (const m of members) if (!isMemberName(m.name)) throw new MessageError(msg('project.badMember', { name: m.name }))
  return manifestBytes
}

/** The archive of a manifest and members deflated: the manifest first, by
 *  which it is known for a project (startsAsProject), and no name twice. */
function archiveOf(manifest: Deflated, members: readonly PackedFile[]): Uint8Array {
  const entries = new Map<string, Deflated>([[MANIFEST_NAME, manifest]])
  for (const m of members) entries.set(m.name, m.packed)
  return writeZip([...entries].map(([name, content]) => ({ name, content })))
}

/** Build the archive. The manifest is pretty-printed while it is small — it
 *  is the one member a person might open. */
export function packProject(manifest: ProjectManifest, members: ToPack, limits = PROJECT_LIMITS): Uint8Array {
  const manifestBytes = manifestToPack(manifest, members, limits)
  return archiveOf(deflated(manifestBytes), members.map((m) => ('packed' in m ? m : { name: m.name, packed: deflated(m.bytes) })))
}

/** The same by the browser's own compressor, with every member as it was
 *  deflated, for the next save to take over (projectClient.ts). */
export async function packProjectNatively(manifest: ProjectManifest, members: ToPack, limits = PROJECT_LIMITS): Promise<{ bytes: Uint8Array; members: PackedFile[] }> {
  const manifestBytes = manifestToPack(manifest, members, limits)
  const packed: PackedFile[] = []
  for (const m of members) packed.push('packed' in m ? m : { name: m.name, packed: await deflatedNatively(m.bytes) })
  return { bytes: archiveOf(await deflatedNatively(manifestBytes), packed), members: packed }
}

export interface UnpackedProject {
  manifest: ProjectManifest
  members: Map<string, Uint8Array>
}

const PROJECT_LIMITS = { members: 16, manifestBytes: 64 * 1024 * 1024, totalBytes: 1024 * 1024 * 1024 }
class ArchiveLimitError extends MessageError {}

/** Read the archive back and check it is a project this build can open. */
export function unpackProject(bytes: Uint8Array, limits = PROJECT_LIMITS): UnpackedProject {
  let files: Record<string, Uint8Array>
  try {
    let total = 0
    const names = new Set<string>()
    files = unzipSync(bytes, { filter: ({ name, size, originalSize, compression }) => {
      if (names.has(name) || name.includes('/') || name.includes('\\') || name === '__proto__') {
        throw new ArchiveLimitError(msg('project.malformed', { what: 'duplicate or invalid archive member' }))
      }
      // Only stored and deflated members are written; and a stored member
      // yields its compressed bytes whatever size it declares, so the larger
      // of the two sizes is what counts against the limits.
      if (compression !== 0 && compression !== 8) throw new ArchiveLimitError(msg('project.malformed', { what: 'unsupported archive compression' }))
      const expanded = Math.max(size, originalSize)
      names.add(name)
      total += expanded
      if (names.size > limits.members || total > limits.totalBytes ||
          (name === MANIFEST_NAME && expanded > limits.manifestBytes)) {
        throw new ArchiveLimitError(msg('project.tooLarge'))
      }
      return true
    } })
  } catch (error) {
    if (error instanceof ArchiveLimitError) throw error
    throw new MessageError(msg('project.notProject'))
  }
  // The declared sizes are the archive's word only; what came out is checked too.
  let unpacked = 0
  for (const data of Object.values(files)) unpacked += data.byteLength
  if (unpacked > limits.totalBytes || (files[MANIFEST_NAME]?.byteLength ?? 0) > limits.manifestBytes) {
    throw new MessageError(msg('project.tooLarge'))
  }
  const raw = files[MANIFEST_NAME]
  if (!raw) throw new MessageError(msg('project.notProject'))
  let parsed: unknown
  try {
    parsed = JSON.parse(strFromU8(raw))
  } catch {
    throw new MessageError(msg('project.malformed', { what: 'project.json is not JSON' }))
  }
  const manifest = validateManifest(parsed)
  for (const entry of [manifest.scan, ...(manifest.scan?.companions ?? []), manifest.deviation.reference, manifest.flat.image]) {
    if (entry && !Object.hasOwn(files, entry.member)) throw new MessageError(msg('project.missing', { member: entry.member }))
  }
  const members = new Map<string, Uint8Array>()
  for (const [name, data] of Object.entries(files)) if (name !== MANIFEST_NAME) members.set(name, data)
  return { manifest, members }
}
