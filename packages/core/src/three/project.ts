import { Plane, Raycaster, Vector2, Vector3, type Camera } from 'three'

const ray = new Raycaster()
const ndc = new Vector2()
const plane = new Plane()
const fwd = new Vector3()
const cam = new Vector3()
const anchor = new Vector3()

/**
 * Map a normalized hand/image coordinate (x right, y down, both 0..1, spanning the whole
 * viewport) to a world point on the plane `depth` units in front of the camera.
 */
export function screenToWorld(camera: Camera, nx: number, ny: number, depth: number, target = new Vector3()): Vector3 {
  camera.getWorldDirection(fwd) // also refreshes camera's world matrix
  camera.getWorldPosition(cam)
  ray.setFromCamera(ndc.set(nx * 2 - 1, 1 - ny * 2), camera)
  anchor.copy(fwd).multiplyScalar(depth).add(cam)
  plane.setFromNormalAndCoplanarPoint(fwd, anchor)
  return ray.ray.intersectPlane(plane, target) ?? target.copy(anchor)
}

/** Distance from the camera to a world point, measured along the camera's view direction. */
export function depthOf(camera: Camera, world: Vector3): number {
  camera.getWorldDirection(fwd)
  camera.getWorldPosition(cam)
  return anchor.copy(world).sub(cam).dot(fwd)
}
