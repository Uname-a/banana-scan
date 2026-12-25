// SPDX-License-Identifier: AGPL-3.0-only
// The coordinate systems a command may name: those made with
// align.system.add, and the scanner's own frame, which every scan has.

import { identityRigid } from '../core/deviation/rigid'
import { type CoordinateSystem, posedDir, posedPoint, poseOf, SCANNER_SYSTEM } from '../core/systems'
import { useStore } from '../state/store'
import { str } from './schema'
import { CommandError } from './types'

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

/** What a command takes a system as. */
export const systemIn = (what: string) => str(`${what} — a coordinate system by name (align.system.add), or "${SCANNER_SYSTEM}": the frame the scan was delivered in.`, { minLength: 1 })

/** A system by its name, any case, or a refusal naming those there are. */
export function systemNamed(name: string): CoordinateSystem {
  const s = useStore.getState()
  const found = s.systems.find((x) => same(x.name, name))
  if (found) return found
  if (same(name, SCANNER_SYSTEM)) return { name: SCANNER_SYSTEM, pose: poseOf(s.appliedAlignment ?? identityRigid()) }
  throw new CommandError('not_found', `There is no coordinate system “${name}”: there ${s.systems.length === 0 ? 'is' : 'are'} ${[...s.systems.map((x) => x.name), SCANNER_SYSTEM].join(', ')}. align.system.add makes one.`)
}

/** Whether a name is one already, or the scanner's. */
export const systemTaken = (name: string): boolean => same(name, SCANNER_SYSTEM) || useStore.getState().systems.some((x) => same(x.name, name))

const six = (v: number) => {
  const r = Math.round(v * 1e6) / 1e6
  return r === 0 ? 0 : r
}

/** A system as an answer gives it: where its zero lies on the part and
 *  which way its axes run there. */
export const describeSystem = (s: CoordinateSystem) => ({
  name: s.name,
  origin: posedPoint(s.pose, [0, 0, 0]).map(six),
  x: posedDir(s.pose, [1, 0, 0]).map(six),
  y: posedDir(s.pose, [0, 1, 0]).map(six),
  z: posedDir(s.pose, [0, 0, 1]).map(six),
})
