// SPDX-License-Identifier: AGPL-3.0-only
// Which measured elements a feature stands on: the axis a revolve or a
// pattern turns about, a hole's, the plane a cut or a mirror is on, the element a body is taken from or a sketch wraps onto, the one a
// fitted surface is held to. A build reads
// them as they are then, so one refitted since is the feature built again.

import { guessUnder } from '../../../src/core/elements/found'
import type { ElementSource } from '../../../src/core/types'
import type { FeatureResult } from './buildTypes'
import { ELEMENT_REF, type Feature } from './features'

/** `relations`: what a fitted surface was held to when it was last built. */
export function elementsNamed(feature: Feature, relations: readonly { ref: string }[] = []): number[] {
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
  // A sketch keeps its plane as it was when it was drawn (SketchFeature.frame).
  if (feature.kind !== 'sketch') Object.values(feature).forEach(look)
  if (feature.kind === 'extract' && feature.element !== undefined) ids.add(feature.element)
  if (feature.kind === 'wrap' && !feature.region) ids.add(feature.surface)
  if (feature.kind === 'surface') {
    // Held to one by name, or to the nearest it was found square to.
    const held = feature.constrain?.mode === 'force' ? [feature.constrain] : relations
    for (const { ref } of held) if (ref.startsWith(ELEMENT_REF)) ids.add(Number(ref.slice(ELEMENT_REF.length)))
  }
  return [...ids]
}

/** A build's results with what stands on a line that is only a guess saying
 *  so: the body looks as sure as any other. */
export function withGuessesSaid(results: readonly FeatureResult[], features: readonly Feature[], elements: readonly { id: number; name: string; source: ElementSource }[]): FeatureResult[] {
  return results.map((r) => {
    const feature = r.status === 'ok' && features.find((f) => f.id === r.id)
    if (!feature) return r
    const names = new Set(elementsNamed(feature, r.surface?.relations).flatMap((id) => guessUnder(id, elements)?.name ?? []))
    if (names.size === 0) return r
    const said = `It stands on ${[...names].join(' and ')}, which the scan tells so weakly that it is a guess: check the line in Measure before the part is made to it.`
    return { ...r, warning: r.warning ? `${r.warning} ${said}` : said }
  })
}
