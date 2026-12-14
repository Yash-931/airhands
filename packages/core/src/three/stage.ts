import { Raycaster, Vector2, Vector3, type Camera, type Mesh, type Object3D, type PerspectiveCamera } from 'three'
import { Emitter } from '../emitter'
import type { Holokit } from '../holokit'
import { pinchPoint } from '../interactions/geometry'
import type { Vec2 } from '../interactions/types'
import { moveObject, rollObject, rotateObject, scaleObject } from './transforms'

/** Which gestures may act on an object. All default to true. */
export interface StageObjectOptions {
  translate?: boolean
  rotate?: boolean
  scale?: boolean
  roll?: boolean
  minScale?: number
  maxScale?: number
}

export interface StageOptions extends StageObjectOptions {
  camera: Camera
  /**
   * How far from the hand's exact point (fraction of image width) an object still counts as
   * "under" it. Forgives shaky hands and objects with holes. Default 0.03; 0 for exact picking.
   */
  pickRadius?: number
  /** Track which object is under the hand when nothing is held (`stage.hovered`). Default true. */
  hover?: boolean
}

export type StageInteraction = 'grab' | 'rotate' | 'scale'

export interface StageEvents {
  /** The object under the hand changed (`object` is null when the hand left all objects). */
  hover: { type: 'hover'; object: Object3D | null; previous: Object3D | null }
  /** A gesture just locked onto an object. */
  select: { type: 'select'; object: Object3D; interaction: StageInteraction }
  /** A gesture on an object ended. */
  release: { type: 'release'; object: Object3D; interaction: StageInteraction }
}

export interface Stage {
  /** Register an object (or group; its meshes are hit-tested). Per-object options override stage defaults. */
  add(object: Object3D, options?: StageObjectOptions): Stage
  remove(object: Object3D): Stage
  /** Object currently under a hand while nothing is held. */
  readonly hovered: Object3D | null
  /** Objects currently held by a gesture. */
  readonly selected: ReadonlySet<Object3D>
  on<K extends keyof StageEvents>(event: K, cb: (e: StageEvents[K]) => void): () => void
  /** Unhook from the kit and release anything held. */
  dispose(): void
}

type Resolved = Required<StageObjectOptions>

const ring = Array.from({ length: 8 }, (_, i) => [Math.cos((i / 8) * Math.PI * 2), Math.sin((i / 8) * Math.PI * 2)] as const)
const visible = (o: Object3D) => {
  for (let p: Object3D | null = o; p; p = p.parent) if (!p.visible) return false
  return true
}

/**
 * Hit-tested control for several objects: a gesture acts on the object that was under the hand
 * when it started, and stays locked to it until released. Nearest object wins.
 *
 *     const stage = createStage(kit, { camera })
 *     stage.add(cube).add(sphere)
 *     stage.on('hover', ({ object }) => highlight(object))
 */
