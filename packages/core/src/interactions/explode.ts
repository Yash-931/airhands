import type { Plugin } from '../plugin'
import { anchorPoint, mid, type Anchor } from './geometry'
import type { ExplodeEvent, Vec2 } from './types'

export interface ExplodeOptions {
  /**
   * Width / height of the viewport. Normalized coordinates are stretched, so distances need this
   * to be true. Default 4/3. Pass a function if it can change (e.g. `() => camera.aspect`).
   */
  aspect?: number | (() => number)
  /**
   * How far apart (as a fraction of the viewport width) the fists must move for `amount` to reach 1.
   * Smaller is more sensitive. Default 0.5.
   */
  range?: number
  /** The gesture both hands hold to explode (a built-in or one you recorded). Default `'fist'`. */
  gesture?: string
  /** What on each hand is tracked. Default `'palm'`. */
  anchor?: Anchor
}

/**
 * Both fists up: pull them apart to explode, push them together to collapse.
 * Emits `explode:start | explode:update | explode:end`.
 */
export function explodePlugin({ aspect = 4 / 3, range = 0.5, gesture = 'fist', anchor = 'palm' }: ExplodeOptions = {}): Plugin {
  return {
    name: 'explode',
    install(kit) {
      let s: { dist0: number; lastDist: number; dist: number; center: Vec2; left: Vec2; right: Vec2 } | null = null

      const distance = (left: Vec2, right: Vec2) => {
        const dx = (right.x - left.x) * (typeof aspect === 'function' ? aspect() : aspect)
        return Math.hypot(dx, right.y - left.y)
      }

      const emit = (phase: ExplodeEvent['phase'], timestamp: number, delta: number) => {
        if (!s) return
        const e: ExplodeEvent = {
          type: 'explode',
          phase,
          timestamp,
          amount: (s.dist - s.dist0) / range,
          delta,
          distance: s.dist,
          center: s.center,
          points: { left: s.left, right: s.right },
        }
        kit.emit(`explode:${phase}`, e)
      }

      const end = (timestamp: number) => {
        if (!s) return
        emit('end', timestamp, 0)
        s = null
      }

      const off = kit.onFrame((frame) => {
        if (!kit.isActive(gesture, 'Left') || !kit.isActive(gesture, 'Right')) return end(frame.timestamp)

        const left = frame.hands.find((h) => h.handedness === 'Left')
        const right = frame.hands.find((h) => h.handedness === 'Right')
        if (!left || !right) return // one hand briefly lost: hold

        const lp = anchorPoint(left, anchor)
        const rp = anchorPoint(right, anchor)
        const dist = distance(lp, rp)
        if (!s) {
          s = { dist0: dist, lastDist: dist, dist, center: mid(lp, rp), left: lp, right: rp }
          emit('start', frame.timestamp, 0)
          return
        }
        const delta = (dist - s.lastDist) / range
        s = { ...s, lastDist: dist, dist, center: mid(lp, rp), left: lp, right: rp }
        emit('update', frame.timestamp, delta)
      })

      return () => {
        off()
        end(kit.frame.timestamp)
      }
    },
  }
}
