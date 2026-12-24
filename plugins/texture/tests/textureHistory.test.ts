// SPDX-License-Identifier: AGPL-3.0-only
// Each change of the Texture workspace one step of the undo history (T18),
// with the part's finer copy (T24) made, painted on, undone and redone in
// step with the worker and the viewport.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { english } from '../../../src/i18n'
import { clearHistory, configureHistory, installHistory, redo, registerHistory, undo, useHistory } from '../../../src/state/historyStore'
import { useShell } from '../../../src/state/shellStore'
import { useStore } from '../../../src/state/store'
import { scanRemapped, scanSwapped, scanSwapping } from '../../../src/app/scanEvents'
import { bucketFill } from '../app/applyPaint'
import { applySmartPart, useSmart } from '../app/smartActions'
import { textureHistory } from '../app/textureHistory'
import { addTextureLayer, finer, followScan, holdPart, partAsItIs, showPart, usePartView } from '../app/workingPart'
import { cutVertices } from '../core/partCut'
import { activeLayer, maskCount, useApply } from '../state/applyStore'
import { useCapture } from '../state/captureStore'
import { useTexture } from '../state/textureStore'
import { makeProcedural } from '../core/procedural'
import { rigidFromAxisAngle } from '../../../src/core/deviation/rigid'
import { scanMoved } from '../../../src/app/scanEvents'
import '../../../src/commands/core'
import { textureCommands } from '../app/textureCommands'
import { box, plate } from './applyShapes'
import { sceneNoting, workerOn } from './workerKit'

const part = box(0, 0, 0, 40, 20, 5)
let worker: ReturnType<typeof workerOn>
let scene: ReturnType<typeof sceneNoting>
vi.mock('../../../src/commands/host', () => ({ commandHost: () => ({ session: { clientRef: worker.ref, sceneRef: scene.ref } }) }))

vi.mock('../app/libraryActions', async (real) => ({
  ...(await real<typeof import('../app/libraryActions')>()),
  textureOf: async () => makeProcedural({ kind: 'ribs', params: { width: 4, height: 4, depth: 0.5 } }),
}))

let stops: (() => void)[] = []
beforeEach(() => {
  worker = workerOn(part)
  scene = sceneNoting()
  useApply.getState().reset()
  useCapture.getState().reset()
  useSmart.getState().setParts(null, 0)
  useSmart.getState().setKeepClear(true)
  usePartView.setState({ shown: null })
  useTexture.setState({ half: 'apply', running: null })
  useStore.setState({ vertexCount: 8, triangleCount: 12, busy: false })
  useShell.getState().setWorkspace('texture')
  clearHistory()
  stops = [configureHistory({}), registerHistory(textureHistory), installHistory(), followScan()]
})
afterEach(() => stops.reverse().forEach((stop) => stop()))

const steps = () => useHistory.getState().past.map((e) => english(e.label))
const cut = () => useApply.getState().cut

