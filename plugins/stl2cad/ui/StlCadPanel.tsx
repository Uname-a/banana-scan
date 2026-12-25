// SPDX-License-Identifier: AGPL-3.0-only
// The STL to CAD workspace's panel: the mesh to convert, its faces found and
// counted by kind, the faces edited by hand, the solid built from them with
// what the kernel says of it, the STEP file, and what the viewport shows.

import { useLength } from '../../../src/app/useUnits'
import { useStore } from '../../../src/state/store'
import { InfoDot } from '../../../src/ui/InfoDot'
import { ModelSlot } from '../../../src/ui/ModelSlot'
import { NumberField } from '../../../src/ui/NumberField'
import { stopWork } from '../app/stlCadActions'
import { looseCount, readsAsCad, wholeFace } from '../app/faceEdit'
import { surfaceWords } from '../app/surfaceWords'
import type { FaceEdit as Edit } from '../core/edit'
import { STEP_VOLUME_SHARE } from '../core/stepBack'
import { SURFACE_KINDS, type SurfaceKind } from '../core/surfaces'
import { useStlCad, type StlCadShow } from '../state/stlCadStore'
import { useT } from '../useT'
import { KIND_COLORS, LOOSE_COLOR, kernelKind } from '../viewer/stlCadLayer'
import { mapOf, useCompare } from '../state/compareStore'
import type { MapPlace, MapSide } from '../core/deviationMap'
import { Compare } from './Compare'
import { FaceEdit } from './FaceEdit'
import { Openings, type OpeningsProps } from './Openings'

export interface StlCadPanelProps {
  onOpenModel(file: File): void
  openings: Omit<OpeningsProps, 'busy'>
  onFind(): void
  onEdit(edit: Edit): void
  onGrow(): void
  onBuild(): void
  onSaveStep(): void
  onCompare(side: MapSide): void
  onGo(place: MapPlace, size: number): void
  /** Whether the mesh reads as a scan rather than a CAD export, or null
   *  while there is no mesh. */
  looksScanned: boolean | null
}

