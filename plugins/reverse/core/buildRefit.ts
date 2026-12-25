// SPDX-License-Identifier: AGPL-3.0-only
// What the builder plays an Untrim and a Refit body by: the picks found on
// the body as it stands, the kernel asked, and what it answers worded for the
// feature's row and for the agent.

import type { NominalSurface } from '../../../src/core/deviation/surface'
import type { Body, BodyStep } from './buildTypes'
import type { FaceRef } from './features'
import type { ReKernel, Shape, Tracked } from './kernel'
import { mmWords } from './kernelSew'
import type { Untrimmed } from './kernelUntrim'
import { REFIT_COVER_PCT, REFIT_TOLERANCE, type RefitFaceReport, type RefitHold, type RefitReport } from './refitBody'
import type { FaceFingerprint } from './topo'
import { describeFace } from './topo'

type Found = { hashes: number[] } | { lost: string }

/** What an Untrim's surface is, for its result. */
export type UntrimSaid = Omit<Untrimmed, 'shape'>

export function untrimmed(kernel: ReKernel, body: Body, step: Extract<BodyStep, { kind: 'untrim' }>, face: Found, edges: Found): { shape: Shape; said: UntrimSaid } {
  if ('lost' in face) throw new Error(`The face this untrims is gone (was: ${face.lost}).`)
  if (face.hashes.length > 1) throw new Error(`An untrim takes one face, and ${face.hashes.length} are picked — give each an untrim of its own.`)
  if ('lost' in edges) throw new Error(`A boundary this takes off is gone (was: ${edges.lost}).`)
  const { shape, ...said } = kernel.untrimFace(body.shape, face.hashes[0], edges.hashes, step.by ?? null)
  return { shape, said }
}

/** A Refit body's answer: each face by the words it goes by on the body as
 *  it came, and the relations between them by their places in the list. */
export interface RefitSaid {
  faces: (Omit<RefitFaceReport, 'hash' | 'from'> & { face: string })[]
  relations: RefitReport['relations']
}

/** At most this many faces that stayed are named in the row's warning. */
const NAMED = 6

export function refitted(
  kernel: ReKernel,
  body: Body,
  step: Extract<BodyStep, { kind: 'refitBody' }>,
  scan: NominalSurface | null,
  prints: ReadonlyMap<number, FaceFingerprint>,
  find: (faces: readonly FaceRef[]) => Found,
  without: (shape: Shape, faces: readonly number[]) => Tracked,
): Tracked & { refit: RefitSaid; warning: string | null } {
  if (!scan) throw new Error('There is no scan here to move the faces onto — open the scan the body is of, aligned with it.')
  const holds = new Map<number, RefitHold>()
  for (const h of step.holds ?? []) {
    const found = find(h.faces)
    if ('lost' in found) throw new Error(`A face this holds ${h.hold === 'left' ? 'where it is' : h.hold === 'loose' ? 'loosely' : 'tightly'} is gone (was: ${found.lost}).`)
    for (const f of found.hashes) holds.set(f, h.hold)
  }
  const named = (h: number) => (prints.has(h) ? describeFace(prints.get(h)!) : 'a face')
  const made = kernel.refitTracked(body.shape, {
    holds,
    rest: step.hold,
    tolerance: { mm: step.tolerance ?? REFIT_TOLERANCE.mm, deg: step.toleranceDeg ?? REFIT_TOLERANCE.deg },
    ...(step.reach !== undefined ? { reach: step.reach } : {}),
    coverPct: step.minCover ?? REFIT_COVER_PCT,
    scan,
    without,
    named,
  })
  const { faces, relations } = made.report
  const said = faces.map(({ hash: _hash, from, ...f }) => {
    void _hash
    return { face: from.length > 0 ? named(from[0]) : 'a face', from, ...f }
  })
  // Those that stayed though asked to move, by why.
  const stayed = said.filter((f) => !f.moved && f.hold !== 'left' && f.hold !== 'round' && f.why)
  const kept = said.filter((f) => f.moved && f.why)
  const list = (of: typeof said) => `${of.slice(0, NAMED).map((f) => `${f.face} — ${f.why}`).join('; ')}${of.length > NAMED ? `; and ${of.length - NAMED} more` : ''}`
  const words = [
    ...(stayed.length > 0 ? [`${stayed.length === 1 ? 'A face stays' : `${stayed.length} faces stay`} where ${stayed.length === 1 ? 'it was' : 'they were'}: ${list(stayed)}.`] : []),
    ...(kept.length > 0 ? [`Moved, but not in all: ${list(kept)}.`] : []),
  ]
  const refit: RefitSaid = { faces: said.map(({ from: _from, ...f }) => (void _from, f)), relations }
  return { shape: made.shape, history: made.history, note: refitWords(refit), refit, warning: words.length > 0 ? words.join(' ') : null }
}

/** A Refit body in one line, under its row. */
function refitWords(r: RefitSaid): string {
  const moved = r.faces.filter((f) => f.moved && f.hold !== 'round')
  const rounds = r.faces.filter((f) => f.hold === 'round').length
  const own = r.faces.length - rounds
  const most = moved.reduce((m, f) => Math.max(m, f.shift), 0)
  const turn = moved.reduce((m, f) => Math.max(m, f.turn), 0)
  const kept = r.relations.filter((x) => x.kept).length
  const gone = r.relations.length - kept
  return `${moved.length} of ${own} faces moved onto the scan, by ${mmWords(most)} mm and ${turn.toFixed(2)}° at most${rounds > 0 ? `; ${rounds} round${rounds === 1 ? '' : 's'} put back` : ''}${r.relations.length > 0 ? `; ${kept} relation${kept === 1 ? '' : 's'} kept, ${gone} let go` : ''}.` // units-ok: build message, also the agent's answer
}
