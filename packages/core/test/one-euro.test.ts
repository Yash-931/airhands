import { describe, expect, it } from 'vitest'
import { HandSmoother, OneEuroFilter } from '../src/filter/one-euro'
import { makeFrame, makeHand } from '../src/testing'

// Deterministic pseudo-noise so tests don't flake.
const noise = (i: number) => Math.sin(i * 12.9898) * 0.5

const variance = (xs: number[]) => {
  const m = xs.reduce((a, b) => a + b, 0) / xs.length
  return xs.reduce((a, b) => a + (b - m) ** 2, 0) / xs.length
}

describe('OneEuroFilter', () => {
  it('passes the first sample through unchanged', () => {
    expect(new OneEuroFilter().filter(0.42, 0)).toBe(0.42)
  })

  it('holds a constant signal exactly', () => {
    const f = new OneEuroFilter()
    for (let i = 0; i < 50; i++) expect(f.filter(0.7, i / 30)).toBeCloseTo(0.7, 10)
  })

  it('reduces jitter on a stationary noisy signal', () => {
    const f = new OneEuroFilter()
    const raw: number[] = []
    const out: number[] = []
    for (let i = 0; i < 200; i++) {
      const x = 0.5 + noise(i) * 0.01
      raw.push(x)
      out.push(f.filter(x, i / 30))
    }
    expect(variance(out.slice(20))).toBeLessThan(variance(raw.slice(20)) * 0.5)
  })

  it('follows a fast step quickly (low lag when moving)', () => {
    const f = new OneEuroFilter()
    for (let i = 0; i < 30; i++) f.filter(0, i / 30)
    let y = 0
    for (let i = 30; i < 40; i++) y = f.filter(1, i / 30)
    expect(y).toBeGreaterThan(0.9)
  })
})

describe('HandSmoother', () => {
  it('smooths landmarks per hand without mutating input', () => {
    const s = new HandSmoother()
    const a = makeHand('open')
    const jittered = makeHand('open', { dx: 0.02 })
    s.smooth(makeFrame(0, a))
    const out = s.smooth(makeFrame(33, jittered))
    expect(out.hands[0]!.landmarks[0]!.x).toBeLessThan(jittered.landmarks[0]!.x)
    expect(out.hands[0]!.landmarks[0]!.x).toBeGreaterThan(a.landmarks[0]!.x)
    expect(jittered.landmarks[0]!.x).toBeCloseTo(0.52, 10)
  })

  it('tracks left and right hands independently', () => {
    const s = new HandSmoother()
    const out = s.smooth(makeFrame(0, makeHand('open', { handedness: 'Left' }), makeHand('fist', { handedness: 'Right' })))
    expect(out.hands).toHaveLength(2)
  })
})
