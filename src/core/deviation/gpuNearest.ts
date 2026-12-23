// SPDX-License-Identifier: AGPL-3.0-only
// The nearest-face search of the deviation map on the GPU, where WebGPU is
// there to run it. Every scan vertex walks the reference's own tree — the
// node buffer three-mesh-bvh built, uploaded as it stands — in a compute
// shader, and comes back with the face it lies nearest. Only the face: the
// reading itself, distance and sign, is still resolved on the CPU in doubles
// (NominalSurface.closestOnFace), so the map is the one the CPU search gives,
// short of a near tie between two faces the shader's single precision splits
// the other way — and there the two readings agree to that precision anyway.
// Anything missing or failing answers null, and the CPU search runs instead.
//
// Timed in Chrome on a desktop GPU against an icosphere reference, the scan a
// noisy sphere lying on it: 655k vertices on 328k faces, 990 ms on the CPU
// tree and 71 ms here, search and readings together; 2.6M on 1.3M, 5.2 s and
// 0.28 s. A scan standing well off the reference, where the CPU walk opens
// far more of the tree, went from 24 s to 0.11 s. The readings agreed to
// 3e-6 mm throughout.

import { rigidApply, type Rigid } from './rigid'
import type { NominalSurface } from './surface'

/** Below this many scan vertices the CPU tree finishes before a GPU is even
 *  set up, and the map is not worth sending out for. */
export const GPU_MIN_VERTICES = 100_000

/** Vertices per dispatch: each is awaited before the next goes out, so no
 *  one submission holds the GPU long enough for the driver to reset it, and
 *  progress has somewhere to come from. */
const CHUNK = 1 << 18
/** Points in the first dispatch of a facing search, and how long one is meant
 *  to hold the card, ms: more or fewer from there. */
const FACING_CHUNK = 4096
const PIECE_MS = 40

/** A face index no search found: the stack ran out, or nothing was there. */
const NO_FACE = 0xffffffff
/** The facing search's answer where no face within reach faces the point's way. */
const NONE_NEAR = 0xfffffffe
/** The same, as facingFacesOnCard gives it. */
export const NO_FACING_FACE = -2
/** How near the facing limit a face's own facing (a cosine) may lie before
 *  single precision could put it on the wrong side: the point is then left
 *  to the CPU. Some ten times its rounding. */
const FACING_CLOSE = 1e-6
/** How much further than the nearest a face may lie and single precision not
 *  be sure which is nearer: this share of the largest coordinate about. Some
 *  four times the rounding of a coordinate. */
const TIE_SHARE = 2.5e-7
/** The faces a facing search gives for each point: the nearest and those it
 *  cannot tell from it, for the CPU to choose in doubles. A face beside the
 *  nearest often shares the point's own nearest corner or edge. */
export const FACING_TIED = 8

/** Where the two searches differ, as pieces of the one shader. */
interface SearchParts {
  /** Floats a point comes with. */
  stride: number
  /** What is known of the nearest before the walk. */
  begin: string
  /** The squared distance past which a box or a face is of no use. */
  cut: string
  /** Whether face t, its normal `normal`, may be the answer. */
  admit: string
  /** Face t taken, `d` its squared distance. */
  take: string
  /** The answer written out. */
  finish: string
}

/** The nearest face, whichever way it faces. */
const PLAIN: SearchParts = {
  stride: 3,
  // i18n-ok: shader source
  begin: `var best = 3.4e38;
  var bestFace = ${NO_FACE}u;`,
  cut: 'best',
  admit: '',
  take: 'if (d < best) { best = d; bestFace = t; }',
  // i18n-ok: shader source
  finish: `if (full) { bestFace = ${NO_FACE}u; }
  faces[i] = bestFace;`,
}

/** The nearest face that faces the point's way, within a reach
 *  (NominalSurface.closestFacing), and what cannot be told from it: a point
 *  comes with the way it faces, three more floats. */
