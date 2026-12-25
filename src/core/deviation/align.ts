// SPDX-License-Identifier: AGPL-3.0-only
// A scan brought onto its reference by a rigid best fit: automatically, from
// hand-picked point pairs, or as a local fine fit on surface marked by hand.
// All three finish in the same point-to-plane ICP (see icp.ts) and differ in
// where it starts and what it runs on — the automatic fit screens the frame
// the two files came in and the 24 principal-axis attitudes, the picked fit
// starts from the pairs, the local one from the pose already in hand, gated
// so a marked patch cannot snap onto a neighbouring feature. Each also comes
// as a generator the worker can stop between passes.

import { symmetricEigen3 } from '../fit/linalg'
import type { Vec3 } from '../types'
import { absoluteOrientation } from './absoluteOrientation'
import { scanSampler, trianglesOn, type ScanMesh } from './coarseScan'
import { icp, icpSteps, type IcpPool, type IcpResult, type ScanSamples } from './icp'
import { preAlignCandidates, principalFrame } from './prealign'
import { identityRigid, rigidDisagreement, type Rigid } from './rigid'
import { runSteps, type Steps } from './steps'
import type { NominalSurface } from './surface'
import { MessageError, msg, type Words } from '../../i18n'

/** How the scan came to lie on the reference: a best fit of one of three
 *  kinds — or none at all: `built`, for a reference modelled on this very
 *  scan, which is in its frame already, and `placed`, for a part that was
 *  laid in the reference's coordinate system by its own alignment. */
export type AlignSource = 'auto' | 'points' | 'local' | 'built' | 'placed'

/** An element a fine fit was made on, and how far its surface stands off the
 *  reference after it, mm, outwards positive. */
export interface FittedOn {
  name: string
  /** Its points that found reference surface within the map's reach. */
  points: number
  mean: number
  rms: number
}

export interface AlignResult {
  /** Carries scan coordinates into the nominal's frame. The scan itself is
   *  never moved — the nominal is drawn under the inverse — so that elements
   *  measured in the other workspace stay where they were put. */
  transform: Rigid
  source: AlignSource
  /** RMS of the point-to-plane residuals over the accepted pairs, in mm. */
  rms: number
  /** Mean absolute point-to-surface distance over accepted pairs, in mm. */
  meanDistance: number
  iterations: number
  matched: number
  sampled: number
  /** Set when a second, materially different starting pose scored nearly as
   *  well — the part may be symmetric enough that the automatic match has
   *  locked onto the wrong one of two equally good answers. */
  ambiguous: boolean
  /** Set when under half of the points fitted ended on the reference: the
   *  rest is a table or a fixture, or the fit came to rest beside the part. */
  little?: boolean
  /** Set when its RMS is large for a part of this size. */
  far?: boolean
  /** RMS of the picked pairs themselves, before ICP. Manual alignments only. */
  pairRms?: number
  /** How many marked scan vertices a local fit was given. */
  selected?: number
  /** The gate a local fit was run under, in mm. Part of how the number was
   *  arrived at, so it belongs in the report with it. */
  searchDistance?: number
  /** Set when what the scan holds of the part leaves it free to turn or
   *  slide: marked surface that faces essentially one way — a single flat
   *  patch fixes the distance across itself and nothing else — or, in a fit
   *  of the whole scan, no more than a plate's face or a round. */
  underconstrained?: boolean
  /** The elements the fit was made on, for a local fit on elements rather
   *  than on marked surface; read off the map that follows it. */
  fittedOn?: FittedOn[]
}

/** The alignment of a reference built on the scan, in the scan's own frame:
 *  none. No best fit is run — it would hide exactly the offset a comparison
 *  with such a reference is there to show — so the figures a fit would
 *  report stay at zero and the panel reads the source instead. */
export function builtAlignment(): AlignResult {
  return standingAlignment('built')
}

/** The scan compared where it stands: no best fit, for one of two reasons. */
export function standingAlignment(source: 'built' | 'placed'): AlignResult {
  return { transform: identityRigid(), source, rms: 0, meanDistance: 0, iterations: 0, matched: 0, sampled: 0, ambiguous: false }
}

