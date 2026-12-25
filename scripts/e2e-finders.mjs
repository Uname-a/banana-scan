// SPDX-License-Identifier: AGPL-3.0-only
// End-to-end test of the lines read off the scan and of the plane drawn
// across the view: on a made-up post, a third of a turn of it, fits the
// cylinder, chooses the axis its surface is turned about in the box and reads
// how well it is told, then drags a line over the front view and checks that
// a plane stands on it, laid along the axis it was nearly level with — and
// that a drag before that turned nothing.
//
// Prereqs: dev server running (npm run dev), Chrome installed.
//   node scripts/e2e-finders.mjs
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { canvasRect, check, click, drag, fail, finish, launchApp, loadScan, OUT_DIR, previewReady, rowTexts, selectByLabel, shotPath, sleep } from './e2e-lib.mjs'

/** A third of a turn of a post, R 20 and 30 tall, facing the front view. */
function postStl() {
  let seed = 11
  const rand = () => ((seed = (seed * 48271) % 2147483647) / 2147483647)
  const noise = () => 0.05 * Math.sqrt(-2 * Math.log(rand())) * Math.cos(2 * Math.PI * rand())
  const [across, along] = [80, 60]
  const at = Array.from({ length: (across + 1) * (along + 1) }, (_, i) => {
    const a = ((-150 + (120 * (i % (across + 1))) / across) * Math.PI) / 180
    return [20 * Math.cos(a) + noise(), 20 * Math.sin(a) + noise(), (30 * Math.floor(i / (across + 1))) / along + noise()]
  })
  const tris = []
  for (let j = 0; j < along; j++)
    for (let i = 0; i < across; i++) {
      const a = j * (across + 1) + i
      const b = a + across + 1
      tris.push([a, a + 1, b + 1], [a, b + 1, b])
    }
  const out = Buffer.alloc(84 + tris.length * 50)
  out.writeUInt32LE(tris.length, 80)
  tris.forEach((t, k) => t.forEach((v, c) => at[v].forEach((x, d) => out.writeFloatLE(x, 84 + k * 50 + 12 + c * 12 + d * 4))))
  return out
}

mkdirSync(OUT_DIR, { recursive: true })
const file = shotPath('post.stl')
writeFileSync(file, postStl())
const { browser, page, consoleErrors } = await launchApp()
await loadScan(page, file)
const rect = await canvasRect(page)
const middle = [rect.x + rect.w / 2, rect.y + rect.h / 2]
const text = (sel) => page.$eval(sel, (e) => e.textContent).catch(() => '')

await page.keyboard.press('3')
await sleep(600)
await click(page, '[data-test="fit-cylinder"]')
await page.mouse.click(...middle)
if (!(await previewReady(page))) fail('the cylinder was not fitted')
await click(page, '[data-test="create-element"]')

await click(page, '[data-test="fit-line"]')
await selectByLabel(page, '[data-test="draft-method"]', 'Axis a surface is turned about')
await selectByLabel(page, '[data-test="draft-ref-0"]', 'Cylinder 1')
await page.waitForFunction(() => document.querySelector('[data-test="draft-status"]')?.className.includes('ready'), { timeout: 20_000 }).catch(() => fail('the axis was not found'))
const note = await text('[data-test="draft-note"]')
check(/% of the surface agrees, to 0\.0\d+ mm/.test(note), `the axis says how well it is told: "${note}"`)
await page.screenshot({ path: shotPath('e2e-finders-axis.png') })
await click(page, '[data-test="create-element"]')

await click(page, '[data-test="fit-plane"]')
await selectByLabel(page, '[data-test="draft-method"]', 'From a line drawn across the view')
check((await page.$('[data-test="view-line-draw"]')) !== null, 'the box asks for a line')
// Some 0.6° off level: half a pixel in fifty.
await page.mouse.move(middle[0] - 200, middle[1])
await page.mouse.down()
await page.mouse.move(middle[0], middle[1] + 1)
await page.mouse.move(middle[0] + 200, middle[1] + 4)
await sleep(100)
check((await page.$('.viewline line')) !== null, 'the line shows while it is dragged')
await page.screenshot({ path: shotPath('e2e-finders-drawing.png') })
await page.mouse.up()
await sleep(300)
check((await page.$eval('[data-test="draft-status"]', (e) => e.className)).includes('ready'), 'a plane stands on the line')
const laid = await text('[data-test="draft-note"]')
check(/^Laid along X/.test(laid), `it was laid along the axis: "${laid}"`)
await page.screenshot({ path: shotPath('e2e-finders-plane.png') })
// Drawn again, steeply and too short: no plane, then one as drawn.
await click(page, '[data-test="view-line-again"]')
await drag(page, middle, [middle[0] + 4, middle[1]])
check((await page.$('[data-test="view-line-draw"]')) !== null, 'a click is no line')
await drag(page, [middle[0] - 120, middle[1] + 90], [middle[0] + 120, middle[1] - 90])
check(/as drawn/.test(await text('[data-test="draft-note"]')), 'a slanted line is taken as drawn')
await click(page, '[data-test="create-element"]')
await sleep(300)
const rows = await rowTexts(page)
check(rows.some((r) => r.startsWith('Line 1')) && rows.some((r) => r.startsWith('Plane across the view')), `both are in the list: ${JSON.stringify(rows)}`)
rmSync(file, { force: true })
await finish(browser, consoleErrors)
