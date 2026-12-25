<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# STL to CAD

The STL to CAD workspace, as a plugin — see [../README.md](../README.md) for
what a plugin is. In beta: switched on in Settings.

## STL to CAD: an exported mesh back into a solid

An STL exported from CAD keeps the part's shape exactly at its vertices:
every one lies on a face of the CAD model, and every vertex on an edge lies
on that edge. The **STL to CAD** workspace reads the model back from them.

- **Mesh.** The STL to convert, of up to 500,000 triangles. A mesh that looks like a scan — next to none
  of its neighbouring triangles in one plane — is said to be one: its faces
  will not be found exactly. The note goes once the faces found are few and
  none is freeform, as on a threaded rod, or three of them have twenty
  triangles each on one exact surface beside a freeform one.
- **Openings.** There for a mesh that does not close, which a solid needs. An
  opening whose rim lies in one plane was a flat face and is closed whatever
  its size, those in one plane together, so that a tube's end is a ring; one
  that is not flat only up to **Small is up to** (a twentieth of the part's
  size), by the patch that bends least. **Show how they close** draws the
  patches in orange on the part, says what would be left, and changes nothing;
  **Close them** takes them, as one step of undo. The mesh loaded is never
  changed: the patches lie beside it, between its own points, for this
  workspace alone, and are saved with the project.
- **Faces.** **Find faces** splits the mesh into the part's faces, each named
  by its surface — plane, cylinder, cone, sphere, torus, the flank of a
  thread — or freeform where none holds every vertex, and counts them per kind. Each kind has its
  colour in the viewport, with the borders between faces in black; a click
  on a face says what it lies on. **Smooth up to** is the sharpest edge
  still read as one facet of a round running into the next; **Tolerance** is
  how far a vertex may lie off its face's surface (0: measured from the
  mesh, see below).
- **Edit faces.** What was found, changed by hand. A click selects the whole
  face, the flat patch or the one triangle under it, Ctrl and a click adds or
  takes away, and **Grow** takes in all that is reached over edges no sharper
  than Smooth up to. **Make a face** puts the selection on one new face —
  whole faces are merged — on the simplest surface that holds it, or on a
  kind chosen, however far off its vertices then lie, which is said. **Add to
  a face** gives it to the face clicked next, **Take out** leaves it on none,
  and **Give to neighbours** puts every such triangle on the face beside it
  that holds it best. Each is one step of undo and redo.
- **Solid.** **Build solid** makes the faces into one closed solid, every
  face on its exact surface, and says what it built: the faces per kind as
  the CAD kernel reads them, whether it is valid, its volume beside the
  mesh's, how it was built and how long it took. The STEP file is written at
  once and read back by the kernel, and a line says what came back: closed,
  valid, the same faces per kind, the volume within a hundred-thousandth, and what the slits beside kept
  triangles leave open.
  **Save STEP…** saves that file; one that did not read back as the same
  solid is not offered, and the line says why.
- **Deviation.** How far the mesh and the solid lie apart, in colours: on
  the mesh, every vertex of it to the solid; on the solid, points spread over
  it to the mesh, where a round stands off the flats the export cut it into.
  Positive is the mesh outside the solid on both. The card says the share
  within a tolerance, the RMS and the farthest, and lists the worst places: a
  click on one turns the view to it and marks it, a click on the map reads it
  there. The distances, the figures, the colours and the scale are the
  Deviation workspace's.
- **Kept with the project.** The faces, found and changed by hand, and the two
  settings go into the project's file and come back when it is opened. They are
  held to the mesh first: on one that is another now — its triangles, a face's
  area or a vertex's distance from its surface not what they were — they are
  not shown, and the panel says so. An alignment moves the faces with the
  mesh; the solid stands where the mesh was, and is built again.
- **Show.** The faces found, the solid, the deviation, or the mesh as loaded.

### How

0. **How exact the mesh is** (`core/precision.ts`). Its corners are as near
   the part's surfaces as its file's numbers go: some 0.00001 mm in single
   precision on a part of a hand's width. A tolerance looser than that finds a
   cone of 89.99° in a flat face and a torus in a cylinder. So it is measured:
   the flat faces are gathered within a wider and wider one, and the first
   that a wider one adds nothing to is taken. Coordinates rounded to whole
   steps, of 0.002 mm say, are found by their spacing.
1. **Flat groups.** The triangles are gathered into groups lying in one
   plane. A flat face is one group; so is each strip of a round, between
   two of the straight lines it was cut along.