export interface AlignOptions {
  /** Points used while scoring the candidate starting poses. */
  coarseSamples?: number
  /** Points used for the final fit. */
  fineSamples?: number
  onProgress?: (text: Words) => void
  /** The scan's triangles: a mesh whose vertices do not tile it, a CAD file's
   *  STL say, is sampled over them (coarseScan.ts). */
  indices?: Uint32Array
  /** Helper workers for the closest-point passes of the automatic fit. */
  pool?: IcpPool
  /** Called with poses along the way, so the view can show the part settling
   *  onto the reference instead of a spinner. The shortlist attempts and the
   *  final refinement report; the first screening pass does not, because
   *  cutting between two dozen unrelated attitudes is a flicker, not a fit. */
  onTransform?: (transform: Rigid, iteration: number, meanDistance: number) => void
}

/** First pass over every candidate: just enough to tell a start that is
 *  falling towards the part from one that is wandering off. */
const SCREEN_ITERATIONS = 6
/** Second pass, over the shortlist only. */
const COARSE_ITERATIONS = 20
const SHORTLIST = 5
const FINE_ITERATIONS = 70
/** Below this the two best starts are effectively tied. */
const AMBIGUITY_MARGIN = 1.25
/** Under this share of the points on the reference the fit says so: a scan
 *  that lies right leaves out a quarter of them, one a few millimetres off
 *  two thirds. */
const LITTLE = 0.5
/** A freedom held by less than this share of what holds the firmest is free:
 *  the thinnest rim of a plate holds its slide by five times that. */
const FREE = 1e-3
/** An RMS over this share of the reference's diagonal is no scan lying on it. */
const FAR = 0.01
/** The first look at a picked pose, and at every start of the automatic fit:
 *  facing nothing, as the pose is not yet right enough to tell by. */
const LOOK = { rejectMedianFactor: 2.5, minNormalDot: 0 }

/** Every `every`-th of the samples. */
function thinned(samples: ScanSamples, every: number): ScanSamples {
  const count = Math.ceil(samples.count / every)
  const xyz = new Float64Array(count * 3)
  const normals = samples.normals ? new Float64Array(count * 3) : null
  for (let i = 0; i < count; i++) {
    const j = i * every
    xyz.set(samples.xyz.subarray(j * 3, j * 3 + 3), i * 3)
    normals?.set(samples.normals!.subarray(j * 3, j * 3 + 3), i * 3)
  }
  return { xyz, normals, count }
}

/** The samples with their normals flipped. */
function flipped(samples: ScanSamples): ScanSamples {
  return samples.normals ? { ...samples, normals: samples.normals.map((v) => -v) } : samples
}

/** The samples each way round their normals can point. A scan too open for
 *  its winding to be settled on loading can come in inside-out, and the
 *  facing test then drops every pair at the right pose (issue 34); the other
 *  way is looked at on a quarter of the samples, for a case that is rare. */
function windingsOf(samples: ScanSamples): { samples: ScanSamples; screen: ScanSamples }[] {
  const as = { samples, screen: samples }
  if (!samples.normals) return [as]
  const turned = flipped(samples)
  return [as, { samples: turned, screen: thinned(turned, 4) }]
}

function* fine(
  surface: NominalSurface,
  samples: ScanSamples,
  start: Rigid,
  source: AlignSource,
  ambiguous: boolean,
  options: AlignOptions,
): Steps<AlignResult> {
  const { onProgress, onTransform } = options
  const r = yield* icpSteps(surface, samples, start, {
    maxIterations: FINE_ITERATIONS,
    rejectMedianFactor: 3,
    pool: options.pool,
    // Only once the pose is roughly right is it safe to insist that matched
    // surfaces face the same way; from a wild start it would starve the fit.
    minNormalDot: 0.3,
    onIteration:
      onProgress || onTransform
        ? (i, d, m) => {
            onProgress?.(msg('deviation.progress.align.pass', { pass: i, mean: d.toFixed(4) }))
            onTransform?.(m, i, d)
          }
        : undefined,
  })
  if (r.matched === 0) {
    throw new MessageError(msg('deviation.align.error.noMatch'))
  }
  return {
    transform: r.transform,
    source,
    rms: r.rms,
    meanDistance: r.meanDistance,
    iterations: r.iterations,
    matched: r.matched,
    sampled: r.sampled,
    ambiguous,
    ...(r.held < FREE ? { underconstrained: true } : {}),
    ...littleOf(r),
    ...(r.rms > FAR * surface.bboxDiagonal ? { far: true } : {}),
  }
}

