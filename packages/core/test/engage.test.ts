import { describe, expect, it } from 'vitest'
import { AirHands, palmCenter, type AirHandsOptions, type EngageEvent, type EngageProgressEvent, type Hand } from '../src'
import { MockSource, makeFrame, makeHand } from '../src/testing'

const STEP = 20 // ms between frames

async function setup(engage: AirHandsOptions['engage'] = true, options: Partial<AirHandsOptions> = {}) {
  const source = new MockSource()
  const kit = await AirHands.start({ source, smoothing: false, engage, ...options })
  const log: string[] = [] // every gesture, interaction and engage event except updates
  const progress: number[] = []
  const changes: EngageEvent[] = []
  kit.on('*', (e) => {
    if (e.phase !== 'update') log.push('gesture' in e ? `${e.gesture}:${e.phase}` : `${e.type}:${e.phase}`)
  })
  kit.on('engage:progress', (e) => progress.push(e.progress))
  kit.on('engage:start', (e) => changes.push(e))
  kit.on('engage:end', (e) => changes.push(e))
  let t = 0
  const push = (...hands: Hand[]) => source.push(makeFrame((t += STEP), ...hands))
  /** Push frames for `ms`, each with the hand `make` returns (`null`: no hand in view). */
  const hold = (ms: number, make: () => Hand | null) => {
    for (let i = 0; i < ms / STEP; i++) {
      const hand = make()
      if (hand) push(hand)
      else push()
    }
  }
  const reasons = () => changes.map((c) => `${c.phase}:${c.reason}`)
  return { source, kit, log, progress, changes, push, hold, reasons }
}

