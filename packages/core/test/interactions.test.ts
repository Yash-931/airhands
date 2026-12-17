import { describe, expect, it } from 'vitest'
import { AirHands, type ExplodeEvent, type GrabEvent, type Plugin, type RotateEvent, type ScaleEvent } from '../src'
import { MockSource, makeFrame, makeHand } from '../src/testing'

async function setup(options: Parameters<typeof AirHands.start>[0] = {}) {
  const source = new MockSource()
  const kit = await AirHands.start({ source, smoothing: false, presets: { scale: { aspect: 1 }, rotate: { gain: 1 } }, ...options })
  const log: string[] = []
  kit.on('*', (e) => {
    if ('type' in e) log.push(`${e.type}:${e.phase}`)
  })
  return { source, kit, log }
}

describe('grab (one-hand pinch-drag)', () => {
  it('starts on pinch, reports exact deltas, and ends on release', async () => {
    const { source, kit } = await setup()
    const events: GrabEvent[] = []
    kit.on('grab:start', (e) => events.push(e))
    kit.on('grab:update', (e) => events.push(e))
    kit.on('grab:end', (e) => events.push(e))

    source.push(makeFrame(0, makeHand('pinch', { dx: 0 })))
    source.push(makeFrame(16, makeHand('pinch', { dx: 0.1 })))
    source.push(makeFrame(32, makeHand('pinch', { dx: 0.1, dy: 0.05 })))
    source.push(makeFrame(48, makeHand('open')))

    expect(events.map((e) => e.phase)).toEqual(['start', 'update', 'update', 'end'])
    expect(events[1]!.delta.x).toBeCloseTo(0.1, 6)
    expect(events[2]!.delta.y).toBeCloseTo(0.05, 6)
    expect(events[2]!.total.x).toBeCloseTo(0.1, 6)
    expect(events[2]!.total.y).toBeCloseTo(0.05, 6)
    expect(events[0]!.handedness).toBe('Right')
  })

  it('survives a one-frame tracking dropout without restarting', async () => {
    const { source, log } = await setup()
    source.push(makeFrame(0, makeHand('pinch')))
    source.push(makeFrame(16)) // hand lost
    source.push(makeFrame(32, makeHand('pinch', { dx: 0.05 })))
    expect(log.filter((l) => l === 'grab:start')).toHaveLength(1)
    expect(log.filter((l) => l === 'grab:end')).toHaveLength(0)
  })

  it('ends if the grace period expires while the hand is lost', async () => {
    const { source, log } = await setup()
    source.push(makeFrame(0, makeHand('pinch')))
    source.push(makeFrame(400))
    expect(log).toEqual(['grab:start', 'grab:end'])
  })
})

describe('rotate (one-hand fist-drag)', () => {
  it('maps fist movement to yaw/pitch', async () => {
    const { source, kit } = await setup()
    const events: RotateEvent[] = []
    kit.on('rotate:start', (e) => events.push(e))
    kit.on('rotate:update', (e) => events.push(e))
    kit.on('rotate:end', (e) => events.push(e))

    // Fists are debounced (80ms), so hold before moving.
    source.push(makeFrame(0, makeHand('fist')))
    source.push(makeFrame(100, makeHand('fist')))
    source.push(makeFrame(116, makeHand('fist', { dx: 0.1, dy: -0.04 })))
    source.push(makeFrame(132, makeHand('open')))

    expect(events.map((e) => e.phase)).toEqual(['start', 'update', 'end'])
    expect(events[1]!.delta.yaw).toBeCloseTo(0.1, 6)
    expect(events[1]!.delta.pitch).toBeCloseTo(-0.04, 6)
  })

  it('does not rotate while pinching', async () => {
    const { source, log } = await setup()
    source.push(makeFrame(0, makeHand('pinch')))
    source.push(makeFrame(100, makeHand('pinch', { dx: 0.1 })))
    expect(log.some((l) => l.startsWith('rotate'))).toBe(false)
  })
})

