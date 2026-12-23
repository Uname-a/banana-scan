// SPDX-License-Identifier: AGPL-3.0-only
// Taking in ScanRuler's later work (scripts/upstream-sync.mjs): a conflict
// that is only ScanRuler's name against Banana Scan's goes away once both
// sides are renamed, a real one stays, and the hand-changed files are read
// from docs/upstream.md.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
// @ts-expect-error A script, without types.
import { handList, mergeRenamed, onList } from '../scripts/upstream-sync.mjs'

describe('merging a conflicted file again, both sides renamed', () => {
  const file = 'src/ui/Example.tsx'

  it('settles a line ScanRuler changed that Banana Scan renamed', () => {
    const base = 'const title = "ScanRuler"\nconst a = 1\n'
    const ours = 'const title = "Banana Scan"\nconst a = 1\n'
    const theirs = 'const title = "ScanRuler"\nconst a = 2\n'
    expect(mergeRenamed(file, { base, ours, theirs })).toEqual({ text: 'const title = "Banana Scan"\nconst a = 2\n', conflicts: 0 })
  })

  it('renames what ScanRuler wrote on the lines it changed', () => {
    const base = 'one\nhelp("scanruler_status")\nthree\n'
    const ours = 'one\nhelp("bananascan_status")\nthree\n'
    const theirs = 'one\nhelp("scanruler_status", { all: true })\nthree\n'
    expect(mergeRenamed(file, { base, ours, theirs }).text).toBe('one\nhelp("bananascan_status", { all: true })\nthree\n')
  })

  it('keeps Banana Scan’s file when ScanRuler’s change was only what Banana Scan renamed', () => {
    const base = 'name: ScanRuler\nx: 1\n'
    const ours = 'name: Banana Scan\nx: 5\n'
    const theirs = 'name: ScanRuler\nx: 1\n'
    expect(mergeRenamed(file, { base, ours, theirs })).toEqual({ text: ours, conflicts: 0 })
  })

  it('leaves a real conflict for a person, marked', () => {
    const base = 'formats: STL, PLY\n'
    const ours = 'formats: STL, PLY, PTX\n'
    const theirs = 'formats: STL, PLY, PDF\n'
    const r = mergeRenamed(file, { base, ours, theirs }, ['Banana Scan', 'ScanRuler 9.9, renamed'])
    expect(r.conflicts).toBe(1)
    expect(r.text).toContain('<<<<<<< Banana Scan')
    expect(r.text).toContain('>>>>>>> ScanRuler 9.9, renamed')
  })
})

describe('the files changed by hand, from docs/upstream.md', () => {
  const list = handList(readFileSync(new URL('../docs/upstream.md', import.meta.url), 'utf8'))

  it('reads the list', () => {
    expect(list).toContain('src/ui/Imprint.tsx')
    expect(list).toContain('mcp/src/update.js')
    expect(list).toContain('.github/workflows/license-check.yml')
    // The deleted files are in the next paragraph, not the list.
    expect(list).not.toContain('CLA.md')
  })

  it('matches a folder’s files by a star', () => {
    expect(onList('.github/ISSUE_TEMPLATE/bug.yml', list)).toBe(true)
    expect(onList('.github/ISSUE_TEMPLATE/deep/bug.yml', list)).toBe(false)
    expect(onList('src/ui/Imprint.tsx', list)).toBe(true)
    expect(onList('src/ui/Other.tsx', list)).toBe(false)
  })
})