export function createStage(kit: Holokit, options: StageOptions): Stage {
  const { camera, pickRadius = 0.03, hover = true } = options
  const defaults: Resolved = {
    translate: options.translate ?? true,
    rotate: options.rotate ?? true,
    scale: options.scale ?? true,
    roll: options.roll ?? true,
    minScale: options.minScale ?? 0.1,
    maxScale: options.maxScale ?? 10,
  }

  const objects = new Map<Object3D, Resolved>()
  const events = new Emitter<StageEvents[keyof StageEvents]>()
  const raycaster = new Raycaster()
  const ndc = new Vector2()
  const offs: (() => void)[] = []
  const baseScale = new Vector3()

  const held = new Map<StageInteraction, Object3D>()
  let hovered: Object3D | null = null

  const emit = <K extends keyof StageEvents>(e: StageEvents[K]) => events.emit(e.type, e)

  // ── picking ────────────────────────────────────────────────────────────────
  const root = (hit: Object3D): Object3D | null => {
    for (let p: Object3D | null = hit; p; p = p.parent) if (objects.has(p)) return p
    return null
  }

  const cast = (nx: number, ny: number): { object: Object3D; distance: number } | null => {
    raycaster.setFromCamera(ndc.set(nx * 2 - 1, 1 - ny * 2), camera)
    for (const h of raycaster.intersectObjects([...objects.keys()], true)) {
      if (!(h.object as Mesh).isMesh || !visible(h.object)) continue
      const object = root(h.object)
      if (object) return { object, distance: h.distance }
    }
    return null
  }

  /** The nearest registered object under a normalized image point, or null. */
  const pick = (p: Vec2): Object3D | null => {
    for (const o of objects.keys()) o.updateWorldMatrix(true, true)
    camera.updateWorldMatrix(true, false)
    const exact = cast(p.x, p.y)
    if (exact || pickRadius <= 0) return exact?.object ?? null

    // Missed: try a ring around the point (circular on screen, so scale y by the aspect ratio).
    const aspect = (camera as PerspectiveCamera).aspect || 1
    let best: { object: Object3D; distance: number } | null = null
    for (const [cx, cy] of ring) {
      const h = cast(p.x + cx * pickRadius, p.y + cy * pickRadius * aspect)
      if (h && (!best || h.distance < best.distance)) best = h
    }
    return best?.object ?? null
  }

  const allows = (o: Object3D, key: 'translate' | 'rotate' | 'scale') => objects.get(o)![key]

  const lock = (interaction: StageInteraction, object: Object3D) => {
    held.set(interaction, object)
    setHover(null)
    emit<'select'>({ type: 'select', object, interaction })
  }

  const unlock = (interaction: StageInteraction) => {
    const object = held.get(interaction)
    if (!object) return
    held.delete(interaction)
    emit<'release'>({ type: 'release', object, interaction })
  }

  function setHover(next: Object3D | null) {
    if (next === hovered) return
    const previous = hovered
    hovered = next
    emit<'hover'>({ type: 'hover', object: next, previous })
  }

  // ── interactions ───────────────────────────────────────────────────────────
  offs.push(
    kit.on('grab:start', (e) => {
      const o = pick(e.position)
      if (o && allows(o, 'translate')) lock('grab', o)
    }),
    kit.on('grab:update', (e) => {
      const o = held.get('grab')
      if (o) moveObject(camera, o, e.position.x - e.delta.x, e.position.y - e.delta.y, e.position.x, e.position.y)
    }),
    kit.on('grab:end', () => unlock('grab')),

    kit.on('rotate:start', (e) => {
      const o = pick(e.position)
      if (o && allows(o, 'rotate')) lock('rotate', o)
    }),
    kit.on('rotate:update', (e) => {
      const o = held.get('rotate')
      if (o) rotateObject(camera, o, e.delta.yaw, e.delta.pitch)
    }),
    kit.on('rotate:end', () => unlock('rotate')),

    kit.on('scale:start', (e) => {
      // Between the hands first; otherwise whichever hand is on an object (nearer one if both).
      const o = pick(e.center) ?? nearest([pick(e.points.left), pick(e.points.right)])
      if (!o || !(allows(o, 'scale') || allows(o, 'translate'))) return
      baseScale.copy(o.scale)
      lock('scale', o)
    }),
    kit.on('scale:update', (e) => {
      const o = held.get('scale')
      if (!o) return
      const opts = objects.get(o)!
      if (opts.scale) scaleObject(o, baseScale, e.scale, opts.minScale, opts.maxScale)
      if (opts.roll) rollObject(camera, o, e.deltaRotation)
      if (opts.translate) moveObject(camera, o, e.center.x - e.centerDelta.x, e.center.y - e.centerDelta.y, e.center.x, e.center.y)
    }),
    kit.on('scale:end', () => unlock('scale')),
  )

  function nearest(candidates: (Object3D | null)[]): Object3D | null {
    const cam = new Vector3()
    camera.getWorldPosition(cam)
    let best: Object3D | null = null
    let bestD = Infinity
    for (const c of candidates) {
      if (!c) continue
      const d = c.getWorldPosition(new Vector3()).distanceTo(cam)
      if (d < bestD) (best = c), (bestD = d)
    }
    return best
  }

  // ── hover ──────────────────────────────────────────────────────────────────
  if (hover) {
    offs.push(
      kit.onFrame((frame) => {
        if (held.size > 0) return
        setHover(nearest(frame.hands.map((hand) => pick(pinchPoint(hand)))))
      }),
    )
  }

  const stage: Stage = {
    add(object, o = {}) {
      objects.set(object, { ...defaults, ...stripUndefined(o) })
      return stage
    },
    remove(object) {
      objects.delete(object)
      for (const [i, held_] of [...held]) if (held_ === object) unlock(i)
      if (hovered === object) setHover(null)
      return stage
    },
    get hovered() {
      return hovered
    },
    get selected() {
      return new Set(held.values())
    },
    on(event, cb) {
      return events.on(event, cb as (e: StageEvents[keyof StageEvents]) => void)
    },
    dispose() {
      offs.forEach((off) => off())
      for (const i of [...held.keys()]) unlock(i)
      setHover(null)
      objects.clear()
      events.clear()
    },
  }
  return stage
}

function stripUndefined<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>
}
