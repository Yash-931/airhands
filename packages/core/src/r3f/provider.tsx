import { useThree } from '@react-three/fiber'
import { createContext, useContext, useEffect, useMemo, useRef, useState, type MutableRefObject, type ReactNode, type RefObject } from 'react'
import { Holokit, type HolokitOptions } from '../holokit'
import type { GesturePhase, GestureEvent } from '../gestures/engine'
import type { ExplodeEvent, GrabEvent, MotionEvent, RotateEvent, ScaleEvent, SwipeDirection, SwipeEvent } from '../interactions/types'
import type { HolokitEvent } from '../holokit'
import type { InputSource } from '../types'

export type HolokitStatus = 'idle' | 'starting' | 'ready' | 'error'

export interface HolokitContextValue {
  kit: Holokit | null
  status: HolokitStatus
  error: Error | null
  /** Viewport aspect ratio, kept up to date by <Stage>; two-hand scale/roll reads it. */
  aspect: MutableRefObject<number>
}

export const HolokitContext = createContext<HolokitContextValue | null>(null)

export interface HolokitProviderProps extends Omit<HolokitOptions, 'video' | 'source'> {
  // `view` (inherited) maps the camera image onto your viewport: `{ fit: 'cover' }` for a video
  // background, `{ zone: 0.7 }` for reach. Its viewport aspect defaults to the Canvas's, and
  // changing `view` after start updates tracking live.
  /** The <video> the webcam attaches to (element or ref). Optional: a hidden one is created otherwise. */
  video?: RefObject<HTMLVideoElement | null> | HTMLVideoElement | null
  /** Use your own input (mock, recording...) instead of the camera. */
  source?: InputSource
  /**
   * Start tracking. Default true. Set false until the user clicks "Start" if you want the
   * camera permission prompt to be user-initiated.
   */
  enabled?: boolean
  onReady?: (kit: Holokit) => void
  onError?: (error: Error) => void
  children?: ReactNode
}

const isRef = (v: HolokitProviderProps['video']): v is RefObject<HTMLVideoElement | null> =>
  !!v && typeof v === 'object' && 'current' in v

/**
 * Starts hand tracking and shares it with the components below. Place it OUTSIDE <Canvas>
 * (React context crosses the Canvas boundary). Options are read when tracking starts; to
 * apply new ones, change `key` or toggle `enabled`.
 *
 *     <HolokitProvider video={videoRef}>
 *       <Canvas>...</Canvas>
 *     </HolokitProvider>
 */
export function HolokitProvider({ video, source, enabled = true, onReady, onError, children, ...options }: HolokitProviderProps) {
  const [kit, setKit] = useState<Holokit | null>(null)
  const [status, setStatus] = useState<HolokitStatus>('idle')
  const [error, setError] = useState<Error | null>(null)
  const aspect = useRef(4 / 3)

  // Latest props without re-running the start effect.
  const latest = useRef({ options, onReady, onError, video })
  latest.current = { options, onReady, onError, video }

  useEffect(() => {
    if (!enabled) return
    let cancelled = false
    let started: Holokit | null = null
    setStatus('starting')
    setError(null)

    // Deferred a tick so React StrictMode's mount -> unmount -> mount never opens the camera twice.
    const timer = setTimeout(() => {
      const { options: o, video: v } = latest.current
      const presets = withViewportAspect(o.presets, aspect)
      const view = o.view && { aspect: () => aspect.current, ...o.view }
      const element = isRef(v) ? v.current : v
      Holokit.start({ ...o, presets, view, source, video: element ?? undefined })
        .then((k) => {
          if (cancelled) return k.stop()
          started = k
          setKit(k)
          setStatus('ready')
          latest.current.onReady?.(k)
        })
        .catch((err: unknown) => {
          if (cancelled) return
          const e = err instanceof Error ? err : new Error(String(err))
          setError(e)
          setStatus('error')
          latest.current.onError?.(e)
        })
    }, 0)

    return () => {
      cancelled = true
      clearTimeout(timer)
      started?.stop()
      setKit(null)
      setStatus('idle')
    }
  }, [enabled, source])

  // Apply later changes to `view` to the running kit.
  const view = options.view
  const zoneKey = typeof view?.zone === 'object' ? JSON.stringify(view.zone) : view?.zone
  useEffect(() => {
    if (kit && view) kit.setView({ aspect: () => aspect.current, ...view })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kit, view?.fit, view?.aspect, view?.imageAspect, zoneKey])

  const value = useMemo(() => ({ kit, status, error, aspect }), [kit, status, error])
  return <HolokitContext.Provider value={value}>{children}</HolokitContext.Provider>
}

/** Default the two-hand scale/roll aspect to the viewport's, unless the caller set their own. */
function withViewportAspect(presets: HolokitOptions['presets'], aspect: MutableRefObject<number>): HolokitOptions['presets'] {
  if (presets === false) return false
  const p = presets === true || presets === undefined ? {} : presets
  if (p.scale === false) return p
  return { ...p, scale: { aspect: () => aspect.current, ...p.scale } }
}

/** Keep the provider's shared viewport aspect ratio in sync with the Canvas. Call from inside <Canvas>. */
export function useSyncViewportAspect(): void {
  const ctx = useContext(HolokitContext)
  const size = useThree((s) => s.size)
  const aspect = ctx?.aspect
  useEffect(() => {
    if (aspect && size.width > 0 && size.height > 0) aspect.current = size.width / size.height
  }, [aspect, size.width, size.height])
}

function useContextValue(): HolokitContextValue {
  const ctx = useContext(HolokitContext)
  if (!ctx) throw new Error('holokit/r3f: wrap your app in <HolokitProvider> (outside <Canvas>).')
  return ctx
}

/** The running Holokit instance, or `null` while it is starting. */
export function useHolokit(): Holokit | null {
  return useContextValue().kit
}

/** Tracking state, for "allow camera" / loading / error UI. */
export function useHolokitStatus(): { status: HolokitStatus; error: Error | null } {
  const { status, error } = useContextValue()
  return { status, error }
}

/**
 * Subscribe to a gesture or interaction event for the life of the component.
 * The callback can close over fresh state; it does not cause resubscription.
 *
 *     useGesture('fist:start', () => reset())
 *     useGesture('grab:update', (e) => console.log(e.delta))
 */
export function useGesture(event: `grab:${GesturePhase}`, cb: (e: GrabEvent) => void): void
export function useGesture(event: `rotate:${GesturePhase}`, cb: (e: RotateEvent) => void): void
export function useGesture(event: `scale:${GesturePhase}`, cb: (e: ScaleEvent) => void): void
export function useGesture(event: `explode:${GesturePhase}`, cb: (e: ExplodeEvent) => void): void
export function useGesture(event: 'swipe' | `swipe:${SwipeDirection}`, cb: (e: SwipeEvent) => void): void
export function useGesture(event: 'motion' | `motion:${string}`, cb: (e: MotionEvent) => void): void
export function useGesture(event: '*', cb: (e: HolokitEvent) => void): void
export function useGesture(event: string, cb: (e: GestureEvent) => void): void
export function useGesture(event: string, cb: (e: never) => void): void {
  const kit = useHolokit()
  const ref = useRef(cb)
  ref.current = cb
  useEffect(() => {
    if (!kit) return
    return kit.on(event, ((e: never) => ref.current(e)) as (e: GestureEvent) => void)
  }, [kit, event])
}
