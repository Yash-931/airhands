import { useThree } from '@react-three/fiber'
import ReactThreeTestRenderer from '@react-three/test-renderer'
import { StrictMode, createRef, type ReactElement } from 'react'
import { BoxGeometry, Group, Vector3, type Mesh, type Scene, type ShaderMaterial } from 'three'
import { describe, expect, it, vi } from 'vitest'
import { buildMotionTemplate, motionShape, buildTemplate, extractPose, palmCenter, pinchPoint, type AirHands, type Vec2 } from '../src'
import { AdaptiveQuality, HandOverlay, Hologram, AirHandsProvider, Interactive, Model, Stage, VideoBackground, useCustomGesture, useCustomMotion, useEngaged, useGesture, useGestureRecorder, useAirHands, useAirHandsStatus, type GestureRecorder } from '../src/r3f'
import type { LoadedModel } from '../src/three'
import { makeGlb } from './glb'
import { MockSource, makeFrame, makeHand, type Pose } from '../src/testing'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const { act } = ReactThreeTestRenderer

class CountingSource extends MockSource {
  starts = 0
  stops = 0
  override async start() {
    this.starts++
    return super.start()
  }
  override stop() {
    this.stops++
    super.stop()
  }
}

function at(p: Vec2, pose: Pose = 'pinch') {
  const base = pinchPoint(makeHand(pose))
  return makeHand(pose, { dx: p.x - base.x, dy: p.y - base.y })
}
const CENTER = { x: 0.5, y: 0.5 } // the default camera looks straight at the origin

const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 15))))

const box = new BoxGeometry(1, 1, 1)
const providerProps = { smoothing: false as const, presets: { rotate: { gain: 1 } } }

async function mount(tree: (source: CountingSource) => ReactElement) {
  const source = new CountingSource()
  const renderer = await ReactThreeTestRenderer.create(tree(source))
  await settle()
  let t = 0
  // 40ms apart: hover is re-checked at most every 33ms by default.
  const push = (...hands: ReturnType<typeof makeHand>[]) => source.push(makeFrame((t += 40), ...hands))
  return { renderer, source, push }
}

describe('<AirHandsProvider>', () => {
  it('starts tracking, exposes the kit and status, and stops on unmount', async () => {
    let kit: AirHands | null = null
    let status = ''
    function Probe() {
      kit = useAirHands()
      status = useAirHandsStatus().status
      return null
    }
    const { renderer, source } = await mount((s) => (
      <AirHandsProvider source={s} {...providerProps}>
        <Probe />
      </AirHandsProvider>
    ))
    expect(kit).not.toBeNull()
    expect(status).toBe('ready')
    expect(source.starts).toBe(1)

    await renderer.unmount()
    expect(source.stops).toBe(1)
  })

  it('opens the source once under React StrictMode (double mount)', async () => {
    const { source } = await mount((s) => (
      <StrictMode>
        <AirHandsProvider source={s} {...providerProps} />
      </StrictMode>
    ))
    expect(source.starts).toBe(1)
  })

  it('does nothing until enabled, then starts', async () => {
    const source = new CountingSource()
    const tree = (enabled: boolean) => <AirHandsProvider source={source} enabled={enabled} {...providerProps} />
    const renderer = await ReactThreeTestRenderer.create(tree(false))
    await settle()
    expect(source.starts).toBe(0)
    await renderer.update(tree(true))
    await settle()
    expect(source.starts).toBe(1)
  })

  it('reports start failures through status, error and onError', async () => {
    class Broken extends MockSource {
      override async start(): Promise<void> {
        throw new Error('no camera')
      }
    }
    const onError = vi.fn()
    let seen = { status: '', message: '' }
    function Probe() {
      const s = useAirHandsStatus()
      seen = { status: s.status, message: s.error?.message ?? '' }
      return null
    }
    await ReactThreeTestRenderer.create(
      <AirHandsProvider source={new Broken()} onError={onError} {...providerProps}>
        <Probe />
      </AirHandsProvider>,
    )
    await settle()
    expect(seen).toEqual({ status: 'error', message: 'no camera' })
    expect(onError).toHaveBeenCalledOnce()
  })

  it('hooks give a clear error outside the provider', async () => {
    function Bad() {
      useAirHands()
      return null
    }
    await expect(ReactThreeTestRenderer.create(<Bad />)).rejects.toThrow(/AirHandsProvider/)
  })
})

