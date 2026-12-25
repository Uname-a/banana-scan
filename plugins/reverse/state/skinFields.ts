// SPDX-License-Identifier: AGPL-3.0-only
// The fields of a loft and a sweep that make their skin the app's own
// (LoftFeature, SweepFeature), carried between a feature and its box — left
// out where they say nothing, so that a plain one stays as it was saved.

import type { LoftFeature, SweepFeature } from '../core/features'

export type LoftSkinFields = Pick<LoftFeature, 'guides' | 'stretch' | 'start' | 'end' | 'closed' | 'even'>
export type SweepSkinFields = Pick<SweepFeature, 'sections' | 'guides' | 'stretch' | 'stand' | 'twistDeg'>

const guided = (f: { guides?: number[]; stretch?: 'both' | 'along' }) => (f.guides?.length ? { guides: [...f.guides], ...(f.stretch ? { stretch: f.stretch } : {}) } : {})

export const loftSkinFields = (f: LoftSkinFields): LoftSkinFields => ({
  ...guided(f),
  ...(f.start ? { start: { ...f.start } } : {}),
  ...(f.end ? { end: { ...f.end } } : {}),
  ...(f.closed ? { closed: true } : {}),
  ...(f.even ? { even: true } : {}),
})

/** A change of a sweep's or a loft's box, and with it what the change takes
 *  out of its sections and guides: a sketch or a curve that is now its
 *  profile, its path or one of its sketches — or, for a guide, one of its
 *  sections — is no longer on offer there, and left in the list it would be
 *  out of sight and the feature refused for it. */
export function takenOut<P extends object>(d: { profile?: number | null; path?: number | null; sketches?: readonly number[]; sections?: number[]; guides?: number[] }, patch: P): P & { sections?: number[]; guides?: number[] } {
  const next = { ...d, ...patch } as typeof d
  const of = [next.profile, next.path, ...(next.sketches ?? [])]
  const rest = (ids: number[] | undefined, taken: readonly unknown[]) => {
    const left = ids?.filter((id) => !taken.includes(id))
    return left && left.length < ids!.length ? { ids: left.length > 0 ? left : undefined } : null
  }
  const sections = rest(next.sections, of)
  const guides = rest(next.guides, [...of, ...((sections ? sections.ids : next.sections) ?? [])])
  return { ...patch, ...(sections ? { sections: sections.ids } : {}), ...(guides ? { guides: guides.ids } : {}) }
}

export const sweepSkinFields = (f: SweepSkinFields): SweepSkinFields => ({
  ...(f.sections?.length ? { sections: [...f.sections] } : {}),
  ...guided(f),
  ...(f.stand && f.stand !== 'square' ? { stand: f.stand } : {}),
  ...(f.twistDeg ? { twistDeg: f.twistDeg } : {}),
})
