// SPDX-License-Identifier: AGPL-3.0-only
// The reference beside the part in a project file: its own file as it was
// opened, where it stands, how the scan was fitted onto it, and the eye. A
// key of its own in the manifest rather than a field of the deviation part,
// so that a build from before it keeps it and writes it back
// (projectSections.ts); a project without one opens with none.

import { rigidFromJson, rigidToJson, memberName, type RigidJson, type ScanPart } from '../core/project/manifest'
import { isMemberName } from '../core/project/validation'
import { meshUnitsOf, type MeshUnits } from '../core/meshUnits'
import { useBeside, type BesideFit, type BesideReference } from '../state/besideStore'
import { useStore } from '../state/store'
import type { ProjectSection } from './projectSections'

const BESIDE_STEM = 'beside'

export interface BesidePart {
  fileName: string
  member: string
  /** What the member is in, when not millimetres. */
  units?: MeshUnits
  /** The file's coordinates into the scan's frame. */
  pose: RigidJson
  fit?: BesideFit
  /** Where the scan stood and how it was scaled under `fit`: a build from
   *  before this part keeps it as it is while the scan moves on. */
  fittedAt?: ScanAt
  shown: boolean
}

interface ScanAt {
  alignment: RigidJson | null
  scale: number
}

const malformed = (what: string): never => {
  throw new Error(`Malformed project: beside.${what}.`)
}

const numbers = (value: unknown, count: number): boolean => Array.isArray(value) && value.length === count && value.every((v) => typeof v === 'number' && Number.isFinite(v))

function checked(value: unknown, members: ReadonlyMap<string, Uint8Array>): BesidePart {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) malformed('reference')
  const p = value as BesidePart
  if (typeof p.fileName !== 'string' || p.fileName === '') malformed('fileName')
  if (typeof p.member !== 'string' || !isMemberName(p.member)) malformed('member')
  if (!members.has(p.member)) throw new Error(`Project is missing ${p.member}.`)
  if (p.units !== undefined && !meshUnitsOf(p.units)) malformed('units')
  if (typeof p.pose !== 'object' || p.pose === null || !numbers(p.pose.r, 9) || !numbers(p.pose.t, 3)) malformed('pose')
  const f = p.fit
  if (f !== undefined && (typeof f !== 'object' || f === null || !['auto', 'points', 'local'].includes(f.source) || !numbers([f.rms, f.matched, f.sampled, f.iterations], 4))) malformed('fit')
  if (typeof p.shown !== 'boolean') malformed('shown')
  return p
}

const scanAt = (): ScanAt => {
  const { appliedAlignment, scanScale } = useStore.getState()
  return { alignment: appliedAlignment ? rigidToJson(appliedAlignment) : null, scale: scanScale?.factor ?? 1 }
}

/** Whether the project's scan is where it was fitted. */
const fitStands = (at: ScanAt | undefined, scan: ScanPart | null): boolean =>
  !at || (scan !== null && JSON.stringify(at.alignment) === JSON.stringify(scan.appliedAlignment) && at.scale === (scan.scaled?.factor ?? 1))

/** The section, put in place through `open` — the file read again, standing
 *  as it was saved — and `clear`, for a project without one. */
export function besideSection({ open, clear }: {
  open: (file: File, units: MeshUnits, kept: Pick<BesideReference, 'pose' | 'fit'> & { shown: boolean }) => Promise<void>
  clear: () => void
}): ProjectSection<BesidePart> {
  return {
    key: 'beside',
    collect: ({ addFile }) => {
      const { beside, shown } = useBeside.getState()
      if (!beside || !addFile) return undefined
      const member = memberName(BESIDE_STEM, beside.source.name)
      addFile(member, beside.source.file)
      return {
        fileName: beside.source.name,
        member,
        ...(beside.source.units && beside.source.units !== 'mm' ? { units: beside.source.units } : {}),
        pose: rigidToJson(beside.pose),
        ...(beside.fit ? { fit: beside.fit, fittedAt: scanAt() } : {}),
        shown,
      }
    },
    members: (value) => [value.member],
    prepare: (value, { members }) => {
      if (value !== undefined) checked(value, members)
      return clear
    },
    restore: async (value, { manifest, members }) => {
      const file = new File([members.get(value.member) as BlobPart], value.fileName)
      await open(file, meshUnitsOf(value.units) ?? 'mm', { pose: rigidFromJson(value.pose), fit: value.fit && fitStands(value.fittedAt, manifest.scan) ? value.fit : null, shown: value.shown })
    },
    watch: (changed) => useBeside.subscribe((s, was) => {
      if (s.beside !== was.beside || s.shown !== was.shown) changed()
    }),
  }
}
