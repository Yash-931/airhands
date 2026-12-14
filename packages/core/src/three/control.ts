import { Vector3, type Camera, type Object3D } from 'three'
import type { Holokit } from '../holokit'
import { moveObject, rollObject, rotateObject, scaleObject } from './transforms'

export interface ControlOptions {
  /** The camera the scene is rendered with. Hand coordinates map onto its full viewport. */
  camera: Camera
  /** Pinch-drag moves the object. Default true. */
  translate?: boolean
  /** Fist-drag spins the object around the camera's up/right axes. Default true. */
  rotate?: boolean
  /** Two-hand pinch scales the object. Default true. */
  scale?: boolean
  /** Two-hand twist rolls the object around the view axis. Default true. */
  roll?: boolean
  /** Smallest/largest uniform scale the two-hand gesture can reach. Defaults 0.1 / 10. */
  minScale?: number
  maxScale?: number
}

export interface Control {
  /** Stop controlling the object. */
  dispose(): void
}

/**
 * Make one Object3D respond to the built-in grab / rotate / scale interactions, wherever the
 * hands are. For several objects where gestures should affect the one under the hand, use
 * `createStage`. Rotation uses world axes, so the parent chain is assumed unrotated.
 *
 *     const kit = await Holokit.start({ video })
 *     control(kit, mesh, { camera })
 */
export function control(kit: Holokit, object: Object3D, options: ControlOptions): Control {
  const { camera, translate = true, rotate = true, scale = true, roll = true, minScale = 0.1, maxScale = 10 } = options
  const offs: (() => void)[] = []
  const baseScale = new Vector3()

  if (translate) {
    offs.push(
      kit.on('grab:update', (e) =>
        moveObject(camera, object, e.position.x - e.delta.x, e.position.y - e.delta.y, e.position.x, e.position.y),
      ),
    )
  }

  if (rotate) {
    offs.push(kit.on('rotate:update', (e) => rotateObject(camera, object, e.delta.yaw, e.delta.pitch)))
  }

  if (scale) {
    offs.push(
      kit.on('scale:start', () => baseScale.copy(object.scale)),
      kit.on('scale:update', (e) => {
        scaleObject(object, baseScale, e.scale, minScale, maxScale)
        if (roll) rollObject(camera, object, e.deltaRotation)
        if (translate) moveObject(camera, object, e.center.x - e.centerDelta.x, e.center.y - e.centerDelta.y, e.center.x, e.center.y)
      }),
    )
  }

  return { dispose: () => offs.forEach((off) => off()) }
}
