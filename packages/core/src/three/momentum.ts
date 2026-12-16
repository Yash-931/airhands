import { Quaternion, Vector3, type Camera, type Object3D } from 'three'

/** How one kind of movement coasts after you let go. */
export interface MomentumOptions {
  /** How quickly it slows: speed is multiplied by `exp(-friction * seconds)`. 1 coasts for a long time, 6 stops almost at once. Defaults vary by movement (about 3). */
  friction?: number
  /** The fastest it can be thrown (units per second: world units for translate and depth, radians for rotate and roll, log-scale for scale). */
  maxSpeed?: number
  /** Slower than this at release (or while coasting) counts as stopped. */
  minSpeed?: number
}

/** Throwing physics: let go while moving and the object keeps going for a while. Each movement can be set separately. */
export interface InertiaOptions {
  /** Sliding across the screen (pinch-drag). */
  translate?: boolean | MomentumOptions
  /** Spinning (fist-drag), about the camera's up/right axes. */
  rotate?: boolean | MomentumOptions
  /** Twisting about the view axis (two-hand twist). */
  roll?: boolean | MomentumOptions
  /** Growing or shrinking (two-hand spread). */
  scale?: boolean | MomentumOptions
  /** Toward or away from the camera (push/pull). */
  depth?: boolean | MomentumOptions
  /**
   * The throw speed is the movement over the last this-many milliseconds before release, so a hand that
   * paused before letting go doesn't throw. Default 120.
   */
  sampleMs?: number
}

type Axis = Required<MomentumOptions>

export interface ResolvedInertia {
  translate: Axis | null
  rotate: Axis | null
  roll: Axis | null
  scale: Axis | null
  depth: Axis | null
  sampleMs: number
}

const DEFAULTS: Record<'translate' | 'rotate' | 'roll' | 'scale' | 'depth', Axis> = {
  translate: { friction: 3, maxSpeed: 12, minSpeed: 0.2 },
  rotate: { friction: 2.5, maxSpeed: 25, minSpeed: 0.4 },
  roll: { friction: 3, maxSpeed: 20, minSpeed: 0.4 },
  scale: { friction: 4, maxSpeed: 3, minSpeed: 0.1 },
  depth: { friction: 3, maxSpeed: 10, minSpeed: 0.2 },
}

/** `true` turns every movement on with its defaults; an object picks movements and tunes them; `false`/undefined is off. */
export function resolveInertia(v: boolean | InertiaOptions | undefined): ResolvedInertia | false {
  if (!v) return false
  const o: InertiaOptions = v === true ? {} : v
  const axis = (key: keyof typeof DEFAULTS): Axis | null => {
    const raw = o[key]
    if (raw === false) return null
    if (raw === undefined || raw === true) return DEFAULTS[key]
    return { ...DEFAULTS[key], ...stripUndefined(raw) }
  }
  return { translate: axis('translate'), rotate: axis('rotate'), roll: axis('roll'), scale: axis('scale'), depth: axis('depth'), sampleMs: o.sampleMs ?? 120 }
}

function stripUndefined<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>
}

interface Sample {
  t: number
  pos: Vector3
  quat: Quaternion
  scale: number
}

interface Motion {
  cfg: ResolvedInertia
  plane: Vector3 // world units per second, across the view
  depth: number // along the view axis, + = away from the camera
  rot: Vector3 // radians per second, world axis scaled by speed
  roll: number // radians per second about the view axis
  grow: number // log scale per second
}

export interface MomentumHost {
  /** Move an object by a world-space offset. */
  move(object: Object3D, offset: Vector3): void
  /** Turn an object about a world axis. */
  turn(object: Object3D, axis: Vector3, angle: number): void
  /** Multiply an object's size (the host applies its limits). */
  grow(object: Object3D, factor: number): void
  /** A thrown object came to rest. */
  settled(object: Object3D): void
}

const fwd = new Vector3()
const w = new Vector3()
const dq = new Quaternion()
const inv = new Quaternion()
const step = new Vector3()

/**
 * Remembers how objects moved while held and keeps them going, slowing down, after release.
 * Time is driven from outside (`update(dt)`), so it works with any render loop.
 */
export class Momentum {
  private samples = new Map<Object3D, Sample[]>()
  private motions = new Map<Object3D, Motion>()

  constructor(
    private camera: Camera,
    private host: MomentumHost,
  ) {}

  /** Record where an object is now (call every frame while it is held). */
  sample(o: Object3D, t: number): void {
    o.updateWorldMatrix(true, false)
    let list = this.samples.get(o)
    if (!list) this.samples.set(o, (list = []))
    const last = list[list.length - 1]
    if (last && t <= last.t) return
    list.push({ t, pos: o.getWorldPosition(new Vector3()), quat: o.getWorldQuaternion(new Quaternion()), scale: o.scale.x })
    while (list.length > 2 && t - list[0]!.t > 500) list.shift()
  }

