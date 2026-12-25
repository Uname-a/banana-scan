// SPDX-License-Identifier: AGPL-3.0-only
// The Shell box's walls of their own: a wall taken away, or a face let go of
// one, with the expressions behind the walls after it moved up a place with
// them (they are kept by index, `walls.0.thickness`). A face is opened or has
// one wall, never both.

import type { FeatureDraft } from './reTypes'

type ShellDraft = Extract<FeatureDraft, { kind: 'shell' }>
type Wall = NonNullable<ShellDraft['walls']>[number]

const SLOT = /^walls\.(\d+)\.(.+)$/

/** The draft with only the walls `keep` says, in their order. */
function wallsKept(d: ShellDraft, keep: (w: Wall, i: number) => boolean): ShellDraft {
  const walls = d.walls ?? []
  const to = new Map<number, number>()
  walls.forEach((w, i) => {
    if (keep(w, i)) to.set(i, to.size)
  })
  if (to.size === walls.length) return d
  const exprs = Object.entries(d.exprs ?? {}).flatMap(([slot, e]): [string, string][] => {
    const m = SLOT.exec(slot)
    if (!m) return [[slot, e]]
    const now = to.get(Number(m[1]))
    return now === undefined ? [] : [[`walls.${now}.${m[2]}`, e]]
  })
  return { ...d, walls: to.size > 0 ? walls.filter((_, i) => to.has(i)) : undefined, exprs: exprs.length > 0 ? Object.fromEntries(exprs) : undefined }
}

/** One wall taken away: its faces have the wall of the rest again. */
export const wallRemoved = (d: ShellDraft, index: number): ShellDraft => wallsKept(d, (_, i) => i !== index)

/** Every wall taken away, as when the body is another. */
export const wallsCleared = (d: ShellDraft): ShellDraft => wallsKept(d, () => false)

/** Whether a face has a wall of its own. */
export const hasWall = (d: ShellDraft, hash: number): boolean => (d.walls ?? []).some((w) => w.faces.some((f) => f.hash === hash))

/** A face let go of the wall it has, the wall with it when it was the last. */
export function wallLeft(d: ShellDraft, hash: number): ShellDraft {
  const walls = (d.walls ?? []).map((w) => (w.faces.some((f) => f.hash === hash) ? { ...w, faces: w.faces.filter((f) => f.hash !== hash) } : w))
  return wallsKept({ ...d, walls }, (w) => w.faces.length > 0)
}
