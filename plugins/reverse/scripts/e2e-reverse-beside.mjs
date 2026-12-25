// SPDX-License-Identifier: AGPL-3.0-only
// A reference beside the part, end to end in the page: a bracket modelled on
// a scan of it (0.02 mm of noise) and compared in Deviation; a reference
// that lies elsewhere opened beside it; the scan aligned onto that with the
// part carried — the part's own comparison giving the same numbers before
// and after; the scan and the part read against it, its colours shown; the
// row in the panel; undo taking back each step; and all of it there after
// save and load.
//
// Prereqs: the app served (npm run dev, or npm run preview), Chrome, and the
// agent server's dependencies (npm --prefix mcp ci).
//   node plugins/reverse/scripts/e2e-reverse-beside.mjs
// Env: APP_URL, CHROME, OUT_DIR.
import { writeFileSync } from 'node:fs'
import { canvasRect, check, click, fail, finish, launchAgent, launchApp, OUT_DIR, pixelDiff, shotPath, sleep } from '../../../scripts/e2e-lib.mjs'
import { startAgent } from '../../../mcp/tests/client.js'

// ---- the bracket: an L in plan, 60 by 40, 12 high -------------------------------
const OUTLINE = [[0, 0], [60, 0], [60, 14], [18, 14], [18, 40], [0, 40]]
const HEIGHT = 12
/** Where the file has it to where the scan does: 24° about a tilted axis. */
const AWAY = (() => {
  const l = Math.hypot(0.2, 0.3, 1)
  const [x, y, z] = [0.2 / l, 0.3 / l, 1 / l]
  const a = (24 * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a), k = 1 - c
  return { r: [c + x * x * k, x * y * k - z * s, x * z * k + y * s, y * x * k + z * s, c + y * y * k, y * z * k - x * s, z * x * k - y * s, z * y * k + x * s, c + z * z * k], t: [31, -12, 8] }
})()
const under = (m, p) => [0, 1, 2].map((i) => m.r[i * 3] * p[0] + m.r[i * 3 + 1] * p[1] + m.r[i * 3 + 2] * p[2] + m.t[i])
const corners = OUTLINE.flatMap(([x, y]) => [[x, y, 0], [x, y, HEIGHT]])

let seed = 7
const random = () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
const gaussian = () => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random())

/** Its faces as squares `step` mm wide at most, each corner moved by
 *  `noise` mm (one sigma) along its face, and all of it by `pose`. */
function bracket({ step, noise = 0, pose = { r: [1, 0, 0, 0, 1, 0, 0, 0, 1], t: [0, 0, 0] } }) {
  const tris = []
  const moved = new Map()
  const at = (p, n) => {
    const key = p.map((v) => v.toFixed(4)).join()
    if (!moved.has(key)) moved.set(key, under(pose, p.map((v, k) => v + n[k] * noise * (noise ? gaussian() : 0))))
    return moved.get(key)
  }
  const face = (o, u, v, lu, lv) => {
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
    const nu = Math.max(1, Math.round(lu / step)), nv = Math.max(1, Math.round(lv / step))
    const p = (i, j) => at(o.map((c, k) => c + (u[k] * lu * i) / nu + (v[k] * lv * j) / nv), n)
    for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) tris.push([p(i, j), p(i + 1, j), p(i + 1, j + 1)], [p(i, j), p(i + 1, j + 1), p(i, j + 1)])
  }
  // The caps as three boxes of the L, so their edges meet the walls'.
  for (const [x, y, w, h] of [[0, 0, 18, 14], [18, 0, 42, 14], [0, 14, 18, 26]]) {
    face([x, y, HEIGHT], [1, 0, 0], [0, 1, 0], w, h)
    face([x, y, 0], [0, 1, 0], [1, 0, 0], h, w)
  }
  const wall = (a, b) => {
    const l = Math.hypot(b[0] - a[0], b[1] - a[1])
    face([a[0], a[1], 0], [(b[0] - a[0]) / l, (b[1] - a[1]) / l, 0], [0, 0, 1], l, HEIGHT)
  }
  const ring = [[0, 0], [18, 0], [60, 0], [60, 14], [18, 14], [18, 40], [0, 40], [0, 14]]
  ring.forEach((a, i) => wall(a, ring[(i + 1) % ring.length]))
  const out = Buffer.alloc(84 + tris.length * 50)
  out.writeUInt32LE(tris.length, 80)
  tris.forEach((t, i) => t.forEach((p, j) => p.forEach((v, k) => out.writeFloatLE(v, 84 + i * 50 + 12 + j * 12 + k * 4))))
  return out
}
const SCAN = shotPath('beside-scan.stl')
const FILE = shotPath('beside-as-built.stl')
writeFileSync(SCAN, bracket({ step: 1, noise: 0.02 }))
writeFileSync(FILE, bracket({ step: 60, pose: AWAY }))
const BEHIND = shotPath('beside-behind.stl')
writeFileSync(BEHIND, bracket({ step: 60, pose: { r: [1, 0, 0, 0, 1, 0, 0, 0, 1], t: [0, 400, 14] } }))

