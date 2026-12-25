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

export const sweepSkinFields = (f: SweepSkinFields): SweepSkinFields => ({
  ...(f.sections?.length ? { sections: [...f.sections] } : {}),
  ...guided(f),
  ...(f.stand && f.stand !== 'square' ? { stand: f.stand } : {}),
  ...(f.twistDeg ? { twistDeg: f.twistDeg } : {}),
})