describe('useGesture', () => {
  it('delivers events and always calls the latest callback', async () => {
    const calls: string[] = []
    function Probe({ tag }: { tag: string }) {
      useGesture('pinch:start', () => calls.push(tag))
      return null
    }
    const tree = (tag: string, s: MockSource) => (
      <AirHandsProvider source={s} {...providerProps}>
        <Probe tag={tag} />
      </AirHandsProvider>
    )
    const { renderer, source, push } = await mount((s) => tree('first', s))
    await renderer.update(tree('second', source))
    push(at(CENTER))
    expect(calls).toEqual(['second'])
  })
})

describe('<Stage> and <Interactive>', () => {
  const scene = (ref: React.Ref<Group>, extra: Record<string, unknown> = {}) => (s: MockSource) => (
    <AirHandsProvider source={s} {...providerProps}>
      <Stage>
        <Interactive ref={ref} {...extra}>
          <mesh geometry={box} />
        </Interactive>
      </Stage>
    </AirHandsProvider>
  )

  it('moves an Interactive group when it is pinch-dragged under the hand', async () => {
    const ref = createRef<Group>()
    const { push } = await mount(scene(ref))
    push(at(CENTER))
    push(at({ x: 0.6, y: 0.5 }))
    expect(ref.current!.position.x).toBeGreaterThan(0.1)
    expect(ref.current!.position.y).toBeCloseTo(0, 5)
  })

  it('ignores a pinch that starts over empty space', async () => {
    const ref = createRef<Group>()
    const { push } = await mount(scene(ref))
    push(at({ x: 0.05, y: 0.05 }))
    push(at({ x: 0.5, y: 0.5 }))
    expect(ref.current!.position.x).toBe(0)
  })

  it('gestures prop restricts what may happen to the object', async () => {
    const ref = createRef<Group>()
    const { push } = await mount(scene(ref, { gestures: { translate: false } }))
    push(at(CENTER))
    push(at({ x: 0.6, y: 0.5 }))
    expect(ref.current!.position.x).toBe(0)
  })

  it('does not clobber the group scale prop (it is the object scale, not a permission)', async () => {
    const ref = createRef<Group>()
    await mount(scene(ref, { scale: 2 }))
    expect(ref.current!.scale.x).toBe(2)
  })

  it('fires onHoverChange, onSelect and onRelease', async () => {
    const log: string[] = []
    const ref = createRef<Group>()
    const { push } = await mount(
      scene(ref, {
        onHoverChange: (h: boolean) => log.push(`hover ${h}`),
        onSelect: (i: string) => log.push(`select ${i}`),
        onRelease: (i: string) => log.push(`release ${i}`),
      }),
    )
    push(at(CENTER, 'open'))
    push(at(CENTER)) // pinch: grab
    push(at(CENTER, 'open')) // let go
    push(at({ x: 0.05, y: 0.05 }, 'open')) // hand leaves
    // Hover only applies while nothing is held, so grabbing ends the hover (as in the core stage);
    // it comes back after release if the hand is still over the object.
    expect(log).toEqual(['hover true', 'hover false', 'select grab', 'release grab', 'hover true', 'hover false'])
  })

  it('removes the object from the stage on unmount', async () => {
    const ref = createRef<Group>()
    const source = new CountingSource()
    const tree = (show: boolean) => (
      <AirHandsProvider source={source} {...providerProps}>
        <Stage>{show && <Interactive ref={ref}><mesh geometry={box} /></Interactive>}</Stage>
      </AirHandsProvider>
    )
    const renderer = await ReactThreeTestRenderer.create(tree(true))
    await settle()
    const group = ref.current!
    await renderer.update(tree(false))
    source.push(makeFrame(0, at(CENTER)))
    source.push(makeFrame(16, at({ x: 0.6, y: 0.5 })))
    expect(group.position.x).toBe(0)
  })

  it('glow prop eases a hologram toward highlighted on hover and held', async () => {
    const ref = createRef<Group>()
    const { renderer, push } = await mount((s) => (
      <AirHandsProvider source={s} {...providerProps}>
        <Stage>
          <Interactive ref={ref} glow>
            <Hologram geometry={box} />
          </Interactive>
        </Stage>
      </AirHandsProvider>
    ))
    const uGlow = () => {
      const mesh = ref.current!.children[0]!.children[0] as Mesh
      return (mesh.material as ShaderMaterial).uniforms.uGlow!.value as number
    }
    expect(uGlow()).toBe(0)

    push(at(CENTER, 'open'))
    await renderer.advanceFrames(30, 0.016)
    const hovered = uGlow()
    expect(hovered).toBeGreaterThan(0.3)
    expect(hovered).toBeLessThanOrEqual(0.5 + 1e-6)

    push(at(CENTER)) // held
    await renderer.advanceFrames(30, 0.016)
    expect(uGlow()).toBeGreaterThan(0.8)

    push(at({ x: 0.05, y: 0.05 }, 'open')) // away
    await renderer.advanceFrames(60, 0.016)
    expect(uGlow()).toBeLessThan(0.05)
  })

  it('<Stage> throws a clear error outside the provider', async () => {
    await expect(ReactThreeTestRenderer.create(<Stage />)).rejects.toThrow(/AirHandsProvider/)
  })
})

