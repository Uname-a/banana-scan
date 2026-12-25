// SPDX-License-Identifier: AGPL-3.0-only
// The reference beside the part: a second nominal file opened next to the
// one the deviation is read against, whose comparison it leaves as it is.
// The scan can be fitted onto it — baked into the scan as any alignment is,
// with what is modelled carried where asked — and the scan, or the part, read
// against it. It stands in the scan's frame at a pose of its own
// (state/besideStore), goes along with an alignment that carries the model,
// and is a part of the undo history and of the project (besideSection).

import type { RefObject } from 'react'
import { deviationScale, type DeviationStats } from '../core/deviation/deviation'
import type { AlignResult, PointPair } from '../core/deviation/align'
import { referenceCoverage, wantedSpacing, type ReferenceCoverage, type ReferenceSamples } from '../core/deviation/onReference'
import { fitDoubts } from '../core/deviation/fitDoubts'
import { rigidCompose, rigidInvert, type Rigid } from '../core/deviation/rigid'
import { colormapById, paintField, paintKey, type FieldScale } from '../core/field/colormap'
import { cachedDeviationStats, cachedHistogram } from '../core/field/readoutCache'
import { isStepFile } from '../core/formats'
import type { MeshUnits } from '../core/meshUnits'
import type { LoadedNominal, MeshWorkerClient } from '../core/workerClient'
import type { DeviationSearch } from '../core/workerProtocol'
import { english, MessageError, msg, sentences, wordsOf, type Words } from '../i18n'
import { besideAt, useBeside, type BesideKept, type BesideOf, type BesideReference } from '../state/besideStore'
import { useDeviation } from '../state/deviationStore'
import { historyAsync, registerHistory } from '../state/historyStore'
import { usePrefs } from '../state/prefsStore'
import { useShell } from '../state/shellStore'
import { useStore } from '../state/store'
import { meshUnitsFor } from '../state/unitsPromptStore'
import { BesideLayer } from '../viewer/besideLayer'
import type { SceneManager } from '../viewer/SceneManager'
import { besideSection } from './besideSection'
import { prepareNominal, runImport, type PreparedNominal } from './imports'
import { cutWarning, refuseCut } from '../core/parsers/cut'
import type { ImportQueue } from './importQueue'
import type { partAlignment } from './partAlignment'
import { onPartMesh, partMesh, partVersion } from './partMesh'
import { registerProjectSection } from './projectSections'
import { onScan } from './scanEvents'
import { boundLength } from './useUnits'

/** A reading against it: of the scan, a value a vertex; of the part, a value
 *  a vertex of `samples`, the part cut into readings in the scan's frame. */
export interface BesideMap {
  values: Float32Array
  samples: ReferenceSamples | null
  /** The colour range and the search distance this map would choose, mm —
   *  taken while the main map's are left to choose for themselves. */
  suggestedRange: number
  suggestedMaxDistance: number
  search: DeviationSearch | null
  version: number
}

export interface BesideFitOptions {
  mode?: 'auto' | 'points' | 'local'
  /** points: `nominal` in the file's own coordinates. */
  pairs?: PointPair[]
  /** local: the scan's vertices to refine on. */
  vertices?: Uint32Array
  searchDistance?: number
  carry?: boolean
}

