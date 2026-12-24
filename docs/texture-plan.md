<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# Texture workspace — research and plan

Status: built in beta on branch `feature/texture` (2026-12-12), approved as
written — the questions in section 9 took the answers assumed there. Tried
in a browser on 2026-12-13 on the sample bracket (both halves end to end,
the export caught in the page); not yet on `dev`.

| State | Items |
|---|---|
| Built | T1, T2, T3–T8, T10, T13–T20, T22–T25, T27, T29, T31–T35, T37–T40, T42, T44–T46 |
| Built, a first form | T9 (marked region or a box; no whole-scan choice), T11 (no colour ramp legend), T12 (no `picture`), T21 (PNG and JPEG in, PNG out; no ideaMaker `.texture`), T26 (no hardness), T28 (core whole; in the panel only keep-clear, the bed and the edge guard), T30 (the part coloured by height; no displaced preview mesh), T36 (STL only; no "use as the scan" or "compare with the original"), T41 (one part at a time), T43 (guide; no `texture.fill { part }`, smart_apply instead) |
| Not built | T47 |

Open problems noted while building and in the browser check:

- **Preview.** It reads each vertex blurred over two of its edges, so detail
  finer than the points fades to its average: a 1.5 mm knurl on the sample's
  0.37 mm points shows as an even colour, plain at 400 %. The too-fine note
  fires only when the blur takes more than half the spread, which this knurl
  does not reach; the status line always gives the spacing.
- **Bake edge.** The refinement's edge (half the run a feature takes to
  rise) gives a 1.5 mm knurl about four points a period: its V-grooves come
  out rounded. A finer rule costs triangles fast; not decided.

- **Capture.** A cone is unrolled true only at its middle ring (`stretched`
  warns past 5 %); a full turn's seam is closed to within half a cell; a
  plane or curved base reads steep slopes foreshortened (`steep` warns past
  35°) and misses undercuts; the inside of a bore is untested.
- **Tile and cleanup.** Median and bilateral denoise cost the window's area
  per cell: wide ones on a large tile take seconds (they run in the worker).
  The narrowest-feature readout reads a few per cent wide with only a few
  repeats; the steepest slope is a plain maximum, so denoise first.
- **Apply.** A texture cut in at a convex sharp edge (or raised at a concave
  one) deeper than about an edge length is backed off there by the fold
  guard, so the edge ends shallower than its faces: the edge guard is the
  remedy until a trimmed offset is built. Surface distance reads up to 0.7
  of the true path round a fold. With a rotation, cylindrical and wrapped
  repeats do not close.
- **Smart tool.** Read on test shapes only, not yet on real scans; about 3 s
  for 335,000 triangles in the worker, so a few million wants a reduced
  copy. Tapped threads and lettering on curved faces are not
  found.

The request: open a scan of a textured surface, lift the texture off it with
tools and clean it up, save it in a form that can be loaded again, then open
an STL and paint the texture onto it with a brush, a bucket and a smart tool
that knows a handle when it sees one — and export the textured part. It gets
its own tab in the top bar beside the Reverse engineer (scan to CAD), in the
app's theme.

Items are numbered T1–T47 in phases 0–7; proposals beyond the request are
P1–P16 (section 8); questions for the owner are Q1–Q9 (section 9).

## 1. The main decisions

1. **A new plugin, `plugins/texture/`**, with the workspace id `texture` and
   the tab label **Texture**, at `order: 15`. The plugin tabs sort by order,
   the Reverse engineer is 10 and Mesh Tools 20, so the tab stands directly
   to the right of the Reverse engineer. It ships marked `beta` (switched on
   in Settings) until phase 5 is done, so a half-built workspace never shows
   by default and stays out of the headless engine.
2. **One workspace, two halves, a library between them.** *Capture* turns a
   scan into a texture. *Apply* paints textures onto a part. The library
   (saved in the browser, and as files) is what carries a texture from one
   to the other, so the texture scan and the part never need to be open at
   once: both open in the scan slot the app already has, one after the other.
3. **A texture is a height map in real units.** Heights in millimetres over
   a rectangular tile whose width and height are in millimetres, so a
   texture goes onto another part at the size and depth it was scanned at
   unless the user changes them.
4. **The file is `.bananatex`: a plain zip** holding a JSON manifest and a
   16-bit greyscale PNG (section 5). Same reasoning as the project file: any
   archive tool opens it, any image tool shows the height map, and the PNG
   alone works in other texturing tools.
5. **Painting reuses the app's marking tools** (brush, window, lasso, erase,
   invert) on a copy of the part cut fine enough to paint, and the bucket is
   the flood by surface angle the app already has. The smart tool is new,
   built on the app's own segmentation, wall-thickness and curvature code.
6. **Nothing is copied from stlTexturizer (BumpMesh).** Its licence would
   allow it; this repository's own dependency policy does not (section 3).
   Every feature of it worth having is listed there with how it would be
   built here from the maths.
7. **Every step is also an agent command** (`texture.*`), the panel's own
   code path, as Mesh Tools and the Reverse engineer do it.

## 2. What Banana Scan already has to build on

Read in the source on 2026-12-12 (branch state: `dev` at 0.11.2 plus
unreleased work).