const FACING: SearchParts = {
  stride: 6,
  // i18n-ok: shader source
  begin: `let way = vec3f(points[at + 3u], points[at + 4u], points[at + 5u]);
  // The nearest and what cannot be told from it, kept as the nearest comes in.
  var best = params.reach2;
  var tied: array<u32, ${FACING_TIED}>;
  var tiedAt: array<f32, ${FACING_TIED}>;
  var ties = 0u;
  // The CPU is to say: a face on the facing limit itself among them, or more
  // than there is room for.
  var limitAt = 3.4e38;
  var crowdAt = 3.4e38;`,
  cut: 'tie(best)',
  // i18n-ok: shader source
  admit: `// A face with no area is taken to face +Z, as the CPU search takes it.
        let f = select(way.z, dot(normal, way), dot(normal, normal) > 0.5);
        if (f < params.loose) { continue; }`,
  // i18n-ok: shader source
  take: `if (d >= tie(best)) { continue; }
        if (f < params.strict) { limitAt = min(limitAt, d); continue; }
        best = min(best, d);
        var kept = 0u;
        for (var k = 0u; k < ties; k += 1u) {
          if (tiedAt[k] < tie(best)) { tied[kept] = tied[k]; tiedAt[kept] = tiedAt[k]; kept += 1u; }
        }
        ties = kept;
        if (ties < ${FACING_TIED}u) { tied[ties] = t; tiedAt[ties] = d; ties += 1u; } else { crowdAt = best; }`,
  // i18n-ok: shader source
  finish: `let unsure = full || limitAt < tie(best) || crowdAt < tie(best);
  for (var k = 0u; k < ${FACING_TIED}u; k += 1u) {
    faces[i * ${FACING_TIED}u + k] = select(select(${NO_FACE}u, tied[k], k < ties), ${NO_FACE}u, unsure);
  }
  if (!unsure && ties == 0u) { faces[i * ${FACING_TIED}u] = ${NONE_NEAR}u; }`,
}

/** The walk down the surface's tree, for either search. */
// i18n-ok, units-ok: shader source
const shader = (search: SearchParts) => /* wgsl */ `
struct Params { count: u32, loose: f32, strict: f32, reach2: f32, slack: f32, pad0: u32, pad1: u32, pad2: u32 }
@group(0) @binding(0) var<storage, read> nodes: array<u32>;
@group(0) @binding(1) var<storage, read> positions: array<f32>;
@group(0) @binding(2) var<storage, read> tris: array<u32>;
@group(0) @binding(3) var<storage, read> points: array<f32>;
@group(0) @binding(4) var<storage, read_write> faces: array<u32>;
@group(0) @binding(5) var<uniform> params: Params;
@group(0) @binding(6) var<storage, read> normals: array<f32>;

fn boxDist2(n: u32, p: vec3f) -> f32 {
  let lo = vec3f(bitcast<f32>(nodes[n]), bitcast<f32>(nodes[n + 1u]), bitcast<f32>(nodes[n + 2u]));
  let hi = vec3f(bitcast<f32>(nodes[n + 3u]), bitcast<f32>(nodes[n + 4u]), bitcast<f32>(nodes[n + 5u]));
  let d = max(max(lo - p, p - hi), vec3f(0.0));
  return dot(d, d);
}

fn vertex(i: u32) -> vec3f {
  return vec3f(positions[i * 3u], positions[i * 3u + 1u], positions[i * 3u + 2u]);
}

fn segDist2(p: vec3f, a: vec3f, b: vec3f) -> f32 {
  let ab = b - a;
  let ap = p - a;
  let l = dot(ab, ab);
  var t = 0.0;
  if (l > 0.0) { t = clamp(dot(ap, ab) / l, 0.0, 1.0); }
  let e = ap - ab * t;
  return dot(e, e);
}

// The squared distance to a triangle: to its plane where the point stands over
// it, else to the nearest of its edges. Its unit normal n comes worked out in
// doubles (NominalSurface.flatNormals). Worked out from the corners here, in
// single precision, a long thin triangle's leaned, and carried from a far
// corner to the point that was up to 0.03 mm: the wrong face won.
fn triDist2(p: vec3f, a: vec3f, b: vec3f, c: vec3f, n: vec3f) -> f32 {
  let ap = p - a; let bp = p - b; let cp = p - c;
  if (dot(n, n) > 0.5 && dot(cross(n, b - a), ap) >= 0.0 && dot(cross(n, c - b), bp) >= 0.0 && dot(cross(n, a - c), cp) >= 0.0) {
    // Off its nearest corner: the shorter the way, the finer it is known.
    let la = dot(ap, ap); let lb = dot(bp, bp); let lc = dot(cp, cp);
    let q = select(select(cp, bp, lb <= lc), ap, la <= lb && la <= lc);
    let h = dot(q, n);
    return h * h;
  }
  return min(segDist2(p, a, b), min(segDist2(p, b, c), segDist2(p, c, a)));
}

// As far, squared, as a face may lie and not be told from one at d.
fn tie(d: f32) -> f32 { let r = sqrt(d) + params.slack; return r * r; }

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  if (i >= params.count) { return; }
  let at = i * ${search.stride}u;
  let p = vec3f(points[at], points[at + 1u], points[at + 2u]);
  ${search.begin}
  var stack: array<u32, 64>;
  stack[0] = 0u;
  var sp = 1u;
  var full = false;
  loop {
    if (sp == 0u) { break; }
    sp -= 1u;
    let n = stack[sp];
    if (boxDist2(n, p) >= ${search.cut}) { continue; }
    let info = nodes[n + 7u];
    if ((info >> 16u) == 0xffffu) {
      let first = nodes[n + 6u];
      let end = first + (info & 0xffffu);
      for (var t = first; t < end; t += 1u) {
        let normal = vec3f(normals[t * 3u], normals[t * 3u + 1u], normals[t * 3u + 2u]);
        ${search.admit}
        let d = triDist2(p, vertex(tris[t * 3u]), vertex(tris[t * 3u + 1u]), vertex(tris[t * 3u + 2u]), normal);
        ${search.take}
      }
    } else {
      if (sp + 2u > 64u) { full = true; break; }
      let l = n + 8u;
      // Its right child's distance on, in nodes of eight words each.
      let r = n + nodes[n + 6u] * 8u;
      let dl = boxDist2(l, p);
      let dr = boxDist2(r, p);
      // The nearer child goes on top, to be opened first.
      if (dl < dr) {
        if (dr < ${search.cut}) { stack[sp] = r; sp += 1u; }
        if (dl < ${search.cut}) { stack[sp] = l; sp += 1u; }
      } else {
        if (dl < ${search.cut}) { stack[sp] = l; sp += 1u; }
        if (dr < ${search.cut}) { stack[sp] = r; sp += 1u; }
      }
    }
  }
  ${search.finish}
}
`

