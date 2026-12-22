import { fromTemplate } from 'airhands'
import { createHologram, createStage, glow, handOverlay } from 'airhands/three'
import { makeFrame, makeHand } from 'airhands/testing'
import { BufferGeometry, Euler, Float32BufferAttribute, Group, LineBasicMaterial, LineLoop, Mesh, MeshBasicMaterial, SphereGeometry, TorusGeometry, Vector3, type Object3D } from 'three'
import { aimAt, viewportOf } from './framing'
import { $, createWorld, savedGestures, startKit } from './shell'

const { scene, camera, onFrame, framing } = createWorld({ cameraZ: 8.5 })
// Saturn's orbit (rings included) stays in view across the screen; up and down, the outer orbits may leave it, as on a wide screen.
framing.fit(4.8, 3.7)
const still = window.matchMedia('(prefers-reduced-motion: reduce)')
const TILT = new Euler(-1.05, 0, 0.1) // look down on the orbits

interface Body {
  name: string
  fact: string
  radius: number
  orbit: number
  /** Orbital period, in seconds at 1x. */
  period: number
  color: number
  ring?: boolean
  object: Group
  angle: number
  glow: number
}

const DATA: Omit<Body, 'object' | 'angle' | 'glow'>[] = [
  { name: 'Mercury', fact: 'Closest to the Sun: a year lasts 88 Earth days.', radius: 0.07, orbit: 0.95, period: 6, color: 0xa8a29e },
  { name: 'Venus', fact: 'Hotter than Mercury, and it spins backwards.', radius: 0.12, orbit: 1.4, period: 10, color: 0xfbbf24 },
  { name: 'Earth', fact: 'The only planet we know has life.', radius: 0.13, orbit: 1.9, period: 14, color: 0x38bdf8 },
  { name: 'Mars', fact: 'Home of Olympus Mons, the tallest volcano known.', radius: 0.1, orbit: 2.4, period: 20, color: 0xf87171 },
  { name: 'Jupiter', fact: 'Its Great Red Spot is a storm older than 150 years.', radius: 0.34, orbit: 3.3, period: 34, color: 0xfb923c },
  { name: 'Saturn', fact: 'Its rings are mostly ice, and thin as a sheet of paper in places.', radius: 0.29, orbit: 4.3, period: 48, color: 0xfde68a, ring: true },
  { name: 'Uranus', fact: 'Tipped on its side: it rolls around the Sun.', radius: 0.2, orbit: 5.1, period: 64, color: 0x67e8f9 },
  { name: 'Neptune', fact: 'Winds here reach 2,000 km/h, the fastest in the solar system.', radius: 0.19, orbit: 5.8, period: 80, color: 0x818cf8 },
]

/** A hologram sphere plus a larger invisible one, so small planets are easy to pinch. */
function makeBody(radius: number, color: number, ring = false): Group {
  const g = new Group()
  g.add(createHologram(new SphereGeometry(radius, 28, 18), { color, edgeAngle: 1 }))
  if (ring) {
    const r = createHologram(new TorusGeometry(radius * 1.7, radius * 0.07, 6, 48).rotateX(Math.PI / 2.4), { color, edgeAngle: 30 })
    g.add(r)
  }
  const hit = new Mesh(new SphereGeometry(Math.max(radius * 1.6, 0.2), 8, 6), new MeshBasicMaterial({ visible: false }))
  g.add(hit)
  return g
}

const sunBody = { name: 'Sun', fact: 'A star holding 99.8% of the solar system’s mass.', object: makeBody(0.55, 0xfacc15), glow: 0 }
scene.add(sunBody.object)

const bodies: Body[] = DATA.map((d, i) => {
  const object = makeBody(d.radius, d.color, d.ring)
  scene.add(object)
  return { ...d, object, angle: (i / DATA.length) * Math.PI * 2, glow: 0 }
})

// Orbit rings, tilted like the view and centered on the sun.
const rings = new Group()
rings.rotation.copy(TILT)
for (const b of bodies) {
  const pts: number[] = []
  for (let k = 0; k < 96; k++) pts.push(Math.cos((k / 96) * Math.PI * 2) * b.orbit, 0, Math.sin((k / 96) * Math.PI * 2) * b.orbit)
  const g = new BufferGeometry()
  g.setAttribute('position', new Float32BufferAttribute(pts, 3))
  rings.add(new LineLoop(g, new LineBasicMaterial({ color: 0x12506a, transparent: true, opacity: 0.55 })))
}
scene.add(rings)

const byObject = new Map<Object3D, { name: string; fact: string }>([[sunBody.object, sunBody], ...bodies.map((b) => [b.object, b] as const)])

// ── state the gestures drive ──────────────────────────────────────────────────
let spread = 0 // 0..1: how far the orbits are opened (two fists apart)
let paused = false
const speed = $<HTMLInputElement>('speed')
const held = new Set<Object3D>()
const goals = new Map<Object3D, number>()
const sunHome = new Vector3()

