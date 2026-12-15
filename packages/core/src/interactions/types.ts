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
