// SPDX-License-Identifier: AGPL-3.0-only
// The lines read off a region of the scan — the axis it is turned about, the
// way it is pulled — kept in step with it. The open draft's is looked for
// the moment it has a surface to look on; one that stands is looked for
// again whenever a surface it was read off is fitted anew, and everything
// built on it follows. An alignment, or another size of the scan, needs no
// new look: the line moves with the part (transformSource, scaleSource).

import type { RefObject } from 'react'
import { creationMethod, filledRefs, holdsSurface, refDirection } from '../core/elements/construct'
import { FOUND_DIR, FOUND_METHODS, foundParams } from '../core/elements/found'
import type { ElementSource, Vec3 } from '../core/types'
import type { MeshWorkerClient } from '../core/workerClient'
import { msg, wordsOf } from '../i18n'
import { historyAmend } from '../state/historyStore'
import { useStore } from '../state/store'
import { surfaceVertices } from './surfaces'

/** The scan vertices under these elements and under the marking, each once;
 *  `gone` where one of the elements holds no surface any more, `wait` where
 *  its surface is still being read. */
function regionUnder(refs: readonly number[], marked: Uint32Array | undefined): Uint32Array | 'gone' | 'wait' {
  const elements = useStore.getState().elements
  const all = new Set<number>(marked)
  let wait = false
  for (const id of refs) {
    const el = elements.find((e) => e.id === id)
    if (!el || !holdsSurface(el)) return 'gone'
    const vertices = surfaceVertices(id)
    if (!vertices) wait = true
    else for (const v of vertices) all.add(v)
  }
  return wait ? 'wait' : Uint32Array.from(all)
}

/** Where to start from: the axes and the facings of the elements themselves. */
function startsFrom(refs: readonly number[]): Vec3[] {
  const elements = useStore.getState().elements
  return refs.flatMap((id) => {
    const fit = elements.find((e) => e.id === id)?.fit
    const dir = fit && refDirection(fit)
    return dir ? [dir] : []
  })
}

type Constructed = Extract<ElementSource, { type: 'constructed' }>
const isFound = (s: ElementSource): s is Constructed => s.type === 'constructed' && s.method in FOUND_METHODS

const recipes = (ids: readonly number[]) => ids.map((id) => useStore.getState().elements.find((e) => e.id === id)?.source)

/** The scan moved while the worker looked: how often it is asked again. */
const TRIES = 3

export function foundLines(clientRef: RefObject<MeshWorkerClient | null>) {
  let looked = 0

  /** The open draft's line, looked for under what it names now. */
  const findDraftLine = async (): Promise<void> => {
    const s = useStore.getState()
    const d = s.draft
    if (!d) return
    const refs = filledRefs(creationMethod(d.kind, d.method), d)
    if (!refs) return
    const mine = ++looked
    const still = () => {
      const now = useStore.getState().draft
      return mine === looked && now?.method === d.method && now.status === 'fitting'
    }
    s.setDraftWorking(msg('status.found.looking'))
    const region = regionUnder(refs, d.selection)
    if (typeof region === 'string') {
      useStore.getState().setDraftParams(foundParams({ why: 'surface' }))
      return
    }
    try {
      const found = await clientRef.current!.regionLine(FOUND_METHODS[d.method], region, startsFrom(refs))
      if (still()) useStore.getState().setDraftParams(foundParams(found))
    } catch (e) {
      if (still()) useStore.getState().failDraft(wordsOf(e))
    }
  }

  /** The number of the latest look for each element's line: an answer that
   *  another has overtaken is let go. */
  const latest = new Map<number, number>()
  let asked = 0

  const lookAgain = async (id: number): Promise<number[] | null> => {
    const mine = ++asked
    latest.set(id, mine)
    for (let i = 0; i < TRIES; i++) {
      const { elements, appliedAlignment } = useStore.getState()
      const source = elements.find((e) => e.id === id)?.source
      if (!source || !isFound(source)) return null
      const madeFrom = recipes([id, ...source.refs])
      const region = regionUnder(source.refs, source.selection)
      if (region === 'wait') return null
      if (region === 'gone') return foundParams({ why: 'surface' })
      const scan = clientRef.current!.scanVersion
      // Pointing as it did, so that nothing built on it turns round.
      const like = source.params[0] > 0 ? (source.params.slice(FOUND_DIR, FOUND_DIR + 3) as Vec3) : null
      const found = await clientRef.current!.regionLine(FOUND_METHODS[source.method], region, startsFrom(source.refs), like)
      if (latest.get(id) !== mine || scan !== clientRef.current!.scanVersion) return null
      if (appliedAlignment !== useStore.getState().appliedAlignment) continue
      // A step back while the worker looked put another surface there: the
      // line went back with it.
      const now = recipes([id, ...source.refs])
      return now.every((recipe, k) => recipe === madeFrom[k]) ? foundParams(found) : null
    }
    return null
  }

  /** Every line read off this element's surface looked for again — or, for
   *  'marked', every one read off a marking of its own. Resolves once they
   *  and what stands on them have moved. */
  const findAgain = async (after: number | 'marked'): Promise<void> => {
    const ids = useStore
      .getState()
      .elements.filter((e) => isFound(e.source) && (after === 'marked' ? e.source.selection !== undefined : e.source.refs.includes(after)))
      .map((e) => e.id)
    if (ids.length === 0) return
    try {
      const found = new Map<number, number[]>()
      await Promise.all(ids.map(async (id) => {
        const params = await lookAgain(id)
        if (params) found.set(id, params)
      }))
      if (found.size > 0) historyAmend(() => useStore.getState().setFound(found))
    } catch (e) {
      useStore.getState().setError(wordsOf(e))
    }
  }

  return { findDraftLine, findAgain }
}
