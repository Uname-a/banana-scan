// SPDX-License-Identifier: AGPL-3.0-only
// Takes ScanRuler's later work into Banana Scan, the way docs/upstream.md
// says to, as far as a script safely can, and says what is left for a person.
// The weekly workflow (.github/workflows/upstream-watch.yml) runs it; so can a
// person, in a clean checkout:
//
//   node scripts/upstream-sync.mjs        fetch, merge ScanRuler's main into a
//                                         new branch off origin/dev, report
//
//   --base <ref>          what to merge into (origin/dev)
//   --upstream <ref>      what to merge (upstream/main)
//   --branch <name>       the branch made (sync/scanruler-<their version>)
//   --no-fetch            use the refs as they are
//   --abort-on-conflict   undo the merge when a conflict is left, rather than
//                         leaving it in progress for a person to finish
//   --report <file>       write the report there (Markdown) as well
//   --output <file>       append status=, version=, ... lines (GITHUB_OUTPUT)
//
// What it does after `git merge --no-commit`:
//  - A file Banana Scan deleted stays deleted (`git rm`).
//  - A conflicted text file is merged again with its common ancestor and
//    ScanRuler's side both renamed first (scripts/rebrand.mjs's rules): most
//    conflicts are lines ScanRuler changed that Banana Scan renamed, and once
//    both sides say "Banana Scan" they are not conflicts. What still conflicts
//    is left with markers, for a person.
//  - Every file the merge changed is renamed, as `rebrand.mjs` would.
//  - With nothing left in conflict it commits the merge. It never pushes.
//
// It runs no code from the merged tree, only git and this script with the
// rename rules it imports, both from the branch it was started on.

import { execFileSync, spawnSync } from 'node:child_process'
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isLeftAlone, rebrandPath, rebrandText } from './rebrand.mjs'

const UPSTREAM_URL = 'https://github.com/CNCKitchen/ScanRuler.git'
const UPSTREAM_WEB = 'https://github.com/CNCKitchen/ScanRuler'
/** Marks the workflow's issue, so a later run finds it again. */
export const MARKER = '<!-- upstream-watch -->'

/** The files docs/upstream.md lists as changed by hand beyond the rename:
 *  every path in backticks between "These files were changed by hand" and the
 *  paragraph after the list. A `*` stands for any name in one folder. */
export function handList(doc) {
  const start = doc.indexOf('These files were changed by hand')
  const end = doc.indexOf('A file CNC Kitchen changed that Banana Scan deleted', start)
  if (start < 0 || end < 0) return []
  return [...doc.slice(start, end).matchAll(/`([^`\s]+)`/g)].map((m) => m[1]).filter((p) => /[./]/.test(p))
}

/** Whether a path is one of `patterns` (from handList). */
export function onList(path, patterns) {
  return patterns.some((p) => {
    if (!p.includes('*')) return p === path
    const re = new RegExp(`^${p.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*')}$`)
    return re.test(path)
  })
}

/** Three sides of a conflicted file merged again, the ancestor's and
 *  ScanRuler's renamed first. Returns the text (with markers where it still
 *  conflicts) and the number of conflicts left. */
