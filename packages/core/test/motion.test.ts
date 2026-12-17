import { describe, expect, it } from 'vitest'
import { AirHands, StrokeTracker, buildMotionTemplate, motionConfidence, motionShape, shapeDistance, type MotionEvent, type Stroke, type SwipeEvent } from '../src'
import { MockSource, makeFrame, makeHand } from '../src/testing'

type P = [number, number]

/** A path of `n` steps, as offsets of the hand from where it starts. */
const line = (dx: number, dy: number, n = 10): P[] => Array.from({ length: n + 1 }, (_, i) => [(dx * i) / n, (dy * i) / n])
const circle = (r: number, n = 24, ccw = false): P[] =>
  Array.from({ length: n + 1 }, (_, i) => {
    const a = ((ccw ? -1 : 1) * (i / n) * Math.PI * 2) - Math.PI / 2
    return [r * Math.cos(a), r * (Math.sin(a) + 1)] as P
  })
const wave = (n = 24): P[] => Array.from({ length: n + 1 }, (_, i) => [0.3 * (i / n), 0.06 * Math.sin((i / n) * Math.PI * 4)] as P)
const jitter = (path: P[], seed: number, amount = 0.004): P[] => {
  let a = seed
  const r = () => ((a = (a * 1664525 + 1013904223) % 4294967296) / 4294967296 - 0.5) * 2 * amount
  return path.map(([x, y]) => [x + r(), y + r()])
}
const shift = (path: P[], x: number, y: number): P[] => path.map(([px, py]) => [px + x, py + y])
const scaled = (path: P[], k: number): P[] => path.map(([x, y]) => [x * k, y * k])

/** The shape of a path as the recognizer sees it (x in image heights). */
const asShape = (path: P[]) => motionShape(path.map(([x, y]) => ({ x: x * (4 / 3), y })))

async function setup(options: ConstructorParameters<typeof Object>[0] = {}) {
  const source = new MockSource()
  const kit = await AirHands.start({ source, smoothing: false, presets: options as never })
  let t = 0
  let pos: P = [0, 0]
  const frame = (x: number, y: number, pose: Parameters<typeof makeHand>[0] = 'open') => {
    pos = [x, y]
    source.push(makeFrame((t += 33), makeHand(pose, { dx: x, dy: y })))
  }
  /** Hold still where the hand is. */
  const idle = (ms: number, pose?: Parameters<typeof makeHand>[0]) => {
    for (let i = 0; i < ms / 33; i++) frame(pos[0], pos[1], pose)
  }
  /** Move along a path starting from where the hand is, then hold still so the movement ends. */
  const perform = (path: P[], pose?: Parameters<typeof makeHand>[0], rest = 12) => {
    const [ox, oy] = pos
    for (const [x, y] of path) frame(ox + x, oy + y, pose)
    idle(rest * 33, pose)
  }
  return { kit, source, frame, perform, idle, at: () => pos }
}

