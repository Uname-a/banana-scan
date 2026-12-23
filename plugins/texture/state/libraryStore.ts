// SPDX-License-Identifier: AGPL-3.0-only
// The texture library as the panel shows it: the entries read from the
// browser's store (app/library), and the one picked. The textures
// themselves stay in IndexedDB and in the cache of those in use
// (app/libraryActions), not here.

import { create } from 'zustand'
import type { LibraryEntry } from '../app/library'

interface LibraryState {
  entries: LibraryEntry[]
  /** Whether the entries have been read since the page loaded. */
  read: boolean
  picked: string | null
  /** Why the last library action failed, in a sentence, or null. */
  error: string | null

  setEntries: (entries: LibraryEntry[]) => void
  pick: (id: string | null) => void
  setError: (error: string | null) => void
}

export const useLibrary = create<LibraryState>((set) => ({
  entries: [],
  read: false,
  picked: null,
  error: null,

  setEntries: (entries) => set((s) => ({ entries, read: true, picked: s.picked !== null && entries.some((e) => e.id === s.picked) ? s.picked : null })),
  pick: (picked) => set({ picked }),
  setError: (error) => set({ error }),
}))
