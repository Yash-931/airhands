import { afterEach, describe, expect, it, vi } from 'vitest'
import { adaptivePixelRatio, createQualityController, type QualityController } from '../src/three'

/** Run a controller at a steady frame rate; returns every change as [timeMs, ratio]. */
function run(c: QualityController, fps: number, seconds: number, from: number): { changes: [number, number][]; end: number } {
  const dt = 1000 / fps
  const changes: [number, number][] = []
  let now = from
  for (let i = 0; i < seconds * fps; i++) {
    now += dt
    const r = c.sample(dt, now)
    if (r !== null) changes.push([Math.round(now), r])
  }
  return { changes, end: now }
}

const make = () => createQualityController({ min: 0.75, max: 2, targetFps: 50, step: 0.25, warmupMs: 2000 })

describe('createQualityController', () => {
  it('leaves everything alone while warming up, even if frames are slow', () => {
    const c = make()
    const { changes } = run(c, 15, 1.9, 0)
    expect(changes).toEqual([])
    expect(c.ratio).toBe(2)
  })

  it('stays put at a healthy frame rate', () => {
    const c = make()
    expect(run(c, 60, 30, 0).changes).toEqual([])
    expect(c.ratio).toBe(2)
  })

  it('steps down while the frame rate is poor, no faster than every ~2s, and never below min', () => {
    const c = make()
    const { changes } = run(c, 20, 30, 0)
    expect(changes.map(([, r]) => r)).toEqual([1.75, 1.5, 1.25, 1, 0.75])
    for (let i = 1; i < changes.length; i++) expect(changes[i]![0] - changes[i - 1]![0]).toBeGreaterThanOrEqual(1500)
    expect(c.ratio).toBe(0.75)
  })

  it('does not react to a borderline frame rate (between 90% and 98% of target)', () => {
    const c = make()
    expect(run(c, 47, 30, 0).changes).toEqual([]) // 47fps is 94% of 50
    expect(c.ratio).toBe(2)
  })

  it('climbs back slowly once there is room', () => {
    const c = make()
    const slow = run(c, 20, 6, 0) // drop a couple of steps
    expect(c.ratio).toBeLessThan(2)
    const lowered = c.ratio
    const fast = run(c, 60, 20, slow.end)
    expect(fast.changes[0]![1]).toBe(lowered + 0.25)
    expect(fast.changes[0]![0] - slow.end).toBeGreaterThanOrEqual(5000) // 5 good windows first
  })

  it('does not oscillate: a ratio that immediately sagged becomes the ceiling', () => {
    const c = make()
    let t = run(c, 20, 4, 0) // warmup 2s + one 1s window: 2 -> 1.75
    expect(c.ratio).toBe(1.75)
    t = run(c, 60, 10, t.end) // five good windows: recovers to 2
    expect(c.ratio).toBe(2)
    t = run(c, 20, 2.3, t.end) // sags again right after raising: one step back to 1.75, and 2 is now off limits
    expect(c.ratio).toBe(1.75)
    run(c, 60, 60, t.end) // a long healthy stretch
    expect(c.ratio).toBe(1.75)
  })

  it('ignores huge frame gaps (hidden tab, breakpoint)', () => {
    const c = make()
    run(c, 60, 3, 0)
    for (let i = 0; i < 30; i++) expect(c.sample(5000, 4000 + i * 5000)).toBeNull()
    expect(c.ratio).toBe(2)
  })
})

describe('adaptivePixelRatio', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('applies the starting ratio, lowers it when frames are slow, and stops on dispose', () => {
    let tick: ((t: number) => void) | null = null
    vi.stubGlobal('requestAnimationFrame', (cb: (t: number) => void) => ((tick = cb), 1))
    vi.stubGlobal('cancelAnimationFrame', () => void (tick = null))
    vi.spyOn(performance, 'now').mockReturnValue(0)

    const set: number[] = []
    const changed: number[] = []
    const q = adaptivePixelRatio({ setPixelRatio: (r) => set.push(r) }, { max: 2, warmupMs: 0, onChange: (r) => changed.push(r) })
    expect(set).toEqual([2])
    expect(q.ratio).toBe(2)

    for (let t = 50; t <= 2000; t += 50) tick!(t) // 20 fps
    expect(changed[0]).toBe(1.75)
    expect(set.at(-1)).toBeLessThan(2)
    expect(q.ratio).toBe(set.at(-1))

    q.dispose()
    expect(tick).toBeNull()
    vi.restoreAllMocks()
  })
})
