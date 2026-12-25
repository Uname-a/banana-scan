// SPDX-License-Identifier: AGPL-3.0-only
// The STL to CAD workspace's part in the app, for one render — see
// src/plugins/api.ts. Its layer in the viewport is made with the viewport
// and lives as long as it; it is shown only while the workspace is.

import { useEffect, useMemo, useRef } from 'react'
import { looksTessellated } from '../../../src/core/geometry/crease'
import type { PluginHost, PluginRuntime } from '../../../src/plugins/api'
import { useShell } from '../../../src/state/shellStore'
import { useStore } from '../../../src/state/store'
import { StlCadPanel } from '../ui/StlCadPanel'
import { StlCadLayer } from '../viewer/stlCadLayer'
import { mapOf, readingOf, useCompare } from '../state/compareStore'
import { STL_CAD_WORKSPACE, useStlCad } from '../state/stlCadStore'
import { CompareLegend } from '../ui/Compare'
import { usePrefs } from '../../../src/state/prefsStore'
import { compare, goTo } from './compare'
import { useT } from '../useT'
import { clickTriangle, editFaces, growSelection } from './faceEdit'
import { buildSolid, findFaces, meshGone, saveStep } from './stlCadActions'

export function useStlCadPlugin(host: PluginHost): PluginRuntime {
  const open = useShell((s) => s.workspace) === STL_CAD_WORKSPACE
  const triangles = useStore((s) => s.triangleCount)
  const fileName = useStore((s) => s.fileName)
  const found = useStlCad((s) => s.found)
  const solid = useStlCad((s) => s.solid)
  const show = useStlCad((s) => s.show)
  const selected = useStlCad((s) => s.selected)
  const adding = useStlCad((s) => s.adding)
  const map = mapOf(useCompare(), solid)
  const { tolerance, range, bands, looked } = useCompare()
  const colormap = usePrefs((s) => s.colormap)
  const t = useT()
  const layer = useRef<StlCadLayer | null>(null)
  const scene = host.sceneRef.current

  // The layer, with the viewport.
  useEffect(() => {
    if (!scene) return
    const l = new StlCadLayer(scene.layerHost())
    l.onPick = (triangle, additive) => void clickTriangle(scene, triangle, additive)
    l.onAway = () => {
      const st = useStlCad.getState()
      if (!st.adding && st.selected.length > 0) st.setSelected(new Uint32Array(0))
    }
    l.onRead = (at, value) => useCompare.getState().setLooked({ at, value })
    const remove = scene.addLayer(l)
    layer.current = l
    return () => {
      remove()
      l.dispose()
      layer.current = null
    }
  }, [scene])

  // Another mesh in place of the one the faces were found on: they go.
  useEffect(() => {
    const now = host.sceneRef.current?.scanMesh()
    const f = useStlCad.getState().found
    if (f && (!now || now.indices !== f.of)) meshGone()
  }, [triangles, fileName, found, host.sceneRef])

  // Escape leaves the choice of a face to add to.
  useEffect(() => {
    if (!adding) return
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      useStlCad.getState().setAdding(false)
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [adding])

  // What the layer draws follows the store.
  useEffect(() => {
    const l = layer.current
    const mesh = host.sceneRef.current?.scanMesh()
    if (!l) return
    if (found && mesh && mesh.indices === found.of) {
      const faces = found.faces
      l.setFaces({ positions: mesh.positions, indices: mesh.indices, faceOf: found.faceOf, kindOf: (f) => faces[f]?.surface.kind ?? 'freeform' })
    } else {
      l.setFaces(null)
    }
  }, [found, host.sceneRef])
  useEffect(() => {
    layer.current?.setSolid(solid?.mesh ?? null)
  }, [solid])
  useEffect(() => {
    layer.current?.setSelected(selected)
  }, [selected])
  useEffect(() => {
    layer.current?.setMap(map)
  }, [map])
  useEffect(() => {
    if (map) layer.current?.setMapScale(readingOf(map, { tolerance, range, bands }, 0).scale, colormap)
  }, [map, tolerance, range, bands, colormap])
  useEffect(() => {
    layer.current?.setMarker(looked?.at ?? null)
  }, [looked])
  const there = { faces: found !== null, solid: solid?.mesh != null, map: map !== null, mesh: false }
  const drawn = open && show !== 'mesh' && there[show] ? show : null
  useEffect(() => {
    layer.current?.setShown(drawn)
  }, [drawn, found, solid, map])

  // Whether the mesh reads as a scan, worked out once per mesh.
  const looksScanned = useMemo(() => {
    if (!open || triangles === 0) return null
    const mesh = host.sceneRef.current?.scanMesh()
    return mesh ? !looksTessellated(mesh.positions, mesh.indices) : null
  }, [open, triangles, fileName, host.sceneRef])

  return {
    startPane: {
      title: t('stl2cad.start.title'),
      blurb: t('stl2cad.start.blurb'),
    },
    panel: (
      <StlCadPanel
        onOpenModel={(f) => void host.openScan(f)}
        onFind={() => void findFaces(host.sceneRef.current)}
        onEdit={(edit) => void editFaces(host.sceneRef.current, edit)}
        onGrow={() => void growSelection(host.sceneRef.current)}
        onBuild={() => void buildSolid(host.sceneRef.current)}
        onSaveStep={() => void saveStep()}
        onCompare={(side) => void compare(host.sceneRef.current, side)}
        onGo={(place, size) => goTo(host.sceneRef.current, place, size)}
        looksScanned={looksScanned}
      />
    ),
    overlay: <CompareLegend />,
    hideScan: drawn !== null,
    canSave: false,
  }
}
