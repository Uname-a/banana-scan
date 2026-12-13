// SPDX-License-Identifier: AGPL-3.0-only
// The STL to CAD worker: finds the faces of the mesh it is handed and builds
// the solid from them in the CAD kernel, which it loads the first time a
// solid is asked for. Its own worker, so the panel and the viewport stay live
// while a large mesh is read, and the kernel's five megabytes are fetched
// only by someone who builds a solid.

import { reply } from '../../../src/core/workerRpc'
import { findFaces, type FaceFinding, type FindFacesOptions } from '../core/faces'
import { buildSolid, solidStep, type SolidKernel, type SolidReport } from '../core/solid'
import type { Surface } from '../core/surfaces'

/** A face as the panel and the viewport need it: its triangles stay here. */
export interface FaceSummary {
  id: number
  surface: Surface
  triangles: number
  area: number
  error: number
}

export type StlCadRequest =
  | { requestId: number; type: 'find'; positions: Float32Array; indices: Uint32Array; options: FindFacesOptions }
  | { requestId: number; type: 'build' }
  | { requestId: number; type: 'step' }
  | { requestId: number; type: 'forget' }

export interface SolidMesh {
  positions: Float32Array
  normals: Float32Array
  indices: Uint32Array
  /** Each triangle's kernel face, numbered in the order the faces come. */
  faceOf: Int32Array
  /** Each of those faces' surface kind, as the kernel names it. */
  faceKinds: string[]
}

export type StlCadResponse =
  | { type: 'found'; requestId: number; faceOf: Int32Array; faces: FaceSummary[]; tolerance: number; smoothDeg: number; seconds: number }
  | { type: 'built'; requestId: number; report: SolidReport; mesh: SolidMesh | null }
  | { type: 'step'; requestId: number; text: string | null }
  | { type: 'forgot'; requestId: number }
  | { type: 'error'; requestId: number; message: string }

interface MeshParts {
  positions: Float32Array
  indices: Uint32Array
}

type Kernel = SolidKernel & {
  getSubShapes(shape: number, type: 'face' | 'solid' | 'shell'): number[]
}

let mesh: MeshParts | null = null
let finding: FaceFinding | null = null
let solid: number | null = null
let kernel: Promise<Kernel> | null = null

function loadKernel(): Promise<Kernel> {
  kernel ??= (async () => {
    const mod = (await import('occt-wasm')) as unknown as { OcctKernel: { init(): Promise<Kernel> } }
    return mod.OcctKernel.init()
  })()
  return kernel
}

async function dropSolid(): Promise<void> {
  if (solid === null || !kernel) return
  const k = await kernel
  k.release(solid)
  solid = null
}

/** The solid as a mesh for the viewport, each triangle with its face. */
function solidMesh(k: Kernel, shape: number, size: number): SolidMesh {
  const faces = k.getSubShapes(shape, 'face')
  const parts = faces.map((f) => k.meshShape(f, { linearDeflection: Math.max(size * 2e-4, 1e-3), angularDeflection: 0.2 }))
  let v = 0, t = 0
  for (const p of parts) {
    v += p.positions.length
    t += p.indices.length
  }
  const positions = new Float32Array(v)
  const normals = new Float32Array(v)
  const indices = new Uint32Array(t)
  const faceOf = new Int32Array(t / 3)
  let vo = 0, to = 0
  parts.forEach((p, f) => {
    positions.set(p.positions, vo)
    normals.set(p.normals, vo)
    for (let i = 0; i < p.indices.length; i++) indices[to + i] = p.indices[i] + vo / 3
    faceOf.fill(f, to / 3, (to + p.indices.length) / 3)
    vo += p.positions.length
    to += p.indices.length
  })
  const faceKinds = faces.map((f) => k.surfaceType(f))
  for (const f of faces) k.release(f)
  return { positions, normals, indices, faceOf, faceKinds }
}

function sizeOf(m: MeshParts): number {
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity
  for (let i = 0; i < m.positions.length; i += 3) {
    x0 = Math.min(x0, m.positions[i]); x1 = Math.max(x1, m.positions[i])
    y0 = Math.min(y0, m.positions[i + 1]); y1 = Math.max(y1, m.positions[i + 1])
    z0 = Math.min(z0, m.positions[i + 2]); z1 = Math.max(z1, m.positions[i + 2])
  }
  return Math.hypot(x1 - x0, y1 - y0, z1 - z0)
}

self.onmessage = async (ev: MessageEvent<StlCadRequest>) => {
  const msg = ev.data
  const progress = (text: string) => reply({ type: 'progress', requestId: msg.requestId, text })
  try {
    switch (msg.type) {
      case 'find': {
        await dropSolid()
        const started = performance.now()
        mesh = { positions: msg.positions, indices: msg.indices }
        progress('Finding the faces')
        finding = findFaces(mesh.positions, mesh.indices, msg.options)
        const faces: FaceSummary[] = finding.faces.map((f) => ({ id: f.id, surface: f.surface, triangles: f.triangles.length, area: f.area, error: f.error }))
        const faceOf = finding.faceOf.slice()
        const out: StlCadResponse = { type: 'found', requestId: msg.requestId, faceOf, faces, tolerance: finding.tolerance, smoothDeg: finding.smoothDeg, seconds: (performance.now() - started) / 1000 }
        reply(out, [faceOf.buffer])
        return
      }
      case 'build': {
        if (!mesh || !finding) throw new Error('Find the faces first.')
        await dropSolid()
        progress('Loading the CAD kernel')
        const k = await loadKernel()
        const built = buildSolid(k, mesh.positions, mesh.indices, finding, { maxCells: 20000, onStep: progress })
        solid = built.shape
        const m = solid === null ? null : solidMesh(k, solid, sizeOf(mesh))
        const out: StlCadResponse = { type: 'built', requestId: msg.requestId, report: built.report, mesh: m }
        reply(out, m ? [m.positions.buffer, m.normals.buffer, m.indices.buffer, m.faceOf.buffer] : [])
        return
      }
      case 'step': {
        if (solid === null || !kernel) {
          reply({ type: 'step', requestId: msg.requestId, text: null } satisfies StlCadResponse)
          return
        }
        progress('Writing the STEP file')
        reply({ type: 'step', requestId: msg.requestId, text: solidStep(await kernel, solid) } satisfies StlCadResponse)
        return
      }
      case 'forget': {
        await dropSolid()
        mesh = null
        finding = null
        reply({ type: 'forgot', requestId: msg.requestId } satisfies StlCadResponse)
        return
      }
    }
  } catch (e) {
    reply({ type: 'error', requestId: msg.requestId, message: e instanceof Error ? e.message : String(e) } satisfies StlCadResponse)
  }
}
