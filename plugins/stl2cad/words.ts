// SPDX-License-Identifier: AGPL-3.0-only
// The plugin's words (./locales), as Mesh Tools has its own: msg() makes a
// message of one of its keys or the app's, anywhere — core, the worker, a
// store; a component takes t from ./useT, kept apart so that the worker does
// not carry React. Every key here starts with `stl2cad.`.

import { pluginWords } from '../../src/i18n'
import en from './locales/en'

export const msg = pluginWords(en, import.meta.glob(['./locales/*/index.ts', '!./locales/en/index.ts']))
