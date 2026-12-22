import { explodePlugin, grabPlugin, rotatePlugin, scalePlugin, type Anchor, type AirHands, type SwipeEvent } from 'airhands'
import { createStage, glow, handOverlay } from 'airhands/three'
import { Box3, Vector3, type Object3D } from 'three'
import { makeFrame, makeHand } from 'airhands/testing'
import { buildReactor } from './sample-reactor'
import { mountRecorder } from './recorder-panel'
import { aimAt, viewportOf } from './framing'
import { $, createWorld, startKit } from './shell'

const { scene, camera, framing, onFrame } = createWorld({ cameraZ: 5 })
const reactor = buildReactor()
reactor.scale.setScalar(2.2)
scene.add(reactor)
framing.fit(1.55, 1.55) // the reactor's 1.41 radius, plus room for its front

// ── what each action does to the scene ───────────────────────────────────────
interface Spin { yaw: number; pitch: number; friction: number } // radians per second; friction slows a flicked spin
const spins = new Map<Object3D, Spin>()
const spinOf = (o: Object3D) => spins.get(o) ?? (spins.set(o, { yaw: 0, pitch: 0, friction: 0 }), spins.get(o)!)
let flash = 0

const Y = new Vector3(0, 1, 0)
const X = new Vector3(1, 0, 0)
const box = new Box3()
const before = new Vector3()
const pivot = new Vector3()
/** Turn an object about its own middle (a part's node origin can be anywhere). Assumes it sits directly in the scene. */
function turn(o: Object3D, yaw: number, pitch: number) {
  o.updateWorldMatrix(true, true)
  box.setFromObject(o).getCenter(before)
  pivot.copy(before)
  o.worldToLocal(pivot)
  o.rotateOnWorldAxis(Y, yaw)
  o.rotateOnWorldAxis(X, pitch)
  o.updateWorldMatrix(true, true)
  o.position.add(before.sub(o.localToWorld(pivot)))
}

onFrame((dt) => {
  for (const [o, spin] of spins) {
    turn(o, spin.yaw * dt, spin.pitch * dt)
    const damp = Math.exp(-spin.friction * dt)
    spin.yaw *= damp
    spin.pitch *= damp
    if (Math.abs(spin.yaw) < 0.05 && Math.abs(spin.pitch) < 0.05) spins.delete(o)
  }
  flash *= 0.92
  glow(reactor, Math.max(flash, hoverGoal))
})

/**
 * The things an action should act on. A swipe goes to EVERYTHING its path crossed, wherever it started:
 * pulled-out parts win over the whole reactor (they are the more specific targets, so crossing both
 * spins only the parts), and a sweep over nothing spins the reactor. Other triggers (a pose, a motion)
 * use what the hand is over.
 */
const targetsOf = (e?: unknown): Object3D[] => {
  if (e && (e as { type?: string }).type === 'swipe') {
    const crossed = stage.pickAlong((e as SwipeEvent).path).map((c) => c.object)
    const parts = crossed.filter((o) => o !== reactor)
    return parts.length > 0 ? parts : [reactor]
  }
  return [stage.hovered ?? reactor]
}

let hoverGoal = 0

const logEl = $('log')
const log = (text: string) => {
  const d = document.createElement('div')
  d.textContent = text
  logEl.prepend(d)
  while (logEl.childElementCount > 20) logEl.lastElementChild?.remove()
}

/** Things a gesture can DO (fire once when it starts). */
const EVENT_ACTIONS: Record<string, { label: string; hint?: string; run: (kit: AirHands, e?: unknown) => void }> = {
  spin: {
    label: 'Spin',
    hint: 'swipe: speed sets the spin',
    run: (_kit, e) => {
      const swipe = e && (e as { type?: string }).type === 'swipe' ? (e as SwipeEvent) : null
      for (const target of targetsOf(e)) {
        const spin = spinOf(target)
        if (!swipe) {
          // A pose or motion has no speed: toggle a steady spin.
          const on = spin.yaw !== 0 || spin.pitch !== 0
          Object.assign(spin, on ? { yaw: 0, pitch: 0 } : { yaw: 1.6, pitch: 0, friction: 0 })
          continue
        }
        // A swipe flicks it: the faster the swipe, the faster it spins, then it coasts to a stop.
        // Swipe the same way again to spin faster, the other way to slow it down.
        const v = Math.min(swipe.speed * 1.6, 24)
        spin.friction = 0.7
        if (swipe.direction === 'left') spin.yaw -= v
        else if (swipe.direction === 'right') spin.yaw += v
        else if (swipe.direction === 'up') spin.pitch -= v
        else spin.pitch += v
        spin.yaw = Math.max(-30, Math.min(30, spin.yaw))
        spin.pitch = Math.max(-30, Math.min(30, spin.pitch))
      }
    },
  },
  flash: { label: 'Flash', run: () => (flash = 1) },
  flip: { label: 'Flip 180°', run: (_kit, e) => targetsOf(e).forEach((o) => turn(o, Math.PI, 0)) },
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
    // On the reactor, just below its middle.
    const { dx, dy } = aimAt(viewportOf(camera, scene.position))
    if (phase === 0) source.push(makeFrame(t, makeHand('open', { dx: dx + 0.005, dy: dy + 0.095 })))
    else if (phase === 1) source.push(makeFrame(t, makeHand('pinch', { dx: dx + 0.005 + sway, dy: dy + 0.095 + sway })))
    else source.push(makeFrame(t, makeHand('fist', { dx: dx + 0.005 + sway, dy: dy + 0.095 })))
    t += 33
  }, 33)
})

