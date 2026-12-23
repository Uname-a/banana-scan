// SPDX-License-Identifier: AGPL-3.0-only
// Files of a plugin's own kind. A file dropped anywhere or opened from a link
// goes where openAny says — a project, an image, the reference, the scan —
// and none of those can take a file only a plugin reads (a texture, say). A
// plugin names the extensions it reads here, from its install(), and a file
// of one of them is handed to it, before the app's own guesses.

import { extensionOf } from '../core/formats'

/** A kind of file a plugin opens. */
export interface PluginFileKind {
  /** The extensions, lower case, without the dot. */
  extensions: readonly string[]
  /** What the file is, as a person reads it: "Texture". */
  label: string
  /** Take the file. */
  open(file: File): Promise<void>
}

const kinds: PluginFileKind[] = []

/** Open files with these extensions in the plugin — see PluginFileKind. */
export function registerFileKind(kind: PluginFileKind): () => void {
  for (const ext of kind.extensions) {
    if (ext !== ext.toLowerCase() || ext.startsWith('.')) throw new Error(`"${ext}" is not an extension as a file kind names it: lower case, no dot.`)
    if (kinds.some((k) => k.extensions.includes(ext))) throw new Error(`Two plugins open ".${ext}" files.`)
  }
  kinds.push(kind)
  return () => {
    const i = kinds.indexOf(kind)
    if (i >= 0) kinds.splice(i, 1)
  }
}

/** The plugin's file kind a file is of, or null for none. */
export function fileKindOf(fileName: string): PluginFileKind | null {
  const ext = extensionOf(fileName)
  return kinds.find((k) => k.extensions.includes(ext)) ?? null
}

/** What the plugins' file pickers offer: ".bananatex" and the like, comma
 *  separated — empty with none. */
export const pluginFileAccept = (): string => kinds.flatMap((k) => k.extensions.map((e) => `.${e}`)).join(',')
