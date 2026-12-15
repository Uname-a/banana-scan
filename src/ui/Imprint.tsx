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

import { plugins } from '../plugins/registry'
import { useStore } from '../state/store'
import { APP_VERSION, SOURCE_URL } from '../version'
import { useModal } from './modalFocus'
import { useT } from '../i18n/react'

export function ImprintModal() {
  const open = useStore((s) => s.imprintOpen)
  const close = useStore((s) => s.openImprint)
  const t = useT()

  // Escape closes it; the focus is in it while it is open (modalFocus).
  const dialog = useModal(open, () => close(false))

  if (!open) return null
  // The plugins' notices on the third-party software they ship.
  const notices = plugins().flatMap((p) => (p.notices ? [{ id: p.id, Notices: p.notices }] : []))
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