describe('engage mode', () => {
  it('useEngaged follows the wake gesture, and the provider engage prop updates live', async () => {
    const seen: boolean[] = []
    function Probe() {
      seen.push(useEngaged())
      return null
    }
    const source = new CountingSource()
    const tree = (engage: boolean | { holdMs: number }) => (
      <AirHandsProvider source={source} engage={engage} {...providerProps}>
        <Probe />
      </AirHandsProvider>
    )
    const renderer = await ReactThreeTestRenderer.create(tree({ holdMs: 100 }))
    await settle()
    expect(seen.at(-1)).toBe(false)

    let t = 0
    await act(async () => {
      for (let i = 0; i < 5; i++) source.push(makeFrame((t += 40), at(CENTER, 'open')))
    })
    expect(seen.at(-1)).toBe(true)

    await renderer.update(tree(false)) // engage mode off: hands keep control
    await settle()
    expect(seen.at(-1)).toBe(true)
    await renderer.update(tree({ holdMs: 100 })) // on again: nobody in control until the gesture
    await settle()
    expect(seen.at(-1)).toBe(false)
    expect(source.starts).toBe(1) // live changes, no restart
  })
})

describe('<HandOverlay>', () => {
  it('adds a hand overlay to the scene and removes it on unmount', async () => {
    const { renderer, push } = await mount((s) => (
      <AirHandsProvider source={s} {...providerProps}>
        <HandOverlay depth={3} />
      </AirHandsProvider>
    ))
    // The overlay is added imperatively, so look at the real three.js scene, not the React tree.
    const three = renderer.scene.instance as Scene
    const overlays = () => three.children.filter((c) => c.renderOrder === 999) as Group[]
    expect(overlays()).toHaveLength(1)
    push(at(CENTER, 'open'))
    expect(overlays()[0]!.children).toHaveLength(1)

    await renderer.unmount()
    expect(overlays()).toHaveLength(0)
  })
})

