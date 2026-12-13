// SPDX-License-Identifier: AGPL-3.0-only
// The STL to CAD workspace's panel: the mesh to convert, its faces found and
// counted by kind, the solid built from them with what the kernel says of it,
// the STEP file, and what the viewport shows.

import { useLength } from '../../../src/app/useUnits'
import { useStore } from '../../../src/state/store'
import { InfoDot } from '../../../src/ui/InfoDot'
import { ModelSlot } from '../../../src/ui/ModelSlot'
import { NumberField } from '../../../src/ui/NumberField'
import { SURFACE_KINDS, type SurfaceKind } from '../core/surfaces'
import { useStlCad, type StlCadShow } from '../state/stlCadStore'
import { KIND_COLORS } from '../viewer/stlCadLayer'

const KIND_LABEL: Record<SurfaceKind, string> = {
  plane: 'Planes',
  cylinder: 'Cylinders',
  cone: 'Cones',
  sphere: 'Spheres',
  torus: 'Tori',
  freeform: 'Freeform',
}

const count = (n: number) => n.toLocaleString('en-US')

export interface StlCadPanelProps {
  onOpenModel(file: File): void
  onFind(): void
  onBuild(): void
  onSaveStep(): void
  /** Whether the mesh reads as a scan rather than a CAD export, or null
   *  while there is no mesh. */
  looksScanned: boolean | null
}

