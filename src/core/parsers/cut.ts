// SPDX-License-Identifier: AGPL-3.0-only
// A mesh file cut short — a copy broken off, a disk full while it was
// written: what its header promises, how much of it came, and the words for
// it. Over half of it opens, with that said; less does not.

import { MessageError, msg, type Message } from '../../i18n'

export interface CutFile {
  /** STL counts triangles, PLY faces, OBJ the triangles its faces make. */
  file: 'stl' | 'ply' | 'obj'
  /** How many the header promises; null for an ASCII STL and an OBJ, which
   *  have none and are known to break off by the solid having no end, or by
   *  points that no face came for. */
  promised: number | null
  /** How many are whole in the file. */
  came: number
  /** The file ends with a whole triangle: it was cut just there, or its
   *  header counts wrong, as some programs' do. */
  unsure?: true
}

const count = (n: number): Message => msg('file.cut.count', { n })

/** What to say of a file opened though it is cut short. */
export function cutWarning({ file, promised, came: n, unsure }: CutFile): Message {
  if (promised === null) return msg(file === 'obj' ? 'file.cut.obj' : 'file.cut.open', { n })
  if (unsure) return msg('file.cut.unsure', { promised: count(promised), n })
  return msg(file === 'ply' ? 'file.cut.ply' : 'file.cut.stl', { promised: count(promised), n })
}

/** Refuses a file of which under half came, where that is sure. */
export function refuseCut(cut: CutFile | undefined): void {
  if (!cut || cut.promised === null || cut.unsure || cut.came * 2 >= cut.promised) return
  throw new MessageError(msg(cut.file === 'ply' ? 'file.cut.refused.ply' : 'file.cut.refused.stl', { promised: count(cut.promised), n: cut.came }))
}
