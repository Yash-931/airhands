import { BoxGeometry, Group, Object3D, PerspectiveCamera, Points, ShaderMaterial, Vector3, type BufferAttribute } from 'three'
import { describe, expect, it } from 'vitest'
import { Holokit } from '../src'
import { control, createHologram, depthOf, handOverlay, hologramMaterial, screenToWorld } from '../src/three'
import { MockSource, makeFrame, makeHand } from '../src/testing'

// Camera 5 units back looking down -Z. Half-height of the view at depth 5:
const camera = new PerspectiveCamera(50, 1, 0.1, 100)
camera.position.set(0, 0, 5)
camera.updateMatrixWorld()
const HALF = 5 * Math.tan((25 * Math.PI) / 180)

async function setup() {
  const source = new MockSource()
  const kit = await Holokit.start({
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