describe('swipe', () => {
  it('fires once per quick sweep, with direction as the user sees it', async () => {
    const { kit, frame, idle, at } = await setup()
    const seen: SwipeEvent[] = []
    kit.on('swipe', (e) => seen.push(e))
    const sweep = (dx: number, dy: number) => {
      const [ox, oy] = at()
      for (const [x, y] of line(dx, dy, 8)) frame(ox + x, oy + y)
      idle(700) // past the cooldown, and the hand stays where it ended
    }
    sweep(0.45, 0)
    sweep(-0.45, 0)
    sweep(0, -0.5)
    sweep(0, 0.5)
    expect(seen.map((e) => e.direction)).toEqual(['right', 'left', 'up', 'down'])
    expect(seen[0]!.speed).toBeGreaterThan(1.5)
    expect(seen[0]!.distance).toBeGreaterThan(0.4)
    // The swipe carries its path (viewport space, left to right here), for hit-testing along it.
    expect(seen[0]!.path.length).toBeGreaterThan(2)
    expect(seen[0]!.path[0]).toEqual(seen[0]!.from)
    expect(seen[0]!.path.at(-1)).toEqual(seen[0]!.to)
    expect(seen[0]!.to.x).toBeGreaterThan(seen[0]!.from.x)
  })

  it('emits the directional event as well, and ignores slow drifts, short flicks and diagonals', async () => {
    const { kit, frame, idle, at } = await setup()
    const dirs: string[] = []
    kit.on('swipe:right', () => dirs.push('right'))
    kit.on('swipe', (e) => dirs.push(`any:${e.direction}`))
    const go = (dx: number, dy: number, n: number) => {
      const [ox, oy] = at()
      for (const [x, y] of line(dx, dy, n)) frame(ox + x, oy + y)
      idle(700)
    }
    go(0.45, 0, 60) // slow: two seconds
    go(0.08, 0, 3) // short
    go(0.4, 0.4, 8) // diagonal
    expect(dirs).toEqual([])
    go(0.45, 0.02, 8)
    expect(dirs).toEqual(['right', 'any:right'])
  })

  it('does not count a drag: a pinching or fisting hand is not swiping', async () => {
    const { kit, frame, idle, at } = await setup({ grab: false, rotate: false })
    const seen: string[] = []
    kit.on('swipe', (e) => seen.push(e.direction))
    for (const pose of ['pinch', 'fist'] as const) {
      idle(300)
      idle(100, pose) // the pose is held before moving
      const [ox, oy] = at()
      for (const [x, y] of line(0.45, 0, 8)) frame(ox + x, oy + y, pose)
    }
    expect(seen).toEqual([])
  })

  it('has a cooldown, and can be turned off or tuned', async () => {
    const a = await setup()
    const count: number[] = []
    a.kit.on('swipe', () => count.push(1))
    for (const [x, y] of line(0.8, 0, 14)) a.frame(x, y) // one long sweep must not fire twice
    expect(count.length).toBe(1)

    const off = await setup({ swipe: false })
    const none: number[] = []
    off.kit.on('swipe', () => none.push(1))
    for (const [x, y] of line(0.45, 0, 8)) off.frame(x, y)
    expect(none).toEqual([])

    const strict = await setup({ swipe: { minDistance: 1.2 } })
    const few: number[] = []
    strict.kit.on('swipe', () => few.push(1))
    for (const [x, y] of line(0.45, 0, 8)) strict.frame(x, y)
    expect(few).toEqual([])
  })
})

describe('StrokeTracker', () => {
  const run = (frames: { x: number; y: number }[], step = 33) => {
    const strokes: Stroke[] = []
    const tracker = new StrokeTracker((s) => strokes.push(s))
    frames.forEach((p, i) => tracker.feed('Right', p.x, p.y, i * step))
    return strokes
  }

  it('cuts one stroke per movement, ignoring tremor and slow drift', () => {
    const still = Array.from({ length: 10 }, () => ({ x: 0, y: 0 }))
    const drift = Array.from({ length: 40 }, (_, i) => ({ x: i * 0.0015, y: 0 })) // 0.045 heights/s
    const from = drift[drift.length - 1]!
    const move1 = line(0.4, 0.2, 10).map(([x, y]) => ({ x: from.x + x, y }))
    const end1 = move1[move1.length - 1]!
    const hold = (p: { x: number; y: number }) => Array.from({ length: 8 }, () => p)
    const move2 = line(-0.4, 0.3, 10).map(([x, y]) => ({ x: end1.x + x, y: end1.y + y }))
    const end2 = move2[move2.length - 1]!
    const strokes = run([...still, ...drift, ...move1, ...hold(end1), ...move2, ...hold(end2)])
    expect(strokes).toHaveLength(2)
    expect(strokes[0]!.length).toBeGreaterThan(0.4)
  })

  it('keeps a back-and-forth wave together as one stroke, and drops tiny movements', () => {
    const w = wave().map(([x, y]) => ({ x, y }))
    const hold = Array.from({ length: 8 }, () => ({ x: 0.3, y: 0 }))
    expect(run([...w, ...hold])).toHaveLength(1)
    expect(run([...line(0.05, 0, 3).map(([x, y]) => ({ x, y })), ...hold])).toHaveLength(0)
  })

  it('ends the stroke when the hand leaves the picture', () => {
    const strokes: Stroke[] = []
    const tracker = new StrokeTracker((s) => strokes.push(s))
    line(0.5, 0, 10).forEach(([x, y], i) => tracker.feed('Left', x, y, i * 33))
    tracker.lost('Left')
    expect(strokes).toHaveLength(1)
  })
})

