import { createStage, glow, handOverlay, loadModel, type ExplodeViewOptions, type LoadedModel } from 'airhands/three'
import { makeFrame, makeHand } from 'airhands/testing'
import { Box3, GridHelper, type Object3D } from 'three'
import { buildReactor } from './sample-reactor'
import { aimAt, viewportOf } from './framing'
import { $, createWorld, startKit } from './shell'

const { renderer, scene, camera, quality, framing, onFrame } = createWorld({ cameraZ: 5 })
const grid = new GridHelper(24, 48, 0x12506a, 0x0a2233)
grid.position.y = -2.4
scene.add(grid)

let current: { object: Object3D; dispose: () => void; name: string } | null = null
let goal = 0
let shown = 0

const info = $('info')
const amount = $<HTMLInputElement>('amount')
const mode = $<HTMLSelectElement>('mode')
const depth = $<HTMLInputElement>('depth')
const names = $<HTMLInputElement>('names')

onFrame(() => {
  if (current) {
    shown += (goal - shown) * 0.2
    glow(current.object, shown)
  }
})

// Live numbers, since big models are mostly a rendering-cost question.
const perfEl = $('perf')
let frames = 0
let since = performance.now()
onFrame(() => {
  frames++
  const now = performance.now()
  if (now - since < 500) return
  const { calls, triangles } = renderer.info.render
  perfEl.textContent = `${((frames * 1000) / (now - since)).toFixed(0)} fps · ${calls} draw calls · ${(triangles / 1000).toFixed(0)}k tris · pixel ratio ${quality.ratio}`
  frames = 0
  since = now
})

const kit = await startKit(camera, (source) => {
  let t = 0
  setInterval(() => {
    const sway = Math.sin(t / 350) * 0.05
    const phase = Math.floor(t / 3000) % 3
    // On the model, just below its middle.
    const { dx, dy } = aimAt(viewportOf(camera, scene.position))
    if (phase === 0) source.push(makeFrame(t, makeHand('open', { dx: dx + 0.005, dy: dy + 0.095 })))
    else if (phase === 1) source.push(makeFrame(t, makeHand('pinch', { dx: dx + 0.005 + sway, dy: dy + 0.095 + sway })))
    else source.push(makeFrame(t, makeHand('fist', { dx: dx + 0.005 + sway, dy: dy + 0.095 })))
    t += 33
  }, 33)
})

const stage = createStage(kit, { camera, minScale: 0.2, maxScale: 6, boundsAbove: 60_000, depth: true })
handOverlay(kit, scene, { camera, depth: 3 })
stage.on('hover', (e) => (goal = e.object === current?.object ? 0.4 : 0))
stage.on('select', () => (goal = 1))
stage.on('release', () => (goal = 0))

/** The explode options the panel currently describes. */
function partsOptions(): ExplodeViewOptions {
  if (mode.value === 'depth') return { depth: Number(depth.value) }
  if (mode.value === 'names') {
    const list = names.value.split(',').map((n) => n.trim()).filter(Boolean)
    return list.length > 0 ? { names: list } : {}
  }
  return {}
}

function applyParts() {
  if (!current) return
  const { object } = current
  stage.remove(object) // also puts any pulled-out parts back
  stage.add(object, { explode: partsOptions() })
  const view = stage.explodedView(object)
  $('depthRow').hidden = mode.value !== 'depth'
  $('namesRow').hidden = mode.value !== 'names'
  $('depthVal').textContent = depth.value
  $('partCount').textContent = view ? `${view.parts.length} parts` : 'fewer than 2 parts: nothing to explode with these settings'
  $('parts').textContent = view ? view.parts.map((p, i) => p.name || `part ${i + 1}`).join(' · ') : ''
  amount.disabled = !view
  amount.value = String(view?.amount ?? 0)
}

function setModel(object: Object3D, dispose: () => void, name: string, details: string) {
  if (current) {
    scene.remove(current.object)
    stage.remove(current.object)
    current.dispose()
  }
  object.position.set(0, 0, 0)
  scene.add(object)
  // Keep the whole model in view (10% spare for its front, which is nearer the camera than its middle).
  const box = new Box3().setFromObject(object)
  framing.fit(Math.max(-box.min.x, box.max.x) * 1.1, Math.max(-box.min.y, box.max.y) * 1.1)
  current = { object, dispose, name }
  info.textContent = `${name}: ${details}`
  applyParts()
}

async function load(file: File) {
  info.textContent = `Loading ${file.name}…`
  try {
    const model: LoadedModel = await loadModel(file, { look: $<HTMLInputElement>('look').checked ? 'hologram' : 'original', color: 0x22d3ee })
    setModel(model.object, model.dispose, file.name, `${model.stats.triangles.toLocaleString()} triangles`)
  } catch (err) {
    info.textContent = `Could not load ${file.name}: ${err instanceof Error ? err.message : String(err)}`
  }
}

window.addEventListener('dragover', (e) => e.preventDefault())
window.addEventListener('drop', (e) => {
  e.preventDefault()
  const file = [...(e.dataTransfer?.files ?? [])].find((f) => /\.(glb|gltf)$/i.test(f.name))
  if (file) void load(file)
})
const fileInput = $<HTMLInputElement>('file')
$('pick').addEventListener('click', () => fileInput.click())
fileInput.addEventListener('change', () => fileInput.files?.[0] && void load(fileInput.files[0]))
$('sample').addEventListener('click', () => {
  const reactor = buildReactor()
  reactor.scale.setScalar(2)
  setModel(reactor, () => {}, 'sample reactor', '12 parts')
})

for (const el of [mode, depth, names]) el.addEventListener('input', applyParts)
amount.addEventListener('input', () => {
  const view = current && stage.explodedView(current.object)
  if (view) view.amount = Number(amount.value)
})
// Keep the slider in step when two fists drive the explosion.
onFrame(() => {
  const view = current && stage.explodedView(current.object)
  if (!view || document.activeElement === amount) return
  amount.value = String(view.amount)
  $('amountVal').textContent = `${Math.round(view.amount * 100)}%`
})

kit.on('point:start', () => {
  stage.stopMotion()
  if (!current) return
  stage.explodedView(current.object)?.reset()
  current.object.position.set(0, 0, 0)
  current.object.rotation.set(0, 0, 0)
  current.object.scale.setScalar(1)
})

const inertiaBox = $<HTMLInputElement>('inertia')
inertiaBox.addEventListener('change', () => stage.configure({ inertia: inertiaBox.checked }))

$('sample').click()
// ?explode=0.8 opens with the sample already taken apart (handy for screenshots and links).
const openAmount = Number(new URLSearchParams(location.search).get('explode'))
const opened = current as { object: Object3D } | null // set by the click above (TypeScript cannot see that)
if (openAmount > 0 && opened) {
  const view = stage.explodedView(opened.object)
  if (view) view.amount = openAmount
}
