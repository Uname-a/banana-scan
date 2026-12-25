// SPDX-License-Identifier: AGPL-3.0-only
// The two finders by one name, as the worker is asked for them.

import type { MeshGraph, Vec3 } from '../types'
import { pulledWay, type PulledWay } from './pulledRegion'
import { turnedAxis, type NoFinding, type TurnedAxis } from './turnedRegion'

export type FindingKind = 'turned' | 'pulled'
export type FoundLine = TurnedAxis | PulledWay

export function regionLine(kind: FindingKind, g: MeshGraph, vertices: Uint32Array, starts?: readonly Vec3[], like?: Vec3 | null): FoundLine | { why: NoFinding } {
  return (kind === 'turned' ? turnedAxis : pulledWay)(g, vertices, starts, like)
}
