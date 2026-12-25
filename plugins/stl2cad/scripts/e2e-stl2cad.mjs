// SPDX-License-Identifier: AGPL-3.0-only
// End-to-end test for STL to CAD: a threaded rod made in the CAD kernel and
// written as an STL is opened, its faces found — the thread's flanks among
// them — one is selected by a click, triangles are taken out and given back,
// undone and redone, the solid is built and written as STEP and held against
// the mesh, the part is aligned with its faces, and they come back with the
// project — or are said not to fit, on a mesh changed under them.
//
// Prereqs: dev server running (npm run dev), Chrome installed.
//   node plugins/stl2cad/scripts/e2e-stl2cad.mjs
// Env: CHROME (chrome.exe path), APP_URL, SHOT_DIR.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { writeBinarySTL } from 'meshstep'
import { OcctKernel } from 'occt-wasm'
import { check, click, finish, launchApp, loadScan, MOD, OUT_DIR, shotPath, sleep } from '../../../scripts/e2e-lib.mjs'

mkdirSync(OUT_DIR, { recursive: true })
const k = await OcctKernel.init()
const groove = k.threadGroove({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 }, { pitch: 1.5, length: 10, coverRadius: 5, rootRadius: 4.08, coverHalfWidth: 0.656, rootHalfWidth: 0.125 })
const rod = k.cut(k.makeCylinder(5, 10), groove)
const volume = k.getVolume(rod)
const STL = join(mkdtempSync(join(tmpdir(), 'stl2cad-')), 'rod.stl')
const mesh = k.meshShape(rod, { linearDeflection: 0.02, angularDeflection: 0.35 })
writeFileSync(STL, writeBinarySTL({ positions: mesh.positions, indices: mesh.indices }))

