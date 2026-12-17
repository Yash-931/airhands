import { describe, expect, it } from 'vitest'
import { AirHands, buildTemplate, rotatePlugin, capturePoses, extractPose, fromTemplate, poseDistance, templateSeparation, type Frame, type Hand } from '../src'
import { MockSource, makeFrame, makeHand, type Pose } from '../src/testing'

const ASPECT = 4 / 3

/** Index and middle up, ring and pinky curled, thumb tucked: a "peace" sign built from the fixtures. */
function peace(opts: Parameters<typeof makeHand>[1] = {}): Hand {
  const base = makeHand('point', opts)
  const open = makeHand('open', opts)
  const landmarks = base.landmarks.map((l, i) => (i >= 9 && i <= 12 ? open.landmarks[i]! : l))
  return { ...base, landmarks }
}

/** Turn a hand about its wrist (in true image proportions) and shift it. */
function rotated(hand: Hand, angle: number, dx = 0, dy = 0): Hand {
  const w = hand.landmarks[0]!
  const c = Math.cos(angle)
  const s = Math.sin(angle)
  return {
    ...hand,
    landmarks: hand.landmarks.map((l) => {
      const x = (l.x - w.x) * ASPECT
      const y = l.y - w.y
      return { x: w.x + (x * c - y * s) / ASPECT + dx, y: w.y + x * s + y * c + dy, z: l.z }
    }),
  }
}

/** The same hand as seen on the other side: image mirrored, handedness swapped. */
const mirrored = (hand: Hand): Hand => ({
  ...hand,
  handedness: hand.handedness === 'Left' ? 'Right' : 'Left',
  landmarks: hand.landmarks.map((l) => ({ ...l, x: 1 - l.x })),
})

/** Deterministic jitter. */
function wobble(hand: Hand, seed: number, amount = 0.004): Hand {
  let a = seed
  const r = () => ((a = (a * 1664525 + 1013904223) % 4294967296) / 4294967296 - 0.5) * 2 * amount
  return { ...hand, landmarks: hand.landmarks.map((l) => ({ x: l.x + r(), y: l.y + r(), z: l.z + r() })) }
}

const poses = (hands: Hand[]) => hands.map((h) => extractPose(h))
const recordedPeace = () =>
  buildTemplate('peace', poses(Array.from({ length: 20 }, (_, i) => wobble(peace({ scale: 1 + Math.sin(i) * 0.1 }), i + 1))))
const confidence = (t: ReturnType<typeof recordedPeace>, h: Hand) => fromTemplate(t)(h)

describe('extractPose', () => {
  it('does not depend on where the hand is or how far from the camera', () => {
    const a = extractPose(makeHand('open'))
    expect(poseDistance(a, extractPose(makeHand('open', { dx: 0.1, dy: -0.15 })))).toBeLessThan(1e-9)
    expect(poseDistance(a, extractPose(makeHand('open', { scale: 0.5 })))).toBeLessThan(1e-9)
  })

  it('ignores how the hand is turned in the image by default, and keeps it with orientation: fixed', () => {
    const hand = makeHand('open')
    const turned = rotated(hand, 0.7)
    expect(poseDistance(extractPose(hand), extractPose(turned))).toBeLessThan(1e-9)
    expect(poseDistance(extractPose(hand, { orientation: 'fixed' }), extractPose(turned, { orientation: 'fixed' }))).toBeGreaterThan(0.3)
  })

  it('matches a hand with its mirror image on the other hand', () => {
    const right = peace()
    expect(poseDistance(extractPose(right), extractPose(mirrored(right)))).toBeLessThan(1e-9)
  })

  it('tells the fixture poses apart by well over the minimum tolerance', () => {
    const all: Pose[] = ['open', 'fist', 'pinch', 'point']
    for (const a of all) for (const b of all) if (a !== b) expect(poseDistance(extractPose(makeHand(a)), extractPose(makeHand(b)))).toBeGreaterThan(0.18)
  })
})

describe('templates', () => {
  const t = recordedPeace()

  it('match the recorded pose wherever, however big, tilted or on the other hand', () => {
    expect(confidence(t, peace())).toBeGreaterThan(0.9)
    expect(confidence(t, peace({ dx: 0.12, dy: -0.1, scale: 0.6 }))).toBeGreaterThan(0.9)
    expect(confidence(t, rotated(peace(), 0.4, 0.05))).toBeGreaterThan(0.9)
    expect(confidence(t, mirrored(peace()))).toBeGreaterThan(0.9)
    expect(confidence(t, wobble(peace(), 99, 0.006))).toBeGreaterThan(0.7)
  })

  it('do not match other poses', () => {
    for (const pose of ['open', 'fist', 'pinch', 'point'] as Pose[]) expect(confidence(t, makeHand(pose))).toBeLessThan(0.3) // under the default exit (0.45) even for 'point', one finger away
  })

  it('get looser with tolerance and stricter when the samples barely vary', () => {
    const still = buildTemplate('still', poses([peace(), peace()]))
    const loose = buildTemplate('loose', poses([peace(), peace()]), [], { tolerance: 3 })
    const off = wobble(peace(), 7, 0.012)
    expect(fromTemplate(loose)(off)).toBeGreaterThan(fromTemplate(still)(off))
  })

  it('score 0 for a hand that is closer to a "not this" example', () => {
    const point = buildTemplate('point', poses(Array.from({ length: 10 }, (_, i) => wobble(makeHand('point'), i + 1))))
    const withNot = buildTemplate('point', poses(Array.from({ length: 10 }, (_, i) => wobble(makeHand('point'), i + 1))), poses([peace()]), { tolerance: 3 })
    expect(fromTemplate(point)(peace())).toBeGreaterThan(0) // loose enough to confuse them...
    expect(fromTemplate(withNot)(peace())).toBe(0) // ...until told not to
    expect(fromTemplate(withNot)(makeHand('point'))).toBe(1)
  })

  it('survive JSON, and bad data is refused', () => {
    const copy = JSON.parse(JSON.stringify(t))
    expect(fromTemplate(copy)(peace())).toBeGreaterThan(0.9)
    expect(() => fromTemplate({ version: 2 } as never)).toThrow(/template/)
    expect(() => buildTemplate('x', [])).toThrow()
  })

  it('report how close two gestures are', () => {
    const open = buildTemplate('open', poses(Array.from({ length: 10 }, (_, i) => wobble(makeHand('open'), i + 1))))
    expect(templateSeparation(t, open)).toBeGreaterThan(1)
    expect(templateSeparation(t, t)).toBe(0)
  })
})

