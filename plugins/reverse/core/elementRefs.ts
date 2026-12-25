// SPDX-License-Identifier: AGPL-3.0-only
// Which measured elements a feature stands on: the axis a revolve or a
// pattern turns about, a hole's, the plane a sketch, a cut or a mirror is
// on, the element a body is taken from or a sketch wraps onto. A build reads
// them as they are then, so one refitted since is the feature built again.

import type { Feature } from './features'

export function elementsNamed(feature: Feature): number[] {
  const ids = new Set<number>()
  const look = (value: unknown): void => {
    if (typeof value !== 'object' || value === null || ArrayBuffer.isView(value)) return
    if (Array.isArray(value)) {
      // Points, region vertices: numbers by the thousand, and no reference.
      if (typeof value[0] === 'object') value.forEach(look)
      return
    }
    const { kind, id } = value as { kind?: unknown; id?: unknown }
    if ((kind === 'element' || kind === 'plane') && typeof id === 'number') ids.add(id)
    Object.values(value).forEach(look)
  }
  Object.values(feature).forEach(look)
  if (feature.kind === 'extract' && feature.element !== undefined) ids.add(feature.element)
  if (feature.kind === 'wrap' && !feature.region) ids.add(feature.surface)
  return [...ids]
}
