// SPDX-License-Identifier: AGPL-3.0-only
// The workspace's guide, as guide.read serves it to an agent. The file is
// loaded when first read, so the page carries none of it until an agent asks.

import { registerGuide } from '../../../src/plugins/api'

export function registerStlCadGuides(): void {
  registerGuide({
    id: 'stl-to-cad',
    title: 'STL to CAD: an exported mesh back into a solid',
    when: 'an STL exported from CAD (not a scan) turned back into a solid STEP with exact planes, cylinders, cones, spheres, tori and thread flanks — finding the faces, judging and editing them, building the solid',
    text: () => import('./stl-to-cad.md?raw').then((m) => m.default),
  })
}
