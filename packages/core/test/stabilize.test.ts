import { describe, expect, it } from 'vitest'
import { AirHands, type Frame, type Hand, type Handedness } from '../src'
import { HandednessStabilizer } from '../src/input/stabilize'
import { MockSource, makeFrame, makeHand } from '../src/testing'

const at = (handedness: Handedness, dx = 0, dy = 0): Hand => makeHand('open', { handedness, dx, dy })
const run = (s: HandednessStabilizer, frames: Hand[][], step = 33): Frame[] => frames.map((hands, i) => s.process(makeFrame(i * step, ...hands)))
const labels = (f: Frame) => f.hands.map((h) => h.handedness)

describe('HandednessStabilizer', () => {
  it('keeps a hand\'s label when the detector flips it for a few frames', () => {
    const out = run(new HandednessStabilizer(), [[at('Right')], [at('Right')], [at('Left')], [at('Left')], [at('Right')], [at('Left', 0.01)]])
    expect(out.map(labels)).toEqual([['Right'], ['Right'], ['Right'], ['Right'], ['Right'], ['Right']])
  })

  it('believes the detector once it keeps disagreeing', () => {
    const frames = [[at('Right')], ...Array.from({ length: 20 }, () => [at('Left')])]
    const out = run(new HandednessStabilizer(), frames)
    expect(labels(out[1]!)).toEqual(['Right'])
    expect(labels(out.at(-1)!)).toEqual(['Left'])
  })

  it('tells two hands with the same label apart by side, and follows them as they move', () => {
    const left = (dx = 0) => at('Right', -0.25 + dx)
    const right = (dx = 0) => at('Right', 0.25 + dx)
    const out = run(new HandednessStabilizer(), [[left(), right()], [left(0.01), right(-0.01)], [left(0.02), right(-0.02)]])
    for (const f of out) expect(f.hands.map((h) => [h.handedness, h.landmarks[0]!.x < 0.5])).toEqual([['Left', true], ['Right', false]])
  })

  it('keeps labels when two hands cross over or the detector swaps them', () => {
    const a = (dx: number) => at('Left', dx) // the user's left hand moving right
    const b = (dx: number) => at('Right', dx) // the right hand moving left
    const frames: Hand[][] = []
    for (let i = 0; i <= 10; i++) frames.push([a(-0.25 + i * 0.05), b(0.25 - i * 0.05)])
    // at the crossing the detector swaps the names for one frame
    frames[5] = [at('Right', -0.25 + 5 * 0.05), at('Left', 0.25 - 5 * 0.05)]
    const out = run(new HandednessStabilizer(), frames)
    // The hand that started on the left is always the same-labelled hand.
    const track = (label: Handedness) => out.map((f) => f.hands.find((h) => h.handedness === label)!.landmarks[0]!.x)
    const leftX = track('Left')
    for (let i = 1; i < leftX.length; i++) expect(leftX[i]! - leftX[i - 1]!).toBeGreaterThan(0) // moved steadily right
  })

  it('trusts the detector for a hand that appears somewhere new, or after a gap', () => {
    const s = new HandednessStabilizer()
    s.process(makeFrame(0, at('Right')))
    expect(labels(s.process(makeFrame(33, at('Left', 0.4))))).toEqual(['Left']) // far from where the right hand was
    s.process(makeFrame(100, at('Right')))
    expect(labels(s.process(makeFrame(1000, at('Left'))))).toEqual(['Left']) // long gap: starts fresh
  })

  it('drops a third hand, and passes frames without hands through', () => {
    const s = new HandednessStabilizer()
    const out = s.process(makeFrame(0, at('Left', -0.3), at('Right', 0.3), at('Right', 0)))
    expect(out.hands).toHaveLength(2)
    const empty = makeFrame(33)
    expect(s.process(empty)).toBe(empty)
  })

  it('leaves clean input untouched (same frame object)', () => {
    const s = new HandednessStabilizer()
    const f = makeFrame(0, at('Left', -0.2), at('Right', 0.2))
    expect(s.process(f)).toBe(f)
  })
})

describe('kit uses it', () => {
  it('a one-frame label flip does not end a held gesture', async () => {
    const source = new MockSource()
    const kit = await AirHands.start({ source, smoothing: false })
    const ends: string[] = []
    kit.on('fist:end', () => ends.push('end'))
    let t = 0
    const push = (h: Handedness) => source.push(makeFrame((t += 40), makeHand('fist', { handedness: h })))
    for (let i = 0; i < 4; i++) push('Right')
    push('Left') // detector glitch
    for (let i = 0; i < 4; i++) push('Right')
    expect(ends).toEqual([])

    const raw = await AirHands.start({ source: new MockSource(), smoothing: false, stabilizeHandedness: false })
    expect(raw).toBeTruthy()
  })
})
