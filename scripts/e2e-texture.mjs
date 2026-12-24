// SPDX-License-Identifier: AGPL-3.0-only
// The Texture workspace on a part out of CAD, a box of twelve triangles it
// builds itself: a layer added by hand gives the part a finer copy to paint
// on, shown in its place; the bucket fills the face under a click and the
// brush paints on it; undo and redo take the steps back, the copy with the
// layer; the part exports textured; and a project carries it all.
//
// Prereqs: dev server running (npm run dev), Chrome installed.
//   node scripts/e2e-texture.mjs
// Env: CHROME (chrome.exe path), APP_URL, SHOT_DIR.
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { writeBinarySTL } from 'meshstep'
import { check, click, finish, launchApp, loadScan, shotPath, sleep } from './e2e-lib.mjs'

const [X, Y, Z] = [60, 40, 12]
const positions = Float32Array.from([0, 1].flatMap((k) => [[0, 0], [X, 0], [X, Y], [0, Y]].flatMap(([x, y]) => [x, y, k * Z])))
const indices = Uint32Array.from([0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 2, 3, 7, 2, 7, 6, 1, 2, 6, 1, 6, 5, 3, 0, 4, 3, 4, 7])
const SCAN = join(mkdtempSync(join(tmpdir(), 'texture-')), 'box.stl')
writeFileSync(SCAN, writeBinarySTL({ positions, indices }))

const { browser, page, consoleErrors } = await launchApp({ width: 1600, height: 1000, protocolTimeout: 300_000 })
const run = (name, input = {}) =>
  page.evaluate(
    async (n, i) => {
      const { runCommand } = await import('/src/commands/registry.ts')
      ;(await import('/src/commands/core.ts')).registerCoreCommands()
      try {
        const result = await runCommand(n, i)
        // A file stays in the page, for the command that opens it again.
        if (result?.file) window.__file = result.file
        return { ok: true, result: { ...result, file: result?.file ? { name: result.file.name, size: result.file.bytes.length } : undefined } }
      } catch (e) {
        return { ok: false, error: e.message }
      }
    },
    name,
    input,
  )
const layers = async () => (await run('texture.layers')).result
const shot = (name) => page.screenshot({ path: shotPath(name) })
/** Where a place on the part stands on the screen. */
const screenOf = (p) =>
  page.evaluate((p) => {
    const cam = window.__bananascan.scene().viewport.camera
    cam.updateMatrixWorld()
    const v = cam.position.clone().set(...p).project(cam)
    const b = document.querySelector('.viewslot canvas').getBoundingClientRect()
    return [b.x + ((v.x + 1) / 2) * b.width, b.y + ((1 - v.y) / 2) * b.height]
  }, p)
const idle = () => page.waitForFunction(() => !document.querySelector('[data-test=texture-running]'), { timeout: 60_000 })
const text = (sel) => page.$eval(sel, (el) => el.textContent.replace(/\s+/g, ' ').trim()).catch(() => null)

await loadScan(page, SCAN)
const made = await run('texture.make_starter', { kind: 'dots' })
check(made.ok, `a starter texture is made ${made.ok ? '' : JSON.stringify(made)}`)
await run('workspace.set', { workspace: 'texture' })
await sleep(300)
await click(page, '[data-test=texture-half-apply]')

// The layer, by hand: the texture picked in the library, then Add layer.
const id = made.result.texture.id
await page.evaluate(() => {
  const item = document.querySelector('[data-test=texture-library-item]')
  if (item?.getAttribute('aria-selected') !== 'true') item?.click()
})
await sleep(300)
await click(page, '[data-test=texture-add-layer]')
await page.waitForFunction(() => document.querySelector('[data-test=texture-layer-0]'), { timeout: 60_000 })
await idle()
await sleep(1500)
let now = await layers()
check(now.layers[0]?.texture === id, 'the layer is of the texture picked')
check(now.part.copy !== null && now.part.vertices > 10_000, `the box is given a finer copy (${now.part.vertices} vertices, ${await text('[data-test=texture-part-on]')})`)
check(/^12 triangles|12 triangles/.test(await text('.file-info')), 'the part itself still has its 12 triangles')
check(await page.evaluate(() => window.__bananascan.scene().showingEdited('texture')), 'the copy is on screen in its place')
await shot('texture-layer.png')

// The bucket, with a click in the middle of the top.
await click(page, '[data-test=texture-tool-bucket]')
const top = await screenOf([X / 2, Y / 2, Z])
await page.mouse.click(...top)
await sleep(300)
await idle()
now = await layers()
const share = now.layers[0].covers / now.part.vertices
check(now.layers[0].covers > 2000 && share < 0.6, `the bucket fills the face under the click (${now.layers[0].covers} vertices)`)
check(now.layers[0].mapping === 'planar', 'and lays the texture square onto it')
await sleep(300)
await shot('texture-fill.png')

// Undo by the keys: the fill, then the layer with its copy; and forward.
const covered = now.layers[0].covers
const key = async (k) => {
  await page.keyboard.down('Control')
  await page.keyboard.press(k)
  await page.keyboard.up('Control')
  await sleep(1500)
}
await page.mouse.move(5, 5)
await key('z')
check((await layers()).layers[0]?.covers === 0, 'undo takes the fill back')
await key('z')
now = await layers()
check(now.layers.length === 0 && now.part.copy === null, 'undo again takes the layer and the copy')
check(!(await page.evaluate(() => window.__bananascan.scene().showingEdited('texture'))), 'and the part itself is on screen')
await key('y')
await key('y')
now = await layers()
check(now.layers[0]?.covers === covered && now.part.copy !== null, 'redo brings both back')
check(await page.evaluate(() => window.__bananascan.scene().paintedVertices().length) === covered, 'and the marking shows them')

