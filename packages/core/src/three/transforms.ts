import { Vector3, type Camera, type Object3D } from 'three'
import { depthOf, screenToWorld } from './project'

const up = new Vector3()
const right = new Vector3()
const forward = new Vector3()
const world = new Vector3()
const a = new Vector3()
const b = new Vector3()

/** Drag an object so a point that moved from (x0,y0) to (x1,y1) on screen stays under the hand. */
export function moveObject(camera: Camera, object: Object3D, x0: number, y0: number, x1: number, y1: number): void {
  object.getWorldPosition(world)
  const depth = depthOf(camera, world)
  screenToWorld(camera, x0, y0, depth, a)
  screenToWorld(camera, x1, y1, depth, b)
  world.add(b.sub(a))
  object.parent?.updateWorldMatrix(true, false)
  object.position.copy(object.parent ? object.parent.worldToLocal(world) : world)
}

/** Spin around the camera's up (yaw) and right (pitch) axes. Assumes an unrotated parent chain. */
export function rotateObject(camera: Camera, object: Object3D, yaw: number, pitch: number): void {
  camera.updateWorldMatrix(true, false)
  up.setFromMatrixColumn(camera.matrixWorld, 1).normalize()
  right.setFromMatrixColumn(camera.matrixWorld, 0).normalize()
  object.rotateOnWorldAxis(up, yaw)
  object.rotateOnWorldAxis(right, pitch)
}

/** Twist around the view axis. Positive = clockwise on screen. */
export function rollObject(camera: Camera, object: Object3D, angle: number): void {
  camera.getWorldDirection(forward)
  object.rotateOnWorldAxis(forward, angle)
}

/** Set `object.scale` to `base * factor`, keeping the uniform scale within [min, max]. */
export function scaleObject(object: Object3D, base: Vector3, factor: number, min: number, max: number): void {
  const b0 = Math.max(base.x, 1e-6)
  object.scale.copy(base).multiplyScalar(Math.min(max / b0, Math.max(min / b0, factor)))
}
