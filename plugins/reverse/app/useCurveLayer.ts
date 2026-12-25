// SPDX-License-Identifier: AGPL-3.0-only
// The curves in 3D and the Curve box kept together with their layer in the
// viewport: the built ones drawn, the one being made drawn from the last
// preview, and the clicks and drags on the scan going to the draft.

import { type RefObject, useEffect } from 'react'
import { useShell } from '../../../src/state/shellStore'
import type { SceneManager } from '../../../src/viewer/SceneManager'
import type { CurveSource } from '../core/features'
import { clickedOn, spotMoved, spotRemoved, spotsOf } from '../state/reCurveDraft'
import { bodyColor, useReverse } from '../state/reStore'
import { curveLayerIf, curveLayerOf } from '../viewer/curveLayer'

const CURVE_COLOR = '#3d8fd6'

/** The open box's source changed by `change`, if a Curve's box is open. */
function change(by: (s: CurveSource) => CurveSource | null): void {
  const d = useReverse.getState().featureDraft
  if (d?.kind !== 'curve') return
  const source = by(d.source)
  if (source) useReverse.getState().setFeatureDraft({ source })
}

export function useCurveLayer(sceneRef: RefObject<SceneManager | null>): void {
  const onReverse = useShell((s) => s.workspace === 'reverse')
  const features = useReverse((s) => s.features)
  const results = useReverse((s) => s.results)
  const draft = useReverse((s) => (s.featureDraft?.kind === 'curve' ? s.featureDraft : null))
  const preview = useReverse((s) => (s.featureDraft?.kind === 'curve' && s.preview.status === 'ok' ? s.preview.curve : undefined))
  const nextId = useReverse((s) => s.nextFeatureId)
  useEffect(() => {
    const scene = sceneRef.current
    if (!scene) return
    const lines = !onReverse
      ? []
      : features.flatMap((f) => {
          const c = f.kind === 'curve' && f.visible && f.id !== draft?.featureId ? results[f.id]?.curve : undefined
          return c ? [{ id: f.id, points: c.points, color: CURVE_COLOR }] : []
        })
    if (onReverse && draft && preview) lines.push({ id: 0, points: preview.points, color: bodyColor(draft.featureId ?? nextId) })
    if (lines.length === 0) curveLayerIf(scene)?.setLines([])
    else curveLayerOf(scene).setLines(lines)
  }, [onReverse, features, results, draft, preview, nextId, sceneRef])
  const source = draft?.source
  useEffect(() => {
    const scene = sceneRef.current
    if (!scene) return
    if (!onReverse || !source) {
      curveLayerIf(scene)?.setDraft(null)
      return
    }
    curveLayerOf(scene).setDraft({
      spots: spotsOf(source),
      clicked: (at, normal) => change((s) => clickedOn(s, at, normal)),
      moved: (index, at) => change((s) => spotMoved(s, index, at)),
      removed: (index) => change((s) => spotRemoved(s, index)),
    })
  }, [onReverse, source, sceneRef])
}