| Need | What is there | Where |
|---|---|---|
| A workspace tab, panel, stage, split view, clicks, hover, marking, colouring of the scan | The plugin extension points | `src/plugins/api.ts`, `plugins/README.md` |
| The tab's place | Core tabs, then plugin tabs sorted by `order` | `src/ui/TopBar.tsx` (`workspaceTabs`) |
| Opening the scan or the part | STL, PLY, OBJ, 3MF, PTX and STEP all open in the scan slot | `src/core/formats.ts`, `src/app/scanImport.ts` |
| Heights of a scan over a grid, seen along an axis or square onto a plane | `scan.heightmap` and its ray grids | `src/commands/core/scan.ts`, `src/core/geometry/rayGrid.ts`, `scanQa.ts` |
| The fine relief with the underlying shape taken off | `reliefGrid` (a plane fitted round each cell, Gaussian weights), `cellNoise`, warp removal | `src/core/geometry/heightGrid.ts` |
| A base surface under a patch | Plane, bilinear and quadric height fits ranked by RMS | `src/core/fit/heightSurface.ts` (`scan.fit_surface`) |
| A cylinder or cone under a patch | Element fits and region growing from a seed | `src/core/fit/cylinder.ts`, `cone.ts`, `regionGrow.ts` |
| Scan noise | `localNoise`, `cellNoise` | `src/core/geometry/scanQa.ts`, `heightGrid.ts` |
| Marking surface by hand | Brush (diameter in mm), window, lasso, erase, invert, back faces; one mask per vertex in the scene | `src/state/markStore.ts`, `src/viewer/marking.ts`, `src/ui/MarkTools.tsx` |
| Naming surface without a mouse | Box, sphere, vertex list, facing a direction | `src/core/mesh/select.ts` (`mesh.mark`; moved by T3) |
| Bucket fill | `floodByNormal`: a flood from a seed bounded by the turn between neighbouring normals | `src/core/fit/regionGrow.ts` |
| Fill a whole fitted face | `growPlaneRegion`, `growCylinderRegion`, `growConeRegion`, `growSphereRegion`, `growTorusRegion` | `src/core/fit/regionGrow.ts` |
| Every flat face at once, round surfaces joined into runs | `segmentPlanes`, `curvedRuns` (`scan.segment`) | `src/core/fit/segment.ts` |
| How the surface bends, per vertex | Principal curvatures and directions, convex / concave / saddle | `src/core/geometry/principalCurvature.ts` (`scan.curvature`) |
| Local thickness, per vertex | Rays along the inward normal | `src/core/thickness/thickness.ts` |
| Sharp edges | Crease grouping by dihedral angle | `src/core/geometry/crease.ts` |
| Sections along an axis, outlines | Section cuts and outline tracing | `src/core/section/`, `src/core/geometry/outline.ts` |
| Cutting a coarse CAD mesh fine | Densify (edge midpoints, stays closed) | `src/core/mesh/densify.ts` (moved by T3) |
| Moving a surface along its normals with sharp edges kept | The even move behind Shrink / expand | `src/core/mesh/evenMove.ts` (moved by T3), `plugins/mesh-tools/core/offset.ts` |
| Laying a curved surface flat | Unroll (cylinder, cone) and flatten (conformal, then as rigid as possible) — on `feature/unroll-flatten`, not yet on `dev` | `plugins/mesh-tools/core/unroll.ts`, `flatten.ts` |
| Reducing triangles within a tolerance | `meshoptimizer` (MIT, already a dependency) | `plugins/mesh-tools/core/reduce.ts` |
| Closed or open, shells | `closedShells`, `openEdges` | `src/core/geometry/` |
| Heavy work off the main thread | The mesh worker's plugin part | `src/core/workerPluginApi.ts`, `plugins/<id>/worker.ts` |
| Export | Binary STL, STL in inches, 3MF | `src/core/exportMesh.ts`, `exportStl.ts`, `export3mf.ts` |
| Another version of the scan put in place | `swapScan`, `remapScan`, the edited copy | `src/app/scanSwap.ts`, `plugins/mesh-tools/state/editedCopy.ts` |
| Project file, undo, agent commands, guides, readout | The registries a plugin fills from `install()` | `plugins/README.md` table |
| Zip | `fflate` (MIT, already a dependency) | `src/core/project/archive.ts` |
| Theme | CSS variables for light and dark, `Panel`, `NumberField`, the display units | `src/styles.css`, `src/ui/`, `src/core/units.ts` |
| Agent access | A plugin's commands reach an agent as `texture_*` tools from the connected page; `mcp/src/commands.json` lists only the core commands, so it does not change | `mcp/src/tools.js`, `tests/mcpCommands.test.ts` |

Two things are missing and are small additions to the app itself:

- **A plugin's own file kind.** `src/app/openAny.ts` routes a dropped file to
  the project, the image, the reference or the scan and has no way to hand a
  `.bananatex` to a plugin (T6).
- **Code shared between two plugins.** A plugin may not import from another
  (a build must stand with any plugin or none), and densify, the region
  selector and the even move live in Mesh Tools. They move to `src/core/`
  (T3).

<!-- rebrand:off -->
## 3. stlTexturizer (BumpMesh) — what it has, and what can come over

Read at its release 1.5.5 (2026-12-12): README, changelog, CONTRIBUTING, the
design notes in CONTEXT.md and the file headers.

### Licence

- **Code: GNU AGPL-3.0-only**, copyright "CNCKitchen (Stefan Hermann) and
  contributors". Its CONTRIBUTING.md takes contributions under the same
  licence and names no contributor agreement.
- **Law:** AGPL-3.0-only code may be copied into Banana Scan, which is
  AGPL-3.0-only too, with its notices kept.
