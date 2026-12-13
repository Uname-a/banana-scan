// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Stefan Hermann (CNC Kitchen) <stefan@cnckitchen.com>

// rebrand:off
// In Banana Scan this card credits the people it is built on: ScanRuler is
// CNC Kitchen's, given away free and paid for by their store and tips, so
// the links stay theirs. It is off until switched on in ⚙ Settings
// (prefsStore's supportCard), since a fork showing it unasked would read as
// CNC Kitchen's own site.
// rebrand:on
//
// Support card — the same call-to-action bumpmesh.com carries, in the
// bottom-left corner of the stage: a thank-you, then the three ways to give
// something back. Not a modal: the user came to look at a part, and a dialog
// over it would be a dialog over the thing they came to see. The corner is the
// one the instrument itself leaves empty — the colour scale and its statistics
// run down the right edge, the orientation gizmo sits bottom right.
//
// SupportAsk below is the modal, bumpmesh's, for the one moment the user has
// what they came for: a save or an export has just handed over a file. It holds
// nothing up. The file has already gone (app/exports.saveFile), workers carry
// on behind it, and one click anywhere or any of Escape and Enter takes it away.
//
// The close is for this page load only, held in a module-level flag rather than
// in storage: the card is meant to be seen once per visit, and a visit ends
// when the tab is reloaded. Keeping the flag outside the component means the
// close survives the card being unmounted and remounted mid-session (the point
// picker takes the stage and takes the card with it) — a card that came back
// while the user was still working would read as one that cannot be closed.
//
// Putting it away for good is a setting — Support card in ⚙ Settings, held in
// the prefs store with the instrument's others — for the operator who has seen
// it and works in the tool every day.

import { useEffect, useState } from 'react'
import { usePrefs } from '../state/prefsStore'
import { useStore } from '../state/store'
import { ASK_OFF_MS, useSupportAsk } from '../state/supportAskStore'
import { useModal } from './modalFocus'

let closedThisLoad = false

// rebrand:off — CNC Kitchen's own store and tip jars, named as theirs.
const LINKS = [
  {
    kind: 'store',
    icon: '🛒',
    label: 'Visit CNCKitchen.STORE',
    href: 'https://geni.us/CNCStoreScan',
  },
  {
    kind: 'paypal',
    icon: '💙',
    label: 'Send a tip on PayPal',
    href: 'https://www.paypal.me/CNCKitchen',
  },
  {
    kind: 'kofi',
    icon: '☕',
    label: 'Send a tip on Ko-fi',
    href: 'https://ko-fi.com/cnckitchen',
  },
] as const
// rebrand:on

const supportLinks = (onOpen?: () => void) =>
  LINKS.map((l) => (
    <a
      key={l.kind}
      className={`sc-btn ${l.kind}`}
      href={l.href}
      target="_blank"
      rel="noopener noreferrer"
      onClick={onOpen}
    >
      <span className="sc-icon" aria-hidden="true">
        {l.icon}
      </span>
      {l.label}
    </a>
  ))

export function SupportCard() {
  const [closed, setClosed] = useState(closedThisLoad)
  const shown = usePrefs((s) => s.supportCard)
  if (closed || !shown) return null
  const close = () => {
    closedThisLoad = true
    setClosed(true)
  }
  return (
    <aside className="supportcard" data-test="support-card">
      <div className="sc-head">
        <b>Thanks for using Banana Scan!</b>
        <button className="sc-x" onClick={close} title="Close" aria-label="Close">
          ×
        </button>
      </div>
      {/* rebrand:off */}
      <p>
        Banana Scan is built on <b>ScanRuler</b>, which CNC Kitchen makes and gives away free.
        If it saves you time, the store and tips below are what keep them making it.
      </p>
      {/* rebrand:on */}
      {supportLinks()}
    </aside>
  )
}

export function SupportAsk() {
  const open = useSupportAsk((s) => s.open)
  const closeAsk = useSupportAsk((s) => s.close)
  const errorText = useStore((s) => s.errorText)
  const setSupportAskOffUntil = usePrefs((s) => s.setSupportAskOffUntil)
  const [offForAWeek, setOffForAWeek] = useState(false)

  const close = () => {
    if (offForAWeek) setSupportAskOffUntil(Date.now() + ASK_OFF_MS)
    setOffForAWeek(false)
    closeAsk()
  }

  // An error that comes up meanwhile is not left behind an ask for money.
  useEffect(() => {
    if (open && errorText) closeAsk()
  }, [open, errorText, closeAsk])

  // While it is up the workspace behind sees no keys: what it would do to them
  // cannot be seen through the blur. Caught on the way down, which leaves the
  // browser's own handling alone: Tab, and Enter on the focused button.
  // Escape, Tab and the focus are modalFocus's.
  const dialog = useModal(open, close)
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      e.stopPropagation()
      const onLink = (e.target as Element | null)?.closest?.('a, button')
      if (e.key === 'Enter' && !onLink) close()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  })

  if (!open) return null
  const store = LINKS[0]
  return (
    <div
      className="modalback supportask-back"
      // Only the press stops here, for the middle-button confirm on the window.
      // A release still has to reach whatever drag it ends.
      onPointerDown={(e) => e.stopPropagation()}
      onClick={close}
    >
      <div
        ref={dialog}
        className="modal supportask"
        data-test="support-ask"
        role="dialog"
        aria-modal="true"
        tabIndex={-1}
        aria-labelledby="support-ask-title"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="support-ask-title">Thanks for using Banana Scan!</h2>
        {/* rebrand:off */}
        <p>
          Your file is on its way. Banana Scan is built on ScanRuler, which CNC Kitchen makes and
          gives away free — their{' '}
          <a href={store.href} target="_blank" rel="noopener noreferrer" onClick={close}>
            store
          </a>{' '}
          is what keeps them making it.
        </p>
        {/* rebrand:on */}
        {supportLinks(close)}
        <label className="supportask-off">
          <input
            type="checkbox"
            data-test="support-ask-off"
            checked={offForAWeek}
            onChange={(e) => setOffForAWeek(e.target.checked)}
          />
          Don't show this again for a week
        </label>
        <div className="supportask-foot">
          <button data-test="support-ask-close" data-autofocus onClick={close}>
            Close &amp; Continue
          </button>
        </div>
      </div>
    </div>
  )
}
