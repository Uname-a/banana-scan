// SPDX-License-Identifier: AGPL-3.0-only
// Opening a scan or a reference is done once the worker has taken it: nothing
// is staged any more, and a question to the worker then would wait behind the
// tree it builds for the part — seconds on a large scan. What was not taken
// is still cleared away.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { boxMesh } from './helpers'
import { refused, run, startHeadless, stlBytes, type Headless } from './commandKit'

describe('what a file opened leaves staged in the worker', () => {
  let headless: Headless
  beforeAll(async () => {
    headless = await startHeadless()
  })
  afterAll(() => headless.stop())

  it('is nothing, and is not asked about, once the file is taken', async () => {
    const discard = vi.spyOn(headless.session.clientRef.current!, 'discardImport')
    await run('scan.open', { bytes: stlBytes(boxMesh(40, 4)), name: 'box.stl', discard: true })
    await run('deviation.open_reference', { bytes: stlBytes(boxMesh(41, 4)), name: 'reference.stl' })
    expect(discard).not.toHaveBeenCalled()
    expect((await run<{ scan: { fileName?: string } }>('session.state')).scan).toBeTruthy()
    discard.mockRestore()
  })

  it('is cleared away when the worker does not take it', async () => {
    const client = headless.session.clientRef.current!
    const discard = vi.spyOn(client, 'discardImport')
    const commit = vi.spyOn(client, 'commitImport').mockRejectedValueOnce(new Error('not taken'))
    await refused('scan.open', { bytes: stlBytes(boxMesh(30, 4)), name: 'other.stl', discard: true })
    expect(discard).toHaveBeenCalledTimes(1)
    expect(discard.mock.calls[0][0]).toHaveLength(1)
    commit.mockRestore()
    discard.mockRestore()
  })
})
