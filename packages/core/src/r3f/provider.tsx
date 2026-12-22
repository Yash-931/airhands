import { useThree } from '@react-three/fiber'
import { createContext, useContext, useEffect, useMemo, useRef, useState, type MutableRefObject, type ReactNode, type RefObject } from 'react'
import { AirHands, type AirHandsOptions } from '../airhands'
import type { GesturePhase, GestureEvent } from '../gestures/engine'
import type {
  EngageEvent,
  EngageProgressEvent,
  ExplodeEvent,
  GrabEvent,
  MotionEvent,
  RotateEvent,
  ScaleEvent,
  SwipeDirection,
  SwipeEvent,
} from '../interactions/types'
import type { AirHandsEvent } from '../airhands'
import type { InputSource } from '../types'

export type AirHandsStatus = 'idle' | 'starting' | 'ready' | 'error'

export interface AirHandsContextValue {
  kit: AirHands | null
  status: AirHandsStatus
  error: Error | null
  /** Viewport aspect ratio, kept up to date by <Stage>; two-hand scale/roll reads it. */
  aspect: MutableRefObject<number>
}

export const AirHandsContext = createContext<AirHandsContextValue | null>(null)

export interface AirHandsProviderProps extends Omit<AirHandsOptions, 'video' | 'source'> {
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
  onReady?: (kit: AirHands) => void
  onError?: (error: Error) => void
  children?: ReactNode
}

const isRef = (v: AirHandsProviderProps['video']): v is RefObject<HTMLVideoElement | null> =>
  !!v && typeof v === 'object' && 'current' in v

/**
 * Starts hand tracking and shares it with the components below. Place it OUTSIDE <Canvas>
 * (React context crosses the Canvas boundary). Options are read when tracking starts; to
 * apply new ones, change `key` or toggle `enabled`.
 *
 *     <AirHandsProvider video={videoRef}>
 *       <Canvas>...</Canvas>
 *     </AirHandsProvider>
 */
export function AirHandsProvider({ video, source, enabled = true, onReady, onError, children, ...options }: AirHandsProviderProps) {
  const [kit, setKit] = useState<AirHands | null>(null)
  const [status, setStatus] = useState<AirHandsStatus>('idle')
  const [error, setError] = useState<Error | null>(null)
  const aspect = useRef(4 / 3)

  // Latest props without re-running the start effect.
  const latest = useRef({ options, onReady, onError, video })
  latest.current = { options, onReady, onError, video }

  useEffect(() => {
    if (!enabled) return
    let cancelled = false
    let started: AirHands | null = null
    setStatus('starting')
    setError(null)

    // Deferred a tick so React StrictMode's mount -> unmount -> mount never opens the camera twice.
    const timer = setTimeout(() => {
      const { options: o, video: v } = latest.current
      const presets = withViewportAspect(o.presets, aspect)
      const view = o.view && { aspect: () => aspect.current, ...o.view }
      const element = isRef(v) ? v.current : v
      AirHands.start({ ...o, presets, view, source, video: element ?? undefined })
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

  // ...and to `engage` (turning it on or off, or new options).
  const engage = options.engage
  const engageKey = engage === undefined ? '' : JSON.stringify(engage)
  useEffect(() => {
    if (kit && engage !== undefined) kit.setEngage(engage)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kit, engageKey])

  const value = useMemo(() => ({ kit, status, error, aspect }), [kit, status, error])
  return <AirHandsContext.Provider value={value}>{children}</AirHandsContext.Provider>
}

/** Default the two-hand scale/roll aspect to the viewport's, unless the caller set their own. */
function withViewportAspect(presets: AirHandsOptions['presets'], aspect: MutableRefObject<number>): AirHandsOptions['presets'] {
  if (presets === false) return false
  const p = presets === true || presets === undefined ? {} : presets
  if (p.scale === false) return p
  return { ...p, scale: { aspect: () => aspect.current, ...p.scale } }
}

/** Keep the provider's shared viewport aspect ratio in sync with the Canvas. Call from inside <Canvas>. */
export function useSyncViewportAspect(): void {
  const ctx = useContext(AirHandsContext)
  const size = useThree((s) => s.size)
  const aspect = ctx?.aspect
  useEffect(() => {
    if (aspect && size.width > 0 && size.height > 0) aspect.current = size.width / size.height
  }, [aspect, size.width, size.height])
}

function useContextValue(): AirHandsContextValue {
  const ctx = useContext(AirHandsContext)
  if (!ctx) throw new Error('airhands/r3f: wrap your app in <AirHandsProvider> (outside <Canvas>).')
  return ctx
}

/** The running AirHands instance, or `null` while it is starting. */
export function useAirHands(): AirHands | null {
  return useContextValue().kit
}

/** Tracking state, for "allow camera" / loading / error UI. */
export function useAirHandsStatus(): { status: AirHandsStatus; error: Error | null } {
  const { status, error } = useContextValue()
  return { status, error }
}

/**
 * Whether hands control the scene (see the provider's `engage` prop): for "hold an open hand to
 * start" hints. Always `true` once tracking runs without engage mode; `false` while it starts.
 */
export function useEngaged(): boolean {
  const kit = useAirHands()
  const [engaged, setEngaged] = useState(false)
  useEffect(() => {
    if (!kit) return setEngaged(false)
    setEngaged(kit.engaged)
    const offs = [kit.on('engage:start', () => setEngaged(true)), kit.on('engage:end', () => setEngaged(false))]
    return () => offs.forEach((off) => off())
  }, [kit])
  return engaged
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
export function useGesture(event: 'engage:start' | 'engage:end', cb: (e: EngageEvent) => void): void
export function useGesture(event: 'engage:progress', cb: (e: EngageProgressEvent) => void): void
export function useGesture(event: '*', cb: (e: AirHandsEvent) => void): void
export function useGesture(event: string, cb: (e: GestureEvent) => void): void
export function useGesture(event: string, cb: (e: never) => void): void {
  const kit = useAirHands()
  const ref = useRef(cb)
  ref.current = cb
  useEffect(() => {
    if (!kit) return
    return kit.on(event, ((e: never) => ref.current(e)) as (e: GestureEvent) => void)
  }, [kit, event])
}
