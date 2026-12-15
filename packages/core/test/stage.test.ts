import { BoxGeometry, Mesh, MeshBasicMaterial, Object3D, PerspectiveCamera, SphereGeometry } from 'three'
import { describe, expect, it } from 'vitest'
import { Holokit, palmCenter, pinchPoint, type Vec2 } from '../src'
import { createStage, type StageEvents } from '../src/three'
import { MockSource, makeFrame, makeHand, type Pose } from '../src/testing'

const camera = new PerspectiveCamera(50, 1, 0.1, 100)
camera.position.set(0, 0, 5)
camera.updateMatrixWorld()
const TAN = Math.tan((25 * Math.PI) / 180)

/** Image point (0..1, y down) where a world point on the plane z=`z` appears. */
const img = (x: number, y: number, z = 0): Vec2 => {
  const half = (5 - z) * TAN
  return { x: (x / half + 1) / 2, y: (1 - y / half) / 2 }
}

/** A hand whose pinch point (thumb/index midpoint) sits exactly at `p`. */
function pinchAt(p: Vec2, pose: Pose = 'pinch', handedness: 'Left' | 'Right' = 'Right') {
  const base = pinchPoint(makeHand(pose))
  return makeHand(pose, { handedness, dx: p.x - base.x, dy: p.y - base.y })
}
/** A fist whose palm center sits at `p`. */
function fistAt(p: Vec2) {
  const base = palmCenter(makeHand('fist'))
  return makeHand('fist', { dx: p.x - base.x, dy: p.y - base.y })
}

const box = (x: number, y: number, z = 0) => {
  const m = new Mesh(new BoxGeometry(1, 1, 1), new MeshBasicMaterial())
  m.position.set(x, y, z)
  m.updateMatrixWorld()
  return m
}

async function setup(stageOptions: Partial<Parameters<typeof createStage>[1]> = {}) {
  const source = new MockSource()
  const kit = await Holokit.start({ source, smoothing: false, presets: { rotate: { gain: 1 }, scale: { aspect: 1 } } })
  const stage = createStage(kit, { camera, ...stageOptions })
  let t = 0
  // Frames are 40ms apart: hover is re-checked at most every 33ms by default.
  const push = (...hands: ReturnType<typeof makeHand>[]) => source.push(makeFrame((t += 40), ...hands))
  const wait = (ms: number) => (t += ms)
  return { source, kit, stage, push, wait }
}

describe('stage: pinch-drag hit-testing', () => {
  it('moves only the object that was under the hand', async () => {
    const { stage, push } = await setup()
    const a = box(-2, 0)
    const b = box(2, 0)
    stage.add(a).add(b)

    push(pinchAt(img(-2, 0)))
    push(pinchAt(img(-1, 0)))
    expect(a.position.x).toBeCloseTo(-1, 3)
    expect(b.position.x).toBe(2)
  })

  it('does nothing when the pinch starts over empty space', async () => {
    const { stage, push } = await setup()
    const a = box(-2, 0)
    stage.add(a)
    push(pinchAt(img(2, 1.5)))
    push(pinchAt(img(0, 0)))
    expect(a.position.x).toBe(-2)
    expect(stage.selected.size).toBe(0)
  })

  it('picks the nearest object when two overlap', async () => {
    const { stage, push } = await setup()
    const far = box(0, 0, -2)
    const near = box(0, 0, 1)
    stage.add(far).add(near)
    push(pinchAt({ x: 0.5, y: 0.5 }))
    push(pinchAt({ x: 0.6, y: 0.5 }))
    expect(near.position.x).toBeGreaterThan(0)
    expect(far.position.x).toBe(0)
  })

  it('stays locked to the object it started on while dragged over another', async () => {
    const { stage, push } = await setup()
    const a = box(-2, 0)
    const b = box(2, 0)
    stage.add(a).add(b)
    push(pinchAt(img(-2, 0)))
    push(pinchAt(img(2, 0))) // hand now over b
    push(pinchAt(img(2.2, 0)))
    expect(a.position.x).toBeCloseTo(2.2, 3)
    expect(b.position.x).toBe(2)
  })

  it('forgives near-misses within pickRadius but not beyond', async () => {
    // Box edge is at image x = 0.5 + 0.107. 0.02 outside is a hit, 0.06 outside is a miss.
    const edge = img(0.5, 0).x - 0.5
    const { stage, push } = await setup()
    const a = box(0, 0)
    stage.add(a)
    push(pinchAt({ x: 0.5 + edge + 0.02, y: 0.5 }))
    expect(stage.selected.has(a)).toBe(true)
    push(makeHand('open'))
    expect(stage.selected.size).toBe(0)

    push(pinchAt({ x: 0.5 + edge + 0.06, y: 0.5 }))
    expect(stage.selected.size).toBe(0)
  })

  it('pickRadius: 0 means exact picking', async () => {
    const edge = img(0.5, 0).x - 0.5
    const { stage, push } = await setup({ pickRadius: 0 })
    stage.add(box(0, 0))
    push(pinchAt({ x: 0.5 + edge + 0.02, y: 0.5 }))
    expect(stage.selected.size).toBe(0)
  })

  it('hits objects registered as groups via their child meshes', async () => {
    const { stage, push } = await setup()
    const group = new Object3D()
    const child = box(0, 0)
    group.add(child)
    group.position.set(1, 0, 0)
    group.updateMatrixWorld(true)
    stage.add(group)
    push(pinchAt(img(1, 0)))
    push(pinchAt(img(1.5, 0)))
    expect(group.position.x).toBeCloseTo(1.5, 3)
  })
})

