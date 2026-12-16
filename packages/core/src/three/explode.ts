import { Box3, Matrix3, Matrix4, Quaternion, Vector3, type Mesh, type Object3D } from 'three'

export interface ExplodeViewOptions {
  /**
   * Which nodes count as parts. Default: `findParts`, i.e. the children of the first node in the
   * hierarchy that branches. Return the nodes to separate (each is moved as a whole).
   */
  parts?: (root: Object3D) => Object3D[]
  /**
   * Go this many levels deeper into the hierarchy for the parts: 1 = the children of the first
   * branching node, 2 = their children, and so on (a node without children stays one part).
   * Overrides the automatic choice; ignored when `parts` or `names` is given.
   */
  depth?: number
  /**
   * Pick parts by node name instead: every node whose name contains one of these (case-insensitive)
   * is a part, e.g. `['Engine', 'Wheel']`. Ignored when `parts` is given.
   */
  names?: string[]
  /**
   * How far parts travel at full explosion, as a multiple of each part's distance from the
   * model's center (1.5 = a part 1 unit from the center ends up 2.5 units away). Default 1.5.
   */
  spread?: number
  /**
   * Extra distance every part travels, as a fraction of the model's size, so parts near the
   * middle still separate. Default 0.15.
   */
  separation?: number
  /**
   * `'radial'` pushes parts away from the model's center (default). `'x' | 'y' | 'z'` pulls them
   * apart along one axis of the model, like an exploded stack.
   */
  axis?: 'radial' | 'x' | 'y' | 'z'
  /**
   * With a stage: while the model is taken apart, a pinch on one part pulls it out as its own object
   * (move, rotate, scale it independently). Default true.
   */
  grabParts?: boolean
  /**
   * A pulled-out part dropped within this distance of its place (as a fraction of the model's size)
   * snaps back into the model. 0 turns snapping off. Default 0.12.
   */
  snap?: number
}

export interface ExplodedView {
  /** The nodes being moved. Fewer than 2 means there is nothing to explode. */
  readonly parts: readonly Object3D[]
  /** 0 = assembled, 1 = fully exploded. Setting it moves the parts (clamped to 0..1). */
  amount: number
  /** The part that contains `node` (a mesh, say), or null. */
  partOf(node: Object3D): Object3D | null
  /** Model size (its largest dimension) in the model's own units. */
  readonly size: number
  /**
   * Pull a part out of the model so it can be moved on its own: it is re-parented to `to` (default:
   * the model's parent) keeping its look and place. False if it can't be (no parent to give it to).
   */
  detach(part: Object3D, to?: Object3D): boolean
  /** Put a pulled-out part back in the model, in its place for the current `amount`. */
  attach(part: Object3D): void
  /** Whether a part is currently pulled out. */
  isDetached(part: Object3D): boolean
  /** World position where a part sits in the model right now (for snapping back). */
  homeOf(part: Object3D, out: Vector3): Vector3
  /** Everything back to assembled: pulled-out parts return and every part's turn and scale are undone. */
  reset(): void
  /** Back to assembled; the view must not be used afterwards. */
  dispose(): void
}

const isMesh = (o: Object3D): o is Mesh => (o as Mesh).isMesh === true

function hasMesh(o: Object3D): boolean {
  let found = false
  o.traverse((c) => {
    if (isMesh(c)) found = true
  })
  return found
}

const meshCount = (o: Object3D): number => {
  let n = 0
  o.traverse((c) => {
    if (isMesh(c)) n++
  })
  return n
}

/** Walk down single-child wrapper chains (scene roots, armatures, `Sketchfab_model`...) to a node that branches or is a mesh. */
function skipWrappers(node: Object3D): Object3D {
  while (!isMesh(node) && node.children.length === 1) node = node.children[0]!
  return node
}

/** The mesh-bearing children of a node: the next level of the hierarchy. */
const childrenOf = (node: Object3D): Object3D[] => node.children.filter(hasMesh)

/**
 * The default notion of "parts": walk down any chain of single-child wrapper nodes until the
 * hierarchy branches and take the children there. If one of them holds most of the model (over
 * half of all meshes: a whole station hull next to loose solar panels, say), it is opened up too,
 * so its sub-assemblies become parts instead of one giant lump. `depth` forces a level instead.
 * Only subtrees that contain a mesh count, so edge lines, lights and empty groups are ignored.
 */
export function findParts(root: Object3D, options: { depth?: number } = {}): Object3D[] {
  const start = skipWrappers(root)
  let parts = isMesh(start) ? (start === root ? [] : [start]) : childrenOf(start)

  if (options.depth !== undefined) {
    for (let level = 1; level < options.depth; level++) {
      parts = parts.flatMap((p) => {
        const inner = childrenOf(skipWrappers(p))
        return inner.length > 0 && !(inner.length === 1 && inner[0] === p) ? inner : [p]
      })
    }
    return parts
  }

  for (let i = 0; i < 6; i++) {
    const counts = parts.map(meshCount)
    const total = counts.reduce((a, b) => a + b, 0)
    const big = counts.findIndex((c) => c * 2 > total)
    if (big < 0) break
    const inner = childrenOf(skipWrappers(parts[big]!)).filter((c) => c !== parts[big])
    if (inner.length < 2 && !(inner.length === 1 && parts.length > 1)) break // nothing to open up
    parts = [...parts.slice(0, big), ...inner, ...parts.slice(big + 1)]
  }
  return parts
}

/** Nodes whose name contains one of `names` (case-insensitive); a matched node's own children are not searched. */
function findByName(root: Object3D, names: string[]): Object3D[] {
  const wanted = names.map((n) => n.toLowerCase())
  const found: Object3D[] = []
  const visit = (o: Object3D) => {
    if (o !== root && wanted.some((n) => o.name.toLowerCase().includes(n)) && hasMesh(o)) return void found.push(o)
    o.children.forEach(visit)
  }
  visit(root)
  return found
}

