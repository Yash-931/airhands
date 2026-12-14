import { describe, expect, it } from 'vitest'
import { GestureEngine, type GestureEvent } from '../src/gestures/engine'
import { makeFrame, makeHand } from '../src/testing'

/** A gesture whose confidence we control directly. */
function harness(opts: { enter?: number; exit?: number; minHoldMs?: number; lostGraceMs?: number } = {}) {
  const engine = new GestureEngine({ builtins: false, lostGraceMs: opts.lostGraceMs })
  let value = 0
  engine.define({ name: 'test', classify: () => value, enter: opts.enter, exit: opts.exit, minHoldMs: opts.minHoldMs })
  const log: string[] = []
  engine.on('*', (e) => log.push(`${e.gesture}:${e.phase}`))
  const hand = makeHand('open')
  let t = 0
  const step = (v: number, dt = 16) => {
    value = v
    t += dt
    engine.process(makeFrame(t, hand))
  }
  const absent = (dt = 16) => {
    t += dt
    engine.process(makeFrame(t))
  }
  return { engine, log, step, absent }
}

describe('GestureEngine hysteresis', () => {
  it('starts above enter and ends below exit', () => {
    const h = harness({ enter: 0.7, exit: 0.4 })
    h.step(0.8)
    expect(h.log).toEqual(['test:start'])
    h.step(0.3)
    expect(h.log).toEqual(['test:start', 'test:end'])
  })

  it('does not flicker while confidence wobbles between exit and enter', () => {
    const h = harness({ enter: 0.7, exit: 0.4 })
    h.step(0.9)
    for (const v of [0.6, 0.5, 0.65, 0.45, 0.55, 0.5]) h.step(v)
    expect(h.log.filter((e) => e === 'test:end')).toHaveLength(0)
    expect(h.log.filter((e) => e === 'test:start')).toHaveLength(1)
  })

  it('does not start from the dead zone between exit and enter', () => {
    const h = harness({ enter: 0.7, exit: 0.4 })
    for (const v of [0.5, 0.6, 0.65, 0.5]) h.step(v)
    expect(h.log).toEqual([])
  })

  it('emits update every frame while active', () => {
    const h = harness()
    h.step(0.9)
    h.step(0.9)
    h.step(0.9)
    expect(h.log).toEqual(['test:start', 'test:update', 'test:update'])
  })

  it('rejects exit >= enter', () => {
    const engine = new GestureEngine({ builtins: false })
    expect(() => engine.define({ name: 'bad', classify: () => 0, enter: 0.5, exit: 0.5 })).toThrow()
  })
})

describe('GestureEngine debounce', () => {
  it('requires confidence to hold for minHoldMs', () => {
    const h = harness({ minHoldMs: 50 })
    h.step(0.9, 16)
    h.step(0.9, 16)
    expect(h.log).toEqual([])
    h.step(0.9, 40)
    expect(h.log).toEqual(['test:start'])
  })

  it('resets the hold timer if confidence drops', () => {
    const h = harness({ minHoldMs: 50 })
    h.step(0.9, 30)
    h.step(0.1, 30)
    h.step(0.9, 30)
    h.step(0.9, 30)
    expect(h.log).toEqual([])
    h.step(0.9, 30)
    expect(h.log).toEqual(['test:start'])
  })
})

describe('GestureEngine hand tracking loss', () => {
  it('keeps the gesture alive through a brief dropout', () => {
    const h = harness({ lostGraceMs: 150 })
    h.step(0.9)
    h.absent(50)
    h.step(0.9)
    expect(h.log).toEqual(['test:start', 'test:update'])
  })

  it('ends the gesture once the grace period expires', () => {
    const h = harness({ lostGraceMs: 150 })
    h.step(0.9)
    h.absent(100)
    expect(h.log).toEqual(['test:start'])
    h.absent(100)
    expect(h.log).toEqual(['test:start', 'test:end'])
    expect(h.engine.isActive('test')).toBe(false)
  })
})

describe('GestureEngine with built-ins', () => {
  it('fires pinch:start for a pinching hand and pinch:end for an open one', () => {
    const engine = new GestureEngine()
    const log: string[] = []
    engine.on('*', (e) => log.push(`${e.gesture}:${e.phase}`))
    engine.process(makeFrame(0, makeHand('pinch')))
    engine.process(makeFrame(16, makeHand('pinch')))
    engine.process(makeFrame(32, makeHand('open')))
    expect(log).toContain('pinch:start')
    expect(log).toContain('pinch:end')
  })

  it('debounced poses (fist) start only after minHoldMs', () => {
    const engine = new GestureEngine()
    const log: string[] = []
    engine.on('fist:start', () => log.push('fist'))
    engine.process(makeFrame(0, makeHand('fist')))
    expect(log).toEqual([])
    engine.process(makeFrame(100, makeHand('fist')))
    expect(log).toEqual(['fist'])
  })

  it('tracks each hand independently', () => {
    const engine = new GestureEngine()
    const starts: string[] = []
    engine.on('pinch:start', (e) => starts.push(e.handedness))
    engine.process(makeFrame(0, makeHand('pinch', { handedness: 'Left' }), makeHand('open', { handedness: 'Right' })))
    expect(starts).toEqual(['Left'])
    expect(engine.isActive('pinch', 'Left')).toBe(true)
    expect(engine.isActive('pinch', 'Right')).toBe(false)
  })
})

describe('overrides', () => {
  it('lets a custom gesture replace a built-in by name', () => {
    const engine = new GestureEngine()
    engine.define({ name: 'pinch', classify: () => 1 })
    const log: string[] = []
    engine.on('pinch:start', () => log.push('custom'))
    engine.process(makeFrame(0, makeHand('open')))
    expect(log).toEqual(['custom'])
  })

  it('ends an active gesture when it is redefined or removed', () => {
    const engine = new GestureEngine()
    const log: GestureEvent[] = []
    engine.on('pinch:end', (e) => log.push(e))
    engine.process(makeFrame(0, makeHand('pinch')))
    engine.remove('pinch')
    expect(log).toHaveLength(1)
    expect(engine.has('pinch')).toBe(false)
  })

  it('supports user-defined gestures from landmarks', () => {
    const engine = new GestureEngine({ builtins: false })
    // "Hand high in frame"
    engine.define({ name: 'raised', classify: (h) => (h.landmarks[0]!.y < 0.3 ? 1 : 0) })
    const log: string[] = []
    engine.on('raised:start', () => log.push('up'))
    engine.process(makeFrame(0, makeHand('open')))
    expect(log).toEqual([])
    engine.process(makeFrame(16, makeHand('open', { dy: -0.6 })))
    expect(log).toEqual(['up'])
  })
})
