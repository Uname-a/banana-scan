// SPDX-License-Identifier: AGPL-3.0-only
// i18n-ok-file: English from before the workspace had a word list (../words), to be moved there.
// The library's card in the panel: the textures kept in this browser, a way
// to bring one in — a .bananatex, a height-map image, or one of the
// generated starter set — and, for the one picked, saving it as a file,
// renaming and deleting it.

import { useEffect, useRef, useState } from 'react'
import { saveBuilt } from '../../../src/app/exports'
import { useLength } from '../../../src/app/useUnits'
import { InfoDot } from '../../../src/ui/InfoDot'
import { NumberField } from '../../../src/ui/NumberField'
import { PROCEDURAL_TEXTURES, resolveParams, type ProceduralKind } from '../core/procedural'
import { useLibrary } from '../state/libraryStore'
import { useTexture } from '../state/textureStore'
import {
  deleteFromLibrary,
  importImage,
  libraryError,
  makeStarter,
  openTextureBytes,
  refreshLibrary,
  renameInLibrary,
  TEXTURE_EXTENSION,
  textureFileOf,
  texturePngOf,
} from '../app/libraryActions'
import { LibraryGrid } from './LibraryGrid'

const ACCEPT = `.${TEXTURE_EXTENSION},.png,.jpg,.jpeg,.webp`

/** An image waiting for its size and depth before it becomes a texture. */
interface PendingImage {
  name: string
  bytes: Uint8Array
}

