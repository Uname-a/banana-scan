// SPDX-License-Identifier: AGPL-3.0-only
// End-to-end test for STL to CAD's limits: the search for the faces stopped in
// the middle by the panel's button and by the command, the page as it was and
// the next search whole; and a mesh of a million triangles refused in words,
// the page alive.
//
// Prereqs: dev server running (npm run dev), Chrome installed.
//   node plugins/stl2cad/scripts/e2e-stl2cad-stop.mjs
// Env: CHROME (chrome.exe path), APP_URL, SHOT_DIR.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { writeBinarySTL } from 'meshstep'
import { check, click, finish, launchApp, loadScan, OUT_DIR, shotPath, sleep } from '../../../scripts/e2e-lib.mjs'

mkdirSync(OUT_DIR, { recursive: true })
const dir = mkdtempSync(join(tmpdir(), 'stl2cad-stop-'))

/** A waved ball of 2·n·n triangles: freeform all over, the slowest to read. */
function ball(n, name) {
  const positions = [], indices = []
  for (let i = 0; i <= n; i++) {
    for (let j = 0; j < n; j++) {
      const a = (Math.PI * i) / n, b = (2 * Math.PI * j) / n
      const r = 20 + (i > 0 && i < n ? 1.5 * Math.sin(3 * a) * Math.cos(4 * b) : 0)
      positions.push(r * Math.sin(a) * Math.cos(b), r * Math.sin(a) * Math.sin(b), r * Math.cos(a))
      if (i === n) continue
      const p = n * i + j, q = n * i + ((j + 1) % n)
      if (i < n - 1) indices.push(p, p + n, q + n)
      if (i > 0) indices.push(p, q + n, q)
    }
  }
  const path = join(dir, `${name}.stl`)
  writeFileSync(path, writeBinarySTL({ positions: Float32Array.from(positions), indices: Uint32Array.from(indices) }))
  return path
}

const { browser, page, consoleErrors } = await launchApp({ width: 1600, height: 1000, protocolTimeout: 300_000 })
const run = (name, input = {}) =>
  page.evaluate(
    async (n, i) => {
      const { runCommand } = await import('/src/commands/registry.ts')
      ;(await import('/src/commands/core.ts')).registerCoreCommands()
      return runCommand(n, i).catch((e) => ({ refused: e.message }))
    },
    name,
    input,
  )
const panel = () => page.$eval('[data-test=stl2cad-panel]', (el) => el.textContent.replace(/\s+/g, ' '))
const ready = () => page.waitForFunction(() => document.querySelector('[data-test=stl2cad-find]')?.disabled === false, { timeout: 300_000 })

await loadScan(page, ball(56, 'waved'))
await run('workspace.set', { workspace: 'stl2cad' })
await ready()
await click(page, '[data-test=stl2cad-find]')
await page.waitForSelector('[data-test=stl2cad-stop]', { timeout: 10_000 })
await sleep(300)
await page.screenshot({ path: shotPath('stl2cad-stop.png') })
const on = await page.$eval('[data-test=stl2cad-stop]', (el) => {
  const r = el.getBoundingClientRect()
  return { x: r.x + r.width / 2, y: r.y + r.height / 2, reached: document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === el }
})
check(on.reached, 'the button can be pressed while the search runs')
await page.mouse.click(on.x, on.y)
await ready()
check(/Stopped\. The faces are as they were/.test(await panel()), 'the search stops, and the panel says so')
check((await page.$('[data-test=stl2cad-stop]')) === null, 'and there is nothing left to stop')

const asked = run('stl2cad.find_faces')
await page.waitForSelector('[data-test=stl2cad-stop]', { timeout: 10_000 })
const { stopped } = await run('stl2cad.stop')
const { refused } = await asked
check(stopped === true && /Stopped/.test(refused ?? ''), `the command stops it as well, and the call it stops says so (${refused})`)
check((await run('stl2cad.stop')).stopped === false, 'with nothing running it says there was nothing')

const { faces } = await run('stl2cad.find_faces')
check(faces?.length > 0 && faces.reduce((n, f) => n + f.triangles, 0) === 2 * 56 * 55, `the next search is whole (${faces?.length} faces)`)

await loadScan(page, ball(710, 'million'))
// The file is still being read when its name shows.
let large
for (let i = 0; i < 120 && /busy/.test((large = await run('stl2cad.find_faces')).refused ?? ''); i++) await sleep(1000)
await page.screenshot({ path: shotPath('stl2cad-large.png') })
check(/has 1,00\d,\d{3} triangles, more than the 500,000/.test(large.refused ?? ''), `a million triangles are refused in words (${large.refused})`)
const t = Date.now()
await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
check(Date.now() - t < 5000, `and the page is alive (${Date.now() - t} ms for two frames)`)
await finish(browser, consoleErrors)