// The few WebGPU names used here, loosely: the DOM library this project
// builds against does not declare them.
type GPUDeviceLike = any

const STORAGE = 0x80, COPY_DST = 0x08, COPY_SRC = 0x04, UNIFORM = 0x40, MAP_READ = 0x01

/** The device, or why there is none: said with the map, so a run's log tells
 *  which search ran (see nearestFacesOnCard). */
type DeviceOr = { device: GPUDeviceLike; adapter: string } | { device: null; why: string }

let device: Promise<DeviceOr> | null = null
/** The two searches, compiled when first asked for. */
let pipelines: { plain?: any; facing?: any } = {}

function deviceOf(): Promise<DeviceOr> {
  if (device) return device
  device = (async (): Promise<DeviceOr> => {
    const gpu = (globalThis.navigator as any)?.gpu
    if (!gpu) return { device: null, why: 'this browser has no WebGPU' } // i18n-ok: an agent reads it
    const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance' })
    if (!adapter) return { device: null, why: 'the browser offered no WebGPU adapter' } // i18n-ok: an agent reads it
    if (adapter.info?.isFallbackAdapter) return { device: null, why: 'the only WebGPU adapter is the software fallback' } // i18n-ok: an agent reads it
    const name = [adapter.info?.vendor, adapter.info?.architecture].filter(Boolean).join(' ') || 'the graphics card' // i18n-ok: an agent reads it
    const d = await adapter.requestDevice({
      requiredLimits: {
        maxStorageBufferBindingSize: adapter.limits.maxStorageBufferBindingSize,
        maxBufferSize: adapter.limits.maxBufferSize,
      },
    })
    d.lost.then(() => {
      device = null
      pipelines = {}
      held = []
    })
    return { device: d, adapter: name }
  })().catch((e): DeviceOr => ({ device: null, why: `the graphics card could not be set up (${messageOf(e)})` })) // i18n-ok: an agent reads it
  return device
}

