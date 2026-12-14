import type { Frame, Hand, Handedness, Landmark } from '../types'

export interface OneEuroOptions {
  /** Lower = smoother at rest (less jitter) but more lag. */
  minCutoff?: number
  /** Higher = less lag during fast movement. */
  beta?: number
  /** Cutoff for the derivative estimate. */
  dCutoff?: number
}

const alphaFor = (cutoff: number, dt: number) => {
  const tau = 1 / (2 * Math.PI * cutoff)
  return 1 / (1 + tau / dt)
}

/** One Euro filter (Casiez et al. 2012): adaptive low-pass that trades jitter vs lag by speed. */
export class OneEuroFilter {
  private minCutoff: number
  private beta: number
  private dCutoff: number
  private xPrev: number | null = null
  private dxPrev = 0
  private tPrev = 0

  constructor({ minCutoff = 1.2, beta = 12, dCutoff = 1 }: OneEuroOptions = {}) {
    this.minCutoff = minCutoff
    this.beta = beta
    this.dCutoff = dCutoff
  }

  /** @param t time in seconds */
  filter(x: number, t: number): number {
    if (this.xPrev === null) {
      this.xPrev = x
      this.tPrev = t
      return x
    }
    const dt = Math.max(t - this.tPrev, 1e-4)
    const dx = (x - this.xPrev) / dt
    const dxHat = this.dxPrev + alphaFor(this.dCutoff, dt) * (dx - this.dxPrev)
    const cutoff = this.minCutoff + this.beta * Math.abs(dxHat)
    const xHat = this.xPrev + alphaFor(cutoff, dt) * (x - this.xPrev)
    this.xPrev = xHat
    this.dxPrev = dxHat
    this.tPrev = t
    return xHat
  }

  reset(): void {
    this.xPrev = null
    this.dxPrev = 0
  }
}

/** Smooths every landmark of every tracked hand, keyed by handedness. */
export class HandSmoother {
  private filters = new Map<Handedness, OneEuroFilter[]>()

  constructor(private options: OneEuroOptions = {}) {}

  smooth(frame: Frame): Frame {
    const t = frame.timestamp / 1000
    const seen = new Set<Handedness>()
    const hands = frame.hands.map((hand): Hand => {
      seen.add(hand.handedness)
      let fs = this.filters.get(hand.handedness)
      if (!fs) {
        fs = Array.from({ length: hand.landmarks.length * 3 }, () => new OneEuroFilter(this.options))
        this.filters.set(hand.handedness, fs)
      }
      const f = fs
      const landmarks = hand.landmarks.map(
        (lm, i): Landmark => ({
          x: f[i * 3]!.filter(lm.x, t),
          y: f[i * 3 + 1]!.filter(lm.y, t),
          z: f[i * 3 + 2]!.filter(lm.z, t),
        }),
      )
      return { ...hand, landmarks }
    })
    // A hand that left the frame restarts from its raw position when it returns.
    for (const key of this.filters.keys()) if (!seen.has(key)) this.filters.delete(key)
    return { ...frame, hands }
  }

  reset(): void {
    this.filters.clear()
  }
}
