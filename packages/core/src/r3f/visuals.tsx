import { useThree } from '@react-three/fiber'
import { forwardRef, useContext, useEffect, useMemo } from 'react'
import type { BufferGeometry, Group } from 'three'
import { createHologram, type HologramOptions } from '../three/hologram'
import { handOverlay, type HandOverlayOptions } from '../three/overlay'
import { HolokitContext } from './provider'

export type HandOverlayProps = Omit<HandOverlayOptions, 'camera'>

/** A glowing 3D skeleton of the tracked hands. Place inside <Canvas>. */
export function HandOverlay({ depth, color, activeColor, pointSize }: HandOverlayProps) {
  const ctx = useContext(HolokitContext)
  if (!ctx) throw new Error('holokit/r3f: <HandOverlay> must be inside <HolokitProvider>.')
  const camera = useThree((s) => s.camera)
  const scene = useThree((s) => s.scene)
  const { kit } = ctx

  useEffect(() => {
    if (!kit) return
    const overlay = handOverlay(kit, scene, { camera, depth, color, activeColor, pointSize })
    return () => overlay.dispose()
  }, [kit, scene, camera, depth, color, activeColor, pointSize])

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
