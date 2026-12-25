// SPDX-License-Identifier: AGPL-3.0-only
// The STL to CAD workspace, as the app finds it: see src/plugins/api.ts for
// what each part of this is to the app. An STL exported from CAD is split
// back into the faces of the part it came from and built into a solid, saved
// as STEP. In beta — switched on in Settings — while it is tried on more
// parts.

import { registerBusy, registerCommands, registerMapReport, registerStateSection, type BananaScanPlugin } from '../../src/plugins/api'
import { registerHistory } from '../../src/state/historyStore'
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
  },
}

export default plugin
