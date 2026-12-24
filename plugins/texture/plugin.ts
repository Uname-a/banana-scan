// SPDX-License-Identifier: AGPL-3.0-only
// i18n-ok-file: English from before the workspace had a word list (./words), to be moved there.
// The Texture workspace, as the app finds it: see src/plugins/api.ts for what
// each part of this is to the app, and docs/texture-plan.md for the plan it
// is built to. In beta — switched on in Settings — until a texture can be
// lifted, saved, painted on and exported.

import { registerBusy, registerCommands, registerFileKind, registerStateSection, type BananaScanPlugin } from '../../src/plugins/api'
import { registerHistory } from '../../src/state/historyStore'
import { registerProjectSection } from '../../src/app/projectSections'
import { useShell } from '../../src/state/shellStore'
import { libraryError, openTextureFile } from './app/libraryActions'
import { textureSection } from './app/projectSection'
import { useLibrary } from './state/libraryStore'
import { describeTexture } from './app/textureReadout'
import { textureHistory } from './app/textureHistory'
import { followMoves } from './app/smartActions'
import { followScan } from './app/workingPart'
import { useTexturePlugin } from './app/useTexturePlugin'
import { TEXTURE_WORKSPACE, textureBusy, useTexture } from './state/textureStore'
import { textureCommands } from './app/textureCommands'
import { registerTextureGuides } from './guides/guides'
import './ui/texture.css'

export { TEXTURE_WORKSPACE }

const plugin: BananaScanPlugin = {
  id: 'texture',
  name: 'Texture',
  beta: true,
  workspace: {
    id: TEXTURE_WORKSPACE,
    label: 'Texture',
    title: 'Lift a texture off a scan, clean it up, and paint it onto a part',
    icon: 'wsTexture',
    // Between the Reverse engineer (10) and Mesh Tools (20): beside the
    // scan-to-CAD workspace, as the plan has it.
    order: 15,
  },
  usePlugin: useTexturePlugin,
  install() {
    registerProjectSection(textureSection)
    registerCommands('texture', textureCommands)
    registerTextureGuides()
    registerStateSection('texture', describeTexture)
    registerBusy('texture', textureBusy, [useTexture])
    registerHistory(textureHistory)
    followScan()
    followMoves()
    // A texture dropped anywhere opens the workspace; the library takes it
    // once there is one (T20).
    registerFileKind({
      extensions: ['bananatex'],
      label: 'Texture',
      // A .bananatex dropped or opened anywhere goes into the library, and
      // the workspace opens on it.
      open: async (file) => {
        useShell.getState().setWorkspace(TEXTURE_WORKSPACE)
        try {
          await openTextureFile(file)
        } catch (e) {
          useLibrary.getState().setError(libraryError(e))
        }
      },
    })
  },
}

export default plugin
