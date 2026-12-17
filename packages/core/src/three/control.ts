import { Vector3, type Camera, type Object3D } from 'three'
import type { AirHands } from '../airhands'
import { depthFactor, moveObject, moveToDepth, rollObject, rotateObject, scaleObject, type DepthOptions } from './transforms'
import { depthOf } from './project'
import { Momentum, resolveInertia, type InertiaOptions } from './momentum'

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
  /** Push/pull: hand toward the camera while pinch-dragging brings the object closer (see `DepthOptions`). Default false. */
  depth?: boolean | DepthOptions
  /** Throwing physics: let go while moving and the object keeps going, slowing down (see `InertiaOptions`). Default false. */
  inertia?: boolean | InertiaOptions
  /** Advance the throwing physics by itself with `requestAnimationFrame`. Set false to call `update(dt)` yourself. Default true. */
  autoUpdate?: boolean
}

export interface Control {
  /** Advance throwing physics by `dt` seconds (only needed with `autoUpdate: false`). */
  update(dt: number): void
  /** Stop any coasting right now. */
  stopMotion(): void
  /** Stop controlling the object. */
  dispose(): void
}

/**
 * Make one Object3D respond to the built-in grab / rotate / scale interactions, wherever the
 * hands are. For several objects where gestures should affect the one under the hand, use
 * `createStage`. Rotation uses world axes, so the parent chain is assumed unrotated.
 *
 *     const kit = await AirHands.start({ video })
 *     control(kit, mesh, { camera })
 */
export function control(kit: AirHands, object: Object3D, options: ControlOptions): Control {
  const { camera, translate = true, rotate = true, scale = true, roll = true, minScale = 0.1, maxScale = 10, depth = false } = options
  const depthOptions: DepthOptions | null = depth ? (depth === true ? {} : depth) : null
  let startDepth = 1
  const offs: (() => void)[] = []
  const baseScale = new Vector3()

  // Throwing physics: note how the object moves while any gesture holds it, keep it going after release.
  const inertia = resolveInertia(options.inertia)
  let holding = 0
  let raf = 0
  let lastTick = 0
  const world = new Vector3()
  const momentum = new Momentum(camera, {
    move(o, offset) {
      o.getWorldPosition(world).add(offset)
      o.parent?.updateWorldMatrix(true, false)
      o.position.copy(o.parent ? o.parent.worldToLocal(world) : world)
    },
    turn: (o, axis, angle) => o.rotateOnWorldAxis(axis, angle),
    grow: (o, factor) => scaleObject(o, o.scale.clone(), factor, minScale, maxScale),
    settled: () => {},
  })
  const canRaf = options.autoUpdate !== false && typeof requestAnimationFrame === 'function'
  const loop = (now: number) => {
    momentum.update(Math.min(0.1, (now - lastTick) / 1000))
    lastTick = now
    raf = momentum.isAnyMoving() ? requestAnimationFrame(loop) : 0
  }
  if (inertia) {
    const begin = () => {
      momentum.stop(object) // grabbing it again catches it
      holding++
      momentum.sample(object, kit.frame.timestamp)
    }
    const finish = () => {
      holding = Math.max(0, holding - 1)
      if (holding > 0) return
      if (momentum.release(object, inertia) && canRaf && !raf) {
        lastTick = performance.now()
        raf = requestAnimationFrame(loop)
      }
    }
    for (const name of ['grab', 'rotate', 'scale'] as const) {
      offs.push(kit.on(`${name}:start`, begin), kit.on(`${name}:end`, finish))
    }
    offs.push(kit.onFrame((frame) => holding > 0 && momentum.sample(object, frame.timestamp)))
  }

  if (translate) {
    offs.push(
      kit.on('grab:start', () => (startDepth = depthOf(camera, object.getWorldPosition(new Vector3())))),
      kit.on('grab:update', (e) => {
        moveObject(camera, object, e.position.x - e.delta.x, e.position.y - e.delta.y, e.position.x, e.position.y)
        if (depthOptions) moveToDepth(camera, object, startDepth * depthFactor(e.depth, depthOptions))
      }),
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

  return {
    update: (dt) => momentum.update(dt),
    stopMotion: () => momentum.stop(),
    dispose() {
      offs.forEach((off) => off())
      momentum.stop()
      if (raf) cancelAnimationFrame(raf)
      raf = 0
    },
  }
}