describe('engage mode', () => {
  it('is off by default: hands are always in control and engage()/disengage() change nothing', async () => {
    const { kit, push, log } = await setup(false)
    expect(kit.engaged).toBe(true)
    kit.disengage()
    expect(kit.engaged).toBe(true)
    push(makeHand('pinch'))
    expect(log).toEqual(['pinch:start', 'grab:start'])
  })

  it('ignores every gesture until an open hand is held still, then lets them through', async () => {
    const { kit, push, hold, log, progress, changes } = await setup()
    expect(kit.engaged).toBe(false)
    hold(300, () => makeHand('pinch'))
    hold(300, () => makeHand('fist'))
    expect(log).toEqual([])
    expect(kit.isActive('pinch')).toBe(false)
    expect(progress).toEqual([])

    hold(700, () => makeHand('open')) // frames from t = 620
    // 600 ms of holding at 20 ms a frame: 30 frames, the 30th at t = 1200.
    expect(changes).toEqual([{ type: 'engage', phase: 'start', timestamp: 1200, reason: 'gesture', handedness: 'Right' }])
    expect(progress).toHaveLength(30)
    expect(progress[0]).toBeCloseTo(1 / 30, 9)
    expect(progress.every((p, i) => i === 0 || p > progress[i - 1]!)).toBe(true)
    expect(progress.at(-1)).toBe(1)
    expect(kit.engaged).toBe(true)

    push(makeHand('pinch'))
    expect(log).toContain('grab:start')
  })

  it('an open hand that keeps moving does not take control', async () => {
    const { kit, push, progress } = await setup()
    // 0.01 of the image width per 20 ms frame is about 0.67 image heights per second.
    for (let i = 0; i < 50; i++) push(makeHand('open', { dx: 0.01 * i }))
    expect(kit.engaged).toBe(false)
    expect(progress).toEqual([])
  })

  it('progress falls back twice as fast when the pose breaks, and a tracking blip only pauses it', async () => {
    const { kit, push, hold, progress, changes } = await setup()
    hold(300, () => makeHand('open')) // the first frame only starts the speed measurement
    expect(progress.at(-1)).toBeCloseTo(14 / 30, 9)
    push() // t = 320: lost for one frame
    expect(progress.at(-1)).toBeCloseTo(14 / 30, 9)
    expect(progress).toHaveLength(14)
    hold(100, () => makeHand('open'))
    expect(progress.at(-1)).toBeCloseTo(19 / 30, 9)
    hold(100, () => makeHand('fist'))
    expect(progress.at(-1)).toBeCloseTo(9 / 30, 9)
    expect(kit.engaged).toBe(false)

    hold(500, () => makeHand('open')) // frames from t = 540; 21 more frames reach 1
    expect(changes.map((c) => c.timestamp)).toEqual([940])
  })

  it('reports progress falling back to 0 when the hand leaves before taking control', async () => {
    const { kit, hold, progress } = await setup()
    hold(200, () => makeHand('open'))
    expect(progress.at(-1)).toBeCloseTo(9 / 30, 9)
    hold(600, () => null)
    expect(progress.at(-1)).toBe(0)
    expect(kit.engaged).toBe(false)
  })

  it('reports the palm position of the holding hand in viewport space', async () => {
    const { kit, hold } = await setup({ holdMs: 100 }, { view: { zone: 0.5 } })
    const events: EngageProgressEvent[] = []
    kit.on('engage:progress', (e) => events.push(e))
    hold(60, () => makeHand('open', { handedness: 'Left' }))
    const palm = palmCenter(makeHand('open'))
    expect(events[0]!.handedness).toBe('Left')
    expect(events[0]!.phase).toBe('update')
    expect(events[0]!.position).toEqual(kit.toViewport(palm))
    expect(events[0]!.position).not.toEqual(palm)
  })

  it('lets go once no hand has been seen for releaseAfterMs, but not after a shorter dropout', async () => {
    const { kit, hold, log, reasons } = await setup({ holdMs: 100, releaseAfterMs: 500 })
    hold(200, () => makeHand('open'))
    expect(kit.engaged).toBe(true)
    hold(400, () => null)
    expect(kit.engaged).toBe(true)
    hold(100, () => makeHand('pinch'))
    hold(600, () => null)
    expect(kit.engaged).toBe(false)
    expect(reasons()).toEqual(['start:gesture', 'end:lost'])

    log.length = 0
    hold(200, () => makeHand('pinch'))
    expect(log).toEqual([])
  })

  it('disengage() ends what is held, and a hand still showing the pose has to form it again', async () => {
    const { kit, push, hold, log, reasons } = await setup({ holdMs: 100 })
    hold(200, () => makeHand('open'))
    push(makeHand('pinch'))
    expect(log).toContain('grab:start')

    log.length = 0
    kit.disengage()
    expect(log).toEqual(['pinch:end', 'engage:end'])
    push(makeHand('pinch')) // interactions notice on the next frame
    hold(300, () => makeHand('pinch'))
    expect(log).toEqual(['pinch:end', 'engage:end', 'grab:end'])

    hold(200, () => makeHand('open'))
    expect(kit.engaged).toBe(true)
    kit.disengage() // while the open hand is held
    hold(400, () => makeHand('open'))
    expect(kit.engaged).toBe(false)
    hold(60, () => makeHand('fist'))
    hold(200, () => makeHand('open'))
    expect(kit.engaged).toBe(true)
    expect(reasons()).toEqual(['start:gesture', 'end:manual', 'start:gesture', 'end:manual', 'start:gesture'])
  })

  it('engage() takes control at once, and the release timer waits until a hand has been seen', async () => {
    const { kit, push, hold, log, changes } = await setup({ releaseAfterMs: 500 })
    kit.engage()
    expect(kit.engaged).toBe(true)
    expect(changes).toEqual([{ type: 'engage', phase: 'start', timestamp: 0, reason: 'manual' }])
    hold(2000, () => null)
    expect(kit.engaged).toBe(true)

    push(makeHand('pinch'))
    expect(log).toContain('grab:start')
    hold(600, () => null)
    expect(kit.engaged).toBe(false)
    expect(changes.at(-1)).toMatchObject({ phase: 'end', reason: 'lost' })
  })

  it('setEngage turns engage mode on and off while running', async () => {
    const { kit, push, hold, log, reasons } = await setup(false)
    push(makeHand('pinch'))
    expect(log).toEqual(['pinch:start', 'grab:start'])

    kit.setEngage(true)
    expect(kit.engaged).toBe(false)
    expect(log.slice(2)).toEqual(['pinch:end', 'engage:end'])
    hold(200, () => makeHand('pinch'))
    expect(log.slice(4)).toEqual(['grab:end'])

    kit.setEngage(false)
    expect(kit.engaged).toBe(true)
    push(makeHand('pinch'))
    expect(log.slice(5)).toEqual(['engage:start', 'pinch:start', 'grab:start'])
    expect(reasons()).toEqual(['end:manual', 'start:manual'])

    kit.setEngage({ holdMs: 100 })
    expect(kit.engaged).toBe(false)
    hold(200, () => makeHand('open'))
    expect(kit.engaged).toBe(true)
    kit.setEngage({ holdMs: 5000 }) // new options keep whoever is engaged
    expect(kit.engaged).toBe(true)
    kit.setEngage(false) // already in control: nothing to announce
    expect(reasons()).toEqual(['end:manual', 'start:manual', 'end:manual', 'start:gesture'])
  })

  it('swipes and recorded motions stay silent until someone takes control, and recording still works', async () => {
    const source = new MockSource()
    const kit = await AirHands.start({ source, smoothing: false, engage: { holdMs: Infinity } }) // only engage() takes control
    let t = 0
    let x = 0
    const frame = (dx: number) => source.push(makeFrame((t += 33), makeHand('open', { dx: (x = dx) })))
    const sweep = () => {
      const from = x
      for (let i = 1; i <= 8; i++) frame(from + (0.45 * i) / 8)
      for (let i = 0; i < 22; i++) frame(x) // rest: the movement ends, and the swipe cooldown passes
    }
    const swipes: string[] = []
    const motions: string[] = []
    kit.on('swipe', (e) => swipes.push(e.direction))
    kit.on('motion', (e) => motions.push(e.name))

    const recording = kit.recordMotion('slash')
    for (let i = 0; i < 3; i++) sweep()
    kit.motion('slash', await recording)
    sweep()
    expect(swipes).toEqual([])
    expect(motions).toEqual([])

    kit.engage()
    sweep()
    expect(swipes).toEqual(['right'])
    expect(motions).toEqual(['slash'])
  })

  it('uses the configured wake gesture, and a built-in still works after kit.disable() removed its events', async () => {
    const pointing = await setup({ gesture: 'point', holdMs: 100 })
    pointing.hold(300, () => makeHand('open'))
    expect(pointing.kit.engaged).toBe(false)
    pointing.hold(200, () => makeHand('point'))
    expect(pointing.kit.engaged).toBe(true)

    const custom = await setup({ gesture: 'flat', holdMs: 100 })
    custom.hold(200, () => makeHand('open'))
    expect(custom.kit.engaged).toBe(false) // not defined yet
    custom.kit.gesture('flat', () => 1)
    custom.hold(200, () => makeHand('fist'))
    expect(custom.kit.engaged).toBe(true)

    const disabled = await setup({ holdMs: 100 })
    disabled.kit.disable('open')
    disabled.hold(200, () => makeHand('open'))
    expect(disabled.kit.engaged).toBe(true)
    expect(disabled.log).toEqual(['engage:start'])
  })

  it('rejects invalid options', async () => {
    await expect(AirHands.start({ source: new MockSource(), engage: { holdMs: -1 } })).rejects.toThrow(/holdMs/)
    const { kit } = await setup()
    expect(() => kit.setEngage({ maxSpeed: Number.NaN })).toThrow(/maxSpeed/)
    expect(kit.engaged).toBe(false)
  })
})