// Laid to follow the surface, then turned and slid by its handle.
await click(page, '[data-test=texture-lay-flattened]')
await sleep(300)
await idle()
now = await layers()
check(now.layers[0].mapping === 'flattened', `the texture is laid over the surface (${await text('[data-test=texture-laid]')})`)
await click(page, '[data-test=texture-tool-place]')
await sleep(1500)
await page.evaluate(() => window.__bananascan.scene().viewAlong('z'))
await sleep(1200)
await shot('texture-place.png')
// Asked for nothing, the command says where the texture is held.
const layerId = now.layers[0].id
const held = (await run('texture.layer_place', { layer: layerId })).result
check(!!held && Math.abs(held.at[2] - Z) < 1e-3, 'the texture is held on the face')
const place = async () => (await layers()).layers[0].placement
const drag = async (from, to) => {
  await page.mouse.move(...from)
  await sleep(200)
  await page.mouse.down()
  for (let i = 1; i <= 8; i++) {
    await page.mouse.move(from[0] + ((to[0] - from[0]) * i) / 8, from[1] + ((to[1] - from[1]) * i) / 8)
    await sleep(40)
  }
  await page.mouse.up()
  await sleep(600)
}
const middle = await screenOf(held.at)
const ahead = await screenOf([0, 1, 2].map((k) => held.at[k] + held.along[k]))
const len = Math.hypot(ahead[0] - middle[0], ahead[1] - middle[1])
const arm = [0, 1].map((k) => ((ahead[k] - middle[k]) / len) * 52)
await drag([middle[0] + arm[0], middle[1] + arm[1]], [middle[0] + arm[1], middle[1] - arm[0]])
const turned = await place()
check(Math.abs(Math.abs(turned.rotationDeg) - 90) < 4, `dragging the knob a quarter round turns the texture (${turned.rotationDeg}°)`)
await drag(middle, [middle[0] + 60, middle[1]])
const slid = await place()
check(slid.rotationDeg === turned.rotationDeg && Math.hypot(...slid.offset.map((o, i) => o - turned.offset[i])) > 1, 'dragging the middle slides it')
await shot('texture-placed.png')
await drag([middle[0] + 60, middle[1]], [middle[0] + 60, middle[1] + 40])
check(JSON.stringify(await place()) !== JSON.stringify(slid), 'and the handle went with it: it is taken hold of again there')
await page.mouse.move(5, 5)
await key('z')
check(JSON.stringify(await place()) === JSON.stringify(slid), 'one undo takes that back')
await key('z')
check(JSON.stringify(await place()) === JSON.stringify(turned), 'another the slide')
await key('z')
check((await place()).rotationDeg === 0, 'and one more the turn')

// The brush on the copy, inside a face that has no point of the part.
await click(page, '[data-test=texture-tool-brush]')
await click(page, '[data-test=mark-brush]')
await page.evaluate(() => window.__bananascan.scene().viewFrom('iso'))
await sleep(900)
const [bx, by] = await screenOf([X / 2, 0, Z / 2])
await page.mouse.move(bx - 30, by)
await page.mouse.down()
for (let i = 0; i <= 10; i++) await page.mouse.move(bx - 30 + 6 * i, by, { steps: 2 })
await page.mouse.up()
await sleep(500)
now = await layers()
check(now.layers[0].covers > covered, `the brush paints on the copy (${now.layers[0].covers - covered} vertices more)`)
await shot('texture-brush.png')

// Shown by height, then baked.
await click(page, '[data-test=texture-preview]')
await idle()
await sleep(1200)
await shot('texture-height.png')
await click(page, '[data-test=texture-preview]')
const baked = await run('texture.export_stl')
check(baked.ok && baked.result.triangles > 12, `the part exports textured (${baked.ok ? baked.result.triangles : JSON.stringify(baked)} triangles)`)

// Another half: the scan itself is shown there.
await click(page, '[data-test=texture-half-capture]')
await sleep(500)
check(!(await page.evaluate(() => window.__bananascan.scene().showingEdited('texture'))), 'the Capture half shows the part itself')
await click(page, '[data-test=texture-half-apply]')
await sleep(1000)

// A project carries the copy and the layers.
const saved = await run('project.save', {})
check(saved.ok, `the project saves ${saved.ok ? '' : JSON.stringify(saved)}`)
if (saved.ok) {
  const before = await layers()
  const reset = await run('session.reset', { discard: true })
  check(reset.ok, `the session starts afresh ${reset.ok ? '' : JSON.stringify(reset)}`)
  const loaded = await page.evaluate(async () => {
    const { runCommand } = await import('/src/commands/registry.ts')
    return runCommand('project.load', { bytes: window.__file.bytes, name: window.__file.name, discard: true }).then(() => ({ ok: true }), (e) => ({ ok: false, error: e.message }))
  })
  check(loaded.ok, `the project opens ${loaded.ok ? '' : JSON.stringify(loaded).slice(0, 300)}`)
  await sleep(2500)
  const after = await layers()
  check(after.layers[0]?.covers === before.layers[0].covers && after.part.vertices === before.part.vertices, 'with the layer as it was painted, on the same copy')
  check(await page.evaluate(() => window.__bananascan.scene().showingEdited('texture')), 'which is on screen again')
  await shot('texture-project.png')
}

await finish(browser, consoleErrors)
