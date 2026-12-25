// SPDX-License-Identifier: AGPL-3.0-only
// The reference beside the part, for the deviation.* commands: a second
// nominal file opened next to the reference, whose comparison it leaves
// alone, the scan fitted onto it, and the scan or the part read against it.
// deviation.open_reference, align and measure come here where they are told
// `beside`; the workspace's own verbs are app/besideWorkspace.

import type { MeshUnits } from '../../core/meshUnits'
import { english, wordsOf } from '../../i18n'
import { useBeside, type BesideOf } from '../../state/besideStore'
import { usePrefs } from '../../state/prefsStore'
import { useStore } from '../../state/store'
import { commandHost, sceneOf } from '../host'
import { requireScan, measuredElement, type ElementRef } from '../refs'
import { obj } from '../schema'
import { describeBeside, describeColormap, describeDeviation, rigidJson } from '../state'
import { CommandError, type Command } from '../types'
import { carriedOut, requireCarried } from './carry'
import { fileOf, lastError, nextFrame, requireMeasureFree, showWorkspace } from './common'

const beside = () => commandHost().session.beside

function requireBeside(): void {
  if (!useBeside.getState().beside) {
    throw new CommandError('invalid_state', 'No reference beside the part is open — open one with deviation.open_reference { beside: true }.')
  }
}

/** Why a verb of the workspace refused, as a command says it. */
async function saying<T>(job: () => Promise<T>): Promise<T> {
  try {
    return await job()
  } catch (e) {
    throw e instanceof CommandError ? e : new CommandError('failed', english(wordsOf(e)))
  }
}

export async function openBeside(data: Uint8Array, name: string, units: MeshUnits | undefined) {
  const { clientRef } = commandHost().session
  showWorkspace('deviation')
  const before = clientRef.current!.besideVersion
  await beside().open(fileOf(data, name), units ?? 'mm', 'Agent: open the reference beside the part')
  if (clientRef.current!.besideVersion === before) throw new CommandError('failed', lastError(`${name} could not be opened.`))
  return { beside: describeBeside(), status: english(useStore.getState().statusText) }
}

export interface AlignOntoBeside {
  mode: 'auto' | 'points' | 'local' | 'placed'
  pairs?: { scan: [number, number, number]; reference: [number, number, number] }[]
  vertices?: number[]
  elements?: ElementRef[]
  searchDistance?: number
  carry?: boolean
}

export async function alignOntoBeside({ mode, pairs, vertices, elements, searchDistance, carry }: AlignOntoBeside) {
  requireScan()
  requireBeside()
  if (mode === 'placed') throw new CommandError('invalid_input', 'placed runs no fit, and the reference beside the part is read where it stands already — deviation.measure { against: "beside" }.')
  if (mode === 'points' && !pairs) throw new CommandError('invalid_input', 'points needs pairs.')
  let marked: Uint32Array | undefined
  if (mode === 'local') {
    if ((vertices === undefined) === (elements === undefined)) throw new CommandError('invalid_input', 'local needs vertices or elements — the surface to refine on.')
    const count = useStore.getState().vertexCount
    if (vertices?.some((v) => v >= count)) throw new CommandError('invalid_input', `The scan has ${count} vertices.`)
    if (vertices) marked = Uint32Array.from(vertices)
    else {
      const { parts, refused } = commandHost().session.deviation.surfaceOfElements(elements!.map((e) => measuredElement(e).id))
      if (refused) throw new CommandError('invalid_input', english(refused))
      marked = Uint32Array.from(new Set(parts.flatMap((p) => Array.from(p.vertices))))
    }
  }
  requireMeasureFree()
  requireCarried(carry)
  showWorkspace('deviation')
  const move = await saying(() => beside().align({
    mode,
    pairs: pairs?.map((p) => ({ scan: p.scan, nominal: p.reference })),
    vertices: marked,
    searchDistance,
    carry,
  }))
  return {
    applied: rigidJson(move),
    appliedAlignment: rigidJson(useStore.getState().appliedAlignment),
    ...carriedOut(carry),
    beside: describeBeside(),
    deviation: describeDeviation(),
    status: english(useStore.getState().statusText),
  }
}

export async function measureAgainstBeside({ of = 'scan', show }: { of?: BesideOf; show?: boolean }) {
  requireBeside()
  if (of === 'scan') requireScan()
  // The colours put away is all that is asked: nothing is read for it.
  if (show === false) {
    useBeside.getState().setPainted(null)
    return { beside: describeBeside() }
  }
  const map = await saying(() => beside().measure(of))
  if (!map) throw new CommandError('failed', 'The scan, the part or the reference beside it changed while it was read — measure again.')
  if (show) {
    showWorkspace('deviation')
    useBeside.getState().setPainted(of)
    await nextFrame(sceneOf())
  }
  const read = beside().figures(of)
  if (!read) throw new CommandError('failed', 'The scan, the part or the reference beside it changed while it was read — measure again.')
  return {
    of,
    against: useBeside.getState().beside!.source.name,
    ...read,
    ...(show ? { map: { on: of, colormap: describeColormap(usePrefs.getState().colormap, read.range.high, read.range.low) } } : {}),
    beside: describeBeside(),
  }
}

export const removeBeside: Command = {
  name: 'remove_beside',
  title: 'Take the reference beside the part away',
  description:
    'Close the reference opened beside the part (deviation.open_reference { beside: true }) with its readings. The scan stays where it is aligned, and the reference part and its comparison as they are. Refused with none open. Returns the deviation state. One undo step.',
  input: obj({}),
  label: () => 'remove the reference beside the part',
  run: async () => {
    requireBeside()
    await saying(() => beside().remove())
    return { deviation: describeDeviation(), status: english(useStore.getState().statusText) }
  },
}