describe('motion shapes and templates', () => {
  it('ignore where, how big and how fast, but not which way', () => {
    const base = asShape(circle(0.1))
    expect(shapeDistance(base, asShape(shift(scaled(circle(0.1), 2.5), 0.3, 0.2)))).toBeLessThan(1e-9)
    expect(shapeDistance(base, asShape(circle(0.1, 40)))).toBeLessThan(0.02) // sampled more finely
    expect(shapeDistance(base, asShape(circle(0.1, 24, true)))).toBeGreaterThan(0.2) // the other way round
    expect(shapeDistance(asShape(line(0.4, 0)), asShape(line(-0.4, 0)))).toBeGreaterThan(0.5)
    expect(shapeDistance(asShape(line(0.4, 0)), asShape(circle(0.1)))).toBeGreaterThan(0.2)
  })

  const circles = buildMotionTemplate('circle', [1, 2, 3].map((i) => asShape(jitter(scaled(circle(0.1), 1 + i * 0.1), i, 0.003))))
  const confidence = (path: P[]) => motionConfidence(circles, path.map(([x, y]) => ({ x: x * (4 / 3), y })))

  it('match the recorded shape and not others', () => {
    expect(confidence(shift(circle(0.14), 0.2, 0.1))).toBeGreaterThan(0.9)
    expect(confidence(jitter(circle(0.1), 9, 0.006))).toBeGreaterThan(0.7)
    expect(confidence(circle(0.1, 24, true))).toBeLessThan(0.3)
    expect(confidence(line(0.4, 0))).toBeLessThan(0.1)
    expect(confidence(wave())).toBeLessThan(0.3)
  })

  it('survive JSON, and refuse bad data', () => {
    const copy = JSON.parse(JSON.stringify(circles))
    expect(motionConfidence(copy, circle(0.1).map(([x, y]) => ({ x, y })))).toBeGreaterThan(0)
    expect(() => motionConfidence({ version: 2 } as never, [])).toThrow(/template/)
    expect(() => buildMotionTemplate('x', [])).toThrow()
  })
})

describe('recording and recognizing motions with a kit', () => {
  it('records repetitions of a movement, then recognizes it, and only it', async () => {
    const { kit, perform, idle } = await setup({ swipe: false })
    const recording = kit.recordMotion('circle')
    for (let i = 0; i < 3; i++) perform(jitter(circle(0.1 + i * 0.01), i + 1))
    const template = await recording
    expect(template.samples).toHaveLength(3)

    const stop = kit.motion('circle', template)
    const fired: MotionEvent[] = []
    kit.on('motion:circle', (e) => fired.push(e))
    const any: string[] = []
    kit.on('motion', (e) => any.push(e.name))

    perform(circle(0.15))
    perform(line(0.4, 0))
    perform(circle(0.1, 24, true))
    expect(fired).toHaveLength(1)
    expect(fired[0]!.confidence).toBeGreaterThan(0.7)
    expect(fired[0]!.handedness).toBe('Right')
    expect(any).toEqual(['circle'])

    stop()
    perform(circle(0.1))
    expect(fired).toHaveLength(1)
    idle(100)
  })

  it('can add repetitions to an existing template, and picks the best of several motions', async () => {
    const { kit, perform } = await setup({ swipe: false })
    const first = kit.recordMotion('shape', { repeats: 2 })
    perform(circle(0.1))
    perform(circle(0.12))
    const t1 = await first
    const more = kit.recordMotion('shape', { repeats: 1, into: t1 })
    perform(circle(0.11))
    expect((await more).samples).toHaveLength(3)

    const lineRec = kit.recordMotion('slash', { repeats: 2 })
    perform(line(0.4, 0.3))
    perform(line(0.45, 0.32))
    kit.motion('shape', t1)
    kit.motion('slash', await lineRec)
    const names: string[] = []
    kit.on('motion', (e) => names.push(e.name))
    perform(circle(0.1))
    perform(line(0.4, 0.3))
    expect(names).toEqual(['shape', 'slash'])
  })

  it('fails when nothing moves, and can be cancelled', async () => {
    const { kit, idle } = await setup()
    const none = kit.recordMotion('x', { timeoutMs: 1000 })
    const check = expect(none).rejects.toThrow(/No movement/)
    idle(1500)
    await check

    const abort = new AbortController()
    const cancelled = kit.recordMotion('y', { signal: abort.signal })
    abort.abort()
    await expect(cancelled).rejects.toThrow(/cancelled/)
  })
})
