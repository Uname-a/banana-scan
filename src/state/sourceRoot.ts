// SPDX-License-Identifier: AGPL-3.0-only
// Which recipes are one recipe. An element's source is replaced whole
// whenever the part is moved or scaled, though it says the same thing of the
// same surface in another pose; and it is replaced by another when the
// element is measured anew. What looks something up on the scan for one has
// to tell the two apart when its answer comes, in every state the undo
// history holds — so a source that only moved is known by the one it was.

import type { ElementSource } from '../core/types'

const roots = new WeakMap<ElementSource, ElementSource>()

export const sourceRoot = (s: ElementSource): ElementSource => roots.get(s) ?? s

/** `to`, known from now on as the recipe `from` was. */
export function sameSource<T extends ElementSource>(from: ElementSource, to: T): T {
  if (to !== from) roots.set(to, sourceRoot(from))
  return to
}
