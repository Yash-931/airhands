import { useCallback, useEffect, useRef, useState } from 'react'
import type { GestureOptions } from '../airhands'
import type { MotionTemplate } from '../gestures/motion'
import { fromTemplate, type PoseTemplate } from '../gestures/pose'
import type { RecordOptions } from '../gestures/record'
import { useAirHands } from './provider'

/**
 * Teach the kit a recorded gesture for as long as the component is mounted. Listen to it with
 * `useGesture('peace:start', ...)`. Changing the template swaps it; `null` removes it.
 */
export function useCustomGesture(template: PoseTemplate | null | undefined, options: GestureOptions = {}): void {
  const kit = useAirHands()
  const { enter, exit, minHoldMs } = options
  useEffect(() => {
    if (!kit || !template) return
    kit.gesture(template.name, fromTemplate(template), { enter, exit, minHoldMs: minHoldMs ?? 80 })
    return () => kit.engine.remove(template.name)
  }, [kit, template, enter, exit, minHoldMs])
}

/**
 * Teach the kit a recorded motion while mounted. Listen with `useGesture('motion:wave', cb)`.
 * `null` removes it.
 */
export function useCustomMotion(template: MotionTemplate | null | undefined, options: { enter?: number } = {}): void {
  const kit = useAirHands()
  const { enter } = options
  useEffect(() => {
    if (!kit || !template) return
    return kit.motion(template.name, template, { enter })
  }, [kit, template, enter])
}

export interface GestureRecorder {
  /** Record a gesture by example (see `kit.record`). Rejects if it fails or is cancelled. */
  record(name: string, options?: RecordOptions & { negatives?: number[][] }): Promise<PoseTemplate>
  cancel(): void
  recording: boolean
  /** 0..1 while recording. */
  progress: number
  /** Recording has started but no hand is in view yet. */
  waiting: boolean
}

/** State and controls for recording custom gestures in a UI. */
export function useGestureRecorder(): GestureRecorder {
  const kit = useAirHands()
  const [state, setState] = useState({ recording: false, progress: 0, waiting: false })
  const abort = useRef<AbortController | null>(null)

  useEffect(() => () => abort.current?.abort(), [])

  const record = useCallback<GestureRecorder['record']>(
    async (name, options = {}) => {
      if (!kit) throw new Error('AirHands is not ready yet')
      abort.current?.abort()
      const controller = (abort.current = new AbortController())
      setState({ recording: true, progress: 0, waiting: true })
      try {
        return await kit.record(name, {
          ...options,
          signal: controller.signal,
          onProgress: (p) => {
            setState({ recording: true, progress: p.progress, waiting: p.waiting })
            options.onProgress?.(p)
          },
        })
      } finally {
        if (abort.current === controller) setState({ recording: false, progress: 0, waiting: false })
      }
    },
    [kit],
  )

  return { ...state, record, cancel: () => abort.current?.abort() }
}
