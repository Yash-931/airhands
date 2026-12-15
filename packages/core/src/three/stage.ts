import { Box3, Raycaster, Vector2, Vector3, type Camera, type Mesh, type Object3D, type PerspectiveCamera } from 'three'
import { Emitter } from '../emitter'
import { createExplodedView, type ExplodedView, type ExplodeViewOptions } from './explode'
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
  /**
   * How precisely this object is hit-tested. `'mesh'` tests every triangle (exact, cost grows with
   * triangle count), `'bounds'` tests each mesh's bounding box (cheap, slightly generous). Default
   * `'auto'`: exact, unless the object has more than the stage's `boundsAbove` triangles.
   */
  hit?: 'auto' | 'mesh' | 'bounds'
  /**
   * Let two fists pulled apart take this object apart (an exploded view). `true` for the defaults,
   * or options (`parts`, `spread`, `separation`, `axis`). Needs a model with several parts.
   * Default false.
   */
  explode?: boolean | ExplodeViewOptions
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
  /** Hover is re-evaluated at most this often (ms); it raycasts, so this saves CPU. 0 = every frame. Default 33. */
  hoverIntervalMs?: number
  /** Objects with more triangles than this use `'bounds'` hit-testing when `hit` is `'auto'`. Default 100000. */
  boundsAbove?: number
}

export type StageInteraction = 'grab' | 'rotate' | 'scale' | 'explode'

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
  /**
   * The exploded view of an object registered with `explode`, created on first use, or `null` if
   * it has no explode option or fewer than 2 parts. Read or set `.amount` (0..1) from your own code.
   */
  explodedView(object: Object3D): ExplodedView | null
  on<K extends keyof StageEvents>(event: K, cb: (e: StageEvents[K]) => void): () => void
  /** Unhook from the kit and release anything held. */
  dispose(): void
}

type Resolved = Required<Omit<StageObjectOptions, 'hit' | 'explode'>> & { explode: false | ExplodeViewOptions }

interface Entry extends Resolved {
  hit: 'auto' | 'mesh' | 'bounds'
  mode: 'mesh' | 'bounds'
  /** Meshes under the object, for bounds hit-testing. Re-collected when the object's structure changes. */
  meshes: Mesh[]
  /** Structure signature (descendant count) the above was collected at. */
  nodes: number
  view?: ExplodedView
  viewNodes?: number
}

const resolveExplode = (v: StageObjectOptions['explode']): false | ExplodeViewOptions => (v === true ? {} : v || false)

function nodeCount(root: Object3D): number {
  let n = 0
  const stack: Object3D[] = [root]
  while (stack.length > 0) {
    const o = stack.pop()!
    n++
    for (const c of o.children) stack.push(c)
  }
  return n
}

const isMesh = (o: Object3D): o is Mesh => (o as Mesh).isMesh === true

