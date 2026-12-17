import { afterEach, describe, expect, it, vi } from 'vitest'
import { AirHands, createViewMapper, pinchPoint } from '../src'
import { buildConstraints, listCameras } from '../src/input/camera'
import { MockSource, makeFrame, makeHand } from '../src/testing'

const WIDE = { width: 1280, height: 720 } // 16:9
const TALL = { width: 720, height: 1280 } // 9:16
const SQUARE_VIEW = { aspect: 1 }

describe('createViewMapper', () => {
  it('stretch with no zone is the identity and allocates nothing', () => {
    const m = createViewMapper()
    const p = { x: 0.3, y: 0.7, z: 0.1 }
    const frame = makeFrame(0, makeHand('open'))
    expect(m.identity).toBe(true)
    expect(m.mapPoint(p)).toBe(p)
    expect(m.mapFrame(frame)).toBe(frame)
  })

  it('cover crops the sides of a wide image shown in a square viewport', () => {
    const m = createViewMapper({ fit: 'cover', ...SQUARE_VIEW })
    expect(m.mapPoint({ x: 0.5, y: 0.3 }, WIDE)).toEqual({ x: 0.5, y: 0.3 })
    // The visible band is the middle 9/16 of the width: its edges land on 0 and 1.
    const edge = 0.5 + 0.5 / (16 / 9)
    expect(m.mapPoint({ x: edge, y: 0.5 }, WIDE).x).toBeCloseTo(1, 6)
    expect(m.mapPoint({ x: 1 - edge, y: 0.5 }, WIDE).x).toBeCloseTo(0, 6)
    expect(m.mapPoint({ x: 1, y: 0.5 }, WIDE).x).toBeGreaterThan(1) // cropped away: outside the viewport
  })

  it('cover crops top and bottom of a tall image', () => {
    const m = createViewMapper({ fit: 'cover', ...SQUARE_VIEW })
    const edge = 0.5 + 0.5 / (16 / 9)
    expect(m.mapPoint({ x: 0.2, y: edge }, TALL).y).toBeCloseTo(1, 6)
    expect(m.mapPoint({ x: 0.2, y: 0.5 }, TALL)).toEqual({ x: 0.2, y: 0.5 })
  })

  it('cover is the identity when image and viewport have the same aspect', () => {
    const m = createViewMapper({ fit: 'cover', aspect: 16 / 9 })
    const out = m.mapPoint({ x: 0.2, y: 0.8 }, WIDE)
    expect(out.x).toBeCloseTo(0.2, 9)
    expect(out.y).toBeCloseTo(0.8, 9)
  })

  it('contain letterboxes: the whole image fits inside the viewport', () => {
    const m = createViewMapper({ fit: 'contain', ...SQUARE_VIEW })
    expect(m.mapPoint({ x: 0.4, y: 0 }, WIDE).x).toBeCloseTo(0.4, 9)
    expect(m.mapPoint({ x: 0.4, y: 0 }, WIDE).y).toBeCloseTo(0.5 - 0.5 / (16 / 9), 6)
    expect(m.mapPoint({ x: 0.4, y: 1 }, WIDE).y).toBeCloseTo(0.5 + 0.5 / (16 / 9), 6)
    // Tall image: pillarbox bars left and right.
    expect(m.mapPoint({ x: 0, y: 0.4 }, TALL).x).toBeCloseTo(0.5 - 0.5 / (16 / 9), 6)
  })

  it('zone (reach) stretches the central region over the whole viewport, without clamping', () => {
    const m = createViewMapper({ zone: 0.5 })
    expect(m.identity).toBe(false)
    expect(m.mapPoint({ x: 0.5, y: 0.5 })).toEqual({ x: 0.5, y: 0.5 })
    expect(m.mapPoint({ x: 0.25, y: 0.25 })).toEqual({ x: 0, y: 0 })
    expect(m.mapPoint({ x: 0.75, y: 0.75 })).toEqual({ x: 1, y: 1 })
    expect(m.mapPoint({ x: 0, y: 1 })).toEqual({ x: -0.5, y: 1.5 })
  })

  it('zone accepts an arbitrary rect, and 1 means no zone', () => {
    const m = createViewMapper({ zone: { x: 0.5, y: 0, width: 0.5, height: 1 } })
    expect(m.mapPoint({ x: 0.75, y: 0.4 })).toEqual({ x: 0.5, y: 0.4 })
    expect(createViewMapper({ zone: 1 }).identity).toBe(true)
  })

  it('zone and fit compose: the zone region is what gets fitted', () => {
    // 4:3 image, centered zone keeps 4:3; cover into 16:9 crops top/bottom of that region.
    const m = createViewMapper({ zone: 0.5, fit: 'cover', aspect: 16 / 9 })
    const size = { width: 640, height: 480 }
    const out = m.mapPoint({ x: 0.75, y: 0.25 }, size) // region corner (1, 0) before fit
    expect(out.x).toBeCloseTo(1, 6)
    expect(out.y).toBeCloseTo((0 - 0.5) * (16 / 9 / (4 / 3)) + 0.5, 6)
  })

  it('uses imageAspect when the source reports no size, and the size when it does', () => {
    const m = createViewMapper({ fit: 'cover', aspect: 1, imageAspect: 2 })
    expect(m.mapPoint({ x: 0.75, y: 0.5 }).x).toBeCloseTo((0.75 - 0.5) * 2 + 0.5, 9)
    expect(m.mapPoint({ x: 0.75, y: 0.5 }, { width: 100, height: 100 }).x).toBeCloseTo(0.75, 9)
  })

  it('re-reads a function aspect on every call', () => {
    let aspect = 1
    const m = createViewMapper({ fit: 'cover', aspect: () => aspect })
    const a = m.mapPoint({ x: 0.7, y: 0.5 }, WIDE).x
    aspect = 16 / 9
    const b = m.mapPoint({ x: 0.7, y: 0.5 }, WIDE).x
    expect(a).not.toBeCloseTo(b, 3)
    expect(b).toBeCloseTo(0.7, 9)
  })

  it('maps hands without touching z, handedness or score, and does not mutate the input', () => {
    const m = createViewMapper({ zone: 0.5 })
    const hand = { ...makeHand('open', { handedness: 'Left' }), score: 0.77 }
    const before = JSON.stringify(hand)
    const out = m.mapHand(hand)
    expect(JSON.stringify(hand)).toBe(before)
    expect(out.handedness).toBe('Left')
    expect(out.score).toBe(0.77)
    expect(out.landmarks[8]!.z).toBe(hand.landmarks[8]!.z)
    expect(out.landmarks[8]!.x).not.toBe(hand.landmarks[8]!.x)
  })
})