const orbitPoint = (b: Body, out: Vector3) => {
  const r = b.orbit * (1 + spread * 0.9)
  return out.set(Math.cos(b.angle) * r, 0, Math.sin(b.angle) * r).applyEuler(TILT).add(sunBody.object.position)
}

const tmp = new Vector3()
onFrame((dt) => {
  const k = paused ? 0 : Number(speed.value)
  rings.position.copy(sunBody.object.position)
  rings.scale.setScalar(1 + spread * 0.9)
  for (const b of bodies) {
    b.angle += (dt * k * Math.PI * 2) / b.period
    if (!held.has(b.object)) {
      // Not held: spring back toward the orbit and the original size.
      b.object.position.lerp(orbitPoint(b, tmp), 0.12)
      b.object.scale.lerp(tmp.set(1, 1, 1), 0.1)
      if (!still.matches) b.object.rotation.y += dt * 0.6
    }
    const goal = goals.get(b.object) ?? 0
    b.glow += (goal - b.glow) * 0.2
    glow(b.object, b.glow)
  }
  const sunGoal = goals.get(sunBody.object) ?? 0
  sunBody.glow += (sunGoal - sunBody.glow) * 0.2
  glow(sunBody.object, 0.25 + sunBody.glow)
  if (!held.has(sunBody.object) && !still.matches) sunBody.object.rotation.y += dt * 0.2
})

// ── airhands ───────────────────────────────────────────────────────────────────
const kit = await startKit(camera, (source) => {
  // Scripted hand for camera-less runs: sweeps over the planets near the sun, pinching and dragging them.
  let t = 0
  setInterval(() => {
    const phase = Math.floor(t / 2500) % 3
    const sway = Math.sin(t / 350) * 0.05
    const sun = aimAt(viewportOf(camera, sunHome))
    const dx = sun.dx + 0.035 // just right of and below the sun
    const dy = sun.dy + 0.095
    if (phase === 0) source.push(makeFrame(t, makeHand('open', { dx: dx + sway, dy })))
    else if (phase === 1) source.push(makeFrame(t, makeHand('pinch', { dx: dx + sway, dy: dy + sway })))
    else source.push(makeFrame(t, makeHand('fist', { dx, dy: dy + sway })))
    t += 33
  }, 33)
})

const stage = createStage(kit, { camera, minScale: 0.5, maxScale: 3, pickRadius: 0.025, depth: { minFactor: 0.6, maxFactor: 1.6 } })
stage.add(sunBody.object)
for (const b of bodies) stage.add(b.object)
handOverlay(kit, scene, { camera, depth: 3 })

const tag = $('tag')
const targetEl = $('target')
const factEl = $('fact')
const refresh = () => {
  goals.clear()
  held.clear()
  for (const o of stage.selected) (held.add(o), goals.set(o, 1))
  if (stage.hovered) goals.set(stage.hovered, 0.5)
  const focus = [...stage.selected][0] ?? stage.hovered
  const info = focus && byObject.get(focus)
  targetEl.textContent = info ? `${stage.selected.size ? 'holding' : 'over'} ${info.name}` : 'hover a planet'
  factEl.textContent = info?.fact ?? ''
  tag.hidden = !info
  if (info) tag.textContent = info.name
}
stage.on('hover', refresh)
stage.on('select', refresh)
stage.on('release', refresh)

// The label follows whatever is hovered or held.
onFrame(() => {
  const focus = [...stage.selected][0] ?? stage.hovered
  if (!focus) return
  const p = focus.getWorldPosition(new Vector3()).project(camera)
  tag.style.left = `${((p.x + 1) / 2) * window.innerWidth}px`
  tag.style.top = `${((1 - p.y) / 2) * window.innerHeight}px`
})

// Two fists apart: the orbits open up. Nothing in the SDK knows about planets, this is just the event.
let spreadBase = 0
kit.on('explode:start', () => (spreadBase = spread))
kit.on('explode:update', (e) => (spread = Math.min(1, Math.max(0, spreadBase + e.amount))))

kit.on('point:start', () => {
  spread = 0
  sunBody.object.position.copy(sunHome)
  sunBody.object.scale.setScalar(1)
  for (const b of bodies) b.object.scale.setScalar(1)
})

// A gesture you recorded and named "pause" toggles time: new functionality with no preset involved.
const pause = savedGestures().find((t) => t.name === 'pause')
if (pause) {
  kit.gesture('pause', fromTemplate(pause), { minHoldMs: 150 })
  kit.on('pause:start', () => (paused = !paused))
  $('paused').textContent = 'Your recorded "pause" gesture is active.'
}
// Swipe with an open hand: right speeds time up, left slows it down.
const nudge = (by: number) => (speed.value = String(Math.min(8, Math.max(0, Number(speed.value) + by))))
kit.on('swipe:right', () => nudge(1))
kit.on('swipe:left', () => nudge(-1))
const speedVal = $('speedVal')
const showSpeed = () => (speedVal.textContent = paused ? 'paused' : `${Number(speed.value).toFixed(1)}×`)
speed.addEventListener('input', showSpeed)
onFrame(showSpeed)
