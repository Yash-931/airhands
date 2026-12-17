import {
  Box3,
  EdgesGeometry,
  Group,
  LineBasicMaterial,
  LineSegments,
  AdditiveBlending,
  Vector3,
  type AnimationClip,
  type BufferGeometry,
  type Material,
  type Mesh,
  type Object3D,
  type Texture,
} from 'three'
import type { GLTF, GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { hologramMaterial, type HologramOptions } from './hologram'

/** Where a model comes from. A `File`/`Blob` (drag-and-drop, `<input type=file>`), raw bytes, or a URL. */
export type ModelSource = string | URL | Blob | ArrayBuffer | ArrayBufferView

export interface LoadModelOptions extends HologramOptions {
  /**
   * `'original'` keeps the model's own materials (add lights, or an environment map, so PBR materials
   * show up). `'hologram'` re-skins every mesh with the hologram look. Default `'original'`.
   */
  look?: 'original' | 'hologram'
  /**
   * Draw edge lines on a hologram look. Edges cost load time and one extra draw call per mesh, so
   * the default `'auto'` draws them unless the model has more than 20,000 triangles. `true`/`false` force it.
   */
  edges?: boolean | 'auto'
  /**
   * Scale the model so its largest dimension is this many world units, so any model lands at a
   * predictable size. `false` keeps the authored scale. Default 1.5.
   */
  size?: number | false
  /**
   * Where the model's origin goes: `'center'` (default) centers its bounds on the origin,
   * `'bottom'` centers it horizontally and rests it on y = 0, `false` leaves the authored origin.
   */
  center?: 'center' | 'bottom' | false
  /**
   * Use your own loader, e.g. a `GLTFLoader` with `DRACOLoader`, `KTX2Loader` or `MeshoptDecoder`
   * attached for compressed models. (They are not bundled here, to keep airhands small.)
   */
  loader?: Pick<GLTFLoader, 'loadAsync' | 'parseAsync'>
  /** Base path for resolving external resources of a `.gltf` given as bytes (not needed for `.glb`). */
  resourcePath?: string
  /** Download progress for URL sources, 0..1 (or `null` if the size is unknown). */
  onProgress?: (fraction: number | null) => void
  /** Cancel: the load rejects with an `AbortError` and anything already loaded is freed. */
  signal?: AbortSignal
}

export interface LoadedModel {
  /**
   * Add this to your scene and move/scale/rotate it freely: it starts with an identity transform,
   * and the centering/scaling lives on an inner node. Pass it to `createStage().add()` or `control()`.
   */
  object: Group
  /** The parsed glTF (scenes, cameras, extensions...). */
  gltf: GLTF
  /** Animation clips; drive them with a `THREE.AnimationMixer` on `object`. */
  animations: AnimationClip[]
  /** Bounds of the normalized model in `object`'s space. */
  bounds: Box3
  stats: { meshes: number; triangles: number }
  /** Non-fatal notes, e.g. meshes the hologram look had to leave alone. */
  warnings: string[]
  /** Free geometries, materials and textures. */
  dispose(): void
}

/**
 * Load a glTF/GLB model, ready to interact with: centered, scaled to a predictable size, and
 * optionally given the hologram look. Hosting and upload UI are up to your app.
 *
 *     const model = await loadModel(file, { look: 'hologram' })
 *     scene.add(model.object)
 *     stage.add(model.object)
 */
export async function loadModel(source: ModelSource, options: LoadModelOptions = {}): Promise<LoadedModel> {
  const { look = 'original', size = 1.5, center = 'center', signal } = options
  throwIfAborted(signal)

  const loader = options.loader ?? new (await import('three/addons/loaders/GLTFLoader.js')).GLTFLoader()
  throwIfAborted(signal)

  let gltf: GLTF
  try {
    if (typeof source === 'string' || source instanceof URL) {
      gltf = await loader.loadAsync(String(source), (e) => options.onProgress?.(e.lengthComputable ? e.loaded / e.total : null))
    } else {
      gltf = await loader.parseAsync(await toArrayBuffer(source), options.resourcePath ?? '')
    }
  } catch (err) {
    throw new Error(`airhands: could not load model: ${err instanceof Error ? err.message : String(err)}`)
  }

  const root = new Group()
  const holder = new Group()
  holder.add(gltf.scene)
  root.add(holder)

  // Normalize: measure in root space (identity), then scale/offset the inner holder so `root`
  // stays free for the app to transform.
  root.updateMatrixWorld(true)
  const box = new Box3().setFromObject(holder, true)
  if (box.isEmpty()) {
    disposeObject(root)
    throw new Error('airhands: the model has no geometry to show')
  }
  const dims = box.getSize(new Vector3())
  const middle = box.getCenter(new Vector3())
  const largest = Math.max(dims.x, dims.y, dims.z)
  const s = size === false || largest === 0 ? 1 : size / largest
  holder.scale.setScalar(s)
  if (center === 'center') holder.position.copy(middle).multiplyScalar(-s)
  else if (center === 'bottom') holder.position.set(-middle.x * s, -box.min.y * s, -middle.z * s)

  const stats = count(root)
  const warnings: string[] = []
  if (look === 'hologram') applyHologram(root, options, stats.triangles, warnings)
  for (const w of warnings) console.warn(`airhands: ${w}`)
  root.updateMatrixWorld(true)
  const model: LoadedModel = {
    object: root,
    gltf,
    animations: gltf.animations,
    bounds: new Box3().setFromObject(root, true),
    stats,
    warnings,
    dispose: () => disposeObject(root),
  }

  if (signal?.aborted) {
    model.dispose()
    throwIfAborted(signal)
  }
  return model
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new DOMException('Model load aborted', 'AbortError')
}

async function toArrayBuffer(source: Exclude<ModelSource, string | URL>): Promise<ArrayBuffer> {
  if (typeof Blob !== 'undefined' && source instanceof Blob) return source.arrayBuffer()
  if (ArrayBuffer.isView(source)) return source.buffer.slice(source.byteOffset, source.byteOffset + source.byteLength) as ArrayBuffer
  return source as ArrayBuffer
}

const isMesh = (o: Object3D): o is Mesh => (o as Mesh).isMesh === true

function meshes(root: Object3D): Mesh[] {
  const out: Mesh[] = []
  root.traverse((o) => {
    if (isMesh(o)) out.push(o)
  })
  return out
}

function count(root: Object3D): { meshes: number; triangles: number } {
  let triangles = 0
  const all = meshes(root)
  for (const m of all) {
    const g = m.geometry as BufferGeometry
    triangles += (g.index ? g.index.count : (g.getAttribute('position')?.count ?? 0)) / 3
  }
  return { meshes: all.length, triangles: Math.round(triangles) }
}

/** Re-skin every static mesh with one shared hologram material (so `glow()` lights the whole model). */
const EDGES_AUTO_MAX_TRIANGLES = 20_000

function applyHologram(root: Object3D, o: LoadModelOptions, triangles: number, warnings: string[]): void {
  const { color = 0x22d3ee, edgeOpacity = 0.6, edgeAngle = 20, scanlines } = o
  const edges = o.edges === undefined || o.edges === 'auto' ? triangles <= EDGES_AUTO_MAX_TRIANGLES : o.edges
  const material = hologramMaterial({ color, scanlines })
  const edgeMaterial = new LineBasicMaterial({ color, transparent: true, opacity: edgeOpacity, blending: AdditiveBlending, depthWrite: false })
  let skipped = 0

  for (const mesh of meshes(root)) {
    // The hologram shader has no skinning or instancing support, so it would show a frozen bind pose.
    if ((mesh as { isSkinnedMesh?: boolean }).isSkinnedMesh || (mesh as { isInstancedMesh?: boolean }).isInstancedMesh) {
      skipped++
      continue
    }
    disposeMaterials(mesh.material)
    mesh.material = material
    if (edges) {
      const lines = new LineSegments(new EdgesGeometry(mesh.geometry, edgeAngle), edgeMaterial)
      lines.userData.baseOpacity = edgeOpacity
      mesh.add(lines)
    }
  }
  if (skipped > 0) {
    warnings.push(`${skipped} skinned/instanced mesh(es) kept their original material; the hologram look cannot animate them.`)
  }
}

const TEXTURE_KEYS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap', 'alphaMap', 'bumpMap', 'envMap', 'lightMap', 'displacementMap']

function disposeMaterials(material: Material | Material[]): void {
  for (const m of Array.isArray(material) ? material : [material]) {
    for (const key of TEXTURE_KEYS) {
      const t = (m as unknown as Record<string, Texture | null | undefined>)[key]
      if (t && 'isTexture' in t) t.dispose()
    }
    m.dispose()
  }
}

function disposeObject(root: Object3D): void {
  root.traverse((o) => {
    const m = o as Mesh
    m.geometry?.dispose()
    if (m.material) disposeMaterials(m.material)
  })
}