describe('AirHands with a view', () => {
  const start = async (view: Parameters<typeof AirHands.start>[0] extends infer O ? (O extends { view?: infer V } ? V : never) : never) => {
    const source = new MockSource()
    const kit = await AirHands.start({ source, smoothing: false, view })
    return { source, kit }
  }

  it('delivers frames, interaction positions and gesture hands in viewport space', async () => {
    const { source, kit } = await start({ fit: 'cover', aspect: 1, imageAspect: 16 / 9 })
    const raw = makeHand('pinch')
    const u = pinchPoint(raw)
    const expectX = (u.x - 0.5) * (16 / 9) + 0.5

    let grabX = NaN
    let handX = NaN
    kit.on('grab:start', (e) => (grabX = e.position.x))
    kit.on('pinch:start', (e) => (handX = e.hand.landmarks[0]!.x))
    source.push(makeFrame(0, raw))

    expect(grabX).toBeCloseTo(expectX, 6)
    expect(handX).toBeCloseTo((raw.landmarks[0]!.x - 0.5) * (16 / 9) + 0.5, 6)
    expect(kit.frame.hands[0]!.landmarks[0]!.x).toBeCloseTo(handX, 9)
  })

  it('classifies gestures on the raw image, so a view never changes which gestures fire', async () => {
    const names = async (view?: Parameters<typeof start>[0]) => {
      const source = new MockSource()
      const kit = await AirHands.start({ source, smoothing: false, ...(view ? { view } : {}) })
      const log: string[] = []
      kit.on('*', (e) => 'gesture' in e && e.phase === 'start' && log.push(e.gesture))
      let t = 0
      for (const pose of ['open', 'pinch', 'open', 'fist', 'open', 'point'] as const) {
        for (let i = 0; i < 8; i++) source.push(makeFrame((t += 16), makeHand(pose)))
      }
      return log
    }
    const plain = await names()
    expect(plain).toEqual(expect.arrayContaining(['pinch', 'fist', 'open', 'point']))
    expect(await names({ zone: 0.3 })).toEqual(plain)
    expect(await names({ fit: 'cover', aspect: 2.5 })).toEqual(plain)
  })

  it('setView changes the mapping at runtime; view returns a copy', async () => {
    const { source, kit } = await start({})
    const xs: number[] = []
    kit.onFrame((f) => xs.push(f.hands[0]!.landmarks[0]!.x))
    const hand = makeHand('open')
    source.push(makeFrame(0, hand))
    kit.setView({ zone: 0.5 })
    source.push(makeFrame(16, hand))
    expect(xs[0]).toBe(hand.landmarks[0]!.x)
    expect(xs[1]).toBeCloseTo((hand.landmarks[0]!.x - 0.25) / 0.5, 9)

    const copy = kit.view
    copy.zone = 1
    expect(kit.view.zone).toBe(0.5)
  })

  it('two-hand roll uses the viewport aspect by default when a view is given', async () => {
    const both = (lift: number) => [
      makeHand('pinch', { handedness: 'Left', dx: -0.1, dy: -lift }),
      makeHand('pinch', { handedness: 'Right', dx: 0.1, dy: lift }),
    ]
    const roll = async (view?: { aspect: number }) => {
      const source = new MockSource()
      const kit = await AirHands.start({ source, smoothing: false, ...(view ? { view } : {}) })
      let rotation = 0
      kit.on('scale:update', (e) => (rotation = e.rotation))
      source.push(makeFrame(0, ...both(0)))
      source.push(makeFrame(16, ...both(0.1)))
      return rotation
    }
    // hands are 0.2 apart in x and 0.2 apart in y: atan2(dy, dx * aspect)
    expect(await roll({ aspect: 2 })).toBeCloseTo(Math.atan2(0.2, 0.2 * 2), 4)
    expect(await roll({ aspect: 1 })).toBeCloseTo(Math.atan2(0.2, 0.2), 4)
  })
})

