import { Box3, BoxGeometry, Group, InstancedMesh, LineSegments, Mesh, MeshBasicMaterial, MeshStandardMaterial, PerspectiveCamera, ShaderMaterial, SphereGeometry, Vector3 } from 'three'
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AirHands, pinchPoint } from '../src'
import { createStage, glow, loadModel } from '../src/three'
import { MockSource, makeFrame, makeHand } from '../src/testing'
import { makeGlb, makeGltfText } from './glb'

const sizeOf = (box: Box3) => box.getSize(new Vector3())
const centerOf = (box: Box3) => box.getCenter(new Vector3())
const parse = (data: ArrayBuffer | string): Promise<GLTF> => new GLTFLoader().parseAsync(data, '')
const emptyGltf = (): GLTF => ({ scene: new Group(), scenes: [], animations: [], cameras: [], asset: {}, parser: {} as never, userData: {} })

afterEach(() => vi.restoreAllMocks())

// Browsers have ProgressEvent; three's FileLoader constructs one when reading an embedded data-URI buffer.
if (typeof ProgressEvent === 'undefined') {
  ;(globalThis as Record<string, unknown>).ProgressEvent = class extends Event {
    lengthComputable: boolean
    loaded: number
    total: number
    constructor(type: string, init: { lengthComputable?: boolean; loaded?: number; total?: number } = {}) {
      super(type)
      this.lengthComputable = init.lengthComputable ?? false
      this.loaded = init.loaded ?? 0
      this.total = init.total ?? 0
    }
  }
}

describe('loadModel: sources', () => {
  it('loads a .glb from an ArrayBuffer', async () => {
    const model = await loadModel(makeGlb())
    expect(model.object).toBeInstanceOf(Group)
    expect(model.stats).toEqual({ meshes: 1, triangles: 12 })
    expect(model.animations).toEqual([])
    expect(model.warnings).toEqual([])
  })

  it('loads from a File and a Blob', async () => {
    const bytes = makeGlb()
    const fromFile = await loadModel(new File([bytes], 'box.glb'))
    const fromBlob = await loadModel(new Blob([bytes]))
    expect(fromFile.stats.triangles).toBe(12)
    expect(fromBlob.stats.triangles).toBe(12)
  })

  it('loads from a typed-array view that is a slice of a bigger buffer', async () => {
    const glb = new Uint8Array(makeGlb())
    const padded = new Uint8Array(glb.length + 40)
    padded.set(glb, 17)
    const model = await loadModel(padded.subarray(17, 17 + glb.length))
    expect(model.stats.meshes).toBe(1)
  })

  it('loads a text .gltf with an embedded buffer', async () => {
    const model = await loadModel(new File([makeGltfText()], 'box.gltf'))
    expect(model.stats.triangles).toBe(12)
  })

  it('sends URLs through the (injectable) loader and reports progress', async () => {
    const gltf = await parse(makeGlb())
    const seen: string[] = []
    const progress: (number | null)[] = []
    const loader = {
      loadAsync: async (url: string, onProgress?: (e: ProgressEvent) => void) => {
        seen.push(url)
        onProgress?.({ lengthComputable: true, loaded: 50, total: 100 } as ProgressEvent)
        onProgress?.({ lengthComputable: false, loaded: 5, total: 0 } as ProgressEvent)
        return gltf
      },
      parseAsync: async () => {
        throw new Error('should not parse bytes for a URL')
      },
    }
    const model = await loadModel('https://example.com/robot.glb', { loader, onProgress: (f) => progress.push(f) })
    expect(seen).toEqual(['https://example.com/robot.glb'])
    expect(progress).toEqual([0.5, null])
    expect(model.gltf).toBe(gltf)
    await loadModel(new URL('https://example.com/b.glb'), { loader })
    expect(seen[1]).toBe('https://example.com/b.glb')
  })
})

