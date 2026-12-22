import { AirHands, type InputSource } from 'airhands'
import { adaptivePixelRatio } from 'airhands/three'
import { MockSource } from 'airhands/testing'
import { AmbientLight, Color, DirectionalLight, PerspectiveCamera, Scene, WebGLRenderer } from 'three'

import { createFraming } from './framing'
import { installHudToggle } from './hud-toggle'

installHudToggle()

// ?clean hides the side panels (for screenshots and recordings).
if (new URLSearchParams(location.search).has('clean')) document.body.classList.add('clean')

export const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T

/**
 * The boilerplate every example shares: renderer, scene, lights, camera, resize and the render loop.
 * `framing.fit()` says what must stay in view; the camera then keeps it clear of the panel and inside narrow screens.
 */
export function createWorld({ cameraZ = 5, background = 0x02050a } = {}) {
  const renderer = new WebGLRenderer({ canvas: $<HTMLCanvasElement>('gl'), antialias: true })
  const quality = adaptivePixelRatio(renderer)
  const scene = new Scene()
  scene.background = new Color(background)
  scene.add(new AmbientLight(0xffffff, 0.6))
  const light = new DirectionalLight(0xffffff, 2.2)
  light.position.set(3, 4, 5)
  scene.add(light)
  const camera = new PerspectiveCamera(50, 1, 0.1, 200)
  camera.position.set(0, 0, cameraZ)

  const resize = () => {
    renderer.setSize(window.innerWidth, window.innerHeight, false)
    camera.aspect = window.innerWidth / window.innerHeight
    camera.updateProjectionMatrix()
  }
  window.addEventListener('resize', resize)
  resize()
  const framing = createFraming(camera)

  const frameCallbacks: ((dt: number) => void)[] = []
  let last = performance.now()
  renderer.setAnimationLoop(() => {
    const now = performance.now()
    const dt = Math.min(0.1, (now - last) / 1000)
    last = now
    framing.update()
    for (const cb of frameCallbacks) cb(dt)
    renderer.render(scene, camera)
  })
  return { renderer, scene, camera, quality, framing, onFrame: (cb: (dt: number) => void) => void frameCallbacks.push(cb) }
}

/**
 * Handles the start overlay (camera or synthetic hand) and resolves with the running kit.
 * `mock` is called with the synthetic source so an example can script a hand for camera-less runs.
 */
export function startKit(camera: PerspectiveCamera, mock?: (source: MockSource) => void): Promise<AirHands> {
  const cam = $<HTMLVideoElement>('cam')
  const status = $('status')
  const lowCam = new URLSearchParams(location.search).get('cam') === '480'
  return new Promise((resolve) => {
    const begin = async (source?: InputSource) => {
      $<HTMLButtonElement>('startCam').disabled = true
      $<HTMLButtonElement>('startMock').disabled = true
      status.classList.remove('err')
      status.textContent = source ? 'Starting…' : 'Loading model and requesting camera…'
      try {
        const kit = await AirHands.start({
          ...(source ? { source } : { video: cam, camera: lowCam ? { width: 640, height: 480 } : { width: 1280, height: 720 } }),
          view: { aspect: () => camera.aspect },
        })
        $('start').hidden = true
        cam.classList.toggle('on', !source)
        if (source) mock?.(source as MockSource)
        resolve(kit)
      } catch (err) {
        status.classList.add('err')
        status.textContent = `Could not start: ${err instanceof Error ? err.message : String(err)}`
        $<HTMLButtonElement>('startCam').disabled = false
        $<HTMLButtonElement>('startMock').disabled = false
      }
    }
    $('startCam').addEventListener('click', () => void begin())
    $('startMock').addEventListener('click', () => void begin(new MockSource()))
    if (new URLSearchParams(location.search).has('mock')) $('startMock').click() // ?mock starts with the synthetic hand
  })
}

/** Gestures recorded on the diagnostics page (see `airhands.diagnostics.gestures`), by name. */
export function savedGestures(): import('airhands').PoseTemplate[] {
  try {
    return JSON.parse(localStorage.getItem('airhands.diagnostics.gestures') ?? localStorage.getItem('holokit.diagnostics.gestures') ?? '[]')
  } catch {
    return []
  }
}
