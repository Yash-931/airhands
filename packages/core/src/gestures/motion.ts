import type { Handedness } from '../types'

/**
 * Motion gestures: a hand moving along a path (a wave, a circle, a check mark), recorded by example.
 *
 * A *stroke* is one burst of movement: it starts when the hand speeds up and ends when it stays
 * still for a moment. Its path is resampled to 32 points, centered and scaled to unit size, so
 * the match ignores where it happened and how big or fast it was; the direction of travel
 * still matters (a swipe left is not a swipe right).
 */

export interface PathPoint {
  /** Image x times the image aspect, so x and y are in the same units (image heights). */
  x: number
  y: number
  /** Milliseconds. */
  t: number
}

export interface Stroke {
  points: PathPoint[]
  /** Milliseconds. */
  duration: number
  /** Path length in image heights. */
  length: number
}

export interface StrokeOptions {
  /** Speed (image heights per second) above which a stroke starts. Default 0.5. */
  startSpeed?: number
  /** Speed below which the hand counts as still. Default 0.25. */
  stopSpeed?: number
  /** How long the hand must stay still to end a stroke (ms). Default 140. */
  quietMs?: number
  /** Ignore strokes shorter than this (image heights). Default 0.2. */
  minLength?: number
  /** Ignore strokes shorter than this (ms). Default 120. */
  minDurationMs?: number
  /** Ignore strokes longer than this (ms). Default 3500. */
  maxDurationMs?: number
}

export const pathLength = (pts: readonly { x: number; y: number }[]): number => {
  let sum = 0
  for (let i = 1; i < pts.length; i++) sum += Math.hypot(pts[i]!.x - pts[i - 1]!.x, pts[i]!.y - pts[i - 1]!.y)
  return sum
}

const SHAPE_POINTS = 32
export const SHAPE_SIZE = SHAPE_POINTS * 2

/** Evenly spaced points along a path (the classic $1 recognizer resampling). */
function resample(pts: readonly { x: number; y: number }[], n: number): [number, number][] {
  const src = pts.map((p) => ({ x: p.x, y: p.y }))
  const step = pathLength(src) / (n - 1)
  const out: [number, number][] = [[src[0]!.x, src[0]!.y]]
  if (step <= 0) {
    while (out.length < n) out.push([src[0]!.x, src[0]!.y])
    return out
  }
  let acc = 0
  for (let i = 1; i < src.length; i++) {
    const d = Math.hypot(src[i]!.x - src[i - 1]!.x, src[i]!.y - src[i - 1]!.y)
    if (acc + d >= step && d > 0) {
      const f = (step - acc) / d
      const q = { x: src[i - 1]!.x + (src[i]!.x - src[i - 1]!.x) * f, y: src[i - 1]!.y + (src[i]!.y - src[i - 1]!.y) * f }
      out.push([q.x, q.y])
      src.splice(i, 0, q) // continue from the new point
      acc = 0
    } else acc += d
  }
  while (out.length < n) out.push([src[src.length - 1]!.x, src[src.length - 1]!.y])
  return out.slice(0, n)
}

/** The shape of a path as 64 numbers: resampled, centered on its middle, scaled so its longer side is 1. */
export function motionShape(points: readonly { x: number; y: number }[]): number[] {
  if (points.length < 2) throw new Error('a motion needs at least two points')
  const r = resample(points, SHAPE_POINTS)
  let cx = 0
  let cy = 0
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  for (const [x, y] of r) {
    cx += x / SHAPE_POINTS
    cy += y / SHAPE_POINTS
    minX = Math.min(minX, x)
    maxX = Math.max(maxX, x)
    minY = Math.min(minY, y)
    maxY = Math.max(maxY, y)
  }
  const size = Math.max(maxX - minX, maxY - minY, 1e-6)
  return r.flatMap(([x, y]) => [(x - cx) / size, (y - cy) / size])
}

/** How different two shapes are: the mean distance between matching points (the longer side is 1). */
export function shapeDistance(a: readonly number[], b: readonly number[]): number {
  let sum = 0
  for (let i = 0; i < SHAPE_SIZE; i += 2) sum += Math.hypot(a[i]! - b[i]!, a[i + 1]! - b[i + 1]!)
  return sum / SHAPE_POINTS
}

/** A recorded motion, plain data. */
export interface MotionTemplate {
  version: 1
  kind: 'motion'
  name: string
  /** Aspect ratio of the camera image it was recorded with. */
  aspect: number
  /** Recorded shapes (each 64 numbers). */
  samples: number[][]
  /** Distance up to which the match is perfect. */
  near: number
  /** Distance at which the match is 0. */
  far: number
}

