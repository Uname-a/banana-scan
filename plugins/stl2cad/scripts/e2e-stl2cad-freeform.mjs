// SPDX-License-Identifier: AGPL-3.0-only
// End-to-end test for STL to CAD on a part with a freeform face: a bored rod
// under a waved spline surface, written as an STL. The face is found whole,
// kept as the mesh's triangles in the solid, said so in the panel, and the
// STEP file reads back.
//
// Prereqs: dev server running (npm run dev), Chrome installed.
//   node plugins/stl2cad/scripts/e2e-stl2cad-freeform.mjs
// Env: CHROME (chrome.exe path), APP_URL, SHOT_DIR.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { writeBinarySTL } from 'meshstep'
import { OcctKernel } from 'occt-wasm'
import { check, click, finish, launchApp, loadScan, OUT_DIR, shotPath, sleep } from '../../../scripts/e2e-lib.mjs'

mkdirSync(OUT_DIR, { recursive: true })
const k = await OcctKernel.init()
const poles = [0, 1, 2, 3, 4].map((i) => [0, 1, 2, 3, 4].map((j) => ({ x: -25 + 12.5 * i, y: -25 + 12.5 * j, z: 14 + 3 * Math.sin(1.3 * i) * Math.cos(0.9 * j) })))
const wave = k.nurbsSurface({ degreeU: 3, degreeV: 3, poles, knotsU: [0, 1, 2], knotsV: [0, 1, 2], multiplicitiesU: [4, 1, 4], multiplicitiesV: [4, 1, 4] })
const rod = k.cut(k.makeCylinder(12, 30), k.translate(k.makeCylinder(4, 60), 0, 0, -10))
const part = k.getSubShapes(k.split(rod, [wave]), 'solid').sort((a, b) => k.getCenterOfMass(a).z - k.getCenterOfMass(b).z)[0]
const volume = k.getVolume(part)
const mesh = k.meshShape(part, { linearDeflection: 0.02, angularDeflection: 0.25 })
const path = join(mkdtempSync(join(tmpdir(), 'stl2cad-free-')), 'waved.stl')
writeFileSync(path, writeBinarySTL({ positions: mesh.positions, indices: mesh.indices }))

const { browser, page, consoleErrors } = await launchApp({ width: 1600, height: 1000, protocolTimeout: 300_000 })
const run = (name, input = {}) =>
  page.evaluate(
    async (n, i) => {
      const { runCommand } = await import('/src/commands/registry.ts')
      ;(await import('/src/commands/core.ts')).registerCoreCommands()
      return runCommand(n, i)
    },
    name,
    input,
  )
const text = (sel) => page.$eval(sel, (el) => el.textContent.replace(/\s+/g, ' ').trim()).catch(() => null)
const idle = async () => {
  await sleep(200)
  await page.waitForFunction(() => !document.querySelector('.busyoverlay') && !document.querySelector('[data-test=stl2cad-find]')?.disabled, { timeout: 300_000 })
  await sleep(300)
}

await loadScan(page, path)
await run('workspace.set', { workspace: 'stl2cad' })
await sleep(500)
check((await page.$('[data-test=stl2cad-openings]')) === null, 'a mesh that closes has no openings to speak of')
await click(page, '[data-test=stl2cad-find]')
await idle()
const { faces } = await run('stl2cad.faces')
const kinds = faces.map((f) => f.surface.kind).sort().join(' ')
check(kinds === 'cylinder cylinder freeform plane', `the freeform face is one, whole (${kinds})`)
await page.screenshot({ path: shotPath('stl2cad-freeform-faces.png') })
await click(page, '[data-test=stl2cad-build]')
await idle()
const { solid } = (await run('session.state')).plugins.stl2cad
const own = faces.find((f) => f.surface.kind === 'freeform').triangles
check(solid?.valid && solid.step.readBack && solid.facets === own && Math.abs(solid.volume / volume - 1) < 1e-4, `the solid has its ${own} triangles, and reads back (${JSON.stringify(solid)}, true volume ${volume.toFixed(3)})`)
check(new RegExp(`kept as the mesh’s ${own.toLocaleString('en-US')} triangles`).test((await text('[data-test=stl2cad-kept]')) ?? ''), `the panel says so (${await text('[data-test=stl2cad-kept]')})`)
await page.screenshot({ path: shotPath('stl2cad-freeform-solid.png') })
const map = await run('stl2cad.deviation')
check(map.within === 1, `the mesh lies on the solid (rms ${map.rms}, farthest ${JSON.stringify(map.farthest)})`)
await page.screenshot({ path: shotPath('stl2cad-freeform-map.png') })
await finish(browser, consoleErrors)