export function LibraryCard({ title = 'Library' }: { title?: string }) {
  const len = useLength()
  const entries = useLibrary((s) => s.entries)
  const read = useLibrary((s) => s.read)
  const picked = useLibrary((s) => s.picked)
  const pick = useLibrary((s) => s.pick)
  const error = useLibrary((s) => s.error)
  const setError = useLibrary((s) => s.setError)
  const running = useTexture((s) => s.running)
  const setRunning = useTexture((s) => s.setRunning)
  const fileRef = useRef<HTMLInputElement>(null)
  const [pending, setPending] = useState<PendingImage | null>(null)
  const [image, setImage] = useState({ width: 20, depth: 0.4, invert: false })
  const [starter, setStarter] = useState<ProceduralKind | null>(null)
  const [sizes, setSizes] = useState({ width: 20, height: 20, depth: 0.4 })
  const [naming, setNaming] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)

  useEffect(() => {
    if (!read) void refreshLibrary().catch((e) => setError(libraryError(e)))
  }, [read, setError])

  const busy = running !== null
  const entry = entries.find((e) => e.id === picked) ?? null

  const act = async (what: string, job: () => Promise<unknown>) => {
    setError(null)
    setRunning(what)
    try {
      await job()
    } catch (e) {
      setError(libraryError(e))
    } finally {
      setRunning(null)
    }
  }

  const onFile = async (file: File) => {
    const bytes = new Uint8Array(await file.arrayBuffer())
    if (file.name.toLowerCase().endsWith(`.${TEXTURE_EXTENSION}`)) await act('opening the texture', () => openTextureBytes(bytes))
    else setPending({ name: file.name, bytes })
  }

  return (
    <div className="group" data-test="texture-library-card">
      <div className="sec-head">
        {title}
        <InfoDot title="The texture library">
          <p>
            Textures kept in this browser, ready to put on any part. A texture is a tile of heights in
            real size: it goes on at the size and depth it was made at unless a layer changes them.
          </p>
          <p>
            <b>Open</b> takes a <b>.{TEXTURE_EXTENSION}</b> file, or a height-map image (PNG or JPEG,
            white high), whose size and depth you then give. <b>Starter set</b> makes a knurl, ribs,
            hexagons and more to the size you ask. A browser may clear what it keeps when it runs short
            of room: <b>Save as file</b> keeps a texture for good.
          </p>
        </InfoDot>
      </div>

      <div className="toolrow">
        <button disabled={busy} onClick={() => fileRef.current?.click()} data-test="texture-library-open">
          Open…
        </button>
        <button disabled={busy} onClick={() => setStarter(starter ? null : 'knurl')} aria-expanded={starter !== null} data-test="texture-library-starter">
          Starter set
        </button>
        <input
          ref={fileRef}
          type="file"
          accept={ACCEPT}
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0]
            e.target.value = ''
            if (f) void onFile(f)
          }}
        />
      </div>

      {pending && (
        <div className="texture-confirm" data-test="texture-image-import">
          <p>
            <b>{pending.name}</b> as a height map: white is high. How large is the tile, and how deep?
          </p>
          <NumberField label="Width" value={image.width} step={0.1} min={0.1} kind="length" disabled={busy} onCommit={(width) => setImage({ ...image, width })} hint="The image's width on the part; its height follows from its shape." />
          <NumberField label="Depth" value={image.depth} step={0.01} min={0.001} kind="length" disabled={busy} onCommit={(depth) => setImage({ ...image, depth })} hint="How far white stands above black." />
          <label className="checkrow">
            <input type="checkbox" checked={image.invert} onChange={(e) => setImage({ ...image, invert: e.target.checked })} /> Black is high
          </label>
          <div className="toolrow">
            <button
              className="primary"
              disabled={busy}
              onClick={() => {
                const p = pending
                setPending(null)
                void act('reading the image', () => importImage(p.name, p.bytes, image))
              }}
            >
              Add to library
            </button>
            <button disabled={busy} onClick={() => setPending(null)}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {starter && (
        <div className="texture-confirm" data-test="texture-starter">
          <div className="moderow" role="radiogroup" aria-label="Starter texture">
            {PROCEDURAL_TEXTURES.map((p) => (
              <button key={p.kind} role="radio" aria-checked={starter === p.kind} className={starter === p.kind ? 'on' : undefined} onClick={() => setStarter(p.kind)}>
                {p.name}
              </button>
            ))}
          </div>
          <NumberField label="Width" value={sizes.width} step={0.5} min={0.1} kind="length" disabled={busy} onCommit={(width) => setSizes({ ...sizes, width })} />
          <NumberField label="Height" value={sizes.height} step={0.5} min={0.1} kind="length" disabled={busy} onCommit={(height) => setSizes({ ...sizes, height })} />
          <NumberField label="Depth" value={sizes.depth} step={0.01} min={0.001} kind="length" disabled={busy} onCommit={(depth) => setSizes({ ...sizes, depth })} />
          <p className="hint">The tile comes out the nearest whole number of repeats to the size asked.</p>
          <div className="toolrow">
            <button
              className="primary"
              disabled={busy}
              data-test="texture-starter-make"
              onClick={() => {
                const kind = starter
                void act('making the texture', () => makeStarter(kind, resolveParams(kind, sizes)))
              }}
            >
              Make
            </button>
            <button disabled={busy} onClick={() => setStarter(null)}>
              Close
            </button>
          </div>
        </div>
      )}

      {error && (
        <p className="hint warn" role="alert" data-test="texture-library-error">
          {error}
        </p>
      )}

      <LibraryGrid entries={entries} picked={picked} onPick={(id) => pick(id === picked ? null : id)} />

      {entry && (
        <div className="texture-picked" data-test="texture-library-picked">
          {naming !== null ? (
            <div className="toolrow">
              <input
                type="text"
                aria-label="Texture name"
                value={naming}
                autoFocus
                onChange={(e) => setNaming(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && naming.trim()) {
                    const name = naming.trim()
                    setNaming(null)
                    void act('renaming the texture', () => renameInLibrary(entry.id, name))
                  } else if (e.key === 'Escape') setNaming(null)
                }}
              />
            </div>
          ) : (
            <p className="hint">
              <b>{entry.name}</b> — {len.fmt(entry.width, 2)} × {len.fmt(entry.height, 2)}, {len.fmt(entry.depth, 3)} deep
            </p>
          )}
          {confirmDelete ? (
            <div className="texture-confirm">
              <p>Delete {entry.name} from the library? A copy saved as a file is not touched.</p>
              <div className="toolrow">
                <button
                  className="primary"
                  onClick={() => {
                    setConfirmDelete(false)
                    void act('deleting the texture', () => deleteFromLibrary(entry.id))
                  }}
                >
                  Delete
                </button>
                <button onClick={() => setConfirmDelete(false)}>
                  Keep
                </button>
              </div>
            </div>
          ) : (
            <div className="toolrow">
              <button disabled={busy} data-test="texture-save-file" onClick={() => void act('saving the texture', async () => saveBuilt(await textureFileOf(entry.id)))}>
                Save as file
              </button>
              <button disabled={busy} title="A 16-bit greyscale height map, white high, for other programs" onClick={() => void act('saving the height map', async () => saveBuilt(await texturePngOf(entry.id, (mm) => len.fmt(mm, 3))))}>
                PNG
              </button>
              <button disabled={busy} onClick={() => setNaming(entry.name)}>
                Rename
              </button>
              <button disabled={busy} onClick={() => setConfirmDelete(true)}>
                Delete
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
