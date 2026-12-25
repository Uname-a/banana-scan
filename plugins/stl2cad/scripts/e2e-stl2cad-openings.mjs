// SPDX-License-Identifier: AGPL-3.0-only
// End-to-end test for STL to CAD on a mesh with openings: a plate with a tube
// and a peg, written as an STL without the tube's end — a rim outside and one
// inside — and without a strip of the peg.
// How they close is shown, left, shown again and taken; the faces are found
// and the solid built; undone, redone, and opened again with the project. With
// a corner of the plate gone too, that one is left and said.
//
// Prereqs: dev server running (npm run dev), Chrome installed.
//   node plugins/stl2cad/scripts/e2e-stl2cad-openings.mjs
// Env: CHROME (chrome.exe path), APP_URL, SHOT_DIR.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { writeBinarySTL } from 'meshstep'
import { OcctKernel } from 'occt-wasm'
import { check, click, finish, launchApp, loadScan, OUT_DIR, shotPath, sleep } from '../../../scripts/e2e-lib.mjs'

mkdirSync(OUT_DIR, { recursive: true })
const k = await OcctKernel.init()
const plate = k.makeBoxFromCorners({ x: -30, y: -20, z: 0 }, { x: 30, y: 20, z: 8 })
const tube = k.cut(k.translate(k.makeCylinder(9, 20), 10, 0, 4), k.translate(k.makeCylinder(5, 60), 10, 0, -20))
const peg = k.translate(k.makeCylinder(3, 6), -18, 0, 5)
const part = k.fuse(k.cut(k.fuse(plate, peg), k.translate(k.makeCylinder(5, 60), 10, 0, -20)), tube)
const volume = k.getVolume(part)
const mesh = k.meshShape(part, { linearDeflection: 0.02, angularDeflection: 0.25 })
const dir = mkdtempSync(join(tmpdir(), 'stl2cad-open-'))
function without(name, taken) {
  const kept = []
  for (let t = 0; t < mesh.indices.length; t += 3) {
    const v = [0, 1, 2].map((c) => [0, 1, 2].map((x) => mesh.positions[3 * mesh.indices[t + c] + x]))
    const middle = [0, 1, 2].map((x) => (v[0][x] + v[1][x] + v[2][x]) / 3)
    if (!taken(middle, v)) kept.push(...mesh.indices.slice(t, t + 3))
  }
  const path = join(dir, name)
  writeFileSync(path, writeBinarySTL({ positions: mesh.positions, indices: Uint32Array.from(kept) }))
  return path
}
const end = ([, , z]) => z > 23.99
const strip = ([x, y, z]) => z > 8.01 && z < 10.99 && x < -18 && Math.abs(Math.atan2(y, -18 - x)) < 0.3
const two = without('open.stl', (m) => end(m) || strip(m))
const three = without('corner.stl', (m, v) => end(m) || strip(m) || v.every((p) => p[0] < -29.99) || v.every((p) => p[1] < -19.99))

const { browser, page, consoleErrors } = await launchApp({ width: 1600, height: 1000, protocolTimeout: 300_000 })
const run = (name, input = {}) =>
  page.evaluate(
    async (n, i) => {
      const { runCommand } = await import('/src/commands/registry.ts')
      ;(await import('/src/commands/core.ts')).registerCoreCommands()
      try {
        return { ok: true, result: await runCommand(n, i) }
      } catch (e) {
        return { ok: false, error: e.message }
      }
    },
    name,
    input,
  )
const text = (sel) => page.$eval(sel, (el) => el.textContent.replace(/\s+/g, ' ').trim()).catch(() => null)
const shot = (name) => page.screenshot({ path: shotPath(name) })
const idle = async () => {
  await sleep(200)
  await page.waitForFunction(() => !document.querySelector('.busyoverlay') && !document.querySelector('[data-test=stl2cad-find]')?.disabled, { timeout: 300_000 })
  await sleep(300)
}
const state = async () => (await run('session.state')).result.plugins.stl2cad
const loaded = () => page.evaluate(() => window.__bananascan.scene().scanMesh().indices.length / 3)