/** Whether most of the points the fit was made on came to lie off the reference. */
const littleOf = (r: IcpResult) => (r.lying < LITTLE * r.sampled ? { little: true } : {})

/**
 * Best fit with no help from the user.
 *
 * Principal axes give four candidate attitudes and the identity gives a fifth,
 * which covers the common case of two files already exported in a shared frame
 * — where a principal-axis guess would actively make things worse, because a
 * partial scan's inertia is not the whole part's. Each candidate gets a short
 * ICP and is scored on what it actually achieves rather than on how plausible
 * it looked; the winner then gets the long run on ten times the points.
 */
export function autoAlign(
  surface: NominalSurface,
  scanPositions: Float32Array,
  scanNormals: Float32Array | null,
  options: AlignOptions = {},
): AlignResult {
  return runSteps(autoAlignSteps(surface, scanPositions, scanNormals, options))
}

/** The automatic fit, a pass at a time — see steps.ts. */
export function* autoAlignSteps(
  surface: NominalSurface,
  scanPositions: Float32Array,
  scanNormals: Float32Array | null,
  options: AlignOptions = {},
): Steps<AlignResult> {
  const coarseCount = options.coarseSamples ?? 4000
  const fineCount = options.fineSamples ?? 25_000
  const progress = options.onProgress

  progress?.(msg('deviation.progress.align.axes'))
  const sampler = scanSampler({ positions: scanPositions, normals: scanNormals, indices: options.indices })
  const coarse = sampler(coarseCount)
  const scanFrame = principalFrame(coarse.xyz)
  const nominalFrame = principalFrame(surface.positions)

  // The identity leads the field because two files exported from the same
  // inspection session already share a frame, and a principal-axis guess would
  // actively throw that away.
  const candidates: Rigid[] = [identityRigid(), ...preAlignCandidates(scanFrame, nominalFrame)]

  // Screen all of them briefly, then spend real iterations only on the few
  // that are heading somewhere — 24 candidates run to convergence would cost
  // several times what the final fit does, for no better answer.
  //
  // Each start is screened with the scan wound both ways (windingsOf): the
  // facing test drops every pair of an inside-out scan at the right pose,
  // while a wrong one, the part turned over onto its opposite faces, matches
  // part of it exactly. The fit took that and said "Aligned". The score is a
  // mean over every sample, so the winding that places the whole scan wins.
  const windings = windingsOf(coarse)
  const screened = []
  for (let i = 0; i < candidates.length; i++) {
    progress?.(msg('deviation.progress.align.screening', { i: i + 1, of: candidates.length }))
    for (const { samples, screen } of windings) {
      const r = yield* icpSteps(surface, screen, candidates[i], {
        ...LOOK,
        maxIterations: SCREEN_ITERATIONS,
        pool: options.pool,
      })
      screened.push({ ...r, samples })
    }
  }
  screened.sort((a, b) => a.score - b.score)

  const shortlist = screened.slice(0, SHORTLIST)
  const scored = []
  for (let i = 0; i < shortlist.length; i++) {
    progress?.(msg('deviation.progress.align.trying', { i: i + 1, of: shortlist.length }))
    const samples = shortlist[i].samples
    scored.push({
      samples,
      ...(yield* icpSteps(surface, samples, shortlist[i].transform, {
        ...LOOK,
        maxIterations: COARSE_ITERATIONS,
        pool: options.pool,
        // Streamed as well: these are the attempts that take the time, and
        // watching a candidate swing in and settle is what tells the user the
        // tool is working rather than stuck.
        onIteration: options.onTransform
          ? (it, d, m) => options.onTransform!(m, it, d)
          : undefined,
      })),
    })
  }
  scored.sort((a, b) => a.score - b.score)

  const winner = scored[0]
  const runnerUp = scored[1]
  // Two starts only count as ambiguous if they scored alike *and* ended up
  // somewhere genuinely different — the four axis flips of a part with a plane
  // of symmetry converge to the same place, which is agreement, not ambiguity.
  let radius = 0
  for (let i = 0; i < coarse.count; i++) {
    radius = Math.max(
      radius,
      Math.hypot(
        coarse.xyz[i * 3] - scanFrame.centroid[0],
        coarse.xyz[i * 3 + 1] - scanFrame.centroid[1],
        coarse.xyz[i * 3 + 2] - scanFrame.centroid[2],
      ),
    )
  }
  const ambiguous =
    runnerUp !== undefined &&
    runnerUp.score < winner.score * AMBIGUITY_MARGIN &&
    rigidDisagreement(winner.transform, runnerUp.transform, scanFrame.centroid, radius) >
      surface.bboxDiagonal * 0.01

  progress?.(msg('deviation.progress.align.refining'))
  // The fine samples wound the way the winner was.
  const sampled = sampler(fineCount)
  const samples = winner.samples === coarse ? sampled : flipped(sampled)
  return yield* fine(surface, samples, winner.transform, 'auto', ambiguous, options)
}

