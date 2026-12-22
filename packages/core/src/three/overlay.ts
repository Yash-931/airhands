import {
  BufferAttribute,
  BufferGeometry,
  Group,
  Line,
  LineBasicMaterial,
  LineSegments,
  Points,
  PointsMaterial,
  AdditiveBlending,
  Color,
  Vector3,
  type Camera,
} from 'three'
import type { AirHands } from '../airhands'
import { palmCenter } from '../interactions/geometry'
import { HAND_BONES, LM, type Handedness } from '../types'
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
  /**
   * Engage mode (the kit's `engage` option): draw hands faint while nobody is in control, and fill a
   * ring around the palm while the wake gesture is held. Default true.
   */
  engageFeedback?: boolean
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

/** How bright hands are drawn while engage mode has nobody in control. */
const FAINT = 0.3
const RING_STEPS = 64

/** A unit circle from 12 o'clock, clockwise as the viewer sees it. Draw part of it with `setDrawRange`. */
function circle(): BufferGeometry {
  const pos = new Float32Array((RING_STEPS + 1) * 3)
  for (let i = 0; i <= RING_STEPS; i++) {
    const a = Math.PI / 2 - (i / RING_STEPS) * Math.PI * 2
    pos[i * 3] = Math.cos(a)
    pos[i * 3 + 1] = Math.sin(a)
  }
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(pos, 3))
  return g
}

/**
 * A glowing 3D skeleton of the tracked hands, drawn at a fixed depth in front of the camera.
 * Handy as a "where is my hand" cursor in a holographic scene.
 */
export function handOverlay(kit: AirHands, parent: { add(o: Group): unknown }, options: HandOverlayOptions): HandOverlay {
  const { camera, depth = 3, color = 0x22d3ee, activeColor = 0xffffff, pointSize = 6, engageFeedback = true } = options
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

  // Engage mode: a faint track and a filling arc, made the first time someone holds the wake gesture.
  let ring: { group: Group; track: Line; fill: Line } | null = null
  const makeRing = () => {
    const material = (opacity: number) =>
      new LineBasicMaterial({ color: base, transparent: true, opacity, depthTest: false, blending: AdditiveBlending })
    const track = new Line(circle(), material(0.25))
    const fill = new Line(circle(), material(1))
    track.frustumCulled = false
    fill.frustumCulled = false
    const g = new Group()
    g.name = 'airhands-engage-ring'
    g.add(track, fill)
    group.add(g)
    return { group: g, track, fill }
  }
  let progress = 0
  let holder: Handedness | null = null
  const a = new Vector3()
  const b = new Vector3()

  const offs = [
    kit.on('engage:progress', (e) => {
      progress = e.progress
      holder = e.handedness
    }),
    kit.on('engage:start', () => void (progress = 0)),
    kit.on('engage:end', () => void (progress = 0)),
    kit.onFrame((frame) => {
      const faint = engageFeedback && !kit.engaged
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

        const holding = kit.isActive('pinch', hand.handedness) || kit.isActive('fist', hand.handedness)
        const points = v.points.material as PointsMaterial
        const lines = v.lines.material as LineBasicMaterial
        points.color.copy(holding ? hot : base)
        lines.color.copy(holding ? hot : base)
        points.opacity = faint ? FAINT : 1
        lines.opacity = faint ? 0.7 * FAINT : 0.7
      }
      for (const [key, v] of vizzes) if (!seen.has(key)) v.group.visible = false

      // The ring sits around the palm of the hand holding the wake gesture, facing the camera.
      const ringHand = faint && progress > 0 ? frame.hands.find((h) => h.handedness === holder) : undefined
      if (ringHand) {
        ring ??= makeRing()
        const palm = palmCenter(ringHand)
        const wrist = ringHand.landmarks[LM.WRIST]!
        const knuckle = ringHand.landmarks[LM.MIDDLE_MCP]!
        screenToWorld(camera, palm.x, palm.y, depth, ring.group.position)
        ring.group.scale.setScalar(screenToWorld(camera, wrist.x, wrist.y, depth, a).distanceTo(screenToWorld(camera, knuckle.x, knuckle.y, depth, b)))
        camera.getWorldQuaternion(ring.group.quaternion)
        ring.fill.geometry.setDrawRange(0, Math.max(2, Math.round(progress * RING_STEPS) + 1))
        ring.group.visible = true
      } else if (ring) {
        ring.group.visible = false
      }
    }),
  ]

  return {
    group,
    dispose() {
      offs.forEach((off) => off())
      for (const v of vizzes.values()) {
        v.points.geometry.dispose()
        v.lines.geometry.dispose()
        ;(v.points.material as PointsMaterial).dispose()
        ;(v.lines.material as LineBasicMaterial).dispose()
      }
      vizzes.clear()
      if (ring) {
        for (const line of [ring.track, ring.fill]) {
          line.geometry.dispose()
          ;(line.material as LineBasicMaterial).dispose()
        }
        ring = null
      }
      group.removeFromParent()
    },
  }
}