async function pipelineOf(d: GPUDeviceLike, which: 'plain' | 'facing'): Promise<any> {
  pipelines[which] ??= await d.createComputePipelineAsync({
    layout: 'auto',
    compute: { module: d.createShaderModule({ code: shader(which === 'facing' ? FACING : PLAIN) }), entryPoint: 'main' },
  })
  return pipelines[which]
}

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 160)

/** The surfaces uploaded, kept for the next map against the same one: two,
 *  so the map on the scan (the reference searched) and the map on the
 *  reference (the scan searched) do not send each other's out again. The
 *  last used is first. */
let held: { surface: NominalSurface; buffers: any[] }[] = []
const HELD = 2

function upload(d: GPUDeviceLike, data: ArrayBufferView): any {
  const size = Math.max(16, Math.ceil(data.byteLength / 4) * 4)
  const buffer = d.createBuffer({ size, usage: STORAGE | COPY_DST })
  d.queue.writeBuffer(buffer, 0, data.buffer, data.byteOffset, data.byteLength)
  return buffer
}

function referenceBuffers(d: GPUDeviceLike, surface: NominalSurface): any[] | null {
  const at = held.findIndex((h) => h.surface === surface)
  if (at >= 0) {
    const [h] = held.splice(at, 1)
    held.unshift(h)
    return h.buffers
  }
  const tree = surface.flatTree()
  if (!tree) return null
  const max = Math.min(d.limits.maxStorageBufferBindingSize, d.limits.maxBufferSize)
  if (Math.max(tree.byteLength, surface.positions.byteLength, surface.index.byteLength) > max) return null
  while (held.length >= HELD) for (const b of held.pop()!.buffers) b.destroy()
  held.unshift({ surface, buffers: [upload(d, tree), upload(d, surface.positions), upload(d, surface.index), upload(d, surface.flatNormals())] })
  return held[0].buffers
}

/** The search on the card: its faces and the adapter it ran on, or why it did
 *  not run there, for the caller to search on the CPU and say so. */
export type CardSearch = { faces: Int32Array; adapter: string } | { faces: null; why: string }

/**
 * The nearest reference face for every scan vertex, -1 where the shader could
 * not say, found on the GPU; null when there is no GPU to ask or it failed,
 * for the caller to search on the CPU instead.
 */
export async function gpuNearestFaces(
  surface: NominalSurface,
  scanPositions: Float32Array,
  transform: Rigid,
  onProgress?: (fraction: number) => void,
): Promise<Int32Array | null> {
  return (await nearestFacesOnCard(surface, scanPositions, transform, onProgress)).faces
}

/** gpuNearestFaces, with the adapter it ran on or why it did not. The points
 *  need not be a scan's, nor the surface a reference: the map on the
 *  reference searches the scan for the reference's readings, and `searched`
 *  names the surface in the why. */
export async function nearestFacesOnCard(
  surface: NominalSurface,
  scanPositions: Float32Array,
  transform: Rigid,
  onProgress?: (fraction: number) => void,
  searched = 'the reference', // i18n-ok: an agent reads it
): Promise<CardSearch> {
  const p = new Float64Array(3)
  return search(surface, 'plain', scanPositions.length / 3, 3, (local, start, count) => {
    // Into the reference's frame here, where the transform is in doubles.
    for (let i = 0; i < count; i++) {
      const v = (start + i) * 3
      rigidApply(transform, scanPositions[v], scanPositions[v + 1], scanPositions[v + 2], p)
      local[i * 3] = p[0]; local[i * 3 + 1] = p[1]; local[i * 3 + 2] = p[2]
    }
  }, [0, 0, 0, 0], onProgress, searched)
}

/**
 * For each point the nearest face within `reach` whose normal lies at least
 * `minDot` along the point's own direction, as NominalSurface.closestFacing
 * finds it, and those no further off that single precision can tell:
 * FACING_TIED faces a point, -1 past the last. The first is NO_FACING_FACE
 * where no face faces its way, -1 where the card could not say. `rays` holds
 * six floats a point, in the surface's frame: where it is and the way it faces.
 */