describe('loadModel: normalization', () => {
  it('centers on the origin and scales the largest dimension to 1.5 by default', async () => {
    const { bounds, object } = await loadModel(makeGlb()) // 2x4x6, centered at x=10
    const dims = sizeOf(bounds)
    expect(dims.x).toBeCloseTo(0.5, 5)
    expect(dims.y).toBeCloseTo(1, 5)
    expect(dims.z).toBeCloseTo(1.5, 5)
    const c = centerOf(bounds)
    expect([c.x, c.y, c.z].map((v) => Math.abs(v) < 1e-6)).toEqual([true, true, true])
    // The wrapper itself is untouched, so the app can move/scale it freely.
    expect(object.position.toArray()).toEqual([0, 0, 0])
    expect(object.scale.toArray()).toEqual([1, 1, 1])
  })

  it('honors size, center: bottom, and the opt-outs', async () => {
    const big = await loadModel(makeGlb(), { size: 6 })
    expect(sizeOf(big.bounds).z).toBeCloseTo(6, 5)

    const grounded = await loadModel(makeGlb(), { center: 'bottom' })
    expect(grounded.bounds.min.y).toBeCloseTo(0, 6)
    expect(centerOf(grounded.bounds).x).toBeCloseTo(0, 6)

    const authored = await loadModel(makeGlb(), { size: false, center: false })
    expect(sizeOf(authored.bounds).z).toBeCloseTo(6, 5)
    expect(centerOf(authored.bounds).x).toBeCloseTo(10, 5)
  })

  it('stays normalized after the app moves and scales the wrapper', async () => {
    const { object } = await loadModel(makeGlb())
    object.position.set(1, 2, 3)
    object.scale.setScalar(2)
    object.updateMatrixWorld(true)
    const box = new Box3().setFromObject(object, true)
    expect(sizeOf(box).z).toBeCloseTo(3, 5)
    expect(centerOf(box).toArray().map((v) => +v.toFixed(5))).toEqual([1, 2, 3])
  })
})

describe('loadModel: look', () => {
  it('original keeps the authored materials', async () => {
    const { object } = await loadModel(makeGlb())
    let material: unknown
    object.traverse((o) => (o as Mesh).isMesh && (material = (o as Mesh).material))
    expect(material).toBeInstanceOf(MeshStandardMaterial)
  })

  it('hologram re-skins every mesh with one shared material, plus edge lines, and glow() lights it all', async () => {
    const { object } = await loadModel(makeGlb(), { look: 'hologram', color: 0xff0000 })
    const materials = new Set<unknown>()
    let lines = 0
    object.traverse((o) => {
      if ((o as Mesh).isMesh) materials.add((o as Mesh).material)
      if ((o as LineSegments).isLineSegments) lines++
    })
    expect(materials.size).toBe(1)
    const [m] = [...materials] as ShaderMaterial[]
    expect(m).toBeInstanceOf(ShaderMaterial)
    expect(m!.uniforms.uColor!.value.r).toBeCloseTo(1, 5)
    expect(lines).toBe(1)

    glow(object, 0.8)
    expect(m!.uniforms.uGlow!.value).toBe(0.8)
  })

  it('edges: false skips the edge lines', async () => {
    const { object } = await loadModel(makeGlb(), { look: 'hologram', edges: false })
    let lines = 0
    object.traverse((o) => (o as LineSegments).isLineSegments && lines++)
    expect(lines).toBe(0)
  })

  it("edges 'auto' skips edge lines on dense models; true forces them; small models keep them", async () => {
    const dense = () => {
      const scene = new Group()
      scene.add(new Mesh(new SphereGeometry(1, 128, 96), new MeshBasicMaterial())) // 24,576 triangles
      const loader = { loadAsync: async () => ({ ...emptyGltf(), scene }), parseAsync: async () => emptyGltf() }
      return loader
    }
    const lines = (m: { object: Group }) => {
      let n = 0
      m.object.traverse((o) => (o as LineSegments).isLineSegments && n++)
      return n
    }
    expect(lines(await loadModel('d.glb', { loader: dense(), look: 'hologram' }))).toBe(0)
    expect(lines(await loadModel('d.glb', { loader: dense(), look: 'hologram', edges: true }))).toBe(1)
    expect(lines(await loadModel(makeGlb(), { look: 'hologram' }))).toBe(1) // 12 triangles: edges drawn by default
  })

  it('leaves instanced meshes alone and says so', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const scene = new Group()
    const original = new MeshBasicMaterial()
    scene.add(new InstancedMesh(new BoxGeometry(1, 1, 1), original, 2))
    scene.add(new Mesh(new BoxGeometry(1, 1, 1), new MeshBasicMaterial()))
    const loader = { loadAsync: async () => ({ ...emptyGltf(), scene }), parseAsync: async () => emptyGltf() }
    const model = await loadModel('x.glb', { loader, look: 'hologram' })
    expect(model.warnings).toHaveLength(1)
    expect(warn).toHaveBeenCalledOnce()
    expect((scene.children[0] as Mesh).material).toBe(original)
    expect(((scene.children[1] as Mesh).material as ShaderMaterial).isShaderMaterial).toBe(true)
  })
})