describe('scale (two-hand pinch)', () => {
  const both = (t: number, spread: number, lift = 0) =>
    makeFrame(
      t,
      makeHand('pinch', { handedness: 'Left', dx: -spread, dy: -lift }),
      makeHand('pinch', { handedness: 'Right', dx: spread, dy: lift }),
    )

  it('takes over from grab and reports scale as a distance ratio', async () => {
    const { source, kit, log } = await setup()
    const events: ScaleEvent[] = []
    kit.on('scale:start', (e) => events.push(e))
    kit.on('scale:update', (e) => events.push(e))
    kit.on('scale:end', (e) => events.push(e))

    // Right hand grabs first.
    source.push(makeFrame(0, makeHand('pinch', { handedness: 'Right' })))
    expect(log).toEqual(['grab:start'])

    source.push(both(16, 0.1))
    source.push(both(32, 0.2)) // twice as far apart
    source.push(both(48, 0.1))

    expect(log).toContain('grab:end')
    expect(events[0]!.phase).toBe('start')
    expect(events[0]!.scale).toBeCloseTo(1, 6)
    expect(events[1]!.scale).toBeCloseTo(2, 6)
    expect(events[1]!.delta).toBeCloseTo(2, 6)
    expect(events[2]!.scale).toBeCloseTo(1, 6)
  })

  it('reports roll as the angle between the two pinch points', async () => {
    const { source, kit } = await setup()
    const events: ScaleEvent[] = []
    kit.on('scale:update', (e) => events.push(e))
    source.push(both(0, 0.2))
    source.push(both(16, 0.2, 0.2)) // right hand lower, left higher: clockwise on screen
    expect(events[0]!.rotation).toBeCloseTo(Math.atan2(0.4, 0.4), 4)
  })

  it('ends scale and resumes grab when one hand releases', async () => {
    const { source, log } = await setup()
    source.push(both(0, 0.1))
    source.push(makeFrame(16, makeHand('open', { handedness: 'Left' }), makeHand('pinch', { handedness: 'Right', dx: 0.1 })))
    // Within the handoff frame the two events can arrive in either order (plugins run in install
    // order). That is harmless: start/end events carry zero/identity deltas.
    expect(log).toHaveLength(3)
    expect(log).toContain('scale:end')
    expect(log).toContain('grab:start')
    expect(log[0]).toBe('scale:start')
  })

  it('handoff events carry no movement, so applying them in any order causes no jump', async () => {
    const { source, kit } = await setup()
    const deltas: number[] = []
    kit.on('scale:end', (e) => deltas.push(e.delta, e.deltaRotation, e.centerDelta.x, e.centerDelta.y))
    kit.on('grab:start', (e) => deltas.push(e.delta.x, e.delta.y))
    source.push(both(0, 0.1))
    source.push(makeFrame(16, makeHand('open', { handedness: 'Left' }), makeHand('pinch', { handedness: 'Right', dx: 0.3 })))
    // All zeros except the scale-end ratio of exactly 1, regardless of arrival order.
    expect([...deltas].sort()).toEqual([0, 0, 0, 0, 0, 1])
  })
})

