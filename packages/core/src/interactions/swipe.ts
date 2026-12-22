import type { Plugin } from '../plugin'
import type { Handedness } from '../types'
import { HANDS, palmCenter } from './geometry'
import type { SwipeDirection, SwipeEvent } from './types'

export interface SwipeOptions {
  /** How far the hand must travel, in image heights (about 0.75 of the image width at 4:3 is 1.0). Default 0.4. */
  minDistance?: number
  /** How fast it must travel, in image heights per second. Default 1.5. */
  minSpeed?: number
  /** The movement is measured over this window (ms). Default 300. */
  windowMs?: number
  /** After a swipe, the same hand cannot swipe again for this long (ms). Default 600. */
  cooldownMs?: number
  /** The movement must be this many times longer along its main axis than across it, so diagonal flicks don't count. Default 1.8. */
  axisRatio?: number
  /** Gestures that stop a swipe from counting while a hand holds them (a pinch or fist is a drag, not a swipe). Default `['pinch', 'fist']`. */
  ignoreWhile?: string[]
}

/**
 * A quick sweep of a free hand: emits `swipe` and `swipe:left | right | up | down` (once per swipe,
 * as the hand crosses the distance). Directions are as the user sees them on screen.
 */
export function swipePlugin({
  minDistance = 0.4,
  minSpeed = 1.5,
  windowMs = 300,
  cooldownMs = 600,
  axisRatio = 1.8,
  ignoreWhile = ['pinch', 'fist'],
}: SwipeOptions = {}): Plugin {
  return {
    name: 'swipe',
    install(kit) {
      const history = new Map<Handedness, { t: number; x: number; y: number }[]>()
      const blockedUntil = new Map<Handedness, number>()

      const off = kit.onImageFrame((frame) => {
        // Engage mode: no movement counts until someone has taken control.
        if (!kit.engaged) return history.clear()
        const aspect = frame.size ? frame.size.width / frame.size.height : 4 / 3
        for (const h of HANDS) {
          const hand = frame.hands.find((x) => x.handedness === h)
          if (!hand || ignoreWhile.some((g) => kit.isActive(g, h)) || frame.timestamp < (blockedUntil.get(h) ?? 0)) {
            history.delete(h)
            continue
          }
          const c = palmCenter(hand)
          const trail = history.get(h) ?? []
          trail.push({ t: frame.timestamp, x: c.x * aspect, y: c.y })
          while (trail.length > 1 && frame.timestamp - trail[0]!.t > windowMs) trail.shift()
          history.set(h, trail)

          const from = trail[0]!
          const to = trail[trail.length - 1]!
          const dt = to.t - from.t
          if (dt < 60) continue
          const dx = to.x - from.x
          const dy = to.y - from.y
          const distance = Math.hypot(dx, dy)
          const speed = (distance / dt) * 1000
          if (distance < minDistance || speed < minSpeed) continue
          const horizontal = Math.abs(dx) >= Math.abs(dy)
          if ((horizontal ? Math.abs(dx) / Math.max(Math.abs(dy), 1e-6) : Math.abs(dy) / Math.max(Math.abs(dx), 1e-6)) < axisRatio) continue

          const direction: SwipeDirection = horizontal ? (dx > 0 ? 'right' : 'left') : dy > 0 ? 'down' : 'up'
          const e: SwipeEvent = {
            type: 'swipe',
            phase: 'start',
            direction,
            handedness: h,
            distance,
            speed,
            timestamp: frame.timestamp,
            from: kit.toViewport({ x: from.x / aspect, y: from.y }),
            to: kit.toViewport({ x: to.x / aspect, y: to.y }),
            path: trail.map((p) => kit.toViewport({ x: p.x / aspect, y: p.y })),
          }
          history.delete(h)
          blockedUntil.set(h, frame.timestamp + cooldownMs)
          kit.emit(`swipe:${direction}`, e)
          kit.emit('swipe', e)
        }
      })
      return off
    },
  }
}
