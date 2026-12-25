<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- Generated from the command registry by tests/apiDoc.test.ts: do not edit by hand. UPDATE_API_DOC=1 npx vitest run tests/apiDoc.test.ts -->
# `align.*` commands

8 commands, from the app, Banana Scan 0.15.11. How to call them, and what every answer and refusal looks like: [the API overview](../README.md). All commands: [index](README.md).

- [`align.auto`](#align_auto) — Auto-align the part
- [`align.clear`](#align_clear) — Reset the alignment
- [`align.datum`](#align_datum) — Align the part to datums
- [`align.frame`](#align_frame) — Align the part to a coordinate system made by hand
- [`align.references`](#align_references) — Align the part on reference points
- [`align.symmetry`](#align_symmetry) — Align the part on its symmetry plane
- [`align.system.add`](#align_system_add) — Name a coordinate system
- [`align.system.remove`](#align_system_remove) — Take a coordinate system away

<a id="align_auto"></a>
### `align.auto`

**Auto-align the part** · change — one undo step  
MCP tool `align_auto` — adds `wait`, `timings`

Read a coordinate system off the scan and apply it, as Auto-align then Confirm alignment do: the directions most faces are square to and the axis round walls run along, the part standing on its base, its long side along X. level: settled (the default) lays all the faces on the axes at once, by area; largest squares the largest flat face exactly and settles the rest about its normal. Returns what the pose was read from, the transform, how many elements moved, and square — how square it came out: largest (the largest flat face’s axis, area, tiltDeg) and per axis the faces square to it with their tilts; largestInside when that face looks into the part (the scan stands in front of it: a rib’s wall, not a mating face — level on the mating face with align.datum). Trap: a drafted wall reads as its draft, not as an alignment error. One undo step.

| Field | Type | Req. | Description |
|---|---|:-:|---|
| `level` | "settled" \| "largest" |  | settled (the default): all faces at once, by area. largest: the largest flat face exactly, the rest settled about its normal. |
| `carry` | boolean |  | Carry the model with the scan: every feature goes, so that the bodies are the same, moved, and fit the scan as before — what is told on the axes (a coordinate plane, an axis, a Move’s numbers, an imported STEP) keeps its numbers, on the axes it was made on. Without it only the sketches and what they hold go. Off by default. |
| `detail` | "brief" \| "full" |  | brief (the default): the transform and how many elements moved. full: every element where it now is. |

<a id="align_clear"></a>
### `align.clear`

**Reset the alignment** · change — one undo step  
MCP tool `align_clear` — adds `wait`, `timings`

Put the part back in the coordinates the scanner delivered it in, with everything measured on it. Returns how many elements moved with it. One undo step.

| Field | Type | Req. | Description |
|---|---|:-:|---|
| `carry` | boolean |  | Carry the model with the scan: every feature goes, so that the bodies are the same, moved, and fit the scan as before — what is told on the axes (a coordinate plane, an axis, a Move’s numbers, an imported STEP) keeps its numbers, on the axes it was made on. Without it only the sketches and what they hold go. Off by default. |
| `detail` | "brief" \| "full" |  | brief (the default): the transform and how many elements moved. full: every element where it now is. |

<a id="align_datum"></a>
### `align.datum`

**Align the part to datums** · change — one undo step  
MCP tool `align_datum` — adds `wait`, `timings`

A 3-2-1 alignment, as the panel’s alignment box sets it up: primary levels the part — a plane (or 3 points, or plane { origin, normal }: a level’s plane from scan.heightmap { levels: true }) whose outward normal becomes primaryAxis (default z-); secondary turns it — a line or axis (or 2 points) laid along secondaryAxis (default x+), or a plane; origin is the zero point — a point, sphere or circle (or 1 point). Elements by id or name, or points in mm used as given, not snapped. Trap: a plane as secondary puts its outward NORMAL on secondaryAxis, not its face along it. Each datum zeroes the coordinates it owns, the origin only those left open; an origin alone moves without turning. On a first alignment the coordinates nothing sets are centred on the scan’s box (keepFree: true leaves them). Returns the transform applied, how many elements moved, centred, origin { set, at, note } and parallelFace when a face parallel to the levelling plane, 0.3 to 5 mm off it (further on a noisy scan), holds more of the scan. Trap: on an embossed or warped sheet a plane fitted to the outermost faces lies on the bead crowns or the high spots, not the sheet — level on the largest level’s plane instead. carry: true takes the model along whole, and answers carried { features, elements, sections, notes, systems }. One undo step.

| Field | Type | Req. | Description |
|---|---|:-:|---|
| `primary` | { element } \| { points } \| { plane } |  | Levelling: an element, 3 points on the scan, or a plane { origin, normal }. |
| `primary.element` | integer \| string | ✓ | An element for levelling. (form 1: { element }) |
| `primary.points` | number[3][3] | ✓ | 3 points, mm — they span the face. (form 2: { points }) |
| `primary.plane` | object | ✓ | A plane as given — a level’s plane from scan.heightmap { levels: true }. (form 3: { plane }) |
| `primary.plane.origin` | number[3] | ✓ | A point on the plane, mm; it lands on 0 along primaryAxis. |
| `primary.plane.normal` | number[3] | ✓ | Its outward normal: out of the face, away from the material. |
| `primaryAxis` | "x+" \| "x-" \| "y+" \| "y-" \| "z+" \| "z-" |  | The axis the primary’s outward normal becomes; default z-. |
| `secondary` | { element } \| { points } |  | Rotation: an element, or 2 points on the scan. |
| `secondary.element` | integer \| string | ✓ | An element for rotation. (form 1: { element }) |
| `secondary.points` | number[3][2] | ✓ | 2 points, mm — they run along the edge. (form 2: { points }) |
| `secondaryAxis` | "x+" \| "x-" \| "y+" \| "y-" \| "z+" \| "z-" |  | The axis the secondary runs along (a plane: its normal); default x+. |
| `origin` | { element } \| { point } |  | The zero point: an element, or a point on the scan. |
| `origin.element` | integer \| string | ✓ | An element for the zero point. (form 1: { element }) |
| `origin.point` | number[3] | ✓ | A point for the zero point, mm. (form 2: { point }) |
| `keepFree` | boolean |  | First alignment: leave the coordinates nothing sets where they are instead of centring. |
| `carry` | boolean |  | Carry the model with the scan: every feature goes, so that the bodies are the same, moved, and fit the scan as before — what is told on the axes (a coordinate plane, an axis, a Move’s numbers, an imported STEP) keeps its numbers, on the axes it was made on. Without it only the sketches and what they hold go. Off by default. |
| `detail` | "brief" \| "full" |  | brief (the default): the transform and how many elements moved. full: every element where it now is. |

<a id="align_frame"></a>
### `align.frame`

**Align the part to a coordinate system made by hand** · change — one undo step  
MCP tool `align_frame` — adds `wait`, `timings`

Make a coordinate system by hand and lay it on X, Y, Z: origin its zero point (an element’s centre or a point, mm), z its Z and x its X (an element’s direction — a plane’s outward normal, a cylinder’s axis — or a vector), all in the coordinates the part is in now. What is left out stays as the part has it: the zero point, Z, X; x null turns the part no further about Z than Z itself asks. Z is kept exactly and X squared to it. Unlike align.datum an element here gives its direction alone and sets no coordinate: the origin sets all three. Returns the transform applied and how many elements moved. One undo step.

| Field | Type | Req. | Description |
|---|---|:-:|---|
| `origin` | { element } \| { point } |  | The zero point; 0, 0, 0 by default. |
| `origin.element` | integer \| string | ✓ | A sphere, circle, torus, slot or point. (form 1: { element }) |
| `origin.point` | number[3] | ✓ | A point, mm. (form 2: { point }) |
| `z` | { element } \| { direction } |  | The Z direction; the part’s own by default. |
| `z.element` | integer \| string | ✓ | A plane (its normal) or an axis. (form 1: { element }) |
| `z.direction` | number[3] | ✓ | A direction, of any length. (form 2: { direction }) |
| `x` | { element } \| { direction } \| null |  | The X direction; the part’s own by default. |
| `x.element` | integer \| string | ✓ | A plane (its normal) or an axis. (form 1: { element }) |
| `x.direction` | number[3] | ✓ | A direction, of any length. (form 2: { direction }) |
| `carry` | boolean |  | Carry the model with the scan: every feature goes, so that the bodies are the same, moved, and fit the scan as before — what is told on the axes (a coordinate plane, an axis, a Move’s numbers, an imported STEP) keeps its numbers, on the axes it was made on. Without it only the sketches and what they hold go. Off by default. |
| `detail` | "brief" \| "full" |  | brief (the default): the transform and how many elements moved. full: every element where it now is. |

<a id="align_references"></a>
### `align.references`

**Align the part on reference points** · change — one undo step  
MCP tool `align_references` — adds `wait`, `timings`

Lay the part on reference points (RPS): each a sphere, a circle or a point — an element by id or name, or a point on the scan in mm, used as given — with nominal, where the drawing puts it. hold says along which of the new axes it is held there: xyz (the default), x, y, z, xy, xz, yz, or dir with direction, a vector of its own (a surface point: its normal). weight (1 by default) is how much its squared error counts; 0 reads it without holding anything. Six directions placed as a 3-2-1 are met exactly, more share the error out by least squares. nominal needs all three coordinates even where fewer are held: they give the starting pose. Refused, naming the freedom left open (moving along X, turning about Z), when the references do not hold the part. Returns the transform applied, rms over the held directions, and for each reference held (its error along what holds it) and off (measured less nominal, along the new X, Y, Z). Trap: a mirrored or swapped nominal still aligns — read the residuals. One undo step.

| Field | Type | Req. | Description |
|---|---|:-:|---|
| `references` | object[] | ✓ | The references, three or more that do not stand on one line. (*at least 3 items*) |
| `references[].element` | integer \| string |  | A sphere, circle, torus, slot or point. |
| `references[].point` | number[3] |  | Or a point on the scan, mm. |
| `references[].nominal` | number[3] | ✓ | Where it belongs, mm, in the new coordinates. |
| `references[].hold` | "xyz" \| "x" \| "y" \| "z" \| "xy" \| "xz" \| "yz" \| "dir" |  | The axes it is held along; xyz by default, dir when a direction is given. |
| `references[].direction` | number[3] |  | A direction of its own to be held along. |
| `references[].weight` | number |  | How much it counts; 1 by default, 0 to be read only. (*≥ 0*) |
| `carry` | boolean |  | Carry the model with the scan: every feature goes, so that the bodies are the same, moved, and fit the scan as before — what is told on the axes (a coordinate plane, an axis, a Move’s numbers, an imported STEP) keeps its numbers, on the axes it was made on. Without it only the sketches and what they hold go. Off by default. |
| `detail` | "brief" \| "full" |  | brief (the default): the transform and how many elements moved. full: every element where it now is. |

<a id="align_symmetry"></a>
### `align.symmetry`

**Align the part on its symmetry plane** · change — one undo step  
MCP tool `align_symmetry` — adds `wait`, `timings`

Settle the part’s pose on its mirror plane and apply it, as Use symmetry then Confirm alignment do: the pose is Auto-align’s, the mirror plane a measured symmetry plane or one searched for on the scan; the axis nearest its normal is turned onto it and the zero point put on it. Refuses when the scan has no symmetry plane. Returns the note on what it settled on, the transform and how many elements moved. One undo step.

| Field | Type | Req. | Description |
|---|---|:-:|---|
| `carry` | boolean |  | Carry the model with the scan: every feature goes, so that the bodies are the same, moved, and fit the scan as before — what is told on the axes (a coordinate plane, an axis, a Move’s numbers, an imported STEP) keeps its numbers, on the axes it was made on. Without it only the sketches and what they hold go. Off by default. |
| `detail` | "brief" \| "full" |  | brief (the default): the transform and how many elements moved. full: every element where it now is. |

<a id="align_system_add"></a>
### `align.system.add`

**Name a coordinate system** · change — one undo step  
MCP tool `align_system_add` — adds `wait`, `timings`

Make a coordinate system beside the part’s own and name it, moving nothing: origin its zero point, z its Z and x its X, as align.frame takes them, in the coordinates the part is in now. With a name alone it is the frame the part stands in now — keep the assembly’s before the part is laid square to its own faces. It goes with the scan under every alignment after and is saved with the project. A coordinate plane or axis takes it as system (a sketch on { kind: "world", axis: "z", system: "Assembly" } counts from its zero along its axes), and reverse.export.step { system } writes the file in it. The scanner’s own frame is always there as "scanner". Returns system { name, origin, x, y, z } — its zero and axes in the part’s coordinates — and systems, all of them. One undo step.

| Field | Type | Req. | Description |
|---|---|:-:|---|
| `name` | string | ✓ | Its name, told apart from the others’ whatever the case. |
| `origin` | { element } \| { point } |  | The zero point; 0, 0, 0 by default. |
| `origin.element` | integer \| string | ✓ | A sphere, circle, torus, slot or point. (form 1: { element }) |
| `origin.point` | number[3] | ✓ | A point, mm. (form 2: { point }) |
| `z` | { element } \| { direction } |  | The Z direction; the part’s own by default. |
| `z.element` | integer \| string | ✓ | A plane (its normal) or an axis. (form 1: { element }) |
| `z.direction` | number[3] | ✓ | A direction, of any length. (form 2: { direction }) |
| `x` | { element } \| { direction } \| null |  | The X direction; the part’s own by default. |
| `x.element` | integer \| string | ✓ | A plane (its normal) or an axis. (form 1: { element }) |
| `x.direction` | number[3] | ✓ | A direction, of any length. (form 2: { direction }) |

<a id="align_system_remove"></a>
### `align.system.remove`

**Take a coordinate system away** · change — one undo step  
MCP tool `align_system_remove` — adds `wait`, `timings`

Take a coordinate system made with align.system.add away. A sketch or a feature laid on it stays where it is: it keeps the frame it was given. Returns systems, those left. One undo step.

| Field | Type | Req. | Description |
|---|---|:-:|---|
| `name` | string | ✓ | The system, by name. |
