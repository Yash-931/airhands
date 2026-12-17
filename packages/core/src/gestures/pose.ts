import { LM, type Hand } from '../types'
import type { Classifier } from './classifiers'

/**
 * Pose matching for custom gestures recorded by example.
 *
 * A pose is the hand's shape: the 20 landmarks after the wrist, expressed relative to the wrist,
 * in units of hand size (wrist to middle knuckle), so it does not depend on where the hand is or
 * how far from the camera. By default it is also turned so the palm points "up", so tilting the
 * hand does not matter; left hands are mirrored so a pose recorded with one hand matches the other.
 */

export interface PoseOptions {
  /**
   * `'aligned'` (default): the hand is turned so its palm axis points up, so tilting does not
   * matter. `'fixed'`: keep the hand's orientation in the image (for "thumb up" vs "thumb down").
   */
  orientation?: 'aligned' | 'fixed'
  /** Width / height of the camera image the landmarks are normalized to. Default 4/3. */
  aspect?: number
}

/** A recorded pose, plain data: `JSON.stringify` it to save, `fromTemplate` to use it. */
export interface PoseTemplate {
  version: 1
  name: string
  orientation: 'aligned' | 'fixed'
  aspect: number
  /** Recorded poses (each 60 numbers). A hand matches if it is close to any of them. */
  samples: number[][]
  /** Poses that must NOT match (recorded as "not this"). A hand closer to one of these than to the samples scores 0. */
  negatives: number[][]
  /** Distance up to which the match is perfect (1). Measured from how much the samples vary. */
  near: number
  /** Distance at which the match is 0. */
  far: number
}

const POINTS = 20
export const POSE_SIZE = POINTS * 3
const Z = 0.5 // depth is noisier than x/y; count it half

/** The hand's pose as 60 numbers (see above). */
export function extractPose(hand: Hand, { orientation = 'aligned', aspect = 4 / 3 }: PoseOptions = {}): number[] {
  const mirror = hand.handedness === 'Left' ? -1 : 1
  const p = hand.landmarks.map((l) => [l.x * aspect * mirror, l.y, l.z * aspect * Z] as const)
  const w = p[LM.WRIST]!
  const m = p[LM.MIDDLE_MCP]!
  const size = Math.max(Math.hypot(m[0] - w[0], m[1] - w[1], m[2] - w[2]), 1e-6)

  // Turn the hand in the image plane so wrist -> middle knuckle points up (-y).
  let cos = 1
  let sin = 0
  if (orientation === 'aligned') {
    const dx = m[0] - w[0]
    const dy = m[1] - w[1]
    const len = Math.max(Math.hypot(dx, dy), 1e-6)
    // Rotation taking (dx,dy) to (0,-1).
    cos = -dy / len
    sin = -dx / len
  }

  const out = new Array<number>(POSE_SIZE)
  for (let i = 1; i <= POINTS; i++) {
    const x = (p[i]![0] - w[0]) / size
    const y = (p[i]![1] - w[1]) / size
    out[(i - 1) * 3] = x * cos - y * sin
    out[(i - 1) * 3 + 1] = x * sin + y * cos
    out[(i - 1) * 3 + 2] = (p[i]![2] - w[2]) / size
  }
  return out
}

/** How different two poses are: the typical distance between matching landmarks, in hand sizes. 0 = identical. */
export function poseDistance(a: readonly number[], b: readonly number[]): number {
  let sum = 0
  for (let i = 0; i < POSE_SIZE; i += 3) {
    const dx = a[i]! - b[i]!
    const dy = a[i + 1]! - b[i + 1]!
    const dz = a[i + 2]! - b[i + 2]!
    sum += dx * dx + dy * dy + dz * dz
  }
  return Math.sqrt(sum / POINTS)
}

const nearest = (pose: readonly number[], set: readonly (readonly number[])[]) => {
  let best = Infinity
  for (const s of set) best = Math.min(best, poseDistance(pose, s))
  return best
}

const MIN_NEAR = 0.07
const FAR_FACTOR = 3

export interface BuildOptions extends PoseOptions {
  /** Looser (>1) or stricter (<1) matching. Default 1. */
  tolerance?: number
}

/**
 * Turn recorded poses into a template. How strict matching is comes from how much your samples
 * vary: wobble a little while recording and the gesture tolerates a little wobble.
 */
export function buildTemplate(name: string, samples: number[][], negatives: number[][] = [], options: BuildOptions = {}): PoseTemplate {
  if (samples.length === 0) throw new Error('buildTemplate needs at least one sample')
  const centroid = new Array<number>(POSE_SIZE).fill(0)
  for (const s of samples) for (let i = 0; i < POSE_SIZE; i++) centroid[i]! += s[i]! / samples.length
  const spread = samples.map((s) => poseDistance(s, centroid)).sort((a, b) => a - b)
  const p90 = spread[Math.min(spread.length - 1, Math.floor(spread.length * 0.9))]!
  const near = Math.max(p90 * 1.25, MIN_NEAR) * (options.tolerance ?? 1)
  return {
    version: 1,
    name,
    orientation: options.orientation ?? 'aligned',
    aspect: options.aspect ?? 4 / 3,
    samples,
    negatives,
    near,
    far: near * FAR_FACTOR,
  }
}

/**
 * A classifier (0..1 confidence) for a recorded gesture. Use it like any other:
 *
 *     kit.gesture('peace', fromTemplate(template))
 *     kit.on('peace:start', () => ...)
 */
export function fromTemplate(template: PoseTemplate): Classifier {
  if (template?.version !== 1 || !Array.isArray(template.samples) || template.samples.length === 0) {
    throw new Error('not a airhands pose template (version 1 expected)')
  }
  const { samples, negatives = [], near, far, orientation, aspect } = template
  return (hand) => {
    const pose = extractPose(hand, { orientation, aspect })
    const d = nearest(pose, samples)
    if (d >= far) return 0
    if (negatives.length > 0 && nearest(pose, negatives) <= d) return 0
    return d <= near ? 1 : 1 - (d - near) / (far - near)
  }
}

/**
 * How far apart two templates are, relative to how tolerant they are: below 1 they overlap (the
 * same hand can match both). Use it to warn when a new gesture is too close to an existing one.
 */
export function templateSeparation(a: PoseTemplate, b: PoseTemplate): number {
  let best = Infinity
  for (const x of a.samples) for (const y of b.samples) best = Math.min(best, poseDistance(x, y))
  return best / Math.max(Math.min(a.near, b.near), 1e-6)
}
