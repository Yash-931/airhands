import type { Plugin } from '../plugin'
import { mid, palmCenter } from './geometry'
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
}

/**
 * Both fists up: pull them apart to explode, push them together to collapse.
 * Emits `explode:start | explode:update | explode:end`.
 */
export function explodePlugin({ aspect = 4 / 3, range = 0.5 }: ExplodeOptions = {}): Plugin {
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
        if (!kit.isActive('fist', 'Left') || !kit.isActive('fist', 'Right')) return end(frame.timestamp)

        const left = frame.hands.find((h) => h.handedness === 'Left')
        const right = frame.hands.find((h) => h.handedness === 'Right')
        if (!left || !right) return // one hand briefly lost: hold

        const lp = palmCenter(left)
        const rp = palmCenter(right)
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
