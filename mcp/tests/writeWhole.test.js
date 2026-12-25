// SPDX-License-Identifier: AGPL-3.0-only
// A file the server writes is there whole or not at all: a write that fails
// midway leaves the file that was there as it was, and nothing beside it.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { chmod, link, mkdir, mkdtemp, readdir, readFile, readlink, rm, stat, symlink, writeFile } from 'node:fs/promises'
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

test('a file that is read only is refused, not replaced by the rename', { skip: process.getuid?.() === 0 && 'root writes to it all the same' }, async () => {
  const at = await folder('readOnly')
  const target = join(at, 'part.bananascan')
  await writeFile(target, 'the save before')
  await chmod(target, 0o444)
  await assert.rejects(writeWhole(target, 'new'), (e) => ['EPERM', 'EACCES'].includes(e.code))
  assert.equal(await readFile(target, 'utf8'), 'the save before')
  assert.deepEqual(await readdir(at), ['part.bananascan'])
  await chmod(target, 0o666)
})

test('a file another program holds open and lets be written is written to', { skip: process.platform !== 'win32' && 'only Windows keeps a name from being taken over' }, async () => {
  const at = await folder('held')
  const target = join(at, 'part.bananascan')
  await writeFile(target, 'the save before, longer than the new one')
  const held = spawn('powershell', ['-NoProfile', '-Command', "$h = [IO.File]::Open($env:HELD, 'Open', 'Read', 'ReadWrite'); [Console]::Out.WriteLine('held'); [Console]::Out.Flush(); Start-Sleep 60"], { env: { ...process.env, HELD: target }, stdio: ['ignore', 'pipe', 'ignore'] })
  try {
    await new Promise((resolve, reject) => {
      held.stdout.once('data', resolve)
      held.once('exit', () => reject(new Error('the file was not held')))
    })
    await writeWhole(target, 'new')
    assert.equal(await readFile(target, 'utf8'), 'new')
    assert.deepEqual(await readdir(at), ['part.bananascan'])
  } finally {
    held.kill()
    await new Promise((resolve) => (held.exitCode !== null || held.signalCode !== null ? resolve() : held.once('exit', resolve)))
  }
})

test('a file in a folder that takes no new ones is written to', { skip: (process.platform === 'win32' || process.getuid?.() === 0) && 'a folder is closed so by its mode, and not to root' }, async () => {
  const at = await folder('closed')
  const target = join(at, 'part.bananascan')
  await writeFile(target, 'the save before, longer than the new one')
  await chmod(at, 0o555)
  try {
    await writeWhole(target, 'new')
    assert.equal(await readFile(target, 'utf8'), 'new')
  } finally {
    await chmod(at, 0o755)
  }
})

test('a name as long as names get is written, new and over itself', async () => {
  const at = await folder('long')
  const name = `${'a'.repeat(240)}.bananascan`
  const target = join(at, name)
  await writeWhole(target, 'one')
  await writeWhole(target, 'two')
  assert.equal(await readFile(target, 'utf8'), 'two')
  assert.deepEqual(await readdir(at), [name])
})

test('a file with two names keeps both', async () => {
  const at = await folder('names')
  const target = join(at, 'part.bananascan')
  await writeFile(target, 'the save before, longer than the new one')
  await link(target, join(at, 'z.bananascan'))
  await writeWhole(target, 'new')
  assert.equal(await readFile(join(at, 'z.bananascan'), 'utf8'), 'new')
  assert.deepEqual(await readdir(at), ['part.bananascan', 'z.bananascan'])
})

test('a file keeps its mode, and a link leads where it led', { skip: process.platform === 'win32' && 'modes and links as Unix has them' }, async () => {
  const at = await folder('mode')
  const target = join(at, 'part.bananascan')
  await writeFile(target, 'the save before')
  await chmod(target, 0o666)
  await writeWhole(target, 'new')
  assert.equal((await stat(target)).mode & 0o777, 0o666)
  await symlink('there.bananascan', join(at, 'link'))
  await writeWhole(join(at, 'link'), 'new')
  assert.equal(await readlink(join(at, 'link')), 'there.bananascan')
  assert.equal(await readFile(join(at, 'there.bananascan'), 'utf8'), 'new')
})