export interface PointPair {
  scan: Vec3
  nominal: Vec3
}

/**
 * Best fit started from hand-picked pairs.
 *
 * The clicks only have to be roughly right: absolute orientation turns them
 * into a coarse pose in closed form, and ICP does the rest. Three pairs is the
 * minimum and three pairs strung out along one edge is not enough — the
 * rotation about that line is unconstrained — so a degenerate pick is rejected
 * with an explanation rather than silently producing a plausible wrong answer.
 *
 * `vertices` narrows what the refinement is measured on, the same way a local
 * fine fit does: a scan carrying a fixture, a riser or a run of spray is one
 * the picked pose is right about and ICP is then free to drag off it. Empty or
 * absent means the whole scan, which is what nearly every part wants.
 */
export function alignFromPairs(
  surface: NominalSurface,
  scanPositions: Float32Array,
  scanNormals: Float32Array | null,
  pairs: PointPair[],
  options: AlignOptions = {},
  vertices?: Uint32Array | null,
): AlignResult {
  return runSteps(
    alignFromPairsSteps(surface, scanPositions, scanNormals, pairs, options, vertices),
  )
}

/** The picked-point fit, a pass at a time — see steps.ts. */
export function* alignFromPairsSteps(
  surface: NominalSurface,
  scanPositions: Float32Array,
  scanNormals: Float32Array | null,
  pairs: PointPair[],
  options: AlignOptions = {},
  vertices?: Uint32Array | null,
): Steps<AlignResult> {
  if (pairs.length < 3) {
    throw new MessageError(msg('deviation.align.error.fewPairs'))
  }
  const solved = absoluteOrientation(
    pairs.map((p) => p.scan),
    pairs.map((p) => p.nominal),
  )
  if (!solved) throw new MessageError(msg('deviation.align.error.unsolved'))
  if (solved.conditioning < 0.02) {
    throw new MessageError(msg('deviation.align.error.inLine'))
  }

  const selected = vertices && vertices.length > 0 ? vertices : null
  if (selected && selected.length < MIN_LOCAL_POINTS) {
    throw new MessageError(msg('deviation.align.error.fewSelected', { min: MIN_LOCAL_POINTS, have: selected.length }))
  }

  options.onProgress?.(msg(selected ? 'deviation.progress.align.points.selected' : 'deviation.progress.align.points'))
  const sampler = scanSampler(
    selected
      ? gatherVertices(scanPositions, scanNormals, selected, options.indices)
      : { positions: scanPositions, normals: scanNormals, indices: options.indices },
  )
  // The clicks are a millimetre or a few off, where a thin wall's near and
  // far face are as near to a point one as the other: which way the scan is
  // wound cannot be read there. It was, and a real bracket's normals turned
  // over by it one time in seven, the fit then 2 to 3 mm off with a third of
  // the scan on the part. Both ways are fitted a little and the one that
  // places the scan is taken, as the automatic fit does.
  const looks = []
  for (const { samples, screen } of windingsOf(sampler(options.coarseSamples ?? 4000))) {
    looks.push({ samples, ...(yield* icpSteps(surface, screen, solved.transform, { ...LOOK, maxIterations: COARSE_ITERATIONS, pool: options.pool })) })
  }
  const turned = looks.length > 1 && looks[1].score < looks[0].score
  const sampled = sampler(options.fineSamples ?? 25_000)
  const result = yield* fine(surface, turned ? flipped(sampled) : sampled, looks[turned ? 1 : 0].transform, 'points', false, options)
  result.pairRms = solved.rms
  if (selected) result.selected = selected.length
  return result
}

