import type { Plugin } from '../plugin'
import { anchorPoint, mid, sub, wrapAngle, type Anchor } from './geometry'
import type { ScaleEvent, Vec2 } from './types'

export interface ScaleOptions {
  /**
   * Width / height of the tracked image. Normalized coordinates are stretched, so
   * distances and angles need this to be correct. Default 4/3. Pass a function if it can
   * change (e.g. `() => camera.aspect`).
   */
  aspect?: number | (() => number)
  /** Smallest starting hand separation (normalized) used as the scale baseline. Default 0.05. */
  minDistance?: number
  /** The gesture both hands hold to scale (a built-in or one you recorded). Default `'pinch'`. */
  gesture?: string
  /** What on each hand is tracked. Default `'pinch'`. */
  anchor?: Anchor
}

/**
 * Both hands pinching: spread to scale, twist to roll, move together to translate.
 * Emits `scale:start | scale:update | scale:end`.
 */
export function scalePlugin({ aspect = 4 / 3, minDistance = 0.05, gesture = 'pinch', anchor = 'pinch' }: ScaleOptions = {}): Plugin {
  return {
    name: 'scale',
    install(kit) {
      let s: {
        dist0: number
        lastDist: number
        lastAngle: number
        rotation: number
        center: Vec2
        left: Vec2
        right: Vec2
      } | null = null

      // Measure in a space where x is stretched by the aspect ratio, so distances/angles are true.
      const measure = (left: Vec2, right: Vec2) => {
        const dx = (right.x - left.x) * (typeof aspect === 'function' ? aspect() : aspect)
        const dy = right.y - left.y
        return { dist: Math.hypot(dx, dy), angle: Math.atan2(dy, dx), center: mid(left, right) }
      }

      const emit = (phase: ScaleEvent['phase'], timestamp: number, dist: number, delta: number, dRot: number, center: Vec2, cDelta: Vec2) => {
        if (!s) return
        const e: ScaleEvent = {
          type: 'scale',
          phase,
          timestamp,
          scale: dist / s.dist0,
          delta,
          rotation: s.rotation,
          deltaRotation: dRot,
          center,
          centerDelta: cDelta,
          points: { left: s.left, right: s.right },
        }
        kit.emit(`scale:${phase}`, e)
      }

      const end = (timestamp: number) => {
        if (!s) return
        emit('end', timestamp, s.lastDist, 1, 0, s.center, { x: 0, y: 0 })
        s = null
      }

      const off = kit.onFrame((frame) => {
        if (!kit.isActive(gesture, 'Left') || !kit.isActive(gesture, 'Right')) return end(frame.timestamp)

        const left = frame.hands.find((h) => h.handedness === 'Left')
        const right = frame.hands.find((h) => h.handedness === 'Right')
        if (!left || !right) return // one hand briefly lost: hold

        const lp = anchorPoint(left, anchor)
        const rp = anchorPoint(right, anchor)
        const m = measure(lp, rp)
        if (!s) {
          s = { dist0: Math.max(m.dist, minDistance), lastDist: m.dist, lastAngle: m.angle, rotation: 0, center: m.center, left: lp, right: rp }
          emit('start', frame.timestamp, m.dist, 1, 0, m.center, { x: 0, y: 0 })
          return
        }
        const dRot = wrapAngle(m.angle - s.lastAngle)
        const delta = m.dist / Math.max(s.lastDist, 1e-6)
        const cDelta = sub(m.center, s.center)
        s.rotation += dRot
        s.left = lp
        s.right = rp
        s.lastAngle = m.angle
        s.lastDist = m.dist
        s.center = m.center
        emit('update', frame.timestamp, m.dist, delta, dRot, m.center, cDelta)
      })

      return () => {
        off()
        end(kit.frame.timestamp)
      }
    },
  }
}