describe('recording with a kit', () => {
  async function setup() {
    const source = new MockSource()
    const kit = await AirHands.start({ source, smoothing: false })
    let time = 0
    const feed = (ms: number, hand: () => Hand | null, step = 33) => {
      for (let i = 0; i < ms / step; i++) source.push(makeFrame((time += step), ...(hand() ? [hand()!] : [])))
    }
    return { kit, feed }
  }

  it('records a pose while it is held and the gesture then fires on it', async () => {
    const { kit, feed } = await setup()
    const events: string[] = []
    let n = 0
    const recording = kit.record('peace')
    feed(1700, () => wobble(peace(), ++n))
    const template = await recording
    expect(template.name).toBe('peace')
    expect(template.samples.length).toBeGreaterThanOrEqual(10)
    expect(template.samples.length).toBeLessThanOrEqual(30)

    kit.gesture('peace', fromTemplate(template), { minHoldMs: 80 })
    kit.on('peace:start', () => events.push('start'))
    kit.on('peace:end', () => events.push('end'))
    feed(300, () => peace({ dx: 0.05 }))
    feed(300, () => makeHand('fist'))
    expect(events).toEqual(['start', 'end'])
  })

  it('waits for a hand to appear, and fails when none does or too few poses arrive', async () => {
    const { kit, feed } = await setup()
    const none = kit.record('x', { waitMs: 1000 })
    const assertion = expect(none).rejects.toThrow(/No hand/)
    feed(1500, () => null)
    await assertion

    const brief = kit.record('x', { durationMs: 1000, minSamples: 10 })
    const few = expect(brief).rejects.toThrow(/Only 3 poses/)
    feed(1800, () => peace(), 600) // a slow source: three frames in the time window
    await few
  })

  it('reports progress, picks the requested hand, and can be cancelled', async () => {
    const { kit, feed } = await setup()
    const progress: number[] = []
    const left = kit.record('l', { hand: 'Left', onProgress: (p) => progress.push(p.progress) })
    feed(1700, () => peace({ handedness: 'Left' }))
    const t = await left
    expect(progress.at(-1)).toBe(1)
    expect(t.samples.length).toBeGreaterThan(5)

    const abort = new AbortController()
    const cancelled = kit.record('c', { signal: abort.signal })
    abort.abort()
    await expect(cancelled).rejects.toThrow(/cancelled/)
  })

  it('capturePoses works on any frame stream', async () => {
    let cb: (f: Frame) => void = () => {}
    const p = capturePoses((c) => ((cb = c), () => {}), { durationMs: 300, minSamples: 3 })
    for (let t = 0; t <= 400; t += 33) cb(makeFrame(t, makeHand('open')))
    expect((await p).length).toBeGreaterThanOrEqual(3)
  })
})

describe('mapping a gesture to an interaction', () => {
  const peaceTemplate = recordedPeace()

  async function setup(presets: ConstructorParameters<typeof Object>[0] = {}) {
    const source = new MockSource()
    const kit = await AirHands.start({ source, smoothing: false, presets: presets as never })
    kit.gesture('peace', fromTemplate(peaceTemplate), { minHoldMs: 80 })
    let t = 0
    return { kit, push: (...h: Hand[]) => source.push(makeFrame((t += 40), ...h)) }
  }

  it('rotate can run on a recorded pose instead of the fist (via presets)', async () => {
    const { kit, push } = await setup({ rotate: { gesture: 'peace', gain: 1 } })
    const yaw: number[] = []
    kit.on('rotate:update', (e) => yaw.push(e.delta.yaw))
    for (let i = 0; i < 3; i++) push(makeHand('fist')) // the old pose does nothing now
    push(makeHand('fist', { dx: 0.1 }))
    expect(yaw).toEqual([])
    for (let i = 0; i < 3; i++) push(peace())
    push(peace({ dx: 0.1 }))
    expect(yaw.at(-1)).toBeCloseTo(0.1, 5)
  })

  it('a preset can be swapped at runtime with kit.use, and grab can follow the index fingertip', async () => {
    const { kit, push } = await setup({ rotate: false, grab: false })
    kit.use(rotatePlugin({ gesture: 'peace', gain: 1, anchor: 'index' }))
    const moves: number[] = []
    kit.on('rotate:update', (e) => moves.push(e.delta.yaw))
    for (let i = 0; i < 3; i++) push(peace())
    push(peace({ dx: 0.05 }))
    expect(moves.at(-1)).toBeCloseTo(0.05, 5)
  })

  it('a recorded gesture can drive your own code with no preset involved', async () => {
    const { kit, push } = await setup()
    const calls: string[] = []
    kit.on('peace:start', () => calls.push('toggle'))
    for (let i = 0; i < 3; i++) push(peace())
    expect(calls).toEqual(['toggle'])
  })
})
