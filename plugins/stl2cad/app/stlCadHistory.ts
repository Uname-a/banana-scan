// SPDX-License-Identifier: AGPL-3.0-only
// The STL to CAD workspace in the undo history: closing the mesh's openings,
// finding the faces and every edit of them by hand is one step. The solid goes with a step back — it was
// built from other faces — and the worker is handed the faces of the step
// when it is next asked for something (StlCadClient.hold).

import { pick, type HistoryParticipant } from '../../../src/state/historyStore'
import { useStlCad, type ClosedMesh, type FoundFaces } from '../state/stlCadStore'
import { msg } from '../words'

export const FACES_SECTION = 'stl2cadFaces'

type FacesPart = { found: FoundFaces | null; closed: ClosedMesh | null }

export const stlCadHistory: HistoryParticipant = {
  sections: [
    {
      key: FACES_SECTION,
      capture: () => pick(useStlCad.getState(), ['found', 'closed']),
      apply: (value) => {
        const { found, closed } = value as FacesPart
        useStlCad.setState({ found, closed, offer: null, solid: null, selected: new Uint32Array(0), adding: false, note: null, error: null, show: found ? 'faces' : 'mesh' })
      },
      bytes: (value) => ((value as FacesPart).found?.faceOf.byteLength ?? 0) + ((value as FacesPart).closed?.indices.byteLength ?? 0),
    },
  ],
  actions: [
    {
      store: useStlCad as never,
      names: ['closeMesh', 'reopenMesh', 'setFound', 'makeFace', 'addToFace', 'removeFromFaces', 'absorbLoose'],
      label: msg('stl2cad.step.area'),
      labels: {
        closeMesh: msg('stl2cad.step.close'),
        reopenMesh: msg('stl2cad.step.reopen'),
        setFound: msg('stl2cad.step.find'),
        makeFace: msg('stl2cad.step.make'),
        addToFace: msg('stl2cad.step.add'),
        removeFromFaces: msg('stl2cad.step.remove'),
        absorbLoose: msg('stl2cad.step.absorb'),
      },
    },
  ],
  blocked: () => useStlCad.getState().running !== null,
  useWatch: () => useStlCad((s) => s.running),
}