describe('stage: rotate and scale', () => {
  it('fist-drag rotates the object under the palm', async () => {
    const { stage, push, wait } = await setup()
    const a = box(-2, 0)
    const b = box(2, 0)
    stage.add(a).add(b)
    const p = img(2, 0)
    push(fistAt(p))
    wait(100)
    push(fistAt(p))
    push(fistAt({ x: p.x + 0.1, y: p.y }))
    expect(b.rotation.y).toBeCloseTo(0.1, 4)
    expect(a.rotation.y).toBe(0)
  })

  it('two-hand pinch scales the object between the hands, not the others', async () => {
    const { stage, push } = await setup()
    const a = box(-2, 0)
    const b = box(2, 0)
    stage.add(a).add(b)
    const c = img(2, 0)
    const hands = (spread: number) => [
      pinchAt({ x: c.x - spread, y: c.y }, 'pinch', 'Left'),
      pinchAt({ x: c.x + spread, y: c.y }, 'pinch', 'Right'),
    ]
    push(...hands(0.05))
    push(...hands(0.1))
    expect(b.scale.x).toBeCloseTo(2, 3)
    expect(a.scale.x).toBe(1)
  })

  it('scale falls back to the object under either hand when the midpoint is empty', async () => {
    const { stage, push } = await setup()
    const a = box(-2, 0)
    stage.add(a)
    const left = img(-2, 0)
    const hands = (rx: number) => [pinchAt(left, 'pinch', 'Left'), pinchAt({ x: rx, y: left.y }, 'pinch', 'Right')]
    // Midpoint is far from the box, but the left hand is on it.
    push(...hands(0.95))
    expect(stage.selected.has(a)).toBe(true)
  })

  it('exposes both pinch points on scale events', async () => {
    const { kit, push } = await setup()
    let points: { left: Vec2; right: Vec2 } | null = null
    kit.on('scale:start', (e) => (points = e.points))
    const l = { x: 0.3, y: 0.5 }
    const r = { x: 0.7, y: 0.5 }
    push(pinchAt(l, 'pinch', 'Left'), pinchAt(r, 'pinch', 'Right'))
    expect(points!.left.x).toBeCloseTo(l.x, 5)
    expect(points!.right.x).toBeCloseTo(r.x, 5)
  })
})

