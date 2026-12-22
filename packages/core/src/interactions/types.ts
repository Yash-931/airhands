import type { Handedness } from '../types'
import type { GesturePhase } from '../gestures/engine'

export interface Vec2 {
  x: number
  y: number
}

/** Common fields of every interaction event. Coordinates are normalized image space (x right, y down). */
interface InteractionBase {
  phase: GesturePhase
  timestamp: number
}

/** One-hand pinch-drag. */
export interface GrabEvent extends InteractionBase {
  type: 'grab'
  handedness: Handedness
  /** Pinch point (midpoint of thumb and index tips). */
  position: Vec2
  /** Movement since the previous event. */
  delta: Vec2
  /** Movement since the grab started. */
  total: Vec2
  /**
   * How much closer to the camera the hand is than when the grab started, as a size ratio (1 = same,
   * 2 = looks twice as big). Smoothed. Drives push/pull ("z") movement; see `depth` in the stage options.
   */
  depth: number
  /** Change of `depth` since the previous event. */
  depthDelta: number
}

/** One-hand fist-drag, reported as rotation in radians. Right = +yaw, down = +pitch. */
export interface RotateEvent extends InteractionBase {
  type: 'rotate'
  handedness: Handedness
  position: Vec2
  delta: { yaw: number; pitch: number }
  total: { yaw: number; pitch: number }
}

/** Two-hand pinch: pull apart to scale, twist to roll, move together to translate. */
export interface ScaleEvent extends InteractionBase {
  type: 'scale'
  /** Distance ratio vs. when the gesture started (1 = unchanged). */
  scale: number
  /** Distance ratio vs. the previous event. */
  delta: number
  /** Roll in radians vs. start (clockwise on screen = positive). */
  rotation: number
  deltaRotation: number
  /** Midpoint between the two pinch points. */
  center: Vec2
  centerDelta: Vec2
  /** The two pinch points (useful for hit-testing which object the hands are holding). */
  points: { left: Vec2; right: Vec2 }
}

/** Two fists pulled apart (or pushed together): drives an exploded view. */
export interface ExplodeEvent extends InteractionBase {
  type: 'explode'
  /**
   * How far the fists have moved apart since the gesture started, in units of the plugin's
   * `range` (1 = pulled apart by `range` of the viewport width). Negative when pushed together.
   */
  amount: number
  /** Change in `amount` since the previous event. */
  delta: number
  /** Current separation of the two fists, in viewport-width units. */
  distance: number
  /** Midpoint between the two fists. */
  center: Vec2
  /** The two palm centers (useful for hit-testing which object the hands are holding). */
  points: { left: Vec2; right: Vec2 }
}

export type InteractionEvent = GrabEvent | RotateEvent | ScaleEvent | ExplodeEvent

export type SwipeDirection = 'left' | 'right' | 'up' | 'down'

/** A quick sweep of a free hand. Fired once per swipe. */
export interface SwipeEvent {
  type: 'swipe'
  /** Momentary events have no start/end: they report `'start'`, so `'*'` handlers can read `phase` on every event. */
  phase: 'start'
  direction: SwipeDirection
  handedness: Handedness
  /** Distance travelled, in image heights. */
  distance: number
  /** Image heights per second. */
  speed: number
  timestamp: number
  /** Where the palm was at the start and end of the swipe (viewport space, like every other event position). */
  from: Vec2
  to: Vec2
  /**
   * The palm's path during the swipe (viewport space, a handful of points from `from` to `to`).
   * Hit-test along it (`stage.pickAlong(e.path)`) to find what the swipe went through.
   */
  path: Vec2[]
}

/**
 * Why engage mode changed: the wake gesture, your own call (`kit.engage()`, `kit.disengage()`,
 * `kit.setEngage()`), or no hand in view for `releaseAfterMs`.
 */
export type EngageReason = 'gesture' | 'manual' | 'lost'

/** Engage mode (the `engage` option): hands took control (`engage:start`) or let go (`engage:end`). */
export interface EngageEvent {
  type: 'engage'
  phase: 'start' | 'end'
  timestamp: number
  reason: EngageReason
  /** The hand that held the wake gesture (on `engage:start` by gesture). */
  handedness?: Handedness
}

/**
 * Engage mode: the wake gesture is being held (`engage:progress`). `progress` climbs to 1, then
 * `engage:start` follows; it falls back to 0 if the hand moves or leaves the pose early. Like other
 * continuous events its `phase` is `'update'`.
 */
export interface EngageProgressEvent {
  type: 'engage'
  phase: 'update'
  timestamp: number
  /** 0..1 */
  progress: number
  handedness: Handedness
  /** Palm center (viewport space), e.g. to draw a progress ring around it. */
  position: Vec2
}

/** A recorded motion (a wave, a circle...) was recognized. */
export interface MotionEvent {
  type: 'motion'
  phase: 'start'
  /** The name you recorded it under. */
  name: string
  /** Match quality, 0..1. */
  confidence: number
  handedness: Handedness
  timestamp: number
  /** How long the movement took (ms). */
  duration: number
}