2. **Rounds.** From the biggest group down, chains of groups joined over
   smooth edges are fitted with a cylinder or a cone, a sphere, and a torus.
   A sample too small to pin a surface down is widened by its neighbours
   nearest its own size first. Each surface that holds the sample is grown
   over smooth edges to every group whose vertices lie on it and whose
   facets face the way the surface's own do; the one that grows furthest
   is the face. A group no round takes is a flat face. Each round then takes
   back, the largest first, what lies closer to it from the smaller faces
   beside it: a few facets of a narrow strip lie on a torus as well. The
   simplest surface that holds a face is the face's, and it must show itself:
   a torus by four circles, or three and no crease beside it; every round by
   facets of about one step, all on its one side. Pieces of one round are put
   together, slivers go to the face they lie on, and where two faces' facets
   lie in one plane by chance they are told apart triangle by triangle.
3. **Freeform.** Flat faces that are only facets of a surface none of those
   holds are gathered into freeform faces. What little of such a face lies on
   some cone or torus by chance, and the facets at its rim, go with it
   (`core/freeform.ts`): a small face that runs on into the freeform one, no
   sharper than that folds inside, over more than half of its border.
4. **The solid.** Each face is trimmed on its surface by its edges, and the
   faces are sewn together. An edge is laid where the two faces' surfaces
   meet (`core/edges.ts`): the mesh's corners along it are moved onto both,
   which the file's rounding left a hair off, and points between them are
   found the same way, so that both faces get one curve and not each its own.
   The sewing is tried from the closest reach up, a hundred-thousandth of the
   part or less on an exact mesh: a web a thousandth of a millimetre thick
   stays one. A face the kernel will not trim on its surface, and one where
   the sewn shell stays open, is kept as its triangles, and the panel names
   it: a wrong face costs that face and not the part.

   Each shell of the mesh is sewn by itself. One inside another and wound the
   other way is a hollow of it, one clear of the others a body of its own,
   whichever way it is wound; a mesh that runs through itself is refused, which
   the kernel does not see, by how often it goes round places a hair off its
   triangles.

   Where they still will not sew shut and there are up to 80 surfaces, the
   space round the part is cut up by them instead and the
   pieces inside the mesh, by its winding number, put together. A strip that
   winds round a cylinder for more than a turn, as a thread's crest does, is
   trimmed in pieces of under a turn. A solid that is not valid is refused,
   and one whose volume is off the
   mesh's by more than the chords of its rounds and half a percent.
   A freeform face is kept as its triangles, each a flat face sewn to the
   rest, up to 5,000 in a solid with those of faces that would not be trimmed; the edges of the exact faces beside it are cut
   at the triangles' corners, and the sewing given the chord height between the
   two to close. A mesh with edges that more than two triangles meet at runs
   into itself, has no solid, and is said to.

Closing the openings (`core/openings.ts`) uses what fills holes in Mesh Tools
(`src/core/fill`), without its smoothing: no point is added, so that every
vertex stays one the CAD program wrote.

The fits are the workspace's own (`core/surfaces.ts`): an algebraic circle
fit for a cylinder seen down its axis; the point nearest every facet's plane
for a cone's apex; for a torus, the axis every normal line meets, then the
tube's circle in the plane through it. For a thread's flank
(`core/helicoid.ts`), a surface a screw motion carries along itself, the
motion every normal is square to gives the axis and the way along it per turn
in one step, and the seven figures are polished on the vertices. It is looked
for only on strips with an edge, and kept where it runs three quarters of a
turn. In the solid it is a B-spline surface, 64 cubic spans to a turn, within
a four-millionth of its distance from the axis: STEP has no helical surface.

Editing (`core/edit.ts`) never leaves a face in pieces that do not touch —
the solid's faces have one outline each — so one that falls apart becomes
several on the same surface.

### Not built yet

<!-- rebrand:off: ScanRuler's own site, named as theirs -->
ScanRuler's own STL to CAD (on scanruler.com, not in its open-source
repository) does more, which this does not have yet: freeform faces built as
B-splines.
<!-- rebrand:on -->

The networks of Reverse Engineering are fitted to a scan, within a scan's
tolerance. Here a B-spline would have to hold every vertex as closely as
the exact faces do and meet the exact faces along the edges
the mesh gives, or the solid does not sew. So the triangles are kept, which
are the file's own.

Of its own: a freeform face cut so coarsely that every patch of it lies on
some torus or cone is found as those, and does not sew; the solid is not saved in a project, only the faces it is built
from — build it again, or save the STEP file; a thread's run-out, where its
groove fades out, is found as whatever its small facets lie on; and a thread
whose flanks are curved is freeform.

### For an agent

`stl2cad.close_openings`, `stl2cad.find_faces`, `stl2cad.faces`,
`stl2cad.make_face`, `stl2cad.add_to_face`, `stl2cad.remove_from_face`,
`stl2cad.absorb_loose`, `stl2cad.build_solid`, `stl2cad.deviation`,
`stl2cad.stop` and `stl2cad.export_step`, and the guide `stl-to-cad`.
