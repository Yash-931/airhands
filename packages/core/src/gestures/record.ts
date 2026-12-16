import type { Frame, Handedness } from '../types'
import { extractPose, type BuildOptions } from './pose'

export interface RecordOptions extends BuildOptions {
  /** Which hand to record. Default `'any'`: the first hand in view. */
  hand?: 'any' | Handedness
  /** How long to capture once a hand is in view (ms). Default 1500. */
  durationMs?: number
  /** Give up if no hand shows up within this time (ms). Default 6000. */
  waitMs?: number
  /** Fail if fewer poses than this were captured (the hand kept dropping out). Default 10. */
  minSamples?: number
  /** Keep at most this many poses (spread evenly over the capture). Default 30. */
  maxSamples?: number
  /** Cancel the recording; the promise rejects. */
  signal?: AbortSignal
  /** Called while recording. `progress` is 0..1 of the capture time, `samples` how many poses so far. */
  onProgress?: (state: { progress: number; samples: number; waiting: boolean }) => void
}

/**
 * Capture hand poses from a stream of (smoothed, image-space) frames. Hold the pose and wobble a
 * little (move closer/farther, tilt slightly) so the recording covers how you will really do it.
 */
export function capturePoses(subscribe: (cb: (frame: Frame) => void) => () => void, options: RecordOptions = {}): Promise<number[][]> {
  const { hand = 'any', durationMs = 1500, waitMs = 6000, minSamples = 10, maxSamples = 30, signal, onProgress } = options
  return new Promise((resolve, reject) => {
    const poses: number[][] = []
    let first: number | null = null
    let started: number | null = null
    let off: () => void = () => {}
    const finish = (fn: () => void) => {
      off()
      signal?.removeEventListener('abort', onAbort)
      fn()
    }
    const onAbort = () => finish(() => reject(new DOMException('Recording cancelled', 'AbortError')))
    if (signal?.aborted) return onAbort()
    signal?.addEventListener('abort', onAbort)

    off = subscribe((frame) => {
      first ??= frame.timestamp
      const h = frame.hands.find((x) => hand === 'any' || x.handedness === hand)
      if (!h) {
        if (started === null) {
          onProgress?.({ progress: 0, samples: 0, waiting: true })
          if (frame.timestamp - first > waitMs) finish(() => reject(new Error('No hand in view: hold your hand up to the camera')))
        }
        return
      }
      started ??= frame.timestamp
      poses.push(extractPose(h, { orientation: options.orientation, aspect: options.aspect ?? (frame.size ? frame.size.width / frame.size.height : undefined) }))
      const progress = Math.min(1, (frame.timestamp - started) / durationMs)
      onProgress?.({ progress, samples: poses.length, waiting: false })
      if (progress < 1) return
      finish(() => {
        if (poses.length < minSamples) return reject(new Error(`Only ${poses.length} poses captured (need ${minSamples}): keep the hand in view while recording`))
        const step = poses.length / Math.min(maxSamples, poses.length)
        resolve(Array.from({ length: Math.min(maxSamples, poses.length) }, (_, i) => poses[Math.floor(i * step)]!))
      })
    })
  })
}
