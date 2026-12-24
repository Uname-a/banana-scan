// SPDX-License-Identifier: AGPL-3.0-only
// The virtual caliper end to end, on a channel it builds itself — 40 mm wide,
// 30 high, a slot 10 wide and 20 deep down its middle: the reading follows
// the cursor before anything is clicked, a click puts the first jaw and the
// second finds the far side, an outside caliper reads the width and an inside
// one the slot, both rows and the copied summary say so, a limit is judged,
// and the project saved and opened again reads the same.
//
// Prereqs: dev server running (npm run dev), Chrome installed.
//   node scripts/e2e-caliper.mjs
// Env: CHROME (chrome.exe path), APP_URL, SHOT_DIR.
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { writeBinarySTL } from 'meshstep'
import { check, click, fieldSetter, finish, launchApp, loadScan, shotPath, sleep } from './e2e-lib.mjs'

const [WIDTH, HEIGHT, SLOT, DEPTH, LENGTH] = [40, 30, 10, 20, 50]

/** The channel along Y, its mouth up, every face in squares of about a
 *  millimetre. */
function channel(step = 1) {
  const w = WIDTH / 2, s = SLOT / 2
  const outline = [[-w, 0], [w, 0], [w, HEIGHT], [s, HEIGHT], [s, HEIGHT - DEPTH], [-s, HEIGHT - DEPTH], [-s, HEIGHT], [-w, HEIGHT]]
  const positions = [], indices = []
  const face = (o, u, v, nu, nv) => {
    const base = positions.length / 3
    for (let i = 0; i <= nu; i++) for (let j = 0; j <= nv; j++) positions.push(...o.map((c, k) => c + (u[k] * i) / nu + (v[k] * j) / nv))
    const at = (i, j) => base + i * (nv + 1) + j
    for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) indices.push(at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j), at(i + 1, j + 1), at(i, j + 1))
  }
  outline.forEach(([x, z], i) => {
    const [x2, z2] = outline[(i + 1) % outline.length]
    const n = Math.max(1, Math.round(Math.hypot(x2 - x, z2 - z) / step))
    face([x, LENGTH / 2, z], [x2 - x, 0, z2 - z], [0, -LENGTH, 0], n, LENGTH / step)
  })
  for (const [y, turn] of [[-LENGTH / 2, 1], [LENGTH / 2, -1]]) {
    for (const [x, z, dx, dz] of [[-w, 0, WIDTH, HEIGHT - DEPTH], [-w, HEIGHT - DEPTH, w - s, DEPTH], [s, HEIGHT - DEPTH, w - s, DEPTH]]) {
      if (turn > 0) face([x, y, z], [dx, 0, 0], [0, 0, dz], dx / step, dz / step)
      else face([x, y, z], [0, 0, dz], [dx, 0, 0], dz / step, dx / step)
    }
  }
  return writeBinarySTL({ positions: Float32Array.from(positions), indices: Uint32Array.from(indices) })
}

const SCAN = join(mkdtempSync(join(tmpdir(), 'caliper-')), 'channel.stl')
writeFileSync(SCAN, channel())

const { browser, page, consoleErrors } = await launchApp({ width: 1280, height: 900 })
/** Where a place on the part stands on the screen. */
const screenOf = (p) =>
  page.evaluate((p) => {
    const cam = window.__bananascan.scene().viewport.camera
    cam.updateMatrixWorld()
    const v = cam.position.clone().set(...p).project(cam)
    const b = document.querySelector('.viewslot canvas').getBoundingClientRect()
    return [b.x + ((v.x + 1) / 2) * b.width, b.y + ((1 - v.y) / 2) * b.height]
  }, p)
const text = (sel) => page.$eval(sel, (e) => e.textContent.replace(/\s+/g, ' ').trim()).catch(() => null)
const figure = (s) => Number(/-?\d+\.\d+/.exec(s ?? '')?.[0])

await loadScan(page, SCAN, { inputSelector: '[data-test=start-scan] input[type=file]' })
await page.evaluate(() => document.querySelector('[data-test=support-card] button')?.click())
await page.evaluate(() => window.__bananascan.scene().viewFrom?.('iso'))
await sleep(900)
const eye = await page.evaluate(() => window.__bananascan.scene().viewport.camera.position.toArray())
const side = eye[0] > 0 ? 1 : -1