export function StlCadPanel({ onOpenModel, openings, onFind, onEdit, onGrow, onBuild, onSaveStep, onCompare, onGo, looksScanned }: StlCadPanelProps) {
  const t = useT()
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
  const selected = useStlCad((s) => s.selected)
  const mapped = mapOf(useCompare(), solid) !== null
  const busy = scanBusy || running !== null
  const hasMesh = triangles > 0
  const picked = wholeFace(found, selected)
  const pickedFace = found && picked !== null ? found.faces[picked] : null
  const count = (n: number) => t('number.count', { n })
  const ofTriangles = (n: number) => t('stl2cad.mesh.triangles', { n })

  const perKind = (kind: SurfaceKind) => {
    let faces = 0, tris = 0
    for (const f of found?.faces ?? []) {
      if (f.surface.kind !== kind) continue
      faces++
      tris += f.triangles
    }
    return { faces, tris }
  }
  const loose = found ? looseCount(found) : 0

  const shows: { id: StlCadShow; label: string; enabled: boolean }[] = [
    { id: 'faces', label: t('stl2cad.show.faces'), enabled: found !== null },
    { id: 'solid', label: t('stl2cad.solid.title'), enabled: solid?.mesh != null },
    { id: 'map', label: t('stl2cad.map.title'), enabled: mapped },
    { id: 'mesh', label: t('stl2cad.show.mesh'), enabled: hasMesh },
  ]

  const stop = (
    <button onClick={stopWork} data-test="stl2cad-stop">
      {t('stl2cad.stop')}
    </button>
  )

  return (
    <aside className="panel stl2cad-panel" data-test="stl2cad-panel">
      <div className="group">
        <div className="sec-head">
          {t('stl2cad.mesh.title')}
          <InfoDot title={t('stl2cad.mesh.info.title')}>
            <p>{t('stl2cad.mesh.info')}</p>
          </InfoDot>
        </div>
        <ModelSlot
          role="Mesh"
          name={name}
          detail={ofTriangles(triangles)}
          dotColor="#8b9099"
          busy={busy}
          emptyLabel={t('stl2cad.mesh.none')}
          onOpen={onOpenModel}
        />
        {looksScanned && !(found && readsAsCad(found)) && (
          <p className="hint warn" data-test="stl2cad-scan-warning">
            {t('stl2cad.mesh.scan')}
          </p>
        )}
      </div>

      <Openings {...openings} busy={busy} />

      <div className="group">
        <div className="sec-head">
          {t('stl2cad.faces.title')}
          <InfoDot title={t('stl2cad.faces.info.title')}>
            <p>{t.rich('stl2cad.faces.info.find')}</p>
            <p>{t.rich('stl2cad.faces.info.settings')}</p>
          </InfoDot>
        </div>
        <NumberField label={t('stl2cad.faces.smooth')} value={smoothDeg} step={5} min={5} unit="°" disabled={busy} onCommit={(v) => useStlCad.getState().setSmoothDeg(Math.min(Math.max(v, 5), 80))} />
        <NumberField
          label={t('stl2cad.faces.tolerance')}
          value={tolerance ?? 0}
          step={0.001}
          min={0}
          kind="length"
          disabled={busy}
          onCommit={(v) => useStlCad.getState().setTolerance(v > 0 ? v : null)}
        />
        <div className="toolrow">
          <button className="primary" disabled={busy || !hasMesh} onClick={onFind} data-test="stl2cad-find">
            {t(found ? 'stl2cad.faces.again' : 'stl2cad.faces.find')}
          </button>
          {running === 'find' && stop}
        </div>
        {found && (
          <>
            <p className="hint" data-test="stl2cad-found">
              {t('stl2cad.faces.found', { faces: t('stl2cad.faces.count', { n: found.faces.length }), triangles: ofTriangles(found.faceOf.length), seconds: found.seconds.toFixed(1), tolerance: len.fmt(found.tolerance, 4) })}
            </p>
            <table className="stl2cad-kinds">
              <tbody>
                {SURFACE_KINDS.map((kind) => {
                  const k = perKind(kind)
                  return (
                    <tr key={kind} className={k.faces === 0 ? 'none' : undefined}>
                      <td>
                        <span className="stl2cad-swatch" style={{ background: KIND_COLORS[kind] }} />
                        {t(`stl2cad.kind.${kind}`)}
                      </td>
                      <td>{count(k.faces)}</td>
                      <td>{count(k.tris)} △</td>
                    </tr>
                  )
                })}
                {loose > 0 && (
                  <tr>
                    <td>
                      <span className="stl2cad-swatch" style={{ background: LOOSE_COLOR }} />
                      {t('stl2cad.kind.loose')}
                    </td>
                    <td />
                    <td>{count(loose)} △</td>
                  </tr>
                )}
              </tbody>
            </table>
            {pickedFace && (
              <p className="hint" data-test="stl2cad-picked">
                {pickedFace.surface.kind === 'freeform'
                  ? t('stl2cad.picked.freeform', { id: pickedFace.id + 1, surface: t('stl2cad.surface.freeform'), triangles: ofTriangles(pickedFace.triangles) })
                  : t('stl2cad.picked.exact', {
                      id: pickedFace.id + 1,
                      surface: surfaceWords(pickedFace.surface, (mm) => len.fmt(mm, 3)),
                      triangles: ofTriangles(pickedFace.triangles),
                      off: len.fmt(pickedFace.error, 4),
                    })}
              </p>
            )}
          </>
        )}
      </div>

      {found && <FaceEdit busy={busy} onEdit={onEdit} onGrow={onGrow} />}

      <div className="group">
        <div className="sec-head">
          {t('stl2cad.solid.title')}
          <InfoDot title={t('stl2cad.solid.info.title')}>
            <p>{t.rich('stl2cad.solid.info')}</p>
          </InfoDot>
        </div>
        <div className="toolrow">
          <button className="primary" disabled={busy || !found} onClick={onBuild} data-test="stl2cad-build">
            {t(solid ? 'stl2cad.solid.again' : 'stl2cad.solid.build')}
          </button>
          {running === 'build' && stop}
        </div>
        {solid && <SolidSummary />}
        {solid?.step && <StepLine />}
        {solid?.report.ok && (
          <div className="toolrow">
            <button disabled={busy || !solid.step?.ok} onClick={onSaveStep} data-test="stl2cad-step">
              {t('stl2cad.solid.save')}
            </button>
          </div>
        )}
      </div>

      {solid?.report.ok && <Compare busy={busy} onCompare={onCompare} onGo={onGo} />}

      <div className="group">
        <div className="sec-head">{t('stl2cad.show.title')}</div>
        <div className="radiolist" role="radiogroup" aria-label={t('stl2cad.show.title')}>
          {shows.map((s) => (
            <label key={s.id} className={`checkrow${s.enabled ? '' : ' disabled'}`}>
              <input type="radio" name="stl2cad-show" checked={show === s.id} disabled={!s.enabled} onChange={() => useStlCad.getState().setShow(s.id)} /> {s.label}
            </label>
          ))}
        </div>
      </div>

      {error && (
        <p className="hint warn" role="alert" data-test="stl2cad-error">
          {t.words(error)}
        </p>
      )}
    </aside>
  )
}

