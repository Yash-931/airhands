import { LM, type Handedness, type Hand } from '../types'
import type { Vec2 } from './types'

export const HANDS: Handedness[] = ['Left', 'Right']

/** Midpoint of thumb tip and index tip: where a pinch "holds" the object. */
export function pinchPoint(hand: Hand): Vec2 {
  const a = hand.landmarks[LM.THUMB_TIP]!
  const b = hand.landmarks[LM.INDEX_TIP]!
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
}

/** Center of the palm: stable while the fingers curl into a fist. */
export function palmCenter(hand: Hand): Vec2 {
  const ids = [LM.WRIST, LM.INDEX_MCP, LM.MIDDLE_MCP, LM.RING_MCP, LM.PINKY_MCP]
  let x = 0
  let y = 0
  for (const i of ids) {
    x += hand.landmarks[i]!.x
    y += hand.landmarks[i]!.y
  }
  return { x: x / ids.length, y: y / ids.length }
}

export const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y })
export const mid = (a: Vec2, b: Vec2): Vec2 => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })

/** Wrap an angle difference into [-PI, PI]. */
export function wrapAngle(a: number): number {
  while (a > Math.PI) a -= Math.PI * 2
  while (a < -Math.PI) a += Math.PI * 2
  return a
}

/** Where on the hand an interaction tracks it: the pinch point, the palm center or the index fingertip. */
export type Anchor = 'pinch' | 'palm' | 'index'

export function anchorPoint(hand: Hand, anchor: Anchor): Vec2 {
  if (anchor === 'palm') return palmCenter(hand)
  if (anchor === 'index') {
    const t = hand.landmarks[LM.INDEX_TIP]!
    return { x: t.x, y: t.y }
  }
  return pinchPoint(hand)
}

/**
 * How big the hand looks, in image heights: the mean length of four palm segments. It grows as the hand
 * moves toward the camera, so its ratio between two moments says how much closer or farther the hand got.
 * `aspect` (image width / height) makes x and y comparable.
 */
export function handScale(hand: Hand, aspect = 4 / 3): number {
  const p = hand.landmarks
  const d = (a: number, b: number) => Math.hypot((p[a]!.x - p[b]!.x) * aspect, p[a]!.y - p[b]!.y)
  return (d(LM.WRIST, LM.MIDDLE_MCP) + d(LM.WRIST, LM.INDEX_MCP) + d(LM.WRIST, LM.PINKY_MCP) + d(LM.INDEX_MCP, LM.PINKY_MCP)) / 4
}
