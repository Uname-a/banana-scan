// SPDX-License-Identifier: AGPL-3.0-only
// The STL to CAD workspace, as the app finds it: see src/plugins/api.ts for
// what each part of this is to the app. An STL exported from CAD is split
// back into the faces of the part it came from and built into a solid, saved
// as STEP. In beta — switched on in Settings — while it is tried on more
// parts.

import { registerBusy, registerCommands, registerMapReport, registerStateSection, type BananaScanPlugin } from '../../src/plugins/api'
import { registerHistory } from '../../src/state/historyStore'
import { registerProjectSection } from '../../src/app/projectSections'
import { onScan } from '../../src/app/scanEvents'
import { sceneOf } from '../../src/commands/host'
import { stlCadSection } from './app/projectSection'
import { meshGone, meshMoved, meshPutInPlace } from './app/stlCadActions'
import { stlCadHistory } from './app/stlCadHistory'
import { useStlCadPlugin } from './app/useStlCadPlugin'
import { describeStlCad, stlCadCommands, stlCadMapReport } from './app/stlCadCommands'
import { registerStlCadGuides } from './guides/guides'
import { RUNNING_WORDS, STL_CAD_WORKSPACE, stlCadBusy, useStlCad } from './state/stlCadStore'
import { msg } from './words'
import './ui/stl2cad.css'

const plugin: BananaScanPlugin = {
  id: 'stl2cad',
  name: msg('stl2cad.tab.label'),
  beta: true,
  workspace: {
    id: STL_CAD_WORKSPACE,
    label: msg('stl2cad.tab.label'),
    title: msg('stl2cad.tab.title'),
    icon: 'exportStep',
    // After Mesh Tools (20): the last of the tabs.
    order: 30,
    // The card in the middle of the viewport, as in the other workspaces.
    useBusy() {
      const running = useStlCad((s) => s.running)
      return running ? { label: RUNNING_WORDS[running] } : null
    },
  },
  usePlugin: useStlCadPlugin,
  install() {
    registerCommands('stl2cad', stlCadCommands)
    registerStateSection('stl2cad', describeStlCad)
    registerMapReport(STL_CAD_WORKSPACE, stlCadMapReport)
    registerStlCadGuides()
    registerBusy('stl2cad', stlCadBusy, [useStlCad])
    registerHistory(stlCadHistory)
    registerProjectSection(stlCadSection)
    // Inside the step that does it, so that undoing it brings the faces back.
    onScan({ loaded: meshGone, moved: (by) => meshMoved(sceneOf(), by), swapped: () => meshPutInPlace(sceneOf()) })
  },
}

export default plugin
