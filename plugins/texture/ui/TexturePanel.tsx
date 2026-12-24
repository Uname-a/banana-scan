// SPDX-License-Identifier: AGPL-3.0-only
// i18n-ok-file: English from before the workspace had a word list (../words), to be moved there.
// The Texture workspace's panel: the model it works on, the switch between
// its two halves — Capture, which lifts a texture off a scan, and Apply,
// which puts textures onto a part — and the half's own cards under it.

import type { ReactNode } from 'react'
import { useStore } from '../../../src/state/store'
import { InfoDot } from '../../../src/ui/InfoDot'
import { ModelSlot } from '../../../src/ui/ModelSlot'
import { Icon, type IconName } from '../../../src/ui/icons'
import { useTexture, type TextureHalf } from '../state/textureStore'
import { LibraryCard } from './LibraryCard'

const HALVES: { id: TextureHalf; icon: IconName; label: string; title: string }[] = [
  { id: 'capture', icon: 'scan', label: 'Capture', title: 'Lift a texture off a scan of a textured surface, make it tile and clean it up' },
  { id: 'apply', icon: 'wsTexture', label: 'Apply', title: 'Paint textures onto a part — brush, bucket or the smart tool — and export it textured' },
]

const count = (n: number) => n.toLocaleString('en-US')

export function TexturePanel({ onOpenModel, capture, apply }: { onOpenModel: (file: File) => void; capture?: ReactNode; apply?: ReactNode }) {
  const name = useStore((s) => s.fileName)
  const triangles = useStore((s) => s.triangleCount)
  const scanBusy = useStore((s) => s.busy)
  const half = useTexture((s) => s.half)
  const setHalf = useTexture((s) => s.setHalf)
  const running = useTexture((s) => s.running)
  const busy = scanBusy || running !== null

  return (
    <aside className="panel texture-panel" data-test="texture-panel">
      <div className="group">
        <div className="sec-head">
          Model
          <InfoDot title="The model">
            <p>
              In <b>Capture</b>, a scan of a textured surface — a knurled grip, a leather grain, a cast
              finish — to lift the texture off. In <b>Apply</b>, the part to put textures on: an{' '}
              <b>STL</b> out of CAD or a scan. The two are opened one after the other; the library carries
              a texture from one to the other.
            </p>
          </InfoDot>
        </div>
        <ModelSlot
          role={half === 'capture' ? 'Texture scan' : 'Part'}
          name={name}
          detail={`${count(triangles)} triangles`}
          dotColor="#8b9099"
          busy={busy}
          emptyLabel={half === 'capture' ? 'No scan loaded' : 'No part loaded'}
          onOpen={onOpenModel}
        />
      </div>

      <div className="group">
        <div className="sec-head">
          Texture
          <InfoDot title="Capture and Apply">
            <p>
              <b>Capture</b> turns a scan into a texture: mark the textured surface, choose what is shape
              and what is texture, make it tile, clean it up and save it. <b>Apply</b> puts textures on a
              part in layers, each painted where it goes with the brush, the bucket or the smart tool,
              and bakes them into the mesh for export.
            </p>
          </InfoDot>
        </div>
        <div className="kindrow featurekeys" role="radiogroup" aria-label="Texture half">
          {HALVES.map((h) => (
            <button
              key={h.id}
              role="radio"
              aria-checked={half === h.id}
              className={half === h.id ? 'on' : undefined}
              data-test={`texture-half-${h.id}`}
              disabled={busy}
              title={h.title}
              onClick={() => setHalf(h.id)}
            >
              <Icon name={h.icon} size={16} />
              <span>{h.label}</span>
            </button>
          ))}
        </div>
        {running && <p className="hint" data-test="texture-running">{running[0].toUpperCase() + running.slice(1)}…</p>}
      </div>

      {half === 'capture' ? capture : apply}

      <LibraryCard />
    </aside>
  )
}