export function mergeRenamed(file, { base, ours, theirs }, labels = ['Banana Scan', 'ScanRuler, renamed']) {
  const baseRenamed = rebrandText(file, base).text
  const theirsRenamed = rebrandText(file, theirs).text
  if (theirsRenamed === ours || theirsRenamed === baseRenamed) return { text: ours, conflicts: 0 }
  if (ours === baseRenamed) return { text: theirsRenamed, conflicts: 0 }
  const dir = mkdtempSync(join(tmpdir(), 'upstream-sync-'))
  try {
    const [o, b, t] = ['ours', 'base', 'theirs'].map((n) => join(dir, n))
    writeFileSync(o, ours)
    writeFileSync(b, baseRenamed)
    writeFileSync(t, theirsRenamed)
    const run = spawnSync('git', ['merge-file', '-p', '-L', labels[0], '-L', 'common ancestor, renamed', '-L', labels[1], o, b, t], {
      encoding: 'utf8',
      maxBuffer: 256 * 1024 * 1024,
    })
    if (run.status === null || run.status < 0 || run.error) throw new Error(`git merge-file failed for ${file}: ${run.stderr || run.error}`)
    return { text: run.stdout, conflicts: run.status }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

// ---------------------------------------------------------------------------

function parseArgs(argv) {
  const opts = { base: 'origin/dev', upstream: 'upstream/main', branch: '', fetch: true, abortOnConflict: false, report: '', output: '' }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    const value = () => {
      const v = argv[++i]
      if (v === undefined) throw new Error(`${a} needs a value`)
      return v
    }
    if (a === '--base') opts.base = value()
    else if (a === '--upstream') opts.upstream = value()
    else if (a === '--branch') opts.branch = value()
    else if (a === '--no-fetch') opts.fetch = false
    else if (a === '--abort-on-conflict') opts.abortOnConflict = true
    else if (a === '--report') opts.report = value()
    else if (a === '--output') opts.output = value()
    else throw new Error(`unknown argument ${a}`)
  }
  return opts
}

const root = fileURLToPath(new URL('../', import.meta.url))

function git(args, { allowFail = false, raw = false } = {}) {
  const run = spawnSync('git', args, { cwd: root, encoding: raw ? 'buffer' : 'utf8', maxBuffer: 256 * 1024 * 1024 })
  if (run.status !== 0 && !allowFail) throw new Error(`git ${args.join(' ')} failed:\n${run.stderr}`)
  return raw ? run : { status: run.status, out: run.stdout.trim(), err: run.stderr.trim() }
}

/** A blob's text, or null when it is not text. */
function blobText(sha) {
  const buf = git(['cat-file', 'blob', sha], { raw: true }).stdout
  if (buf.subarray(0, 8000).includes(0)) return null
  return buf.toString('utf8')
}

/** The unmerged paths, each with the blob of every stage it has. */
function unmerged() {
  const out = git(['ls-files', '-u', '-z']).out
  const files = new Map()
  for (const entry of out.split('\0').filter(Boolean)) {
    const [meta, path] = entry.split('\t')
    const [, sha, stage] = meta.split(' ')
    if (!files.has(path)) files.set(path, {})
    files.get(path)[stage] = sha
  }
  return files
}

const lines = (s) => s.split('\n').filter(Boolean)

function main() {
  const opts = parseArgs(process.argv.slice(2))

  if (git(['status', '--porcelain', '--untracked-files=no']).out) throw new Error('the checkout has changes: run this in a clean one')
  if (git(['remote', 'get-url', 'upstream'], { allowFail: true }).status !== 0) git(['remote', 'add', 'upstream', UPSTREAM_URL])
  if (opts.fetch) {
    git(['fetch', '--no-tags', 'upstream', 'main'])
    git(['fetch', '--no-tags', 'origin'])
  }

  const upstreamSha = git(['rev-parse', opts.upstream]).out
  const forkPoint = git(['merge-base', opts.base, opts.upstream]).out
  const behind = Number(git(['rev-list', '--count', `${opts.base}..${opts.upstream}`]).out)
  const versionAt = (ref) => {
    try {
      return JSON.parse(git(['show', `${ref}:package.json`]).out).version ?? '?'
    } catch {
      return '?'
    }
  }
  const version = versionAt(opts.upstream)
  const fromVersion = versionAt(forkPoint)
  const branch = opts.branch || `sync/scanruler-${version}`
  const compare = `${UPSTREAM_WEB}/compare/${forkPoint.slice(0, 7)}...${upstreamSha.slice(0, 7)}`

  const result = { status: 'up-to-date', version, behind, branch, conflicts: 0, workflows: false }
  const report = [MARKER]

  if (behind === 0) {
    report.push(`Banana Scan's \`${opts.base}\` has everything in ScanRuler ${version}.`)
    return finish(opts, result, report)
  }

  const theirCommits = lines(git(['log', '--no-merges', '--format=%h %s', `${opts.base}..${opts.upstream}`]).out)
  const theirFiles = lines(git(['diff', '--name-only', forkPoint, opts.upstream]).out)
  const doc = git(['show', `${opts.base}:docs/upstream.md`], { allowFail: true }).out
  const byHand = handList(doc)

  if (git(['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`], { allowFail: true }).status === 0) {
    throw new Error(`a branch ${branch} is here already: delete it, or name another with --branch`)
  }
  git(['switch', '--quiet', '-c', branch, opts.base])
  git(['merge', '--no-ff', '--no-commit', opts.upstream], { allowFail: true })
  const merging = git(['rev-parse', '--verify', '--quiet', 'MERGE_HEAD'], { allowFail: true }).status === 0
  if (!merging) throw new Error(`git merge ${opts.upstream} did not start`)

  // The conflicts, one by one.
  const keptDeleted = []
  const resolved = []
  const left = []
  for (const [path, stages] of unmerged()) {
    if (!stages[2]) {
      git(['rm', '--quiet', '--', path])
      keptDeleted.push(path)
      continue
    }
    if (!stages[3]) {
      left.push({ path, why: 'ScanRuler deleted it; Banana Scan changed it' })
      continue
    }
    const ours = blobText(stages[2])
    const theirs = blobText(stages[3])
    const base = stages[1] ? blobText(stages[1]) : ''
    if (ours === null || theirs === null || base === null || isLeftAlone(path)) {
      left.push({ path, why: isLeftAlone(path) && ours !== null ? 'a file the rename leaves alone' : 'not text' })
      continue
    }
    const merged = mergeRenamed(path, { base, ours, theirs }, ['Banana Scan', `ScanRuler ${version}, renamed`])
    writeFileSync(join(root, path), merged.text)
    if (merged.conflicts === 0) {
      git(['add', '--', path])
      resolved.push(path)
    } else {
      left.push({ path, why: `${merged.conflicts} conflict${merged.conflicts === 1 ? '' : 's'} after renaming both sides` })
    }
  }
  const leftPaths = new Set(left.map((l) => l.path))

  // Rename what came in, in every file the merge changed.
  const changed = lines(git(['diff', '--cached', '--name-only', '--diff-filter=AMR', opts.base]).out).filter((p) => !leftPaths.has(p))
  const forPerson = []
  const renamed = new Set()
  for (const path of changed) {
    const to = rebrandPath(path)
    if (/scanruler/i.test(path) && to === path) forPerson.push({ where: path, why: 'a picture or binary named for ScanRuler' })
    let at = path
    if (to !== path) {
      git(['mv', '--', path, to])
      at = to
      renamed.add(to)
    }
    if (isLeftAlone(at)) continue
    let text
    try {
      text = readFileSync(join(root, at), 'utf8')
    } catch {
      continue
    }
    const r = rebrandText(at, text)
    for (const l of r.left) forPerson.push({ where: `${l.file}:${l.line}`, why: l.why, text: l.text.trim().slice(0, 160) })
    if (r.due.length > 0) {
      writeFileSync(join(root, at), r.text)
      git(['add', '--', at])
      renamed.add(at)
    }
  }

  const merged = lines(git(['diff', '--cached', '--name-only', opts.base]).out)
  const workflows = merged.filter((p) => p.startsWith('.github/workflows/'))
  const readThese = theirFiles.filter((p) => onList(p, byHand) && !leftPaths.has(p))

  result.conflicts = left.length
  result.workflows = workflows.length > 0
  result.status = left.length > 0 ? 'conflicts' : 'merged'

  report.push(
    `## ScanRuler ${version}`,
    '',
    `Banana Scan's \`${opts.base}\` is **${behind} commit${behind === 1 ? '' : 's'}** behind ScanRuler's main (${fromVersion} → ${version}): [their changes](${compare}). ` +
      `The merge is on the branch \`${branch}\`${left.length > 0 && opts.abortOnConflict ? ' — not kept, since a conflict was left' : ''}.`,
    '',
    '### The merge',
    '',
    `- ${theirFiles.length} files changed by ScanRuler; ${merged.length} differ from \`${opts.base}\` after the merge.`,
    `- ${resolved.length} conflict${resolved.length === 1 ? '' : 's'} settled by renaming both sides, ${renamed.size} files renamed after the merge.`,
  )
  if (keptDeleted.length > 0) report.push(`- Kept deleted, as Banana Scan has them: ${keptDeleted.map((p) => `\`${p}\``).join(', ')}.`)
  if (left.length > 0) {
    report.push('', `### Left for a person: ${left.length} file${left.length === 1 ? '' : 's'}`, '')
    for (const { path, why } of left) report.push(`- \`${path}\` — ${why}${onList(path, byHand) ? ' (changed by hand here, docs/upstream.md)' : ''}`)
  }
  if (readThese.length > 0) {
    report.push('', '### Read these', '', 'Changed by hand in Banana Scan (docs/upstream.md) and changed by ScanRuler; git merged them without a conflict, which is not the same as merging them right:', '')
    for (const p of readThese) report.push(`- \`${p}\``)
  }
  if (forPerson.length > 0) {
    report.push('', '### For a person after the rename', '')
    for (const { where, why, text } of forPerson.slice(0, 60)) report.push(`- \`${where}\` — ${why}${text ? `: \`${text.replace(/`/g, "'")}\`` : ''}`)
    if (forPerson.length > 60) report.push(`- … and ${forPerson.length - 60} more (\`node scripts/rebrand.mjs --check\`).`)
  }
  if (workflows.length > 0) {
    report.push(
      '',
      '### Workflow files',
      '',
      `The merge changes ${workflows.map((p) => `\`${p}\``).join(', ')}. The workflow's own token may not push a change to a workflow, so this merge has to be pushed from a person's checkout.`,
    )
  }
  report.push('', `### ScanRuler's commits (${theirCommits.length})`, '')
  for (const c of theirCommits.slice(0, 50)) report.push(`- ${c}`)
  if (theirCommits.length > 50) report.push(`- … and ${theirCommits.length - 50} more.`)
  report.push(
    '',
    '### Next',
    '',
    left.length > 0 || workflows.length > 0
      ? 'In a clean checkout of Banana Scan: `node scripts/upstream-sync.mjs`. It makes the branch and settles what it can; finish any conflict it leaves (docs/upstream.md) and `git commit`, then push the branch and open a pull request into `dev`.'
      : `Check out \`${branch}\`.`,
    'Before it goes into `dev`: `node scripts/rebrand.mjs --check`, `node scripts/check-plugin-boundary.mjs && node scripts/check-units.mjs`, ' +
      '`npm test && npm --prefix mcp test && npm run build && npm run e2e:ci`, and when the version changed ' +
      '`UPDATE_MCP_COMMANDS=1 npx vitest run tests/mcpCommands.test.ts` — or CI on the branch: ' +
      `\`gh workflow run ci.yml --ref ${branch}\`.`,
  )

  if (left.length === 0) {
    const message = [
      `Take in ScanRuler ${version}`,
      '',
      `Merges CNC Kitchen's ScanRuler main at ${upstreamSha.slice(0, 7)} (${behind} commits, ${fromVersion} to ${version}) with scripts/upstream-sync.mjs:`,
      `${resolved.length} conflicts settled by renaming both sides, ${renamed.size} files renamed after the merge` +
        (keptDeleted.length > 0 ? `, ${keptDeleted.length} kept deleted.` : '.'),
    ].join('\n')
    git(['commit', '--quiet', '-m', message])
  } else if (opts.abortOnConflict) {
    git(['merge', '--abort'])
    git(['switch', '--quiet', '--detach', opts.base])
    git(['branch', '-D', branch])
  }
  return finish(opts, result, report)
}

function finish(opts, result, report) {
  const text = `${report.join('\n')}\n`
  if (opts.report) writeFileSync(opts.report, text)
  if (opts.output) appendFileSync(opts.output, Object.entries(result).map(([k, v]) => `${k}=${v}\n`).join(''))
  console.log(text)
  console.log(JSON.stringify(result))
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main()
  } catch (e) {
    console.error(`upstream-sync: ${e.message}`)
    process.exitCode = 1
  }
}
