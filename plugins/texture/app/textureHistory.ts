// SPDX-License-Identifier: AGPL-3.0-only
// The Texture workspace in the undo history (T18): each change of a layer
// or of the texture being made is one step, in the words of the panel. The
// library is not in it — it outlives the session, and a texture deleted
// there is deleted. A step back over the part's finer copy waits until the
// copy is in the worker and on screen again.

import type { HistoryParticipant } from '../../../src/state/historyStore'
import { pick } from '../../../src/state/historyStore'
import { commandHost } from '../../../src/commands/host'
import { useApply } from '../state/applyStore'
import { useCapture } from '../state/captureStore'
import { useTexture } from '../state/textureStore'
import { msg } from '../words'
import { useSmart } from './smartActions'
import { showPart } from './workingPart'

const captureApply = () => ({
  ...pick(useApply.getState(), ['layers', 'active', 'nextId', 'cut', 'asIs', 'vertexCount']),
  keepClear: useSmart.getState().keepClear,
})
const captureCapture = () => pick(useCapture.getState(), ['base', 'cell', 'relief', 'crop', 'period', 'mode', 'cleanup', 'finished', 'view', 'name'])

export const APPLY_SECTION = 'textureApply'
export const CAPTURE_SECTION = 'textureCapture'

export const textureHistory: HistoryParticipant = {
  sections: [
    {
      key: APPLY_SECTION,
      capture: captureApply,
      apply: (value) => {
        const { keepClear, ...rest } = value as ReturnType<typeof captureApply>
        // The tool in hand is not of the step, but a layer put back is
        // painted on, and none is with no layer.
        useApply.setState((s) => ({ ...rest, tool: rest.layers.length ? (s.tool ?? 'brush') : null }))
        useSmart.getState().setKeepClear(keepClear)
      },
      bytes: (value) => {
        const v = value as ReturnType<typeof captureApply>
        return v.layers.reduce((n, l) => n + l.mask.byteLength, 0)
      },
    },
    {
      key: CAPTURE_SECTION,
      capture: captureCapture,
      apply: (value) => useCapture.setState(value as ReturnType<typeof captureCapture>),
      bytes: (value) => {
        const v = value as ReturnType<typeof captureCapture>
        return (v.relief?.field.heights.byteLength ?? 0) + (v.finished?.field.heights.byteLength ?? 0)
      },
    },
  ],
  actions: [
    {
      store: useApply as never,
      names: ['removeLayer', 'updateLayer', 'setMask', 'moveLayer'],
      label: msg('texture.step.label'),
      labels: {
        removeLayer: msg('texture.step.removeLayer'),
        updateLayer: msg('texture.step.updateLayer'),
        setMask: msg('texture.step.setMask'),
        moveLayer: msg('texture.step.moveLayer'),
      },
    },
    { store: useSmart as never, names: ['setKeepClear'], label: msg('texture.step.label'), labels: { setKeepClear: msg('texture.step.keepClear') } },
    {
      store: useCapture as never,
      names: ['setBase', 'setCell', 'setRelief', 'setCrop', 'setPeriod', 'setMode', 'setCleanup', 'setFinished', 'setName'],
      label: msg('texture.step.label'),
      labels: {
        setBase: msg('texture.step.base'),
        setCell: msg('texture.step.cell'),
        setRelief: msg('texture.step.lift'),
        setCrop: msg('texture.step.crop'),
        setPeriod: msg('texture.step.period'),
        setMode: msg('texture.step.mode'),
        setCleanup: msg('texture.step.cleanup'),
        setFinished: msg('texture.step.tile'),
        setName: msg('texture.step.name'),
      },
    },
  ],
  blocked: () => useTexture.getState().running !== null,
  useWatch: () => useTexture((s) => s.running),
  afterRestore: async (patch) => {
    // The step is seen in the half it was made in.
    if (APPLY_SECTION in patch) useTexture.getState().setHalf('apply')
    else if (CAPTURE_SECTION in patch) useTexture.getState().setHalf('capture')
    const { clientRef, sceneRef } = commandHost().session
    if (APPLY_SECTION in patch || 'scan' in patch) await showPart(clientRef, sceneRef, useTexture.getState().half === 'apply')
  },
}