export interface MotionBuildOptions {
  aspect?: number
  /** Looser (>1) or stricter (<1) matching. Default 1. */
  tolerance?: number
}

/** Turn recorded shapes into a template. Strictness follows how much your repetitions differ. */
export function buildMotionTemplate(name: string, samples: number[][], { aspect = 4 / 3, tolerance = 1 }: MotionBuildOptions = {}): MotionTemplate {
  if (samples.length === 0) throw new Error('buildMotionTemplate needs at least one sample')
  let near = 0.12
  if (samples.length > 1) {
    const nearestOther = samples.map((s, i) => Math.min(...samples.filter((_, j) => j !== i).map((o) => shapeDistance(s, o)))).sort((a, b) => a - b)
    near = Math.max(0.1, nearestOther[Math.min(nearestOther.length - 1, Math.floor(nearestOther.length * 0.9))]! * 1.5)
  }
  near *= tolerance
  return { version: 1, kind: 'motion', name, aspect, samples, near, far: near * 3 }
}

/** 0..1 how well a path matches a recorded motion. */
export function motionConfidence(template: MotionTemplate, points: readonly { x: number; y: number }[]): number {
  if (template?.version !== 1 || template.kind !== 'motion' || template.samples.length === 0) throw new Error('not a airhands motion template (version 1 expected)')
  const shape = motionShape(points)
  let d = Infinity
  for (const s of template.samples) d = Math.min(d, shapeDistance(shape, s))
  if (d >= template.far) return 0
  return d <= template.near ? 1 : 1 - (d - template.near) / (template.far - template.near)
}

interface TrackState {
  last: PathPoint | null
  speed: number
  moving: boolean
  pre: PathPoint[]
  points: PathPoint[]
  quietSince: number | null
}

/** Cuts a stream of hand positions into strokes (see the top of this file). */
export class StrokeTracker {
  private states = new Map<string, TrackState>()
  private o: Required<StrokeOptions>

  constructor(
    private onStroke: (stroke: Stroke, key: string) => void,
    options: StrokeOptions = {},
  ) {
    this.o = { startSpeed: 0.5, stopSpeed: 0.25, quietMs: 140, minLength: 0.2, minDurationMs: 120, maxDurationMs: 3500, ...options }
  }

  feed(key: string, x: number, y: number, t: number): void {
    let s = this.states.get(key)
    if (!s) this.states.set(key, (s = { last: null, speed: 0, moving: false, pre: [], points: [], quietSince: null }))
    const p: PathPoint = { x, y, t }
    if (s.last && t > s.last.t) {
      const v = (Math.hypot(x - s.last.x, y - s.last.y) / (t - s.last.t)) * 1000
      s.speed = s.speed * 0.5 + v * 0.5
    }
    s.last = p

    if (!s.moving) {
      s.pre.push(p)
      if (s.pre.length > 4) s.pre.shift()
      if (s.speed >= this.o.startSpeed) {
        s.moving = true
        s.points = [...s.pre]
        s.quietSince = null
      }
      return
    }

    s.points.push(p)
    if (t - s.points[0]!.t > this.o.maxDurationMs) return this.reset(s)
    if (s.speed < this.o.stopSpeed) {
      s.quietSince ??= t
      if (t - s.quietSince >= this.o.quietMs) this.finish(key, s, s.quietSince)
    } else {
      s.quietSince = null
    }
  }

  /** The hand left the picture: whatever stroke was under way ends. */
  lost(key: string): void {
    const s = this.states.get(key)
    if (!s) return
    if (s.moving) this.finish(key, s, s.last?.t ?? 0)
    this.states.delete(key)
  }

  keys(): string[] {
    return [...this.states.keys()]
  }

  /** Forget every hand's movement without reporting anything (used when engage mode lets go). */
  clear(): void {
    this.states.clear()
  }

  private reset(s: TrackState) {
    s.moving = false
    s.points = []
    s.pre = []
    s.quietSince = null
  }

  private finish(key: string, s: TrackState, until: number) {
    const points = s.points.filter((p) => p.t <= until)
    this.reset(s)
    if (points.length < 3) return
    const duration = points[points.length - 1]!.t - points[0]!.t
    const length = pathLength(points)
    if (length < this.o.minLength || duration < this.o.minDurationMs || duration > this.o.maxDurationMs) return
    this.onStroke({ points, duration, length }, key)
  }
}

export interface MotionHit {
  name: string
  confidence: number
  handedness: Handedness
  stroke: Stroke
}
