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

export interface DepthOptions {
  /** How strongly hand distance moves the object: 1 = the object's distance changes as the hand's apparent size does. Default 1. */
  gain?: number
  /** Ignore hand-size changes smaller than this fraction (hands drift and tilt while dragging). Default 0.1. */
  deadZone?: number
  /** The object can get this much closer / this much farther than where it started (factors of its distance). Defaults 0.25 / 4. */
  minFactor?: number
  maxFactor?: number
  /** Flip it: hand toward the camera pushes the object away instead of pulling it closer. Default false. */
  invert?: boolean
}

/** The factor to multiply an object's camera distance by, for a hand-size ratio (1 = unchanged). */
export function depthFactor(ratio: number, { gain = 1, deadZone = 0.1, minFactor = 0.25, maxFactor = 4, invert = false }: DepthOptions = {}): number {
  const e = Math.log(Math.max(ratio, 1e-3))
  const live = Math.sign(e) * Math.max(0, Math.abs(e) - deadZone) * gain
  const factor = Math.exp(invert ? live : -live) // hand closer (e > 0): object closer (distance shrinks)
  return Math.min(maxFactor, Math.max(minFactor, factor))
}

/** Slide an object along its line of sight to `depth` units from the camera; it stays under the same screen point. */
export function moveToDepth(camera: Camera, object: Object3D, depth: number): void {
  object.getWorldPosition(world)
  const current = depthOf(camera, world)
  if (current < 1e-6 || depth < 1e-6) return
  camera.getWorldPosition(a)
  world.sub(a).multiplyScalar(depth / current).add(a)
  object.parent?.updateWorldMatrix(true, false)
  object.position.copy(object.parent ? object.parent.worldToLocal(world) : world)
}
