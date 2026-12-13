// SPDX-License-Identifier: AGPL-3.0-only
// The radix-2 transform against the discrete Fourier transform summed by
// its definition, one and two dimensions, and a forward then inverse
// returning the input.

import { describe, expect, it } from 'vitest'
import { fft, fft2d, nextPow2, pad2d } from '../core/fft'
import { rng } from './tileFields'

function dft(re: number[], im: number[]): [number[], number[]] {
  const n = re.length
  const or: number[] = []
  const oi: number[] = []
  for (let k = 0; k < n; k++) {
    let sr = 0
    let si = 0
    for (let j = 0; j < n; j++) {
      const a = (-2 * Math.PI * j * k) / n
      sr += re[j] * Math.cos(a) - im[j] * Math.sin(a)
      si += re[j] * Math.sin(a) + im[j] * Math.cos(a)
    }
    or.push(sr)
    oi.push(si)
  }
  return [or, oi]
}

describe('fft', () => {
  it('matches the transform by its definition and inverts', () => {
    const u = rng(7)
    for (const n of [1, 2, 8, 64]) {
      const re = Array.from({ length: n }, () => u() - 0.5)
      const im = Array.from({ length: n }, () => u() - 0.5)
      const [er, ei] = dft(re, im)
      const r = Float64Array.from(re)
      const i = Float64Array.from(im)
      fft(r, i)
      for (let k = 0; k < n; k++) {
        expect(r[k]).toBeCloseTo(er[k], 10)
        expect(i[k]).toBeCloseTo(ei[k], 10)
      }
      fft(r, i, true)
      for (let k = 0; k < n; k++) {
        expect(r[k]).toBeCloseTo(re[k], 12)
        expect(i[k]).toBeCloseTo(im[k], 12)
      }
    }
  })

  it('refuses a length that is not a power of two', () => {
    expect(() => fft(new Float64Array(6), new Float64Array(6))).toThrow()
  })

  it('transforms a grid as rows then columns', () => {
    const u = rng(11)
    const cols = 8
    const rows = 4
    const re = Float64Array.from({ length: cols * rows }, () => u() - 0.5)
    const im = new Float64Array(cols * rows)
    const r = re.slice()
    const i = im.slice()
    fft2d(r, i, cols, rows)
    for (let ky = 0; ky < rows; ky++) {
      for (let kx = 0; kx < cols; kx++) {
        let sr = 0
        let si = 0
        for (let y = 0; y < rows; y++) {
          for (let x = 0; x < cols; x++) {
            const a = -2 * Math.PI * ((kx * x) / cols + (ky * y) / rows)
            sr += re[y * cols + x] * Math.cos(a)
            si += re[y * cols + x] * Math.sin(a)
          }
        }
        expect(r[ky * cols + kx]).toBeCloseTo(sr, 10)
        expect(i[ky * cols + kx]).toBeCloseTo(si, 10)
      }
    }
    fft2d(r, i, cols, rows, true)
    for (let k = 0; k < re.length; k++) expect(r[k]).toBeCloseTo(re[k], 12)
  })

  it('pads to powers of two', () => {
    expect(nextPow2(1)).toBe(1)
    expect(nextPow2(5)).toBe(8)
    expect(nextPow2(64)).toBe(64)
    const p = pad2d([1, 2, 3, 4, 5, 6], 3, 2, 4, 2)
    expect(Array.from(p)).toEqual([1, 2, 3, 0, 4, 5, 6, 0])
  })
})
