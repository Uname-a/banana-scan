// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest'
import { textureSection } from '../app/projectSection'
import { useApply } from '../state/applyStore'
import { useTexture } from '../state/textureStore'

describe('the Texture workspace in a project', () => {
  it('keeps the layers and their masks with the scan, and puts them back', () => {
    useApply.getState().reset()
    useTexture.setState({ half: 'apply' })
    const id = useApply.getState().addLayer('tex-1', 'Knurl', 10)
    useApply.getState().fill(id, Uint32Array.of(2, 3, 7))
    useApply.getState().updateLayer(id, { direction: 'in', depth: 0.3 })

    const members = new Map<string, Uint8Array>()
    const part = textureSection.collect({ sources: {} as never, scanSaved: true, addMember: (n, b) => members.set(n, b.slice()) })!
    expect(part.layers).toHaveLength(1)
    // The texture was never read here: the library is looked in on open.
    expect(part.layers![0].texture).toBeNull()
    expect(textureSection.members!(part)).toEqual([...members.keys()])

    const json = JSON.parse(JSON.stringify(part))
    useApply.getState().reset()
    useTexture.setState({ half: 'capture' })
    textureSection.prepare(json, { manifest: {} as never, members })()
    const back = useApply.getState()
    expect(useTexture.getState().half).toBe('apply')
    expect(back.layers).toHaveLength(1)
    expect(back.layers[0].direction).toBe('in')
    expect(back.layers[0].depth).toBe(0.3)
    expect([...back.layers[0].mask]).toEqual([0, 0, 1, 1, 0, 0, 0, 1, 0, 0])
    expect(back.active).toBe(id)
    // A new layer does not take a kept one's id.
    expect(useApply.getState().addLayer('tex-1', 'Again', 10)).toBeGreaterThan(id)
  })

  it('keeps no layers without the scan, and refuses a mask of the wrong size', () => {
    useApply.getState().reset()
    useTexture.setState({ half: 'apply' })
    const id = useApply.getState().addLayer('tex-1', 'Knurl', 10)
    expect(textureSection.collect({ sources: {} as never, scanSaved: false, addMember: () => undefined })).toEqual({ half: 'apply' })
    const members = new Map<string, Uint8Array>()
    const part = JSON.parse(JSON.stringify(textureSection.collect({ sources: {} as never, scanSaved: true, addMember: (n, b) => members.set(n, b) })))
    members.set(`texture-layer-${id}.mask`, new Uint8Array(9))
    expect(() => textureSection.prepare(part, { manifest: {} as never, members })).toThrow(/Malformed project/)
  })
})
