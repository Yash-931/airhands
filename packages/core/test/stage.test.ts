import { BoxGeometry, Mesh, MeshBasicMaterial, Object3D, PerspectiveCamera, Scene, SphereGeometry, Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { AirHands, palmCenter, pinchPoint, type AirHandsOptions, type Vec2 } from '../src'
import { control, createStage, type StageEvents } from '../src/three'
import type { ExplodedView } from '../src/three'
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
function fistAt(p: Vec2, handedness: 'Left' | 'Right' = 'Right') {
  const base = palmCenter(makeHand('fist'))
  return makeHand('fist', { handedness, dx: p.x - base.x, dy: p.y - base.y })
}

const box = (x: number, y: number, z = 0) => {
  const m = new Mesh(new BoxGeometry(1, 1, 1), new MeshBasicMaterial())
  m.position.set(x, y, z)
  m.updateMatrixWorld()
  return m
}

async function setup(stageOptions: Partial<Parameters<typeof createStage>[1]> = {}, kitOptions: Partial<AirHandsOptions> = {}) {
  const source = new MockSource()
  const kit = await AirHands.start({ source, smoothing: false, presets: { rotate: { gain: 1 }, scale: { aspect: 1 }, explode: { aspect: 1, range: 0.5 } }, ...kitOptions })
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

  it('shows no hover while engage mode has nobody in control, and drops it when control ends', async () => {
    const { kit, stage, push } = await setup({}, { engage: true })
    const a = box(-2, 0)
    stage.add(a)
    push(pinchAt(img(-2, 0), 'open'))
    push(pinchAt(img(-2, 0), 'open'))
    expect(stage.hovered).toBeNull()
    kit.engage()
    push(pinchAt(img(-2, 0), 'open'))
    expect(stage.hovered).toBe(a)
    kit.disengage()
    push(pinchAt(img(-2, 0), 'open'))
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
      const kit = await AirHands.start({ source, smoothing: false })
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

describe('stage: exploded view (two fists pulled apart)', () => {
  /** A center part plus four around it, so the middle of the screen is always over the object. */
  function assembly(): { root: Object3D; parts: Mesh[] } {
    const root = new Object3D()
    const parts = ([[0, 0, 0], [0.9, 0, 0], [-0.9, 0, 0], [0, 0.9, 0], [0, -0.9, 0]] as const).map(([x, y, z]) => {
      const m = box(x, y, z)
      root.add(m)
      return m
    })
    root.updateMatrixWorld(true)
    return { root, parts }
  }
  const middle = img(0, 0)
  /** Both fists at the same height, `spread` either side of the object. Fists need 80ms before they count. */
  const fists = (spread: number) => [fistAt({ x: middle.x - spread, y: middle.y }, 'Left'), fistAt({ x: middle.x + spread, y: middle.y }, 'Right')]
  const hold = (push: (...h: ReturnType<typeof makeHand>[]) => void, spread: number) => {
    push(...fists(spread))
    push(...fists(spread))
    push(...fists(spread)) // 80ms in: the gesture starts
  }

  it('explodes an object as the fists move apart, and collapses it as they come together', async () => {
    const { stage, push } = await setup()
    const { root, parts } = assembly()
    stage.add(root, { explode: true })

    hold(push, 0.05)
    expect([...stage.selected]).toEqual([root])
    const view = stage.explodedView(root)!
    expect(view.parts).toHaveLength(5)
    expect(view.amount).toBe(0)

    push(...fists(0.15)) // 0.2 further apart over a range of 0.5
    expect(view.amount).toBeCloseTo(0.4, 5)
    expect(parts[1]!.position.x).toBeGreaterThan(0.9) // the right part moved right
    expect(parts[2]!.position.x).toBeLessThan(-0.9)

    push(...fists(0.1)) // back in by 0.1
    expect(view.amount).toBeCloseTo(0.2, 5)
  })

  it('keeps the explosion on release, and the next gesture continues from there', async () => {
    const { stage, push } = await setup()
    const { root } = assembly()
    stage.add(root, { explode: true })

    hold(push, 0.05)
    push(...fists(0.15)) // 0.4
    push(makeHand('open', { handedness: 'Left' }), makeHand('open', { handedness: 'Right' })) // let go
    expect(stage.selected.size).toBe(0)
    expect(stage.explodedView(root)!.amount).toBeCloseTo(0.4, 5)

    hold(push, 0.05)
    push(...fists(0.15)) // another +0.4
    expect(stage.explodedView(root)!.amount).toBeCloseTo(0.8, 5)
    push(...fists(0.45)) // far past full
    expect(stage.explodedView(root)!.amount).toBe(1)
    // The amount follows the fists, not a running total: closing them again comes straight back down,
    // with no dead zone from having overshot. It began at 0.4 with the fists 0.1 apart, so touching = 0.4 - 0.2.
    push(...fists(0.0))
    expect(stage.explodedView(root)!.amount).toBeCloseTo(0.2, 5)
  })

  it('collapses to fully assembled (clamped at 0) when the fists come together from far apart', async () => {
    const { stage, push } = await setup()
    const { root, parts } = assembly()
    stage.add(root, { explode: true })
    stage.explodedView(root)!.amount = 0.4
    hold(push, 0.3) // fists 0.6 apart
    push(...fists(0)) // together: 0.4 - 1.2, clamped
    expect(stage.explodedView(root)!.amount).toBe(0)
    expect(parts[1]!.position.x).toBe(0.9)
  })

  it('emits select / release with the explode interaction', async () => {
    const { stage, push } = await setup()
    const { root } = assembly()
    stage.add(root, { explode: true })
    const log: string[] = []
    stage.on('select', (e: StageEvents['select']) => log.push(`select ${e.interaction}`))
    stage.on('release', (e: StageEvents['release']) => log.push(`release ${e.interaction}`))
    hold(push, 0.05)
    push(makeHand('open', { handedness: 'Left' }), makeHand('open', { handedness: 'Right' }))
    expect(log).toEqual(['select explode', 'release explode'])
  })

  it('ignores objects that did not opt in, and models with a single part', async () => {
    const { stage, push } = await setup()
    const plain = assembly()
    stage.add(plain.root) // no explode option
    hold(push, 0.05)
    expect(stage.selected.size).toBe(0)
    expect(stage.explodedView(plain.root)).toBeNull()
    push(makeHand('open', { handedness: 'Left' }), makeHand('open', { handedness: 'Right' }))

    const single = box(0, 0)
    stage.remove(plain.root).add(single, { explode: true })
    hold(push, 0.05)
    expect(stage.selected.size).toBe(0) // nothing to take apart
  })

  it('does not interfere with one-hand rotate', async () => {
    const { stage, push } = await setup()
    const { root } = assembly()
    stage.add(root, { explode: true })
    push(fistAt(middle, 'Right'))
    push(fistAt(middle, 'Right'))
    push(fistAt(middle, 'Right'))
    push(fistAt({ x: middle.x + 0.05, y: middle.y }, 'Right'))
    expect([...stage.selected]).toEqual([root])
    expect(root.rotation.y).toBeGreaterThan(0)
    expect(stage.explodedView(root)!.amount).toBe(0)
  })

  it('picks up parts that arrive after the object was registered (e.g. a model that finishes loading)', async () => {
    const { stage, push } = await setup()
    const root = new Object3D()
    stage.add(root, { explode: true }) // empty for now
    hold(push, 0.05)
    expect(stage.selected.size).toBe(0)
    push(makeHand('open', { handedness: 'Left' }), makeHand('open', { handedness: 'Right' }))

    const late = assembly()
    for (const p of [...late.root.children]) root.add(p)
    root.updateMatrixWorld(true)
    hold(push, 0.05)
    expect([...stage.selected]).toEqual([root])
    push(...fists(0.15))
    expect(stage.explodedView(root)!.amount).toBeCloseTo(0.4, 5)
  })

  it('explodedView() is a handle apps can drive themselves; remove() leaves the pose alone', async () => {
    const { stage } = await setup()
    const { root, parts } = assembly()
    stage.add(root, { explode: { axis: 'y' } })
    const view: ExplodedView = stage.explodedView(root)!
    view.amount = 1
    expect(parts[3]!.position.y).toBeGreaterThan(0.9)
    expect(parts[1]!.position.x).toBe(0.9) // axis y: x untouched
    stage.remove(root)
    expect(parts[3]!.position.y).toBeGreaterThan(0.9)
    expect(stage.explodedView(root)).toBeNull()
  })

  it('stage-wide explode default applies to every object', async () => {
    const { stage, push } = await setup({ explode: true })
    const { root } = assembly()
    stage.add(root)
    hold(push, 0.05)
    expect([...stage.selected]).toEqual([root])
  })
})

describe('stage: structure that changes after registration', () => {
  it("re-evaluates 'auto' hit-testing when a dense model finishes loading", async () => {
    const { stage, push } = await setup({ pickRadius: 0, boundsAbove: 100 })
    const holder = new Object3D()
    stage.add(holder) // empty: exact picking
    const dense = new Mesh(new SphereGeometry(0.5, 16, 12), new MeshBasicMaterial()) // 352 triangles > 100
    holder.add(dense)
    holder.updateMatrixWorld(true)
    // The corner of the sphere's bounding box: only the coarse (bounds) test hits it.
    push(pinchAt(img(0.45, 0.45)))
    expect(stage.selected.has(holder)).toBe(true)
  })
})

describe('stage: pulling a part out of an exploded model', () => {
  function assembly(): { scene: Scene; root: Object3D; parts: Mesh[] } {
    const scene = new Scene()
    const root = new Object3D()
    scene.add(root)
    const parts = ([[0, 0, 0], [0.9, 0, 0], [-0.9, 0, 0]] as const).map(([x, y, z]) => {
      const m = box(x, y, z)
      root.add(m)
      return m
    })
    scene.updateMatrixWorld(true)
    return { scene, root, parts }
  }
  const release = (push: (...h: ReturnType<typeof makeHand>[]) => void) => push(makeHand('open', { handedness: 'Right' }))

  it('a pinch on a part pulls it out as an object of its own', async () => {
    const { stage, push } = await setup()
    const { scene, root, parts } = assembly()
    const events: string[] = []
    stage.on('detach', () => events.push('detach'))
    stage.add(root, { explode: true })
    const view = stage.explodedView(root)!
    view.amount = 0.5
    scene.updateMatrixWorld(true)
    const start = parts[1]!.position.clone()

    push(pinchAt(img(start.x, 0)))
    push(pinchAt(img(start.x, 1)))
    expect(events).toEqual(['detach'])
    expect(parts[1]!.parent).toBe(scene)
    expect(parts[1]!.position.y).toBeCloseTo(1, 3)
    expect(parts[1]!.position.x).toBeCloseTo(start.x, 3)
    expect(root.position.y).toBe(0)
    expect([...stage.selected]).toEqual([parts[1]])
    release(push)

    // The model carries on without it: more explosion moves the others, not the freed part.
    view.amount = 1
    expect(parts[1]!.position.y).toBeCloseTo(1, 3)
    expect(parts[2]!.position.x).toBeLessThan(-0.9)
  })

  it('a pulled-out part rotates and scales on its own, about its middle, without the model', async () => {
    const { stage, push, wait } = await setup()
    const { scene, root, parts } = assembly()
    stage.add(root, { explode: true })
    stage.explodedView(root)!.amount = 0.5
    scene.updateMatrixWorld(true)
    const x = parts[1]!.position.x
    push(pinchAt(img(x, 0)))
    push(pinchAt(img(x, 1)))
    release(push)
    wait(100)

    const at = img(x, 1)
    push(fistAt(at))
    wait(100)
    push(fistAt(at))
    push(fistAt({ x: at.x + 0.1, y: at.y }))
    expect(parts[1]!.rotation.y).toBeCloseTo(0.1, 4)
    expect(root.rotation.y).toBe(0)
    expect(parts[0]!.rotation.y).toBe(0)
    expect(parts[1]!.position.x).toBeCloseTo(x, 4)
    push(makeHand('open', { handedness: 'Right' }))

    wait(100)
    const hands = (sp: number) => [pinchAt({ x: at.x - sp, y: at.y }, 'pinch', 'Left'), pinchAt({ x: at.x + sp, y: at.y }, 'pinch', 'Right')]
    push(...hands(0.05))
    push(...hands(0.1))
    expect(parts[1]!.scale.x).toBeGreaterThan(1.5)
    expect(root.scale.x).toBe(1)
  })

  it('snaps back into the model when dropped near its place, and not when dropped far away', async () => {
    const { stage, push } = await setup()
    const { scene, root, parts } = assembly()
    const events: string[] = []
    stage.on('attach', () => events.push('attach'))
    stage.add(root, { explode: true })
    const view = stage.explodedView(root)!
    view.amount = 0.5
    scene.updateMatrixWorld(true)
    const x = parts[1]!.position.x

    push(pinchAt(img(x, 0)))
    push(pinchAt(img(x, 1.5)))
    release(push)
    expect(parts[1]!.parent).toBe(scene) // far: stays out
    expect(events).toEqual([])

    push(pinchAt(img(x, 1.5)))
    push(pinchAt(img(x, 0.05)))
    release(push)
    expect(events).toEqual(['attach'])
    expect(parts[1]!.parent).toBe(root)
    expect(view.isDetached(parts[1]!)).toBe(false)
    view.amount = 1 // part is part of the explosion again
    expect(parts[1]!.position.x).toBeGreaterThan(x)
  })

  it('reset() brings pulled-out parts home, and they stop being separate objects', async () => {
    const { stage, push } = await setup()
    const { scene, root, parts } = assembly()
    stage.add(root, { explode: true })
    const view = stage.explodedView(root)!
    view.amount = 0.5
    scene.updateMatrixWorld(true)
    const x = parts[1]!.position.x
    push(pinchAt(img(x, 0)))
    push(pinchAt(img(x, 1.5)))
    release(push)
    view.reset()
    expect(parts[1]!.parent).toBe(root)
    expect(parts[1]!.position.toArray()).toEqual([0.9, 0, 0])
    // Pinching where the part used to be now moves the whole model again (assembled).
    push(pinchAt(img(0.9, 1.5)))
    push(pinchAt(img(0.9, 0)))
    expect(parts[1]!.position.y).toBe(0)
  })

  it('moves the whole model when assembled, or when grabParts is off', async () => {
    const { stage, push } = await setup()
    const a = assembly()
    stage.add(a.root, { explode: true })
    stage.explodedView(a.root)
    push(pinchAt(img(0.9, 0)))
    push(pinchAt(img(0.9, 1)))
    expect(a.root.position.y).toBeCloseTo(1, 3)
    expect(a.parts[1]!.position.y).toBe(0)
    release(push)

    const b = assembly()
    stage.remove(a.root)
    stage.add(b.root, { explode: { grabParts: false } })
    stage.explodedView(b.root)!.amount = 0.5
    const x = b.parts[1]!.position.x
    push(pinchAt(img(x, 0)))
    push(pinchAt(img(x, 1)))
    expect(b.root.position.y).toBeCloseTo(1, 3)
  })

  it('removing the model puts its pulled-out parts back first', async () => {
    const { stage, push } = await setup()
    const { scene, root, parts } = assembly()
    stage.add(root, { explode: true })
    stage.explodedView(root)!.amount = 0.5
    scene.updateMatrixWorld(true)
    push(pinchAt(img(parts[1]!.position.x, 0)))
    push(pinchAt(img(parts[1]!.position.x, 1.5)))
    release(push)
    stage.remove(root)
    expect(parts[1]!.parent).toBe(root)
  })

  it('scales a part pulled out of a tiny (normalized) model relative to its own size, both bigger and smaller', async () => {
    const { stage, push } = await setup()
    const { scene, root, parts } = assembly()
    root.scale.setScalar(0.01) // loaded models are normalized by a scale like this
    root.children.forEach((c) => c.position.multiplyScalar(100)) // keep the same layout on screen
    scene.updateMatrixWorld(true)
    stage.add(root, { explode: true })
    stage.explodedView(root)!.amount = 0.5
    scene.updateMatrixWorld(true)
    const part = parts[1]!
    const x = part.getWorldPosition(new Vector3()).x
    push(pinchAt(img(x, 0)))
    push(pinchAt(img(x, 1)))
    release(push)
    const before = part.scale.x
    expect(before).toBeCloseTo(0.01, 6)
    const c = img(x, 1)
    const hands = (sp: number) => [pinchAt({ x: c.x - sp, y: c.y }, 'pinch', 'Left'), pinchAt({ x: c.x + sp, y: c.y }, 'pinch', 'Right')]
    push(...hands(0.05))
    push(...hands(0.1)) // twice as far apart
    expect(part.scale.x).toBeCloseTo(before * 2, 6)
    push(...hands(0.025)) // and back down below where it started
    expect(part.scale.x).toBeCloseTo(before / 2, 6)
  })

  it('snaps back when dropped onto the middle of the model, even if its slot is far out in a big explosion', async () => {
    const { stage, push } = await setup()
    const { scene, root, parts } = assembly()
    stage.add(root, { explode: true })
    const view = stage.explodedView(root)!
    view.amount = 1
    scene.updateMatrixWorld(true)
    const x = parts[1]!.position.x // far out to the right
    push(pinchAt(img(x, 0)))
    push(pinchAt(img(x, 1.5)))
    release(push)
    expect(parts[1]!.parent).toBe(scene)

    push(pinchAt(img(x, 1.5)))
    push(pinchAt(img(0, 0))) // dropped on the middle of the assembled footprint
    release(push)
    expect(parts[1]!.parent).toBe(root)
    expect(parts[1]!.position.x).toBeCloseTo(x, 6) // goes to its place in the current explosion
  })

  it('follows the model when it is moved: dropping near its old place no longer snaps', async () => {
    const { stage, push } = await setup()
    const { scene, root, parts } = assembly()
    stage.add(root, { explode: { parts: () => [parts[1]!, parts[2]!] } }) // the middle box is the hub
    const view = stage.explodedView(root)!
    view.amount = 0.5
    scene.updateMatrixWorld(true)
    const x = parts[1]!.position.x
    push(pinchAt(img(x, 0)))
    push(pinchAt(img(x, 2.5)))
    release(push)
    expect(parts[1]!.parent).toBe(scene)

    // Move the model (grab its hub, the middle part) down and to the left.
    push(pinchAt(img(0, 0)))
    push(pinchAt(img(-1.5, -1.5)))
    release(push)
    expect(root.position.x).toBeCloseTo(-1.5, 2)

    // Dropped where the model used to be: not on it any more.
    push(pinchAt(img(x, 2.5)))
    push(pinchAt(img(0, 0)))
    release(push)
    expect(parts[1]!.parent).toBe(scene)

    // Dropped on the model where it is now: snaps.
    push(pinchAt(img(0, 0)))
    push(pinchAt(img(-1.5, -1.5)))
    release(push)
    expect(parts[1]!.parent).toBe(root)
  })
})

describe('stage: pickAt and pickAlong', () => {
  it('finds the object under a point', async () => {
    const { stage } = await setup()
    const a = box(-2, 0)
    stage.add(a)
    expect(stage.pickAt(img(-2, 0))).toBe(a)
    expect(stage.pickAt(img(2, 2))).toBeNull()
  })

  it('lists what a path crossed, most-touched first, even if it started on nothing and skipped between points', async () => {
    const { stage } = await setup({ pickRadius: 0 })
    const big = box(-1, 0)
    big.scale.setScalar(2)
    const small = box(1.5, 0)
    small.scale.setScalar(0.4)
    stage.add(big).add(small)
    big.updateMatrixWorld()
    small.updateMatrixWorld()

    // Two points far apart, on either side of the small box: only the in-between sampling can see it.
    const crossed = stage.pickAlong([img(1, 2), img(1, 1.5), img(1.5 - 1.2, 0), img(3, 0)])
    expect(crossed.map((c) => c.object)).toContain(small)
    expect(stage.pickAlong([img(-3, 3), img(-3, 2.5)])).toEqual([])
    const both = stage.pickAlong([img(-1, 0), img(-0.9, 0), img(1.5, 0)])
    expect(both[0]!.object).toBe(big)
    expect(both.map((c) => c.object)).toContain(small)
  })
})

describe('stage: push and pull (depth)', () => {
  /** A pinching hand of the given apparent size whose pinch point stays at `p`. */
  const pinchSized = (p: Vec2, scale: number) => {
    const base = pinchPoint(makeHand('pinch', { scale }))
    return makeHand('pinch', { scale, dx: p.x - base.x, dy: p.y - base.y })
  }
  /** Grab at size 1, then hold at `scale` for a few frames so the smoothed size settles. */
  const pull = async (depth: Parameters<typeof createStage>[1]['depth'], scale: number) => {
    const { stage, push } = await setup({ depth })
    const cube = box(0, 0)
    stage.add(cube)
    const p = img(0, 0)
    push(pinchSized(p, 1))
    for (let i = 0; i < 12; i++) push(pinchSized(p, scale))
    return { cube, stage }
  }

  it('does nothing by default', async () => {
    const { cube } = await pull(undefined, 1.8)
    expect(cube.position.z).toBeCloseTo(0, 6)
  })

  it('brings the object closer when the hand moves toward the camera, and sends it away when it pulls back', async () => {
    const closer = await pull(true, 1.5)
    expect(closer.cube.position.z).toBeGreaterThan(1) // camera is at z = 5, so +z is closer
    const farther = await pull(true, 0.6)
    expect(farther.cube.position.z).toBeLessThan(-1)
    // It stays under the hand while it moves along the line of sight.
    expect(closer.cube.position.x).toBeCloseTo(0, 3)
    expect(closer.cube.position.y).toBeCloseTo(0, 3)
  })

  it('ignores small size changes (dead zone), can be inverted, and is limited', async () => {
    expect((await pull(true, 1.05)).cube.position.z).toBeCloseTo(0, 6)
    expect((await pull({ invert: true }, 1.5)).cube.position.z).toBeLessThan(-1)
    const capped = await pull({ minFactor: 0.8 }, 3) // may only get 20% closer: from 5 away to 4
    expect(capped.cube.position.z).toBeCloseTo(1, 1)
    const gentle = await pull({ gain: 0.25 }, 1.5)
    expect(gentle.cube.position.z).toBeGreaterThan(0)
    expect(gentle.cube.position.z).toBeLessThan((await pull(true, 1.5)).cube.position.z)
  })

  it('works on the part you pulled out of a model too', async () => {
    const { stage, push } = await setup({ depth: true })
    const scene = new Scene()
    const root = new Object3D()
    scene.add(root)
    const parts = [box(0.9, 0), box(-0.9, 0), box(0, 0.9)]
    parts.forEach((p) => root.add(p))
    scene.updateMatrixWorld(true)
    stage.add(root, { explode: true })
    stage.explodedView(root)!.amount = 0.5
    scene.updateMatrixWorld(true)
    const start = parts[0]!.position.clone()
    const p = img(start.x, start.y)
    push(pinchSized(p, 1))
    for (let i = 0; i < 12; i++) push(pinchSized(p, 1.5))
    expect(parts[0]!.parent).toBe(scene)
    expect(parts[0]!.position.z).toBeGreaterThan(1)
    expect(root.position.z).toBe(0)
  })
})

describe('stage: throwing physics (inertia)', () => {
  const letGo = (push: (...h: ReturnType<typeof makeHand>[]) => void) => push(makeHand('open', { handedness: 'Right' }))
  const run = (stage: { update(dt: number): void }, seconds: number) => {
    for (let i = 0; i < seconds * 60; i++) stage.update(1 / 60)
  }
  /** Pinch the cube and drag it right at `speed` (image widths per 40ms frame), then let go. */
  async function flick(inertia: Parameters<typeof createStage>[1]['inertia'], speed = 0.04, still = 0) {
    const { stage, push } = await setup({ inertia, autoUpdate: false })
    const cube = box(0, 0)
    stage.add(cube)
    const events: string[] = []
    stage.on('throw', () => events.push('throw'))
    stage.on('settle', () => events.push('settle'))
    push(pinchAt(img(0, 0)))
    let p = img(0, 0)
    for (let i = 0; i < 5; i++) push(pinchAt((p = { x: p.x + speed, y: p.y })))
    for (let i = 0; i < still; i++) push(pinchAt(p))
    const atRelease = { x: cube.position.x }
    letGo(push)
    return { stage, cube, push, events, atRelease, p }
  }

  it('keeps sliding after a fast pinch-drag is released, slows down and settles', async () => {
    const { stage, cube, events, atRelease } = await flick(true)
    expect(events).toEqual(['throw'])
    run(stage, 0.3)
    const mid = cube.position.x
    expect(mid).toBeGreaterThan(atRelease.x + 0.2)
    run(stage, 3)
    const end = cube.position.x
    expect(end).toBeGreaterThan(mid)
    run(stage, 1)
    expect(cube.position.x).toBeCloseTo(end, 3) // came to rest
    expect(events).toEqual(['throw', 'settle'])
  })

  it('does nothing by default, for a slow drag, or when the hand paused before letting go', async () => {
    const off = await flick(undefined)
    run(off.stage, 1)
    expect(off.cube.position.x).toBeCloseTo(off.atRelease.x, 6)
    expect(off.events).toEqual([])

    const slow = await flick(true, 0.001)
    run(slow.stage, 1)
    expect(slow.events).toEqual([])

    const paused = await flick(true, 0.04, 6) // 240ms still before release
    run(paused.stage, 1)
    expect(paused.events).toEqual([])
  })

  it('friction and max speed are configurable, and each movement can be turned off', async () => {
    const sticky = await flick({ translate: { friction: 12 } })
    run(sticky.stage, 2)
    const slippery = await flick({ translate: { friction: 1 } })
    run(slippery.stage, 2)
    expect(slippery.cube.position.x - slippery.atRelease.x).toBeGreaterThan(2 * (sticky.cube.position.x - sticky.atRelease.x))

    const capped = await flick({ translate: { maxSpeed: 1, friction: 1000 } })
    run(capped.stage, 0.05)
    expect(capped.cube.position.x - capped.atRelease.x).toBeLessThan(0.06)

    const noSlide = await flick({ translate: false, rotate: true })
    run(noSlide.stage, 1)
    expect(noSlide.events).toEqual([])
  })

  it('a thrown object can be caught by grabbing it again', async () => {
    const { stage, cube, push, p } = await flick(true)
    run(stage, 0.1)
    const x = cube.position.x
    const where = img(x, 0)
    push(pinchAt(where)) // pinch it mid-flight
    run(stage, 1)
    expect(cube.position.x).toBeCloseTo(x, 3)
    expect(p.x).toBeGreaterThan(0)
  })

  it('keeps spinning after a fast fist-drag is released', async () => {
    const { stage, push, wait } = await setup({ inertia: true, autoUpdate: false })
    const cube = box(0, 0)
    stage.add(cube)
    const p = img(0, 0)
    push(fistAt(p))
    wait(100)
    push(fistAt(p))
    for (let i = 1; i <= 5; i++) push(fistAt({ x: p.x + 0.03 * i, y: p.y }))
    const yaw = cube.rotation.y
    letGo(push)
    run(stage, 0.5)
    expect(cube.rotation.y).toBeGreaterThan(yaw + 0.15)
    run(stage, 4)
    const done = cube.rotation.y
    run(stage, 1)
    expect(cube.rotation.y).toBeCloseTo(done, 3)
  })

  it('keeps going toward or away from the camera after a push/pull is released', async () => {
    const { stage, push } = await setup({ inertia: true, depth: true, autoUpdate: false })
    const cube = box(0, 0)
    stage.add(cube)
    const sized = (scale: number) => {
      const p = img(0, 0)
      const base = pinchPoint(makeHand('pinch', { scale }))
      return makeHand('pinch', { scale, dx: p.x - base.x, dy: p.y - base.y })
    }
    push(sized(1))
    for (let i = 0; i < 8; i++) push(sized(1 + i * 0.1)) // hand rushing toward the camera
    const z = cube.position.z
    expect(z).toBeGreaterThan(0)
    letGo(push)
    run(stage, 0.5)
    expect(cube.position.z).toBeGreaterThan(z + 0.1)
    run(stage, 5)
    expect(cube.position.z).toBeLessThan(4.7) // never through the camera
  })

  it('a part pulled out of an exploded model can be thrown too', async () => {
    const { stage, push } = await setup({ inertia: true, autoUpdate: false })
    const scene = new Scene()
    const root = new Object3D()
    scene.add(root)
    const parts = [box(0, 0), box(0.9, 0), box(-0.9, 0)]
    parts.forEach((q) => root.add(q))
    scene.updateMatrixWorld(true)
    stage.add(root, { explode: { snap: 0 } })
    stage.explodedView(root)!.amount = 0.5
    scene.updateMatrixWorld(true)
    const part = parts[1]!
    const x = part.position.x
    push(pinchAt(img(x, 0)))
    let p = img(x, 0)
    for (let i = 0; i < 5; i++) push(pinchAt((p = { x: p.x, y: p.y + 0.04 })))
    letGo(push)
    expect(part.parent).toBe(scene)
    const y = part.position.y
    run(stage, 0.5)
    expect(part.position.y).toBeLessThan(y - 0.3) // image y grows downward, world y shrinks
    expect(parts[0]!.position.y).toBeLessThan(0.5) // the rest of the model did not go with it
    expect(root.position.y).toBe(0)
  })

  it('stopMotion halts it, and removing or disposing leaves nothing running', async () => {
    const a = await flick(true)
    a.stage.stopMotion(a.cube)
    const x = a.cube.position.x
    run(a.stage, 1)
    expect(a.cube.position.x).toBeCloseTo(x, 6)

    const b = await flick(true)
    b.stage.remove(b.cube)
    const bx = b.cube.position.x
    run(b.stage, 1)
    expect(b.cube.position.x).toBeCloseTo(bx, 6)
  })

  it('a thrown pulled-out part snaps into the model when it settles on it', async () => {
    const { stage, push } = await setup({ inertia: { translate: { friction: 6 } }, autoUpdate: false })
    const scene = new Scene()
    const root = new Object3D()
    scene.add(root)
    const parts = [box(0, 0), box(0.9, 0), box(-0.9, 0)]
    parts.forEach((q) => root.add(q))
    scene.updateMatrixWorld(true)
    stage.add(root, { explode: { parts: () => [parts[1]!, parts[2]!] } })
    stage.explodedView(root)!.amount = 0.5
    scene.updateMatrixWorld(true)
    const part = parts[1]!
    const attached: string[] = []
    stage.on('attach', () => attached.push('attach'))
    // Pull it out and park it above the model (holding still before letting go, so no throw).
    const x = part.position.x
    push(pinchAt(img(x, 0)))
    push(pinchAt(img(0.2, 1.4)))
    for (let i = 0; i < 6; i++) push(pinchAt(img(0.2, 1.4)))
    letGo(push)
    run(stage, 1)
    expect(part.parent).toBe(scene)
    expect(attached).toEqual([])

    // Flick it down onto the model: it coasts, settles on the hub and snaps in.
    push(pinchAt(img(0.2, 1.4)))
    for (let i = 1; i <= 4; i++) push(pinchAt({ x: img(0.2, 1.4).x, y: img(0.2, 1.4).y + 0.04 * i }))
    letGo(push)
    expect(part.parent).toBe(scene) // still in flight
    run(stage, 3)
    expect(attached).toEqual(['attach'])
    expect(part.parent).toBe(root)
  })
})

describe('control: throwing physics', () => {
  it('a single controlled object keeps going after a fast drag, and stops when told to', async () => {
    const source = new MockSource()
    const kit = await AirHands.start({ source, smoothing: false, presets: { rotate: { gain: 1 } } })
    const cube = box(0, 0)
    const c = control(kit, cube, { camera, inertia: true, autoUpdate: false })
    let t = 0
    const push = (...h: ReturnType<typeof makeHand>[]) => source.push(makeFrame((t += 40), ...h))
    let p = img(0, 0)
    push(pinchAt(p))
    for (let i = 0; i < 5; i++) push(pinchAt((p = { x: p.x + 0.04, y: p.y })))
    push(makeHand('open'))
    const x = cube.position.x
    for (let i = 0; i < 30; i++) c.update(1 / 60)
    expect(cube.position.x).toBeGreaterThan(x + 0.3)
    c.stopMotion()
    const stopped = cube.position.x
    for (let i = 0; i < 30; i++) c.update(1 / 60)
    expect(cube.position.x).toBe(stopped)
    c.dispose()
  })

  it('does nothing without the option', async () => {
    const source = new MockSource()
    const kit = await AirHands.start({ source, smoothing: false })
    const cube = box(0, 0)
    const c = control(kit, cube, { camera })
    let t = 0
    const push = (...h: ReturnType<typeof makeHand>[]) => source.push(makeFrame((t += 40), ...h))
    let p = img(0, 0)
    push(pinchAt(p))
    for (let i = 0; i < 5; i++) push(pinchAt((p = { x: p.x + 0.04, y: p.y })))
    push(makeHand('open'))
    const x = cube.position.x
    for (let i = 0; i < 30; i++) c.update(1 / 60)
    expect(cube.position.x).toBe(x)
  })
})

describe('stage.configure', () => {
  async function flick(configure: (stage: Awaited<ReturnType<typeof setup>>['stage'], cube: Mesh) => void) {
    const { stage, push } = await setup({ autoUpdate: false })
    const cube = box(0, 0)
    stage.add(cube)
    configure(stage, cube)
    let p = img(0, 0)
    push(pinchAt(p))
    for (let i = 0; i < 5; i++) push(pinchAt((p = { x: p.x + 0.04, y: p.y })))
    push(makeHand('open', { handedness: 'Right' }))
    const x = cube.position.x
    for (let i = 0; i < 60; i++) stage.update(1 / 60)
    return { stage, cube, moved: cube.position.x - x }
  }

  it('turns throwing on and off at runtime, for every object or just one', async () => {
    expect((await flick(() => {})).moved).toBeCloseTo(0, 6)
    expect((await flick((s) => s.configure({ inertia: true }))).moved).toBeGreaterThan(0.3)
    expect((await flick((s, c) => s.configure({ inertia: true }, c))).moved).toBeGreaterThan(0.3)
    const other = await flick((s) => {
      const second = box(3, 3)
      s.add(second)
      s.configure({ inertia: true }, second) // a different object: this one stays still
    })
    expect(other.moved).toBeCloseTo(0, 6)
    const off = await flick((s) => (s.configure({ inertia: true }), s.configure({ inertia: false })))
    expect(off.moved).toBeCloseTo(0, 6)
  })

  it('also reaches objects added later, depth, and limits; and stops a coast that is running', async () => {
    const { stage, push } = await setup({ autoUpdate: false })
    stage.configure({ inertia: true, depth: true, maxScale: 2 })
    const cube = box(0, 0)
    stage.add(cube) // added after configuring: inherits it
    let p = img(0, 0)
    push(pinchAt(p))
    for (let i = 0; i < 5; i++) push(pinchAt((p = { x: p.x + 0.04, y: p.y })))
    push(makeHand('open', { handedness: 'Right' }))
    for (let i = 0; i < 10; i++) stage.update(1 / 60)
    const x = cube.position.x
    stage.configure({ inertia: false }) // switched off mid-flight
    for (let i = 0; i < 30; i++) stage.update(1 / 60)
    expect(cube.position.x).toBe(x)
  })
})

