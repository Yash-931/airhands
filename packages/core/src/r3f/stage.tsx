import { useFrame, useThree, type ThreeElements } from '@react-three/fiber'
import { createContext, forwardRef, useContext, useEffect, useImperativeHandle, useRef, useState, type ReactNode } from 'react'
import type { Group } from 'three'
import { glow } from '../three/hologram'
import {
  createStage,
  type Stage as StageApi,
  type StageInteraction,
  type StageObjectOptions,
  type StageOptions,
} from '../three/stage'
import { AirHandsContext, useSyncViewportAspect } from './provider'

const StageContext = createContext<StageApi | null>(null)

/** The hit-testing stage created by the nearest <Stage>, or `null` until tracking is ready. */
export function useStage(): StageApi | null {
  return useContext(StageContext)
}

export interface StageProps extends Omit<StageOptions, 'camera'> {
  children?: ReactNode
}

/**
 * Hit-testing for the <Interactive> objects inside it: a gesture acts on the object under the
 * hand and stays locked to it. Must be inside <Canvas> and <AirHandsProvider>.
 */
export function Stage({ children, pickRadius, hover, hoverIntervalMs, boundsAbove, translate, rotate, scale, roll, minScale, maxScale, depth, inertia }: StageProps) {
  const ctx = useContext(AirHandsContext)
  if (!ctx) throw new Error('airhands/r3f: <Stage> must be inside <AirHandsProvider>.')
  const camera = useThree((s) => s.camera)
  const [stage, setStage] = useState<StageApi | null>(null)
  const { kit } = ctx
  const depthKey = typeof depth === 'object' ? JSON.stringify(depth) : depth // inline option objects must not rebuild the stage every render
  const inertiaKey = typeof inertia === 'object' ? JSON.stringify(inertia) : inertia
  useSyncViewportAspect() // two-hand scale/roll and view mapping need the viewport's aspect ratio

  useEffect(() => {
    if (!kit) return
    // Throwing physics is advanced from the render loop (below), not by a second requestAnimationFrame.
    const s = createStage(kit, { camera, pickRadius, hover, hoverIntervalMs, boundsAbove, translate, rotate, scale, roll, minScale, maxScale, depth, inertia, autoUpdate: false })
    setStage(s)
    return () => {
      s.dispose()
      setStage(null)
    }
  }, [kit, camera, pickRadius, hover, hoverIntervalMs, boundsAbove, translate, rotate, scale, roll, minScale, maxScale, depthKey, inertiaKey])

  useFrame((_, dt) => stage?.update(Math.min(dt, 0.1)))

  return <StageContext.Provider value={stage}>{children}</StageContext.Provider>
}

export interface InteractiveProps extends Omit<ThreeElements['group'], 'ref' | 'children'> {
  children?: ReactNode
  /**
   * Which gestures may act on this object, e.g. `{ rotate: false }` or `{ maxScale: 3 }`.
   * (A single prop because `scale` already means the object's scale on a <group>.)
   */
  gestures?: StageObjectOptions
  /** Brighten holograms (`<Hologram>`) on hover (0.5) and while held (1). Default false. */
  glow?: boolean
  /**
   * The hand moved onto / off this object. Like `stage.hovered`, hover only applies while
   * nothing is held: grabbing ends it, and it returns on release if the hand is still over.
   */
  onHoverChange?: (hovered: boolean) => void
  /** A gesture just locked onto this object. */
  onSelect?: (interaction: StageInteraction) => void
  /** A gesture on this object ended. */
  onRelease?: (interaction: StageInteraction) => void
}

/**
 * Makes its children respond to hand gestures when they are under the hand. Renders a
 * `<group>`, so any group props (position, rotation, scale...) work; gestures move that group.
 * The ref is the group.
 *
 *     <Interactive position={[-2, 0, 0]} glow gestures={{ rotate: false }}>
 *       <mesh>...</mesh>
 *     </Interactive>
 */
export const Interactive = forwardRef<Group, InteractiveProps>(function Interactive(
  { children, glow: glowOn = false, onHoverChange, onSelect, onRelease, gestures = {}, ...groupProps },
  forwardedRef,
) {
  const stage = useStage()
  const group = useRef<Group>(null)
  useImperativeHandle(forwardedRef, () => group.current!, [])

  const callbacks = useRef({ onHoverChange, onSelect, onRelease })
  callbacks.current = { onHoverChange, onSelect, onRelease }
  const state = useRef({ hovered: false, held: 0, glow: 0 })
  const { translate, rotate, scale, roll, minScale, maxScale, hit, explode, depth, inertia } = gestures
  const explodeKey = typeof explode === 'object' ? JSON.stringify(explode) : explode // inline option objects must not re-register every render
  const depthKey = typeof depth === 'object' ? JSON.stringify(depth) : depth
  const inertiaKey = typeof inertia === 'object' ? JSON.stringify(inertia) : inertia

  useEffect(() => {
    const object = group.current
    if (!stage || !object) return
    stage.add(object, { translate, rotate, scale, roll, minScale, maxScale, hit, explode, depth, inertia })

    const offs = [
      stage.on('hover', (e) => {
        const hovered = e.object === object
        if (hovered === state.current.hovered) return
        state.current.hovered = hovered
        callbacks.current.onHoverChange?.(hovered)
      }),
      stage.on('select', (e) => {
        if (e.object !== object) return
        state.current.held++
        callbacks.current.onSelect?.(e.interaction)
      }),
      stage.on('release', (e) => {
        if (e.object !== object) return
        state.current.held = Math.max(0, state.current.held - 1)
        callbacks.current.onRelease?.(e.interaction)
      }),
    ]
    return () => {
      offs.forEach((off) => off())
      stage.remove(object)
      state.current.held = 0
      state.current.hovered = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage, translate, rotate, scale, roll, minScale, maxScale, hit, explodeKey, depthKey, inertiaKey])

  useFrame(() => {
    if (!glowOn || !group.current) return
    const s = state.current
    const goal = s.held > 0 ? 1 : s.hovered ? 0.5 : 0
    if (Math.abs(goal - s.glow) < 0.001 && s.glow === goal) return
    s.glow += (goal - s.glow) * 0.2
    glow(group.current, s.glow)
  })

  return (
    <group {...groupProps} ref={group}>
      {children}
    </group>
  )
})