describe('laying a texture on, by command', () => {
  const command = (name: string) => textureCommands.find((c) => c.name === name)!.run as (input: unknown) => Promise<Record<string, any>>

  it('lays, turns and slides it, each one step, and goes with the part', async () => {
    const id = (await addTextureLayer(worker.ref, 'tex', 'Knurl'))!
    await showPart(worker.ref, scene.ref, true)
    await bucketFill([20, 10, 5], worker.ref, scene.ref)
    clearHistory()
    const mapping = () => useApply.getState().layers[0].mapping
    const laid = await command('layer_lay')({ layer: id, as: 'flattened' })
    expect(laid.stretch.max).toBeLessThan(0.01)
    expect(laid.pieces).toBe(1)
    expect(english(useStore.getState().statusText)).toMatch(/^Knurl: Laid over the surface.* 0\.0 % at most/)

    const placed = await command('layer_place')({ layer: id, at: [10, 5, 5], along: [0, 1, 0], by: [0, 2, 0] })
    expect(placed.along[1]).toBeCloseTo(1, 6)
    expect(placed.at).toEqual([10, 5, 5])
    const now = useApply.getState().layers[0].placement
    await command('layer_place')({ layer: id, at: [10, 5, 5] })
    expect(steps()).toEqual(['Texture: change a layer', 'Texture: change a layer'])

    // The part turned a quarter about z: the hold of the layout goes along.
    const was = mapping()
    scanMoved(rigidFromAxisAngle([0, 0, 1], Math.PI / 2))
    const m = mapping()
    if (m.kind !== 'flattened' || was.kind !== 'flattened') throw new Error('not flattened')
    expect(m.origin[0]).toBeCloseTo(-was.origin[1], 6)
    expect(m.origin[1]).toBeCloseTo(was.origin[0], 6)
    scanMoved(rigidFromAxisAngle([0, 0, 1], -Math.PI / 2))
    await undo()
    expect(useApply.getState().layers[0].placement).not.toEqual(now)
    await expect(command('layer_place')({ layer: id, along: [0, 0, 1] })).rejects.toThrow(/off the surface/)
  })

  it('says why a closed surface is not laid out', async () => {
    const id = (await addTextureLayer(worker.ref, 'tex', 'Knurl'))!
    useApply.getState().setMask(id, Uint32Array.from({ length: useApply.getState().vertexCount }, (_, v) => v), useApply.getState().vertexCount)
    await expect(command('layer_lay')({ layer: id, as: 'flattened' })).rejects.toThrow(/closes on itself/)
    expect(useApply.getState().layers[0].mapping.kind).toBe('triplanar')
  })
})

describe('a layer on a coarse part', () => {
  it('makes the finer copy in the one step of adding it, and undo takes both back', async () => {
    const id = await addTextureLayer(worker.ref, 'tex', 'Knurl')
    expect(steps()).toEqual(['Texture: add the layer Knurl'])
    expect(cut()).not.toBeNull()
    expect(cut()!.base).toBe(8)
    expect(useApply.getState().layers[0].mask.length).toBe(cutVertices(cut()!))
    // The scan in the worker is as it was.
    expect([...worker.scan().positions]).toEqual([...part.positions])
    await showPart(worker.ref, scene.ref, true)
    expect(scene.state.shown).toBe(true)
    expect(scene.state.copy!.vertexCount).toBe(cutVertices(cut()!))

    const made = cut()
    await undo()
    expect(useApply.getState().layers).toHaveLength(0)
    expect(cut()).toBeNull()
    expect(scene.state.copy).toBeNull()
    await redo()
    expect(cut()).toBe(made)
    expect(useApply.getState().active).toBe(id)
    expect(scene.state.shown).toBe(true)
  })

  it('fills a whole face of it from a place on the face, as one step', async () => {
    await addTextureLayer(worker.ref, 'tex', 'Knurl')
    await showPart(worker.ref, scene.ref, true)
    const r = await bucketFill([20, 10, 5], worker.ref, scene.ref)
    expect(r!.vertices).toBeGreaterThan(1000)
    expect(activeLayer()!.mapping.kind).toBe('planar')
    expect(steps()).toEqual(['Texture: add the layer Knurl', 'Texture: fill Knurl'])
    await undo()
    expect(maskCount(activeLayer()!.mask)).toBe(0)
    expect(activeLayer()!.mapping.kind).toBe('triplanar')
    await redo()
    expect(maskCount(activeLayer()!.mask)).toBe(r!.vertices)
  })

  it('carries what is painted onto another copy, and back onto the part', async () => {
    await addTextureLayer(worker.ref, 'tex', 'Knurl')
    await bucketFill([20, 10, 5], worker.ref, scene.ref)
    const coarse = cutVertices(cut()!), covered = maskCount(activeLayer()!.mask)
    await finer(worker.ref, cut()!.edge / 2)
    expect(cutVertices(cut()!)).toBeGreaterThan(2 * coarse)
    expect(maskCount(activeLayer()!.mask) / cutVertices(cut()!)).toBeCloseTo(covered / coarse, 1)
    partAsItIs()
    expect(cut()).toBeNull()
    expect([...activeLayer()!.mask]).toEqual([0, 0, 0, 0, 1, 1, 1, 1])
    await undo()
    expect(cutVertices(cut()!)).toBeGreaterThan(2 * coarse)
    // A layer more leaves the copy be.
    const same = cut()
    await addTextureLayer(worker.ref, 'tex', 'Two')
    expect(cut()).toBe(same)
  })

  it('is put into a worker that lost it, and dropped when it was cut from another mesh', async () => {
    await addTextureLayer(worker.ref, 'tex', 'Knurl')
    worker.replace(part)
    worker.asked.length = 0
    expect(await holdPart(worker.ref.current!)).not.toBeNull()
    expect(worker.asked).toEqual(['partHeld', 'partSet'])
    worker.replace({ positions: part.positions, indices: part.indices.slice(3) })
    expect(await holdPart(worker.ref.current!)).toBeNull()
    expect(cut()).toBeNull()
    expect(activeLayer()!.mask.length).toBe(8)
  })

  it('goes with the scan when an edit of it is taken into use, its layers renumbered', async () => {
    await addTextureLayer(worker.ref, 'tex', 'Knurl')
    await bucketFill([20, 10, 5], worker.ref, scene.ref)
    scanSwapping()
    useStore.setState({ vertexCount: 6 })
    scanSwapped()
    expect(cut()).toBeNull()
    // The first two vertices went.
    scanRemapped((ids) => ids.filter((v) => v >= 2).map((v) => v - 2))
    expect([...activeLayer()!.mask]).toEqual([0, 0, 1, 1, 1, 1])
  })
})

