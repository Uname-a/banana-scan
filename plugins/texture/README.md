<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# Texture

The Texture workspace, as a plugin — see [../README.md](../README.md) for
what a plugin is. In beta: switched on in Settings. The plan it is built to,
with what is built and what is still to come, is
[docs/texture-plan.md](../../docs/texture-plan.md).

## Texture: lift a texture off a scan, put it on a part

The tab beside the Reverse engineer has two halves.

**Capture** turns a scan of a textured surface — a knurled grip, a leather
grain, a cast finish — into a texture: a tile of heights in real size.

1. Mark the textured surface with the brush, window or lasso and **Lift**.
   The shape under the texture, the *base*, is taken away: a plane, a gentle
   curve, a cylinder or cone (unrolled flat), or, on a freeform part,
   everything wider than the texture. **Auto** picks the simplest that holds.
   What was lifted is shown flat beside the part; a texture hardly deeper
   than the scan's own scatter, holes, too few repeats or a coarse scan are
   said in words.
2. Drag the crop rectangle on the flat view to keep the part wanted; its
   corners size and turn it.
3. **Repeat** finds the texture's lattice and stacks every repeat in the crop
   into the smallest tile it closes, averaging the scan's noise away.
   **Quilt** closes an irregular texture's edges on themselves, by a cut
   where the two edges differ least.
4. **Clean up**: level a tilt or bow, take out waviness, clip spikes, smooth
   noise (with sharp steps kept, if asked), set the depth.
5. **Make tile**, read its roughness, depth, steepest slope and finest
   feature, and **Add to library**.

**Apply** puts textures onto a part — an STL out of CAD, or a scan — in
layers. Pick a texture in the library and **Add layer**, then paint where it
goes. A part out of CAD has points only at its corners, none inside its faces
to paint on: its first layer gives it a finer copy to be painted on, with the
part itself left as it is. **Paint on** says how fine the copy is, changes
that, or goes back to the part's own points.

- **Brush** — the app's marking tools.
- **Bucket** — a click fills the whole plane, cylinder, cone or sphere under
  it (a round grip in one click however coarse its facets), or spreads while
  the surface turns less than an angle.
- **Smart** — finds the part's handles, knobs, levers and faces; **Texture
  it** puts the layer on one, a handle wrapped round its own axis in whole
  repeats. Bores, threads, lettering, mating faces and the bed are kept clear.

**Lay** brings the flat tile onto the surface: **Triplanar** (any shape, with
nothing fitted), or fitted to what is painted — **Flat** onto a plane,
**Round** an axis in whole repeats, **Unrolled** true to size on a cylinder or
cone, or **Follow**, which lays any other painted patch out flat with the
least stretch and says how much that was. **Place** puts a handle on the part
to turn the texture by its ring and slide it by its middle. Textures go along
when the part is aligned, but for triplanar ones, which the axes lay.

**Show the texture by height** colours the part by how far each point will
move. **Export textured STL** refines the part only where it is textured,
presses the textures in, checks for walls left too thin and rounds tighter
than the texture is deep, and reduces the flat areas again.

Every change of a layer or of the texture being made is one step of undo;
what is done to the library is not.

The **library** is kept in the browser. A texture is saved and shared as a
**.bananatex** file (a zip of a manifest, a 16-bit height map and a preview),
or as a 16-bit PNG height map; a height-map image opens with its size and
depth asked. **Starter set** makes a knurl, ribs, hexagons, dots, pyramids,
stipple or leather to any size. A project keeps the layers and carries the
textures they use.

An agent drives the same steps with the `texture.*` commands; the
`texture` guide tells it the workflow.

The texture code is the app's own, written for it. The ideas — a texture as
a displacement map, triplanar and cylindrical mapping, a falloff off the
mask's edge, a bed kept flat, refining before displacing — are common ground
in the field; no code was taken from any other project.
