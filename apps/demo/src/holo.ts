import { Holokit, type InputSource } from 'holokit'
import { createHologram, createStage, glow, handOverlay, loadModel, videoBackground, type VideoBackground } from 'holokit/three'
import { MockSource, makeFrame, makeHand } from 'holokit/testing'
import {
  AmbientLight,
  DirectionalLight,
  Color,
  Fog,
  GridHelper,
  IcosahedronGeometry,
  PerspectiveCamera,
  Scene,
  TorusGeometry,
  TorusKnotGeometry,
  WebGLRenderer,
  type Object3D,
} from 'three'

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const canvas = $<HTMLCanvasElement>('gl')
const cam = $<HTMLVideoElement>('cam')
const statusEl = $('status')
const chipsEl = $('chips')
const targetEl = $('target')

// ── three.js scene (nothing holokit-specific here) ───────────────────────────
const renderer = new WebGLRenderer({ canvas, antialias: true })
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
const scene = new Scene()
scene.background = new Color(0x02050a)
scene.fog = new Fog(0x02050a, 8, 22)
scene.add(new AmbientLight(0xffffff, 0.6))
const sun = new DirectionalLight(0xffffff, 2.2) // lights dropped models that keep their original materials
sun.position.set(3, 4, 5)
scene.add(sun)

const camera = new PerspectiveCamera(50, 1, 0.1, 100)
camera.position.set(0, 0, 5)

const floor = new GridHelper(24, 48, 0x12506a, 0x0a2233)
floor.position.y = -2.4
scene.add(floor)

interface Item {
  name: string
  object: Object3D
  glow: number
  homeX: number
  homeY: number
}

const items: Item[] = [
  { name: 'knot', color: 0x22d3ee, x: -2.4, geometry: new TorusKnotGeometry(0.7, 0.23, 200, 28), edgeAngle: 12 },
  { name: 'icosahedron', color: 0xe879f9, x: 0, geometry: new IcosahedronGeometry(0.95, 1), edgeAngle: 1 },
  { name: 'torus', color: 0xfbbf24, x: 2.4, geometry: new TorusGeometry(0.75, 0.28, 24, 64), edgeAngle: 20 },
].map(({ name, color, x, geometry, edgeAngle }) => {
  const object = createHologram(geometry, { color, edgeAngle })
  object.position.x = x
  scene.add(object)
  return { name, object, glow: 0, homeX: x, homeY: 0 }
})
const byObject = new Map<Object3D, Item>(items.map((i) => [i.object, i]))

function resize() {
  const w = window.innerWidth
  const h = window.innerHeight
  renderer.setSize(w, h, false)
  camera.aspect = w / h
  camera.updateProjectionMatrix()
}
window.addEventListener('resize', resize)
resize()

// Highlight goal per object: 0 idle, 0.5 hovered, 1 held. Eased so it fades instead of popping.
const goals = new Map<Object3D, number>()
renderer.setAnimationLoop(() => {
  for (const item of items) {
    const goal = goals.get(item.object) ?? 0
    item.glow += (goal - item.glow) * 0.2
    glow(item.object, item.glow)
    if (goal === 0) item.object.rotation.y += 0.004 // idle spin
  }
  renderer.render(scene, camera)
})

// ── holokit: the whole integration ───────────────────────────────────────────
let kit: Holokit | null = null