  /** The object was let go: start coasting if it was moving. Returns whether it was thrown. */
  release(o: Object3D, cfg: ResolvedInertia): boolean {
    const list = this.samples.get(o)
    this.samples.delete(o)
    if (!list || list.length < 2) return false
    const last = list[list.length - 1]!
    const first = list.find((s) => last.t - s.t <= cfg.sampleMs) ?? last
    const dt = (last.t - first.t) / 1000
    if (dt < 0.015) return false

    this.camera.getWorldDirection(fwd)
    const m: Motion = { cfg, plane: new Vector3(), depth: 0, rot: new Vector3(), roll: 0, grow: 0 }

    // Straight-line motion, split into across-the-view and toward/away.
    w.copy(last.pos).sub(first.pos).divideScalar(dt)
    const along = w.dot(fwd)
    if (cfg.depth) m.depth = clamp(along, cfg.depth)
    if (cfg.translate) m.plane.copy(w).addScaledVector(fwd, -along).clampLength(0, cfg.translate.maxSpeed)
    if (cfg.translate && m.plane.length() < cfg.translate.minSpeed) m.plane.set(0, 0, 0)

    // Turning: the rotation between the first and last pose, as an axis and a speed.
    dq.copy(last.quat).multiply(inv.copy(first.quat).invert())
    if (dq.w < 0) dq.set(-dq.x, -dq.y, -dq.z, -dq.w)
    const angle = 2 * Math.acos(Math.min(1, dq.w))
    const s = Math.sqrt(1 - dq.w * dq.w)
    if (angle > 1e-4 && s > 1e-6) {
      w.set(dq.x / s, dq.y / s, dq.z / s).multiplyScalar(angle / dt)
      const twist = w.dot(fwd)
      if (cfg.roll) m.roll = clamp(twist, cfg.roll)
      if (cfg.rotate) {
        m.rot.copy(w).addScaledVector(fwd, -twist).clampLength(0, cfg.rotate.maxSpeed)
        if (m.rot.length() < cfg.rotate.minSpeed) m.rot.set(0, 0, 0)
      }
    }

    if (cfg.scale && first.scale > 0 && last.scale > 0) m.grow = clamp(Math.log(last.scale / first.scale) / dt, cfg.scale)

    if (this.isStill(m)) return false
    this.motions.set(o, m)
    return true
  }

  isMoving(o: Object3D): boolean {
    return this.motions.has(o)
  }

  isAnyMoving(): boolean {
    return this.motions.size > 0
  }

  /** Forget an object: stop its coasting and drop what was recorded. */
  stop(o?: Object3D): void {
    if (!o) {
      this.motions.clear()
      this.samples.clear()
      return
    }
    this.motions.delete(o)
    this.samples.delete(o)
  }

  /** Advance every coasting object by `dt` seconds. */
  update(dt: number): void {
    if (dt <= 0 || this.motions.size === 0) return
    this.camera.getWorldDirection(fwd)
    for (const [o, m] of [...this.motions]) {
      const { cfg } = m
      if (m.plane.lengthSq() > 0) this.host.move(o, step.copy(m.plane).multiplyScalar(dt))
      if (m.depth !== 0) {
        // Keep it in front of the camera and inside a sane range.
        const dist = o.getWorldPosition(w).sub(this.camera.getWorldPosition(step)).dot(fwd)
        const next = dist + m.depth * dt
        if (next < 0.3) m.depth = 0
        else this.host.move(o, step.copy(fwd).multiplyScalar(m.depth * dt))
      }
      const rot = m.rot.length()
      if (rot > 0) this.host.turn(o, w.copy(m.rot).normalize(), rot * dt)
      if (m.roll !== 0) this.host.turn(o, fwd, m.roll * dt)
      if (m.grow !== 0) this.host.grow(o, Math.exp(m.grow * dt))

      if (cfg.translate) this.slow(m.plane, dt, cfg.translate)
      if (cfg.depth) m.depth = this.slowNumber(m.depth, dt, cfg.depth)
      if (cfg.rotate) this.slow(m.rot, dt, cfg.rotate)
      if (cfg.roll) m.roll = this.slowNumber(m.roll, dt, cfg.roll)
      if (cfg.scale) m.grow = this.slowNumber(m.grow, dt, cfg.scale)
      if (this.isStill(m)) {
        this.motions.delete(o)
        this.host.settled(o)
      }
    }
  }

  private slow(v: Vector3, dt: number, a: Axis) {
    v.multiplyScalar(Math.exp(-a.friction * dt))
    if (v.length() < a.minSpeed * 0.5) v.set(0, 0, 0)
  }

  private slowNumber(v: number, dt: number, a: Axis): number {
    const next = v * Math.exp(-a.friction * dt)
    return Math.abs(next) < a.minSpeed * 0.5 ? 0 : next
  }

  private isStill(m: Motion): boolean {
    return m.plane.lengthSq() === 0 && m.depth === 0 && m.rot.lengthSq() === 0 && m.roll === 0 && m.grow === 0
  }
}

const clamp = (v: number, a: Axis) => (Math.abs(v) < a.minSpeed ? 0 : Math.max(-a.maxSpeed, Math.min(a.maxSpeed, v)))
