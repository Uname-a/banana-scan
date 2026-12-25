<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# STL to CAD: an exported mesh back into a solid

The STL to CAD workspace takes an STL that was exported from CAD and gives
back a solid with every face on its exact surface, saved as STEP. It is for
a part whose CAD model is lost but whose STL is not. It is not for a scan:
a scan's vertices are measured, noise and all, and lie on no surface
exactly. Model a scan in the Reverse engineer instead.

## The steps

1. Open the STL (`scan.open`) and switch to the workspace
   (`workspace.set` `stl2cad`) if you want the person to watch.
2. A solid needs a mesh that closes. `stl2cad.close_openings` with
   `preview: true` says which openings it would close and which it would
   leave, and shows it; without, it closes them. Flat ones are closed whatever
   their size, others up to `size`. Look at one in `left` before raising
   `size` past it: the patch is the one that bends least, and may not be what
   the part had there. The mesh loaded stays as it is.
3. `stl2cad.find_faces` splits the mesh into the faces of the part, each
   named by its surface: plane, cylinder, cone, sphere, torus, helix (a
   thread's flank), or freeform.
   Its answer lists every face with its surface's figures in millimetres
   and degrees.
4. Where a face came out wrong, edit it: see "Editing the faces" below.
5. `stl2cad.build_solid` makes the faces into a solid. Read `valid`,
   `bodies` and the volume beside the mesh's: a solid within a fraction of
   a percent of the mesh's volume (a little more, since the mesh's facets
   cut the rounds' chords) is the part. `step.readBack` says the STEP file,
   written and opened again by the kernel, holds the same solid; when false,
   `step.why` says what came back instead.
   A mesh of several bodies gives them all, its hollows taken out. One that
   runs through itself is refused: join it in Mesh Tools first. A search or a
   build that takes too long is ended by `stl2cad.stop`, the faces kept.
6. `stl2cad.deviation` measures how far mesh and solid lie apart and paints
   it. `on: mesh` holds every vertex of the mesh to the solid: with every
   face right, `within` is 1 and `farthest` a few micrometres at the most.
   `on: solid` holds the solid's surface to the mesh, and reads the chord
   height the export cut its rounds with; more than that, at a place of
   `places`, is a face on the wrong surface there. Positive is the mesh
   outside the solid.
7. `stl2cad.export_step` gives the STEP file (AP214, millimetres). It refuses
   one that did not read back.

## Judging the faces

- **Freeform faces are kept as triangles.** A freeform face is one no simple
  surface holds: a spline surface in the CAD model, or a round cut so
  coarsely that its facets meet at sharper angles than `smoothDeg` (40° by
  default). For the second, find the faces again with a larger `smoothDeg`
  — 60° takes most coarse exports. A real spline surface is not fitted:
  `stl2cad.build_solid` keeps the face's triangles in the solid, each a flat
  face, and says how many in `facets`. Say so to the user: those faces are
  the mesh's, not the CAD model's. The same goes for the faces in
  `keptFaces`, on a simple surface the kernel could not trim them on. Past
  5,000 triangles it is refused. Where
  the faces will not sew, look for a small cone or torus at the freeform
  face's border and merge it with `stl2cad.make_face`, kind `freeform`.
- **Too many small faces of one kind** — tens of little cylinders round a
  fillet — mean a round was not taken whole. Try a larger `tolerance`. By
  default it is measured from the mesh, and `tolerance` in the answer says
  what came out: some 0.00001 mm for an STL straight from CAD, a few
  thousandths where the file's numbers were rounded.
- `farthest` on each face is how far its farthest vertex lies off the
  surface. On a mesh exported from CAD it is far below a micrometre; much
  more than that is a face read on the wrong surface.

- A thread's two flanks are two `helix` faces with its `lead` (mm along the
  axis per turn), `hand` and `flankAngle` (30° for a metric thread); its
  crest and root are cylinders. Hundreds of little faces along a thread mean
  its flanks were not found: a larger `tolerance`, or `stl2cad.make_face`
  with `grow` from a point on one flank and kind `helix`.

## Editing the faces

Each edit is one step of the undo history. What it works on is said by
`faces` (whole faces, by id) and `at` (points on the part, each taking its
`unit`: the whole `face` there, the `flat` patch, or one `triangle`);
`grow` adds all that is reached over smooth edges.

- `stl2cad.make_face` puts it on one new face: two faces' ids merge them.
  `kind: auto` takes the simplest surface that holds every vertex; a named
  kind is fitted whatever the distance, so read `farthest` after it.
- `stl2cad.add_to_face` gives it to a face that stands (`to`).
- `stl2cad.remove_from_face` leaves it on no face, and
  `stl2cad.absorb_loose` gives all such triangles to the faces beside them.
  No solid is built while a triangle is on none (`loose` over 0).

The faces are saved with the project and moved with an alignment. Opened on a
mesh that has changed they are left out, and `error` in the workspace's part
of `session.state` says so: find them again. The solid is not saved: build it
again.

An edit renumbers the faces: read `stl2cad.faces` before naming one again.

## How the solid is built

Each face is put on its surface and trimmed there by its edges, which the
mesh gives — an exported mesh's vertices lie on the CAD model's edges —
and the faces are sewn together (`route: sewn`). Where they will not sew
shut, the space round the part is cut up by the faces' surfaces and the
pieces inside the mesh put together (`route: cut`); that route cannot take
surfaces that touch tangentially, which every fillet does. A thread's flanks
are B-spline surfaces in the STEP file (`bspline` among the solid's faces),
within a four-millionth of their size of the true helical ones.
