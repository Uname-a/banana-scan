// SPDX-License-Identifier: AGPL-3.0-only
// The STL to CAD worker: finds the faces of the mesh it is handed and builds
// the solid from them in the CAD kernel, which it loads the first time a
// solid is asked for. Its own worker, so the panel and the viewport stay live
// while a large mesh is read, and the kernel's five megabytes are fetched
// only by someone who builds a solid.

import { reply } from '../../../src/core/workerRpc'
import { MessageError, type Message } from '../../../src/i18n'
import { msg as words } from '../words'
import { editFaces, editMesh, grownOverSmooth, reachOf, type EditFault, type EditMesh, type EditNote, type FaceEdit, type PickUnit } from '../core/edit'
import { deviationOn, solidFacets, solidPoints, type MapSide, type SolidFacets } from '../core/deviationMap'
import { closeOpenings, type Closing, type ClosingOptions } from '../core/openings'
import { findFaces, type FaceFinding, type FindFacesOptions } from '../core/faces'
import { buildSolid, type SolidReport } from '../core/solid'
import { checkedStep, type StepCheck, type StepKernel } from '../core/stepBack'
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
  /** How a mesh's openings would be closed. Nothing is kept. */
  | { requestId: number; type: 'openings'; positions: Float32Array; indices: Uint32Array; options: ClosingOptions }
  | { requestId: number; type: 'find'; positions: Float32Array; indices: Uint32Array; options: FindFacesOptions }
  /** The faces as the app has them, after an undo or a fresh start. */
  | { requestId: number; type: 'hold'; positions: Float32Array; indices: Uint32Array; faceOf: Int32Array; faces: FaceSummary[]; tolerance: number; smoothDeg: number }
  | { requestId: number; type: 'edit'; edit: FaceEdit }
  /** What a click on a triangle selects, or what a selection grows to. */
  | { requestId: number; type: 'reach'; from: { triangle: number; unit: PickUnit } | { triangles: Uint32Array; smoothDeg: number } }
  | { requestId: number; type: 'build' }
  | { requestId: number; type: 'step' }
  /** How far mesh and solid lie apart, at the points of one of them. */
  | { requestId: number; type: 'deviation'; side: MapSide }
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
  | { type: 'openings'; requestId: number; closing: Closing }
  | { type: 'held'; requestId: number }
  | { type: 'edited'; requestId: number; fault: EditFault }
  | { type: 'edited'; requestId: number; fault: null; faceOf: Int32Array; faces: FaceSummary[]; note: EditNote }
  | { type: 'reached'; requestId: number; triangles: Uint32Array }
  | { type: 'built'; requestId: number; report: SolidReport; step: StepCheck | null; mesh: SolidMesh | null }
  | { type: 'step'; requestId: number; text: string | null }
  /** `solid`: its triangles, for the map painted on it; the mesh's the app has. */
  | { type: 'deviation'; requestId: number; values: Float32Array; solid: { positions: Float32Array; indices: Uint32Array; normals: Float32Array } | null; within: number; size: number }
  | { type: 'forgot'; requestId: number }
  | { type: 'error'; requestId: number; message: string; words?: Message }

interface MeshParts {
  positions: Float32Array
  indices: Uint32Array
}

type Kernel = StepKernel & {
  getSubShapes(shape: number, type: 'face' | 'solid' | 'shell'): number[]
}

let mesh: MeshParts | null = null
let finding: FaceFinding | null = null
/** The mesh's normals and neighbours, made with the first edit. */
let edges: EditMesh | null = null
const editable = (m: MeshParts): EditMesh => (edges ??= editMesh(m.positions, m.indices))
const summaries = (f: FaceFinding): FaceSummary[] => f.faces.map((x) => ({ id: x.id, surface: x.surface, triangles: x.triangles.length, area: x.area, error: x.error }))
let solid: number | null = null
/** The solid's STEP file, once read back as the same solid. */
let stepText: string | null = null
/** How many triangles the solid's picture has, and its finer ones for the
 *  deviation, made with the first map. */
let drawnTriangles = 0
let facets: SolidFacets | null = null
let kernel: Promise<Kernel> | null = null

function loadKernel(): Promise<Kernel> {
  kernel ??= (async () => {
    const mod = (await import('occt-wasm')) as unknown as { OcctKernel: { init(): Promise<Kernel> } }
    return mod.OcctKernel.init()
  })()
  return kernel
}

