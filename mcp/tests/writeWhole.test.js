// SPDX-License-Identifier: AGPL-3.0-only
// A file the server writes is there whole or not at all: a write that fails
// midway leaves the file that was there as it was, and nothing beside it.
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { saveFileResult, writeNew, writeWhole } from '../src/tools.js'

let dir
before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'banana-scan-mcp-whole-'))
})
after(() => rm(dir, { recursive: true, force: true }))
const folder = async (name) => {
  await mkdir(join(dir, name))
  return join(dir, name)
}

/** Data that gives a first piece and then fails, as a disk that fills up. */
async function* failing() {
  yield Buffer.alloc(100_000, 1)
  throw new Error('no space left')
}

test('a project saved over another replaces it, with nothing left beside it', async () => {
  const at = await folder('over')
  const target = join(at, 'part.bananascan')
  await writeFile(target, 'the save before, longer than the new one')
  const saved = await saveFileResult({ file: { name: 'part.bananascan', mimeType: 'application/zip', bytes: new TextEncoder().encode('new') } }, { path: target }, { cwd: at, outDir: at })
  assert.equal(saved.file.path, target)
  assert.equal(await readFile(target, 'utf8'), 'new')
  assert.deepEqual(await readdir(at), ['part.bananascan'])
})

test('a write that fails midway leaves the file that was there whole', async () => {
  const at = await folder('failed')
  const target = join(at, 'part.bananascan')
  await writeFile(target, 'the save before')
  await assert.rejects(writeWhole(target, failing()), /no space left/)
  assert.equal(await readFile(target, 'utf8'), 'the save before')
  assert.deepEqual(await readdir(at), ['part.bananascan'])
})

test('a new file that fails midway is not left there', async () => {
  const at = await folder('new')
  await assert.rejects(writeNew(at, 'part.bananascan', failing()), /no space left/)
  assert.deepEqual(await readdir(at), [])
})

test('a target that is a folder is refused and nothing is left beside it', async () => {
  const at = await folder('isFolder')
  await mkdir(join(at, 'sub'))
  await assert.rejects(writeWhole(join(at, 'sub'), 'x'))
  assert.deepEqual(await readdir(at), ['sub'])
})