describe('a layer on a part fine enough', () => {
  it('goes on the part itself', async () => {
    const p = plate(81, 81, 0.25)
    worker = workerOn(p)
    useStore.setState({ vertexCount: 81 * 81 })
    await addTextureLayer(worker.ref, 'tex', 'Knurl')
    expect(cut()).toBeNull()
    expect(activeLayer()!.mask.length).toBe(81 * 81)
    expect(steps()).toEqual(['Texture: add the layer Knurl'])
  })
})

describe('the steps', () => {
  it('are one for each change of a layer, and none for what is only shown', async () => {
    const a = useApply.getState()
    const id = (await addTextureLayer(worker.ref, 'tex', 'Knurl'))!
    a.setTool('bucket')
    a.setBucketAngle(12)
    a.setActive(id)
    useApply.getState().updateLayer(id, { depth: 0.4 })
    useApply.getState().updateLayer(id, { direction: 'in' })
    useSmart.getState().setKeepClear(false)
    useApply.getState().removeLayer(id)
    expect(steps()).toEqual([
      'Texture: add the layer Knurl',
      'Texture: change a layer',
      'Texture: change a layer',
      'Texture: keep parts clear',
      'Texture: remove a layer',
    ])
    await undo()
    expect(activeLayer()).toMatchObject({ depth: 0.4, direction: 'in' })
    await undo()
    expect(useSmart.getState().keepClear).toBe(true)
    await undo()
    expect(activeLayer()!.direction).toBe('out')
  })

  it('put a part found on a layer whole, and find it again on the copy', async () => {
    useSmart.getState().setParts([{ id: 1, kind: 'face', vertices: Uint32Array.of(4, 5, 6, 7), score: 1, note: '', mapping: { kind: 'planar', origin: [0, 0, 5], normal: [0, 0, 1] }, fadeEnds: 1 } as never], 8)
    await addTextureLayer(worker.ref, 'tex', 'Knurl')
    expect(applySmartPart(1, scene.ref.current)).toBe(true)
    expect(maskCount(activeLayer()!.mask)).toBeGreaterThan(1000)
    expect(steps().at(-1)).toBe('Texture: put Knurl on a part found')
    await undo()
    expect(activeLayer()).toMatchObject({ mapping: { kind: 'triplanar' }, falloff: { distance: 0 } })
    expect(maskCount(activeLayer()!.mask)).toBe(0)
  })

  it('take the Capture half back too, and open the half they were made in', async () => {
    const c = useCapture.getState()
    c.setBase('plane')
    c.setCleanup({ invert: true })
    expect(steps()).toEqual(['Texture: choose the base surface', 'Texture: change the cleanup'])
    useCapture.getState().setView('relief')
    await undo()
    expect(useTexture.getState().half).toBe('capture')
    expect(useCapture.getState().cleanup.invert).toBe(false)
    expect(useCapture.getState().base).toBe('plane')
  })
})