- **This repository's own rule says no all the same.** CONTRIBUTING.md
  section 2 and AGENTS.md: never "AGPL code we don't own", and never an
  algorithm transcribed from such a project — implement from the paper or
  the maths and say so in the pull request. The one recorded exception is
  `meshstep`, by the author of the code this fork is built on, because a
  commercial exception from him could cover it. stlTexturizer is by the same
  author but has outside contributors with no agreement on record, so that
  reasoning does not carry over without asking him.
- **So the plan is: ideas only, own code.** Whether to record a second
  exception is the owner's call (Q1). Nothing below depends on it.
- **Texture images:** mixed. Some are from Hero Patterns (CC BY 4.0), some
  from ambientCG and Poly Haven (CC0), six were made with Filter Forge, the
  rest are the project's own under its AGPL. None are taken from that
  repository. Banana Scan ships textures it generates by formula (T22); a
  user can still load any image they have the right to use.
- This plan was written from the documents named above; no code was copied
  into it, and each item below names the public method it is to be built
  from. Whoever builds it should not work from that project's source.

### Feature by feature

| stlTexturizer feature | Bring it in? | How here | Reuse |
|---|---|---|---|
| 101 built-in seamless textures in a gallery, search, favourites | The gallery yes, the images no | Library grid (T20) over the user's own textures and a generated starter set (T22) | Idea only; images not taken |
| Custom texture from an image | Yes | PNG / JPEG as a height map, asking its size and depth (T21) | Idea only |
| ideaMaker `.texture` files | Optional | A reader for the format, which is JSON with a PNG inside (T21) | A file format, read from its own description |
| Texture smoothing (blur), invert | Yes | Cleanup steps (T16) | Idea only |
| Projections: triplanar, box, cylindrical with cap angle, spherical, planar XY / XZ / YZ | Yes | Triplanar, planar and cylindrical first (T29); box and spherical after (P1) | Idea only; these are textbook mappings |
| Outline wrap (pattern runs unbroken round a box-like part, whole repeats) | Yes, differently | Wrap round the part's own axis by arc length along its sections, whole repeats (T42), and follow-the-surface mapping by unroll and flatten (T44) | Idea only |
| Stamp mode, surface-normal projection (a logo placed once) | Later | A decal laid by a local flattening round the click (P2) | Idea only |
| Scale U/V, offset, rotation | Yes | Per layer (T25); scale defaults to true size | Idea only |
| Seam blend strength and band (box, cylindrical) | With those mappings | Blend band between projection faces (P1) | Idea only |
| Amplitude; symmetric displacement (mid grey neutral) | Yes | Depth in mm; outward, inward or both ways about a zero level (T25, T33) | Idea only |
| Live 3D displacement preview | Yes | A displaced preview mesh built in the worker (T30); a shader preview later (P3) | Idea only |
| Warning when depth is large against the model | Yes, stronger | Checked against the wall thickness and the concave radius where the texture goes (T34) | Own, on Banana Scan's maps |
| Texture layers (up to four), cover or add, bake | Yes | Layers with cover / add (T25), baked at Apply (T33) | Idea only |
| Angle masking of top and bottom faces | Yes | Mask helper (T28) | Idea only |
| Circle brush, erase, clear | Yes | The app's marking tools (T26) | Banana Scan's own |
| Precision brush that refines the mesh under the stroke | Later | First a part cut evenly fine (T24); refinement only under the stroke after (P4) | Idea only; build from red-green subdivision, not from its paint tree or PrusaSlicer's |
| Brush hardness (soft edge) | Yes | Mask weights fading across the rim (T26) | Idea only |
| Single-triangle brush | No | Not needed once the part is cut fine | — |
| Bucket fill up to a dihedral-angle threshold | Yes | `floodByNormal` with an angle slider (T27) | Banana Scan's own |
| Include-only and exclude painting | Yes | A layer's mask is include; an "off limits" mask excludes for all layers (T28) | Idea only |
| Smooth mask: falloff distance and curve | Yes | Falloff by distance to the mask's edge, linear / S / ease (T28, T33) | Idea only |
| Adaptive subdivision that respects sharp edges, triangle cap | Yes | Densify only where textured, with an estimate and a budget first (T32) | Banana Scan's own densify |
| "Smart" resolution from the texture's detail | Yes | Edge length from the texture's pixel size and steepest slope, which are known in mm here (T32) | Idea only |
| QEM decimation with boundary protection | Yes | `meshoptimizer` within a tolerance, untextured faces locked (T35) | MIT dependency already in use |
| Mesh regularisation (sliver collapse) | Maybe | Only if T35 leaves slivers (P5) | Idea only |
| Preserve untextured surfaces exactly | Yes | Their vertices locked through refine and reduce (T32, T35) | Idea only |
| Smooth bottom (keep the bed face flat) | Yes | Mask helper and a snap of near-bed vertices (T28) | Idea only |
| Sharp-edge handling (mitre, no notch at edges) | Yes | The even move generalised to a varying distance (T33) | Banana Scan's own `evenMove` |
| Mesh check (open edges, shells) | Already there | `scan.qa`, `closedShells`, Mesh Tools | Banana Scan's own |
| Section view, masking inside hollow parts | Later | The app's section cut while painting (P6) | Idea only |
| Wireframe, mesh info, grid, SpaceMouse, place on face | Already there | View bar, status strip, `spaceMouse.ts`, alignment | Banana Scan's own |
| STL, OBJ, 3MF, STEP in; open from a link | Already there | The scan slot, `addressOpen.ts` | Banana Scan's own |
| Binary STL and 3MF out, with progress | Yes | `buildMeshFile` (T36) | Banana Scan's own |
| `.bumpmesh` project files, undo / redo | Own equivalents | The `.bananascan` project section and the undo history (T5, T37) | Not read or written |
| Light / dark theme | Already there | The app's theme | Banana Scan's own |
| 17 languages | No | The app is English only | — |

