// SPDX-License-Identifier: AGPL-3.0-only
// A mesh file cut short — a copy broken off, a disk full while it was
// written: what its header promises, how much of it came, and the words for
// it. Over half of it opens, with that said; less does not.

import { MessageError, msg, type Message } from '../../i18n'

export interface CutFile {
  /** STL counts triangles, PLY faces. */
  file: 'stl' | 'ply'
  /** How many the header promises; null for an ASCII STL, which has none and
   *  is known to break off by its solid having no end. */
  promised: number | null
  /** How many are whole in the file. */
  came: number
}

const count = (n: number): Message => msg('file.cut.count', { n })

/** What to say of a file opened though it is cut short. */
export function cutWarning({ file, promised, came: n }: CutFile): Message {
  if (promised === null) return msg('file.cut.open', { n })
  return msg(file === 'ply' ? 'file.cut.ply' : 'file.cut.stl', { promised: count(promised), n })
}

/** Refuses a file of which under half came. */
export function refuseCut(cut: CutFile | undefined): void {
  if (!cut || cut.promised === null || cut.came * 2 >= cut.promised) return
  throw new MessageError(msg(cut.file === 'ply' ? 'file.cut.refused.ply' : 'file.cut.refused.stl', { promised: count(cut.promised), n: cut.came }))
}
