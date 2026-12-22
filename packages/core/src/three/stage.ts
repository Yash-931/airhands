import { Box3, Raycaster, Vector2, Vector3, type Camera, type Mesh, type Object3D, type PerspectiveCamera } from 'three'
import { Emitter } from '../emitter'
import { createExplodedView, type ExplodedView, type ExplodeViewOptions } from './explode'
import type { AirHands } from '../airhands'
import { pinchPoint } from '../interactions/geometry'
import type { Vec2 } from '../interactions/types'
import { depthFactor, moveObject, moveToDepth, rollObject, rotateObject, scaleObject, type DepthOptions } from './transforms'
import { depthOf } from './project'
import { Momentum, resolveInertia, type InertiaOptions, type ResolvedInertia } from './momentum'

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
  /**
   * Push/pull ("z") movement: while pinch-dragging, moving your hand toward the camera brings the object
   * closer, pulling it back sends it away (by how much bigger or smaller the hand looks). `true` for
   * the defaults, or options (`gain`, `deadZone`, `minFactor`, `maxFactor`, `invert`). Default false.
   */
  depth?: boolean | DepthOptions
  /**
   * Throwing physics: let go while moving and the object keeps going, slowing down. `true` turns on every
   * movement (slide, spin, twist, grow, push/pull) with its defaults; or choose and tune them
   * (`{ translate: { friction: 2 }, rotate: true, depth: false }`). A part pulled out of an exploded model
   * inherits it. Default false.
   */
  inertia?: boolean | InertiaOptions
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
  /**
   * Advance throwing physics on its own with `requestAnimationFrame` (only while something is coasting).
   * Set false to drive it yourself with `stage.update(dt)` from your render loop. Default true.
   */
  autoUpdate?: boolean
}

export type StageInteraction = 'grab' | 'rotate' | 'scale' | 'explode'

export interface StageEvents {
  /** The object under the hand changed (`object` is null when the hand left all objects). */
  hover: { type: 'hover'; object: Object3D | null; previous: Object3D | null }
  /** A gesture just locked onto an object. */
  select: { type: 'select'; object: Object3D; interaction: StageInteraction }
  /** A gesture on an object ended. */
  release: { type: 'release'; object: Object3D; interaction: StageInteraction }
  /** A part was pulled out of an exploded model; from now on it is an object of its own. */
  detach: { type: 'detach'; part: Object3D; object: Object3D }
  /** An object was let go while moving and is now coasting (`inertia`). */
  throw: { type: 'throw'; object: Object3D }
  /** A thrown object came to rest. */
  settle: { type: 'settle'; object: Object3D }
  /** A pulled-out part was dropped near its place and snapped back into the model. */
  attach: { type: 'attach'; part: Object3D; object: Object3D }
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
  /** The object under a viewport point (x, y in 0..1, y down), or null. Uses the stage's hit-testing and `pickRadius`. */
  pickAt(point: Vec2): Object3D | null
  /** Advance throwing physics by `dt` seconds. Only needed with `autoUpdate: false` (e.g. from `useFrame`). */
  update(dt: number): void
  /** Stop coasting immediately: for one object, or everything. Call it when you move objects yourself (e.g. a reset). */
  stopMotion(object?: Object3D): void
  /**
   * Change per-object options while running, e.g. `stage.configure({ inertia: true })` from a checkbox.
   * With `object`, only that object changes; without, the stage defaults change (objects added later get
   * them) and so does every object already added (including parts pulled out of a model). Covers
   * `translate`, `rotate`, `scale`, `roll`, `minScale`, `maxScale`, `depth` and `inertia`; hit-testing and
   * exploded-view options are fixed when an object is added.
   */
  configure(options: Pick<StageObjectOptions, 'translate' | 'rotate' | 'scale' | 'roll' | 'minScale' | 'maxScale' | 'depth' | 'inertia'>, object?: Object3D): void
  /**
   * The objects a path went through (e.g. a swipe's `path`), most-touched first, each with how many
   * of the path's points were over it. Use it to find what a gesture crossed, wherever it started.
   */
  pickAlong(path: readonly Vec2[]): { object: Object3D; hits: number }[]
  on<K extends keyof StageEvents>(event: K, cb: (e: StageEvents[K]) => void): () => void
  /** Unhook from the kit and release anything held. */
  dispose(): void
}