// ---- the width of the channel, from outside ---------------------------------
await click(page, '[data-test=new-dimension]')
check((await page.$eval('[data-test=dim-type]', (e) => e.value)) === 'caliper', 'with no element made, a new dimension is a caliper')
check(await page.$eval('[data-test=add-dimension]', (e) => e.disabled), 'and cannot be added before a jaw is put')
const set = fieldSetter(page)
const wall = await screenOf([side * (WIDTH / 2), 0, 6])
// Jaws so narrow that hardly a point of the scan is under them.
await set('[data-test=caliper-width]', '0.3')
await page.mouse.move(wall[0] - 6, wall[1])
await page.mouse.move(...wall, { steps: 4 })
await sleep(500)
const poor = [await text('[data-test=hover-readout]'), await text('[data-test=hover-warning]')]
await page.screenshot({ path: shotPath('caliper-hover-warning.png') })
check(poor[0]?.startsWith('≥') && /under jaw A/.test(poor[1] ?? ''), `the reading at the cursor warns too (${poor[0]})`)
await set('[data-test=caliper-width]', '6')
await page.mouse.move(wall[0] - 6, wall[1])
await page.mouse.move(...wall, { steps: 4 })
await sleep(500)
const hover = await text('[data-test=hover-readout]')
await page.screenshot({ path: shotPath('caliper-hover.png') })
check(Math.abs(figure(hover) - WIDTH) < 0.01 && !(await text('[data-test=hover-warning]')), `the reading follows the cursor (${hover})`)
await page.mouse.click(...wall)
await sleep(400)
check((await text('[data-test=caliper-jaw-b]')) !== '–', `the second jaw finds the far side (${await text('[data-test=caliper-jaw-b]')})`)
await page.screenshot({ path: shotPath('caliper-outside.png') })
await page.keyboard.press('Enter')
await sleep(400)

// ---- the slot, from inside --------------------------------------------------
// The box is still open for the next caliper.
await click(page, '[data-test=caliper-mode-inside]')
const slotWall = await screenOf([-side * (SLOT / 2), 0, HEIGHT - 5])
await page.mouse.click(...slotWall)
await sleep(400)
await page.screenshot({ path: shotPath('caliper-inside.png') })
await click(page, '[data-test=add-dimension]')
await click(page, '[data-test=cancel-dimension]')
await sleep(400)

const rows = await page.$$eval('[data-test=dimension-row]', (els) => els.map((e) => e.textContent.replace(/\s+/g, ' ').trim()))
console.log('rows:', JSON.stringify(rows))
check(rows.length === 2, 'two calipers are on the list')
const values = await page.$$eval('[data-test=dimension-value]', (els) => els.map((e) => e.textContent))
check(Math.abs(figure(values[0]) - WIDTH) < 0.01 && Math.abs(figure(values[1]) - SLOT) < 0.01, `they read ${WIDTH} and ${SLOT} mm (${values.join(', ')})`)
await page.screenshot({ path: shotPath('caliper-both.png') })

const read = (name, input) =>
  page.evaluate(async (n, i) => {
    const { runCommand } = await import('/src/commands/registry.ts')
    ;(await import('/src/commands/core.ts')).registerCoreCommands()
    return runCommand(n, i)
  }, name, input)
const report = await read('report.get', { format: 'text' }).catch((e) => ({ error: String(e) }))
const summary = typeof report === 'string' ? report : (report.text ?? JSON.stringify(report))
console.log(summary.split('\n').filter((l) => /aliper|jaw|mean/.test(l)).join('\n'))
check(/Outside caliper: 40\.000 mm/.test(summary) && /inside jaws/.test(summary), 'the summary has both, with their jaws')
const limited = await read('dimension.set_limit', { dimension: 'Caliper 2', limit: { kind: 'band', nominal: 9.5, plus: 0.1, minus: 0.1 } })
check(limited.dimension.verdict?.pass === false, 'a slot 0.5 mm over its nominal fails its limit')

const again = await page.evaluate(async () => {
  const { runCommand } = await import('/src/commands/registry.ts')
  const saved = await runCommand('project.save', {})
  await runCommand('project.load', { bytes: saved.file.bytes, name: 'channel.bananascan', discard: true })
  return true
}).catch((e) => String(e))
check(again === true, `the project is saved and opened again (${again})`)
await sleep(1500)
const back = await page.$$eval('[data-test=dimension-value]', (els) => els.map((e) => e.textContent))
check(back.length === 2 && back.every((v, i) => figure(v) === figure(values[i])), `and reads the same (${back.join(', ')})`)

await finish(browser, consoleErrors)