/** The marked vertices as arrays of their own, which is what the sampler and
 *  everything downstream of it speak. */
function gatherVertices(
  positions: Float32Array,
  normals: Float32Array | null,
  vertices: Uint32Array,
  indices?: Uint32Array,
): ScanMesh {
  const picked = new Float32Array(vertices.length * 3)
  const pickedNormals = normals ? new Float32Array(vertices.length * 3) : null
  for (let i = 0; i < vertices.length; i++) {
    const v = vertices[i]
    picked[i * 3] = positions[v * 3]
    picked[i * 3 + 1] = positions[v * 3 + 1]
    picked[i * 3 + 2] = positions[v * 3 + 2]
    if (pickedNormals && normals) {
      pickedNormals[i * 3] = normals[v * 3]
      pickedNormals[i * 3 + 1] = normals[v * 3 + 1]
      pickedNormals[i * 3 + 2] = normals[v * 3 + 2]
    }
  }
  return { positions: picked, normals: pickedNormals, indices: indices && trianglesOn(indices, vertices, positions.length / 3) }
}

/** Below this there is not enough marked surface to place a part with: six
 *  degrees of freedom against a handful of noisy points is not a measurement. */
export const MIN_LOCAL_POINTS = 50

/** Second largest eigenvalue of the marked normals' covariance, below which
 *  the selection faces one way and the fit is free to slide along it. Unit
 *  normals all pointing one way give (1, 0, 0) and two faces at a right angle
 *  give (½, ½, 0); this sits between them at about a 20° spread, which is the
 *  point where a gently curved patch stops meaningfully resisting a slide. */
const FLAT_SELECTION = 0.05

export interface LocalAlignOptions extends AlignOptions {
  /** How far a marked point may reach for reference surface, in mm. The whole
   *  point of the local fit: it stops the marked patch from snapping onto a
   *  neighbouring feature that happens to fit it better. */
  maxDistance: number
}

/**
 * Fine tuning against part of the scan, from an alignment that already
 * roughly holds.
 *
 * The global best fit weighs every point of the scan the same, which is right
 * up until the scan contains surface that is not the part: sprayed developer,
 * print supports, the riser it was scanned on, a fixture. Those pull the whole
 * fit off, and no amount of iterating fixes it, because they are being fitted
 * on purpose. Here the user has said which surface is real, so only that is
 * measured — and because the answer is a correction rather than a search, the
 * pose starts where the global fit left it and pairs beyond `maxDistance` are
 * refused outright.
 *
 * Everything downstream is unchanged: the result is still a full scan → nominal
 * transform, and the deviation map that follows is still measured over the
 * whole scan. Excluding surface from the *fit* is not excluding it from the
 * *reading*.
 */
export function alignLocal(
  surface: NominalSurface,
  scanPositions: Float32Array,
  scanNormals: Float32Array | null,
  vertices: Uint32Array,
  start: Rigid,
  options: LocalAlignOptions,
): AlignResult {
  return runSteps(
    alignLocalSteps(surface, scanPositions, scanNormals, vertices, start, options),
  )
}

/** The marked samples wound as they lie on the reference at `start`: as they
 *  come, unless hardly any finds surface facing its way there and four times
 *  as many do turned over. The other fits try both ways, so a scan wound
 *  inside-out arrives here well placed, and was then fitted on the strays. */
