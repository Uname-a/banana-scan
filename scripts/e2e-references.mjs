// SPDX-License-Identifier: AGPL-3.0-only
// End-to-end test of the alignments by numbers and of the fit on elements, on
// a 60 × 40 × 20 mm block it builds itself, so the answers are known before
// the app starts. In 3D Measure: the block laid on three reference points
// typed into the box, the freedom a slack set leaves open named, the residual
// at a reference shown, and a coordinate system made by hand. In Deviation:
// against the block moved by a known amount, compared as placed, two faces
// refused as a fit and three taking the move out again.
//
// Prereqs: dev server running (npm run dev), Chrome installed.
//   node scripts/e2e-references.mjs
// Env: CHROME (chrome.exe path), APP_URL, SHOT_DIR.
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { writeBinarySTL } from 'meshstep'
import { check, click, enterTyper, finish, launchApp, loadScan, shotPath, sleep } from './e2e-lib.mjs'

/** A closed block about the zero point, its faces gridded every mm. */
function block([sx, sy, sz], [dx, dy, dz] = [0, 0, 0]) {
  const pos = []
  const idx = []
  const size = [sx, sy, sz]
  for (let axis = 0; axis < 3; axis++) {
    const [u, v] = [(axis + 1) % 3, (axis + 2) % 3]
    const [nu, nv] = [size[u], size[v]]
    for (const side of [-1, 1]) {
      const start = pos.length / 3
      for (let i = 0; i <= nu; i++)
        for (let j = 0; j <= nv; j++) {
          const p = [0, 0, 0]
          p[axis] = (side * size[axis]) / 2
          p[u] = i - size[u] / 2
          p[v] = j - size[v] / 2
          pos.push(p[0] + dx, p[1] + dy, p[2] + dz)
        }
      for (let i = 0; i < nu; i++)
        for (let j = 0; j < nv; j++) {
          const a = start + i * (nv + 1) + j
          const [b, c, d] = [a + nv + 1, a + nv + 2, a + 1]
          idx.push(...(side > 0 ? [a, b, c, a, c, d] : [a, c, b, a, d, c]))
        }
    }
  }
  return writeBinarySTL({ positions: Float32Array.from(pos), indices: Uint32Array.from(idx) })
}

const dir = mkdtempSync(join(tmpdir(), 'references-'))
const SCAN = join(dir, 'block.stl')
const MOVED = join(dir, 'moved.stl')
writeFileSync(SCAN, block([60, 40, 20]))
writeFileSync(MOVED, block([60, 40, 20], [0.3, -0.2, 0.1]))

const { browser, page, consoleErrors } = await launchApp({ width: 1600, height: 1200 })
const type = enterTyper(page)
const text = (sel) => page.$eval(sel, (el) => el.textContent).catch(() => null)
/** A command of the agent's, run in the page: the elements are not what is
 *  tried here. */
const run = (name, input) =>
  page.evaluate(
    async (n, i) => {
      const { runCommand } = await import('/src/commands/registry.ts')
      // As the connection does when an agent pairs.
      ;(await import('/src/commands/core.ts')).registerCoreCommands()
      return runCommand(n, i)
    },
    name,
    input,
  )
const store = (key) => page.evaluate(async (k) => (await import('/src/state/store.ts')).useStore.getState()[k], key)

await loadScan(page, SCAN)

// ---- reference points -------------------------------------------------------
const CORNERS = [[30, 20, 10], [-30, 20, 10], [30, -20, 10]]
for (const params of CORNERS) await run('element.construct', { kind: 'point', method: 'point-coords', params })
const points = await store('elements')
await click(page, '[data-test=start-references]')
await page.waitForSelector('[data-test=align-refs-box]')
const NOMINAL = [[100, 50, 5], [40, 50, 5], [100, 10.2, 5]]
for (const [i, nominal] of NOMINAL.entries()) {
  await page.select(`[data-test=align-ref-${i}-what]`, String(points[i].id))
  for (const [k, axis] of ['x', 'y', 'z'].entries()) await type(`[data-test=align-ref-${i}-${axis}]`, nominal[k])
  await page.select(`[data-test=align-ref-${i}-hold]`, 'z')
}
const open = await text('[data-test=align-error]')
check(/moving along X, moving along Y, turning about Z/.test(open ?? ''), `held in Z alone, the box names what is open: ${open}`)
check(await page.$eval('[data-test=apply-alignment]', (el) => el.disabled), 'and does not confirm it')
await page.select('[data-test=align-ref-0-hold]', 'xyz')
await page.select('[data-test=align-ref-1-hold]', 'yz')
await sleep(200)
check((await text('[data-test=align-error]')) === null, 'three, two and one hold the part')
const off = await text('[data-test=align-ref-2-off]')
check(/Y -0\.200/.test(off ?? ''), `the third reference is told to stand 0.2 off along Y, where it is not held: ${off}`)
await page.screenshot({ path: shotPath('references-box.png') })
await click(page, '[data-test=apply-alignment]')
await page.waitForSelector('[data-test=references-record]')
const center = (await store('elements'))[0].fit.center
check(center.every((v, k) => Math.abs(v - NOMINAL[0][k]) < 1e-3), `the first point stands at its nominal: ${center}`)
await page.screenshot({ path: shotPath('references-applied.png') })

