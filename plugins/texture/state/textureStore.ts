// SPDX-License-Identifier: AGPL-3.0-only
// i18n-ok-file: English from before the workspace had a word list (../words), to be moved there.
// The Texture workspace's state: which half is open, and what it is busy
// with. Each half keeps its own store beside this one (captureStore,
// applyStore); the big buffers — height fields, the working copy of a part —
// live outside every store, as Mesh Tools keeps its edited copy.

import { create } from 'zustand'

/** The workspace's two halves: lift a texture off a scan, or put textures
 *  on a part. */
/** The workspace's id, as the top bar and the shell name it. */
export const TEXTURE_WORKSPACE = 'texture'

export type TextureHalf = 'capture' | 'apply'

export const TEXTURE_HALVES: readonly TextureHalf[] = ['capture', 'apply']

interface TextureState {
  half: TextureHalf
  /** What the workspace's own machinery is working on, in a few words, or
   *  null when it is idle. */
  running: string | null
  /** The library's grid shown over the panel. */
  libraryOpen: boolean

  setHalf: (half: TextureHalf) => void
  setRunning: (what: string | null) => void
  setLibraryOpen: (open: boolean) => void
}

export const useTexture = create<TextureState>((set) => ({
  half: 'capture',
  running: null,
  libraryOpen: false,

  setHalf: (half) => set({ half }),
  setRunning: (running) => set({ running }),
  setLibraryOpen: (libraryOpen) => set({ libraryOpen }),
}))

/** What the workspace is busy with, for the agent's busy guard — or null. */
export const textureBusy = (): string | null => {
  const running = useTexture.getState().running
  return running ? `The Texture workspace is ${running}.` : null
}
