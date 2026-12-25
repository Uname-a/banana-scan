// SPDX-License-Identifier: AGPL-3.0-only
// The deviation from the reference part kept through a move of the scan. An
// alignment baked into the scan's vertices leaves the fit onto the reference
// behind, and the map read under it — but the pose the scan has on the
// reference is the same one when the fit takes the move back first, and every
// reading of the map with it. Fitting the scan onto the reference beside the
// part (app/besideWorkspace) keeps the part's own comparison so: the same
// numbers, not measured again.

import type { AlignResult } from '../core/deviation/align'
import { writeDirection } from '../core/deviation/deflection'
import { rigidApply, rigidCompose, rigidInvert, rigidRotate, type Rigid } from '../core/deviation/rigid'
import type { Vec3 } from '../core/types'
import type { ScanMaps } from '../plugins/api'
import { useDeviation } from '../state/deviationStore'

/** Carry the comparison along as the scan is moved by `m`: the fits take the
 *  move back, the pins and the picked points go with the scan, and the
 *  directions the maps were read along (`fieldDirections`) turn with it. */
export function keepComparison(m: Rigid, maps: ScanMaps, fieldDirections: WeakMap<Float32Array, Int8Array>): void {
  const back = rigidInvert(m)
  const out = new Float64Array(3)
  const at = (p: Vec3): Vec3 => {
    rigidApply(m, p[0], p[1], p[2], out)
    return [out[0], out[1], out[2]]
  }
  const fit = (a: AlignResult): AlignResult => ({ ...a, transform: rigidCompose(a.transform, back) })
  useDeviation.setState((d) => {
    const align = d.align && fit(d.align)
    return {
      align,
      globalAlign: d.globalAlign === d.align ? align : d.globalAlign && fit(d.globalAlign),
      pairs: d.pairs.map((p) => ({ ...p, scan: at(p.scan) })),
      pendingScan: d.pendingScan && at(d.pendingScan),
      probes: d.probes.map((p) => ({ ...p, point: at(p.point) })),
    }
  })
  for (const values of [maps.deviation.current, maps.elementField.current]) {
    const directions = values && fieldDirections.get(values)
    if (!directions) continue
    const turned = new Int8Array(directions.length)
    for (let i = 0; i < directions.length; i += 3) {
      rigidRotate(m, directions[i], directions[i + 1], directions[i + 2], out)
      writeDirection(turned, i / 3, out[0], out[1], out[2])
    }
    fieldDirections.set(values, turned)
  }
}