describe('view and <VideoBackground>', () => {
  const fakeVideo = {
    videoWidth: 1280,
    videoHeight: 720,
    readyState: 0,
    requestVideoFrameCallback: () => 1,
    cancelVideoFrameCallback: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
  } as unknown as HTMLVideoElement

  it('shows the video as the scene background and restores it on unmount', async () => {
    const { renderer } = await mount((s) => (
      <AirHandsProvider source={s} {...providerProps}>
        <VideoBackground video={fakeVideo} />
      </AirHandsProvider>
    ))
    const three = renderer.scene.instance as Scene
    expect((three.background as { isVideoTexture?: boolean } | null)?.isVideoTexture).toBe(true)
    await renderer.unmount()
    expect(three.background).toBeNull()
  })

  it('applies the provider view prop, defaults its aspect to the canvas, and follows changes', async () => {
    let kit: AirHands | null = null
    function Probe() {
      kit = useAirHands()
      return null
    }
    const source = new CountingSource()
    const tree = (fit: 'cover' | 'contain') => (
      <AirHandsProvider source={source} view={{ fit }} {...providerProps}>
        <Probe />
      </AirHandsProvider>
    )
    const renderer = await ReactThreeTestRenderer.create(tree('cover'))
    await settle()
    expect(kit!.view.fit).toBe('cover')
    expect(typeof kit!.view.aspect).toBe('function') // shared canvas aspect unless you set your own

    await renderer.update(tree('contain'))
    await settle()
    expect(kit!.view.fit).toBe('contain')
  })

  it('maps hands through the view so Interactive objects follow the video, not the raw image', async () => {
    // Wide video in a (default) wide canvas with cover: the mapped pinch point differs from the raw one.
    const ref = createRef<Group>()
    const source = new CountingSource()
    const renderer = await ReactThreeTestRenderer.create(
      <AirHandsProvider source={source} view={{ fit: 'cover', imageAspect: 4 / 3, aspect: 2 }} {...providerProps}>
        <Stage>
          <Interactive ref={ref}>
            <mesh geometry={box} />
          </Interactive>
        </Stage>
      </AirHandsProvider>,
    )
    await settle()
    let t = 0
    const push = (...hands: ReturnType<typeof makeHand>[]) => source.push(makeFrame((t += 16), ...hands))
    // Image 4:3 covering a 2:1 viewport crops top/bottom: vertical image offsets are amplified (x1.5).
    push(at(CENTER))
    push(at({ x: 0.5, y: 0.5 + 0.04 }))
    const moved = ref.current!.position.y
    expect(moved).toBeLessThan(0)

    const source2 = new CountingSource()
    const ref2 = createRef<Group>()
    await ReactThreeTestRenderer.create(
      <AirHandsProvider source={source2} {...providerProps}>
        <Stage>
          <Interactive ref={ref2}>
            <mesh geometry={box} />
          </Interactive>
        </Stage>
      </AirHandsProvider>,
    )
    await settle()
    let t2 = 0
    source2.push(makeFrame((t2 += 16), at(CENTER)))
    source2.push(makeFrame((t2 += 16), at({ x: 0.5, y: 0.54 })))
    // Same hand motion moves the object ~1.5x further with the cropping view.
    expect(Math.abs(moved) / Math.abs(ref2.current!.position.y)).toBeCloseTo(1.5, 1)
  })
})

