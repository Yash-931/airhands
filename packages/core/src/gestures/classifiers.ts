import { LM, type Hand, type Landmark } from '../types'

/** Returns a confidence in [0,1] that the hand is performing a gesture. */
export type Classifier = (hand: Hand) => number

const clamp01 = (v: number) => Math.min(1, Math.max(0, v))
const dist = (a: Landmark, b: Landmark) => Math.hypot(a.x - b.x, a.y - b.y, (a.z - b.z) * 0.5)

/** Hand scale (wrist to middle knuckle) so thresholds don't depend on distance from camera. */
export const handSize = (h: Hand) => dist(h.landmarks[LM.WRIST]!, h.landmarks[LM.MIDDLE_MCP]!)

type Finger = 'index' | 'middle' | 'ring' | 'pinky'
const FINGER: Record<Finger, { mcp: number; tip: number }> = {
  index: { mcp: LM.INDEX_MCP, tip: LM.INDEX_TIP },
  middle: { mcp: LM.MIDDLE_MCP, tip: LM.MIDDLE_TIP },
  ring: { mcp: LM.RING_MCP, tip: LM.RING_TIP },
  pinky: { mcp: LM.PINKY_MCP, tip: LM.PINKY_TIP },
}

/** How far the fingertip is from the wrist relative to its knuckle. ~0.8 curled, ~1.7 extended. */
function reach(h: Hand, f: Finger): number {
  const w = h.landmarks[LM.WRIST]!
  const { mcp, tip } = FINGER[f]
  return dist(h.landmarks[tip]!, w) / Math.max(dist(h.landmarks[mcp]!, w), 1e-6)
}

export const extension = (h: Hand, f: Finger) => clamp01((reach(h, f) - 1.1) / 0.5)
export const curl = (h: Hand, f: Finger) => clamp01((1.3 - reach(h, f)) / 0.4)

const FINGERS: Finger[] = ['index', 'middle', 'ring', 'pinky']

export const fist: Classifier = (h) => Math.min(...FINGERS.map((f) => curl(h, f)))

export const open: Classifier = (h) => Math.min(...FINGERS.map((f) => extension(h, f)))

export const point: Classifier = (h) =>
  Math.min(extension(h, 'index'), curl(h, 'middle'), curl(h, 'ring'), curl(h, 'pinky'))

/**
 * Thumb tip meets index tip. Suppressed when the hand is a fist, since a closed fist
 * also brings the thumb next to the index finger.
 */
export const pinch: Classifier = (h) => {
  const gap = dist(h.landmarks[LM.THUMB_TIP]!, h.landmarks[LM.INDEX_TIP]!) / Math.max(handSize(h), 1e-6)
  const closeness = 1 - clamp01((gap - 0.2) / 0.6)
  return closeness * (1 - fist(h))
}
