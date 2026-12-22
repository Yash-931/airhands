import { Emitter } from '../emitter'
import type { Frame, Hand, Handedness } from '../types'
import { fist, open, pinch, point, type Classifier } from './classifiers'

export type GesturePhase = 'start' | 'update' | 'end'

export interface GestureDefinition {
  name: string
  classify: Classifier
  /** Confidence needed to start. Default 0.7. */
  enter?: number
  /** Confidence below which it ends. Must be lower than `enter` (hysteresis). Default 0.45. */
  exit?: number
  /** Confidence must stay above `enter` this long before starting (debounce). Default 0. */
  minHoldMs?: number
}

export interface GestureEvent {
  gesture: string
  phase: GesturePhase
  handedness: Handedness
  /** Latest classifier confidence in [0,1]. */
  value: number
  hand: Hand
  timestamp: number
}

export interface GestureEngineOptions {
  /** Keep a gesture alive this long when its hand briefly drops out of tracking. Default 150. */
  lostGraceMs?: number
  /** Register pinch/fist/open/point. Default true. */
  builtins?: boolean
}

interface GestureState {
  active: boolean
  since: number | null
}

interface HandState {
  gestures: Map<string, GestureState>
  lastSeen: number
  lastHand: Hand
}

export const BUILTIN_GESTURES: GestureDefinition[] = [
  { name: 'pinch', classify: pinch, enter: 0.75, exit: 0.45 },
  { name: 'fist', classify: fist, enter: 0.8, exit: 0.5, minHoldMs: 80 },
  { name: 'open', classify: open, enter: 0.8, exit: 0.5, minHoldMs: 80 },
  { name: 'point', classify: point, enter: 0.8, exit: 0.5, minHoldMs: 80 },
]

/**
 * Turns hand frames into gesture events. Events are named `<gesture>:<phase>`
 * (e.g. `pinch:start`, `pinch:update`, `pinch:end`); `'*'` receives everything.
 */
export class GestureEngine {
  private defs = new Map<string, GestureDefinition>()
  private hands = new Map<Handedness, HandState>()
  private emitter = new Emitter<GestureEvent>()
  private lostGraceMs: number

  constructor({ lostGraceMs = 150, builtins = true }: GestureEngineOptions = {}) {
    this.lostGraceMs = lostGraceMs
    if (builtins) for (const d of BUILTIN_GESTURES) this.define(d)
  }

  /** Register or replace a gesture. Replacing a built-in name overrides the built-in. */
  define(def: GestureDefinition): void {
    const enter = def.enter ?? 0.7
    const exit = def.exit ?? 0.45
    if (exit >= enter) throw new Error(`gesture "${def.name}": exit (${exit}) must be below enter (${enter})`)
    this.endAll(def.name)
    this.defs.set(def.name, { ...def, enter, exit, minHoldMs: def.minHoldMs ?? 0 })
  }

  remove(name: string): void {
    this.endAll(name)
    this.defs.delete(name)
  }

  has(name: string): boolean {
    return this.defs.has(name)
  }

  /** The gesture registered under `name`, with its defaults filled in. */
  definition(name: string): Readonly<GestureDefinition> | undefined {
    return this.defs.get(name)
  }

  on(event: string, cb: (e: GestureEvent) => void): () => void {
    return this.emitter.on(event, cb)
  }

  off(event: string, cb: (e: GestureEvent) => void): void {
    this.emitter.off(event, cb)
  }

  /** Is the gesture currently active on any hand (or the given one)? */
  isActive(name: string, handedness?: Handedness): boolean {
    for (const [h, s] of this.hands) {
      if (handedness && h !== handedness) continue
      if (s.gestures.get(name)?.active) return true
    }
    return false
  }

  process(frame: Frame): void {
    const t = frame.timestamp
    const seen = new Set<Handedness>()

    for (const hand of frame.hands) {
      seen.add(hand.handedness)
      let hs = this.hands.get(hand.handedness)
      if (!hs) this.hands.set(hand.handedness, (hs = { gestures: new Map(), lastSeen: t, lastHand: hand }))
      hs.lastSeen = t
      hs.lastHand = hand

      for (const def of this.defs.values()) {
        let g = hs.gestures.get(def.name)
        if (!g) hs.gestures.set(def.name, (g = { active: false, since: null }))
        const value = def.classify(hand)

        if (!g.active) {
          if (value >= def.enter!) {
            g.since ??= t
            if (t - g.since >= def.minHoldMs!) {
              g.active = true
              this.emit(def.name, 'start', hand, value, t)
            }
          } else {
            g.since = null
          }
        } else if (value < def.exit!) {
          g.active = false
          g.since = null
          this.emit(def.name, 'end', hand, value, t)
        } else {
          this.emit(def.name, 'update', hand, value, t)
        }
      }
    }

    // Hands that dropped out: end their gestures once the grace period expires.
    for (const [key, hs] of this.hands) {
      if (seen.has(key) || t - hs.lastSeen < this.lostGraceMs) continue
      for (const [name, g] of hs.gestures) {
        if (g.active) this.emit(name, 'end', hs.lastHand, 0, t)
      }
      this.hands.delete(key)
    }
  }

  /** End everything and forget all hands. */
  reset(timestamp = 0): void {
    for (const hs of this.hands.values()) {
      for (const [name, g] of hs.gestures) {
        if (g.active) this.emit(name, 'end', hs.lastHand, 0, timestamp)
      }
    }
    this.hands.clear()
  }

  private endAll(name: string): void {
    for (const hs of this.hands.values()) {
      const g = hs.gestures.get(name)
      if (g?.active) this.emit(name, 'end', hs.lastHand, 0, hs.lastSeen)
      hs.gestures.delete(name)
    }
  }

  private emit(gesture: string, phase: GesturePhase, hand: Hand, value: number, timestamp: number): void {
    const e: GestureEvent = { gesture, phase, handedness: hand.handedness, value, hand, timestamp }
    this.emitter.emit(`${gesture}:${phase}`, e)
  }
}