describe('<Model> and useModel', () => {
  const until = async (cond: () => boolean, ms = 1500) => {
    const end = Date.now() + ms
    while (!cond() && Date.now() < end) await act(async () => void (await new Promise((r) => setTimeout(r, 10))))
    if (!cond()) throw new Error('timed out waiting for condition')
  }

  it('loads and renders a model, calls onLoad, and frees it on unmount', async () => {
    let model: LoadedModel | null = null
    const { renderer } = await mount((s) => (
      <AirHandsProvider source={s} {...providerProps}>
        <Model src={makeGlb()} onLoad={(m) => (model = m)} position={[0, 1, 0]} />
      </AirHandsProvider>
    ))
    await until(() => model !== null)
    const three = renderer.scene.instance as Scene
    expect(three.children).toContain(model!.object)
    expect(model!.object.position.y).toBe(1) // group props reach the model
    const geometry = (model!.object.getObjectByProperty('isMesh', true) as Mesh).geometry
    const disposed = vi.spyOn(geometry, 'dispose')

    await renderer.unmount()
    expect(disposed).toHaveBeenCalled()
  })

  it('applies loader options like look and size', async () => {
    let model: LoadedModel | null = null
    await mount((s) => (
      <AirHandsProvider source={s} {...providerProps}>
        <Model src={new File([makeGlb()], 'a.glb')} look="hologram" size={3} onLoad={(m) => (model = m)} />
      </AirHandsProvider>
    ))
    await until(() => model !== null)
    expect(model!.bounds.getSize(new Vector3()).z).toBeCloseTo(3, 5)
    expect(((model!.object.getObjectByProperty('isMesh', true) as Mesh).material as ShaderMaterial).isShaderMaterial).toBe(true)
  })

  it('reloads when src changes and frees the previous model', async () => {
    const loaded: LoadedModel[] = []
    const a = makeGlb()
    const b = makeGlb({ dims: [1, 1, 1] })
    const source = new CountingSource()
    const tree = (src: ArrayBuffer) => (
      <AirHandsProvider source={source} {...providerProps}>
        <Model src={src} onLoad={(m) => loaded.push(m)} />
      </AirHandsProvider>
    )
    const renderer = await ReactThreeTestRenderer.create(tree(a))
    await until(() => loaded.length === 1)
    const first = loaded[0]!
    const disposeFirst = vi.spyOn(first, 'dispose')
    await renderer.update(tree(b))
    await until(() => loaded.length === 2)
    expect(disposeFirst).toHaveBeenCalled()
    expect((renderer.scene.instance as Scene).children).not.toContain(first.object)
    expect((renderer.scene.instance as Scene).children).toContain(loaded[1]!.object)
  })

  it('reports bad data through onError and renders nothing', async () => {
    const errors: Error[] = []
    const { renderer } = await mount((s) => (
      <AirHandsProvider source={s} {...providerProps}>
        <Model src={new ArrayBuffer(8)} onError={(e) => errors.push(e)} />
      </AirHandsProvider>
    ))
    await until(() => errors.length > 0)
    expect(errors[0]!.message).toMatch(/could not load model/)
    expect((renderer.scene.instance as Scene).children).toHaveLength(0)
  })

  it('renders nothing while src is null', async () => {
    const { renderer } = await mount((s) => (
      <AirHandsProvider source={s} {...providerProps}>
        <Model src={null} />
      </AirHandsProvider>
    ))
    expect((renderer.scene.instance as Scene).children).toHaveLength(0)
  })

  it('works inside <Interactive>: a hand can grab the loaded model', async () => {
    const ref = createRef<Group>()
    let ready = false
    const { push } = await mount((s) => (
      <AirHandsProvider source={s} {...providerProps}>
        <Stage>
          <Interactive ref={ref}>
            <Model src={makeGlb()} onLoad={() => (ready = true)} />
          </Interactive>
        </Stage>
      </AirHandsProvider>
    ))
    await until(() => ready)
    push(at(CENTER))
    push(at({ x: 0.6, y: 0.5 }))
    expect(ref.current!.position.x).toBeGreaterThan(0.1)
  })
})

describe('<AdaptiveQuality>', () => {
  it('lowers the canvas resolution when frames are slow', async () => {
    let clock = 0
    const spy = vi.spyOn(performance, 'now').mockImplementation(() => (clock += 50))
    let dpr = 0
    function Probe() {
      dpr = useThree((s) => s.viewport.dpr)
      return null
    }
    const renderer = await ReactThreeTestRenderer.create(
      <>
        <AdaptiveQuality warmupMs={0} min={0.5} />
        <Probe />
      </>,
    )
    const start = dpr
    expect(start).toBeGreaterThan(0.5)
    await renderer.advanceFrames(80, 0.05) // 20 fps
    expect(dpr).toBeLessThan(start)
    expect(dpr).toBeGreaterThanOrEqual(0.5)
    spy.mockRestore()
  })
})

describe('exploded view through <Interactive>', () => {
  const fist = (handedness: 'Left' | 'Right', dx: number) => {
    const base = palmCenter(makeHand('fist'))
    return makeHand('fist', { handedness, dx: 0.5 + dx - base.x, dy: 0.5 - base.y })
  }
  const fists = (spread: number) => [fist('Left', -spread), fist('Right', spread)]

  const assembly = (ref: React.Ref<Group>, gestures?: { explode?: boolean }) => (s: MockSource) => (
    <AirHandsProvider source={s} {...providerProps} presets={{ explode: { aspect: 1, range: 0.5 } }}>
      <Stage>
        <Interactive ref={ref} gestures={gestures}>
          <group>
            <mesh geometry={box} />
            <mesh geometry={box} position={[1.5, 0, 0]} />
            <mesh geometry={box} position={[-1.5, 0, 0]} />
          </group>
        </Interactive>
      </Stage>
    </AirHandsProvider>
  )

  it('two fists pulled apart separate the parts, and the selection reports the explode interaction', async () => {
    const ref = createRef<Group>()
    const log: string[] = []
    const { push } = await mount((s) => (
      <AirHandsProvider source={s} {...providerProps} presets={{ explode: { aspect: 1, range: 0.5 } }}>
        <Stage>
          <Interactive ref={ref} gestures={{ explode: true }} onSelect={(i) => log.push(`select ${i}`)} onRelease={(i) => log.push(`release ${i}`)}>
            <group>
              <mesh geometry={box} />
              <mesh geometry={box} position={[1.5, 0, 0]} />
              <mesh geometry={box} position={[-1.5, 0, 0]} />
            </group>
          </Interactive>
        </Stage>
      </AirHandsProvider>
    ))
    const parts = ref.current!.children[0]!.children
    push(...fists(0.05))
    push(...fists(0.05))
    push(...fists(0.05)) // 80ms in: the gesture starts
    push(...fists(0.15))
    expect(parts[1]!.position.x).toBeGreaterThan(1.5)
    expect(parts[2]!.position.x).toBeLessThan(-1.5)
    push(makeHand('open', { handedness: 'Left' }), makeHand('open', { handedness: 'Right' }))
    expect(log).toEqual(['select explode', 'release explode'])
  })

  it('does nothing unless the object opts in', async () => {
    const ref = createRef<Group>()
    const { push } = await mount(assembly(ref))
    const parts = ref.current!.children[0]!.children
    for (let i = 0; i < 3; i++) push(...fists(0.05))
    push(...fists(0.2))
    expect(parts[1]!.position.x).toBe(1.5)
  })
})