describe('camera config', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('builds default constraints: front camera, 640x480', () => {
    expect(buildConstraints()).toEqual({ video: { width: 640, height: 480, facingMode: 'user' }, audio: false })
  })

  it('supports size, frame rate and the back camera', () => {
    expect(buildConstraints({ width: 1280, height: 720, frameRate: 30, facingMode: 'environment' })).toEqual({
      video: { width: 1280, height: 720, frameRate: 30, facingMode: 'environment' },
      audio: false,
    })
  })

  it('a deviceId wins over facingMode and is required (exact)', () => {
    const { video } = buildConstraints({ deviceId: 'cam-2', facingMode: 'environment' })
    expect(video).toEqual({ width: 640, height: 480, deviceId: { exact: 'cam-2' } })
  })

  it('lists only video inputs', async () => {
    vi.stubGlobal('navigator', {
      mediaDevices: {
        enumerateDevices: async () => [
          { kind: 'audioinput', deviceId: 'mic', label: 'Mic' },
          { kind: 'videoinput', deviceId: 'a', label: 'FaceTime HD' },
          { kind: 'videoinput', deviceId: 'b', label: '' },
        ],
      },
    })
    expect(await listCameras()).toEqual([
      { deviceId: 'a', label: 'FaceTime HD' },
      { deviceId: 'b', label: '' },
    ])
  })
})