type Resolved = Required<Omit<StageObjectOptions, 'hit' | 'explode' | 'depth' | 'inertia'>> & { explode: false | ExplodeViewOptions; depth: false | DepthOptions; inertia: ResolvedInertia | false }

interface Entry extends Resolved {
  hit: 'auto' | 'mesh' | 'bounds'
  mode: 'mesh' | 'bounds'
  /** Meshes under the object, for bounds hit-testing. Re-collected when the object's structure changes. */
  meshes: Mesh[]
  /** Structure signature (descendant count) the above was collected at. */
  nodes: number
  view?: ExplodedView
  viewNodes?: number
  /** Rotate and scale about the object's own middle (set for parts pulled out of a model). */
  centered?: boolean
  /** For pulled-out parts: the scale they had when pulled out; min/max scale are multiples of it. */
  scaleRef?: number
}

const resolveDepth = (v: StageObjectOptions['depth']): false | DepthOptions => (v === true ? {} : v || false)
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
export function createStage(kit: AirHands, options: StageOptions): Stage {
  const { camera, pickRadius = 0.03, hover = true, hoverIntervalMs = 33, boundsAbove = 100_000 } = options
  const defaults: Resolved = {
    translate: options.translate ?? true,
    rotate: options.rotate ?? true,
    scale: options.scale ?? true,
    roll: options.roll ?? true,
    minScale: options.minScale ?? 0.1,
    maxScale: options.maxScale ?? 10,
    explode: resolveExplode(options.explode),
    depth: resolveDepth(options.depth),
    inertia: resolveInertia(options.inertia),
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
  let grabDepth = 1 // camera distance of the grabbed object when the grab began
  /** Parts pulled out of a model, and the model they belong to. */
  const freed = new Map<Object3D, { owner: Object3D; view: ExplodedView }>()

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

  type Hit = { object: Object3D; distance: number; mesh: Object3D }
  const cast = (nx: number, ny: number): Hit | null => {
    raycaster.setFromCamera(ndc.set(nx * 2 - 1, 1 - ny * 2), camera)
    let best: Hit | null = null

    if (exactRoots.length > 0) {
      for (const h of raycaster.intersectObjects(exactRoots, true)) {
        if (!isMesh(h.object) || !visible(h.object)) continue
        const object = root(h.object)
        if (object) {
          best = { object, distance: h.distance, mesh: h.object }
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
        if (!best || distance < best.distance) best = { object: boundsOwners[i]!, distance, mesh }
      }
    }
    return best
  }

  /** The nearest registered object under a normalized image point, or null. */
  const pick = (p: Vec2): Object3D | null => pickHit(p)?.object ?? null

  const pickHit = (p: Vec2): Hit | null => {
    let changed = false
    for (const [part, { view }] of freed) {
      if (view.isDetached(part)) continue // otherwise it was reattached from outside (view.reset())
      freed.delete(part)
      objects.delete(part)
      changed = true
    }
    for (const [o, entry] of objects) {
      o.updateWorldMatrix(true, true)
      changed = refresh(o, entry) || changed
    }
    if (changed) rebuild()
    camera.updateWorldMatrix(true, false)
    const exact = cast(p.x, p.y)
    if (exact || pickRadius <= 0) return exact

    // Missed: try a ring around the point (circular on screen, so scale y by the aspect ratio).
    const aspect = (camera as PerspectiveCamera).aspect || 1
    let best: Hit | null = null
    for (const [cx, cy] of ring) {
      const h = cast(p.x + cx * pickRadius, p.y + cy * pickRadius * aspect)
      if (h && (!best || h.distance < best.distance)) best = h
    }
    return best
  }

  const allows = (o: Object3D, key: 'translate' | 'rotate' | 'scale') => objects.get(o)![key]

  let lastHoverAt = -Infinity

  const lock = (interaction: StageInteraction, object: Object3D) => {
    momentum.stop(object) // grabbing something that is still coasting catches it
    momentum.sample(object, kit.frame.timestamp)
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
    // Let go while moving: keep going (once nothing else is holding it).
    if (interaction !== 'explode' && ![...held.values()].includes(object)) {
      const inertia = objects.get(object)?.inertia
      if (inertia && momentum.release(object, inertia)) {
        emit<'throw'>({ type: 'throw', object })
        ensureLoop()
      } else momentum.stop(object)
    }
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
      const h = pickHit(e.position)
      if (!h || !allows(h.object, 'translate')) return
      begin('grab', h)
      const held_ = held.get('grab')
      if (held_) grabDepth = depthOf(camera, held_.getWorldPosition(new Vector3()))
    }),
    kit.on('grab:update', (e) => {
      const o = held.get('grab')
      if (!o) return
      moveObject(camera, o, e.position.x - e.delta.x, e.position.y - e.delta.y, e.position.x, e.position.y)
      const depth = objects.get(o)?.depth
      if (depth) moveToDepth(camera, o, grabDepth * depthFactor(e.depth, depth)) // push/pull with the hand's distance
    }),
    kit.on('grab:end', () => end('grab')),

    kit.on('rotate:start', (e) => {
      const h = pickHit(e.position)
      if (h && allows(h.object, 'rotate')) begin('rotate', h)
    }),
    kit.on('rotate:update', (e) => {
      const o = held.get('rotate')
      if (o) centeredIf(o, () => rotateObject(camera, o, e.delta.yaw, e.delta.pitch))
    }),
    kit.on('rotate:end', () => end('rotate')),

    kit.on('scale:start', (e) => {
      // Between the hands first; otherwise whichever hand is on an object (nearer one if both).
      const h = pickHit(e.center) ?? nearestHit([pickHit(e.points.left), pickHit(e.points.right)])
      if (!h || !(allows(h.object, 'scale') || allows(h.object, 'translate'))) return
      begin('scale', h)
      baseScale.copy(held.get('scale')!.scale)
    }),
    kit.on('scale:update', (e) => {
      const o = held.get('scale')
      if (!o) return
      const opts = objects.get(o)!
      centeredIf(o, () => {
        // A part pulled out of a (normalized, perhaps tiny) model is limited relative to its own size, not to 0.1..10 absolute.
        const ref = opts.scaleRef ?? 1
        if (opts.scale) scaleObject(o, baseScale, e.scale, opts.minScale * ref, opts.maxScale * ref)
        if (opts.roll) rollObject(camera, o, e.deltaRotation)
      })
      if (opts.translate) moveObject(camera, o, e.center.x - e.centerDelta.x, e.center.y - e.centerDelta.y, e.center.x, e.center.y)
    }),
    kit.on('scale:end', () => end('scale')),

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

  /** Re-read an object's structure after parts were pulled out of it or put back. */
  const resync = (object: Object3D, entry: Entry) => {
    entry.nodes = nodeCount(object)
    entry.meshes = collect(object).meshes
    if (entry.viewNodes !== undefined) entry.viewNodes = entry.nodes
    rebuild()
  }

  /**
   * Lock onto what was hit. Taken apart, the single part under the hand is pulled out of the model
   * and becomes an object of its own, so it moves, turns and scales independently.
   */
  function begin(interaction: 'grab' | 'rotate' | 'scale', h: Hit) {
    const entry = objects.get(h.object)!
    const view = entry.explode && entry.explode.grabParts !== false ? entry.view : undefined
    const part = view && view.amount > 0.05 ? view.partOf(h.mesh) : null
    if (view && part && view.detach(part)) {
      const { translate, rotate, scale, roll, minScale, maxScale, hit, depth } = entry
      freed.set(part, { owner: h.object, view })
      stage.add(part, { translate, rotate, scale, roll, minScale, maxScale, hit, depth, explode: false })
      Object.assign(objects.get(part)!, { inertia: entry.inertia, centered: true, scaleRef: part.getWorldScale(new Vector3()).x > 0 ? part.scale.x : 1 })
      resync(h.object, entry)
      part.updateWorldMatrix(true, true)
      emit<'detach'>({ type: 'detach', part, object: h.object })
      return lock(interaction, part)
    }
    lock(interaction, h.object)
  }

  function end(interaction: 'grab' | 'rotate' | 'scale') {
    const o = held.get(interaction)
    unlock(interaction)
    if (!o || [...held.values()].includes(o) || momentum.isMoving(o)) return // a thrown part is checked when it settles
    trySnap(o)
  }

  /** A pulled-out part that is back near its place (or over the model) snaps into the model again. */
  function trySnap(o: Object3D) {
    const info = freed.get(o)
    if (!info) return
    const snap = objects.get(info.owner)?.explode
    const fraction = snap ? (snap.snap ?? 0.12) : 0
    if (fraction <= 0) return
    const scale = info.owner.getWorldScale(new Vector3()).x
    o.getWorldPosition(after)
    const nearSlot = after.distanceTo(info.view.homeOf(o, before)) <= fraction * info.view.size * scale
    // Dropped onto the model itself also counts: it goes to its slot (wherever the explosion has put it).
    // "On the model" means on a piece that is still there, so moving the model moves the target with it.
    const margin = 0.02 * info.view.size * scale
    const entry = objects.get(info.owner)!
    info.owner.updateWorldMatrix(true, true)
    center.setFromObject(o).getCenter(before)
    const onModel = entry.meshes.some((mesh) => {
      const g = mesh.geometry
      if (!g.boundingBox) g.computeBoundingBox()
      return !!g.boundingBox && worldBox.copy(g.boundingBox).applyMatrix4(mesh.matrixWorld).expandByScalar(margin).containsPoint(before)
    })
    if (!nearSlot && !onModel) return
    info.view.attach(o)
    freed.delete(o)
    objects.delete(o)
    resync(info.owner, objects.get(info.owner)!)
    emit<'attach'>({ type: 'attach', part: o, object: info.owner })
  }

  // ── throwing physics ───────────────────────────────────────────────────────
  const tw = new Vector3()
  const momentum = new Momentum(camera, {
    move(o, offset) {
      o.getWorldPosition(tw).add(offset)
      o.parent?.updateWorldMatrix(true, false)
      o.position.copy(o.parent ? o.parent.worldToLocal(tw) : tw)
    },
    turn: (o, axis, angle) => centeredIf(o, () => o.rotateOnWorldAxis(axis, angle)),
    grow(o, factor) {
      const e = objects.get(o)
      const ref = e?.scaleRef ?? 1
      const next = Math.min((e?.maxScale ?? 10) * ref, Math.max((e?.minScale ?? 0.1) * ref, o.scale.x * factor))
      centeredIf(o, () => o.scale.multiplyScalar(next / Math.max(o.scale.x, 1e-9)))
    },
    settled(o) {
      emit<'settle'>({ type: 'settle', object: o })
      trySnap(o)
    },
  })
  let raf = 0
  let lastTick = 0
  const canRaf = options.autoUpdate !== false && typeof requestAnimationFrame === 'function'
  function ensureLoop() {
    if (!canRaf || raf) return
    lastTick = performance.now()
    const loop = (now: number) => {
      stage.update(Math.min(0.1, (now - lastTick) / 1000))
      lastTick = now
      raf = momentum.isAnyMoving() ? requestAnimationFrame(loop) : 0
    }
    raf = requestAnimationFrame(loop)
  }

  /** Rotate/scale parts about their own middle; whole objects are left to turn about their origin. */
  const centeredIf = (o: Object3D, fn: () => void) => (objects.get(o)?.centered ? aroundCenter(o, fn) : fn())

  const center = new Box3()
  const pivot = new Vector3()
  const before = new Vector3()
  const after = new Vector3()
  /** Run a rotation/scale on a part so it turns about its own middle instead of its node origin. */
  function aroundCenter(part: Object3D, fn: () => void) {
    part.updateWorldMatrix(true, true)
    center.setFromObject(part).getCenter(before)
    pivot.copy(before)
    part.worldToLocal(pivot)
    fn()
    part.updateWorldMatrix(true, true)
    after.copy(pivot)
    part.localToWorld(after)
    after.sub(before).negate() // world shift that puts the middle back
    const parent = part.parent
    if (!parent) {
      part.position.add(after)
      return
    }
    parent.updateWorldMatrix(true, false)
    const origin = parent.worldToLocal(new Vector3())
    part.position.add(parent.worldToLocal(after).sub(origin))
  }

  /** Put every part pulled out of `owner` back into it (used when the model leaves the stage). */
  function returnParts(owner: Object3D) {
    for (const [part, info] of [...freed]) {
      if (info.owner !== owner) continue
      for (const [i, h] of [...held]) if (h === part) unlock(i)
      info.view.attach(part)
      freed.delete(part)
      objects.delete(part)
      if (part === hovered) setHover(null)
    }
  }

  function nearestHit(hits: (Hit | null)[]): Hit | null {
    let best: Hit | null = null
    for (const h of hits) if (h && (!best || h.distance < best.distance)) best = h
    return best
  }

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

  offs.push(
    // While something is held, note how it moves, so a release can throw it.
    kit.onFrame((frame) => {
      for (const o of new Set(held.values())) momentum.sample(o, frame.timestamp)
    }),
  )

  // ── hover ──────────────────────────────────────────────────────────────────
  if (hover) {
    offs.push(
      kit.onFrame((frame) => {
        if (held.size > 0) return
        // No hover while engage mode has nobody in control: it would promise a grab that cannot happen.
        if (frame.hands.length === 0 || !kit.engaged) return setHover(null)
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
      const { hit = 'auto', explode, depth, inertia, ...rest } = stripUndefined(o)
      const { meshes, triangles } = collect(object)
      const mode = hit === 'auto' ? (triangles > boundsAbove ? 'bounds' : 'mesh') : hit
      objects.set(object, {
        ...defaults,
        ...rest,
        explode: explode === undefined ? defaults.explode : resolveExplode(explode),
        depth: depth === undefined ? defaults.depth : resolveDepth(depth),
        inertia: inertia === undefined ? defaults.inertia : resolveInertia(inertia),
        hit,
        mode,
        meshes,
        nodes: nodeCount(object),
      })
      rebuild()
      return stage
    },
    pickAt: (point) => pick(point),
    pickAlong(path) {
      // Also test between the recorded points, so a fast sweep can't skip over a small object.
      const counts = new Map<Object3D, number>()
      for (let i = 0; i < path.length; i++) {
        const a = path[i]!
        const b = path[i + 1] ?? a
        const steps = i + 1 < path.length ? 4 : 1
        for (let k = 0; k < steps; k++) {
          const o = pick({ x: a.x + ((b.x - a.x) * k) / steps, y: a.y + ((b.y - a.y) * k) / steps })
          if (o) counts.set(o, (counts.get(o) ?? 0) + 1)
        }
      }
      return [...counts].map(([object, hits]) => ({ object, hits })).sort((x, y) => y.hits - x.hits)
    },
    explodedView(object) {
      const entry = objects.get(object)
      return entry ? viewFor(object, entry) : null
    },
    update: (dt) => momentum.update(dt),
    stopMotion: (object) => momentum.stop(object),
    configure(options, object) {
      const patch = stripUndefined(options)
      const apply = (target: Resolved) => {
        const { depth, inertia, ...plain } = patch
        Object.assign(target, plain)
        if (depth !== undefined) target.depth = resolveDepth(depth)
        if (inertia !== undefined) target.inertia = resolveInertia(inertia)
      }
      if (object) {
        const entry = objects.get(object)
        if (entry) apply(entry)
      } else {
        apply(defaults)
        for (const entry of objects.values()) apply(entry)
      }
      // Turning throwing off stops anything still coasting.
      if ('inertia' in patch && !patch.inertia) momentum.stop(object)
    },
    remove(object) {
      returnParts(object)
      objects.delete(object)
      rebuild()
      for (const [i, held_] of [...held]) if (held_ === object) unlock(i)
      momentum.stop(object)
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
      for (const o of [...objects.keys()]) returnParts(o)
      offs.forEach((off) => off())
      for (const i of [...held.keys()]) unlock(i)
      momentum.stop()
      if (raf) cancelAnimationFrame(raf)
      raf = 0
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