export function StlCadPanel({ onOpenModel, onFind, onBuild, onSaveStep, looksScanned }: StlCadPanelProps) {
  const len = useLength()
  const name = useStore((s) => s.fileName)
  const triangles = useStore((s) => s.triangleCount)
  const scanBusy = useStore((s) => s.busy)
  const found = useStlCad((s) => s.found)
  const solid = useStlCad((s) => s.solid)
  const show = useStlCad((s) => s.show)
  const running = useStlCad((s) => s.running)
  const error = useStlCad((s) => s.error)
  const smoothDeg = useStlCad((s) => s.smoothDeg)
  const tolerance = useStlCad((s) => s.tolerance)
  const picked = useStlCad((s) => s.picked)
  const busy = scanBusy || running !== null
  const hasMesh = triangles > 0
  const pickedFace = found && picked !== null ? found.faces[picked] : null

  const perKind = (kind: SurfaceKind) => {
    let faces = 0, tris = 0
    for (const f of found?.faces ?? []) {
      if (f.surface.kind !== kind) continue
      faces++
      tris += f.triangles
    }
    return { faces, tris }
  }

  const shows: { id: StlCadShow; label: string; enabled: boolean }[] = [
    { id: 'faces', label: 'Faces found', enabled: found !== null },
    { id: 'solid', label: 'Solid', enabled: solid?.mesh != null },
    { id: 'mesh', label: 'Mesh as loaded', enabled: hasMesh },
  ]

  return (
    <aside className="panel stl2cad-panel" data-test="stl2cad-panel">
      <div className="group">
        <div className="sec-head">
          Mesh
          <InfoDot title="The mesh to convert">
            <p>
              An STL exported from CAD: its vertices lie on the part's true surfaces, which is what the
              faces are read from. A 3D scan is not that — its surface is measured, noise and all, and
              has no faces to find. Model a scan in the Reverse engineer instead.
            </p>
          </InfoDot>
        </div>
        <ModelSlot
          role="Mesh"
          name={name}
          detail={`${count(triangles)} triangles`}
          dotColor="#8b9099"
          busy={busy}
          emptyLabel="No mesh loaded"
          onOpen={onOpenModel}
        />
        {looksScanned && (
          <p className="hint warn" data-test="stl2cad-scan-warning">
            This mesh looks like a scan, not an export from CAD: next to none of its neighbouring triangles lie
            in one plane. Its faces will not be found exactly.
          </p>
        )}
      </div>

      <div className="group">
        <div className="sec-head">
          Faces
          <InfoDot title="Finding the faces">
            <p>
              <b>Find faces</b> splits the mesh into the faces of the CAD part it came from, and names the
              surface each lies on: plane, cylinder, cone, sphere or torus, or freeform where none of them
              holds every vertex. Each kind is drawn in its own colour, with the borders between faces in
              black. Click a face to see what it lies on.
            </p>
            <p>
              <b>Smooth up to</b> is the sharpest edge still read as one facet of a round running into the
              next; a round cut more coarsely comes out as flat faces. <b>Tolerance</b> is how far a vertex
              may lie off its face's surface; 0 takes a fifty-thousandth of the part's size.
            </p>
          </InfoDot>
        </div>
        <NumberField label="Smooth up to" value={smoothDeg} step={5} min={5} unit="°" disabled={busy} onCommit={(v) => useStlCad.getState().setSmoothDeg(Math.min(Math.max(v, 5), 80))} />
        <NumberField
          label="Tolerance"
          value={tolerance ?? 0}
          step={0.001}
          min={0}
          kind="length"
          disabled={busy}
          onCommit={(v) => useStlCad.getState().setTolerance(v > 0 ? v : null)}
        />
        <div className="toolrow">
          <button className="primary" disabled={busy || !hasMesh} onClick={onFind} data-test="stl2cad-find">
            {found ? 'Find faces again' : 'Find faces'}
          </button>
        </div>
        {found && (
          <>
            <p className="hint" data-test="stl2cad-found">
              {count(found.faces.length)} faces on {count(triangles)} triangles · {found.seconds.toFixed(1)} s · within {len.fmt(found.tolerance, 4)}
            </p>
            <table className="stl2cad-kinds">
              <tbody>
                {SURFACE_KINDS.map((kind) => {
                  const k = perKind(kind)
                  return (
                    <tr key={kind} className={k.faces === 0 ? 'none' : undefined}>
                      <td>
                        <span className="stl2cad-swatch" style={{ background: KIND_COLORS[kind] }} />
                        {KIND_LABEL[kind]}
                      </td>
                      <td>{count(k.faces)}</td>
                      <td>{count(k.tris)} △</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
            {pickedFace && (
              <p className="hint" data-test="stl2cad-picked">
                Face {pickedFace.id + 1}: {describeSurface(pickedFace.surface, (mm) => len.fmt(mm, 3))} · {count(pickedFace.triangles)} triangles
                {pickedFace.surface.kind !== 'freeform' && <> · farthest vertex {len.fmt(pickedFace.error, 4)} off</>}
              </p>
            )}
          </>
        )}
      </div>

      <div className="group">
        <div className="sec-head">
          Solid
          <InfoDot title="Building the solid">
            <p>
              <b>Build solid</b> makes the faces into one closed solid, every face on its exact surface. Each
              face is put on its surface and trimmed there by its edges, which the mesh gives — its vertices lie
              on the CAD model's edges — and the faces are sewn together. Where they will not sew shut, the
              space round the part is cut up by the faces' surfaces instead and the pieces inside the mesh put
              together. A face of no simple surface — freeform — cannot be built exactly, so a mesh with one is
              refused.
            </p>
          </InfoDot>
        </div>
        <div className="toolrow">
          <button className="primary" disabled={busy || !found} onClick={onBuild} data-test="stl2cad-build">
            {solid ? 'Build solid again' : 'Build solid'}
          </button>
        </div>
        {solid && <SolidSummary />}
        {solid?.report.ok && (
          <div className="toolrow">
            <button disabled={busy} onClick={onSaveStep} data-test="stl2cad-step">
              Save STEP…
            </button>
          </div>
        )}
      </div>

      <div className="group">
        <div className="sec-head">Show</div>
        <div className="radiolist" role="radiogroup" aria-label="Show">
          {shows.map((s) => (
            <label key={s.id} className={`checkrow${s.enabled ? '' : ' disabled'}`}>
              <input type="radio" name="stl2cad-show" checked={show === s.id} disabled={!s.enabled} onChange={() => useStlCad.getState().setShow(s.id)} /> {s.label}
            </label>
          ))}
        </div>
      </div>

      {error && (
        <p className="hint warn" role="alert" data-test="stl2cad-error">
          {error}
        </p>
      )}
    </aside>
  )
}

function SolidSummary() {
  const len = useLength()
  const solid = useStlCad((s) => s.solid)
  if (!solid) return null
  const r = solid.report
  if (!r.ok) {
    return (
      <p className="hint warn" data-test="stl2cad-solid-refused">
        {r.why}
      </p>
    )
  }
  const faces = Object.entries(r.faces).sort((a, b) => b[1] - a[1])
  const volumeRatio = r.meshVolume > 0 ? r.volume / r.meshVolume : NaN
  return (
    <div data-test="stl2cad-solid">
      <table className="stl2cad-kinds">
        <tbody>
          {faces.map(([kind, n]) => (
            <tr key={kind}>
              <td>
                <span className="stl2cad-swatch" style={{ background: KIND_COLORS[(kind in KIND_COLORS ? kind : 'freeform') as SurfaceKind] }} />
                {KIND_LABEL[(kind in KIND_LABEL ? kind : 'freeform') as SurfaceKind]}
              </td>
              <td>{count(n)}</td>
              <td />
            </tr>
          ))}
        </tbody>
      </table>
      <dl className="stl2cad-facts">
        <dt>Solid</dt>
        <dd>
          {r.valid ? 'closed, valid' : 'not valid'}
          {r.solids > 1 && ` · ${r.solids} bodies`}
        </dd>
        <dt>Volume</dt>
        <dd>
          {len.vol(r.volume, 1)} (mesh {len.vol(r.meshVolume, 1)}
          {Number.isFinite(volumeRatio) && `, ${((volumeRatio - 1) * 100).toFixed(2)} %`})
        </dd>
        <dt>Built by</dt>
        <dd>{r.route === 'cut' ? `cutting the space round it — ${count(r.cellsInside)} of ${count(r.cells)} pieces inside` : 'sewing its faces together'}</dd>
        <dt>Time</dt>
        <dd>{r.seconds.toFixed(1)} s</dd>
      </dl>
    </div>
  )
}

/** A surface in words, its sizes through the display units. */
export function describeSurface(s: import('../core/surfaces').Surface, fmt: (mm: number) => string): string {
  switch (s.kind) {
    case 'plane':
      return 'a plane'
    case 'cylinder':
      return `a cylinder, Ø ${fmt(2 * s.cylinder.r)}`
    case 'cone':
      return `a cone, ${((2 * s.cone.half * 180) / Math.PI).toFixed(2)}° included`
    case 'sphere':
      return `a sphere, Ø ${fmt(2 * s.sphere.r)}`
    case 'torus':
      return `a torus, R ${fmt(s.torus.R)}, r ${fmt(s.torus.r)}`
    case 'freeform':
      return 'freeform'
  }
}