async function begin(source?: InputSource) {
  $<HTMLButtonElement>('startCam').disabled = true
  $<HTMLButtonElement>('startMock').disabled = true
  statusEl.classList.remove('err')
  statusEl.textContent = source ? 'Starting…' : 'Loading model and requesting camera…'
  try {
    kit = await Holokit.start({
      ...(source ? { source } : { video: cam, camera: { width: 1280, height: 720 } }),
      view: { aspect: () => camera.aspect }, // hands map onto the full viewport
    })
  } catch (err) {
    statusEl.classList.add('err')
    statusEl.textContent = `Could not start: ${err instanceof Error ? err.message : String(err)}`
    $<HTMLButtonElement>('startCam').disabled = false
    $<HTMLButtonElement>('startMock').disabled = false
    return
  }
  $('start').hidden = true

  // Gestures act on the object under the hand, and stay locked to it until released.
  const stage = createStage(kit, { camera, minScale: 0.4, maxScale: 3 })
  for (const item of items) stage.add(item.object)
  handOverlay(kit, scene, { camera, depth: 3 })

  const refresh = () => {
    goals.clear()
    if (stage.hovered) goals.set(stage.hovered, 0.5)
    for (const o of stage.selected) goals.set(o, 1)
    const focus = [...stage.selected][0] ?? stage.hovered
    targetEl.textContent = focus ? `${stage.selected.size ? 'holding' : 'over'} ${byObject.get(focus)?.name}` : 'none'
  }
  stage.on('hover', refresh)
  stage.on('select', refresh)
  stage.on('release', refresh)

  kit.on('point:start', () => {
    for (const item of items) {
      item.object.position.set(item.homeX, item.homeY, 0)
      item.object.rotation.set(0, 0, 0)
      item.object.scale.setScalar(1)
    }
  })

  // Drop a .glb/.gltf on the page: it is loaded, normalized, and becomes interactive like the rest.
  const dropEl = $('drop')
  const dropLook = $<HTMLInputElement>('dropLook')
  window.addEventListener('dragover', (e) => e.preventDefault())
  window.addEventListener('drop', async (e) => {
    e.preventDefault()
    const file = [...(e.dataTransfer?.files ?? [])].find((f) => /\.(glb|gltf)$/i.test(f.name))
    if (!file) return
    dropEl.textContent = `Loading ${file.name}…`
    try {
      const model = await loadModel(file, { look: dropLook.checked ? 'hologram' : 'original', color: [0x4ade80, 0xf87171, 0xa78bfa][items.length % 3] })
      const homeX = (Math.random() - 0.5) * 3.2
      model.object.position.set(homeX, 1.3, 0)
      scene.add(model.object)
      stage.add(model.object)
      const item: Item = { name: file.name, object: model.object, glow: 0, homeX, homeY: 1.3 }
      items.push(item)
      byObject.set(model.object, item)
      dropEl.textContent = `Added ${file.name} (${model.stats.triangles.toLocaleString()} triangles). Drop another.`
    } catch (err) {
      dropEl.textContent = `Could not load ${file.name}: ${err instanceof Error ? err.message : String(err)}`
    }
  })

  // View: AR background (camera as the backdrop) and reach (interaction zone).
  const arBox = $<HTMLInputElement>('ar')
  const reach = $<HTMLInputElement>('reach')
  let bg: VideoBackground | null = null
  const applyView = () => {
    const ar = arBox.checked
    reach.disabled = ar // reach would pull the hand off its own video image
    $('reachVal').textContent = `${ar ? 100 : reach.value}%`
    kit!.setView({ fit: ar ? 'cover' : 'stretch', zone: ar ? 1 : Number(reach.value) / 100 })
    if (ar && !bg) bg = videoBackground(scene, cam)
    if (!ar && bg) (bg.dispose(), (bg = null))
    cam.classList.toggle('on', !ar && !source) // picture-in-picture only when not the backdrop
    floor.visible = !ar
  }
  arBox.disabled = !!source // the synthetic hand has no camera image
  arBox.addEventListener('change', applyView)
  reach.addEventListener('input', applyView)
  applyView()

  // Preset toggles: the same API a developer would use to opt out of a behavior.
  document.querySelectorAll<HTMLInputElement>('input[data-preset]').forEach((box) => {
    const apply = () => (box.checked ? kit!.enable(box.dataset.preset!) : kit!.disable(box.dataset.preset!))
    box.addEventListener('change', apply)
    apply()
  })

  // HUD: which gestures are active right now.
  const chips = new Map<string, HTMLElement>()
  for (const name of ['pinch', 'fist', 'open', 'point']) {
    const el = document.createElement('span')
    el.className = 'chip'
    el.textContent = name
    chipsEl.append(el)
    chips.set(name, el)
  }
  kit.onFrame(() => {
    for (const [name, el] of chips) el.classList.toggle('on', kit!.isActive(name))
  })
}

$('startCam').addEventListener('click', () => void begin())

$('startMock').addEventListener('click', () => {
  const source = new MockSource()
  void begin(source).then(() => {
    // Scripted hands working through the three objects so every interaction fires without a
    // camera. At the default camera, the objects sit near image x = 0.2 / 0.5 / 0.8.
    let t = 0
    setInterval(() => {
      const phase = Math.floor(t / 2500) % 5
      const aim = [0.2, 0.5, 0.8][Math.floor(t / 12500) % 3]!
      const base = aim - 0.435 // the synthetic hand's pinch point sits near x = 0.435
      const sway = Math.sin(t / 350) * 0.04
      if (phase === 0) source.push(makeFrame(t, makeHand('open', { dx: base })))
      else if (phase === 1) source.push(makeFrame(t, makeHand('pinch', { dx: base + sway, dy: sway })))
      else if (phase === 2) source.push(makeFrame(t, makeHand('fist', { dx: base - 0.02 + sway })))
      else if (phase === 3) {
        const spread = 0.12 + Math.sin(t / 400) * 0.05
        source.push(
          makeFrame(
            t,
            makeHand('pinch', { handedness: 'Left', dx: base - spread }),
            makeHand('pinch', { handedness: 'Right', dx: base + spread }),
          ),
        )
      } else source.push(makeFrame(t, makeHand('point')))
      t += 33
    }, 33)
  })
})
