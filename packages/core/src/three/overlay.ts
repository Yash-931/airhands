import {
  BufferAttribute,
  BufferGeometry,
  Group,
  LineBasicMaterial,
  LineSegments,
  Points,
  PointsMaterial,
  AdditiveBlending,
  Color,
  type Camera,
} from 'three'
import type { AirHands } from '../airhands'
import { HAND_BONES, type Handedness } from '../types'
import { screenToWorld } from './project'

export interface HandOverlayOptions {
  camera: Camera
  /** Distance from the camera at which the hands are drawn. Default 3. */
  depth?: number
  color?: number | string
  /** Color of the pinch point while pinching. Default white. */
  activeColor?: number | string
  /** Point size in pixels. Default 6. */
  pointSize?: number
}

export interface HandOverlay {
  /** Add this to your scene (done for you if you pass `parent`). */
  group: Group
  dispose(): void
}

interface HandViz {
  group: Group
  points: Points
  lines: LineSegments
  pos: BufferAttribute
  lineAttr: BufferAttribute
}

/**
 * A glowing 3D skeleton of the tracked hands, drawn at a fixed depth in front of the camera.
 * Handy as a "where is my hand" cursor in a holographic scene.
 */
export function handOverlay(kit: AirHands, parent: { add(o: Group): unknown }, options: HandOverlayOptions): HandOverlay {
  const { camera, depth = 3, color = 0x22d3ee, activeColor = 0xffffff, pointSize = 6 } = options
  const group = new Group()
  group.renderOrder = 999
  parent.add(group)

  const base = new Color(color)
  const hot = new Color(activeColor)
  const vizzes = new Map<Handedness, HandViz>()

  const make = (): HandViz => {
    const pos = new BufferAttribute(new Float32Array(21 * 3), 3)
    const pg = new BufferGeometry()
    pg.setAttribute('position', pos)
    const points = new Points(
      pg,
      new PointsMaterial({ color: base, size: pointSize, sizeAttenuation: false, transparent: true, depthTest: false, blending: AdditiveBlending }),
    )

    const lineAttr = new BufferAttribute(new Float32Array(HAND_BONES.length * 2 * 3), 3)
    const lg = new BufferGeometry()
    lg.setAttribute('position', lineAttr)
    const lines = new LineSegments(
      lg,
      new LineBasicMaterial({ color: base, transparent: true, opacity: 0.7, depthTest: false, blending: AdditiveBlending }),
    )

    // Points/lines are re-positioned every frame, so skip frustum culling.
    points.frustumCulled = false
    lines.frustumCulled = false
    const g = new Group()
    g.add(lines, points)
    group.add(g)
    return { group: g, points, lines, pos, lineAttr }
  }

  const off = kit.onFrame((frame) => {
    const seen = new Set<Handedness>()
    for (const hand of frame.hands) {
      seen.add(hand.handedness)
      let v = vizzes.get(hand.handedness)
      if (!v) vizzes.set(hand.handedness, (v = make()))
      v.group.visible = true

      const world = hand.landmarks.map((p) => screenToWorld(camera, p.x, p.y, depth))
      world.forEach((p, i) => v!.pos.setXYZ(i, p.x, p.y, p.z))
      HAND_BONES.forEach(([i, j], k) => {
        v!.lineAttr.setXYZ(k * 2, world[i]!.x, world[i]!.y, world[i]!.z)
        v!.lineAttr.setXYZ(k * 2 + 1, world[j]!.x, world[j]!.y, world[j]!.z)
      })
      v.pos.needsUpdate = true
      v.lineAttr.needsUpdate = true

      const engaged = kit.isActive('pinch', hand.handedness) || kit.isActive('fist', hand.handedness)
      ;(v.points.material as PointsMaterial).color.copy(engaged ? hot : base)
      ;(v.lines.material as LineBasicMaterial).color.copy(engaged ? hot : base)
    }
    for (const [key, v] of vizzes) if (!seen.has(key)) v.group.visible = false
  })

  return {
    group,
    dispose() {
      off()
      for (const v of vizzes.values()) {
        v.points.geometry.dispose()
        v.lines.geometry.dispose()
        ;(v.points.material as PointsMaterial).dispose()
        ;(v.lines.material as LineBasicMaterial).dispose()
      }
      vizzes.clear()
      group.removeFromParent()
    },
  }
}
