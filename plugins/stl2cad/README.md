<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# STL to CAD

The STL to CAD workspace, as a plugin — see [../README.md](../README.md) for
what a plugin is. In beta: switched on in Settings.

## STL to CAD: an exported mesh back into a solid

An STL exported from CAD keeps the part's shape exactly at its vertices:
every one lies on a face of the CAD model, and every vertex on an edge lies
on that edge. The **STL to CAD** workspace reads the model back from them.

- **Mesh.** The STL to convert. A mesh that looks like a scan — next to none
  of its neighbouring triangles in one plane — is said to be one: its faces
  will not be found exactly.
- **Faces.** **Find faces** splits the mesh into the part's faces, each named
  by its surface — plane, cylinder, cone, sphere, torus — or freeform where
  none holds every vertex, and counts them per kind. Each kind has its
  colour in the viewport, with the borders between faces in black; a click
  on a face says what it lies on. **Smooth up to** is the sharpest edge
  still read as one facet of a round running into the next; **Tolerance** is
  how far a vertex may lie off its face's surface (0: a fifty-thousandth of
  the part's size).
- **Solid.** **Build solid** makes the faces into one closed solid, every
  face on its exact surface, and says what it built: the faces per kind as
  the CAD kernel reads them, whether it is valid, its volume beside the
  mesh's, how it was built and how long it took. **Save STEP…** writes it.
- **Show.** The faces found, the solid, or the mesh as loaded.

### How

1. **Flat groups.** The triangles are gathered into groups lying in one
   plane. A flat face is one group; so is each strip of a round, between
   two of the straight lines it was cut along.
2. **Rounds.** From the biggest group down, chains of groups joined over
   smooth edges are fitted with a cylinder or a cone, a sphere, and a torus.
   A sample too small to pin a surface down is widened by its neighbours of
   about its own size first. Each surface that holds the sample is grown
   over smooth edges to every group whose vertices lie on it and whose
   facets face the way the surface's own do; the one that grows furthest
   is the face. A group no round takes is a flat face.
3. **Freeform.** Flat faces that are only facets of a surface none of those
   holds are gathered into freeform faces.
4. **The solid.** Each face is put on its surface and trimmed by its edges
   from the mesh, and the faces are sewn together. Where they will not sew
   shut, the space round the part is cut up by the surfaces instead and the
   pieces inside the mesh, by its winding number, put together.

The fits are the workspace's own (`core/surfaces.ts`): an algebraic circle
fit for a cylinder seen down its axis; the point nearest every facet's plane
for a cone's apex; for a torus, the axis every normal line meets, then the
tube's circle in the plane through it.

### Not built yet

<!-- rebrand:off: ScanRuler's own site, named as theirs -->
ScanRuler's own STL to CAD (on scanruler.com, not in its open-source
repository) does more, which this does not have yet: editing the faces by
hand (select, add, remove, merge, a new face), thread flanks, freeform faces
built as B-splines or kept as triangles, closing holes, the deviation views
between mesh and solid, and reading the STEP file back.
<!-- rebrand:on -->

### For an agent

`stl2cad.find_faces`, `stl2cad.build_solid` and `stl2cad.export_step`, and
the guide `stl-to-cad`.