describe('recorded gestures', () => {
  const template = buildTemplate('fistbump', Array.from({ length: 5 }, () => extractPose(makeHand('fist'))))

  it('useCustomGesture teaches the kit a template while mounted and removes it afterwards', async () => {
    const seen: string[] = []
    function Probe() {
      useCustomGesture(template)
      useGesture('fistbump:start', () => seen.push('start'))
      return null
    }
    const { renderer, push } = await mount((s) => (
      <AirHandsProvider source={s} {...providerProps}>
        <Probe />
      </AirHandsProvider>
    ))
    push(makeHand('fist'))
    push(makeHand('fist'))
    push(makeHand('fist'))
    expect(seen).toEqual(['start'])
    await renderer.unmount()
  })

  it('useGestureRecorder records a template and reports progress', async () => {
    let recorder: GestureRecorder | null = null
    function Probe() {
      recorder = useGestureRecorder()
      return null
    }
    const { renderer, push } = await mount((s) => (
      <AirHandsProvider source={s} {...providerProps}>
        <Probe />
      </AirHandsProvider>
    ))
    let result: Promise<{ name: string; samples: number[][] }> | null = null
    await act(async () => {
      result = recorder!.record('wave')
    })
    expect(recorder!.recording).toBe(true)
    await act(async () => {
      for (let i = 0; i < 50; i++) push(makeHand('open'))
    })
    const t = await result!
    expect(t.name).toBe('wave')
    expect(t.samples.length).toBeGreaterThan(5)
    expect(recorder!.recording).toBe(false)
    await renderer.unmount()
  })

  it('useCustomMotion recognizes a recorded motion while mounted, and swipes arrive through useGesture', async () => {
    const circle = Array.from({ length: 25 }, (_, i) => ({ x: Math.cos((i / 24) * Math.PI * 2 - Math.PI / 2) * 0.13, y: Math.sin((i / 24) * Math.PI * 2 - Math.PI / 2) * 0.1 + 0.1 }))
    const motion = buildMotionTemplate('loop', [motionShape(circle)])
    const seen: string[] = []
    function Probe() {
      useCustomMotion(motion)
      useGesture('motion:loop', () => seen.push('loop'))
      useGesture('swipe:right', () => seen.push('swipe'))
      return null
    }
    const { renderer, push } = await mount((s) => (
      <AirHandsProvider source={s} {...providerProps}>
        <Probe />
      </AirHandsProvider>
    ))
    const hold = (x: number, y: number, n: number) => {
      for (let i = 0; i < n; i++) push(makeHand('open', { dx: x, dy: y }))
    }
    for (let i = 0; i <= 8; i++) push(makeHand('open', { dx: i * 0.06 })) // a quick sweep to the right
    hold(0.48, 0, 20)
    for (const p of circle) push(makeHand('open', { dx: 0.48 + p.x, dy: p.y }))
    hold(0.48, 0.0, 20)
    expect(seen).toEqual(['swipe', 'loop'])
    await renderer.unmount()
  })
})

