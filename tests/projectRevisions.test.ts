// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it } from 'vitest'
import { projectRevisionName, projectSaveName, revisionBase } from '../src/app/projectRevisions'

it.each([
  [undefined, 'Part-001.bananascan'],
  ['Part.bananascan', 'Part-001.bananascan'],
  ['Part-1.bananascan', 'Part-002.bananascan'],
  ['Part-009.bananascan', 'Part-010.bananascan'],
  ['Part-99.bananascan', 'Part-100.bananascan'],
  ['Part-999.bananascan', 'Part-1000.bananascan'],
  ['PART-010.BANANASCAN', 'Part-011.bananascan'],
  ['Other-099.bananascan', 'Part-001.bananascan'],
])('increments filename %s to %s', (previous, next) => {
  expect(projectRevisionName('Part', previous)).toBe(next)
})

it('rejects unsafe revision numbers instead of repeating or corrupting a filename', () => {
  expect(() => projectRevisionName('Part', 'Part-9007199254740991.bananascan')).toThrow('too large')
  expect(() => projectRevisionName('Part', 'Part-999999999999999999999.bananascan')).toThrow('too large')
})

it('uses a manually named opened file until the project title changes', () => {
  expect(revisionBase('Part.bananascan', 'Working copy-007.bananascan', 'Part.bananascan')).toBe('Working copy')
  expect(revisionBase('Other.bananascan', 'Working copy-007.bananascan', 'Part.bananascan')).toBe('Other')
  expect(projectRevisionName('Other', 'Working copy-007.bananascan')).toBe('Other-001.bananascan')
})

it('does not strip digits from a newly typed project title', () => {
  expect(revisionBase('Bracket-2026.bananascan')).toBe('Bracket-2026')
  expect(projectRevisionName(revisionBase('Bracket-2026.bananascan'))).toBe('Bracket-2026-001.bananascan')
  expect(revisionBase('Bracket-2026.bananascan', 'Bracket-2026-001.bananascan', 'Bracket-2026.bananascan')).toBe('Bracket-2026')
})

it('numbers a save from the one before, and with numbering switched off suggests the project\'s own name every time', () => {
  expect(projectSaveName('Part.bananascan', undefined, undefined, true)).toBe('Part-001.bananascan')
  expect(projectSaveName('Part.bananascan', 'Part-001.bananascan', 'Part.bananascan', true)).toBe('Part-002.bananascan')
  expect(projectSaveName('Part.bananascan', undefined, undefined, false)).toBe('Part.bananascan')
  expect(projectSaveName('Part.bananascan', 'Part-007.bananascan', 'Part.bananascan', false)).toBe('Part.bananascan')
  // An opened file's own name is not carried on either: the project's is.
  expect(projectSaveName('Part.bananascan', 'Working copy-007.bananascan', 'Part.bananascan', false)).toBe('Part.bananascan')
})
