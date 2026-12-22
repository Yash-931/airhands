import { BoxGeometry, Color, Group, Object3D, PerspectiveCamera, Points, Scene, ShaderMaterial, Vector3, type BufferAttribute, type Line, type PointsMaterial } from 'three'
import { describe, expect, it } from 'vitest'
import { AirHands, createViewMapper, palmCenter } from '../src'
import { control, createHologram, depthOf, handOverlay, hologramMaterial, screenToWorld, videoBackground } from '../src/three'
import { MockSource, makeFrame, makeHand } from '../src/testing'

// Camera 5 units back looking down -Z. Half-height of the view at depth 5:
const camera = new PerspectiveCamera(50, 1, 0.1, 100)
camera.position.set(0, 0, 5)
camera.updateMatrixWorld()
const HALF = 5 * Math.tan((25 * Math.PI) / 180)

async function setup() {
  const source = new MockSource()
  const kit = await AirHands.start({
    source,
    smoothing: false,
    presets: { rotate: { gain: 1 }, scale: { aspect: 1 } },
  })
  return { source, kit }
}

const both = (t: number, spread: number, lift = 0) =>
  makeFrame(
    t,
    makeHand('pinch', { handedness: 'Left', dx: -spread, dy: -lift }),
    makeHand('pinch', { handedness: 'Right', dx: spread, dy: lift }),
  )

describe('projection helpers', () => {
  it('maps the image center to the camera axis and corners to the view edges', () => {
    const c = screenToWorld(camera, 0.5, 0.5, 5)
    expect(c.x).toBeCloseTo(0, 6)
    expect(c.y).toBeCloseTo(0, 6)
    expect(c.z).toBeCloseTo(0, 6)

    const tr = screenToWorld(camera, 1, 0, 5) // image top-right
    expect(tr.x).toBeCloseTo(HALF, 6)
    expect(tr.y).toBeCloseTo(HALF, 6)
  })

  it('measures depth along the view direction', () => {
    expect(depthOf(camera, new Vector3(0, 0, 0))).toBeCloseTo(5, 6)
    expect(depthOf(camera, new Vector3(3, 2, -5))).toBeCloseTo(10, 6)
  })
})

describe('control()', () => {
  it('pinch-drag moves the object by the matching world distance (and y is flipped)', async () => {
    const { source, kit } = await setup()
    const obj = new Object3D()
    control(kit, obj, { camera })

    source.push(makeFrame(0, makeHand('pinch')))
    source.push(makeFrame(16, makeHand('pinch', { dx: 0.1, dy: 0.05 })))

    expect(obj.position.x).toBeCloseTo(0.2 * HALF, 5) // 0.1 of the image width = 0.2 NDC
    expect(obj.position.y).toBeCloseTo(-0.1 * HALF, 5) // hand moved down => object moves down
    expect(obj.position.z).toBeCloseTo(0, 6)
  })

  it('moves objects correctly under a translated parent', async () => {
    const { source, kit } = await setup()
    const parent = new Group()
    parent.position.set(1, 0, 0)
    const obj = new Object3D()
    parent.add(obj)
    parent.updateMatrixWorld(true)
    control(kit, obj, { camera })

    source.push(makeFrame(0, makeHand('pinch')))
    source.push(makeFrame(16, makeHand('pinch', { dx: 0.1 })))
    expect(obj.position.x).toBeCloseTo(0.2 * HALF, 5) // local delta == world delta
    expect(obj.getWorldPosition(new Vector3()).x).toBeCloseTo(1 + 0.2 * HALF, 5)
  })

  it('fist-drag rotates around the camera up/right axes', async () => {
    const { source, kit } = await setup()
    const yaw = new Object3D()
    control(kit, yaw, { camera })
    source.push(makeFrame(0, makeHand('fist')))
    source.push(makeFrame(100, makeHand('fist')))
    source.push(makeFrame(116, makeHand('fist', { dx: 0.1 })))
    expect(yaw.rotation.y).toBeCloseTo(0.1, 5)
    expect(yaw.rotation.x).toBeCloseTo(0, 5)
  })

  it('two-hand pinch scales uniformly, clamps, and continues from the current scale', async () => {
    const { source, kit } = await setup()
    const obj = new Object3D()
    control(kit, obj, { camera, maxScale: 3 })

    source.push(both(0, 0.1))
    source.push(both(16, 0.2))
    expect(obj.scale.x).toBeCloseTo(2, 5)
    expect(obj.scale.y).toBeCloseTo(2, 5)

    source.push(both(32, 0.6)) // 6x the start, clamped
    expect(obj.scale.x).toBeCloseTo(3, 5)

    // Release, then a new gesture starts from the current scale.
    source.push(makeFrame(48, makeHand('open', { handedness: 'Left' }), makeHand('open', { handedness: 'Right' })))
    source.push(both(64, 0.1))
    source.push(both(80, 0.05)) // halved
    expect(obj.scale.x).toBeCloseTo(1.5, 5)
  })

  it('two-hand twist rolls around the view axis (clockwise on screen = negative z rotation)', async () => {
    const { source, kit } = await setup()
    const obj = new Object3D()
    control(kit, obj, { camera, scale: true })
    source.push(both(0, 0.2))
    source.push(both(16, 0.2, 0.2)) // right hand lower
    expect(obj.rotation.z).toBeCloseTo(-Math.PI / 4, 3)
  })

  it('options turn individual behaviors off', async () => {
    const { source, kit } = await setup()
    const obj = new Object3D()
    control(kit, obj, { camera, translate: false })
    source.push(makeFrame(0, makeHand('pinch')))
    source.push(makeFrame(16, makeHand('pinch', { dx: 0.1 })))
    expect(obj.position.x).toBe(0)
  })

  it('dispose() stops the object responding', async () => {
    const { source, kit } = await setup()
    const obj = new Object3D()
    const c = control(kit, obj, { camera })
    c.dispose()
    source.push(makeFrame(0, makeHand('pinch')))
    source.push(makeFrame(16, makeHand('pinch', { dx: 0.1 })))
    expect(obj.position.x).toBe(0)
  })

  it('disabling a preset on the kit stops control() from receiving that interaction', async () => {
    const { source, kit } = await setup()
    const obj = new Object3D()
    control(kit, obj, { camera })
    kit.disable('grab')
    source.push(makeFrame(0, makeHand('pinch')))
    source.push(makeFrame(16, makeHand('pinch', { dx: 0.1 })))
    expect(obj.position.x).toBe(0)
  })
})

