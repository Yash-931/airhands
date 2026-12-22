import { AirHands, type InputSource } from 'airhands'
import { adaptivePixelRatio, createHologram, createStage, findParts, glow, handOverlay, loadModel, videoBackground, type VideoBackground } from 'airhands/three'
import { MockSource, makeFrame, makeHand } from 'airhands/testing'
import { buildReactor } from './sample-reactor'
import {
  AmbientLight,
  BoxGeometry,
  CylinderGeometry,
  Group,
  SphereGeometry,
  DirectionalLight,
  Color,
  Fog,
  GridHelper,
  IcosahedronGeometry,
  PerspectiveCamera,
  Scene,
  TorusGeometry,
  TorusKnotGeometry,
  Vector3,
  WebGLRenderer,
  type Object3D,
} from 'three'

import { aimAt, createFraming, viewportOf } from './framing'
import { installHudToggle } from './hud-toggle'
import { playgroundLayout, type BuiltIn } from './playground-layout'

installHudToggle()

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const canvas = $<HTMLCanvasElement>('gl')
const cam = $<HTMLVideoElement>('cam')
const statusEl = $('status')
const chipsEl = $('chips')
const targetEl = $('target')

// ── three.js scene (nothing airhands-specific here) ───────────────────────────
const renderer = new WebGLRenderer({ canvas, antialias: true })
// Holograms are transparent and overlap, which is expensive on a Retina screen: drop the resolution
// automatically if the frame rate sags, and win it back when there is room.
const quality = adaptivePixelRatio(renderer)
const scene = new Scene()
scene.background = new Color(0x02050a)
const fog = new Fog(0x02050a, 8, 22)
scene.fog = fog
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
  homeZ: number
  /** Set for models the user dropped in: they can be removed. */
  dispose?: () => void
}

const items: Item[] = [
  { name: 'knot', color: 0x22d3ee, geometry: new TorusKnotGeometry(0.7, 0.23, 200, 28), edgeAngle: 12 },
  { name: 'icosahedron', color: 0xe879f9, geometry: new IcosahedronGeometry(0.95, 1), edgeAngle: 1 },
  { name: 'torus', color: 0xfbbf24, geometry: new TorusGeometry(0.75, 0.28, 24, 64), edgeAngle: 20 },
].map(({ name, color, geometry, edgeAngle }) => ({ name, object: createHologram(geometry, { color, edgeAngle }), glow: 0, homeX: 0, homeY: 0, homeZ: 0 }))
items.push({ name: 'reactor', object: buildReactor(), glow: 0, homeX: 0, homeY: 0, homeZ: 0 })
for (const item of items) scene.add(item.object)

const byObject = new Map<Object3D, Item>(items.map((i) => [i.object, i]))

// Keeps the objects clear of the panel and inside narrow screens (see framing.ts).
const framing = createFraming(camera)
let layout = playgroundLayout()
/** Puts the four built-in objects where this window's layout wants them (dropped models stay put). */
function arrange() {
  for (const item of items) {
    if (item.dispose) continue
    ;[item.homeX, item.homeY] = layout.homes[item.name as BuiltIn]
    item.object.position.set(item.homeX, item.homeY, 0)
  }
  framing.fit(layout.halfWidth, layout.halfHeight)
}
arrange()

function resize() {
  const w = window.innerWidth
  const h = window.innerHeight
  renderer.setSize(w, h, false)
  camera.aspect = w / h
  camera.updateProjectionMatrix()
  // Turning a phone (or narrowing the window) can call for the other arrangement.
  const next = playgroundLayout()
  if (next !== layout) (layout = next), arrange()
}
window.addEventListener('resize', resize)
resize()