describe('loadModel: lifecycle and errors', () => {
  it('dispose() frees geometries and materials', async () => {
    const model = await loadModel(makeGlb(), { look: 'hologram' })
    const geometries: Mesh['geometry'][] = []
    model.object.traverse((o) => (o as Mesh).geometry && geometries.push((o as Mesh).geometry))
    const spies = geometries.map((g) => vi.spyOn(g, 'dispose'))
    model.dispose()
    expect(spies.length).toBeGreaterThan(1) // mesh + edge lines
    expect(spies.every((s) => s.mock.calls.length >= 1)).toBe(true)
  })

  it('rejects bad data with a clear message', async () => {
    await expect(loadModel(new ArrayBuffer(8))).rejects.toThrow(/airhands: could not load model/)
    await expect(loadModel(new Blob(['not a model']))).rejects.toThrow(/could not load model/)
  })

  it('rejects a model with no geometry', async () => {
    const loader = { loadAsync: async () => emptyGltf(), parseAsync: async () => emptyGltf() }
    await expect(loadModel('empty.glb', { loader })).rejects.toThrow(/no geometry/)
  })

  it('aborts before starting, and frees the result if aborted mid-load', async () => {
    const pre = new AbortController()
    pre.abort()
    await expect(loadModel(makeGlb(), { signal: pre.signal })).rejects.toMatchObject({ name: 'AbortError' })

    const mid = new AbortController()
    const gltf = await parse(makeGlb())
    const geometry = (gltf.scene.children[0] as Mesh).geometry
    const disposed = vi.spyOn(geometry, 'dispose')
    const loader = {
      loadAsync: async () => {
        mid.abort() // the user navigates away while the download is in flight
        return gltf
      },
      parseAsync: async () => gltf,
    }
    await expect(loadModel('slow.glb', { loader, signal: mid.signal })).rejects.toMatchObject({ name: 'AbortError' })
    expect(disposed).toHaveBeenCalled()
  })
})

describe('a loaded model is interactive', () => {
  it('a Stage hit-tests the model and pinch-drag moves its wrapper', async () => {
    const source = new MockSource()
    const kit = await AirHands.start({ source, smoothing: false })
    const camera = new PerspectiveCamera(50, 1, 0.1, 100)
    camera.position.set(0, 0, 5)
    camera.updateMatrixWorld()

    const model = await loadModel(makeGlb())
    const stage = createStage(kit, { camera })
    stage.add(model.object)

    // A pinch whose thumb/index midpoint sits at (x, y) in the image.
    const pinchAt = (x: number, y: number) => {
      const probe = makeHand('pinch')
      const mid = pinchPoint(probe)
      return makeHand('pinch', { dx: x - mid.x, dy: y - mid.y })
    }
    source.push(makeFrame(0, pinchAt(0.5, 0.5))) // center of the screen: over the model
    source.push(makeFrame(16, pinchAt(0.6, 0.5)))
    expect(stage.selected.has(model.object)).toBe(true)
    expect(model.object.position.x).toBeGreaterThan(0.3)

    // A pinch far from the model grabs nothing.
    source.push(makeFrame(32, makeHand('open')))
    source.push(makeFrame(48, pinchAt(0.05, 0.05)))
    expect(stage.selected.size).toBe(0)
  })
})
