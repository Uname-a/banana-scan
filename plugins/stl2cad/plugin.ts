// SPDX-License-Identifier: AGPL-3.0-only
// The STL to CAD workspace, as the app finds it: see src/plugins/api.ts for
// what each part of this is to the app. An STL exported from CAD is split
// back into the faces of the part it came from and built into a solid, saved
// as STEP. In beta — switched on in Settings — while it is tried on more
// parts.

import { registerBusy, registerCommands, registerStateSection, type BananaScanPlugin } from '../../src/plugins/api'
import { registerHistory } from '../../src/state/historyStore'
import { useStlCadPlugin } from './app/useStlCadPlugin'
import { describeStlCad, stlCadCommands } from './app/stlCadCommands'
import { registerStlCadGuides } from './guides/guides'
import { STL_CAD_WORKSPACE, stlCadBusy, useStlCad } from './state/stlCadStore'
import './ui/stl2cad.css'

const plugin: BananaScanPlugin = {
  id: 'stl2cad',
  name: 'STL to CAD',
  beta: true,
  workspace: {
    id: STL_CAD_WORKSPACE,
    label: 'STL to CAD',
    title: 'Find the faces of an STL exported from CAD — planes, cylinders, cones, spheres, tori — and build them into a solid saved as STEP',
    icon: 'exportStep',
    // After Mesh Tools (20): the last of the tabs.
    order: 30,
    // The card in the middle of the viewport, as in the other workspaces.
    useBusy() {
      const running = useStlCad((s) => s.running)
      if (running === 'find') return { label: 'Finding the faces…' }
      if (running === 'build') return { label: 'Building the solid…' }
      return running === 'step' ? { label: 'Writing the STEP file…' } : null
    },
  },
  usePlugin: useStlCadPlugin,
  install() {
    registerCommands('stl2cad', stlCadCommands)
    registerStateSection('stl2cad', describeStlCad)
    registerStlCadGuides()
    registerBusy('stl2cad', stlCadBusy, [useStlCad])
    registerHistory({
      blocked: () => useStlCad.getState().running !== null,
    })
  },
}

export default plugin