await loadScan(page, three)
await run('workspace.set', { workspace: 'stl2cad' })
await sleep(500)
check(/^The mesh has 4 openings/.test((await text('[data-test=stl2cad-open]')) ?? ''), `the openings are counted (${await text('[data-test=stl2cad-open]')})`)
await click(page, '[data-test=stl2cad-look]')
await idle()
check(/would close 3 openings/.test((await text('[data-test=stl2cad-closing]')) ?? ''), `what would be closed is said (${await text('[data-test=stl2cad-closing]')})`)
check(/^Left open: 1 opening/.test((await text('[data-test=stl2cad-left]')) ?? ''), `and what would not (${await text('[data-test=stl2cad-left]')})`)
check((await state()).openings === null, 'and nothing is closed yet')
await shot('stl2cad-openings.png')
await click(page, '[data-test=stl2cad-opening]')
await sleep(900)
await shot('stl2cad-opening-left.png')
await click(page, '[data-test=stl2cad-leave]')
check((await page.$('[data-test=stl2cad-closing]')) === null, 'they can be left')

await loadScan(page, two)
await run('workspace.set', { workspace: 'stl2cad' })
await sleep(500)
const triangles = await loaded()
await click(page, '[data-test=stl2cad-look]')
await idle()
check((await page.$('[data-test=stl2cad-left]')) === null, `every opening would be closed (${await text('[data-test=stl2cad-closing]')})`)
await shot('stl2cad-openings-all.png')
await click(page, '[data-test=stl2cad-close]')
await idle()
check(/^Closed for this workspace: 3 openings, 2 flat and 1 small/.test((await text('[data-test=stl2cad-closing]')) ?? ''), `they are closed (${await text('[data-test=stl2cad-closing]')})`)
check((await loaded()) === triangles, 'and the mesh loaded is as it was')
await click(page, '[data-test=stl2cad-find]')
await idle()
const kinds = (await run('stl2cad.faces')).result.faces.map((f) => f.surface.kind).sort().join(' ')
check(kinds === 'cylinder cylinder cylinder plane plane plane plane plane plane plane plane', `the faces are the part's, whole (${kinds})`)
await shot('stl2cad-closed-faces.png')
await click(page, '[data-test=stl2cad-build]')
await idle()
let now = await state()
check(now.solid?.valid === true && now.solid.step.readBack && Math.abs(now.solid.volume / volume - 1) < 1e-4, `and so is the solid (${now.solid?.volume} of ${volume.toFixed(3)}) ${(await text('[data-test=stl2cad-solid-refused]')) ?? ''}`)

const kept = await page.evaluate(async () => {
  const { runCommand } = await import('/src/commands/registry.ts')
  const saved = await runCommand('project.save', {})
  await runCommand('project.load', { bytes: saved.file.bytes, name: 'open.bananascan', discard: true })
  return true
}).catch((e) => String(e))
await run('workspace.set', { workspace: 'stl2cad' })
await idle()
now = await state()
check(kept === true && now.openings?.closed === 3 && now.faces?.count === 11 && now.error === null, `a project opened again has them closed, and the faces (${JSON.stringify([kept, now.openings, now.faces])})`)

await click(page, '[data-test=stl2cad-reopen]')
await idle()
now = await state()
check(now.openings === null && now.faces === null, 'opened again, the faces go')
await run('history.undo')
await idle()
now = await state()
check(now.openings?.closed === 3 && now.faces?.count === 11, 'and undone, they are back')
const refused = await run('stl2cad.close_openings')
check(!refused.ok && /closed already/.test(refused.error), 'the command says they are closed already')
await run('history.redo')
await idle()
const answer = await run('stl2cad.close_openings', { preview: true })
check(answer.ok && answer.result.wouldClose.length === 3 && answer.result.left.length === 0 && (await state()).openings === null, `the command shows the same, and takes nothing (${JSON.stringify(answer.result ?? answer.error).slice(0, 300)})`)

await finish(browser, consoleErrors)
