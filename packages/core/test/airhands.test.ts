import { describe, expect, it } from 'vitest'
import { AirHands } from '../src'
import { MockSource, makeFrame, makeHand } from '../src/testing'

describe('AirHands end to end (mock source)', () => {
  it('wires source -> smoothing -> gestures -> events', async () => {
    const source = new MockSource()
    const kit = await AirHands.start({ source })
    const log: string[] = []
    kit.on('pinch:start', () => log.push('pinch'))
    kit.on('pinch:end', () => log.push('release'))

    source.push(makeFrame(0, makeHand('pinch')))
    source.push(makeFrame(16, makeHand('pinch')))
    expect(kit.isActive('pinch')).toBe(true)
    source.push(makeFrame(500, makeHand('open')))
    expect(log).toEqual(['pinch', 'release'])
  })

  it('supports custom gestures and disabling built-ins', async () => {
    const source = new MockSource()
    const kit = await AirHands.start({ source, smoothing: false })
    const log: string[] = []
    kit.gesture('always', () => 1)
    kit.disable('pinch')
    kit.on('always:start', () => log.push('always'))
    kit.on('pinch:start', () => log.push('pinch'))
    source.push(makeFrame(0, makeHand('pinch')))
    expect(log).toEqual(['always'])
  })

  it('stop() ends active gestures and stops frames', async () => {
    const source = new MockSource()
    const kit = await AirHands.start({ source })
    const log: string[] = []
    kit.on('pinch:end', () => log.push('end'))
    source.push(makeFrame(0, makeHand('pinch')))
    kit.stop()
    expect(log).toEqual(['end'])
    source.push(makeFrame(100, makeHand('pinch')))
    expect(kit.isActive('pinch')).toBe(false)
  })
})