describe('handOverlay()', () => {
  it('draws hand landmarks on a plane at the given depth and hides them when the hand leaves', async () => {
    const { source, kit } = await setup()
    const scene = new Group()
    const overlay = handOverlay(kit, scene, { camera, depth: 3 })
    expect(scene.children).toContain(overlay.group)

    source.push(makeFrame(0, makeHand('open')))
    const hand = overlay.group.children[0]!
    expect(hand.visible).toBe(true)
    const points = hand.children.find((c) => (c as Points).isPoints) as Points
    const pos = points.geometry.getAttribute('position') as BufferAttribute
    // Wrist is at image (0.5, 0.8): x centered, y 0.6 NDC below center.
    expect(pos.getX(0)).toBeCloseTo(0, 5)
    expect(pos.getY(0)).toBeCloseTo(-0.6 * 3 * Math.tan((25 * Math.PI) / 180), 5)
    expect(pos.getZ(0)).toBeCloseTo(camera.position.z - 3, 5)

    source.push(makeFrame(16))
    expect(hand.visible).toBe(false)

    overlay.dispose()
    expect(scene.children).not.toContain(overlay.group)
  })

  it('in engage mode, draws hands faint and fills a ring around the palm while the wake gesture is held', async () => {
    const source = new MockSource()
    const kit = await AirHands.start({ source, smoothing: false, engage: { holdMs: 200 } })
    const scene = new Group()
    const overlay = handOverlay(kit, scene, { camera, depth: 3 })
    let t = 0
    const push = () => source.push(makeFrame((t += 20), makeHand('open')))

    for (let i = 0; i < 6; i++) push() // the first frame only measures; five more fill half the ring
    const ring = overlay.group.getObjectByName('airhands-engage-ring')!
    expect(ring.visible).toBe(true)
    const fill = ring.children[1] as Line
    expect(fill.geometry.drawRange.count).toBe(33) // half of 64 steps, plus the starting point
    const palm = palmCenter(makeHand('open'))
    expect(ring.position.distanceTo(screenToWorld(camera, palm.x, palm.y, 3))).toBeLessThan(1e-9)
    const points = overlay.group.children[0]!.children.find((c) => (c as Points).isPoints) as Points
    expect((points.material as PointsMaterial).opacity).toBeCloseTo(0.3, 9)

    for (let i = 0; i < 6; i++) push()
    expect(kit.engaged).toBe(true)
    expect(ring.visible).toBe(false)
    expect((points.material as PointsMaterial).opacity).toBe(1)

    overlay.dispose()
    expect(scene.children).not.toContain(overlay.group)
  })

  it('engageFeedback: false keeps hands at full brightness and draws no ring', async () => {
    const source = new MockSource()
    const kit = await AirHands.start({ source, smoothing: false, engage: true })
    const overlay = handOverlay(kit, new Group(), { camera, engageFeedback: false })
    for (let t = 20; t <= 300; t += 20) source.push(makeFrame(t, makeHand('open')))
    expect(overlay.group.getObjectByName('airhands-engage-ring')).toBeUndefined()
    const points = overlay.group.children[0]!.children.find((c) => (c as Points).isPoints) as Points
    expect((points.material as PointsMaterial).opacity).toBe(1)
  })
})