export function besideWorkspace({ clientRef, sceneRef, imports, alignment }: {
  clientRef: RefObject<MeshWorkerClient | null>
  sceneRef: RefObject<SceneManager | null>
  imports: ImportQueue
  alignment: ReturnType<typeof partAlignment>
}) {
  const readings: Record<BesideOf, BesideMap | null> = { scan: null, part: null }
  /** The scan's colours from its reading, as the viewport is handed them. */
  const scanRgb: { current: Uint8Array | null } = { current: null }
  let versions = 0

  const dropReadings = (of: readonly BesideOf[] = ['scan', 'part']) => {
    const gone = of.filter((k) => readings[k])
    if (gone.length === 0) return
    for (const k of gone) readings[k] = null
    const { painted, setPainted, readingsChanged } = useBeside.getState()
    if (painted && gone.includes(painted)) setPainted(null)
    readingsChanged()
  }

  // ---- drawn -----------------------------------------------------------------

  /** The file's surface as the viewport lays it out, while one is open. */
  let geometry: LoadedNominal | null = null
  let stage: { scene: SceneManager; layer: BesideLayer; off: () => void; geometry: LoadedNominal | null } | null = null
  let partRgb: { map: BesideMap; key: string; rgb: Uint8Array } | null = null

  /** How a reading is read as colour: as the main map, on a range and a
   *  search distance of its own while the main ones choose themselves. */
  const readBy = (map: BesideMap): { range: { low: number; high: number }; maxDistance: number; tolerance: number; scale: FieldScale } => {
    const d = useDeviation.getState()
    const high = d.rangeAuto ? map.suggestedRange : d.range
    const range = { low: d.rangeAuto ? -high : (d.rangeLow ?? -d.range), high }
    const maxDistance = d.maxDistanceAuto ? map.suggestedMaxDistance : d.maxDistance
    return { range, maxDistance, tolerance: d.tolerance, scale: deviationScale(range, maxDistance, d.bands) }
  }

  const draw = () => {
    const scene = sceneRef.current
    if (!scene || (!geometry && !stage)) return
    if (stage?.scene !== scene) {
      const layer = new BesideLayer(scene.layerHost())
      stage = { scene, layer, off: scene.addLayer(layer), geometry: null }
    }
    if (stage.geometry !== geometry) {
      stage.layer.setReference(geometry)
      stage.geometry = geometry
    }
    const { beside, shown, painted } = useBeside.getState()
    const colours = useShell.getState().workspace === 'deviation' ? painted : null
    if (beside) stage.layer.setPose(beside.pose)
    // A ghost over the colours dulls them: away while they are shown.
    stage.layer.setShown(beside !== null && shown && !colours)
    const map = colours === 'part' ? readings.part : null
    if (!map?.samples) {
      partRgb = null
      stage.layer.setMap(null)
      return
    }
    const { scale } = readBy(map)
    const ramp = colormapById(usePrefs.getState().colormap)
    const key = paintKey(map.version, scale, ramp.id)
    if (partRgb?.map === map && partRgb.key === key) return
    const rgb = partRgb?.map === map ? partRgb.rgb : new Uint8Array(map.values.length * 3)
    paintField(map.values, scale, ramp, rgb)
    partRgb = { map, key, rgb }
    stage.layer.setMap(map.samples, rgb)
  }

  // ---- the file ----------------------------------------------------------------

  /** The file the worker has, by the source the store has it under: not
   *  always the store's, while a step of the history is made or taken back. */
  let standing: BesideReference['source'] | null = null

  /** Put a file in the worker and on the stage — or none. The store is the
   *  caller's to set: a step of the history puts its own back. A file opened
   *  `anew` is refused where too much of it is missing. */
  const load = async (source: BesideReference['source'] | null, anew = false): Promise<PreparedNominal | null> => {
    const client = clientRef.current!
    if (!source) {
      await client.commitImport({ beside: null })
      standing = null
      geometry = null
      dropReadings()
      return null
    }
    const file = source.file instanceof File ? source.file : new File([source.file], source.name)
    const prepared = await prepareNominal(client, null, file, source.units ?? 'mm') // units-ok: the file's own units, an id
    try {
      if (anew) refuseCut(prepared.mesh.cut)
      await client.commitImport({ beside: prepared.id })
    } finally {
      await client.discardImport([prepared.id])
    }
    standing = prepared.source
    geometry = prepared.mesh
    dropReadings()
    return prepared
  }

  /** Open a file as the reference beside the part, in place of one already
   *  there: one step of the history. An STL is asked about first, as the
   *  reference is. */
  const open = async (file: File, units?: MeshUnits, step: Words = msg('beside.step.open')): Promise<void> => {
    const read = units ?? (await meshUnitsFor(file.name))
    if (!read) return
    await runImport(imports, msg(isStepFile(file.name) ? 'deviation.status.reading.step' : 'deviation.status.reading'), () =>
      historyAsync(step, async () => {
        const { mesh, source } = (await load({ name: file.name, file, units: read }, true))!
        useBeside.setState({ shown: true })
        useBeside.getState().put(besideAt({ source, vertices: mesh.vertexCount, triangles: mesh.triangleCount, step: mesh.step ?? null, cut: mesh.cut }))
        // Wherever its own coordinates put it, which may be far off the scan.
        sceneRef.current?.fitToView()
        const store = useStore.getState()
        store.setStatus(msg('beside.status.opened', { name: file.name, n: mesh.triangleCount }))
        if (mesh.step?.warning) {
          if (mesh.step.unsound) store.setError(mesh.step.warning)
          else store.setStatus(mesh.step.warning)
        }
        if (mesh.cut) store.setError(cutWarning(mesh.cut))
      }))
  }

  /** Take it away again: one step of the history. */
  const remove = (): Promise<void> => {
    const { beside } = useBeside.getState()
    if (!beside) return Promise.resolve()
    return imports.run(() => historyAsync(msg('beside.step.remove'), async () => {
      await load(null)
      useBeside.getState().put(null)
      useStore.getState().setStatus(msg('beside.status.removed', { name: beside.source.name }))
    }))
  }

  /** Let go of with the session: no step, the history starts afresh. */
  const clear = () => {
    if (standing) void clientRef.current?.commitImport({ beside: null }).catch(() => {})
    standing = null
    geometry = null
    dropReadings()
    useBeside.setState({ beside: null, shown: true, painted: null })
  }

  // ---- the scan fitted onto it ------------------------------------------------------

  /**
   * The scan's best fit onto it, baked into the scan: whatever is measured
   * on the scan goes along, with `carry` the model whole. The fit onto the
   * reference part takes the move back, so that comparison reads as before.
   * The move made; throws what went wrong, the scan then where it was.
   */
  const align = async ({ mode = 'auto', pairs, vertices, searchDistance = 1, carry = false }: BesideFitOptions): Promise<Rigid> => {
    const client = clientRef.current!
    const { beside } = useBeside.getState()
    if (!beside) throw new MessageError(msg('beside.error.none'))
    const { scanVersion, besideVersion } = client
    const store = useStore.getState()
    const { appliedAlignment, statusText } = store
    const moved = () => scanVersion !== client.scanVersion || besideVersion !== client.besideVersion || appliedAlignment !== useStore.getState().appliedAlignment || useBeside.getState().beside?.pose !== beside.pose
    useStore.setState({ busy: true, statusText: msg('beside.status.fitting', { name: beside.source.name }) })
    let fit: AlignResult | null = null
    try {
      fit = mode === 'local'
        ? await client.alignLocal(vertices ?? new Uint32Array(0), rigidInvert(beside.pose), searchDistance, 'beside')
        : await client.align(mode === 'points' ? (pairs ?? []) : null, null, 'beside')
    } finally {
      useStore.setState({ busy: false })
      if (!fit) store.setStatus(statusText)
    }
    if (!fit) throw new MessageError(msg('deviation.status.stopped'))
    // The fit takes the scan into the file's coordinates; it stands posed.
    const move = rigidCompose(beside.pose, fit.transform)
    if (!(await alignment.applyRigidToPart(move, { carry, ontoBeside: true, unless: () => (moved() ? msg('beside.error.changed') : null) }))) throw new Error(english(useStore.getState().errorText ?? ''))
    const { source, rms, matched, sampled, iterations, ambiguous, underconstrained, little, far } = fit
    useBeside.getState().put({ ...beside, fit: { source, rms, matched, sampled, iterations, ...(ambiguous ? { ambiguous } : {}), ...(underconstrained ? { underconstrained } : {}), ...(little ? { little } : {}), ...(far ? { far } : {}) } })
    if (!useDeviation.getState().align) sceneRef.current?.frameAll()
    store.setStatus(sentences([msg('beside.status.aligned', { name: beside.source.name, rms: boundLength(usePrefs.getState().units).fmt(rms, 4), n: matched }), ...fitDoubts(fit)]))
    return move
  }

  // ---- read against it --------------------------------------------------------------

  /** Read the scan, or the part, against it where they stand. The main map
   *  is none of it. Null when the session moved on under it. */
  const measure = async (of: BesideOf): Promise<BesideMap | null> => {
    const client = clientRef.current!
    const { beside } = useBeside.getState()
    if (!beside) throw new MessageError(msg('beside.error.none'))
    // Taken before the part is meshed, which is in the frame the scan has now.
    const { scanVersion, besideVersion } = client
    const placed = useStore.getState().appliedAlignment
    const mesh = of === 'part' ? await partMesh() : null
    if (of === 'part' && !mesh) throw new MessageError(msg('beside.error.noPart'))
    const part = partVersion()
    const d = useDeviation.getState()
    const got = await client.deviateBeside(rigidInvert(beside.pose), d.mapFacingDeg, mesh ? { ...mesh, spacing: wantedSpacing(d.tolerance) } : undefined)
    const same = scanVersion === client.scanVersion && besideVersion === client.besideVersion && placed === useStore.getState().appliedAlignment && useBeside.getState().beside?.pose === beside.pose && (of === 'scan' || part === partVersion())
    if (!same) return null
    const map: BesideMap = { values: got.values, samples: got.samples ?? null, suggestedRange: got.suggestedRange, suggestedMaxDistance: got.suggestedMaxDistance, search: got.search ?? null, version: ++versions }
    readings[of] = map
    if (of === 'scan') scanRgb.current = null
    useBeside.getState().readingsChanged()
    useStore.getState().setStatus(msg(of === 'scan' ? 'beside.status.measured.scan' : 'beside.status.measured.part', { name: beside.source.name }))
    return map
  }

  /** A part's readings by area, kept while they are read alike: the state
   *  asks for them at every readout. */
  let covered: { map: BesideMap; key: string; coverage: ReferenceCoverage } | null = null
  const coverageOf = (map: BesideMap, samples: ReferenceSamples, tolerance: number, maxDistance: number): ReferenceCoverage => {
    const key = `${tolerance} ${maxDistance}`
    if (covered?.map !== map || covered.key !== key) covered = { map, key, coverage: referenceCoverage(samples, map.values, tolerance, maxDistance) }
    return covered.coverage
  }

  /** The figures of a reading, as the main map gives its own, with the range
   *  and the search distance they were read by; and of the part the share of
   *  its area within the tolerance, its readings not being even. */
  const figures = (of: BesideOf): { stats: DeviationStats; range: { low: number; high: number }; maxDistance: number; spacing?: number; areaMm2?: number; withinTolerancePct?: number; search?: DeviationSearch } | null => {
    const map = readings[of]
    if (!map) return null
    const { range, maxDistance, tolerance } = readBy(map)
    const area = map.samples && coverageOf(map, map.samples, tolerance, maxDistance)
    return {
      stats: cachedDeviationStats(map.values, map.version, maxDistance, tolerance),
      range,
      maxDistance,
      ...(area ? { spacing: map.samples!.spacing, areaMm2: Math.round(area.area), withinTolerancePct: Math.round((area.withinTolerance / Math.max(area.area, 1e-9)) * 1000) / 10 } : {}),
      ...(map.search ? { search: map.search } : {}),
    }
  }

  /** What the scale beside the part shows while a reading's colours do. */
  const legend = (of: BesideOf) => {
    const map = readings[of]
    if (!map) return null
    const { scale, maxDistance, tolerance } = readBy(map)
    return {
      scale,
      stats: cachedDeviationStats(map.values, map.version, maxDistance, tolerance),
      histogram: cachedHistogram(map.values, map.version, scale.low, scale.high, scale.validMin, scale.validMax),
    }
  }

  // ---- the history, the project and the scan -------------------------------------------

  const apply = ({ beside, shown }: BesideKept) => {
    const was = useBeside.getState().beside
    useBeside.setState({ beside, shown })
    if (was !== beside && (was?.pose !== beside?.pose || was?.source !== beside?.source)) dropReadings()
  }

  const watch = () => {
    const stops = [
      useBeside.subscribe(draw),
      useDeviation.subscribe((s, was) => {
        // The main comparison made anew, or against an element: that is what
        // is asked for now, and its map is shown.
        if ((s.align !== was.align || s.source !== was.source) && useBeside.getState().painted) useBeside.getState().setPainted(null)
        if (s.range !== was.range || s.rangeLow !== was.rangeLow || s.rangeAuto !== was.rangeAuto || s.maxDistance !== was.maxDistance || s.maxDistanceAuto !== was.maxDistanceAuto || s.bands !== was.bands) draw()
      }),
      usePrefs.subscribe((s, was) => {
        if (s.colormap !== was.colormap) draw()
      }),
      useShell.subscribe((s, was) => {
        if (s.workspace !== was.workspace) draw()
      }),
      // At its true size the scan is another size against the same file.
      useStore.subscribe((s, was) => {
        const { beside, put } = useBeside.getState()
        if (s.scanScale !== was.scanScale && beside?.fit) put({ ...beside, fit: null })
      }),
      onPartMesh(() => dropReadings(['part'])),
      onScan({
        moved: () => dropReadings(),
        swapped: () => dropReadings(['scan']),
        // Another scan, in a frame of its own: the file stands where its own
        // coordinates say again.
        loaded: () => {
          dropReadings()
          const { beside, put } = useBeside.getState()
          if (beside) put(besideAt(beside))
        },
      }),
      registerHistory({
        sections: [{
          key: 'beside',
          capture: () => {
            const { beside, shown } = useBeside.getState()
            return { beside, shown }
          },
          apply: (value) => apply(value as BesideKept),
        }],
        actions: [{ store: useBeside, names: ['setBesideShown'], label: msg('history.area.deviation'), labels: { setBesideShown: msg('beside.step.shown') } }],
        // Another file, or none, on the other side of the step: read in
        // before the stores say so.
        beforeRestore: async (patch) => {
          const to = patch.beside as BesideKept | undefined
          if (!to || (to.beside?.source ?? null) === standing) return
          await load(to.beside?.source ?? null)
          standing = to.beside?.source ?? null
        },
      }),
      registerProjectSection(besideSection({
        clear,
        // Read once the project stands: one that cannot be is said, and the
        // project opens without it.
        open: async (file, units, { pose, fit, shown }) => {
          try {
            const { mesh, source } = (await load({ name: file.name, file, units }))!
            useBeside.setState({ shown })
            useBeside.getState().put(besideAt({ source, vertices: mesh.vertexCount, triangles: mesh.triangleCount, step: mesh.step ?? null, cut: mesh.cut }, pose, fit))
          } catch (e) {
            useStore.getState().setError(msg('beside.error.notOpened', { name: file.name, why: wordsOf(e) }))
          }
        },
      })),
    ]
    return () => {
      stops.reverse().forEach((stop) => stop())
      stage?.off()
      stage = null
    }
  }

  return { readings, scanRgb, open, remove, clear, align, measure, figures, legend, readBy, drawn: () => stage?.layer.drawn() ?? null, watch }
}
