import { palmCenter } from '../interactions/geometry'
import type { EngageEvent, EngageProgressEvent, EngageReason, Vec2 } from '../interactions/types'
import type { Frame, Handedness } from '../types'
import type { Classifier } from './classifiers'

export interface EngageOptions {
  /**
   * The pose that takes control: a built-in gesture or one you defined with `kit.gesture()` (a recorded
   * one works too). Default `'open'`: an open hand facing the camera.
   */
  gesture?: string
  /** How long the pose must be held, in ms. Default 600. */
  holdMs?: number
  /**
   * How still the palm must be while the pose is held, in image heights per second. A hand held in place
   * moves less than 0.1; hands moving while someone talks reach 0.5 to 2. Default 0.3.
   */
  maxSpeed?: number
  /** Let go once no hand has been in view for this long, in ms. Default 1500. */
  releaseAfterMs?: number
}

/** What the engage check needs from a gesture definition. */
export interface PoseCheck {
  classify: Classifier
  enter: number
  exit: number
}

interface HandTrack {
  palm: Vec2
  t: number
  /** Smoothed palm speed, image heights per second. Infinity until measured. */
  speed: number
  /** In the pose, with the gesture's enter/exit hysteresis. */
  inPose: boolean
  /** Was in the pose when control ended: it must leave the pose before it can take control again. */
  blocked: boolean
}

/** A long gap between frames (a stalled tab) counts as this much holding time at most. */
const MAX_STEP_MS = 100
/** A hand unseen for longer is forgotten (a shorter blip pauses the progress instead of resetting it). */
const MAX_GAP_MS = 250
/** Weight of the newest speed sample (frame-to-frame speed is noisy). */
const SPEED_SMOOTHING = 0.5
/** Progress falls back this many times faster than it builds. */
const DECAY = 2

function resolve(o: EngageOptions): Required<EngageOptions> {
  const r = { gesture: o.gesture ?? 'open', holdMs: o.holdMs ?? 600, maxSpeed: o.maxSpeed ?? 0.3, releaseAfterMs: o.releaseAfterMs ?? 1500 }
  for (const key of ['holdMs', 'maxSpeed', 'releaseAfterMs'] as const) {
    if (!(r[key] >= 0)) throw new Error(`engage: ${key} must be 0 or more (got ${r[key]})`)
  }
  return r
}

/**
 * Engage mode's state: nothing acts until someone holds the wake pose still for `holdMs`, and control
 * ends once no hand has been seen for `releaseAfterMs`. Takes frames in image space and reports changes
 * through `emit` (positions in image space too).
 */
export class EngageController {
  engaged: boolean
  /** 0..1 while the pose is being held; 1 while engaged. */
  progress: number
  private options: Required<EngageOptions>
  private hands = new Map<Handedness, HandTrack>()
  private holder: { handedness: Handedness; palm: Vec2 } | null = null
  private lastT: number | null = null
  /** When a hand was last seen while engaged; `null` until one has been. */
  private lastSeen: number | null = null

  constructor(
    options: EngageOptions,
    private lookup: (gesture: string) => PoseCheck | undefined,
    private emit: (e: EngageEvent | EngageProgressEvent) => void,
    engaged = false,
  ) {
    this.options = resolve(options)
    this.engaged = engaged
    this.progress = engaged ? 1 : 0
  }

  /** New options. Who is engaged does not change. */
  configure(options: EngageOptions): void {
    this.options = resolve(options)
  }

  /** `aspect` is the image's width / height, so speeds compare across both axes. */
  update(frame: Frame, aspect: number): void {
    const t = frame.timestamp
    const dt = this.lastT === null ? 0 : Math.min(Math.max(t - this.lastT, 0), MAX_STEP_MS)
    this.lastT = t
    const pose = this.lookup(this.options.gesture)

    // Follow every hand all the time, so the state is current the moment control ends.
    const present = new Set<Handedness>()
    const values = new Map<Handedness, number>()
    for (const hand of frame.hands) {
      present.add(hand.handedness)
      const palm = palmCenter(hand)
      let s = this.hands.get(hand.handedness)
      if (!s) {
        this.hands.set(hand.handedness, (s = { palm, t, speed: Infinity, inPose: false, blocked: false }))
      } else {
        const gap = t - s.t
        if (gap > 0) {
          const speed = (Math.hypot((palm.x - s.palm.x) * aspect, palm.y - s.palm.y) / gap) * 1000
          s.speed = Number.isFinite(s.speed) ? s.speed + (speed - s.speed) * SPEED_SMOOTHING : speed
        }
        s.palm = palm
        s.t = t
      }
      const value = pose ? pose.classify(hand) : 0
      values.set(hand.handedness, value)
      s.inPose = !!pose && (s.inPose ? value >= pose.exit : value >= pose.enter)
      if (!s.inPose) s.blocked = false
    }
    for (const [key, s] of this.hands) if (!present.has(key) && t - s.t > MAX_GAP_MS) this.hands.delete(key)

    if (this.engaged) {
      if (present.size > 0) this.lastSeen = t
      else if (this.lastSeen !== null && t - this.lastSeen >= this.options.releaseAfterMs) this.set(false, 'lost', t, false)
      return
    }

    // A hand that qualifies: in the pose, still, and not left over from the last time control ended.
    // Keep the hand that was already holding, otherwise take the most confident one.
    let pick: Handedness | null = null
    for (const h of present) {
      const s = this.hands.get(h)!
      if (!s.inPose || s.blocked || s.speed > this.options.maxSpeed) continue
      if (pick === null || h === this.holder?.handedness || (pick !== this.holder?.handedness && values.get(h)! > values.get(pick)!)) pick = h
    }

    const before = this.progress
    const step = this.options.holdMs > 0 ? dt / this.options.holdMs : Infinity
    if (pick) {
      this.holder = { handedness: pick, palm: this.hands.get(pick)!.palm }
      this.progress = this.progress + step > 1 - 1e-9 ? 1 : this.progress + step // no rounding shortfall at the end
    } else if (!(this.holder && !present.has(this.holder.handedness) && this.hands.has(this.holder.handedness))) {
      // The pose broke or the hand moved (a short tracking blip of the holding hand only pauses it).
      this.progress = Math.max(0, this.progress - step * DECAY)
    }

    if (this.holder && this.progress !== before) {
      this.emit({ type: 'engage', phase: 'update', timestamp: t, progress: this.progress, handedness: this.holder.handedness, position: this.holder.palm })
    }
    if (this.progress >= 1 && this.holder) this.set(true, 'gesture', t, true, this.holder.handedness)
    else if (this.progress === 0) this.holder = null
  }

  /** Change who is engaged. Does nothing if it is already so. */
  set(engaged: boolean, reason: EngageReason, timestamp: number, handsInView: boolean, handedness?: Handedness): void {
    if (engaged === this.engaged) return
    this.engaged = engaged
    this.progress = engaged ? 1 : 0
    this.holder = null
    this.lastSeen = engaged && handsInView ? timestamp : null
    // Letting go while showing the pose must not take control straight back.
    if (!engaged) for (const s of this.hands.values()) s.blocked = s.inPose
    const e: EngageEvent = { type: 'engage', phase: engaged ? 'start' : 'end', timestamp, reason }
    if (handedness) e.handedness = handedness
    this.emit(e)
  }
}