async function dropSolid(): Promise<void> {
  stepText = null
  facets = null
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
  const progress = (text: Message) => reply({ type: 'progress', requestId: msg.requestId, text })
  try {
    switch (msg.type) {
      case 'openings': {
        progress(words('stl2cad.progress.close'))
        const closing = closeOpenings(msg.positions, msg.indices, msg.options)
        reply({ type: 'openings', requestId: msg.requestId, closing } satisfies StlCadResponse, [closing.patches.buffer])
        return
      }
      case 'find': {
        await dropSolid()
        const started = performance.now()
        mesh = { positions: msg.positions, indices: msg.indices }
        edges = null
        progress(words('stl2cad.progress.find'))
        finding = findFaces(mesh.positions, mesh.indices, msg.options)
        const faces = summaries(finding)
        const faceOf = finding.faceOf.slice()
        const out: StlCadResponse = { type: 'found', requestId: msg.requestId, faceOf, faces, tolerance: finding.tolerance, smoothDeg: finding.smoothDeg, seconds: (performance.now() - started) / 1000 }
        reply(out, [faceOf.buffer])
        return
      }
      case 'hold': {
        await dropSolid()
        mesh = { positions: msg.positions, indices: msg.indices }
        edges = null
        const lists: number[][] = msg.faces.map(() => [])
        for (let t = 0; t < msg.faceOf.length; t++) if (msg.faceOf[t] >= 0) lists[msg.faceOf[t]].push(t)
        finding = {
          faceOf: msg.faceOf,
          faces: msg.faces.map((f, id) => ({ ...f, triangles: Uint32Array.from(lists[id]) })),
          tolerance: msg.tolerance,
          smoothDeg: msg.smoothDeg,
          triangleCount: msg.faceOf.length,
        }
        reply({ type: 'held', requestId: msg.requestId } satisfies StlCadResponse)
        return
      }
      case 'edit': {
        if (!mesh || !finding) throw new Error('No faces to edit.')
        const got = editFaces(editable(mesh), finding, msg.edit)
        if (!got.ok) {
          reply({ type: 'edited', requestId: msg.requestId, fault: got.fault } satisfies StlCadResponse)
          return
        }
        await dropSolid()
        finding = got.finding
        const faceOf = finding.faceOf.slice()
        reply({ type: 'edited', requestId: msg.requestId, fault: null, faceOf, faces: summaries(finding), note: got.note } satisfies StlCadResponse, [faceOf.buffer])
        return
      }
      case 'reach': {
        if (!mesh || !finding) throw new Error('No faces to select on.')
        const triangles = ('triangle' in msg.from ? reachOf(editable(mesh), finding, msg.from.triangle, msg.from.unit) : grownOverSmooth(editable(mesh), msg.from.triangles, msg.from.smoothDeg)).slice()
        reply({ type: 'reached', requestId: msg.requestId, triangles } satisfies StlCadResponse, [triangles.buffer])
        return
      }
      case 'build': {
        if (!mesh || !finding) throw new MessageError(words('stl2cad.error.noFaces'))
        await dropSolid()
        progress(words('stl2cad.progress.kernel'))
        const k = await loadKernel()
        const built = buildSolid(k, mesh.positions, mesh.indices, finding, { maxCells: 20000, onStep: progress })
        solid = built.shape
        const m = solid === null ? null : solidMesh(k, solid, sizeOf(mesh))
        drawnTriangles = m ? m.faceOf.length : 0
        let step: StepCheck | null = null
        if (solid !== null) {
          progress(words('stl2cad.progress.step'))
          const written = checkedStep(k, solid, built.report, sizeOf(mesh))
          stepText = written.text
          step = written.check
        }
        const out: StlCadResponse = { type: 'built', requestId: msg.requestId, report: built.report, step, mesh: m }
        reply(out, m ? [m.positions.buffer, m.normals.buffer, m.indices.buffer, m.faceOf.buffer] : [])
        return
      }
      case 'step': {
        reply({ type: 'step', requestId: msg.requestId, text: stepText } satisfies StlCadResponse)
        return
      }
      case 'deviation': {
        if (solid === null || !kernel || !mesh) throw new MessageError(words('stl2cad.error.solidGone'))
        progress(words('stl2cad.progress.compare'))
        const size = sizeOf(mesh)
        facets ??= solidFacets(await kernel, solid, size, drawnTriangles)
        const cut = msg.side === 'solid' ? solidPoints(facets, size) : null
        const on = cut && { positions: cut.positions, indices: cut.indices, normals: cut.normals }
        const values = on ? deviationOn('solid', on, mesh) : deviationOn('mesh', mesh, facets)
        const out: StlCadResponse = { type: 'deviation', requestId: msg.requestId, values, solid: on, within: facets.within, size }
        reply(out, on ? [values.buffer, on.positions.buffer, on.indices.buffer, on.normals.buffer] : [values.buffer])
        return
      }
      case 'forget': {
        await dropSolid()
        mesh = null
        finding = null
        edges = null
        reply({ type: 'forgot', requestId: msg.requestId } satisfies StlCadResponse)
        return
      }
    }
  } catch (e) {
    reply({ type: 'error', requestId: msg.requestId, message: e instanceof Error ? e.message : String(e), words: e instanceof MessageError ? e.words : undefined } satisfies StlCadResponse)
  }
}