describe('hologram', () => {
  it('createHologram builds a fresnel mesh plus an edge wireframe', () => {
    const g = createHologram(new BoxGeometry(1, 1, 1), { color: 0xff0000 })
    expect(g.children).toHaveLength(2)
    const mesh = g.children[0] as unknown as { material: ShaderMaterial }
    expect(mesh.material.uniforms.uColor!.value.r).toBeCloseTo(1, 5)
  })

  it('hologramMaterial animates itself on render', () => {
    const m = hologramMaterial()
    expect(m.uniforms.uTime!.value).toBe(0)
    ;(m.onBeforeRender as unknown as () => void)()
    expect(m.uniforms.uTime!.value).toBeGreaterThan(0)
  })
})

describe('videoBackground', () => {
  const fakeVideo = (w: number, h: number) =>
    ({
      videoWidth: w,
      videoHeight: h,
      readyState: 0,
      requestVideoFrameCallback: () => 1,
      cancelVideoFrameCallback: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
    }) as unknown as HTMLVideoElement

  /** Simulate the renderer calling the scene hook with a camera of the given aspect. */
  const render = (scene: Scene, aspect: number) =>
    (scene.onBeforeRender as unknown as (r: unknown, s: Scene, c: unknown) => void).call(scene, {}, scene, { aspect })

  it('sets the scene background and restores everything on dispose', () => {
    const scene = new Scene()
    const prior = new Color(0x123456)
    scene.background = prior
    const chained: string[] = []
    scene.onBeforeRender = () => void chained.push('prior hook')

    const bg = videoBackground(scene, fakeVideo(1280, 720))
    expect(scene.background).toBe(bg.texture)
    render(scene, 1)
    expect(chained).toEqual(['prior hook']) // the existing hook still runs

    bg.dispose()
    expect(scene.background).toBe(prior)
    render(scene, 1)
    expect(chained).toEqual(['prior hook', 'prior hook'])
  })

  it('cover + mirror: crops a wide video to the middle band and flips it', () => {
    const scene = new Scene()
    const { texture } = videoBackground(scene, fakeVideo(1280, 720))
    render(scene, 1)
    const rx = 1 / (16 / 9)
    expect(texture.repeat.x).toBeCloseTo(-rx, 9)
    expect(texture.repeat.y).toBe(1)
    // Left edge of the screen shows the right edge of the band, and vice versa.
    expect(texture.offset.x + texture.repeat.x * 0).toBeCloseTo(0.5 + rx / 2, 9)
    expect(texture.offset.x + texture.repeat.x * 1).toBeCloseTo(0.5 - rx / 2, 9)
  })

  it('cover without mirror, tall video, stretch, and re-fitting when the viewport changes', () => {
    const scene = new Scene()
    const plain = videoBackground(scene, fakeVideo(1280, 720), { mirror: false })
    render(scene, 1)
    expect(plain.texture.repeat.x).toBeCloseTo(1 / (16 / 9), 9)
    expect(plain.texture.offset.x).toBeCloseTo((1 - 1 / (16 / 9)) / 2, 9)
    render(scene, 16 / 9) // same aspect as the video: nothing cropped
    expect(plain.texture.repeat.x).toBeCloseTo(1, 9)
    expect(plain.texture.offset.x).toBeCloseTo(0, 9)
    plain.dispose()

    const tall = videoBackground(scene, fakeVideo(720, 1280), { mirror: false })
    render(scene, 16 / 9)
    expect(tall.texture.repeat.y).toBeCloseTo(9 / 16 / (16 / 9), 9)
    expect(tall.texture.repeat.x).toBe(1)
    tall.dispose()

    const stretch = videoBackground(scene, fakeVideo(1280, 720), { fit: 'stretch' })
    render(scene, 1)
    expect(stretch.texture.repeat.x).toBe(-1)
    expect(stretch.texture.offset.x).toBe(1)
  })

  it('stays aligned with the hand view mapping: a landmark lands on the pixel it points at', () => {
    for (const [vw, vh, aspect] of [
      [1280, 720, 1],
      [1280, 720, 16 / 10],
      [640, 480, 16 / 9],
      [720, 1280, 16 / 9],
      [1280, 720, 21 / 9],
    ] as const) {
      const scene = new Scene()
      const { texture } = videoBackground(scene, fakeVideo(vw, vh))
      render(scene, aspect)
      const mapper = createViewMapper({ fit: 'cover', aspect })

      for (const [xm, ym] of [[0.5, 0.5], [0.3, 0.6], [0.8, 0.2], [0.42, 0.9]] as const) {
        // Landmarks are mirrored (xm = 1 - x_raw). The viewport position the mapper gives them...
        const view = mapper.mapPoint({ x: xm, y: ym }, { width: vw, height: vh })
        // ...must be where the mirrored texture shows that very pixel (screen y is down, texture v is up).
        const shownRawX = texture.offset.x + texture.repeat.x * view.x
        const shownRawV = texture.offset.y + texture.repeat.y * (1 - view.y)
        expect(1 - shownRawX, `${vw}x${vh} in ${aspect}`).toBeCloseTo(xm, 6)
        expect(1 - shownRawV, `${vw}x${vh} in ${aspect}`).toBeCloseTo(ym, 6)
      }
    }
  })
})