function woundAt(surface: NominalSurface, samples: ScanSamples, start: Rigid, gate: number): ScanSamples {
  if (!samples.normals) return samples
  const found = (s: ScanSamples) => icp(surface, s, start, { maxIterations: 1, rejectMedianFactor: Infinity, minNormalDot: 0.5, facingSearch: true, maxPairDistance: gate }).matched
  const asIs = found(samples)
  if (asIs > samples.count / 4) return samples
  const turned = flipped(samples)
  return found(turned) > 4 * asIs ? turned : samples
}

/** The fine fit, a pass at a time — see steps.ts. */
export function* alignLocalSteps(
  surface: NominalSurface,
  scanPositions: Float32Array,
  scanNormals: Float32Array | null,
  vertices: Uint32Array,
  start: Rigid,
  options: LocalAlignOptions,
): Steps<AlignResult> {
  if (vertices.length < MIN_LOCAL_POINTS) {
    throw new MessageError(msg('deviation.align.error.fewMarked', { min: MIN_LOCAL_POINTS, have: vertices.length }))
  }
  if (!(options.maxDistance > 0)) {
    throw new MessageError(msg('deviation.align.error.maxDistance'))
  }

  options.onProgress?.(msg('deviation.progress.fine.reading'))
  const samples = woundAt(surface, scanSampler(gatherVertices(scanPositions, scanNormals, vertices, options.indices))(options.fineSamples ?? 25_000), start, options.maxDistance)

  options.onProgress?.(msg('deviation.progress.fine.refining'))
  const r = yield* icpSteps(surface, samples, start, {
    maxIterations: FINE_ITERATIONS,
    rejectMedianFactor: 3,
    // The pose is already right to within a fraction of a millimetre, so the
    // facing test can be strict — it is what keeps a marked wall from pairing
    // with the other side of a thin one.
    minNormalDot: 0.5,
    // And it is applied inside the search, not after it: the nearest reference
    // surface to a point marked on a thin wall, in a bore or in a narrow gap
    // is the one facing back at it, and rejecting that pair afterwards would
    // throw the point away rather than pair it with the wall it came off.
    // Surface the user marked as being the part has to be able to vote.
    facingSearch: true,
    maxPairDistance: options.maxDistance,
    // A sample that found nothing inside the gate costs exactly the gate, so
    // the score stays comparable between poses that match different subsets.
    scoreCap: options.maxDistance,
    onIteration:
      options.onProgress || options.onTransform
        ? (i, d, m) => {
            options.onProgress?.(msg('deviation.progress.fine.pass', { pass: i, mean: d.toFixed(4) }))
            options.onTransform?.(m, i, d)
          }
        : undefined,
  })

  if (r.matched === 0) {
    throw new MessageError(msg('deviation.align.error.noMarkedMatch', { distance: options.maxDistance }))
  }

  return {
    transform: r.transform,
    source: 'local',
    rms: r.rms,
    meanDistance: r.meanDistance,
    iterations: r.iterations,
    matched: r.matched,
    sampled: r.sampled,
    ambiguous: false,
    selected: vertices.length,
    searchDistance: options.maxDistance,
    underconstrained: normalSpread(samples.normals, samples.count) < FLAT_SELECTION,
    ...littleOf(r),
  }
}

/** How many directions the marked surface faces, as the middle eigenvalue of
 *  the mean outer product of its normals. One flat patch scatters along a
 *  single direction and returns ~0; anything with a second face returns a
 *  substantial fraction. */
function normalSpread(normals: Float64Array | null, count: number): number {
  if (!normals || count === 0) return 1
  const m = new Float64Array(9)
  for (let i = 0; i < count; i++) {
    const x = normals[i * 3], y = normals[i * 3 + 1], z = normals[i * 3 + 2]
    m[0] += x * x; m[1] += x * y; m[2] += x * z
    m[4] += y * y; m[5] += y * z
    m[8] += z * z
  }
  m[3] = m[1]; m[6] = m[2]; m[7] = m[5]
  for (let i = 0; i < 9; i++) m[i] /= count
  // Ascending, so the middle one is the second largest.
  return symmetricEigen3(m).values[1]
}