function collect(root: Object3D): { meshes: Mesh[]; triangles: number } {
  const meshes: Mesh[] = []
  let triangles = 0
  root.traverse((o) => {
    if (!isMesh(o)) return
    meshes.push(o)
    const g = o.geometry
    triangles += (g.index ? g.index.count : (g.getAttribute('position')?.count ?? 0)) / 3
  })
  return { meshes, triangles }
}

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
  const { camera, pickRadius = 0.03, hover = true, hoverIntervalMs = 33, boundsAbove = 100_000 } = options
  const defaults: Resolved = {
    translate: options.translate ?? true,
    rotate: options.rotate ?? true,
    scale: options.scale ?? true,
    roll: options.roll ?? true,
    minScale: options.minScale ?? 0.1,
    maxScale: options.maxScale ?? 10,
    explode: resolveExplode(options.explode),
  }

  const objects = new Map<Object3D, Entry>()
  let exactRoots: Object3D[] = [] // hit-tested per triangle
  let boundsRoots: Entry[] = [] // hit-tested by bounding box, with their root in `boundsOwners`
  let boundsOwners: Object3D[] = []
  const worldBox = new Box3()
  const boxHit = new Vector3()
  const events = new Emitter<StageEvents[keyof StageEvents]>()
  const raycaster = new Raycaster()
  const ndc = new Vector2()
  const offs: (() => void)[] = []
  const baseScale = new Vector3()

  const held = new Map<StageInteraction, Object3D>()
  let hovered: Object3D | null = null
  let explodeBase = 0

  const emit = <K extends keyof StageEvents>(e: StageEvents[K]) => events.emit(e.type, e)

  // ── picking ────────────────────────────────────────────────────────────────
  const root = (hit: Object3D): Object3D | null => {
    for (let p: Object3D | null = hit; p; p = p.parent) if (objects.has(p)) return p
    return null
  }

  /** Re-collect an object's meshes if its structure changed since it was added (e.g. a model finished loading). */
  const refresh = (object: Object3D, entry: Entry): boolean => {
    const nodes = nodeCount(object)
    if (nodes === entry.nodes) return false
    const { meshes, triangles } = collect(object)
    entry.nodes = nodes
    entry.meshes = meshes
    const mode = entry.hit === 'auto' ? (triangles > boundsAbove ? 'bounds' : 'mesh') : entry.hit
    const modeChanged = mode !== entry.mode
    entry.mode = mode
    return modeChanged
  }

  /** The exploded view for an object, (re)built if the object's parts changed. */
  const viewFor = (object: Object3D, entry: Entry): ExplodedView | null => {
    if (!entry.explode) return null
    refresh(object, entry)
    if (entry.view && entry.viewNodes === entry.nodes) return entry.view
    const previous = entry.view?.amount ?? 0
    entry.view?.dispose() // back to assembled first, so the new view measures the rest pose
    const view = createExplodedView(object, entry.explode)
    if (view.parts.length < 2) {
      entry.view = undefined
      return null
    }
    view.amount = previous
    entry.view = view
    entry.viewNodes = entry.nodes
    return view
  }

  const rebuild = () => {
    exactRoots = []
    boundsRoots = []
    boundsOwners = []
    for (const [object, entry] of objects) {
      if (entry.mode === 'mesh') exactRoots.push(object)
      else (boundsRoots.push(entry), boundsOwners.push(object))
    }
  }

  const cast = (nx: number, ny: number): { object: Object3D; distance: number } | null => {
    raycaster.setFromCamera(ndc.set(nx * 2 - 1, 1 - ny * 2), camera)
    let best: { object: Object3D; distance: number } | null = null

    if (exactRoots.length > 0) {
      for (const h of raycaster.intersectObjects(exactRoots, true)) {
        if (!isMesh(h.object) || !visible(h.object)) continue
        const object = root(h.object)
        if (object) {
          best = { object, distance: h.distance }
          break
        }
      }
    }

    // Dense objects: one box test per mesh instead of one test per triangle.
    for (let i = 0; i < boundsRoots.length; i++) {
      for (const mesh of boundsRoots[i]!.meshes) {
        const g = mesh.geometry
        if (!g.boundingBox) g.computeBoundingBox()
        if (!g.boundingBox || !visible(mesh)) continue
        worldBox.copy(g.boundingBox).applyMatrix4(mesh.matrixWorld)
        if (!raycaster.ray.intersectBox(worldBox, boxHit)) continue
        const distance = raycaster.ray.origin.distanceTo(boxHit)
        if (!best || distance < best.distance) best = { object: boundsOwners[i]!, distance }
      }
    }
    return best
  }

  /** The nearest registered object under a normalized image point, or null. */
  const pick = (p: Vec2): Object3D | null => {
    let changed = false
    for (const [o, entry] of objects) {
      o.updateWorldMatrix(true, true)
      changed = refresh(o, entry) || changed
    }
    if (changed) rebuild()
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

  let lastHoverAt = -Infinity

  const lock = (interaction: StageInteraction, object: Object3D) => {
    held.set(interaction, object)
    setHover(null)
    emit<'select'>({ type: 'select', object, interaction })
  }

  const unlock = (interaction: StageInteraction) => {
    const object = held.get(interaction)
    if (!object) return
    held.delete(interaction)
    lastHoverAt = -Infinity // re-evaluate hover right after letting go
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

    kit.on('explode:start', (e) => {
      // Between the fists first; otherwise whichever fist is on an object (nearer one if both).
      const o = pick(e.center) ?? nearest([pick(e.points.left), pick(e.points.right)])
      const entry = o && objects.get(o)
      if (!o || !entry || !viewFor(o, entry)) return
      explodeBase = entry.view!.amount
      lock('explode', o)
    }),
    kit.on('explode:update', (e) => {
      const o = held.get('explode')
      const view = o && objects.get(o)?.view
      if (view) view.amount = explodeBase + e.amount
    }),
    kit.on('explode:end', () => unlock('explode')),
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
        if (frame.hands.length === 0) return setHover(null)
        // Hover raycasts, so re-check at most every `hoverIntervalMs` (and restart if the clock jumped back).
        const since = frame.timestamp - lastHoverAt
        if (since >= 0 && since < hoverIntervalMs) return
        lastHoverAt = frame.timestamp
        setHover(nearest(frame.hands.map((hand) => pick(pinchPoint(hand)))))
      }),
    )
  }

  const stage: Stage = {
    add(object, o = {}) {
      const { hit = 'auto', explode, ...rest } = stripUndefined(o)
      const { meshes, triangles } = collect(object)
      const mode = hit === 'auto' ? (triangles > boundsAbove ? 'bounds' : 'mesh') : hit
      objects.set(object, {
        ...defaults,
        ...rest,
        explode: explode === undefined ? defaults.explode : resolveExplode(explode),
        hit,
        mode,
        meshes,
        nodes: nodeCount(object),
      })
      rebuild()
      return stage
    },
    explodedView(object) {
      const entry = objects.get(object)
      return entry ? viewFor(object, entry) : null
    },
    remove(object) {
      objects.delete(object)
      rebuild()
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
      rebuild()
      events.clear()
    },
  }
  return stage
}

function stripUndefined<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>
}