const { browser, page, consoleErrors } = await launchApp({ width: 1600, height: 1000, protocolTimeout: 300_000 })
const run = (name, input = {}) =>
  page.evaluate(
    async (n, i) => {
      const { runCommand } = await import('/src/commands/registry.ts')
      ;(await import('/src/commands/core.ts')).registerCoreCommands()
      try {
        const r = await runCommand(n, i)
        return { ok: true, result: r?.file ? { name: r.file.name, text: new TextDecoder().decode(r.file.bytes) } : r }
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
const screenOf = (p) =>
  page.evaluate((p) => {
    const cam = window.__bananascan.scene().viewport.camera
    cam.updateMatrixWorld()
    const v = cam.position.clone().set(...p).project(cam)
    const b = document.querySelector('.viewslot canvas').getBoundingClientRect()
    return [b.x + ((v.x + 1) / 2) * b.width, b.y + ((1 - v.y) / 2) * b.height]
  }, p)
const keys = async (key) => {
  await page.keyboard.down(MOD)
  await page.keyboard.press(key)
  await page.keyboard.up(MOD)
  await idle()
}

await loadScan(page, STL)
const opened = await run('workspace.set', { workspace: 'stl2cad' })
check(opened.ok, `the workspace opens ${opened.error ?? ''}`)
await sleep(500)

await click(page, '[data-test=stl2cad-find]')
await page.waitForSelector('[data-test=stl2cad-found]', { timeout: 120_000 })
await idle()
let faces = (await run('stl2cad.faces')).result
const kinds = (f) => f.faces.map((x) => x.surface.kind).sort().join(' ')
check(kinds(faces) === 'cylinder cylinder helix helix plane plane', `the rod is two flanks, crest, root and two ends (${kinds(faces)})`)
const flank = faces.faces.find((f) => f.surface.kind === 'helix')
check(flank && Math.abs(flank.surface.lead - 1.5) < 1e-4 && flank.surface.hand === 'right' && Math.abs(flank.surface.flankAngle - 30) < 0.1, `a flank says its lead, hand and angle (${JSON.stringify(flank?.surface)})`)
check((await text('[data-test=stl2cad-scan-warning]')) === null, 'and is no longer taken for a scan')
await shot('stl2cad-faces.png')

// The rod's top end, clicked.
await run('view.set', { view: 'top' })
await sleep(1200)
const end = await screenOf([0, 0, 10])
await page.mouse.click(...end)
await sleep(600)
check(/a plane/.test((await text('[data-test=stl2cad-picked]')) ?? ''), `a click says what the face lies on (${await text('[data-test=stl2cad-picked]')})`)
await shot('stl2cad-picked.png')

// Taken out, undone, redone, given back to its neighbours one by one: here
// made a face again, by the panel's own button.
await click(page, '[data-test=stl2cad-remove]')
await idle()
check((await text('[data-test=stl2cad-loose]')) !== null, `what was taken out is said to be on no face (${await text('[data-test=stl2cad-loose]')})`)
await shot('stl2cad-loose.png')
await click(page, '[data-test=stl2cad-build]')
await idle()
const refused = (await text('[data-test=stl2cad-solid-refused]')) ?? (await text('[data-test=stl2cad-error]'))
check(/on no face/.test(refused ?? ''), `and no solid is built meanwhile (${refused})`)
await page.mouse.move(5, 5)
await keys('z')
check((await text('[data-test=stl2cad-loose]')) === null, 'undo puts it back')
await keys('y')
check((await text('[data-test=stl2cad-loose]')) !== null, 'redo takes it out again')
await page.mouse.click(...end)
await sleep(800)
check(/on no face/.test((await text('[data-test=stl2cad-selected]')) ?? ''), `the loose patch is selected whole (${await text('[data-test=stl2cad-selected]')})`)
await click(page, '[data-test=stl2cad-make]')
await idle()
faces = (await run('stl2cad.faces')).result
check(kinds(faces) === 'cylinder cylinder helix helix plane plane' && faces.loose === 0, `made a face again, it is the plane it was (${await text('[data-test=stl2cad-edit-note]')})`)

await click(page, '[data-test=stl2cad-build]')
await idle()
await page.waitForSelector('[data-test=stl2cad-solid], [data-test=stl2cad-solid-refused], [data-test=stl2cad-error]', { timeout: 60_000 })
if (!(await page.$('[data-test=stl2cad-solid]'))) {
  check(false, `the solid is built (${(await text('[data-test=stl2cad-solid-refused]')) ?? (await text('[data-test=stl2cad-error]'))})`)
  await finish(browser, consoleErrors)
  process.exit()
}
const state = (await run('session.state')).result
const solid = state.plugins?.stl2cad?.solid ?? null
check(solid?.valid === true && Math.abs(solid.volume / volume - 1) < 1e-4, `the solid is valid and has the rod's volume (${solid?.volume} of ${volume.toFixed(3)})`)
const line = (await text('[data-test=stl2cad-step-check]')) ?? ''
check(solid?.step?.readBack === true && /read back: closed, valid, the same \d+ faces, its volume within 0\.001 %/.test(line), `its STEP file is read back, in a line (${line})`)
check(/Thread flanks/.test((await text('[data-test=stl2cad-solid]')) ?? ''), 'its flanks are listed as such')
await run('view.set', { view: 'iso' })
await sleep(1200)
await shot('stl2cad-solid.png')

// The deviation, on the mesh and on the solid, by clicks.
await click(page, '[data-test=stl2cad-map-mesh]')
await idle()
const onMesh = (await run('session.state')).result.plugins.stl2cad.deviation
check(onMesh?.on === 'mesh' && onMesh.within === 1 && Math.abs(onMesh.farthest) < 0.005, `every vertex of the mesh lies on the solid (${JSON.stringify(onMesh)})`)
await click(page, '[data-test=stl2cad-map-solid]')
await idle()
const onSolid = (await run('session.state')).result.plugins.stl2cad.deviation
// The mesh was cut to within 0.02 of the rod.
check(onSolid?.on === 'solid' && onSolid.farthest < -0.005 && onSolid.farthest > -0.03, `the solid stands off the mesh by its chords (${onSolid?.farthest})`)
check(/^\d+\.\d % of .* points on the solid lie within/.test((await text('[data-test=stl2cad-map-summary]')) ?? ''), 'the card sums it up')
check((await page.$('[data-test=stl2cad-map-legend]')) !== null, 'the scale stands beside the map')
const before = await page.evaluate(() => window.__bananascan.scene().viewport.camera.position.toArray())
await click(page, '[data-test=stl2cad-map-place]')
await sleep(1000)
const after = await page.evaluate(() => window.__bananascan.scene().viewport.camera.position.toArray())
check(before.some((x, i) => Math.abs(x - after[i]) > 0.1) && /mm at/.test((await text('[data-test=stl2cad-map-looked]')) ?? ''), 'a click on the worst place goes to it')
await shot('stl2cad-deviation.png')
const answer = await run('stl2cad.deviation', { on: 'solid', tolerance: 0.05 })
check(answer.ok && answer.result.within === 1 && answer.result.tolerance === 0.05 && answer.result.places.length === 1, 'the command answers the same, at its own tolerance')

const step = await run('stl2cad.export_step')
check(step.ok && /B_SPLINE_SURFACE/.test(step.result.text) && /CYLINDRICAL_SURFACE/.test(step.result.text), `the STEP file has them as spline surfaces ${step.error ?? ''}`)
const back = k.importStep(step.result.text)
check(k.isValid(back) && Math.abs(k.getVolume(back) / volume - 1) < 1e-4, `and reads back as the same solid (${k.getVolume(back).toFixed(3)} mm³)`)

// An alignment moves the faces with the mesh, and undoing it moves them back.
const held = () =>
  page.evaluate(async () => {
    const { useStlCad } = await import('/plugins/stl2cad/state/stlCadStore.ts')
    const { surfaceDistance } = await import('/plugins/stl2cad/core/surfaces.ts')
    const { found } = useStlCad.getState()
    const mesh = window.__bananascan.scene().scanMesh()
    if (!found) return null
    let off = 0
    for (let i = 0; i < mesh.indices.length; i++) {
      const v = 3 * mesh.indices[i], f = found.faceOf[Math.floor(i / 3)]
      off = Math.max(off, surfaceDistance(found.faces[f].surface, mesh.positions[v], mesh.positions[v + 1], mesh.positions[v + 2]))
    }
    return { off, faces: found.faces.length, edits: found.edits, of: found.of === mesh.indices, first: mesh.positions[0] }
  })
const as = await held()
const aligned = await run('align.datum', { primary: { points: [[4, 0, 0], [-2, 3, 0], [-2, -3, 0]] }, primaryAxis: 'x+' })
await run('workspace.set', { workspace: 'stl2cad' })
await idle()
const turned = await held()
check(aligned.ok && turned?.off < 1e-3 && turned.of && turned.first !== as.first, `aligned, the faces lie on the mesh where it now is (${JSON.stringify(turned)}) ${aligned.error ?? ''}`)
check(/moved, its faces with it/.test((await text('[data-test=stl2cad-edit-note]')) ?? '') && (await page.$('[data-test=stl2cad-solid]')) === null, 'the solid, left where the mesh was, goes, and the panel says so')
await shot('stl2cad-aligned.png')
await run('history.undo')
await idle()
const undone = await held()
check(undone?.off < 1e-3 && undone.of && undone.faces === as.faces, `and undone, where it was (${JSON.stringify(undone)})`)

// The faces in a project, opened again.
faces = (await run('stl2cad.faces')).result
const project = (change) =>
  page.evaluate(async (change) => {
    const { runCommand } = await import('/src/commands/registry.ts')
    const { unpackProject, packProject } = await import('/src/core/project/archive.ts')
    const saved = await runCommand('project.save', {})
    let bytes = saved.file.bytes
    const { manifest, members } = unpackProject(bytes)
    if (change) {
      const files = [...members].map(([name, bytes]) => ({ name, bytes: bytes.slice() }))
      if (change === 'mesh') {
        // One corner of one triangle in the STL, moved a twentieth of a millimetre — and every other at its place.
        const stl = files.find((f) => f.name === manifest.scan.member).bytes
        const view = new DataView(stl.buffer)
        const at = [0, 4, 8].map((o) => view.getFloat32(84 + 12 + o, true))
        for (let v = 0; v < (stl.length - 84) / 50; v++) for (let c = 0; c < 3; c++) {
          const p = 84 + 50 * v + 12 + 12 * c
          if (at.every((x, i) => view.getFloat32(p + 4 * i, true) === x)) view.setFloat32(p, at[0] + 0.05, true)
        }
      } else delete manifest.stl2cad
      bytes = packProject(manifest, files.filter((f) => change === 'mesh' || !f.name.startsWith('stl2cad')))
    }
    await runCommand('project.load', { bytes, name: 'rod.bananascan', discard: true })
    return { kept: manifest.stl2cad ? Object.keys(manifest.stl2cad) : null, members: [...members.keys()] }
  }, change ?? null).catch((e) => ({ error: String(e) }))
const kept = await project()
await run('workspace.set', { workspace: 'stl2cad' })
await idle()
const again = (await run('stl2cad.faces')).result
check(JSON.stringify(again?.faces) === JSON.stringify(faces.faces), `a project opened again has the faces it was saved with (${JSON.stringify(kept)})`)
check((await held())?.edits > 0 && (await page.$('[data-test=stl2cad-found]')) !== null, 'the edits by hand among them, in the panel')
await shot('stl2cad-reopened.png')
await click(page, '[data-test=stl2cad-build]')
await idle()
check((await run('session.state')).result.plugins.stl2cad.solid?.valid === true, 'and builds the solid again')

const changed = await project('mesh')
await run('workspace.set', { workspace: 'stl2cad' })
await idle()
const says = (await text('[data-test=stl2cad-error]')) ?? ''
check(!changed.error && (await held()) === null && /no longer fit its mesh/.test(says), `on a mesh changed under them they are not shown, and it says so (${says} ${changed.error ?? ''})`)
await shot('stl2cad-no-longer-fit.png')
const older = await project('older')
await run('workspace.set', { workspace: 'stl2cad' })
await idle()
check(!older.error && (await held()) === null && (await text('[data-test=stl2cad-error]')) === null, `a project saved before the faces were kept opens as it did ${older.error ?? ''}`)

await finish(browser, consoleErrors)
