import { describe, expect, it } from 'vitest'
import { fist, open, pinch, point } from '../src/gestures/classifiers'
import { makeHand, type Pose } from '../src/testing'

const all = { pinch, fist, open, point }
const poses: Pose[] = ['open', 'fist', 'pinch', 'point']

describe('classifiers', () => {
  for (const pose of poses) {
    it(`recognizes ${pose} and rejects the others`, () => {
      const hand = makeHand(pose)
      for (const [name, classify] of Object.entries(all)) {
        const v = classify(hand)
        if (name === pose) expect(v, `${name} on ${pose}`).toBeGreaterThan(0.8)
        else expect(v, `${name} on ${pose}`).toBeLessThan(0.45)
      }
    })
  }

  it('is invariant to hand scale (distance from camera)', () => {
    for (const pose of poses) {
      const near = makeHand(pose, { scale: 1.6 })
      const far = makeHand(pose, { scale: 0.5 })
      expect(all[pose](near)).toBeCloseTo(all[pose](far), 5)
    }
  })

  it('is invariant to hand position', () => {
    const a = makeHand('pinch')
    const b = makeHand('pinch', { dx: 0.2, dy: -0.3 })
    expect(pinch(a)).toBeCloseTo(pinch(b), 5)
  })
})
