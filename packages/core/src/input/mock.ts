import { Emitter } from '../emitter'
import type { Frame, InputSource } from '../types'

/**
 * An InputSource you drive by hand. Use it for tests, replaying recorded sessions,
 * or developing without a camera.
 */
export class MockSource implements InputSource {
  private emitter = new Emitter<Frame>()
  private timer: ReturnType<typeof setTimeout> | null = null
  private started = false

  async start(): Promise<void> {
    this.started = true
  }

  stop(): void {
    this.started = false
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
  }

  onFrame(cb: (frame: Frame) => void): () => void {
    return this.emitter.on('frame', cb)
  }

  /** Emit one frame synchronously. */
  push(frame: Frame): void {
    if (this.started) this.emitter.emit('frame', frame)
  }

  /** Replay frames in real time using their timestamps (relative to the first frame). */
  play(frames: Frame[], { loop = false }: { loop?: boolean } = {}): void {
    if (frames.length === 0) return
    const base = frames[0]!.timestamp
    let i = 0
    const startedAt = performance.now()
    const tick = () => {
      if (!this.started) return
      const elapsed = performance.now() - startedAt
      while (i < frames.length && frames[i]!.timestamp - base <= elapsed) this.push(frames[i++]!)
      if (i >= frames.length) {
        if (!loop) return
        i = 0
        this.play(frames, { loop })
        return
      }
      this.timer = setTimeout(tick, 4)
    }
    tick()
  }
}
