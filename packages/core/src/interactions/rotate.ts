import type { Plugin } from '../plugin'
import type { Handedness } from '../types'
import { HANDS, anchorPoint, sub, type Anchor } from './geometry'
import type { RotateEvent, Vec2 } from './types'

export interface RotateOptions {
  /** Radians of rotation per full image width of hand travel. Default 2π. */
  gain?: number
  /** The gesture that rotates (a built-in or one you recorded). One hand holding it rotates. Default `'fist'`. */
  gesture?: string
  /** What on the hand drives the rotation. Default `'palm'`. */
  anchor?: Anchor
}

/** One-hand fist-drag spins the object. Emits `rotate:start | rotate:update | rotate:end`. */
export function rotatePlugin({ gain = Math.PI * 2, gesture = 'fist', anchor = 'palm' }: RotateOptions = {}): Plugin {
  return {
    name: 'rotate',
    install(kit) {
      let session: { hand: Handedness; last: Vec2; yaw: number; pitch: number } | null = null

      const emit = (phase: RotateEvent['phase'], timestamp: number, delta: { yaw: number; pitch: number }) => {
        if (!session) return
        const e: RotateEvent = {
          type: 'rotate',
          phase,
          timestamp,
          handedness: session.hand,
          position: session.last,
          delta,
          total: { yaw: session.yaw, pitch: session.pitch },
        }
        kit.emit(`rotate:${phase}`, e)
      }

      const end = (timestamp: number) => {
        if (!session) return
        emit('end', timestamp, { yaw: 0, pitch: 0 })
        session = null
      }

      const off = kit.onFrame((frame) => {
        const fists = HANDS.filter((h) => kit.isActive(gesture, h))
        if (fists.length !== 1) return end(frame.timestamp)
        const handedness = fists[0]!
        if (session && session.hand !== handedness) end(frame.timestamp)

        const hand = frame.hands.find((h) => h.handedness === handedness)
        if (!hand) return

        const p = anchorPoint(hand, anchor)
        if (!session) {
          session = { hand: handedness, last: p, yaw: 0, pitch: 0 }
          emit('start', frame.timestamp, { yaw: 0, pitch: 0 })
          return
        }
        const d = sub(p, session.last)
        const delta = { yaw: d.x * gain, pitch: d.y * gain }
        session.last = p
        session.yaw += delta.yaw
        session.pitch += delta.pitch
        emit('update', frame.timestamp, delta)
      })

      return () => {
        off()
        end(kit.frame.timestamp)
      }
    },
  }
}
