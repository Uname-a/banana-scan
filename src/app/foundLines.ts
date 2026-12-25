// SPDX-License-Identifier: AGPL-3.0-only
// The lines read off a region of the scan — the axis it is turned about, the
// way it is pulled — kept in step with it. The open draft's is looked for
// the moment it has a surface to look on; one that stands is looked for
// again whenever a surface it was read off is fitted anew, and everything
// built on it follows. An alignment, or another size of the scan, needs no
// new look: the line moves with the part (transformSource, scaleSource).
//
// The worker takes its time, and the session goes on meanwhile. So an answer
// is told by what it was asked of — the line's recipe, its surfaces', the
// file of the scan — and goes into every state that is still true of, on
// screen or in the undo history, in the pose and at the size that state has.

import type { RefObject } from 'react'
import { identityRigid, rigidCompose, rigidInvert, type Rigid } from '../core/deviation/rigid'
import { creationMethod, filledRefs, holdsSurface, refDirection } from '../core/elements/construct'
import { FOUND_DIR, FOUND_METHODS, foundParams } from '../core/elements/found'
import { scaleSource } from '../core/scanScale'
import type { ElementSource, Vec3 } from '../core/types'
import type { MeshWorkerClient } from '../core/workerClient'
import { msg, wordsOf } from '../i18n'
import { transformSource, type Element } from '../state/elementModel'
import { historyMend, historyScanFile, historySettled, historyStep, historyTaking, useHistory } from '../state/historyStore'
import { sourceRoot } from '../state/sourceRoot'
import { useStore, withFound } from '../state/store'
import { surfaceVertices } from './surfaces'

/** The scan vertices under these elements and under the marking, each once;
 *  `gone` where one of the elements holds no surface any more, `wait` where
 *  its surface is just being read. */