describe('plugins and overrides', () => {
  it('disable(name) turns a preset off and ends active interactions; enable restores it', async () => {
    const { source, kit, log } = await setup()
    source.push(makeFrame(0, makeHand('pinch')))
    kit.disable('grab')
    expect(log).toEqual(['grab:start', 'grab:end'])

    source.push(makeFrame(16, makeHand('pinch', { dx: 0.1 })))
    expect(log).toEqual(['grab:start', 'grab:end']) // silent while disabled
    expect(kit.isActive('pinch')).toBe(true) // the gesture itself is untouched

    kit.enable('grab')
    source.push(makeFrame(32, makeHand('pinch', { dx: 0.1 })))
    expect(log.at(-1)).toBe('grab:start')
  })

  it('a custom plugin can replace a preset by name', async () => {
    const { source, kit } = await setup()
    const calls: string[] = []
    const custom: Plugin = {
      name: 'grab',
      install(k) {
        return k.on('pinch:start', () => calls.push('mine'))
      },
    }
    kit.use(custom)
    source.push(makeFrame(0, makeHand('pinch')))
    expect(calls).toEqual(['mine'])
    expect(kit.on).toBeDefined()
  })

  it('plugins can emit their own events through the public API', async () => {
    const { source, kit } = await setup({ presets: false })
    const seen: unknown[] = []
    kit.use({
      name: 'shake',
      install(k) {
        return k.onFrame((f) => k.emit('shake:update', { n: f.hands.length }))
      },
    })
    kit.on('shake:update', (e) => seen.push(e))
    source.push(makeFrame(0, makeHand('open')))
    expect(seen).toEqual([{ n: 1 }])
  })

  it('presets: false installs no interactions', async () => {
    const { source, log } = await setup({ presets: false })
    source.push(makeFrame(0, makeHand('pinch')))
    expect(log).toEqual([])
  })

  it('stop() ends active interactions', async () => {
    const { source, kit, log } = await setup()
    source.push(makeFrame(0, makeHand('pinch')))
    kit.stop()
    expect(log).toEqual(['grab:start', 'grab:end'])
  })

  it('raw gesture events still work alongside presets', async () => {
    const { source, kit } = await setup()
    const seen: string[] = []
    kit.on('pinch:start', () => seen.push('pinch'))
    source.push(makeFrame(0, makeHand('pinch')))
    expect(seen).toEqual(['pinch'])
  })
})

