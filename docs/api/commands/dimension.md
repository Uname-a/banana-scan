<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- Generated from the command registry by tests/apiDoc.test.ts: do not edit by hand. UPDATE_API_DOC=1 npx vitest run tests/apiDoc.test.ts -->
# `dimension.*` commands

6 commands, from the app, Banana Scan 0.15.11. How to call them, and what every answer and refusal looks like: [the API overview](../README.md). All commands: [index](README.md).

- [`dimension.add`](#dimension_add) — Add a dimension
- [`dimension.caliper`](#dimension_caliper) — Put a caliper on the scan
- [`dimension.remove`](#dimension_remove) — Delete a dimension
- [`dimension.set_basic`](#dimension_set_basic) — Set an angularity’s basic angle
- [`dimension.set_limit`](#dimension_set_limit) — Set a dimension’s limit
- [`dimension.set_position`](#dimension_set_position) — Set a position’s basic dimensions

<a id="dimension_add"></a>
### `dimension.add`

**Add a dimension** · change — one undo step  
MCP tool `dimension_add` — adds `wait`, `timings`

Measure between elements, or a size or tolerance of one, as the panel’s dimension box does. refs are the elements by id or name, in slot order (a section counts as the plane it was cut on). Without type, the type follows the elements as clicking them does — two planes their distance, a plane and an axis theirs, and so on; with type, one of dist-point-point, dist-point-axis, dist-point-plane, dist-axis-axis, dist-axis-plane, dist-plane-plane, angle-axis-axis, angle-axis-plane, angle-plane-plane, size-diameter, size-slot-length, size-slot-width, form-flatness, form-cylindricity, form-circularity, form-sphericity, form-straightness, form-straightness-axis, orient-parallelism, orient-perpendicularity, orient-angularity, loc-coaxiality, loc-position, runout-circular, runout-total (the measure-reference guide lists each one’s slots). A width read at one spot, with no element, is dimension.caliper’s. anchor, for two spheres: center (default), gap or span; limit holds the value to a ceiling or a nominal ± band. A loc-position takes the feature, then up to three datums in order (none: the part’s coordinate system), and position. Returns the dimension with its value (mm or degrees, finer than the panel shows), the formatted value and the verdict. Trap: straightness and run-out read whole sections of the scan — atLeast says some were not seen, the value is then the least it can be, and a verdict within its limit answers pass null (untold), not true; with none seen whole the tolerance is refused. One undo step.

| Field | Type | Req. | Description |
|---|---|:-:|---|
| `refs` | (integer \| string)[] | ✓ | The elements, in slot order. (*1–4 items*) |
| `type` | string |  | The dimension type — see the description. |
| `anchor` | "center" \| "gap" \| "span" |  | Two spheres: centre to centre (the default), the gap between them, or the span across them. |
| `limit` | { kind, max } \| { kind, nominal, plus, minus } |  | What the value is checked against, for a pass or fail verdict. |
| `limit.kind` | "max" | ✓ | A ceiling. (form 1: { kind, max }) |
| `limit.max` | number | ✓ | The most the value may be, mm or degrees. (form 1: { kind, max }) |
| `limit.kind` | "band" | ✓ | A nominal with an allowance either side. (form 2: { kind, nominal, plus, minus }) |
| `limit.nominal` | number | ✓ | The nominal value, mm or degrees. (form 2: { kind, nominal, plus, minus }) |
| `limit.plus` | number | ✓ | Allowed above it. (form 2: { kind, nominal, plus, minus }, *≥ 0*) |
| `limit.minus` | number | ✓ | Allowed below it (positive). (form 2: { kind, nominal, plus, minus }, *≥ 0*) |
| `basic` | number |  | An angularity’s basic angle, degrees. |
| `position` | object |  | Where a loc-position’s feature should be, in the frame its datums make — in the part’s coordinates without datums. Give what the zone is held by: the two coordinates across an axis, the one along a face’s normal, up to three for a point. |
| `position.x` | number |  | Basic X, mm. |
| `position.y` | number |  | Basic Y, mm. |
| `position.z` | number |  | Basic Z, mm. |
| `position.dir` | number[3] |  | The basic direction of an axis or of a face’s normal, for one that runs along no axis of the frame; the nearest axis by default. |
| `name` | string |  | A name; otherwise numbered — "Distance 2". |

<a id="dimension_caliper"></a>
### `dimension.caliper`

**Put a caliper on the scan** · change — one undo step  
MCP tool `dimension_caliper` — adds `wait`, `timings`

Read a width at one spot the way a hand caliper does: two flat jaws, width across, square to a direction, closed onto the part (mode outside, the default) or opened against the two walls of a gap (inside), each resting on the highest points under it. No element is needed. at is where the first jaw goes; the second finds the far side straight across by itself, through the wall or across the gap, unless opposite puts it. direction: normal (the default, square to the surface at the two spots), x, y or z, chord (the line between the spots), { along } a plane’s normal or an axis, or { across } an axis, from it through at — how a bore’s two-point diameter is taken, with narrow jaws. It reads the scan’s peaks, so a noisy scan reads a little large outside and a little small inside: the answer carries mean (between the averages under the jaws) beside the reading, and for each jaw its contact, the number of points under it, their spread and how far the surface is off square. With too few points under a jaw the reading is only a bound — atLeast outside, atMost inside — and a verdict it does not settle answers pass null (untold). Returns the dimension, listed, limited and removed like every other. One undo step.

| Field | Type | Req. | Description |
|---|---|:-:|---|
| `at` | { vertex } \| { point } \| { screen } \| { candidate } | ✓ | Where the first jaw goes: a spot on one side of the wall, or on one wall of the gap. |
| `at.vertex` | integer | ✓ | A scan vertex number. (form 1: { vertex }, *≥ 0*) |
| `at.point` | number[3] | ✓ | [x, y, z] mm in the current frame; the nearest scan vertex is taken. (form 2: { point }) |
| `at.screen` | number[2] | ✓ | A viewport pixel [x, y] (not available yet). (form 3: { screen }) |
| `at.candidate` | integer | ✓ | A feature from scan.candidates (not available yet). (form 4: { candidate }, *≥ 0*) |
| `opposite` | { vertex } \| { point } \| { screen } \| { candidate } |  | Where the second jaw goes; found by itself when left out. |
| `opposite.vertex` | integer | ✓ | A scan vertex number. (form 1: { vertex }, *≥ 0*) |
| `opposite.point` | number[3] | ✓ | [x, y, z] mm in the current frame; the nearest scan vertex is taken. (form 2: { point }) |
| `opposite.screen` | number[2] | ✓ | A viewport pixel [x, y] (not available yet). (form 3: { screen }) |
| `opposite.candidate` | integer | ✓ | A feature from scan.candidates (not available yet). (form 4: { candidate }, *≥ 0*) |
| `mode` | "outside" \| "inside" |  | outside closes the jaws onto the part, inside opens them in a gap. |
| `direction` | "normal" \| "x" \| "y" \| "z" \| "chord" \| { along } \| { across } |  | What the jaws are square to. |
| `direction.along` | integer \| string | ✓ | A plane, for its normal, or an element with an axis, for that. (form 2: { along }) |
| `direction.across` | integer \| string | ✓ | An element with an axis: the jaws close square to it. (form 3: { across }) |
| `width` | number |  | How wide the jaws are across, mm; sized to the part when left out. (*≥ 0.0001*) |
| `limit` | { kind, max } \| { kind, nominal, plus, minus } |  | What the value is checked against, for a pass or fail verdict. |
| `limit.kind` | "max" | ✓ | A ceiling. (form 1: { kind, max }) |
| `limit.max` | number | ✓ | The most the value may be, mm or degrees. (form 1: { kind, max }) |
| `limit.kind` | "band" | ✓ | A nominal with an allowance either side. (form 2: { kind, nominal, plus, minus }) |
| `limit.nominal` | number | ✓ | The nominal value, mm or degrees. (form 2: { kind, nominal, plus, minus }) |
| `limit.plus` | number | ✓ | Allowed above it. (form 2: { kind, nominal, plus, minus }, *≥ 0*) |
| `limit.minus` | number | ✓ | Allowed below it (positive). (form 2: { kind, nominal, plus, minus }, *≥ 0*) |
| `name` | string |  | A name; otherwise numbered — "Caliper 2". |

<a id="dimension_remove"></a>
### `dimension.remove`

**Delete a dimension** · change — one undo step  
MCP tool `dimension_remove` — adds `wait`, `timings`

Delete a dimension or tolerance. One undo step.

| Field | Type | Req. | Description |
|---|---|:-:|---|
| `dimension` | integer \| string | ✓ | The dimension. |

<a id="dimension_set_basic"></a>
### `dimension.set_basic`

**Set an angularity’s basic angle** · change — one undo step  
MCP tool `dimension_set_basic` — adds `wait`, `timings`

The basic angle an angularity tolerance is read against, in degrees, or null to take it off. One undo step.

| Field | Type | Req. | Description |
|---|---|:-:|---|
| `dimension` | integer \| string | ✓ | The angularity. |
| `basic` | number \| null | ✓ | The basic angle. |

<a id="dimension_set_limit"></a>
### `dimension.set_limit`

**Set a dimension’s limit** · change — one undo step  
MCP tool `dimension_set_limit` — adds `wait`, `timings`

Hold a dimension to a limit — a ceiling, or a nominal ± band — or take it off with null. Returns the dimension with its verdict. One undo step.

| Field | Type | Req. | Description |
|---|---|:-:|---|
| `dimension` | integer \| string | ✓ | The dimension. |
| `limit` | { kind, max } \| { kind, nominal, plus, minus } \| null | ✓ | The limit, or null for none. |

<a id="dimension_set_position"></a>
### `dimension.set_position`

**Set a position’s basic dimensions** · change — one undo step  
MCP tool `dimension_set_position` — adds `wait`, `timings`

Where a loc-position tolerance’s feature should be, in the frame its datums make (the part’s coordinates without datums); replaces the whole of what was given before. Refused where the coordinates the zone is held by are not all given — the refusal says which, and where the feature stands. Returns the dimension with its value and verdict. One undo step.

| Field | Type | Req. | Description |
|---|---|:-:|---|
| `dimension` | integer \| string | ✓ | The position tolerance. |
| `position` | object | ✓ | Where a loc-position’s feature should be, in the frame its datums make — in the part’s coordinates without datums. Give what the zone is held by: the two coordinates across an axis, the one along a face’s normal, up to three for a point. |
| `position.x` | number |  | Basic X, mm. |
| `position.y` | number |  | Basic Y, mm. |
| `position.z` | number |  | Basic Z, mm. |
| `position.dir` | number[3] |  | The basic direction of an axis or of a face’s normal, for one that runs along no axis of the frame; the nearest axis by default. |
