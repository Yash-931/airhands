export interface QualityOptions {
  /** Lowest pixel ratio to fall back to. Default 0.75. */
  min?: number
  /** Highest pixel ratio, and where it starts. Default `min(devicePixelRatio, 2)`. */
  max?: number
  /** Frame rate to defend. Default 50 (so a 60 Hz display has headroom). */
  targetFps?: number
  /** How much to change the ratio at a time. Default 0.25. */
  step?: number
  /** Ignore the first stretch (shader compiles, model loads). Default 2000 ms. */
  warmupMs?: number
}

export interface QualityController {
  readonly ratio: number
  /**
   * Feed one frame's duration (ms) at time `now` (ms). Returns the new pixel ratio when it
   * changed, otherwise `null`.
   */
  sample(dtMs: number, now: number): number | null
}

/**
 * The decision logic behind adaptive resolution, with no renderer attached (so it is testable).
 * Drops the ratio quickly when the frame rate sags, climbs back slowly when there is room, and
 * remembers a ratio that proved too high so it does not oscillate.
 */
export function createQualityController({
  min = 0.75,
  max = typeof devicePixelRatio === 'number' ? Math.min(devicePixelRatio, 2) : 2,
  targetFps = 50,
  step = 0.25,
  warmupMs = 2000,
}: QualityOptions = {}): QualityController {
  let ratio = max
  let ceiling = max
  let first: number | null = null
  let windowStart = 0
  let sum = 0
  let frames = 0
  let goodWindows = 0
  let settleUntil = 0
  let lastRaiseAt = -Infinity
  let raisedFrom = 0

  return {
    get ratio() {
      return ratio
    },
    sample(dt, now) {
      if (dt > 250) return null // a hidden tab or a long pause, not a rendering cost
      first ??= now
      if (now - first < warmupMs) return null
      if (frames === 0) windowStart = now
      sum += dt
      frames++
      if (now - windowStart < 1000) return null

      const fps = 1000 / (sum / frames)
      sum = 0
      frames = 0
      if (now < settleUntil) return null // let the last change take effect

      if (fps < targetFps * 0.9 && ratio > min) {
        // If we just raised and it immediately sagged, that higher ratio is too much: cap it.
        if (now - lastRaiseAt < 15_000) ceiling = raisedFrom
        ratio = Math.max(min, +(ratio - step).toFixed(3))
        goodWindows = 0
        settleUntil = now + 1500
        return ratio
      }
      if (fps >= targetFps * 0.98 && ratio < ceiling) {
        if (++goodWindows >= 5) {
          raisedFrom = ratio
          ratio = Math.min(ceiling, +(ratio + step).toFixed(3))
          lastRaiseAt = now
          goodWindows = 0
          settleUntil = now + 1500
          return ratio
        }
      } else if (fps < targetFps * 0.98) {
        goodWindows = 0
      }
      return null
    },
  }
}

export interface AdaptivePixelRatio {
  readonly ratio: number
  dispose(): void
}

/**
 * Keep the frame rate up by lowering the render resolution when the GPU is the bottleneck
 * (transparent, overlapping holograms on a Retina screen cost a lot of fill rate), and raising
 * it again when there is room. Sets the renderer's pixel ratio; call `dispose()` to stop.
 *
 *     const quality = adaptivePixelRatio(renderer)
 */
export function adaptivePixelRatio(
  renderer: { setPixelRatio(ratio: number): void },
  options: QualityOptions & { onChange?: (ratio: number) => void } = {},
): AdaptivePixelRatio {
  const controller = createQualityController(options)
  renderer.setPixelRatio(controller.ratio)
  let raf = 0
  let last = performance.now()
  const tick = (now: number) => {
    raf = requestAnimationFrame(tick)
    const changed = controller.sample(now - last, now)
    last = now
    if (changed !== null) {
      renderer.setPixelRatio(changed)
      options.onChange?.(changed)
    }
  }
  raf = requestAnimationFrame(tick)
  return {
    get ratio() {
      return controller.ratio
    },
    dispose: () => cancelAnimationFrame(raf),
  }
}
