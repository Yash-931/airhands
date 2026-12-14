import type { Plugin } from '../plugin'
import type { Handedness } from '../types'
import { HANDS, pinchPoint, sub } from './geometry'
import type { GrabEvent, Vec2 } from './types'

/** One-hand pinch-drag. Emits `grab:start | grab:update | grab:end`. */
export function grabPlugin(): Plugin {
  return {
    name: 'grab',
    install(kit) {
      let session: { hand: Handedness; start: Vec2; last: Vec2 } | null = null

      const emit = (phase: GrabEvent['phase'], timestamp: number, position: Vec2, delta: Vec2) => {
        if (!session) return
        const e: GrabEvent = {
          type: 'grab',
          phase,
          timestamp,
          handedness: session.hand,
          position,
          delta,
          total: sub(position, session.start),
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
        const pinching = HANDS.filter((h) => kit.isActive('pinch', h))
        if (pinching.length !== 1) return end(frame.timestamp)
        const handedness = pinching[0]!
        if (session && session.hand !== handedness) end(frame.timestamp)

        // Hand briefly lost but pinch still held by the engine's grace period: hold position.
        const hand = frame.hands.find((h) => h.handedness === handedness)
        if (!hand) return

        const p = pinchPoint(hand)
        if (!session) {
          session = { hand: handedness, start: p, last: p }
          emit('start', frame.timestamp, p, { x: 0, y: 0 })
          return
        }
        const delta = sub(p, session.last)
        session.last = p
        emit('update', frame.timestamp, p, delta)
      })

      return () => {
        off()
        end(kit.frame.timestamp)
      }
    },
  }
}
