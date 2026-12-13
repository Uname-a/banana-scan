// SPDX-License-Identifier: AGPL-3.0-only
// Copies of the server on different ports drive different tabs — one part
// each, side by side. What belongs to a tab's session (the folders and the
// last project, folders.json) is kept per port, so an agent whose tab
// reloaded is pointed at its own part's project, not at the other's. The
// default port keeps the config folder itself, as before; the token stays
// one for every port.
import assert from 'node:assert/strict'
import { mkdtemp } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { DEFAULT_PORT, loadConfig, loadFolders, loadLastProject, portStateDir, saveFolders, saveLastProject } from '../src/config.js'
import { startAgent } from './client.js'

const freePort = () =>
  new Promise((done, reject) => {
    const probe = createServer()
    probe.once('error', reject)
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address()
      probe.close(() => done(port))
    })
  })

test('the default port keeps the config folder itself', () => {
  assert.equal(portStateDir(DEFAULT_PORT, '/cfg'), '/cfg')
})

test('another port keeps a folder of its own in the config folder', () => {
  assert.equal(portStateDir(7318, '/cfg'), join('/cfg', 'port-7318'))
  assert.notEqual(portStateDir(7318, '/cfg'), portStateDir(7319, '/cfg'))
})

test('two ports keep their folders and last project apart', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'banana-scan-mcp-ports-'))
  const a = portStateDir(DEFAULT_PORT, dir)
  const b = portStateDir(7318, dir)
  saveFolders(['/parts/bracket'], a)
  saveLastProject('/parts/bracket/bracket.bananascan', a)
  saveFolders(['/parts/hinge'], b)
  saveLastProject('/parts/hinge/hinge.bananascan', b)

  assert.deepEqual(loadFolders(a), ['/parts/bracket'])
  assert.equal(loadLastProject(a), '/parts/bracket/bracket.bananascan')
  assert.deepEqual(loadFolders(b), ['/parts/hinge'])
  assert.equal(loadLastProject(b), '/parts/hinge/hinge.bananascan')
})

test('the token stays one for every port', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'banana-scan-mcp-ports-'))
  const first = loadConfig(dir)
  saveFolders(['/parts/hinge'], portStateDir(7318, dir))
  assert.equal(loadConfig(dir).token, first.token)
})

test('a server on another port lists its own port’s folders and last project, not the default port’s', { timeout: 30_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'banana-scan-mcp-ports-'))
  const port = await freePort()
  saveFolders(['/parts/bracket'], portStateDir(DEFAULT_PORT, dir))
  saveLastProject('/parts/bracket/bracket.bananascan', portStateDir(DEFAULT_PORT, dir))
  saveFolders(['/parts/hinge'], portStateDir(port, dir))
  saveLastProject('/parts/hinge/hinge.bananascan', portStateDir(port, dir))
  const agent = await startAgent({
    args: ['--port', String(port)],
    env: { BANANA_SCAN_MCP_TOKEN: 'a-test-token-long-enough', BANANA_SCAN_MCP_CONFIG_DIR: dir, BANANA_SCAN_MCP_NO_UPDATE: '1' },
    stderr: 'pipe',
  })
  try {
    const status = (await agent.call('bananascan_status')).json
    assert.deepEqual(status.folders, ['/parts/hinge'])
    assert.equal(status.lastProject, '/parts/hinge/hinge.bananascan')
  } finally {
    await agent.close()
  }
})