describe('stage: hover and events', () => {
  it('tracks the hovered object while the hand is open, and clears it when the hand leaves', async () => {
    const { stage, push } = await setup()
    const a = box(-2, 0)
    stage.add(a)
    const seen: (string | null)[] = []
    stage.on('hover', (e) => seen.push(e.object === a ? 'a' : e.object === null ? null : '?'))

    push(pinchAt(img(-2, 0), 'open'))
    expect(stage.hovered).toBe(a)
    push(pinchAt(img(2, 1.5), 'open'))
    expect(stage.hovered).toBeNull()
    push(pinchAt(img(-2, 0), 'open'))
    push() // hand lost
    expect(seen).toEqual(['a', null, 'a', null])
  })

  it('emits select and release with the interaction name, and exposes selected', async () => {
    const { stage, push } = await setup()
    const a = box(0, 0)
    stage.add(a)
    const log: string[] = []
    stage.on('select', (e: StageEvents['select']) => log.push(`select ${e.interaction}`))
    stage.on('release', (e: StageEvents['release']) => log.push(`release ${e.interaction}`))

    push(pinchAt(img(0, 0)))
    expect([...stage.selected]).toEqual([a])
    push(makeHand('open'))
    expect(log).toEqual(['select grab', 'release grab'])
    expect(stage.selected.size).toBe(0)
  })

  it('does not report hover while something is held', async () => {
    const { stage, push } = await setup()
    const a = box(-2, 0)
    const b = box(2, 0)
    stage.add(a).add(b)
    push(pinchAt(img(-2, 0)))
    push(pinchAt(img(2, 0)))
    expect(stage.hovered).toBeNull()
  })

  it('hover: false skips hover tracking', async () => {
    const { stage, push } = await setup({ hover: false })
    stage.add(box(0, 0))
    push(pinchAt(img(0, 0), 'open'))
    expect(stage.hovered).toBeNull()
  })
})

describe('stage: options and lifecycle', () => {
  it('per-object options restrict what a gesture may do', async () => {
    const { stage, push } = await setup()
    const locked = box(-2, 0)
    stage.add(locked, { translate: false })
    push(pinchAt(img(-2, 0)))
    push(pinchAt(img(0, 0)))
    expect(locked.position.x).toBe(-2)
    expect(stage.selected.size).toBe(0)
  })

  it('clamps scale to the per-object range', async () => {
    const { stage, push } = await setup()
    const a = box(0, 0)
    stage.add(a, { maxScale: 1.5 })
    const c = img(0, 0)
    const hands = (s: number) => [pinchAt({ x: c.x - s, y: c.y }, 'pinch', 'Left'), pinchAt({ x: c.x + s, y: c.y }, 'pinch', 'Right')]
    push(...hands(0.05))
    push(...hands(0.2))
    expect(a.scale.x).toBeCloseTo(1.5, 5)
  })

  it('remove() releases a held object and stops hitting it', async () => {
    const { stage, push } = await setup()
    const a = box(0, 0)
    stage.add(a)
    const released: string[] = []
    stage.on('release', () => released.push('r'))
    push(pinchAt(img(0, 0)))
    stage.remove(a)
    expect(released).toEqual(['r'])
    push(pinchAt(img(0.5, 0)))
    expect(a.position.x).toBe(0)
  })

  it('dispose() releases held objects and detaches from the kit', async () => {
    const { stage, push } = await setup()
    const a = box(0, 0)
    stage.add(a)
    push(pinchAt(img(0, 0)))
    stage.dispose()
    expect(stage.selected.size).toBe(0)
    push(pinchAt(img(1, 0)))
    expect(a.position.x).toBe(0)
  })

  it('ignores invisible objects', async () => {
    const { stage, push } = await setup()
    const a = box(0, 0)
    a.visible = false
    stage.add(a)
    push(pinchAt(img(0, 0)))
    expect(stage.selected.size).toBe(0)
  })

  it('cooperates with control(): preset disabling still applies', async () => {
    const { kit, stage, push } = await setup()
    const a = box(0, 0)
    stage.add(a)
    kit.disable('grab')
    push(pinchAt(img(0, 0)))
    push(pinchAt(img(1, 0)))
    expect(a.position.x).toBe(0)
  })
})

