import type { Plugin } from '../plugin'
import type { Handedness } from '../types'
import { HANDS, anchorPoint, handScale, sub, type Anchor } from './geometry'
import type { GrabEvent, Vec2 } from './types'

export interface GrabOptions {
  /** The gesture that grabs (a built-in or one you recorded). One hand holding it drags. Default `'pinch'`. */
  gesture?: string
  /** What on the hand moves the object. Default `'pinch'` (between thumb and index); `'palm'` or `'index'` suit other poses. */
  anchor?: Anchor
}

/** One-hand pinch-drag. Emits `grab:start | grab:update | grab:end`. */
export function grabPlugin({ gesture = 'pinch', anchor = 'pinch' }: GrabOptions = {}): Plugin {
  return {
    name: 'grab',
    install(kit) {
      let session: { hand: Handedness; start: Vec2; last: Vec2; size0: number; size: number; depth: number } | null = null

      const emit = (phase: GrabEvent['phase'], timestamp: number, position: Vec2, delta: Vec2, depthDelta = 0) => {
        if (!session) return
        const e: GrabEvent = {
          type: 'grab',
          phase,
          timestamp,
          handedness: session.hand,
          position,
          delta,
          total: sub(position, session.start),
          depth: session.depth,
          depthDelta,
        }
        kit.emit(`grab:${phase}`, e)
      }

      const end = (timestamp: number) => {
        if (!session) return
        emit('end', timestamp, session.last, { x: 0, y: 0 })
        session = null
      }

      const off = kit.onFrame((frame) => {
        // Exactly one pinching hand grabs; two pinching hands is the scale gesture.
        const pinching = HANDS.filter((h) => kit.isActive(gesture, h))
        if (pinching.length !== 1) return end(frame.timestamp)
        const handedness = pinching[0]!
        if (session && session.hand !== handedness) end(frame.timestamp)

        // Hand briefly lost but pinch still held by the engine's grace period: hold position.
        const hand = frame.hands.find((h) => h.handedness === handedness)
        if (!hand) return

        const p = anchorPoint(hand, anchor)
        const size = handScale(hand, kit.viewAspect())
        if (!session) {
          session = { hand: handedness, start: p, last: p, size0: size, size, depth: 1 }
          emit('start', frame.timestamp, p, { x: 0, y: 0 })
          return
        }
        const delta = sub(p, session.last)
        session.last = p
        // Hand size, smoothed (it jitters with every finger twitch), relative to when the grab began.
        session.size += (size - session.size) * 0.4
        const depth = session.size / Math.max(session.size0, 1e-6)
        const depthDelta = depth - session.depth
        session.depth = depth
        emit('update', frame.timestamp, p, delta, depthDelta)
      })

      return () => {
        off()
        end(kit.frame.timestamp)
      }
    },
  }
}
