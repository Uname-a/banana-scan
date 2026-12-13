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
import { STL_CAD_WORKSPACE, useStlCad } from '../state/stlCadStore'
import { buildSolid, findFaces, meshGone, saveStep } from './stlCadActions'

export function useStlCadPlugin(host: PluginHost): PluginRuntime {
  const open = useShell((s) => s.workspace) === STL_CAD_WORKSPACE
  const triangles = useStore((s) => s.triangleCount)
  const fileName = useStore((s) => s.fileName)
  const found = useStlCad((s) => s.found)
  const solid = useStlCad((s) => s.solid)
  const show = useStlCad((s) => s.show)
  const picked = useStlCad((s) => s.picked)
  const layer = useRef<StlCadLayer | null>(null)
  const scene = host.sceneRef.current

  // The layer, with the viewport.
  useEffect(() => {
    if (!scene) return
    const l = new StlCadLayer(scene.layerHost())
    l.onPick = (face) => useStlCad.getState().setPicked(face)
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
  }, [triangles, fileName, host.sceneRef])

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
    layer.current?.setPicked(picked)
  }, [picked])
  const drawn = open && show !== 'mesh' && (show === 'faces' ? found !== null : solid?.mesh != null) ? show : null
  useEffect(() => {
    layer.current?.setShown(drawn)
  }, [drawn, found, solid])

  // Whether the mesh reads as a scan, worked out once per mesh.
  const looksScanned = useMemo(() => {
    if (!open || triangles === 0) return null
    const mesh = host.sceneRef.current?.scanMesh()
    return mesh ? !looksTessellated(mesh.positions, mesh.indices) : null
  }, [open, triangles, fileName, host.sceneRef])

  return {
    startPane: {
      title: 'Open an STL exported from CAD',
      blurb: 'Its faces are found — planes, cylinders, cones, spheres, tori — and built into a solid with every face on its exact surface, saved as STEP.',
    },
    panel: (
      <StlCadPanel
        onOpenModel={(f) => void host.openScan(f)}
        onFind={() => void findFaces(host.sceneRef.current)}
        onBuild={() => void buildSolid()}
        onSaveStep={() => void saveStep()}
        looksScanned={looksScanned}
      />
    ),
    hideScan: drawn !== null,
    canSave: false,
  }
}