function regionUnder(refs: readonly number[], marked: Uint32Array | undefined, reading: ReadonlyMap<number, number>): Uint32Array | 'gone' | 'wait' {
  const elements = useStore.getState().elements
  const all = new Set<number>(marked)
  let wait = false
  for (const id of refs) {
    const el = elements.find((e) => e.id === id)
    if (!el || !holdsSurface(el)) return 'gone'
    const vertices = surfaceVertices(id)
    if (vertices) for (const v of vertices) all.add(v)
    else if (reading.has(id)) wait = true
    else return 'gone'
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

/** The recipes a line stands on, its own first: known by what they were
 *  before the part was moved or scaled (state/sourceRoot). */
const standsOn = (elements: readonly Element[], line: { id: number; source: Constructed }): (ElementSource | undefined)[] =>
  [line.id, ...line.source.refs].map((id) => {
    const source = elements.find((e) => e.id === id)?.source
    return source && sourceRoot(source)
  })

/** How the part lay, and at what size, when something was read off it. */
interface Lay {
  appliedAlignment: Rigid | null
  scanScale: { factor: number } | null
}

/** A line's recipe as found on the part laid one way, for it laid another. */
function relaid(source: Constructed, from: Lay, to: Lay): ElementSource {
  const size = (to.scanScale?.factor ?? 1) / (from.scanScale?.factor ?? 1)
  if (source.params[0] <= 0 || (from.appliedAlignment === to.appliedAlignment && size === 1)) return source
  if (size === 1) return transformSource(source, rigidCompose(to.appliedAlignment ?? identityRigid(), rigidInvert(from.appliedAlignment ?? identityRigid())))
  const bare = scaleSource(transformSource(source, rigidInvert(from.appliedAlignment ?? identityRigid())), size)
  return to.appliedAlignment ? transformSource(bare, to.appliedAlignment) : bare
}

/** What the worker said of one line, and of what. */
interface Answer {
  id: number
  on: (ElementSource | undefined)[]
  scanFile: unknown
  lay: Lay
  params: number[]
}

type State = Lay & Pick<ReturnType<typeof useStore.getState>, 'elements' | 'sections'>

/** The answers written into a state of the elements wherever they are true
 *  of it. A recipe or a list that several states share stays shared. */
function answered(answers: readonly Answer[]) {
  const sources = new Map<ElementSource, ElementSource>()
  const lists = new Map<Element[], Element[]>()
  return <T extends State>(state: T, scanFile: unknown): T => {
    const found = new Map<number, ElementSource>()
    for (const a of answers) {
      const line = state.elements.find((e) => e.id === a.id)
      if (!line || a.scanFile !== scanFile || !isFound(line.source)) continue
      const on = standsOn(state.elements, { id: a.id, source: line.source })
      if (on.length !== a.on.length || on.some((s, i) => s !== a.on[i])) continue
      if (!sources.has(line.source)) sources.set(line.source, relaid({ ...line.source, params: a.params }, a.lay, state))
      found.set(a.id, sources.get(line.source)!)
    }
    if (found.size === 0) return state
    if (!lists.has(state.elements)) lists.set(state.elements, withFound({ elements: state.elements, sections: state.sections, modelSize: useStore.getState().modelSize }, found))
    return { ...state, elements: lists.get(state.elements)! }
  }
}

export function foundLines(clientRef: RefObject<MeshWorkerClient | null>) {
  /** The elements whose surfaces are being read, and by how many. */
  const reading = new Map<number, number>()
  /** The lines whose look waits for such a surface; the draft's too. */
  const waiting = new Set<number>()
  let draftWaits = false
  /** The looks not yet answered. */
  const open = new Set<Promise<void>>()
  let looked = 0

  const unfoundDraft = () => {
    const d = useStore.getState().draft
    if (d && d.method in FOUND_METHODS) useStore.getState().setDraftParams(d.params.map(() => NaN))
  }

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
    const region = regionUnder(refs, d.selection, reading)
    draftWaits = region === 'wait'
    if (region === 'wait') return
    if (region === 'gone') {
      useStore.getState().setDraftParams(foundParams({ why: 'surface' }))
      return
    }
    const [scan, lay] = [clientRef.current!.scanVersion, s.appliedAlignment]
    try {
      const found = await clientRef.current!.regionLine(FOUND_METHODS[d.method], region, startsFrom(refs))
      if (!still()) return
      // The part moved, or is another, since it was asked: asked again.
      if (scan !== clientRef.current!.scanVersion || lay !== useStore.getState().appliedAlignment) unfoundDraft()
      else useStore.getState().setDraftParams(foundParams(found))
    } catch (e) {
      if (still()) useStore.getState().failDraft(wordsOf(e))
    }
  }

  /** One line looked for again; null where there is nothing to say yet. */
  const lookAgain = async (id: number): Promise<Answer | null> => {
    // Between the scan moving in the worker and the elements moving here,
    // neither pose is the other's.
    while (useHistory.getState().restoring || clientRef.current!.moving > 0) await new Promise((r) => setTimeout(r, 10))
    const { elements, appliedAlignment, scanScale } = useStore.getState()
    const source = elements.find((e) => e.id === id)?.source
    if (!source || !isFound(source)) return null
    const about = { id, on: standsOn(elements, { id, source }), scanFile: historyScanFile(), lay: { appliedAlignment, scanScale } }
    const region = regionUnder(source.refs, source.selection, reading)
    if (region === 'wait') {
      waiting.add(id)
      return null
    }
    waiting.delete(id)
    if (region === 'gone') return { ...about, params: foundParams({ why: 'surface' }) }
    // Pointing as it did, so that nothing built on it turns round.
    const like = source.params[0] > 0 ? (source.params.slice(FOUND_DIR, FOUND_DIR + 3) as Vec3) : null
    return { ...about, params: foundParams(await clientRef.current!.regionLine(FOUND_METHODS[source.method], region, startsFrom(source.refs), like)) }
  }

  const lookAll = async (ids: readonly number[]): Promise<void> => {
    const step = historyStep()
    try {
      const answers = (await Promise.all(ids.map(lookAgain))).filter((a) => a !== null)
      if (answers.length === 0) return
      const write = answered(answers)
      if (step !== null && step === historyStep()) {
        // Within the step that asked, which has it with the rest it does.
        const now = useStore.getState()
        const next = write(now, historyScanFile())
        if (next !== now) useStore.setState({ elements: next.elements })
      } else {
        while (historyTaking()) await historySettled()
        historyMend(write)
      }
      // A box open on one of them still holds what it was.
      const editId = useStore.getState().draft?.editId
      if (editId !== undefined && ids.includes(editId)) unfoundDraft()
    } catch (e) {
      // A worker let go with the scan it held says nothing of this one.
      if (ids.some((id) => useStore.getState().elements.some((el) => el.id === id && isFound(el.source)))) useStore.getState().setError(wordsOf(e))
    }
  }

  const look = (which: (el: Element & { source: Constructed }) => boolean): Promise<void> => {
    const ids = useStore
      .getState()
      .elements.filter((e): e is Element & { source: Constructed } => isFound(e.source))
      .filter(which)
      .map((e) => e.id)
    if (ids.length === 0) return Promise.resolve()
    const job: Promise<void> = lookAll(ids).finally(() => open.delete(job))
    open.add(job)
    return job
  }

  /** Every line read off this element's surface looked for again — or, for
   *  'marked', every one read off a marking of its own. Resolves once they
   *  and what stands on them have moved. */
  const findAgain = (after: number | 'marked'): Promise<void> =>
    look((e) => (after === 'marked' ? e.source.selection !== undefined : e.source.refs.includes(after)))

  /** An element's surface is about to be read. */
  const surfaceAsked = (id: number): void => {
    reading.set(id, (reading.get(id) ?? 0) + 1)
  }
  /** It was, or could not be: what waited for it is looked for, and where it
   *  is another surface now (`anew`) everything read off it. */
  const surfaceRead = async (id: number, anew: boolean): Promise<void> => {
    const left = reading.get(id)! - 1
    if (left > 0) reading.set(id, left)
    else reading.delete(id)
    if (draftWaits) {
      draftWaits = false
      unfoundDraft()
    }
    await look((e) => e.source.refs.includes(id) && (anew || waiting.has(e.id)))
  }

  /** Resolves once every line stands where it was last found. */
  const settled = async (): Promise<void> => {
    while (open.size > 0) await Promise.all(open)
  }

  /** Whether one is being looked for again, and may not lie where it stands. */
  const looking = (): boolean => open.size > 0

  return { findDraftLine, findAgain, surfaceAsked, surfaceRead, settled, looking }
}
