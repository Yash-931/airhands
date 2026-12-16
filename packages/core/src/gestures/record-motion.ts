import type { Frame, Handedness } from '../types'
import { palmCenter } from '../interactions/geometry'
import { motionShape, StrokeTracker, type StrokeOptions } from './motion'

export interface RecordMotionOptions {
  /** Which hand to record. Default `'any'`. */
  hand?: 'any' | Handedness
  /** How many times you will perform the motion. More repetitions make the match fit how you really do it. Default 3. */
  repeats?: number
  /** Give up after this long without finishing (ms). Default 20000. */
  timeoutMs?: number
  /** Width / height of the camera image. Default: from the frames, else 4/3. */
  aspect?: number
  /** Tune what counts as a movement (see `StrokeOptions`). */
  stroke?: StrokeOptions
  signal?: AbortSignal
  /** Called as the recording goes. `done` repetitions so far; `waiting` until the first movement starts. */
  onProgress?: (state: { done: number; repeats: number; waiting: boolean; moving: boolean }) => void
}

/**
 * Capture a motion performed several times from a stream of (smoothed, image-space) frames. Each
 * time the hand moves and then pauses, that is one repetition. Resolves with one shape per repetition.
 */
export function captureMotions(subscribe: (cb: (frame: Frame) => void) => () => void, options: RecordMotionOptions = {}): Promise<{ shapes: number[][]; aspect: number }> {
  const { hand = 'any', repeats = 3, timeoutMs = 20000, signal, onProgress } = options
  return new Promise((resolve, reject) => {
    const shapes: number[][] = []
    let aspect = options.aspect ?? 4 / 3
    let first: number | null = null
    let off: () => void = () => {}
    const finish = (fn: () => void) => {
      off()
      signal?.removeEventListener('abort', onAbort)
      fn()
    }
    const onAbort = () => finish(() => reject(new DOMException('Recording cancelled', 'AbortError')))
    if (signal?.aborted) return onAbort()
    signal?.addEventListener('abort', onAbort)

    const tracker = new StrokeTracker((stroke, key) => {
      if (hand !== 'any' && key !== hand) return
      shapes.push(motionShape(stroke.points))
      onProgress?.({ done: shapes.length, repeats, waiting: false, moving: false })
      if (shapes.length >= repeats) finish(() => resolve({ shapes, aspect }))
    }, options.stroke)

    off = subscribe((frame) => {
      first ??= frame.timestamp
      if (options.aspect === undefined && frame.size) aspect = frame.size.width / frame.size.height
      if (frame.timestamp - first > timeoutMs) {
        return finish(() => reject(new Error(shapes.length === 0 ? 'No movement seen: hold your hand up and perform the motion' : `Only ${shapes.length} of ${repeats} repetitions seen`)))
      }
      const present = new Set<string>()
      for (const h of frame.hands) {
        if (hand !== 'any' && h.handedness !== hand) continue
        present.add(h.handedness)
        const c = palmCenter(h)
        tracker.feed(h.handedness, c.x * aspect, c.y, frame.timestamp)
      }
      for (const key of tracker.keys()) if (!present.has(key)) tracker.lost(key)
      onProgress?.({ done: shapes.length, repeats, waiting: shapes.length === 0 && present.size === 0, moving: false })
    })
  })
}