describe('explode (two fists pulled apart)', () => {
  async function explodeKit(presets: Parameters<typeof AirHands.start>[0] extends infer O ? (O extends { presets?: infer P } ? P : never) : never = {}) {
    const source = new MockSource()
    const kit = await AirHands.start({
      source,
      smoothing: false,
      presets: typeof presets === 'object' ? { rotate: { gain: 1 }, explode: { aspect: 1, range: 0.5 }, ...presets } : presets,
    })
    const log: string[] = []
    kit.on('*', (e) => {
      if ('type' in e) log.push(`${e.type}:${e.phase}`)
    })
    return { source, kit, log }
  }
  const fists = (t: number, spread: number, lift = 0) =>
    makeFrame(
      t,
      makeHand('fist', { handedness: 'Left', dx: -spread, dy: -lift }),
      makeHand('fist', { handedness: 'Right', dx: spread, dy: lift }),
    )

  it('starts when both fists are held, and reports amount as spread / range', async () => {
    const { source, kit } = await explodeKit()
    const events: ExplodeEvent[] = []
    kit.on('explode:start', (e) => events.push(e))
    kit.on('explode:update', (e) => events.push(e))
    kit.on('explode:end', (e) => events.push(e))

    source.push(fists(0, 0.1)) // fists are debounced (80ms)
    source.push(fists(100, 0.1)) // starts: 0.2 apart
    source.push(fists(116, 0.2)) // 0.4 apart: +0.2 of the width = 0.4 of the range
    source.push(fists(132, 0.3)) // 0.6 apart
    expect(events.map((e) => e.phase)).toEqual(['start', 'update', 'update'])
    expect(events[0]!.amount).toBe(0)
    expect(events[1]!.amount).toBeCloseTo(0.4, 6)
    expect(events[1]!.delta).toBeCloseTo(0.4, 6)
    expect(events[2]!.amount).toBeCloseTo(0.8, 6)
    expect(events[2]!.delta).toBeCloseTo(0.4, 6)
    expect(events[2]!.distance).toBeCloseTo(0.6, 6)
    expect(events[2]!.points.left.x).toBeLessThan(events[2]!.points.right.x)

    source.push(makeFrame(148, makeHand('open', { handedness: 'Left' }), makeHand('fist', { handedness: 'Right', dx: 0.3 })))
    expect(events.at(-1)!.phase).toBe('end')
  })

  it('goes negative when the fists are pushed together', async () => {
    const { source, kit } = await explodeKit()
    let amount = 0
    kit.on('explode:update', (e) => (amount = e.amount))
    source.push(fists(0, 0.2))
    source.push(fists(100, 0.2))
    source.push(fists(116, 0.1))
    expect(amount).toBeCloseTo(-0.4, 6)
  })

  it('range sets the sensitivity', async () => {
    const { source, kit } = await explodeKit({ explode: { aspect: 1, range: 0.2 } })
    let amount = 0
    kit.on('explode:update', (e) => (amount = e.amount))
    source.push(fists(0, 0.1))
    source.push(fists(100, 0.1))
    source.push(fists(116, 0.2)) // 0.2 apart more, over a range of 0.2: a full 1
    expect(amount).toBeCloseTo(1, 6)
  })

  it('one fist rotates; the second fist hands over to explode, and back', async () => {
    const { source, log } = await explodeKit()
    const left = (t: number) => makeFrame(t, makeHand('fist', { handedness: 'Left', dx: -0.1 }))
    source.push(left(0))
    source.push(left(100))
    expect(log).toEqual(['rotate:start'])
    source.push(fists(116, 0.1)) // the second fist is debounced too (80ms) ...
    source.push(fists(200, 0.1)) // ... so it only counts from here
    expect(log).toContain('rotate:end')
    expect(log).toContain('explode:start')
    // releasing one fist ends explode and rotate takes the other
    source.push(makeFrame(216, makeHand('fist', { handedness: 'Left', dx: -0.1 }), makeHand('open', { handedness: 'Right', dx: 0.1 })))
    expect(log).toContain('explode:end')
    expect(log.filter((l) => l === 'rotate:start')).toHaveLength(2)
  })

  it('pinches never explode, and two-hand pinch is still scale', async () => {
    const { source, log } = await explodeKit()
    source.push(
      makeFrame(0, makeHand('pinch', { handedness: 'Left', dx: -0.1 }), makeHand('pinch', { handedness: 'Right', dx: 0.1 })),
    )
    expect(log).toEqual(['scale:start'])
  })

  it('holds through a brief dropout and ends when the grace period passes', async () => {
    const { source, log } = await explodeKit()
    source.push(fists(0, 0.1))
    source.push(fists(100, 0.1))
    source.push(makeFrame(116)) // both hands lost for a frame
    source.push(fists(132, 0.15))
    expect(log.filter((l) => l === 'explode:start')).toHaveLength(1)
    expect(log).not.toContain('explode:end')
    source.push(makeFrame(600))
    expect(log).toContain('explode:end')
  })

  it('can be turned off, and disabled at runtime', async () => {
    const off = await explodeKit({ explode: false })
    off.source.push(fists(0, 0.1))
    off.source.push(fists(100, 0.1))
    expect(off.log.some((l) => l.startsWith('explode'))).toBe(false)

    const { source, kit, log } = await explodeKit()
    source.push(fists(0, 0.1))
    source.push(fists(100, 0.1))
    kit.disable('explode')
    expect(log).toContain('explode:end')
  })
})

describe('grab depth (hand size)', () => {
  it('reports how much closer or farther the hand got since the grab began, smoothed', async () => {
    const source = new MockSource()
    const kit = await AirHands.start({ source, smoothing: false })
    const depths: number[] = []
    kit.on('grab:update', (e) => depths.push(e.depth))
    let t = 0
    const frame = (scale: number) => source.push(makeFrame((t += 33), makeHand('pinch', { scale })))
    frame(1)
    for (let i = 0; i < 10; i++) frame(1) // steady: 1
    for (let i = 0; i < 12; i++) frame(1.5) // moves toward the camera
    for (let i = 0; i < 12; i++) frame(0.75) // and back past where it began
    expect(depths[5]).toBeCloseTo(1, 6)
    expect(depths[depths.length - 13]).toBeGreaterThan(1.4)
    expect(depths.at(-1)).toBeLessThan(0.8)
    expect(Math.min(...depths.slice(0, 11))).toBeCloseTo(1, 6)
  })
})

