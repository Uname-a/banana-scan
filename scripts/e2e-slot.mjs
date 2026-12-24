// SPDX-License-Identifier: AGPL-3.0-only
// The slot element end to end, on a plate it builds itself — a slot 24 × 8 mm
// and 6 deep, its edges broken as a scan breaks them: Slot is fitted in 3D
// Measure from one click on a flat side and again from one on a round end,
// the row reads its sizes, a middle plane and its two size dimensions stand
// on it, it cuts a section, and the project saved and opened again has the
// same slot.
//
// Prereqs: dev server running (npm run dev), Chrome installed.
//   node scripts/e2e-slot.mjs
// Env: CHROME (chrome.exe path), APP_URL, SHOT_DIR.
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { writeBinarySTL } from 'meshstep'
import { check, click, finish, launchApp, loadScan, previewReady, rowTexts, shotPath, sleep } from './e2e-lib.mjs'

const [LENGTH, WIDTH, DEPTH] = [24, 8, 6]
const r = WIDTH / 2, h = LENGTH / 2 - r

/** The slot's mouth at the origin, its depth along −Z, its length along X. */
function slotPlate(step = 0.4) {
  const outline = []
  for (const s of [1, -1]) {
    const flat = Math.round((2 * h) / step), arc = Math.round((Math.PI * r) / step)
    for (let i = 0; i < flat; i++) outline.push([s * (-h + (2 * h * i) / flat), -s * r, 0, -s])
    for (let i = 0; i < arc; i++) {
      const t = -Math.PI / 2 + (Math.PI * i) / arc
      outline.push([s * (h + r * Math.cos(t)), s * r * Math.sin(t), s * Math.cos(t), s * Math.sin(t)])
    }
  }
  const rows = []
  for (let i = 30; i >= 1; i--) rows.push([0.3 + i * step, 0])
  rows.push([0.09, -0.09])
  for (let z = -0.3; z > -DEPTH; z -= step) rows.push([0, z])
  for (let off = 0; off < 0.85 * r; off += step) rows.push([-off, -DEPTH])
  const positions = [], indices = []
  for (const [off, z] of rows) for (const [x, y, nx, ny] of outline) positions.push(x + off * nx, y + off * ny, z)
  const n = outline.length
  for (let j = 0; j + 1 < rows.length; j++)
    for (let i = 0; i < n; i++) {
      const [a, b, c, d] = [j * n + i, j * n + ((i + 1) % n), (j + 1) * n + ((i + 1) % n), (j + 1) * n + i]
      indices.push(a, b, c, a, c, d)
    }
  return writeBinarySTL({ positions: Float32Array.from(positions), indices: Uint32Array.from(indices) })
}

const SCAN = join(mkdtempSync(join(tmpdir(), 'slot-')), 'plate.stl')
writeFileSync(SCAN, slotPlate())

const { browser, page, consoleErrors } = await launchApp({ width: 1600, height: 1000 })
const run = (name, input) =>
  page.evaluate(
    async (n, i) => {
      const { runCommand } = await import('/src/commands/registry.ts')
      ;(await import('/src/commands/core.ts')).registerCoreCommands()
      return runCommand(n, i)
    },
    name,
    input,
  )
const elements = () => page.evaluate(async () => (await import('/src/state/store.ts')).useStore.getState().elements.map((e) => ({ id: e.id, name: e.name, kind: e.kind, fit: e.fit })))
/** Where a place on the part stands on the screen. */
const screenOf = (p) =>
  page.evaluate((p) => {
    const cam = window.__bananascan.scene().viewport.camera
    cam.updateMatrixWorld()
    const v = cam.position.clone().set(...p).project(cam)
    const b = document.querySelector('.viewslot canvas').getBoundingClientRect()
    return [b.x + ((v.x + 1) / 2) * b.width, b.y + ((1 - v.y) / 2) * b.height]
  }, p)

