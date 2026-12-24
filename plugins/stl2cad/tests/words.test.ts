// SPDX-License-Identifier: AGPL-3.0-only
// The plugin's words (../locales), held to what the app's languages are.
import { describe, expect, it } from 'vitest'
import type { Catalog } from '../../../src/i18n'
import { englishFaults, keyFaults, translationFaults } from '../../../src/i18n/check'
import appEn from '../../../src/locales/en'
import en from '../locales/en'

const languages = import.meta.glob<{ default: Catalog }>(['../locales/*/index.ts', '!../locales/en/index.ts'], { eager: true })

describe('the words of the STL to CAD workspace', () => {
  it('are keys of its own', () => {
    expect(keyFaults('stl2cad.', en, appEn)).toEqual([])
    expect(englishFaults(en)).toEqual([])
  })
  it.each(Object.entries(languages).map(([path, file]) => [path.split('/').at(-2)!, file.default] as const))('are whole in %s', (id, table) => {
    expect(translationFaults(id, en, table)).toEqual([])
  })
})
