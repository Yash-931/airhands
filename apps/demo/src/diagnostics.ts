import { BUILTIN_GESTURES, Holokit, LM, buildTemplate, fromTemplate, templateSeparation, type Frame, type GestureDefinition, type InputSource, type PoseTemplate } from 'holokit'
import { MockSource, makeFrame, makeHand, type Pose } from 'holokit/testing'

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const video = $<HTMLVideoElement>('video')
const canvas = $<HTMLCanvasElement>('overlay')
const ctx = canvas.getContext('2d')!
const handsEl = $('hands')
const logEl = $('log')
const statusEl = $('status')
const fpsEl = $('fps')

// MediaPipe's hand skeleton, as pairs of landmark indices.
const BONES: [number, number][] = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [0, 17], [17, 18], [18, 19], [19, 20],
]
const TIPS: number[] = [LM.THUMB_TIP, LM.INDEX_TIP, LM.MIDDLE_TIP, LM.RING_TIP, LM.PINKY_TIP]

let kit: Holokit | null = null
const defs: GestureDefinition[] = BUILTIN_GESTURES.map((d) => ({ ...d, enter: d.enter ?? 0.7, exit: d.exit ?? 0.45 }))
let lastFrameAt = 0
let fps = 0

function resizeCanvas() {
  const r = canvas.getBoundingClientRect()
  const dpr = window.devicePixelRatio || 1
  canvas.width = Math.round(r.width * dpr)
  canvas.height = Math.round(r.height * dpr)
}
window.addEventListener('resize', resizeCanvas)

/** Landmarks are normalized to the video; map them through the same cover-crop the <video> uses. */
function toCanvas(x: number, y: number, vw: number, vh: number) {
  const cw = canvas.width
  const ch = canvas.height
  const scale = Math.max(cw / vw, ch / vh)
  const ox = (cw - vw * scale) / 2
  const oy = (ch - vh * scale) / 2
  return { x: ox + x * vw * scale, y: oy + y * vh * scale }
}

function drawFrame(frame: Frame) {
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  const vw = video.videoWidth || 640
  const vh = video.videoHeight || 480
  for (const hand of frame.hands) {
    const pts = hand.landmarks.map((p) => toCanvas(p.x, p.y, vw, vh))
    const color = hand.handedness === 'Left' ? '#22d3ee' : '#a78bfa'
    ctx.strokeStyle = color
    ctx.lineWidth = 2 * (window.devicePixelRatio || 1)
    ctx.shadowColor = color
    ctx.shadowBlur = 8
    ctx.beginPath()
    for (const [a, b] of BONES) {
      ctx.moveTo(pts[a]!.x, pts[a]!.y)
      ctx.lineTo(pts[b]!.x, pts[b]!.y)
    }
    ctx.stroke()
    ctx.fillStyle = '#fff'
    for (const i of TIPS) {
      ctx.beginPath()
      ctx.arc(pts[i]!.x, pts[i]!.y, 4 * (window.devicePixelRatio || 1), 0, Math.PI * 2)
      ctx.fill()
    }
  }
  ctx.shadowBlur = 0
}

function renderBars(frame: Frame) {
  if (frame.hands.length === 0) {
    handsEl.innerHTML = '<div class="empty">No hands detected</div>'
    return
  }
  handsEl.innerHTML = frame.hands
    .map((hand) => {
      const rows = defs
        .map((d) => {
          const v = d.classify(hand)
          const on = kit?.isActive(d.name, hand.handedness)
          return `<div class="row ${on ? 'on' : ''}"><span class="name">${d.name}</span>
            <div class="bar"><i style="width:${(v * 100).toFixed(0)}%"></i><b style="left:${(d.enter! * 100).toFixed(0)}%"></b><b style="left:${(d.exit! * 100).toFixed(0)}%"></b></div>
            <span class="num">${v.toFixed(2)}</span></div>`
        })
        .join('')
      return `<div class="hand"><div class="hand-title">${hand.handedness} hand</div>${rows}</div>`
    })
    .join('')
}

function log(text: string, cls = '') {
  const d = document.createElement('div')
  d.className = cls
  d.textContent = `${(performance.now() / 1000).toFixed(1).padStart(6)}s  ${text}`
  logEl.prepend(d)
  while (logEl.childElementCount > 80) logEl.lastElementChild?.remove()
}