// ---- a coordinate system by hand --------------------------------------------
await click(page, '[data-test=start-frame]')
await page.waitForSelector('[data-test=align-frame-box]')
await page.select('[data-test=align-frame-origin]', String(points[0].id))
for (const [axis, v] of [['x', 0], ['y', 1], ['z', 0]]) await type(`[data-test=align-frame-x-${axis}]`, v)
await sleep(200)
await page.screenshot({ path: shotPath('references-frame.png') })
await click(page, '[data-test=apply-alignment]')
await page.waitForFunction(() => !document.querySelector('[data-test=align-frame-box]'))
await sleep(300)
const [first, second] = (await store('elements')).map((e) => e.fit.center)
check(first.every((v) => Math.abs(v) < 1e-3), `the zero point is the element named: ${first}`)
check(Math.abs(second[1] - 60) < 1e-3, `and the old Y runs along X, so the old −X along Y: ${second}`)
check(!(await page.$('[data-test=references-record]')), 'the references are no longer said to hold it')

// ---- on chosen elements -----------------------------------------------------
await run('align.clear')
for (const point of [[0, 0, 10], [30, 0, 0], [0, -20, 0]]) await run('element.fit', { kind: 'plane', at: { point } })
const planes = (await store('elements')).filter((e) => e.kind === 'plane')
await page.click('[data-test=workspace-deviation]')
const input = await page.waitForSelector('[data-test=slot-reference] input[type=file]')
await input.uploadFile(MOVED)
await page.waitForFunction(() => document.querySelector('[data-test=align-placed]')?.disabled === false, { timeout: 60_000 })
await click(page, '[data-test=align-placed]')
await page.waitForSelector('[data-test=align-as-placed]')
const dev = () =>
  page.evaluate(async () => {
    const { align, stats, alignMessage } = (await import('/src/state/deviationStore.ts')).useDeviation.getState()
    return { source: align?.source, t: align && [...align.transform.t], max: stats?.max, alignMessage }
  })
await page.waitForFunction(async () => (await import('/src/state/deviationStore.ts')).useDeviation.getState().mapStatus === 'ready')
const placed = await dev()
check(placed.source === 'placed' && Math.abs(placed.max - Math.hypot(0.3, 0.2, 0.1)) < 1e-3, `as placed, the map reads the move, whole at a corner: ${placed.max}`)
await click(page, '[data-test=elements-start]')
for (const p of planes.slice(0, 2)) await click(page, `[data-test=elements-fit-${p.id}]`)
await click(page, '[data-test=elements-run]')
await page.waitForFunction(async () => (await import('/src/state/deviationStore.ts')).useDeviation.getState().alignMessage !== null)
check((await page.evaluate(() => document.querySelector('.panel').textContent.includes('leave the part free: moving along Y'))), 'two faces are refused, the slide between them named')
await page.screenshot({ path: shotPath('references-refused.png') })
await click(page, `[data-test=elements-fit-${planes[2].id}]`)
await click(page, '[data-test=elements-run]')
await page.waitForSelector('[data-test=fitted-on]', { timeout: 60_000 })
const fitted = await dev()
check(fitted.source === 'local' && [0.3, -0.2, 0.1].every((v, k) => Math.abs(fitted.t[k] - v) < 2e-3), `three faces find the move: ${fitted.t}`)
console.log('per element:', await text('[data-test=fitted-on]'))
await page.screenshot({ path: shotPath('references-fitted.png') })

await finish(browser, consoleErrors)
