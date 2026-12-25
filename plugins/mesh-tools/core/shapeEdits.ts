// SPDX-License-Identifier: AGPL-3.0-only
// The edits that change a scan's shape, one request and one report for each:
// Defeature, Sharpen, Remesh, a rim put right, a mesh parted. They run the
// same whether the copy is to have them or they are only to be looked at.

import type { Words } from '../../../src/i18n'
import { defeatureMesh, type DefeatureReport } from './defeature'
import type { EditedMesh } from './edit'
import { remeshMesh, type RemeshReport } from './remesh'
import { editRim, type RimReport, type RimSettings } from './rimEdit'
import { sharpenEdge, type SharpenReport } from './sharpen'
import { splitMesh, type SplitLine, type SplitMeshReport } from './splitMesh'
import type { Vec3 } from '../../../src/core/types'

export type ShapeRequest =
  | { tool: 'defeature'; vertices: Uint32Array; triangles?: Uint32Array; margin?: number }
  | { tool: 'sharpen'; a: Uint32Array; b: Uint32Array; reach?: number }
  | { tool: 'remesh'; size: number; sharpDeg: number | null }
  | ({ tool: 'rim' } & RimSettings)
  | { tool: 'split'; line: SplitLine; keep?: Vec3 }

export type ShapeTool = ShapeRequest['tool']
export const SHAPE_TOOLS: ShapeTool[] = ['defeature', 'sharpen', 'remesh', 'rim', 'split']

export type ShapeReport = DefeatureReport | SharpenReport | RemeshReport | RimReport | SplitMeshReport

/** The mesh as the edit leaves it, and the triangles of it that are new or
 *  moved — none told apart by a remesh, which makes every one. */
export function shapeEdit(
  g: { positions: Float32Array; indices: Uint32Array; vertexCount: number },
  shape: ShapeRequest,
  progress?: (text: Words) => void,
): EditedMesh & { report: ShapeReport; changed?: Uint32Array } {
  const { positions, indices, vertexCount } = g
  switch (shape.tool) {
    case 'defeature':
      return defeatureMesh(positions, indices, vertexCount, shape, progress)
    case 'sharpen':
      return sharpenEdge(positions, indices, vertexCount, shape)
    case 'remesh':
      return remeshMesh(positions, indices, vertexCount, shape, progress)
    case 'rim':
      return editRim(positions, indices, vertexCount, shape)
    case 'split':
      return splitMesh(positions, indices, vertexCount, shape)
  }
}