describe('stage: hover throttle', () => {
  it('re-checks hover at most every hoverIntervalMs, and every frame when set to 0', async () => {
    const run = async (hoverIntervalMs?: number) => {
      const source = new MockSource()
      const kit = await Holokit.start({ source, smoothing: false })
      const stage = createStage(kit, { camera, ...(hoverIntervalMs === undefined ? {} : { hoverIntervalMs }) })
      const a = box(-2, 0)
      stage.add(a)
      source.push(makeFrame(0, pinchAt(img(-2, 0), 'open')))
      const afterEnter = stage.hovered
      source.push(makeFrame(16, pinchAt(img(2, 1.5), 'open'))) // hand left, but only 16ms later
      return { afterEnter, afterLeave16ms: stage.hovered, a }
    }
    const throttled = await run()
    expect(throttled.afterEnter).toBe(throttled.a)
    expect(throttled.afterLeave16ms).toBe(throttled.a) // not re-checked yet
    const exact = await run(0)
    expect(exact.afterLeave16ms).toBeNull()
  })

  it('re-checks hover immediately after a gesture is released', async () => {
    const { stage, source } = await setup()
    const a = box(0, 0)
    stage.add(a)
    source.push(makeFrame(0, pinchAt(img(0, 0), 'open')))
    source.push(makeFrame(40, pinchAt(img(0, 0)))) // grab
    expect(stage.hovered).toBeNull()
    source.push(makeFrame(50, pinchAt(img(0, 0), 'open'))) // only 10ms later, but it just let go
    expect(stage.hovered).toBe(a)
  })

  it('hands leaving clears hover at once (no throttle)', async () => {
    const { stage, source } = await setup()
    stage.add(box(0, 0))
    source.push(makeFrame(0, pinchAt(img(0, 0), 'open')))
    expect(stage.hovered).not.toBeNull()
    source.push(makeFrame(5))
    expect(stage.hovered).toBeNull()
  })
})

describe('stage: bounds hit-testing for dense objects', () => {
  const sphere = (x = 0) => {
    const m = new Mesh(new SphereGeometry(0.5, 16, 12), new MeshBasicMaterial())
    m.position.set(x, 0, 0)
    m.updateMatrixWorld()
    return m
  }
  // Just inside the sphere's bounding box corner, but outside the sphere itself.
  const corner = () => img(0.45, 0.45)
  const grabsAt = async (options: Parameters<typeof createStage>[1] extends infer O ? Partial<O> : never, objectOptions = {}) => {
    const { stage, push } = await setup({ pickRadius: 0, ...options })
    stage.add(sphere(), objectOptions)
    push(pinchAt(corner()))
    return stage.selected.size === 1
  }

  it("'mesh' misses the corner of the box, 'bounds' hits it", async () => {
    expect(await grabsAt({}, { hit: 'mesh' })).toBe(false)
    expect(await grabsAt({}, { hit: 'bounds' })).toBe(true)
  })

  it("'auto' switches to bounds above boundsAbove triangles, per object", async () => {
    // The sphere has 16*12*2 - 2*16 = 352 triangles.
    expect(await grabsAt({})).toBe(false) // default threshold 100000: exact
    expect(await grabsAt({ boundsAbove: 100 })).toBe(true) // 352 > 100: coarse
    expect(await grabsAt({ boundsAbove: 100 }, { hit: 'mesh' })).toBe(false) // explicit wins
  })

  it('bounds mode still respects the nearest object, across modes', async () => {
    const { stage, push } = await setup({ pickRadius: 0 })
    const far = sphere()
    far.position.z = -2
    far.updateMatrixWorld()
    const near = box(0, 0, 1)
    stage.add(far, { hit: 'bounds' }).add(near, { hit: 'mesh' })
    push(pinchAt({ x: 0.5, y: 0.5 }))
    expect([...stage.selected]).toEqual([near])
  })

  it('bounds mode ignores invisible meshes and follows object movement', async () => {
    const { stage, push } = await setup({ pickRadius: 0 })
    const s = sphere()
    stage.add(s, { hit: 'bounds' })
    s.position.x = 2
    s.updateMatrixWorld()
    push(pinchAt(img(0, 0))) // it moved away
    expect(stage.selected.size).toBe(0)
    push(makeHand('open'))
    s.visible = false
    push(pinchAt(img(2, 0)))
    expect(stage.selected.size).toBe(0)
  })
})