/** A CSS 3D cube driven by the built-in grab / rotate / scale interactions. */
function wireObject(k: Holokit) {
  const obj = $('obj')
  const stage = obj.closest('.stage') as HTMLElement
  const initial = { x: 0, y: 0, yaw: -0.5, pitch: 0.4, roll: 0, scale: 1 }
  const s = { ...initial }
  let scaleBase = 1
  let rollBase = 0

  const render = () => {
    obj.style.transform =
      `translate(${s.x}px, ${s.y}px) scale(${s.scale}) rotateX(${s.pitch}rad) rotateY(${s.yaw}rad) rotateZ(${s.roll}rad)`
  }
  render()

  const w = () => stage.clientWidth
  const h = () => stage.clientHeight
  k.on('grab:update', (e) => {
    s.x += e.delta.x * w()
    s.y += e.delta.y * h()
    render()
  })
  k.on('rotate:update', (e) => {
    // Pointing the hand right spins the cube right; moving down tips it toward you.
    s.yaw += e.delta.yaw
    s.pitch -= e.delta.pitch
    render()
  })
  k.on('scale:start', () => {
    scaleBase = s.scale
    rollBase = s.roll
  })
  k.on('scale:update', (e) => {
    s.scale = Math.min(4, Math.max(0.25, scaleBase * e.scale))
    s.roll = rollBase + e.rotation
    s.x += e.centerDelta.x * w()
    s.y += e.centerDelta.y * h()
    render()
  })
  k.on('point:start', () => {
    Object.assign(s, initial)
    render()
  })
}

// ── custom gestures: record by example ──────────────────────────────────────────
const STORE = 'holokit.diagnostics.gestures'
const templates = new Map<string, PoseTemplate>()
let selected: string | null = null
let negatives: number[][] = []

function saveTemplates() {
  localStorage.setItem(STORE, JSON.stringify([...templates.values()]))
}

function install(k: Holokit, t: PoseTemplate) {
  templates.set(t.name, t)
  const classify = fromTemplate(t)
  k.gesture(t.name, classify, { minHoldMs: 80 })
  const i = defs.findIndex((d) => d.name === t.name)
  const def = { name: t.name, classify, enter: 0.7, exit: 0.45, minHoldMs: 80 }
  if (i >= 0) defs[i] = def
  else defs.push(def)
  saveTemplates()
  renderList(k)
}

function renderList(k: Holokit) {
  $('glist').innerHTML = [...templates.keys()]
    .map((n) => `<div class="grow ${n === selected ? 'sel' : ''}" data-n="${n}"><span class="nm">${n}</span><span class="num">${templates.get(n)!.samples.length} poses</span><button data-del="${n}">×</button></div>`)
    .join('')
  $('glist').querySelectorAll<HTMLElement>('.grow').forEach((row) => {
    row.addEventListener('click', (e) => {
      const del = (e.target as HTMLElement).dataset.del
      if (del) {
        templates.delete(del)
        k.engine.remove(del)
        const i = defs.findIndex((d) => d.name === del)
        if (i >= 0) defs.splice(i, 1)
        if (selected === del) selected = null
        saveTemplates()
      } else selected = row.dataset.n!
      renderList(k)
    })
  })
}