// Highlight goal per object: 0 idle, 0.5 hovered, 1 held. Eased so it fades instead of popping.
const goals = new Map<Object3D, number>()
const perfEl = $('perf')
let perfFrames = 0
let perfSince = performance.now()
const still = window.matchMedia('(prefers-reduced-motion: reduce)')
renderer.setAnimationLoop(() => {
  framing.update()
  // The camera backs off on narrow screens: move the fog back with it, so objects do not fade.
  fog.near = 8 + camera.position.z - 5
  fog.far = 22 + camera.position.z - 5
  for (const item of items) {
    const goal = goals.get(item.object) ?? 0
    item.glow += (goal - item.glow) * 0.2
    glow(item.object, item.glow)
    if (goal === 0 && !still.matches) item.object.rotation.y += 0.004 // idle spin
  }
  renderer.render(scene, camera)

  // Live numbers, so you can see what is actually costly: frame rate, draw calls, triangles, resolution.
  perfFrames++
  const now = performance.now()
  if (now - perfSince >= 500) {
    const { calls, triangles } = renderer.info.render
    perfEl.textContent = `${((perfFrames * 1000) / (now - perfSince)).toFixed(0)} fps · ${calls} draw calls · ${(triangles / 1000).toFixed(1)}k tris · pixel ratio ${quality.ratio}`
    perfFrames = 0
    perfSince = now
  }
})

// ── airhands: the whole integration ───────────────────────────────────────────
// ?cam=480 asks for a 640x480 camera instead of 1280x720, to see whether capture resolution matters on your machine.
const lowCam = new URLSearchParams(location.search).get('cam') === '480'
let kit: AirHands | null = null

