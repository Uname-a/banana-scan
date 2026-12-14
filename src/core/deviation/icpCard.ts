// SPDX-License-Identifier: AGPL-3.0-only
// The alignment's closest-point passes with the graphics card finding each
// sample's nearest reference face (gpuNearest.ts, the deviation map's own
// search), and the pair read off that face here in doubles by pairRange. Most
// of an automatic fit is its screening: every start pose given a few passes,
// many of them far from the part, where the CPU tree opens most of its nodes
// for each sample and the card walks them all at once. Where the card is not
// there or fails, a pass goes to the helpers (icpPool.ts) or is paired here, as
// before; which ran is kept for the fit to say.

import { nearestFacesOnCard } from './gpuNearest'
import { newPairArrays, pairRange, type PairingSession, type ScanSamples } from './icp'
import type { ClosablePool } from './icpPool'
import type { NominalSurface } from './surface'
import type { SearchFound } from '../workerProtocol'

/** Fewer samples than this are paired here sooner than a pass can go to the
 *  card and back. */
export const CARD_MIN_SAMPLES = 500

export interface CardPool extends ClosablePool {
  /** The search the last pass found its faces by: the card, or the
   *  processor and why; null before any pass went to it. */
  search(): SearchFound | null
}

/** Passes for `surface` to the card, and to `helpers` where the card is not there. */
export function icpCardPool(surface: NominalSurface, helpers: ClosablePool | null): CardPool {
  let lost: string | null = null
  let found: SearchFound | null = null
  const sessions = new Map<ScanSamples, PairingSession | null>()
  return {
    close: () => helpers?.close(),
    search: () => found,
    session(samples) {
      if (sessions.has(samples)) return sessions.get(samples)!
      const helper = helpers?.session(samples) ?? null
      if (samples.count < CARD_MIN_SAMPLES) {
        sessions.set(samples, helper)
        return helper
      }
      // The samples were read off the scan's single floats, so they go to the
      // card without loss.
      const points = Float32Array.from(samples.xyz)
      const session: PairingSession = {
        arrays: helper?.arrays ?? newPairArrays(samples.count),
        complete: false,
        ready: () => lost === null || (helper?.ready() ?? false),
        async pair(transform, params) {
          session.complete = false
          if (lost === null) {
            const got = await nearestFacesOnCard(surface, points, transform)
            if (got.faces) {
              found = { on: 'card', adapter: got.adapter }
              pairRange(surface, samples, transform, params, session.arrays, 0, samples.count, got.faces)
              session.complete = true
              return
            }
            lost = got.why
            found = { on: 'processor', why: got.why }
          }
          if (helper?.ready()) {
            await helper.pair(transform, params)
            session.complete = helper.complete
          }
        },
      }
      sessions.set(samples, session)
      return session
    },
  }
}