/** The STEP file read back, in a line. */
function StepLine() {
  const t = useT()
  const check = useStlCad((s) => s.solid?.step)
  if (!check) return null
  return (
    <p className={check.ok ? 'hint' : 'hint warn'} data-test="stl2cad-step-check">
      {check.ok
        ? t('stl2cad.step.good', { faces: t('stl2cad.step.faces', { n: check.faces }), percent: String(STEP_VOLUME_SHARE * 100) })
        : check.why && t('stl2cad.step.bad', { why: t.words(check.why) })}
    </p>
  )
}

/** The most faces named by number in one line. */
const MOST_LISTED = 8

function SolidSummary() {
  const t = useT()
  const len = useLength()
  const solid = useStlCad((s) => s.solid)
  if (!solid) return null
  const r = solid.report
  if (!r.ok) {
    return (
      <p className="hint warn" data-test="stl2cad-solid-refused">
        {r.why && t.words(r.why)}
      </p>
    )
  }
  const count = (n: number) => t('number.count', { n })
  const listed = (ids: number[]) => ids.slice(0, MOST_LISTED).map((id) => count(id + 1)).join(', ') + (ids.length > MOST_LISTED ? ', …' : '')
  // The triangles kept are planes to the kernel; here they are what they are.
  const faces = Object.entries({ ...r.faces, plane: (r.faces.plane ?? 0) - r.facets })
    .filter(([, n]) => n > 0)
    .sort((a, b) => b[1] - a[1])
  const percent = r.meshVolume > 0 ? ((r.volume / r.meshVolume - 1) * 100).toFixed(2) : null
  const volume = len.vol(r.volume, 1)
  return (
    <div data-test="stl2cad-solid">
      <table className="stl2cad-kinds">
        <tbody>
          {faces.map(([name, n]) => {
            const kind = kernelKind(name)
            return (
              <tr key={name}>
                <td>
                  <span className="stl2cad-swatch" style={{ background: KIND_COLORS[kind] }} />
                  {t(`stl2cad.kind.${kind}`)}
                </td>
                <td>{count(n)}</td>
                <td />
              </tr>
            )
          })}
        </tbody>
      </table>
      <dl className="stl2cad-facts">
        <dt>{t('stl2cad.solid.title')}</dt>
        <dd>
          {t(r.valid ? 'stl2cad.solid.closed' : 'stl2cad.solid.invalid')}
          {r.solids > 1 && <> · {t('stl2cad.solid.bodies', { n: r.solids })}</>}
        </dd>
        {r.facets > 0 && (
          <>
            <dt>{t(r.kept.length > 0 ? 'stl2cad.solid.asMesh' : 'stl2cad.solid.freeform')}</dt>
            <dd data-test="stl2cad-kept">{t('stl2cad.solid.kept', { n: r.facets })}</dd>
          </>
        )}
        {r.kept.length > 0 && (
          <>
            <dt>{t('stl2cad.solid.resisted')}</dt>
            <dd data-test="stl2cad-resisted">{t('stl2cad.solid.resisted.faces', { n: r.kept.length, ids: listed(r.kept) })}</dd>
          </>
        )}
        <dt>{t('stl2cad.solid.volume')}</dt>
        <dd>{percent === null ? volume : t('stl2cad.solid.volume.beside', { volume, mesh: len.vol(r.meshVolume, 1), percent })}</dd>
        <dt>{t('stl2cad.solid.by')}</dt>
        <dd>{r.route === 'cut' ? t('stl2cad.solid.by.cut', { inside: count(r.cellsInside), all: count(r.cells) }) : t('stl2cad.solid.by.sewn')}</dd>
        <dt>{t('stl2cad.solid.time')}</dt>
        <dd>{r.seconds.toFixed(1)} s</dd>
      </dl>
    </div>
  )
}
