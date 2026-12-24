// SPDX-License-Identifier: AGPL-3.0-only
// The plugin's words (./locales), as Mesh Tools has its own: msg() makes a
// message of one of its keys or the app's, anywhere; a component takes t
// from ./useT. Every key starts with `texture.`. What the workspace said in
// English before it had a word list still stands in its files, which say so
// at their head until it is moved here.

import { pluginWords } from '../../src/i18n'
import en from './locales/en'

export const msg = pluginWords(en, import.meta.glob(['./locales/*/index.ts', '!./locales/en/index.ts']))