const meshToRoot = new Matrix4()
const meshBox = new Box3()

/**
 * A part's bounds in the root's local space. Measured mesh by mesh through `root^-1 * mesh.world`,
 * so the root's own position, rotation and scale cancel out exactly (a world-space box would
 * inflate differently depending on how the model happens to be turned).
 */
function boundsInRoot(part: Object3D, rootInverse: Matrix4): Box3 {
  const box = new Box3()
  part.traverse((o) => {
    if (!isMesh(o)) return
    const g = o.geometry
    if (!g.boundingBox) g.computeBoundingBox()
    if (!g.boundingBox) return
    meshToRoot.multiplyMatrices(rootInverse, o.matrixWorld)
    box.union(meshBox.copy(g.boundingBox).applyMatrix4(meshToRoot))
  })
  return box
}

const AXES = { x: new Vector3(1, 0, 0), y: new Vector3(0, 1, 0), z: new Vector3(0, 0, 1) }

/** Evenly spread directions on a sphere, for parts that sit exactly at the center. */
function spiral(i: number, n: number): Vector3 {
  const y = n > 1 ? 1 - (i / (n - 1)) * 2 : 1
  const r = Math.sqrt(Math.max(0, 1 - y * y))
  const theta = Math.PI * (3 - Math.sqrt(5)) * i
  return new Vector3(Math.cos(theta) * r, y, Math.sin(theta) * r)
}

/**
 * Take a model apart: parts slide outward by `amount` (0..1) in the model's own frame, so it keeps
 * working however the model is moved, rotated or scaled. Attach it to the model at rest (assembled).
 *
 *     const view = createExplodedView(model.object)
 *     view.amount = 0.6
 */
export function createExplodedView(root: Object3D, options: ExplodeViewOptions = {}): ExplodedView {
  const { spread = 1.5, separation = 0.15, axis = 'radial' } = options
  const pick = options.parts ?? (options.names ? (r: Object3D) => findByName(r, options.names!) : (r: Object3D) => findParts(r, { depth: options.depth }))
  const parts = pick(root).filter((p) => p !== root && p.parent)

  // Everything is measured in the root's local space, at rest.
  root.updateWorldMatrix(true, true)
  const rootInverse = root.matrixWorld.clone().invert()
  const boxes = parts.map((p) => boundsInRoot(p, rootInverse))
  const whole = new Box3()
  for (const b of boxes) whole.union(b)
  const center = whole.getCenter(new Vector3())
  const size = Math.max(...whole.getSize(new Vector3()).toArray(), 1e-6)

  const rest = parts.map((p) => p.position.clone())
  const travel = parts.map((part, i) => {
    const offset = boxes[i]!.getCenter(new Vector3()).sub(center)
    let d: Vector3
    if (axis === 'radial') {
      const dist = offset.length()
      const dir = dist > size * 0.02 ? offset.clone().divideScalar(dist) : spiral(i, parts.length)
      d = offset.clone().multiplyScalar(spread).addScaledVector(dir, size * separation)
    } else {
      const a = AXES[axis]
      const along = offset.dot(a)
      const sign = Math.abs(along) > size * 0.02 ? Math.sign(along) : i % 2 === 0 ? 1 : -1
      d = a.clone().multiplyScalar(along * spread + sign * size * separation)
    }
    // Into the part's parent space, so it can be applied to `part.position`.
    const parentToRoot = rootInverse.clone().multiply(part.parent!.matrixWorld)
    return d.applyMatrix3(new Matrix3().setFromMatrix4(parentToRoot).invert())
  })

  const restQuat = parts.map((p) => p.quaternion.clone())
  const restScale = parts.map((p) => p.scale.clone())
  const homes = parts.map((p) => p.parent!)
  const free = new Set<number>()
  let amount = 0
  const place = (i: number) => parts[i]!.position.copy(rest[i]!).addScaledVector(travel[i]!, amount)
  const apply = () => {
    for (let i = 0; i < parts.length; i++) if (!free.has(i)) place(i)
  }

  const attach = (part: Object3D) => {
    const i = parts.indexOf(part)
    if (i < 0 || !free.delete(i)) return
    homes[i]!.attach(part)
    part.quaternion.copy(restQuat[i]!)
    part.scale.copy(restScale[i]!)
    place(i)
  }

  const view: ExplodedView = {
    parts,
    get amount() {
      return amount
    },
    set amount(value: number) {
      amount = Math.min(1, Math.max(0, value))
      apply()
    },
    partOf(node) {
      for (let n: Object3D | null = node; n; n = n.parent) if (parts.includes(n)) return n
      return null
    },
    size,
    detach(part, to = root.parent ?? undefined) {
      const i = parts.indexOf(part)
      if (i < 0 || free.has(i) || !to) return false
      to.attach(part)
      free.add(i)
      return true
    },
    attach,
    isDetached(part) {
      const i = parts.indexOf(part)
      return i >= 0 && free.has(i)
    },
    homeOf(part, out) {
      const i = parts.indexOf(part)
      homes[i]!.updateWorldMatrix(true, false)
      return homes[i]!.localToWorld(out.copy(rest[i]!).addScaledVector(travel[i]!, amount))
    },
    reset() {
      for (const p of [...free].map((i) => parts[i]!)) attach(p)
      parts.forEach((p, i) => (p.quaternion.copy(restQuat[i]!), p.scale.copy(restScale[i]!)))
      view.amount = 0
    },
    dispose() {
      view.reset()
    },
  }
  return view
}
