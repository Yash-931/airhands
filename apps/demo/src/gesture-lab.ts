import { explodePlugin, grabPlugin, rotatePlugin, scalePlugin, type Anchor, type Holokit } from 'holokit'
import { createStage, glow, handOverlay } from 'holokit/three'
import { makeFrame, makeHand } from 'holokit/testing'
import { buildReactor } from './sample-reactor'
import { mountRecorder } from './recorder-panel'
import { $, createWorld, startKit } from './shell'

const { scene, camera, onFrame } = createWorld({ cameraZ: 5 })
const reactor = buildReactor()
reactor.scale.setScalar(2.2)
scene.add(reactor)

// ── what each action does to the scene ───────────────────────────────────────
let spinning = false
let flash = 0
onFrame((dt) => {
  if (spinning) reactor.rotation.y += dt * 1.6
  flash *= 0.92
  glow(reactor, Math.max(flash, hoverGoal))
})
let hoverGoal = 0

const logEl = $('log')
const log = (text: string) => {
  const d = document.createElement('div')
  d.textContent = text
  logEl.prepend(d)
  while (logEl.childElementCount > 20) logEl.lastElementChild?.remove()
}

/** Things a gesture can DO (fire once when it starts). */
const EVENT_ACTIONS: Record<string, { label: string; run: (kit: Holokit) => void }> = {
  spin: { label: 'Toggle spin', run: () => (spinning = !spinning) },
  flash: { label: 'Flash', run: () => (flash = 1) },
  flip: { label: 'Flip 180°', run: () => (reactor.rotation.y += Math.PI) },
  reset: { label: 'Reset', run: () => reset() },
}

/** Built-in interactions the user can re-bind to another gesture. */
const PRESET_ACTIONS = [
  { id: 'grab', label: 'Move', hint: 'one hand, drag', gesture: 'pinch' },
  { id: 'rotate', label: 'Rotate', hint: 'one hand, drag', gesture: 'fist' },
  { id: 'scale', label: 'Scale / roll', hint: 'both hands', gesture: 'pinch' },
  { id: 'explode', label: 'Explode', hint: 'both hands, pull apart', gesture: 'fist' },
] as const

const kit = await startKit(camera, (source) => {
  let t = 0
  setInterval(() => {
    const sway = Math.sin(t / 350) * 0.05
    const phase = Math.floor(t / 2500) % 3
    if (phase === 0) source.push(makeFrame(t, makeHand('open', { dx: 0.07 })))
    else if (phase === 1) source.push(makeFrame(t, makeHand('pinch', { dx: 0.07 + sway, dy: sway })))
    else source.push(makeFrame(t, makeHand('fist', { dx: 0.07 + sway })))
    t += 33
  }, 33)
})

const stage = createStage(kit, { camera, minScale: 0.4, maxScale: 3 })
stage.add(reactor, { explode: true })
handOverlay(kit, scene, { camera, depth: 3 })
stage.on('hover', (e) => (hoverGoal = e.object ? 0.4 : 0))
stage.on('select', () => (hoverGoal = 1))
stage.on('release', () => (hoverGoal = 0))

function reset() {
  stage.explodedView(reactor)?.reset()
  reactor.position.set(0, 0, 0)
  reactor.rotation.set(0, 0, 0)
  reactor.scale.setScalar(2.2)
  spinning = false
}

// ── mapping: action -> gesture ───────────────────────────────────────────────
const MAP_STORE = 'holokit.lab.mapping'
const BUILTINS = ['pinch', 'fist', 'open', 'point']
const saved = (() => {
  try {
    return JSON.parse(localStorage.getItem(MAP_STORE) ?? '{}') as Record<string, string>
  } catch {
    return {}
  }
})()
const mapping: Record<string, string> = {
  ...Object.fromEntries(PRESET_ACTIONS.map((a) => [a.id, a.gesture])),
  ...Object.fromEntries(Object.keys(EVENT_ACTIONS).map((id) => [id, 'none'])),
  ...saved,
}
// Resetting used to be built in ("point"); here it is just another mapping, defaulting to the same pose.
if (!('reset' in saved)) mapping.reset = 'point'

/** `pinch` follows the thumb-index midpoint; other poses have no pinch point, so follow the palm. */
const anchorFor = (gesture: string, preferred: Anchor): Anchor => (gesture === 'pinch' ? preferred : 'palm')