export async function facingFacesOnCard(
  surface: NominalSurface,
  rays: Float32Array,
  minDot: number,
  reach: number,
  searched = 'the reference', // i18n-ok: an agent reads it
): Promise<CardSearch> {
  let size = reach
  for (let k = 0; k < 3; k++) size = Math.max(size, reach + Math.abs(surface.bboxMin[k]), reach + Math.abs(surface.bboxMax[k]))
  // A face just past the reach is let in here: its distance is held to the
  // reach in doubles by the caller.
  const limits: Limits = [minDot - FACING_CLOSE, minDot + FACING_CLOSE, reach * reach, size * TIE_SHARE]
  return search(surface, 'facing', rays.length / 6, 6, (local, start, count) => local.set(rays.subarray(start * 6, (start + count) * 6)), limits, undefined, searched)
}

/** The uniform's floats after the count: loose, strict, reach2, slack. */
type Limits = [number, number, number, number]

async function search(
  surface: NominalSurface,
  which: 'plain' | 'facing',
  n: number,
  stride: number,
  fill: (local: Float32Array, start: number, count: number) => void,
  limits: Limits,
  onProgress: ((fraction: number) => void) | undefined,
  searched: string,
): Promise<CardSearch> {
  const got = await deviceOf()
  if ('why' in got) return { faces: null, why: got.why }
  const d = got.device
  const adapter = got.adapter
  try {
    if (!surface.flatTree()) return { faces: null, why: `${searched}’s search tree is built in more than one piece` } // i18n-ok: an agent reads it
    const reference = referenceBuffers(d, surface)
    if (!reference) return { faces: null, why: `${searched} is larger than the graphics card’s buffers allow` } // i18n-ok: an agent reads it
    const pipeline = await pipelineOf(d, which)
    const each = which === 'facing' ? FACING_TIED : 1
    const faces = new Int32Array(n * each)
    const span = Math.min(CHUNK, n)
    const points = d.createBuffer({ size: span * stride * 4, usage: STORAGE | COPY_DST })
    const out = d.createBuffer({ size: span * each * 4, usage: STORAGE | COPY_SRC })
    const readback = d.createBuffer({ size: span * each * 4, usage: MAP_READ | COPY_DST })
    const params = d.createBuffer({ size: 32, usage: UNIFORM | COPY_DST })
    const bind = d.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [...reference.slice(0, 3), points, out, params, reference[3]].map((buffer, binding) => ({ binding, resource: { buffer } })),
    })
    const local = new Float32Array(span * stride)
    // A facing search that finds nothing opens every face within reach, so
    // how many points one dispatch may take is found as it goes.
    let piece = which === 'facing' ? Math.min(span, FACING_CHUNK) : span
    try {
      for (let start = 0; start < n; ) {
        const count = Math.min(piece, n - start)
        fill(local, start, count)
        d.queue.writeBuffer(points, 0, local.buffer, 0, count * stride * 4)
        const uniform = new ArrayBuffer(32)
        new Uint32Array(uniform)[0] = count
        new Float32Array(uniform).set(limits, 1)
        d.queue.writeBuffer(params, 0, uniform)
        d.pushErrorScope('validation')
        const encoder = d.createCommandEncoder()
        const pass = encoder.beginComputePass()
        pass.setPipeline(pipeline)
        pass.setBindGroup(0, bind)
        pass.dispatchWorkgroups(Math.ceil(count / 64))
        pass.end()
        encoder.copyBufferToBuffer(out, 0, readback, 0, count * each * 4)
        const began = performance.now()
        d.queue.submit([encoder.finish()])
        const error = await d.popErrorScope()
        if (error) return { faces: null, why: `the graphics card refused the search (${messageOf(error.message ?? error)})` } // i18n-ok: an agent reads it
        await readback.mapAsync(MAP_READ, 0, count * each * 4)
        const took = performance.now() - began
        const got = new Uint32Array(readback.getMappedRange(0, count * each * 4))
        for (let i = 0; i < count * each; i++) faces[start * each + i] = got[i] === NO_FACE ? -1 : got[i] === NONE_NEAR ? NO_FACING_FACE : got[i]
        readback.unmap()
        start += count
        if (which === 'facing') {
          if (took < PIECE_MS / 2) piece = Math.min(span, piece * 2)
          else if (took > PIECE_MS * 2) piece = Math.max(256, piece >> 1)
        }
        onProgress?.(start / n)
      }
    } finally {
      for (const b of [points, out, readback, params]) b.destroy()
    }
    return { faces, adapter }
  } catch (e) {
    return { faces: null, why: `the search on the graphics card failed (${messageOf(e)})` } // i18n-ok: an agent reads it
  }
}
