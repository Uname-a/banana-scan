// SPDX-License-Identifier: AGPL-3.0-only
// i18n-ok-file: English from before the workspace had a word list (../words), to be moved there.
// The texture library as a grid of thumbnails: "My textures", kept in this
// browser, with their size and depth in the display units. A click picks
// one; the card under the grid names, saves as a file or deletes it.

import { useEffect, useRef } from 'react'
import { useLength } from '../../../src/app/useUnits'
import { THUMB, type LibraryEntry } from '../app/library'

function Thumb({ rgba }: { rgba: Uint8ClampedArray }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const ctx = ref.current?.getContext('2d')
    if (ctx) ctx.putImageData(new ImageData(new Uint8ClampedArray(rgba), THUMB, THUMB), 0, 0)
  }, [rgba])
  return <canvas ref={ref} width={THUMB} height={THUMB} />
}

export function LibraryGrid({
  entries,
  picked,
  onPick,
  empty = 'No textures yet. Capture one from a scan, open a .bananatex file, or make one of the starter set.',
}: {
  entries: readonly LibraryEntry[]
  picked: string | null
  onPick: (id: string) => void
  empty?: string
}) {
  const len = useLength()
  if (entries.length === 0) return <p className="hint" data-test="texture-library-empty">{empty}</p>
  return (
    <div className="texture-library" role="listbox" aria-label="Textures" data-test="texture-library">
      {entries.map((e) => (
        <button
          key={e.id}
          role="option"
          aria-selected={picked === e.id}
          className={picked === e.id ? 'tex on' : 'tex'}
          title={`${e.name}\n${len.fmt(e.width, 2)} × ${len.fmt(e.height, 2)}, ${len.fmt(e.depth, 3)} deep`}
          onClick={() => onPick(e.id)}
          data-test="texture-library-item"
        >
          <Thumb rgba={e.thumb} />
          <span>{e.name}</span>
          <i>
            {len.fmt(e.width, 1, { bare: true })} × {len.fmt(e.height, 1)}
          </i>
        </button>
      ))}
    </div>
  )
}