await loadScan(page, SCAN, { inputSelector: '[data-test=start-scan] input[type=file]' })
await page.evaluate(() => document.querySelector('[data-test=support-card] button')?.click())
await page.evaluate(() => window.__bananascan.scene().viewFrom?.('iso'))
await sleep(900)
// The flat side and the round end that face the camera.
const eye = await page.evaluate(() => window.__bananascan.scene().viewport.camera.position.toArray())
const side = eye[1] > 0 ? -1 : 1, end = eye[0] > 0 ? -1 : 1

const sizes = (fit) => fit && Math.abs(fit.length - LENGTH) < 0.05 && Math.abs(fit.width - WIDTH) < 0.05
for (const [what, at] of [['a flat side', [0, side * r, -1.5]], ['a round end', [end * (h + r), 0, -1.5]]]) {
  await click(page, '[data-test=fit-slot]')
  await page.mouse.click(...(await screenOf(at)))
  check(await previewReady(page), `a click on ${what} fits a slot`)
  await page.screenshot({ path: shotPath(`slot-preview-${what.split(' ').at(-1)}.png`) })
  await click(page, '[data-test=create-element]')
  await sleep(400)
}
const made = await elements()
console.log('fit:', JSON.stringify(made[0]?.fit))
check(made.length === 2 && made.every((e) => e.kind === 'slot' && sizes(e.fit)), 'both read 24 × 8 mm')
check(Math.abs(made[0].fit.length - made[1].fit.length) < 1e-3 && Math.hypot(...made[0].fit.center.map((c, k) => c - made[1].fit.center[k])) < 1e-3, 'and are the same slot')
// The depth is the fitted wall's: its rim and its floor are left out, here a
// row and a half of points at either end.
check(DEPTH - made[0].fit.depth > 0 && DEPTH - made[0].fit.depth < 1.3, `the wall fitted is ${made[0].fit.depth.toFixed(1)} of the ${DEPTH} mm deep`)
check(Math.min(...made[0].fit.endCoverage) > 170, 'both ends are seen whole')
const rows = await rowTexts(page)
console.log('row:', rows[0])
check(/2[34]\.\d{3} × [78]\.\d{3} mm/.test(rows[0]), `the row reads length × width (${rows[0]})`)

await run('element.construct', { kind: 'plane', method: 'plane-slot-middle', refs: [made[0].id] })
const width = await run('dimension.add', { refs: [made[0].id], type: 'size-slot-width', limit: { kind: 'band', nominal: 8, plus: 0.1, minus: 0.1 } })
const length = await run('dimension.add', { refs: [made[0].id] , type: 'size-slot-length' })
check(width.dimension.verdict?.pass === true && Math.abs(length.dimension.value - LENGTH) < 0.05, 'Slot width passes its limit and Slot length reads 24')
const cut = await run('section.cut', { across: made[0].id }).catch((e) => ({ error: String(e) }))
check(!cut.error, `a section is cut across the slot (${cut.error ?? 'made'})`)
await run('workspace.set', { workspace: 'measure' }).catch(() => null)
await sleep(600)
await page.screenshot({ path: shotPath('slot-elements.png') })

const step = await run('export.step', { style: 'solids' }).catch((e) => ({ error: String(e) }))
check(!step.error, `the slot goes into a STEP file (${step.error ?? 'written'})`)

const again = await page.evaluate(async () => {
  const { runCommand } = await import('/src/commands/registry.ts')
  const saved = await runCommand('project.save', {})
  await runCommand('project.load', { bytes: saved.file.bytes, name: 'slot.bananascan', discard: true })
  return true
}).catch((e) => String(e))
check(again === true, `the project is saved and opened again (${again})`)
await sleep(1500)
const back = await elements()
check(back.length === 3 && back[0].kind === 'slot' && Math.abs(back[0].fit.length - made[0].fit.length) < 1e-3, 'with the same slot')

await finish(browser, consoleErrors)