let offs: (() => void)[] = []
function applyMapping() {
  localStorage.setItem(MAP_STORE, JSON.stringify(mapping))
  offs.forEach((off) => off())
  offs = []

  // Re-binding a preset = installing the plugin again with another gesture (same name replaces it).
  const scaleAspect = () => kit.viewAspect()
  kit.use(grabPlugin({ gesture: mapping.grab!, anchor: anchorFor(mapping.grab!, 'pinch') }))
  kit.use(rotatePlugin({ gesture: mapping.rotate!, anchor: 'palm' }))
  kit.use(scalePlugin({ gesture: mapping.scale!, anchor: anchorFor(mapping.scale!, 'pinch'), aspect: scaleAspect }))
  kit.use(explodePlugin({ gesture: mapping.explode!, anchor: 'palm', aspect: scaleAspect }))

  // Event actions: fire once when the gesture starts.
  for (const [id, action] of Object.entries(EVENT_ACTIONS)) {
    const g = mapping[id]
    if (!g || g === 'none') continue
    offs.push(
      kit.on(`${g}:start`, () => {
        action.run(kit)
        log(`${g} → ${action.label}`)
      }),
    )
  }
  warn()
}

// Pairs that are meant to share a pose (one hand vs both hands, or never at the same time).
const COMPATIBLE = new Set(['grab+scale', 'rotate+explode'])
function warn() {
  const used = new Map<string, string[]>()
  for (const id of [...PRESET_ACTIONS.map((a) => a.id), ...Object.keys(EVENT_ACTIONS)]) {
    const g = mapping[id]
    if (g && g !== 'none') used.set(g, [...(used.get(g) ?? []), id])
  }
  const clashes: string[] = []
  for (const [g, ids] of used)
    for (let i = 0; i < ids.length; i++)
      for (let j = i + 1; j < ids.length; j++) if (!COMPATIBLE.has(`${ids[i]}+${ids[j]}`) && !COMPATIBLE.has(`${ids[j]}+${ids[i]}`)) clashes.push(`${g}: ${ids[i]} and ${ids[j]}`)
  $('warn').textContent = clashes.length ? `Both will fire at once (${clashes.join('; ')}). Give them different gestures.` : ''
}

// ── UI ───────────────────────────────────────────────────────────────────────
const mapEl = $('map')
const chips = $('chips')
let gestureNames = [...BUILTINS]

function renderMap() {
  const options = (current: string, none: boolean) =>
    [...(none ? ['none'] : []), ...gestureNames].map((g) => `<option value="${g}" ${g === current ? 'selected' : ''}>${g}</option>`).join('')
  mapEl.innerHTML =
    PRESET_ACTIONS.map((a) => `<div class="what">${a.label}<small>${a.hint}</small></div><select data-id="${a.id}">${options(mapping[a.id]!, false)}</select>`).join('') +
    Object.entries(EVENT_ACTIONS).map(([id, a]) => `<div class="what">${a.label}<small>fires once</small></div><select data-id="${id}">${options(mapping[id]!, true)}</select>`).join('')
  mapEl.querySelectorAll('select').forEach((sel) =>
    sel.addEventListener('change', () => {
      mapping[sel.dataset.id!] = sel.value
      applyMapping()
    }),
  )
}

mountRecorder(kit, $('recorder'), (templates) => {
  gestureNames = [...BUILTINS, ...templates.map((t) => t.name)]
  // A mapping that points at a deleted gesture falls back to its default.
  for (const [id, g] of Object.entries(mapping)) if (g !== 'none' && !gestureNames.includes(g)) mapping[id] = PRESET_ACTIONS.find((a) => a.id === id)?.gesture ?? 'none'
  renderMap()
  applyMapping()
  for (const el of [...chips.children]) if (!gestureNames.includes(el.textContent!)) el.remove()
  for (const n of gestureNames)
    if (![...chips.children].some((c) => c.textContent === n)) {
      const el = document.createElement('span')
      el.className = 'chip'
      el.textContent = n
      chips.append(el)
    }
})

kit.onFrame(() => {
  for (const el of chips.children) el.classList.toggle('on', kit.isActive(el.textContent!))
})
