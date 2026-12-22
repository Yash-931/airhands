import { BUILTIN_GESTURES, CameraSource, HAND_BONES, AirHands, StrokeTracker, handSize, palmCenter, type Frame, type Hand, type Handedness, type InputSource, type Stroke } from 'airhands'
import { MockSource, makeFrame, makeHand, type Pose } from 'airhands/testing'

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const video = $<HTMLVideoElement>('video')
const canvas = $<HTMLCanvasElement>('overlay')
const ctx = canvas.getContext('2d')!
const banner = $('banner')

type Side = 'Right' | 'Left' | 'Both'
interface Scenario {
  id: string
  title: string
  instruction: string
  kind: 'pose' | 'swipe'
  gesture?: 'open' | 'fist' | 'pinch' | 'point'
  hands: Side
  seconds: number
  direction?: 'left' | 'right' | 'up' | 'down'
  count?: number
}

const POSES: { gesture: NonNullable<Scenario['gesture']>; label: string }[] = [
  { gesture: 'open', label: 'open palm' },
  { gesture: 'fist', label: 'fist' },
  { gesture: 'pinch', label: 'pinch (thumb + index)' },
  { gesture: 'point', label: 'pointing finger' },
]
const SCENARIOS: Scenario[] = [
  ...(['Right', 'Left'] as const).flatMap((hands) =>
    POSES.map((p): Scenario => ({ id: `${hands[0]}-${p.gesture}`, title: `${hands} ${p.gesture}`, instruction: `${hands} hand: hold ${p.label}, steady, facing the camera`, kind: 'pose', gesture: p.gesture, hands, seconds: 7 })),
  ),
  ...POSES.filter((p) => p.gesture !== 'point').map((p): Scenario => ({ id: `B-${p.gesture}`, title: `Both ${p.gesture}`, instruction: `Both hands: hold ${p.label} together`, kind: 'pose', gesture: p.gesture, hands: 'Both', seconds: 7 })),
  ...(['right', 'left', 'up', 'down'] as const).map((d): Scenario => ({ id: `swipe-${d}`, title: `Swipe ${d} ×5`, instruction: `Open hand: swipe ${d} five times, pausing in between`, kind: 'swipe', hands: 'Both', seconds: 12, direction: d, count: 5 })),
]

const CONDITIONS = ['dim light', 'bright light', 'backlit', 'glasses', 'far (arm out)', 'close', 'moving background', 'second person', 'other camera', 'gloves/rings']
const active = new Set<string>()
const tagsEl = $('tags')
for (const c of CONDITIONS) {
  // A toggle button (not a span), so the keyboard reaches it and screen readers say whether it is on.
  const el = document.createElement('button')
  el.type = 'button'
  el.className = 'tag'
  el.textContent = c
  el.setAttribute('aria-pressed', 'false')
  el.addEventListener('click', () => {
    const on = !active.has(c)
    if (on) active.add(c)
    else active.delete(c)
    el.classList.toggle('on', on)
    el.setAttribute('aria-pressed', String(on))
  })
  tagsEl.append(el)
}

// ── drawing ───────────────────────────────────────────────────────────────────
function resizeCanvas() {
  const r = canvas.getBoundingClientRect()
  canvas.width = Math.round(r.width)
  canvas.height = Math.round(r.height)
}
window.addEventListener('resize', resizeCanvas)
function draw(frame: Frame) {
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  const vw = video.videoWidth || 640
  const vh = video.videoHeight || 480
  const s = Math.max(canvas.width / vw, canvas.height / vh)
  const ox = (canvas.width - vw * s) / 2
  const oy = (canvas.height - vh * s) / 2
  for (const hand of frame.hands) {
    const pts = hand.landmarks.map((p) => ({ x: ox + p.x * vw * s, y: oy + p.y * vh * s }))
    ctx.strokeStyle = hand.handedness === 'Left' ? '#22d3ee' : '#a78bfa'
    ctx.lineWidth = 2
    ctx.beginPath()
    for (const [a, b] of HAND_BONES) (ctx.moveTo(pts[a]!.x, pts[a]!.y), ctx.lineTo(pts[b]!.x, pts[b]!.y))
    ctx.stroke()
  }
}