// ---- the page and the agent --------------------------------------------------------
const { agent } = await launchAgent(startAgent)
const ok = async (name, input) => {
  const r = await agent.call(name, input)
  if (r.error) fail(`${name}: ${r.text}`)
  return r.json ?? {}
}
const link = /(\S+#agent=\d+:[\w-]+)/.exec((await ok('bananascan_status')).howToConnect ?? '')?.[1]
const { browser, page, consoleErrors } = await launchApp({ url: link, protocolTimeout: 300_000 })
try {
  await ok('bananascan_wait', { for: 'page', timeoutSeconds: 60 })
  const state = async () => (await ok('session_state')).deviation
  const shot = async (name) => {
    await sleep(600)
    await page.screenshot({ path: shotPath(name) })
  }
  const sameStats = (a, b, mm) => a && b && a.measured === b.measured && ['mean', 'sigma', 'min', 'max', 'rms'].every((k) => Math.abs(a[k] - b[k]) <= mm)
  const says = (s) => s && `mean ${s.mean}, sigma ${s.sigma}, min ${s.min}, max ${s.max}, of ${s.measured}`

  // ---- a part modelled, and compared with the scan ----
  await ok('scan_open', { path: SCAN, units: 'mm' })
  const entities = OUTLINE.map((a, i) => ({ id: i + 1, kind: 'line', a, b: OUTLINE[(i + 1) % OUTLINE.length], fixed: true }))
  await ok('reverse_feature_add', { feature: { kind: 'sketch', name: 'Plan', plane: { kind: 'world', axis: 'z', offset: 0 }, sketch: { entities } } })
  const made = await ok('reverse_feature_add', { feature: { kind: 'extrude', name: 'Bracket', sketchId: 'Plan', regions: 'all', extent: { kind: 'distance', from: 0, to: HEIGHT }, op: 'new' } })
  check(made.result?.status === 'ok', `the bracket is modelled (${made.result?.status})`)
  await ok('reverse_body_compare_in_deviation', { ways: 'scan' })
  const compared = await ok('reverse_body_compare', {})
  const before = (await state()).stats
  check(before?.measured > 5000, `the part’s own comparison: ${says(before)}`)

  // ---- a reference beside it ----
  const opened = await ok('deviation_open_reference', { path: FILE, units: 'mm', beside: true })
  check(opened.beside?.fileName?.endsWith('.stl') && opened.beside.shown, `opened beside the part: ${opened.beside?.fileName}, ${opened.beside?.triangles} triangles`)
  check(sameStats((await state()).stats, before, 0), 'the part’s own comparison as it was')
  const row = () => page.$eval('[data-test=slot-beside]', (e) => e.textContent).catch(() => '')
  check((await row()).includes(opened.beside.fileName), `its row in the panel: “${await row()}”`)
  await ok('view_set', { view: 'iso', fit: true })
  await shot('beside-1-opened.png')
  await click(page, '[data-test=beside-eye]')
  check((await state()).beside.shown === false, 'the eye hides it')
  await shot('beside-2-hidden.png')
  await click(page, '[data-test=beside-eye]')
  check((await state()).beside.shown === true, 'and shows it again')

  // ---- the scan aligned onto it, the part carried ----
  const aligned = await ok('deviation_align', { onto: 'beside', carry: true })
  const m = { r: aligned.applied.rotation, t: aligned.applied.translation }
  const off = Math.max(...corners.map((p) => Math.hypot(...under(m, p).map((v, k) => v - under(AWAY, p)[k]))))
  check(off < 0.02, `the scan lies on it within ${off.toFixed(4)} mm at the worst corner (fit rms ${aligned.beside.fit.rms})`)
  check(aligned.carried?.features === 2, `the part carried (${JSON.stringify(aligned.carried)})`)
  const after = await state()
  check(sameStats(after.stats, before, 0), `the part’s own comparison after: ${says(after.stats)}`)
  const again = (await ok('deviation_measure', {})).deviation.stats
  check(sameStats(again, before, 1e-4), `and measured again: ${says(again)}`)
  const recompared = await ok('reverse_body_compare', {})
  check(Math.abs(recompared.rms - compared.rms) < 1e-4, `reverse.body.compare: rms ${compared.rms} before, ${recompared.rms} after`)
  await ok('view_set', { view: 'iso', fit: true })
  await shot('beside-3-aligned.png')

  // ---- read against it ----
  const scan = await ok('deviation_measure', { against: 'beside', show: true })
  check(Math.abs(scan.stats.mean) < 0.005 && scan.stats.sigma < 0.025, `the scan against it: ${says(scan.stats)}`)
  check(/beside-as-built/.test(await page.$eval('[data-test=beside-title]', (e) => e.textContent).catch(() => '')), 'its scale is over the view, by its name')
  const picture = await ok('view_render', {})
  check(picture.map?.against === 'beside', `a picture says what its colours are (${JSON.stringify(picture.map)})`)
  await shot('beside-4-scan-colours.png')
  const part = await ok('deviation_measure', { against: 'beside', of: 'part', show: true })
  check(Math.max(Math.abs(part.stats.min), Math.abs(part.stats.max)) < 0.02, `the part against it: ${says(part.stats)}, ${part.withinTolerancePct} % of ${part.areaMm2} mm² within the tolerance`)
  await shot('beside-5-part-colours.png')
  check(sameStats((await state()).stats, again, 0), 'the main figures none of it')
  await click(page, '[data-test=beside-map-off]')
  check((await state()).beside.painted === null, 'the panel’s key brings the main map back')
  await shot('beside-6-main-map.png')

  // ---- the main map's own figures under the other's colours ----
  await ok('deviation_measure', { against: 'beside', show: true })
  await ok('deviation_settings', { tolerance: 0.02 })
  await sleep(500)
  const told002 = (await agent.call('report_get', { workspace: 'deviation', format: 'text' })).text
  check(/within ±0\.02 mm/.test(told002), 'the report counts within the tolerance set while the colours are the other’s')
  await ok('deviation_settings', { tolerance: before.tolerance })
  await click(page, '[data-test=source-element]')
  await sleep(500)
  check((await page.$('[data-test=beside-title]')) === null, 'measuring against an element takes its colours off')
  await click(page, '[data-test=source-reference]')
  await sleep(500)

  // ---- saved and opened ----
  const kept = await state()
  const saved = await ok('project_save', { path: OUT_DIR })
  await ok('session_reset', { discard: true })
  check((await state()).beside === undefined, 'a new session has none')
  await ok('project_load', { path: saved.file?.path, discard: true })
  const loaded = await state()
  check(loaded.beside?.fileName === kept.beside.fileName && JSON.stringify(loaded.beside.pose) === JSON.stringify(kept.beside.pose) && loaded.beside.fit?.rms === kept.beside.fit.rms, 'after save and load it is there, where it stood, with its fit')
  check(sameStats(loaded.stats, before, 1e-4), `the part’s own comparison after loading: ${says(loaded.stats)}`)
  check((await ok('reverse_feature_list', {})).features?.length === 2, 'and the part')
  const reread = await ok('deviation_measure', { against: 'beside' })
  check(sameStats(reread.stats, scan.stats, 1e-4), `the scan against it, read again: ${says(reread.stats)}`)

  // ---- undo, each step ----
  await ok('deviation_remove_beside', {})
  check((await state()).beside === undefined && (await row()).includes('No reference beside'), 'taken away')
  await ok('history_undo', {})
  check((await state()).beside?.fileName === kept.beside.fileName, 'undo brings it back')
  await click(page, '[data-test=beside-remove]')
  await sleep(500)
  check((await state()).beside === undefined, 'the panel’s bin takes it away too')
  // A loaded project starts a new history: the steps of the start again.
  await ok('align_clear', { carry: true })
  await sleep(500)
  const told = JSON.stringify((await ok('reverse_feature_list', {})).features)
  await ok('deviation_open_reference', { path: FILE, units: 'mm', beside: true })
  await ok('deviation_align', { onto: 'beside', carry: true })
  check(JSON.stringify((await ok('reverse_feature_list', {})).features) !== told, 'the part moved')
  await ok('history_undo', {})
  const undone = await state()
  check(undone.beside?.fit === null && JSON.stringify((await ok('reverse_feature_list', {})).features) === told, 'undo takes the alignment back, the part and the scan where they were')
  await ok('history_undo', {})
  check((await state()).beside === undefined, 'undo takes the reference away')
  await ok('history_redo', {})
  await ok('history_redo', {})
  check((await state()).beside?.fit?.rms > 0, 'redo opens and aligns it again')

  // ---- far behind the scan, the view fitted to the scan alone ----
  await ok('align_clear', {})
  await ok('deviation_open_reference', { path: BEHIND, units: 'mm', beside: true })
  await click(page, '[data-test=beside-eye]')
  await ok('view_set', { view: 'front', fit: true })
  const stage = async () => {
    await sleep(600)
    const { x, y, w, h } = await canvasRect(page)
    return page.screenshot({ encoding: 'base64', clip: { x, y, width: w, height: h } })
  }
  const without = await stage()
  await click(page, '[data-test=beside-eye]')
  const seen = await pixelDiff(page, without, await stage())
  check(seen > 1, `a file 400 mm behind the scan is not cut away: ${seen.toFixed(1)} % of the view`)
} catch (e) {
  fail(e.stack ?? String(e))
}
await agent.close?.()
await finish(browser, consoleErrors)
process.exit(process.exitCode ?? 0)