const stage = createStage(kit, { camera, minScale: 0.4, maxScale: 3, depth: true })
stage.add(reactor, { explode: true })
handOverlay(kit, scene, { camera, depth: 3 })
stage.on('hover', (e) => (hoverGoal = e.object ? 0.4 : 0))
stage.on('attach', (e) => spins.delete(e.part)) // back inside the model: it moves with it again
stage.on('select', () => (hoverGoal = 1))
stage.on('release', () => (hoverGoal = 0))

const inertiaBox = $<HTMLInputElement>('inertia')
inertiaBox.addEventListener('change', () => stage.configure({ inertia: inertiaBox.checked }))

function reset() {
  stage.stopMotion()
  stage.explodedView(reactor)?.reset()
  reactor.position.set(0, 0, 0)
  reactor.rotation.set(0, 0, 0)
  reactor.scale.setScalar(2.2)
  spins.clear()
}

// ── mapping: action -> gesture ───────────────────────────────────────────────
const MAP_STORE = 'airhands.lab.mapping'
const BUILTINS = ['pinch', 'fist', 'open', 'point']
const saved = (() => {
  try {
    return JSON.parse(localStorage.getItem(MAP_STORE) ?? localStorage.getItem('holokit.lab.mapping') ?? '{}') as Record<string, string>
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
    // A pose fires on `<name>:start`; swipes and motions already carry their full event name (`swipe:left`, `motion:wave`).
    offs.push(
      kit.on((g.includes(':') ? g : `${g}:start`) as 'swipe', (e) => {
        action.run(kit, e)
        log(`${g} → ${action.label}${'speed' in e ? ` (${e.speed.toFixed(1)}/s)` : ''}`)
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
const SWIPES = ['swipe:left', 'swipe:right', 'swipe:up', 'swipe:down']
let momentEvents = [...SWIPES]

function renderMap() {
  const options = (current: string, none: boolean) =>
    [...(none ? ['none', ...momentEvents] : []), ...gestureNames].map((g) => `<option value="${g}" ${g === current ? 'selected' : ''}>${g}</option>`).join('')
  mapEl.innerHTML =
    PRESET_ACTIONS.map((a) => `<div class="what">${a.label}<small>${a.hint}</small></div><select data-id="${a.id}" aria-label="Gesture for ${a.label}">${options(mapping[a.id]!, false)}</select>`).join('') +
    Object.entries(EVENT_ACTIONS).map(([id, a]) => `<div class="what">${a.label}<small>${a.hint ?? 'fires once'}</small></div><select data-id="${id}" aria-label="Gesture for ${a.label}">${options(mapping[id]!, true)}</select>`).join('')
  mapEl.querySelectorAll('select').forEach((sel) =>
    sel.addEventListener('change', () => {
      mapping[sel.dataset.id!] = sel.value
      applyMapping()
    }),
  )
}

mountRecorder(kit, $('recorder'), (templates, motions) => {
  gestureNames = [...BUILTINS, ...templates.map((t) => t.name)]
  momentEvents = [...SWIPES, ...motions.map((m) => `motion:${m.name}`)]
  // A mapping that points at a deleted gesture falls back to its default.
  for (const [id, g] of Object.entries(mapping)) if (g !== 'none' && !gestureNames.includes(g) && !momentEvents.includes(g)) mapping[id] = PRESET_ACTIONS.find((a) => a.id === id)?.gesture ?? 'none'
  renderMap()
  applyMapping()
  for (const el of [...chips.children]) if (!gestureNames.includes(el.textContent!)) el.remove()
  for (const n of gestureNames)
    if (![...chips.children].some((c) => c.textContent === n)) {
      const el = document.createElement('span')
      el.className = 'chip'
      el.dataset.g = n
      el.textContent = n
      chips.append(el)
    }
})

kit.onFrame(() => {
  for (const el of chips.children) el.classList.toggle('on', kit.isActive(el.textContent!))
})