// ── measurement ───────────────────────────────────────────────────────────────
const median = (xs: number[]) => (xs.length === 0 ? 0 : [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!)
const round = (x: number, d = 3) => Math.round(x * 10 ** d) / 10 ** d

interface Probe {
  frames: Frame[] // smoothed, image space
  active: Set<string>[] // per frame: which `gesture/hand` pairs the engine had active (so a pose held from before the run still counts)
  raw: Frame[] // as the camera reported them (before stabilizing/smoothing)
  events: { t: number; name: string; extra?: unknown }[]
}

function analyze(sc: Scenario, probe: Probe, kitClassify: Record<string, (h: Hand) => number>, seconds: number) {
  const expected: Handedness[] = sc.hands === 'Both' ? ['Left', 'Right'] : [sc.hands]
  const { frames, raw, events } = probe
  const n = frames.length

  // Camera-side health, independent of our processing.
  const rawFlips = (() => {
    let flips = 0
    let dupes = 0
    let prev: Frame | null = null
    for (const f of raw) {
      if (f.hands.length === 2 && f.hands[0]!.handedness === f.hands[1]!.handedness) dupes++
      if (prev && f.hands.length === 1 && prev.hands.length === 1 && f.timestamp - prev.timestamp < 300) {
        const a = prev.hands[0]!
        const b = f.hands[0]!
        if (a.handedness !== b.handedness && Math.hypot(a.landmarks[0]!.x - b.landmarks[0]!.x, a.landmarks[0]!.y - b.landmarks[0]!.y) < 0.2) flips++
      }
      prev = f
    }
    return { flips, dupes }
  })()
  const jitter = (() => {
    const d: number[] = []
    for (let i = 1; i < raw.length; i++) {
      const a = raw[i - 1]!.hands[0]
      const b = raw[i]!.hands[0]
      if (a && b && a.handedness === b.handedness) d.push(Math.hypot(palmCenter(a).x - palmCenter(b).x, palmCenter(a).y - palmCenter(b).y) / Math.max(handSize(a), 1e-6))
    }
    return median(d)
  })()
  const scores = raw.flatMap((f) => f.hands.map((h) => h.score))
  const base = {
    id: sc.id,
    title: sc.title,
    seconds,
    frames: n,
    fps: round(n / seconds, 1),
    score: { mean: round(scores.reduce((a, b) => a + b, 0) / Math.max(scores.length, 1)), min: round(Math.min(...scores, 1)) },
    rawLabelFlips: rawFlips.flips,
    rawDuplicateLabelFrames: rawFlips.dupes,
    rawJitterPerFrame: round(jitter, 4), // median palm movement between frames, in hand sizes (steady hand: lower is better)
  }

  if (sc.kind === 'swipe') {
    const swipes = events.filter((e) => e.name.startsWith('swipe:'))
    const right = swipes.filter((e) => e.name === `swipe:${sc.direction}`)
    const strokes = events.filter((e) => e.name === 'stroke').map((e) => e.extra as { length: number; peak: number; direction: string; ms: number })
    const wrong = swipes.length - right.length
    const hits = right.length
    const ok = hits >= (sc.count ?? 5) - 1 && wrong === 0
    return {
      ...base,
      kind: 'swipe',
      expected: sc.count,
      hits,
      wrongDirection: wrong,
      extraFires: Math.max(0, hits - (sc.count ?? 0)),
      swipeSpeeds: right.map((e) => round((e.extra as { speed: number }).speed, 2)),
      // Every burst of movement we saw, fired or not: use this to see why one did not fire (too slow? too short?).
      movements: strokes.map((s) => ({ ...s, length: round(s.length, 2), peak: round(s.peak, 2) })),
      verdict: ok ? 'pass' : 'fail',
      note: ok ? '' : `${hits}/${sc.count} fired${wrong ? `, ${wrong} wrong direction` : ''}`,
    }
  }

  const g = sc.gesture!
  let present = 0
  let activeFrames = 0
  const values: number[] = []
  const others = new Map<string, number>()
  const gaps: number[] = []
  const dropouts: Record<string, number> = {}
  for (const h of expected) {
    let wasThere = false
    let gapStart = 0
    dropouts[h] = 0
    for (const f of frames) {
      const hand = f.hands.find((x) => x.handedness === h)
      if (hand) {
        if (!wasThere && gapStart) gaps.push(f.timestamp - gapStart)
        wasThere = true
        present++
        values.push(kitClassify[g]!(hand))
      } else if (wasThere) {
        dropouts[h]!++
        wasThere = false
        gapStart = f.timestamp
      }
    }
  }
  const isOn = (i: number, h: Handedness, name: string) => probe.active[i]!.has(`${name}/${h}`)
  for (const h of expected) frames.forEach((f, i) => f.hands.some((x) => x.handedness === h) && isOn(i, h, g) && activeFrames++)
  for (const d of BUILTIN_GESTURES) {
    if (d.name === g) continue
    let c = 0
    for (const h of expected) frames.forEach((f, i) => f.hands.some((x) => x.handedness === h) && isOn(i, h, d.name) && c++)
    others.set(d.name, round(c / Math.max(present, 1)))
  }
  const starts = events.filter((e) => e.name === `${g}:start`).length
  const ends = events.filter((e) => e.name === `${g}:end`).length
  const wrongHandFrames = frames.filter((f) => f.hands.some((x) => !expected.includes(x.handedness))).length
  const presentRatio = present / Math.max(n * expected.length, 1)
  const activeRatio = activeFrames / Math.max(present, 1)
  const falsePositive = Math.max(0, ...others.values())
  const pass = presentRatio > 0.9 && activeRatio > 0.9 && ends === 0 && falsePositive < 0.05 && wrongHandFrames / Math.max(n, 1) < 0.05
  return {
    ...base,
    kind: 'pose',
    gesture: g,
    hands: sc.hands,
    handPresent: round(presentRatio),
    activeWhenPresent: round(activeRatio),
    classifierMean: round(values.reduce((a, b) => a + b, 0) / Math.max(values.length, 1)),
    classifierMin: round(Math.min(...values, 1)),
    starts,
    endsDuringRun: ends, // should be 0: any end while you held the pose is a flicker
    dropouts, // times the hand disappeared
    longestGapMs: Math.round(Math.max(0, ...gaps)),
    otherGesturesActive: Object.fromEntries(others), // false positives: fraction of frames
    wrongHandFrames,
    verdict: pass ? 'pass' : 'fail',
    note: [
      presentRatio <= 0.9 && `hand missing ${Math.round((1 - presentRatio) * 100)}% of the time`,
      activeRatio <= 0.9 && `${g} only active ${Math.round(activeRatio * 100)}% of the time`,
      ends > 0 && `${ends} flicker(s)`,
      falsePositive >= 0.05 && `another gesture fired (${[...others].filter(([, v]) => v >= 0.05).map(([k, v]) => `${k} ${Math.round(v * 100)}%`).join(', ')})`,
      wrongHandFrames / Math.max(n, 1) >= 0.05 && 'a hand with the wrong label appeared',
    ]
      .filter(Boolean)
      .join('; '),
  }
}

// ── app ──────────────────────────────────────────────────────────────────────
type Result = ReturnType<typeof analyze> & { conditions: string[]; notes: string; at: string }
const results: Result[] = []
let kit: AirHands | null = null
let running = false
let currentProbe: Probe | null = null
let cameraLabel = ''
let size = ''
const classify = Object.fromEntries(BUILTIN_GESTURES.map((d) => [d.name, d.classify]))

function renderResults() {
  const el = $('results')
  if (results.length === 0) return void (el.innerHTML = '<div class="help">No runs yet.</div>')
  el.innerHTML = results
    .map((r) => {
      const cls = r.verdict === 'pass' ? 'ok' : 'bad'
      const detail =
        r.kind === 'swipe'
          ? `fired <b>${(r as { hits: number }).hits}/${(r as { expected: number }).expected}</b> · wrong direction <b>${(r as { wrongDirection: number }).wrongDirection}</b> · speeds ${JSON.stringify((r as { swipeSpeeds: number[] }).swipeSpeeds)}`
          : `present <b>${(r as { handPresent: number }).handPresent}</b> · active <b>${(r as { activeWhenPresent: number }).activeWhenPresent}</b> · flickers <b>${(r as { endsDuringRun: number }).endsDuringRun}</b> · classifier mean <b>${(r as { classifierMean: number }).classifierMean}</b>`
      return `<div class="run"><h3>${r.title}<span class="${cls}">${r.verdict}</span></h3><div class="kv">${detail}</div><div class="kv">fps <b>${r.fps}</b> · score <b>${r.score.mean}</b> · raw label flips <b>${r.rawLabelFlips}</b> · jitter <b>${r.rawJitterPerFrame}</b>${r.conditions.length ? ` · <span class="warn">${r.conditions.join(', ')}</span>` : ''}</div>${r.note ? `<div class="${cls}">${r.note}</div>` : ''}</div>`
    })
    .reverse()
    .join('')
}

function renderScenarios() {
  const el = $('scenarios')
  el.innerHTML = ''
  for (const sc of SCENARIOS) {
    const b = document.createElement('button')
    b.textContent = sc.title
    const last = [...results].reverse().find((r) => r.id === sc.id)
    if (last) b.classList.add(last.verdict === 'pass' ? 'done' : 'fail')
    b.disabled = !kit || running
    b.addEventListener('click', () => void run(sc))
    el.append(b)
  }
}

async function run(sc: Scenario) {
  if (!kit || running) return
  running = true
  renderScenarios()
  for (let n = 3; n > 0; n--) {
    banner.innerHTML = `${sc.instruction}<small>starting in ${n}…</small>`
    await new Promise((r) => setTimeout(r, 1000))
  }
  const probe: Probe = { frames: [], active: [], raw: [], events: [] }
  currentProbe = probe
  const strokes = new StrokeTracker((s: Stroke, key: string) => {
    let peak = 0
    for (let i = 1; i < s.points.length; i++) peak = Math.max(peak, (Math.hypot(s.points[i]!.x - s.points[i - 1]!.x, s.points[i]!.y - s.points[i - 1]!.y) / (s.points[i]!.t - s.points[i - 1]!.t)) * 1000)
    const dx = s.points.at(-1)!.x - s.points[0]!.x
    const dy = s.points.at(-1)!.y - s.points[0]!.y
    probe.events.push({ t: s.points.at(-1)!.t, name: 'stroke', extra: { hand: key, length: s.length, peak, ms: Math.round(s.duration), direction: Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : dy > 0 ? 'down' : 'up' } })
  })
  const off = [
    kit.onImageFrame((f) => {
      probe.frames.push(f)
      probe.active.push(new Set(BUILTIN_GESTURES.flatMap((d) => (['Left', 'Right'] as const).filter((h) => kit!.isActive(d.name, h)).map((h) => `${d.name}/${h}`))))
      const present = new Set<string>()
      for (const h of f.hands) {
        present.add(h.handedness)
        const c = palmCenter(h)
        strokes.feed(h.handedness, c.x * (f.size ? f.size.width / f.size.height : 4 / 3), c.y, f.timestamp)
      }
      for (const k of strokes.keys()) if (!present.has(k)) strokes.lost(k)
    }),
    kit.on('*', (e) => {
      if ('gesture' in e) probe.events.push({ t: e.timestamp, name: `${e.gesture}:${e.phase}`, extra: { hand: e.handedness } })
      else if ('direction' in e) probe.events.push({ t: e.timestamp, name: `swipe:${e.direction}`, extra: { speed: e.speed, hand: e.handedness } })
    }),
  ]
  const started = performance.now()
  const tick = setInterval(() => (banner.innerHTML = `${sc.instruction}<small>${Math.max(0, sc.seconds - (performance.now() - started) / 1000).toFixed(0)} s left</small>`), 250)
  await new Promise((r) => setTimeout(r, sc.seconds * 1000))
  clearInterval(tick)
  off.forEach((o) => o())
  currentProbe = null
  const seconds = (performance.now() - started) / 1000
  const out = analyze(sc, probe, classify, seconds)
  results.push({ ...out, conditions: [...active], notes: $<HTMLInputElement>('notes').value, at: new Date().toISOString() } as Result)
  banner.innerHTML = `${sc.title}: <span class="${out.verdict === 'pass' ? 'ok' : 'bad'}">${out.verdict}</span><small>${out.note || 'clean run'}</small>`
  running = false
  renderResults()
  renderScenarios()
}

$('copy').addEventListener('click', async () => {
  const report = {
    airhands: 'hardening report v1',
    environment: { userAgent: navigator.userAgent, camera: cameraLabel, image: size, devicePixelRatio: window.devicePixelRatio, screen: `${screen.width}x${screen.height}`, time: new Date().toISOString() },
    runs: results,
  }
  await navigator.clipboard.writeText(JSON.stringify(report, null, 1))
  $('copy').textContent = 'Copied!'
  setTimeout(() => ($('copy').textContent = 'Copy report'), 1500)
})
$('clear').addEventListener('click', () => {
  results.length = 0
  renderResults()
  renderScenarios()
})

async function start(source?: InputSource) {
  $<HTMLButtonElement>('startCam').disabled = true
  $<HTMLButtonElement>('startMock').disabled = true
  $('status').textContent = 'Starting…'
  try {
    const camera = source ?? new CameraSource({ video, width: 1280, height: 720 })
    // The camera's own frames are tapped too, to measure what the tracker reports before we clean it up.
    camera.onFrame((f) => currentProbe?.raw.push(f))
    kit = await AirHands.start({ source: camera })
  } catch (err) {
    $('status').classList.add('err')
    $('status').textContent = `Could not start: ${err instanceof Error ? err.message : String(err)}`
    $<HTMLButtonElement>('startCam').disabled = false
    $<HTMLButtonElement>('startMock').disabled = false
    return
  }
  $('start').hidden = true
  resizeCanvas()
  banner.textContent = 'Pick a scenario to run' // beside the view on wide screens, below it on phones
  if (!source) {
    const track = (video.srcObject as MediaStream | null)?.getVideoTracks()[0]
    cameraLabel = track?.label ?? ''
    const s = track?.getSettings()
    size = s ? `${s.width}x${s.height} @ ${Math.round(s.frameRate ?? 0)}fps` : `${video.videoWidth}x${video.videoHeight}`
  } else {
    cameraLabel = 'synthetic'
    size = 'synthetic'
  }
  $('env').innerHTML = `camera <b>${cameraLabel || 'unknown'}</b> · ${size}`
  renderScenarios()
  let last = 0
  let fps = 0
  kit.onImageFrame((f) => {
    const now = performance.now()
    if (last) fps = fps * 0.9 + (1000 / (now - last)) * 0.1
    last = now
    draw(f)
    $('live').textContent = `${fps.toFixed(0)} fps · hands: ${f.hands.map((h) => `${h.handedness} (${h.score.toFixed(2)})`).join(', ') || 'none'} · active: ${BUILTIN_GESTURES.flatMap((d) => (['Left', 'Right'] as const).filter((h) => kit!.isActive(d.name, h)).map((h) => `${d.name}/${h[0]}`)).join(' ') || '–'}`
  })
}

$('startCam').addEventListener('click', () => void start())
$('startMock').addEventListener('click', () => {
  const source = new MockSource()
  void start(source).then(() => {
    const poses: Pose[] = ['open', 'fist', 'pinch', 'point']
    let t = 0
    setInterval(() => {
      source.push(makeFrame(t, makeHand(poses[Math.floor(t / 4000) % 4]!, { handedness: 'Right', dx: Math.sin(t / 500) * 0.01 })))
      t += 33
    }, 33)
  })
})
if (new URLSearchParams(location.search).has('mock')) $('startMock').click()
const auto = new URLSearchParams(location.search).get('run')
if (auto) void new Promise((r) => setTimeout(r, 600)).then(() => run(SCENARIOS.find((s) => s.id === auto)!))
