<!-- SPDX-License-Identifier: AGPL-3.0-only -->

# Textures: lifting one off a scan and putting it on a part

Guiding principle: **a texture is a tile of heights in real size — say what it was lifted off, how sure the repeat is, and what the bake found it would break.**

The Texture workspace has two halves. **Capture** lifts a texture off a scan of a textured surface (a knurled grip, a leather grain, a cast finish), makes it tile and keeps it in the library. **Apply** puts textures from the library onto a part — an STL out of CAD or a scan — in layers, and bakes them into the mesh for export. The library is kept in the browser and carried in projects; a texture is saved and shared as a `.bananatex` file.

## 1. Capture: lift, tile, keep

1. Open the scan (`scan_open`) and read its bounds from `session_state`. Choose a box well inside the textured surface, away from where the texture ends — or have the person mark it with the brush.
2. `texture_capture_lift { box, base }` lifts the relief off its base surface (without `box`, the region marked). `auto` takes the simplest base that holds — plane, curved, cylinder, cone — and follows a freeform shape otherwise. Read the answer:
   - `depth` against `noise` (the scan's own scatter): a texture not well above the scatter cannot be lifted cleanly. The `warnings` say so in words, with what to do.
   - `base`: a knurled grip should come back `cylinder`; if it comes back `follow` or `curved`, say so and try `cylinder` by name.
3. `texture_capture_tile { mode }`:
   - `repeat` for a regular texture (knurl, ribs, a grid of dots): every repeat in the crop is stacked into the smallest tile its lattice closes, which averages the scan's noise away. If no lattice closes, it quilts instead and says `quiltedInstead`.
   - `quilt` for an irregular one (leather, a cast finish): the crop's edges are closed on themselves.
   - `cleanup` levels a tilt or bow left by the base, takes out waviness wider than a length, clips spikes, smooths noise finer than a width (`bilateral` keeps sharp steps), and sets the depth.
   - Read `stats`: `sa`/`sq` the roughness, `sz` the peak to valley, `maxSlopeDeg` the steepest slope, `narrowest` the finest feature — a texture finer than the part's print resolution will not print.
4. `texture_capture_keep { name }` puts it in the library.

## 2. Apply: layers, painting, export

1. Open the part. `texture_library` lists the textures; `texture_make_starter` makes a knurl, ribs, hexagons, dots, pyramids, stipple or leather to a size and depth.
2. `texture_layer_add { texture }` makes a layer of it — it covers nothing yet. A later layer covers an earlier one where both are painted (`blend: "add"` adds instead). `texture_layer_move` changes the order, `texture_layer_remove` takes one away.
   - A layer is painted point by point, and a part from CAD has points only at its corners. Its first layer gives it a finer copy to paint on, in the same step; `part.copy` in the answer says so. `texture_part { edge }` makes the copy finer or coarser, `texture_part { asItIs: true }` goes back to the part's own points. The part itself is never changed.
3. Say where it goes:
   - `texture_smart_find` reads the part for handles, knobs, levers and faces, and for what to keep clear (bores, threads, lettering, mating faces, the bed). `texture_smart_apply { part }` puts the active layer on one, a handle wrapped round its own axis in whole repeats so the seam closes. Check each part's `score` and `note`; a low score is a guess.
   - `texture_fill { at }` is the bucket: `surface` (to start) fills the whole plane, cylinder, cone or sphere under the place, or a flat CAD face; `angle` spreads while the surface turns less than the angle.
   - Every one of these is a step of the undo history: `history_undo` takes back a fill that went too far.
   - The brush is the person's: ask them to paint where the scores miss.
4. Say how it is laid on. A layer's first fill lays it flat onto a plane or round a cylinder by itself; `texture_layer_lay { layer, as }` changes it once something is painted:
   - `planar` for a flat face; `cylindrical` for a shaft or grip, in whole repeats with no seam; `unrolled` for a cylinder or cone where the texture's size must be true, with a seam.
   - `flattened` for any other patch with an edge: read `stretch.max`, the most a length is off, in per cent. Above about 10, paint smaller patches as layers of their own.
   - `triplanar` needs no fit and blurs on slopes.
   - `offBy` says how far the painted surface lies off the cylinder or cone; much more than the scan's scatter means the wrong shape.
   - `texture_layer_place { layer, at, along }` turns the texture so its width runs along a direction on the part — ribs along an axis, say — and `by` slides it. The answer's `along` and `across` are the directions it runs in now.
5. `texture_layer_set` sets `direction` (`out` raised, `in` cut in), `depth`, and the tile's `scale`, `rotation` and `offset`.
6. `texture_export_stl` bakes and answers the STL. The part is refined only where textured, the texture pressed in, and the flat areas reduced again. Read `findings`:
   - `thin-wall` — a wall the texture leaves too thin: make it shallower, cut it in less, or keep it off there.
   - `tight-round` — a round tighter than the texture is deep: it folds there.
   - `flipped`, `opened` — triangles backed off, or a closed part left open: say so.
   - Refused past the triangle budget: paint less, or make the texture larger.

## 3. What to say

- What was lifted (the base, the depth against the scatter) and how sure the repeat was.
- Which parts were textured, how (wrapped, planar), and what was kept clear.
- What the bake's checks found, and the triangle count of the file.
