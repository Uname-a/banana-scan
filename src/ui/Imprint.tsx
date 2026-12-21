// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Stefan Hermann (CNC Kitchen) <stefan@cnckitchen.com>

// About and privacy, opened from the status strip: what Banana Scan is and
// where it comes from, its license (the notices the AGPL asks a user
// interface to show), the third-party notices, and what the app keeps and
// fetches.
//
// rebrand:off
// ScanRuler's version of this was its imprint, naming CNC Kitchen as the
// site's operator, as German law asks of a site run from Germany. A fork must
// not name them, so whoever serves Banana Scan to the public adds their own
// operator details and privacy contact here.
// rebrand:on

import type { ReactNode } from 'react'
import { plugins } from '../plugins/registry'
import { useStore } from '../state/store'
import { APP_VERSION, SOURCE_URL } from '../version'
import { useModal } from './modalFocus'
import { useT } from '../i18n/react'
import { focus, keepsOnDevice } from '../app/focus'

export function ImprintModal() {
  const open = useStore((s) => s.imprintOpen)
  const close = useStore((s) => s.openImprint)
  const t = useT()

  // Escape closes it; the focus is in it while it is open (modalFocus).
  const dialog = useModal(open, () => close(false))

  if (!open) return null
  // The plugins' notices on the third-party software they ship.
  const notices = plugins().flatMap((p) => (p.notices ? [{ id: p.id, Notices: p.notices }] : []))
  // Where the app comes from, its license and its source: what the AGPL asks
  // a fork's window to show, in the app and in a build that is one tool.
  const origin = (
    <>
      <p data-test="about-origin">
        {/* rebrand:off — the link to the app Banana Scan is a fork of */}
        {t.rich('imprint.origin', undefined, {
          upstream: (c) => (
            <a href="https://github.com/CNCKitchen/ScanRuler" target="_blank" rel="noopener noreferrer">
              {c}
            </a>
          ),
        })}
        {/* rebrand:on */}
      </p>
      <p>
        {t.rich('imprint.license', undefined, {
          agpl: (c) => (
            <a href="https://www.gnu.org/licenses/agpl-3.0.html" target="_blank" rel="noopener noreferrer">
              {c}
            </a>
          ),
          source: (c) => (
            <a href={SOURCE_URL} target="_blank" rel="noopener noreferrer">
              {c}
            </a>
          ),
        })}
      </p>
    </>
  )
  // Part of a site with an imprint and a privacy policy of its own
  // (app/focus.ts): what this window owes is the version, the license and the
  // notices on the software it ships; for the rest it points at the site's
  // pages.
  const legal = focus()?.legal
  if (legal) {
    const page = (href: string) => (c: ReactNode) => (
      <a href={href} target="_blank" rel="noopener">
        {c}
      </a>
    )
    return (
      <div className="modalback" onClick={() => close(false)}>
        <div
          ref={dialog}
          className="modal imprint"
          data-test="imprint-modal"
          role="dialog"
          aria-modal="true"
          aria-labelledby="imprint-title"
          tabIndex={-1}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="modalhead">
            <h2 id="imprint-title">{t('imprint.title')}</h2>
            <button className="x" onClick={() => close(false)} aria-label={t('common.close')}>
              ×
            </button>
          </div>
          <p className="dim" data-test="imprint-version">
            {t('imprint.version.tool', { name: focus()!.brand.name, version: APP_VERSION })}
          </p>
          <p data-test="imprint-site">
            {t.rich('imprint.site', { site: legal.site }, { imprint: page(legal.imprint), privacy: page(legal.privacy) })}
          </p>
          <p>{t(keepsOnDevice() ? 'imprint.site.local' : 'imprint.site.local.nothingKept')}</p>
          <h3>{t('imprint.about')}</h3>
          {origin}
          {notices.length > 0 && (
            <>
              <h3>{t('imprint.thirdParty')}</h3>
              {notices.map(({ id, Notices }) => (
                <Notices key={id} />
              ))}
            </>
          )}
        </div>
      </div>
    )
  }
  return (
    <div className="modalback" onClick={() => close(false)}>
      <div
        ref={dialog}
        className="modal imprint"
        data-test="imprint-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="imprint-title"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modalhead">
          <h2 id="imprint-title">{t('imprint.title')}</h2>
          <button className="x" onClick={() => close(false)} aria-label={t('common.close')}>
            ×
          </button>
        </div>
        <p className="dim" data-test="imprint-version">
          {t('imprint.version', { version: APP_VERSION })}
        </p>

        <h3>{t('imprint.about')}</h3>
        {origin}

        {notices.length > 0 && (
          <>
            <h3>{t('imprint.thirdParty')}</h3>
            {notices.map(({ id, Notices }) => (
              <Notices key={id} />
            ))}
          </>
        )}

        <h3>{t('imprint.privacy')}</h3>
        <ul>
          <li>{t('imprint.local')}</li>
          <li>{t('imprint.storage')}</li>
          <li>{t.rich('imprint.links')}</li>
          <li>{t('imprint.server')}</li>
          <li>{t('imprint.external')}</li>
        </ul>
      </div>
    </div>
  )
}