function wireCustom(k: Holokit) {
  $('custom').hidden = false
  const status = $('gstatus')
  const prog = $('gprog')
  const nameEl = $<HTMLInputElement>('gname')
  let busy = false

  try {
    for (const t of JSON.parse(localStorage.getItem(STORE) ?? '[]') as PoseTemplate[]) install(k, t)
  } catch {
    /* ignore a corrupt store */
  }

  /** Count down, then capture; `done` gets the poses. */
  async function capture(label: string): Promise<number[][] | null> {
    if (busy) return null
    busy = true
    try {
      for (let n = 3; n > 0; n--) {
        status.textContent = `${label}: get ready… ${n}`
        await new Promise((r) => setTimeout(r, 900))
      }
      status.textContent = `${label}: hold the pose and wobble it a little…`
      return await k.recordPoses({
        onProgress: (p) => {
          prog.style.width = `${p.progress * 100}%`
          if (p.waiting) status.textContent = 'Waiting for a hand…'
        },
      })
    } catch (err) {
      status.textContent = err instanceof Error ? err.message : String(err)
      return null
    } finally {
      prog.style.width = '0'
      busy = false
    }
  }

  $('grec').addEventListener('click', async () => {
    const name = nameEl.value.trim().replace(/[^\w-]/g, '')
    if (!name) return void (status.textContent = 'Give the gesture a name first.')
    const samples = await capture(`Recording "${name}"`)
    if (!samples) return
    const t = buildTemplate(name, samples, [], { aspect: k.imageAspect() })
    const clash = [...templates.values()].filter((o) => o.name !== name).map((o) => ({ o, sep: templateSeparation(t, o) })).filter((c) => c.sep < 1)
    const builtin = BUILTIN_GESTURES.map((d) => d.name).includes(name) ? ' (this replaces the built-in gesture of that name!)' : ''
    install(k, t)
    selected = name
    renderList(k)
    status.textContent = `Saved "${name}" (${samples.length} poses).${builtin}` + (clash.length ? ` Warning: too close to ${clash.map((c) => c.o.name).join(', ')}.` : ' Try it: the bar below should fill.')
  })

  $('gnot').addEventListener('click', async () => {
    if (!selected) return void (status.textContent = 'Select a gesture in the list first.')
    const samples = await capture(`Recording "not ${selected}"`)
    if (!samples) return
    const old = templates.get(selected)!
    install(k, { ...old, negatives: [...old.negatives, ...samples] })
    status.textContent = `"${selected}" now ignores that pose.`
  })

  $('gexport').addEventListener('click', async () => {
    await navigator.clipboard.writeText(JSON.stringify([...templates.values()]))
    status.textContent = 'Copied. Paste it into your app and use fromTemplate().'
  })

  $('gimport').addEventListener('click', async () => {
    try {
      const list = JSON.parse(await navigator.clipboard.readText()) as PoseTemplate | PoseTemplate[]
      for (const t of Array.isArray(list) ? list : [list]) install(k, t)
      status.textContent = 'Imported.'
    } catch {
      status.textContent = 'The clipboard does not hold gesture JSON.'
    }
  })
}

async function begin(source: InputSource | undefined) {
  ($('startCam') as HTMLButtonElement).disabled = true
  ;($('startMock') as HTMLButtonElement).disabled = true
  statusEl.classList.remove('err')
  statusEl.textContent = source ? 'Starting…' : 'Loading model and requesting camera…'
  try {
    kit = await Holokit.start(source ? { source } : { video })
  } catch (err) {
    statusEl.classList.add('err')
    statusEl.textContent = `Could not start: ${err instanceof Error ? err.message : String(err)}`
    ;($('startCam') as HTMLButtonElement).disabled = false
    ;($('startMock') as HTMLButtonElement).disabled = false
    return
  }
  $('start').hidden = true
  resizeCanvas()

  wireCustom(kit)
  kit.on('*', (e) => {
    if (e.phase === 'update') return
    const name = 'gesture' in e ? e.gesture : e.type
    const who = 'handedness' in e ? `${e.handedness} ` : ''
    log(`${who}${name}:${e.phase}`, e.phase)
  })
  wireObject(kit)
  kit.onFrame((frame) => {
    const now = performance.now()
    if (lastFrameAt) fps = fps * 0.9 + (1000 / (now - lastFrameAt)) * 0.1
    lastFrameAt = now
    fpsEl.textContent = `${fps.toFixed(0)} fps`
    drawFrame(frame)
    renderBars(frame)
  })
}

$('startCam').addEventListener('click', () => void begin(undefined))

$('startMock').addEventListener('click', () => {
  const source = new MockSource()
  void begin(source).then(() => {
    // Cycle through poses so every gesture fires without a camera.
    const poses: Pose[] = ['open', 'pinch', 'open', 'fist', 'open', 'point']
    let t = 0
    setInterval(() => {
      const pose = poses[Math.floor(t / 1500) % poses.length]!
      const sway = Math.sin(t / 400) * 0.05
      source.push(makeFrame(t, makeHand(pose, { dx: sway })))
      t += 33
    }, 33)
  })
})
