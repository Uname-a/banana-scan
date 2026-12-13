# Contributing

Thanks for your interest! Two ground rules — please read them before opening
a PR.

## 1. Licensing of contributions

<!-- rebrand:off -->
Banana Scan is a modified version of ScanRuler by Stefan Hermann (CNC
Kitchen), under the GNU AGPL-3.0-only, and a contribution here is made under
that license too. There is no contributor agreement. ScanRuler's own (its CLA)
covers contributions to ScanRuler, made in CNC Kitchen's repository: a fix that
belongs there as well is best offered there, so both projects get it.
<!-- rebrand:on -->

## 2. Dependency license policy (CRITICAL — checked on every PR)

<!-- rebrand:off -->
The policy is ScanRuler's, kept so that the whole stays licensable as one:
its author's dual licensing (AGPL and commercial exceptions) collapses if the
app ever contains third-party copyleft code, since no commercial exception can
cover someone else's (A)GPL code.
<!-- rebrand:on --> **Every new dependency — npm package or vendored
snippet — must be license-vetted before it lands.**

Allowed:

- MIT, Apache-2.0, BSD-2/3-Clause, ISC, 0BSD, Zlib, CC0-1.0, Unlicense,
  Unicode-3.0 / Unicode-DFS-2016, BlueOak-1.0.0
- MPL-2.0 (file-level copyleft — acceptable for commercial licensees)
- CC-BY-4.0 for **data-only** packages (today: `caniuse-lite`, pulled in by
  browserslist; it ships browser-support tables, no code we link)

**Never**, regardless of how useful:

- GPL (any version), LGPL (this is a bundled browser app — everything is
  statically linked by the bundler, so the LGPL's relinking exception buys us
  nothing), AGPL code we don't own, SSPL, BSL/FSL, "non-commercial" licenses
  (CC-BY-NC etc.), the JSON license, unlicensed/no-license code, and
  copy-pasted code of unknown origin (Stack Overflow snippets are CC BY-SA —
  do not paste them).

This applies to *algorithms lifted from source*, not just to `package.json`
entries. A best-fit or mesh routine transcribed out of an (A)GPL project —
PCL is BSD and fine, but CloudCompare, MeshLab and OpenSCAD are GPL — carries
that project's license into this one. Implement from the paper or the maths,
not from the other project's code, and say in the PR which you did.

If a copyleft component is ever genuinely needed, the options are: isolate it
behind a process/network boundary as an optional component, buy a commercial
license for it, or write our own. Ask first.

**The one AGPL dependency is meshStep.** [`meshstep`](https://github.com/CNCKitchen/meshStep)
— the STEP importer behind the CAD reference geometry — is AGPL-3.0-only, by
the author of the code Banana Scan is built on, and lands here under the
fourth option above: a commercial exception from him could cover it too. That is the whole of the exemption:
"AGPL code we don't own" above still means never. It is excluded by exact
version in the CI allowlist and pinned without a caret in `package.json`, so
upgrading it is a deliberate edit in both files — appropriate for the code
that decides how an exact CAD surface becomes triangles a measurement is taken
against.

**The one LGPL dependency is loaded, not linked.** The CAD kernel of the Reverse
engineer and STL to CAD workspaces is [Open CASCADE Technology](https://dev.opencascade.org/)
(LGPL-2.1 with the Open CASCADE exception), compiled to WebAssembly by
[`occt-wasm`](https://github.com/andymai/occt-wasm) (MIT / Apache-2.0). The
"never LGPL" rule above assumes the bundler links everything into one file; this
one is a separate `.wasm` asset and a separate JS chunk, fetched on demand in a
worker and replaceable by anyone with the same build, which is exactly the
relinking the LGPL asks to keep possible. About names it and points at its
source, and any change to OCCT itself would have to be published; we make none.
A commercial exception does not cover it: OCCT stays LGPL in every build. CI
cannot see this one, because `occt-wasm`'s package declares only its wrapper's
licenses, so this paragraph is the record. That is the whole of the exemption: no
other LGPL code, and nothing GPL, ever.

Assets follow the same rule with one carve-out: the bundled fonts in
[public/fonts/](public/fonts/) are SIL OFL 1.1, which permits bundling with
software of any license as long as the font files keep their own license text
alongside them (they do — the `OFL-*.txt` files). New fonts, icons or sample
meshes need a license that allows commercial redistribution; keep the license
file next to the asset.

Checking: `npx license-checker --excludePrivatePackages --onlyAllow "…"`
(exact allowlist in the workflow). CI enforces it on every PR and push via
[.github/workflows/license-check.yml](.github/workflows/license-check.yml).
Run it locally before adding a dependency:

```bash
npx license-checker --excludePrivatePackages --summary
```

## Practicalities

- `npm test` must stay green. The unit tests compare fits against synthetic
  geometry with known dimensions and the acceptance tests against values
  measured in GOM Inspect — treat a loosened tolerance as a red flag, not as
  a fix.
- End-to-end smoke tests drive the real app in headless Chrome against a
  running dev server; run them for anything touching the UI or the worker:

  ```bash
  npm run dev &
  node scripts/e2e-smoke.mjs      # element fitting on the ball bar
  node scripts/e2e-deviation.mjs  # load, align, measure, split-screen picking
  node scripts/e2e-nav.mjs        # mouse orbit / pan / zoom, every scheme
  node scripts/e2e-touch.mjs      # tablet gestures, with touch emulation on
  ```

  A few generate their own part out of a STEP fixture and so need no scan file —
  `e2e-element-deviation.mjs` (deviation to a fitted element, checked against a
  cube of known size), `e2e-split.mjs` (the side-by-side compare view and the
  colour plot) and `e2e-extend.mjs` are the ones to reach for when the large test
  scans are not to hand.

- `npm run build` type-checks (`tsc --noEmit`) and builds. It must pass.
- Numerical work belongs in `src/core/`, or a plugin's `core/`, and must be
  testable without a browser: no Three.js scene objects, no DOM, in the fitting
  and deviation maths. That is what makes the acceptance tests possible.
- Reverse engineer and Mesh Tools are plugins, in `plugins/`;
  [plugins/README.md](plugins/README.md) has the rules and the extension points.
- New source files carry the SPDX header as their first line:
  `// SPDX-License-Identifier: AGPL-3.0-only`
- Match the surrounding style: comments explain *why* a non-obvious approach
  was chosen (see the ones about scoring ICP candidates on all samples, or
  signing deviation by pseudonormal), not what the line does.

## How you are credited

Pull requests are merged here, with your commits and your name on them, and
the changelog thanks you by name. For GitHub to count them, the email on your
commits has to be on your GitHub account, or be its no-reply address.
