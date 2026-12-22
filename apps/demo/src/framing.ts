import { Vector3, type Camera, type PerspectiveCamera } from 'three'
import { panelInsets } from './hud-toggle'

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
/** Room left around the content, so its edges do not touch the window's. */
const MARGIN = 1.05

export interface Framing {
  /** What must stay in view: half its width and height in world units, around the origin (where the camera looks). */
  fit(halfWidth: number, halfHeight: number): void
  /** One step toward the framed view. Call every frame, before rendering. */
  update(): void
}

/**
 * Keeps a scene's content in the part of the window the panel leaves free. On a narrow (portrait)
 * screen the camera backs off until the content fits across; and the view is shifted so the content's
 * middle sits in the middle of the free area (right of the rail, above the sheet). The camera never
 * comes closer than where it started, so roomy screens keep the authored view. It eases there, so
 * opening the panel glides instead of jumping (at once with reduced motion).
 *
 * Expects the camera on the z axis looking at the origin. Hands still map onto the whole window: the shift
 * is in the projection (`setViewOffset`), which airhands' raycasts go through, so a hand still lands on
 * whatever is drawn under it.
 */
export function createFraming(camera: PerspectiveCamera): Framing {
  const distance = camera.position.z
  let halfWidth = 0
  let halfHeight = 0
  let shiftX = 0
  let shiftY = 0
  let first = true
  let applied = ''
  return {
    fit(w, h) {
      halfWidth = w
      halfHeight = h
    },
    update() {
      const width = window.innerWidth
      const height = window.innerHeight
      const { left, bottom } = panelInsets()
      const freeW = Math.max(1, width - left)
      const freeH = Math.max(1, height - bottom)
      // At distance d, the free area reaches d·tan·freeW/height world units either side of its middle, and d·tan·freeH/height up and down.
      const tan = Math.tan((camera.fov * Math.PI) / 360)
      const goal = Math.max(distance, (halfWidth * MARGIN * height) / (tan * freeW), (halfHeight * MARGIN * height) / (tan * freeH))
      const k = first || reducedMotion.matches ? 1 : 0.2
      first = false
      const ease = (from: number, to: number, close: number) => (Math.abs(to - from) < close ? to : from + (to - from) * k)
      camera.position.z = ease(camera.position.z, goal, 1e-3)
      camera.updateMatrixWorld()
      shiftX = ease(shiftX, left / 2, 0.05)
      shiftY = ease(shiftY, -bottom / 2, 0.05)
      const key = `${width} ${height} ${shiftX} ${shiftY}`
      if (key === applied) return
      applied = key
      // Draw the window offset by the shift: the content's middle moves to the middle of the free area.
      camera.setViewOffset(width, height, -shiftX, -shiftY, width, height)
    },
  }
}

const projected = new Vector3()
/** Where a world point is drawn, in viewport space (0..1 from the top left), the space hand positions are in. */
export function viewportOf(camera: Camera, point: Vector3): { x: number; y: number } {
  projected.copy(point).project(camera)
  return { x: (projected.x + 1) / 2, y: (1 - projected.y) / 2 }
}

/** The synthetic hand (`makeHand` from airhands/testing) pinches near (0.435, 0.595): the offsets that move that point onto `p`. */
export const aimAt = (p: { x: number; y: number }) => ({ dx: p.x - 0.435, dy: p.y - 0.595 })