async function begin(source?: InputSource) {
  $<HTMLButtonElement>('startCam').disabled = true
  $<HTMLButtonElement>('startMock').disabled = true
  statusEl.classList.remove('err')
  statusEl.textContent = source ? 'Starting…' : 'Loading model and requesting camera…'
  try {
    kit = await AirHands.start({
      ...(source ? { source } : { video: cam, camera: lowCam ? { width: 640, height: 480 } : { width: 1280, height: 720 } }),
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
  const stage = createStage(kit, { camera, minScale: 0.4, maxScale: 3, depth: true })
  for (const item of items) stage.add(item.object, { explode: item.name === 'reactor' }) // two fists pulled apart take it apart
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
    stage.stopMotion() // nothing keeps coasting through a reset
    for (const item of items) {
      stage.explodedView(item.object)?.reset()
      item.object.position.set(item.homeX, item.homeY, item.homeZ)
      item.object.rotation.set(0, 0, 0)
      item.object.scale.setScalar(1)
    }
  })

  // Drop a .glb/.gltf on the page, or choose one (phones cannot drag files): it is loaded, normalized,
  // and becomes interactive like the rest.
  const dropEl = $('drop')
  const dropLook = $<HTMLInputElement>('dropLook')
  const addModel = async (file: File) => {
    if (!/\.(glb|gltf)$/i.test(file.name)) return void (dropEl.textContent = `${file.name} is not a .glb or .gltf file.`)
    dropEl.textContent = `Loading ${file.name}…`
    try {
      const model = await loadModel(file, { look: dropLook.checked ? 'hologram' : 'original', color: [0x4ade80, 0xf87171, 0xa78bfa][items.length % 3] })
      const { drop } = layout
      const home = { x: drop.x + (Math.random() - 0.5) * drop.spread, y: drop.y, z: drop.z }
      model.object.position.set(home.x, home.y, home.z)
      scene.add(model.object)
      stage.add(model.object, { explode: true })
      const item: Item = { name: file.name, object: model.object, glow: 0, homeX: home.x, homeY: home.y, homeZ: home.z, dispose: model.dispose }
      items.push(item)
      byObject.set(model.object, item)
      const parts = findParts(model.object).length
      dropEl.textContent = `Added ${file.name} (${model.stats.triangles.toLocaleString()} triangles, ${parts} part${parts === 1 ? '' : 's'}${parts > 1 ? ': pull two fists apart over it to explode it' : ''}).`
    } catch (err) {
      dropEl.textContent = `Could not load ${file.name}: ${err instanceof Error ? err.message : String(err)}`
    }
  }
  window.addEventListener('dragover', (e) => e.preventDefault())
  window.addEventListener('drop', (e) => {
    e.preventDefault()
    const file = [...(e.dataTransfer?.files ?? [])].find((f) => /\.(glb|gltf)$/i.test(f.name))
    if (file) void addModel(file)
  })
  const fileInput = $<HTMLInputElement>('file')
  $('pick').addEventListener('click', () => fileInput.click())
  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0]
    fileInput.value = '' // so choosing the same file again adds another copy
    if (file) void addModel(file)
  })

  // Remove a dropped model: pinch it and let go over the bin.
  const trash = $('trash')
  let overTrash = false
  const holdingRemovable = () => [...stage.selected].some((o) => byObject.get(o)?.dispose)
  const insideTrash = (p: { x: number; y: number }) => {
    const r = trash.getBoundingClientRect() // hand positions are in viewport space (0..1)
    const x = p.x * window.innerWidth
    const y = p.y * window.innerHeight
    return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom
  }
  stage.on('select', (e) => {
    if (e.interaction === 'grab' && byObject.get(e.object)?.dispose) trash.hidden = false
  })
  kit.on('grab:update', (e) => {
    overTrash = holdingRemovable() && insideTrash(e.position)
    trash.classList.toggle('over', overTrash)
  })
  stage.on('release', (e) => {
    if (e.interaction !== 'grab') return
    const item = byObject.get(e.object)
    const drop = overTrash && !!item?.dispose
    overTrash = false
    trash.hidden = true
    trash.classList.remove('over')
    if (!item || !drop) return
    scene.remove(item.object)
    stage.remove(item.object)
    item.dispose!() // frees the model's geometries, materials and textures
    items.splice(items.indexOf(item), 1)
    byObject.delete(item.object)
    goals.delete(item.object)
    refresh()
    dropEl.textContent = `Removed ${item.name}.`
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

  // Engage mode: hands do nothing until someone holds an open hand still (the overlay fills a ring
  // around the palm meanwhile), and let go once no hand has been in view for a moment.
  const engageBox = $<HTMLInputElement>('engage')
  const controlEl = $('control')
  const showControl = () => {
    controlEl.hidden = !engageBox.checked
    controlEl.textContent = kit!.engaged ? 'In control. Take your hands out of view to let go.' : 'Hold an open hand still to take control.'
  }
  const applyEngage = () => {
    kit!.setEngage(engageBox.checked)
    showControl()
  }
  engageBox.addEventListener('change', applyEngage)
  kit.on('engage:start', showControl)
  kit.on('engage:end', showControl)
  applyEngage() // the browser may bring the box back ticked after a reload

  // Throwing physics is an SDK option that is off unless you ask for it; this box flips it at runtime.
  const inertiaBox = $<HTMLInputElement>('inertia')
  inertiaBox.addEventListener('change', () => stage.configure({ inertia: inertiaBox.checked }))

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
    el.dataset.g = name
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
    // Scripted hands working through the three shapes so every interaction fires without a camera,
    // aimed at wherever each shape's home is drawn (it depends on the layout and the framing).
    let t = 0
    const home = new Vector3()
    setInterval(() => {
      const phase = Math.floor(t / 2500) % 5
      const target = items[Math.floor(t / 12500) % 3]!
      const { dx, dy } = aimAt(viewportOf(camera, home.set(target.homeX, target.homeY, 0)))
      const sway = Math.sin(t / 350) * 0.04
      if (phase === 0) source.push(makeFrame(t, makeHand('open', { dx, dy })))
      else if (phase === 1) source.push(makeFrame(t, makeHand('pinch', { dx: dx + sway, dy: dy + sway })))
      else if (phase === 2) source.push(makeFrame(t, makeHand('fist', { dx: dx - 0.02 + sway, dy })))
      else if (phase === 3) {
        const spread = 0.12 + Math.sin(t / 400) * 0.05
        source.push(
          makeFrame(
            t,
            makeHand('pinch', { handedness: 'Left', dx: dx - spread, dy }),
            makeHand('pinch', { handedness: 'Right', dx: dx + spread, dy }),
          ),
        )
      } else source.push(makeFrame(t, makeHand('point')))
      t += 33
    }, 33)
  })
})
