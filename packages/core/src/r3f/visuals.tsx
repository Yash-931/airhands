import { useFrame, useThree } from '@react-three/fiber'
import { forwardRef, useContext, useEffect, useMemo, useRef, type RefObject } from 'react'
import type { BufferGeometry, Group } from 'three'
import { createHologram, type HologramOptions } from '../three/hologram'
import { handOverlay, type HandOverlayOptions } from '../three/overlay'
import { createQualityController, type QualityOptions } from '../three/quality'
import { videoBackground, type VideoBackgroundOptions } from '../three/video-background'
import { AirHandsContext, useSyncViewportAspect } from './provider'

export type HandOverlayProps = Omit<HandOverlayOptions, 'camera'>

/** A glowing 3D skeleton of the tracked hands. Place inside <Canvas>. */
export function HandOverlay({ depth, color, activeColor, pointSize, engageFeedback }: HandOverlayProps) {
  const ctx = useContext(AirHandsContext)
  if (!ctx) throw new Error('airhands/r3f: <HandOverlay> must be inside <AirHandsProvider>.')
  const camera = useThree((s) => s.camera)
  const scene = useThree((s) => s.scene)
  const { kit } = ctx
  useSyncViewportAspect()

  useEffect(() => {
    if (!kit) return
    const overlay = handOverlay(kit, scene, { camera, depth, color, activeColor, pointSize, engageFeedback })
    return () => overlay.dispose()
  }, [kit, scene, camera, depth, color, activeColor, pointSize, engageFeedback])

  return null
}

export interface HologramProps extends HologramOptions {
  geometry: BufferGeometry
}

/**
 * The hologram look (fresnel body + glowing edges) for any geometry. Pair with
 * `<Interactive glow>` for hover/held feedback.
 *
 *     const geometry = useMemo(() => new TorusKnotGeometry(0.7, 0.23, 200, 28), [])
 *     <Interactive glow><Hologram geometry={geometry} color="#22d3ee" /></Interactive>
 */
export const Hologram = forwardRef<Group, HologramProps>(function Hologram({ geometry, color, edgeOpacity, edgeAngle, scanlines }, ref) {
  const object = useMemo(
    () => createHologram(geometry, { color, edgeOpacity, edgeAngle, scanlines }),
    [geometry, color, edgeOpacity, edgeAngle, scanlines],
  )
  useEffect(
    () => () => {
      // Dispose what createHologram made; the caller owns `geometry`.
      object.children.forEach((c) => {
        const m = (c as unknown as { material?: { dispose(): void } }).material
        m?.dispose()
        if (c.type === 'LineSegments') (c as unknown as { geometry: BufferGeometry }).geometry.dispose()
      })
    },
    [object],
  )
  return <primitive ref={ref} object={object} />
})

export interface VideoBackgroundProps extends VideoBackgroundOptions {
  /** The same <video> you gave <AirHandsProvider> (ref or element). */
  video: RefObject<HTMLVideoElement | null> | HTMLVideoElement | null
}

/**
 * Shows the webcam video behind your 3D scene. Pair with `<AirHandsProvider view={{ fit: 'cover' }}>`
 * so hands line up with the video. Place inside <Canvas>.
 *
 *     <AirHandsProvider video={ref} view={{ fit: 'cover' }}>
 *       <Canvas><VideoBackground video={ref} />...</Canvas>
 *     </AirHandsProvider>
 */
export function VideoBackground({ video, fit, mirror }: VideoBackgroundProps) {
  const scene = useThree((s) => s.scene)
  useSyncViewportAspect()

  useEffect(() => {
    const element = video && 'current' in video ? video.current : video
    if (!element) return
    const bg = videoBackground(scene, element, { fit, mirror })
    return () => bg.dispose()
  }, [scene, video, fit, mirror])

  return null
}

/**
 * Lowers the Canvas resolution when the frame rate sags and restores it when there is room.
 * Place inside <Canvas>. (Transparent holograms on a Retina screen are fill-rate heavy.)
 *
 *     <Canvas dpr={[1, 2]}><AdaptiveQuality /> ...</Canvas>
 */
export function AdaptiveQuality(options: QualityOptions) {
  const setDpr = useThree((s) => s.setDpr)
  const initial = useThree((s) => s.viewport.dpr)
  const controller = useRef(createQualityController({ max: initial, ...options }))
  useFrame((_, delta) => {
    const next = controller.current.sample(delta * 1000, performance.now())
    if (next !== null) setDpr(next)
  })
  return null
}
