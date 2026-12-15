import { Box3, Matrix3, Matrix4, Vector3, type Mesh, type Object3D } from 'three'

export interface ExplodeViewOptions {
  /**
   * Which nodes count as parts. Default: `findParts`, i.e. the children of the first node in the
   * hierarchy that branches. Return the nodes to separate (each is moved as a whole).
   */
  parts?: (root: Object3D) => Object3D[]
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
}

export interface ExplodedView {
  /** The nodes being moved. Fewer than 2 means there is nothing to explode. */
  readonly parts: readonly Object3D[]
  /** 0 = assembled, 1 = fully exploded. Setting it moves the parts (clamped to 0..1). */
  amount: number
  /** Back to assembled. */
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

/**
 * The default notion of "parts": walk down any chain of single-child wrapper nodes (scene roots,
 * armatures, `Sketchfab_model` nodes...) until the hierarchy branches, and take the children there.
 * Only subtrees that contain a mesh count, so edge lines, lights and empty groups are ignored.
 */
export function findParts(root: Object3D): Object3D[] {
  let node = root
  while (!isMesh(node) && node.children.length === 1) node = node.children[0]!
  const candidates = isMesh(node) ? (node === root ? [] : [node]) : node.children
  return candidates.filter(hasMesh)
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
  const parts = (options.parts ?? findParts)(root).filter((p) => p !== root && p.parent)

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

  let amount = 0
  const apply = () => {
    for (let i = 0; i < parts.length; i++) parts[i]!.position.copy(rest[i]!).addScaledVector(travel[i]!, amount)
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
    reset() {
      view.amount = 0
    },
    dispose() {
      view.amount = 0
    },
  }
  return view
}