What Banana Scan adds that it does not have: lifting a texture off a real
scan, textures in true millimetres, the feature-aware tool, and checks of
the result against the part's wall thickness and against the original.
<!-- rebrand:on -->

## 4. Where it goes in the UI

**Top bar.** The tabs become: 3D Measure · Surface Deviation · Wall
Thickness · 2D Measure · Reverse engineer · **Texture** · Mesh Tools. The
tab is a `WorkspaceTab` like the others: a 16 px line icon in the app's icon
set (a new `wsTexture` in `src/ui/icons.tsx`, a small knurl pattern), the
label, and the tooltip "Lift a texture off a scan, clean it up, and paint it
onto a part". Seven tabs is one more than today, so the bar's folding at
narrow widths (`.top[data-fold]` in `src/styles.css`) is checked (T2).

**Panel** (right, `Panel` and the `group` / `sec-head` / `kindrow` classes
Mesh Tools uses, the app's fonts and colour variables, both themes; lengths
through the display units, never a literal unit):

- A switch at the top: **Capture** | **Apply**.
- *Capture*: 1 Region and base surface · 2 Tile · 3 Clean up · 4 Save.
  Each a tool card, worked top to bottom, each with its readout.
- *Apply*: the layer list (texture thumbnail, depth, visibility) · the paint
  tools (Brush, Bucket, Smart, with the marking tools' own controls) · the
  layer's mapping and depth · Apply and Export.
- The **library** opens from either half as a grid of thumbnails.

**Stage.**

- *Capture*: the 3D view on the left with the marked region tinted; on the
  right (the `split` extension point) a 2D height view of the texture: crop
  handles, the tile outlined, a 3×3 repeat preview, a colour scale in the
  display units.
- *Apply*: the part, layers tinted in their colours while painting, the
  displaced preview when Preview is on; the hover chip names what the Smart
  tool sees under the cursor ("Handle · 112 long · Ø 32").

**Start pane** (no model open): "Open a scan of a texture, or a part to put
one on", with the two halves explained in a line each.

## 5. The texture file

**`name.bananatex` — a zip (deflate, via `fflate`) with:**

| Member | What |
|---|---|
| `texture.json` | The manifest, below |
| `height.png` | The tile: 16-bit greyscale PNG, linear, 0 = `depth.min`, 65535 = `depth.max` |
| `preview.png` | A small shaded picture for the library, 8-bit |
| `raw.f32` (optional) | The height grid as extracted, before cleanup, little-endian float32 in mm, NaN where the scan had nothing |

```json
{
  "format": "bananatex",
  "version": 1,
  "name": "Hammer grip",
  "tile": { "width": 12.5, "height": 8.0, "cols": 500, "rows": 320 },
  "depth": { "min": -0.18, "max": 0.22, "zero": "mean" },
  "tiles": { "u": true, "v": true },
  "period": { "a": [2.5, 0.0], "b": [1.25, 2.0], "confidence": 0.93 },
  "stats": { "sa": 0.071, "sq": 0.088, "sz": 0.40, "maxSlopeDeg": 48 },
  "source": { "scan": "grip-scan.ply", "base": "cylinder", "cell": 0.025, "noise": 0.012, "app": "0.12.0", "made": "2026-12-12" },
  "recipe": [ { "step": "level", "order": 2 }, { "step": "denoise", "kind": "gaussian", "cutoff": 0.08 } ],
  "raw": { "file": "raw.f32", "cols": 640, "rows": 400, "cell": 0.025 },
  "credit": { "author": "", "licence": "" }
}
```

All lengths in millimetres, as the agent API and the project file have them.

**Why this.**

- *Loads again and goes onto another part at true size:* the tile's size and
  the depth range are in the manifest, which a bare image cannot say.
- *Enough depth resolution:* 16 bits is 65 536 levels — 0.006 µm steps on a
  0.4 mm deep texture. An 8-bit image has 256, which shows as terraces.
- *Opens anywhere:* it is a zip with a PNG in it. The PNG alone is a height
  map other texturing tools take.
- *No new dependency:* a browser's canvas reads PNG at 8 bits only, so a
  small 16-bit greyscale PNG reader and writer is written from the PNG
  specification over `fflate`'s inflate and deflate (T19).
- *Cleanup can be redone:* with `raw.f32` and the recipe, a texture can be
  opened in Capture again and cleaned differently. Left out, the file is a
  few hundred kilobytes.
- *Not EXR or TIFF:* both need a decoder the app does not have.
- *The source scan is never embedded:* a texture file may be shared, the
  scan it came from stays the user's.

Also read: PNG and JPEG height maps (asking size and depth). Also written:
the bare 16-bit or 8-bit PNG.

## 6. The items, by phase

Each phase ends in something a person can use and test. "Core" means
numerical code with no DOM and no Three.js scene objects, as the repository
requires, in `plugins/texture/core/`.

### Phase 0 — the workspace shell

- **T1 The plugin and its tab.** `plugins/texture/plugin.ts` (id `texture`,
  `beta: true`, workspace order 15), `app/useTexturePlugin.tsx`,
  `ui/TexturePanel.tsx` with the Capture | Apply switch, `ui/texture.css`,
  `state/textureStore.ts`. New icon `wsTexture` in `src/ui/icons.tsx`. A row
  in `plugins/README.md`.
- **T2 Top bar with seven tabs.** Check and adjust the fold rules in
  `src/styles.css`; a browser check at narrow widths.
- **T3 Shared mesh code into the app's core.** Move, unchanged, from
  `plugins/mesh-tools/core/` to `src/core/mesh/`: `densify.ts`, `select.ts`
  with the `MeshRegion` type, `evenMove.ts` with `meshCorners.ts`, and
  `meanEdgeLength` out of `smooth.ts`. Mesh Tools imports them from there;
  its tests keep passing. Unroll and flatten follow in T44, once they are on
  `dev`. Best done when no other branch has Mesh Tools open (Q8).
- **T4 The worker part.** `plugins/texture/worker.ts` and
  `core/protocol.ts`: extraction, filtering and baking run in the mesh
  worker with progress lines.
- **T5 The registries.** `registerHistory` (settings, layers; the big
  buffers kept outside the store, as Mesh Tools keeps its edited copy),
  `registerProjectSection` (`app/projectSection.ts`), `registerStateSection`
  (`plugins.texture`), `registerBusy`, `registerCommands('texture', …)`
  with an empty list to start.
- **T6 A plugin's own file kind.** A small registry in `src/app/openAny.ts`
  (exported through `src/plugins/api.ts`, documented in
  `plugins/README.md`): a plugin names an extension and takes the file. The
  texture plugin registers `.bananatex`: dropped anywhere, it lands in the
  library and the Texture tab opens.

### Phase 1 — Capture: lift the relief off the scan

- **T7 The height field.** `core/heightField.ts`: the grid type (cols, rows,
  cell in mm, float32 heights, NaN for nothing), resampling, statistics.
  `core/extract.ts`: heights sampled by parallel rays square onto a frame,
  on the app's ray grids; the cell suggested from the scan's mean edge
  length.
- **T8 The base surface** — what is shape and what is texture.
  `core/baseSurface.ts`, four choices and an automatic pick of the simplest
  that holds: *plane* (a flat swatch), *curved* (the quadric of
  `heightSurface.ts`), *cylinder or cone* (a fitted element; the surface is
  sampled over arc length × height, so a knurled handle unrolls true to
  size), *follow the shape* (`reliefGrid` with a width the user sets: what
  is wider than it is shape, what is narrower is texture).
- **T9 The region.** The app's marking tools mark the textured surface
  (`marking` in the plugin's runtime, in the texture's colour); or a box; or
  the whole scan. A rotatable crop rectangle on the height view refines it.
- **T10 Is there a texture to lift?** The relief's depth against the scan's
  noise (`cellNoise`, `localNoise`), the share of empty cells, and cells per
  repeat. Plain warnings: "The texture is 0.06 deep and the scan's scatter
  is 0.03: expect a rough result."
- **T11 The height view.** `ui/HeightView.tsx` in the `split` slot: the map
  shaded or colour-ramped (`src/core/field/colormap.ts`), pan and zoom, crop
  handles, the reading under the cursor, the 3×3 repeat preview.
- **T12 Commands.** `texture.extract { region, base, cell }` answering the
  grid's size, depth, noise and warnings, with `picture: true` for the map;
  the readout's `plugins.texture.capture`.

### Phase 2 — Capture: make it tile, clean it up

- **T13 Find the repeat.** `core/fft.ts` (a radix-2 FFT, own code) and
  `core/period.ts`: the autocorrelation's peaks give the two vectors a
  regular pattern repeats by (knurl, weave, ribs), with a confidence. Shown
  as a lattice over the height view; the user can nudge it.
- **T14 A tile from the repeat.** `core/tile.ts`: crop to whole repeats and
  resample so the tile is a rectangle that closes exactly. **Stack the
  repeats:** every repeat in the region is laid over the others and the
  median taken, so scanner noise and a local dent drop out — the cleanest
  texture a noisy scan can give.
- **T15 Textures with no repeat** (leather, stipple, cast surfaces). Close
  the tile by a cut of least difference through the overlap of its opposite
  edges (image quilting, Efros and Freeman 2001), with a cross-fade as the
  simple fallback. The step across each seam is reported as a number and
  shown in the 3×3 preview.
- **T16 Cleanup, as a recipe.** `core/clean.ts`. An ordered list of steps,
  each re-run from the raw grid, so any can be changed or removed later:
  - *Level:* take out tilt, bow (a second-order surface), or everything
    wider than a cut-off (the Gaussian filter of ISO 16610-21).
  - *Noise:* Gaussian, median, or edge-keeping (bilateral) smoothing, by a
    width in mm.
  - *Spikes:* clip outliers beyond a percentile.
  - *Holes:* empty cells filled from their rim by diffusion.
  - *Seams:* T15's blend width.
  - *Depth:* scale, or set the peak-to-valley outright; clamp; invert;
    choose the zero level (mean, valley floor, peak).
  - *Scale and shape:* resample to another tile size, rotate by 90°, mirror,
    make symmetric.
- **T17 Readouts.** Sa, Sq, Sz, peak to valley, tile size, the steepest
  slope and the narrowest feature — the last two say whether a printer can
  make it.
- **T18 Commands and undo.** `texture.tile`, `texture.clean { steps }`;
  each change one undo step. *Built 2026-12-24
  (`app/textureHistory.ts`): the layers, their order and masks, what is
  kept clear and the part's copy are one section of the history, the
  texture being made another; the library, which outlives the session, is
  not in it. The two commands are the one `texture.capture_tile { mode,
  cleanup }`; `texture.layer_move` and `texture.layer_remove` came with
  it.*

### Phase 3 — Save, load, library

- **T19 The file.** `core/textureFile.ts`, `core/png16.ts`. Reading checks
  sizes before inflating, as the project file does
  (`src/core/parsers/archiveLimits.ts`).
- **T20 The library.** `app/library.ts`: textures kept in the browser
  (IndexedDB) under "My textures"; `ui/LibraryGrid.tsx` with thumbnails,
  rename, delete, save as file, open from file. A project keeps the
  textures its layers use inside the `.bananascan`.
- **T21 Other formats.** PNG / JPEG in (size and depth asked), PNG out;
  optionally ideaMaker `.texture` in.
- **T22 A starter set, generated.** `core/procedural.ts`: diamond knurl,
  straight ribs, hexagons, dots, pyramids, stipple, a leather-like noise —
  made by formula at any size and depth, so nothing with a licence of its
  own ships.
- **T23 Commands.** `texture.save` (answers the file), `texture.open
  { bytes }`, `texture.library`.

### Phase 4 — Apply: paint

- **T24 A part fine enough to paint.** An STL out of CAD has vertices only
  on its edges, and the marking tools mark vertices. Entering Apply cuts a
  working copy with the shared densify to a paint resolution (suggested from
  the part's size, shown with its triangle count, capped), keeps the map
  back to the original, and leaves the original untouched. A dense scan is
  used as it is. *Built 2026-12-24 (`core/partCut.ts`,
  `app/workingPart.ts`): made with the first layer of a coarse part rather
  than on entering Apply, in the same undo step, and changed in the **Paint
  on** card or by `texture.part`. A part is coarse when 5 % of its area is in
  triangles with an edge over four times the spacing it would be cut to,
  1/250 of its diagonal (0.1 to 2 mm); 250,000 triangles unasked, 1.5
  million at most. What is kept is how it was cut — each added vertex the
  middle of two others — so it holds through an alignment and a change of
  scale, and a project carries it. An edit of the scan taken into use drops
  it; the layers keep what they covered of the scan's own vertices.*
- **T25 Layers.** `state/layers.ts`: each layer has a texture, a mapping,
  scale / rotation / offset, depth, a direction (outward, inward, both), a
  blend (cover or add), a falloff, and a mask — one weight per vertex. No
  fixed limit of four.
- **T26 Brush.** The app's brush, window and lasso lay the active layer's
  mask (`marking`, `paintChange`), with erase, invert and back faces as
  everywhere. A hardness setting fades the weights across the brush's rim.
- **T27 Bucket.** A click floods from the vertex under it across faces that
  turn less than an angle (slider, 30° to start): on a CAD part, one face.
  A second mode fills the whole fitted surface under the click — the plane,
  cylinder, cone, sphere or torus the app's region growing finds — so a
  round grip fills in one click however it is faceted.
- **T28 Mask helpers.** Grow or shrink by a distance, invert, clear; angle
  masks for faces near the top or the bottom; "keep the bed face flat";
  an edge guard that holds the texture a set distance off sharp edges
  (`crease.ts`) and open rims (`openEdges.ts`); an "off limits" mask no
  layer may enter; the falloff's distance and curve.
- **T29 Mapping, first set.** `core/mapping.ts`, `core/sample.ts` (bicubic,
  with coarser levels so a coarse mesh does not alias): *triplanar* (the
  default, any shape), *planar* by a picked or fitted plane, *cylindrical*
  about a fitted axis with a whole number of repeats round it.
- **T30 Preview.** A displaced copy at preview resolution, built in the
  worker a moment after the last change and drawn as the plugin's own layer
  (`SceneManager.addLayer`, the scan put away with `hideScan`). Masks tint
  the part through `field` while painting.
- **T31 Commands.** `texture.layer_add / layer_update / layer_remove`,
  `texture.mark { region }` (as `mesh.mark` names a region),
  `texture.fill { at, angle | surface }`, `texture.inspect`.

### Phase 5 — Apply: bake and export

- **T32 Refine where textured.** `core/refine.ts`: the masked faces and a
  ring round them cut until edges are no longer than the texture needs (from
  its pixel size and steepest slope); untextured faces left alone. The
  triangle count is estimated first and shown; a budget stops a run that
  would not fit in memory and says what resolution would.
- **T33 Displace.** `core/displace.ts`: each vertex moves along its normal
  by the layers' heights times their weights, composed in layer order. On a
  sharp edge it moves as the even move does, so both faces end at their own
  height and the edge is not notched. Weights fall to zero at the mask's
  edge by the falloff; open rims stay where they are.
- **T34 Guards, from the app's own maps.** Before baking: inward depth
  against the wall thickness there; depth against the concave radius there
  (a texture deeper than a fillet's radius folds). After: no triangle turned
  over (the move is backed off locally where one would be), and the part is
  as closed as it was (`closedShells`, `openEdges`). Each reported in words
  with where.
- **T35 Reduce, optional.** `meshoptimizer` within a tolerance that is a
  fraction of the depth, untextured faces locked, to a triangle or file-size
  target.
- **T36 Export, and two ways on.** `app/exportTextured.ts`: STL, STL in
  inches, 3MF through `buildMeshFile`. **Use as the scan** puts the textured
  part in the scan slot (`swapScan`) for the other workspaces. **Compare
  with the original** opens the original as the Deviation reference, so the
  deviation map shows the texture's depth everywhere.
- **T37 Commands and the project.** `texture.apply`, `texture.export`. The
  project section saves layers, masks and the working copy, and opens them
  again; a project opened in a build without the plugin keeps its part.
  Commands that need no viewport are marked `headless`.

### Phase 6 — The smart tool

The aim: hover a hand tool's handle, see it light up and named, click, and
it is textured, wrapped the right way round, clear of the ends.

- **T38 Faces.** `core/faces.ts`: the part split into surfaces a person
  would call faces — bounded by creases, with the strips of one round
  surface joined (`segmentPlanes`, `curvedRuns`, the crease groups).
- **T39 Parts.** `core/parts.ts`: the part split into limbs. Local thickness
  (the Wall Thickness rays) serves as a shape diameter — a handle is thick,
  a shaft thin — and limbs are cut apart along concave creases from the
  curvature map. Built from Shapira, Shamir and Cohen-Or 2008 (shape
  diameter function) and the minima rule (Hoffman and Richards 1984).
- **T40 What each part is.** `core/partClass.ts`: for each part its long
  axis (principal axes), its length, and sections along the axis
  (`src/core/section/`) giving the girth, how steady it is, and how round.
  Scored as: **handle** (long, steady girth a hand closes round, at an end
  of the part), **knob** (round, short, turned about its axis), **lever /
  trigger**, **flat face**, **bed face**, and things to leave alone:
  **bores**, **threads**, **fine detail** such as lettering (found as relief
  on a face) and **mating faces** (flat, small, ringed by holes). The scores'
  thresholds are in millimetres and in one table, tunable.
- **T41 The tool.** Hover highlights the part under the cursor and names it
  with its measures; a click fills it into the active layer; Ctrl-click adds
  another. A row of suggestions under the tools ("Texture the handle",
  "Texture the two grips") does it with no click on the model at all. The
  things to leave alone are kept out automatically, shown hatched, and can
  be overridden.
- **T42 Smart mapping.** A filled handle or knob is wrapped about its own
  axis by arc length along its sections, with a whole number of repeats so
  it closes without a seam, the pattern's grain along or across the axis,
  the texture faded out before the part's ends and held off its edges. A
  flat face gets a planar mapping square to it.
- **T43 Commands and the guide.** `texture.regions` answers the parts with
  kind, score and measures; `texture.fill { part }`. `guides/texture.md`
  (through `registerGuide`) tells an agent the whole workflow. An agent that
  can see `view.render` pictures can also name parts the scores miss.

### Phase 7 — Mapping that follows the surface

- **T44 Follow the surface.** Once unroll and flatten are on `dev`, move
  them to `src/core/mesh/` and add two mappings: *unrolled* for a region on
  a fitted cylinder or cone (no distortion at all), *flattened* for any
  painted patch (conformal, then as rigid as possible), with the stretch
  reported as Mesh Tools reports it.
  *As built:* both stand in `src/core/develop/`, where flatten already was,
  Mesh Tools' files handing them on. *Unrolled* is worked out per point
  (`core/mapping.ts`), the same layout as `unroll.ts` makes. *Flattened*
  (`core/follow.ts`) keeps in the layer only where it is held — a place, the
  normal and the texture's direction there — and is laid out again from
  what is painted, for the preview, the bake and the handle, the last eight
  kept in the worker. Only triangles painted at all three corners are laid
  out, the rim beyond them unfolded: a face filled up to its sharp edge
  would otherwise be stretched by the wall below it. A patch of 26,000
  points takes 1.3 s, of 102,000 10 s; over 200,000 it is refused.
- **T45 Texture direction.** A handle on the part to turn and slide the
  pattern in place.
  *As built:* the Place tool (`viewer/placeHandle.ts`,
  `app/placeTexture.ts`): the tile's outline true to size, a ring to turn by,
  a dot to slide by. `core/place.ts` reads which way the texture runs at a
  place, whatever the mapping, from the triangles round it. A drag is one
  step of undo. An agent has `texture.layer_lay` and `texture.layer_place`.
  Mappings are now moved with the part when it is aligned; before, they
  stayed behind. Triplanar still does: the axes lay it.
- **T46 Documentation.** `plugins/texture/README.md`, a chapter in
  `docs/manual.md`, a feature paragraph in `README.md`, `CHANGELOG.md`
  entries per phase under Unreleased.
- **T47 Out of beta.** Remove `beta: true` once phases 0–5 pass on real
  scans (Q5).

## 7. How each phase is tested

Unit tests in `plugins/texture/tests/` on shapes made by formula, where the
right answer is known; browser checks in `plugins/texture/scripts/`, listed
in `plugins/texture/ci.json`, making their own fixtures as the others do.
While building, run only the test files touched. Before handing back: the
plugin boundary check, the units check, `npm test`, the build, and
`npm run e2e:ci`, as AGENTS.md lists them.

| Phase | Tests |
|---|---|
| 0 | The plugin installs and the tab stands between Reverse engineer and Mesh Tools; `?plugins=none` still opens; with beta off nothing registers; Mesh Tools' own tests pass after the move (T3); a dropped `.bananatex` reaches the plugin; the boundary check passes |
| 1 | A plane, a tilted plane, a dome and a cylinder, each carrying a known height function (a sine grid, a pyramid knurl) plus noise: the extracted grid matches the function within a stated RMS for each base surface; the noise warning fires when depth is under twice the noise; `texture.extract` through the command bridge |
| 2 | The repeat of a known pattern found within 1 %, at several rotations; the tile's seam step under a threshold; stacking the repeats lowers the RMS error against the true function; each cleanup step against a hand-computed small grid; levelling removes a known tilt and bow exactly; holes filled without a step at their rim |
| 3 | Save and open returns every height to the 16-bit step and the manifest unchanged; a 16-bit PNG written here opens in a reference decoder and the reverse; an oversized or malformed zip is refused; the library survives a reload (browser check); generated textures tile exactly |
| 4 | A 12-triangle cube: densify keeps it closed; the bucket at 30° fills exactly one face, the fitted-surface fill a whole cylinder; the brush marks only inside its diameter; the edge guard keeps the set distance; each mapping returns known coordinates on a plane and a cylinder, and the cylindrical one closes |
| 5 | A plane textured with a known tile has the tile's heights; a cube stays closed with no triangle turned over, its edges not notched; both-ways displacement leaves the volume within a small tolerance; a thin wall and a tight fillet raise their warnings; the estimate is within 10 % of the triangles made; STL and 3MF open again with the same triangle count; the Deviation map of result against original shows the depth |
| 6 | Parts made by formula — a screwdriver (handle, shaft), a hammer, a knob on a plate, a bracket with no handle at all: the handle or knob is found and named, the bracket offers none; bores and a thread are kept out; the wrapped mapping closes with whole repeats. Then real scans (Q5) |
| 7 | An unrolled cylinder region maps with zero stretch; a flattened dome reports its stretch |

Real-scan acceptance, kept out of the repository like the other large scans:
one flat swatch, one textured handle, one hand tool as the part.

## 8. Proposals beyond the request

Not asked for; each stands alone and can be taken or left.

- **P1 Box and spherical mappings**, with a blend band between faces.
- **P2 Stamp.** Place a texture once — a logo, a label — laid flat on the
  surface under the click, moved and sized on the part.
- **P3 Shader preview.** Instant displacement in the view while a slider
  moves, in place of the short wait for T30's rebuilt copy. Touches
  `src/viewer/scanShader.ts`.
- **P4 A brush that refines only under the stroke**, so a large coarse part
  stays light until painted.
- **P5 Sliver clean-up** after refinement, if T35 leaves any.
- **P6 Paint inside.** The section cut held while painting, to reach inner
  surfaces.
- **P7 Printability.** Give the nozzle width and layer height: features too
  narrow to print and slopes too steep to print without support are shown
  on the texture, with a one-click filter that removes them.
- **P8 Fit allowance.** Outward-only or inward-only displacement with the
  nominal surface kept as the peaks or the valleys, so a textured grip still
  fits its mating part.
- **P9 Mirror painting** across the part's symmetry plane, which the app
  can already find.
- **P10 Grow a small sample.** Synthesise a larger tile from a small scanned
  patch (texture synthesis by quilting) when the scan holds less than one
  good repeat.
- **P11 Take the texture off.** The other half of extraction: the scan with
  its texture removed, as a smooth base to reverse engineer from.
- **P12 Clone straight across.** Carry a texture from a scan to the part
  with both open, without making a tile — for one-off irregular surfaces.
- **P13 Texture and part open together.** The texture scan held in a slot of
  the plugin's own, so the part need not be closed to lift a texture.
- **P14 Texture packs.** Several textures in one file, to share a set.
- **P15 Height brush.** Raise, lower and flatten by hand on the height view,
  to repair a damaged spot of a scanned texture.
- **P16 Colour as a guide.** A coloured scan's colours shown beside the
  heights, to help mark where one material ends.

## 9. Questions for the owner

- **Q1 Reuse from stlTexturizer.** Stay with "ideas only, own code" (the
  plan's assumption), or ask its author and record a second exception beside
  `meshstep`?
- **Q2 The tab's name.** "Texture" (assumed), or "Surface Texture" /
  "Texturize"? In this app "textured scan" already means a scan with colour.
- **Q3 The file's extension.** `.bananatex` (assumed)?
- **Q4 Beta first.** Ship it switched off until phase 5 is done (assumed),
  or visible from the first phase?
- **Q5 Real scans to test on.** Which textured surfaces and which hand tool
  can be scanned for the acceptance tests, and how deep are the textures?
  Reliefs shallower than about twice the scanner's noise will not lift
  cleanly without stacking repeats (T14).
- **Q6 What the smart tool must know first.** Handles and knobs (assumed) —
  or other parts too: triggers, levers, pedals, lids?
- **Q7 Order.** Capture first (phases 1–3) as written, or Apply first
  (phases 4–5 with the generated textures of T22), which gives a usable
  texturing tool sooner?
  *Answered 2026-12-12: Apply first.* The answer came after both halves
  were built in one go (see the status at the top), so it changed no order;
  it says which half to finish, try and take out of beta first.
- **Q8 When to move the shared code (T3).** Other branches have Mesh Tools
  open (`feature/unroll-flatten` and others); the move is safest right
  after they merge.
- **Q9 The limit on size.** How many triangles should an export be allowed
  (the plan assumes a budget of a few million, shown before the run)?

## 10. Sources the build works from

- Efros and Freeman, "Image quilting for texture synthesis and transfer",
  SIGGRAPH 2001 (T15, P10).
- ISO 16610-21, the Gaussian profile filter; ISO 25178-2 for Sa, Sq, Sz
  (T16, T17).
- Shapira, Shamir and Cohen-Or, "Consistent mesh partitioning and
  skeletonisation using the shape diameter function", The Visual Computer
  2008; Hoffman and Richards, "Parts of recognition", Cognition 1984 (T39).
- Lévy et al., "Least squares conformal maps", SIGGRAPH 2002; Liu et al., "A
  local/global approach to mesh parameterization", SGP 2008 — already the
  basis of Mesh Tools' flatten (T44).
- The PNG specification (W3C), for the 16-bit reader and writer (T19).
- Banana Scan's own code named in section 2.
