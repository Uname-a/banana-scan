// SPDX-License-Identifier: AGPL-3.0-only
// One search tree of the scan for all that searches it. The wall thickness
// casts its rays through the bare tree; the deviation on the reference, the
// volumes, the symmetry search and the plugins ask for nearest points with
// their sign, which is that same tree with the normals of the faces, edges
// and corners beside it. Whichever is asked for first builds the tree and the
// other takes it: on a scan of millions of triangles it is most of the wait.
//
// Both build it the same way over the same index buffer, so what is read off
// a shared tree is what is read off one of its own, to the last digit
// (tests/searchTrees.test.ts).

import type { MeshBVH } from 'three-mesh-bvh'
import { buildSolidIndex } from '../thickness/thickness'
import type { MeshGraph } from '../types'
import { NominalSurface } from './surface'

/** The trees of the meshes searched, each kept with the mesh it is of: gone
 *  with it, and to be cleared when its vertices move. */
export class SearchTrees {
  private trees = new WeakMap<MeshGraph, MeshBVH>()
  private surfaces = new WeakMap<MeshGraph, NominalSurface>()

  /** The bare tree, for rays. `building` is called when there is none yet.
   *  Building one here puts the mesh's own index buffer in the tree's order. */
  solid(g: MeshGraph, building?: () => void): MeshBVH {
    let tree = this.trees.get(g)
    if (!tree) {
      building?.()
      tree = buildSolidIndex(g.positions, g.indices)
      this.trees.set(g, tree)
    }
    return tree
  }

  /** The mesh prepared for signed closest-point queries — the same structure a
   *  reference gets. */
  surface(g: MeshGraph, building?: () => void): NominalSurface {
    let surface = this.surfaces.get(g)
    if (!surface) {
      building?.()
      surface = new NominalSurface(g.positions, g.indices, this.trees.get(g))
      this.surfaces.set(g, surface)
      this.trees.set(g, surface.tree)
    }
    return surface
  }

  /** The vertices moved: no tree describes them any more. */
  clear(): void {
    this.trees = new WeakMap()
    this.surfaces = new WeakMap()
  }
}
