import { BUILTIN_GESTURES, buildTemplate, fromTemplate, templateSeparation, type AirHands, type MotionTemplate, type PoseTemplate } from 'airhands'

/** Where recorded gestures are kept, shared by every example page on this origin. */
export const GESTURE_STORE = 'airhands.diagnostics.gestures'
export const MOTION_STORE = 'airhands.diagnostics.motions'

export interface RecorderPanel {
  readonly templates: ReadonlyMap<string, PoseTemplate>
  readonly motions: ReadonlyMap<string, MotionTemplate>
  /** Teach the kit a template (and remember it). */
  install(t: PoseTemplate): void
}

const STYLE = `
.rp .rec { display: flex; gap: 6px; margin: 6px 0; }
.rp select { width: 62px; font: inherit; color: #cbd5e1; background: #05080d; border: 1px solid #1e293b; border-radius: 6px; padding: 4px; }
.rp .tag { color: #f59e0b; font-size: 10px; }
.rp input { flex: 1; min-width: 0; font: inherit; color: #cbd5e1; background: #05080d; border: 1px solid #1e293b; border-radius: 6px; padding: 6px 8px; }
.rp button { font: inherit; color: #22d3ee; background: transparent; border: 1px solid #22d3ee; border-radius: 6px; padding: 6px 10px; cursor: pointer; }
.rp button:hover { background: rgba(34, 211, 238, .12); }
.rp button.ghost { color: #64748b; border-color: #1e293b; }
.rp .status { color: #64748b; font-size: 12px; margin: 4px 0; }
.rp .progress { height: 3px; background: #111c2c; border-radius: 2px; margin-bottom: 8px; }
.rp .progress i { display: block; height: 100%; width: 0; background: #f59e0b; border-radius: 2px; }
.rp .grow { display: flex; align-items: center; gap: 8px; margin: 3px 0; cursor: pointer; }
.rp .grow .nm { flex: 1; } .rp .grow.sel .nm { color: #22d3ee; text-decoration: underline; }
.rp .grow .num { color: #64748b; font-size: 11px; }
.rp .grow button { padding: 0 7px; border-color: #1e293b; color: #64748b; }
`

/**
 * A small UI for recording gestures: name it, press Record (3 s countdown, then hold the pose),
 * optionally add "not this" poses, copy/paste as JSON. Gestures are installed in the kit and kept
 * in localStorage so other pages pick them up.
 */
export function mountRecorder(kit: AirHands, root: HTMLElement, onChange: (templates: PoseTemplate[], motions: MotionTemplate[]) => void = () => {}): RecorderPanel {
  if (!document.getElementById('rp-style')) {
    const style = document.createElement('style')
    style.id = 'rp-style'
    style.textContent = STYLE
    document.head.append(style)
  }
  root.classList.add('rp')
  root.innerHTML = `
    <div class="rec"><select class="kind"><option value="pose">pose</option><option value="motion">motion</option></select><input class="name" placeholder="name, e.g. peace" maxlength="24" /><button class="record">Record</button></div>
    <div class="status"></div>
    <div class="progress"><i></i></div>
    <div class="list"></div>
    <div class="rec"><button class="ghost not" title="Poses: record a pose that must NOT match the selected gesture. Motions: add one more repetition.">+ more</button><button class="ghost export">Copy JSON</button><button class="ghost import">Paste JSON</button></div>`
  const q = <T extends HTMLElement>(sel: string) => root.querySelector<T>(sel)!
  const status = q('.status')
  const bar = q('.progress i')
  const nameEl = q<HTMLInputElement>('.name')

  const templates = new Map<string, PoseTemplate>()
  const motions = new Map<string, MotionTemplate>()
  const kind = q<HTMLSelectElement>('.kind')
  const hint = () => (status.textContent = kind.value === 'pose' ? 'Hold a pose, wobble it slightly, and hold ~2 s. Records one hand.' : 'Move your hand (a wave, a circle, a check mark), pause, and repeat 3 times.')
  kind.addEventListener('change', hint)
  hint()
  let selected: string | null = null // 'p:<name>' or 'm:<name>'
  let busy = false

  const persist = () => {
    localStorage.setItem(GESTURE_STORE, JSON.stringify([...templates.values()]))
    localStorage.setItem(MOTION_STORE, JSON.stringify([...motions.values()]))
    onChange([...templates.values()], [...motions.values()])
  }

  const renderList = () => {
    const row = (n: string, tag: string, count: number) =>
      `<div class="grow ${tag + n === selected ? 'sel' : ''}" data-n="${tag}${n}"><span class="nm">${n}</span><span class="num">${tag === 'm:' ? `<span class="tag">motion</span> ${count}x` : `${count} poses`}</span><button data-del="${tag}${n}">×</button></div>`
    q('.list').innerHTML = [...templates].map(([n, t]) => row(n, 'p:', t.samples.length)).join('') + [...motions].map(([n, t]) => row(n, 'm:', t.samples.length)).join('')
    q('.list').querySelectorAll<HTMLElement>('.grow').forEach((el) => {
      el.addEventListener('click', (e) => {
        const del = (e.target as HTMLElement).dataset.del
        if (del) {
          const name = del.slice(2)
          if (del.startsWith('m:')) (motions.delete(name), kit.removeMotion(name))
          else (templates.delete(name), kit.engine.remove(name))
          if (selected === del) selected = null
          persist()
        } else selected = el.dataset.n!
        renderList()
      })
    })
  }

  const install = (t: PoseTemplate | MotionTemplate) => {
    if ('kind' in t && t.kind === 'motion') {
      motions.set(t.name, t)
      kit.motion(t.name, t)
    } else {
      templates.set(t.name, t as PoseTemplate)
      kit.gesture(t.name, fromTemplate(t as PoseTemplate), { minHoldMs: 80 })
    }
    persist()
    renderList()
  }

  try {
    for (const t of JSON.parse(localStorage.getItem(GESTURE_STORE) ?? localStorage.getItem('holokit.diagnostics.gestures') ?? '[]') as PoseTemplate[]) {
      templates.set(t.name, t)
      kit.gesture(t.name, fromTemplate(t), { minHoldMs: 80 })
    }
  } catch {
    /* ignore a corrupt store */
  }
  try {
    for (const t of JSON.parse(localStorage.getItem(MOTION_STORE) ?? localStorage.getItem('holokit.diagnostics.motions') ?? '[]') as MotionTemplate[]) {
      motions.set(t.name, t)
      kit.motion(t.name, t)
    }
  } catch {
    /* ignore a corrupt store */
  }
  renderList()
  queueMicrotask(() => onChange([...templates.values()], [...motions.values()]))

  async function capture(label: string): Promise<number[][] | null> {
    if (busy) return null
    busy = true
    try {
      for (let n = 3; n > 0; n--) {
        status.textContent = `${label}: get ready… ${n}`
        await new Promise((r) => setTimeout(r, 900))
      }
      status.textContent = `${label}: hold the pose and wobble it a little…`
      return await kit.recordPoses({
        onProgress: (p) => {
          bar.style.width = `${p.progress * 100}%`
          if (p.waiting) status.textContent = 'Waiting for a hand…'
        },
      })
    } catch (err) {
      status.textContent = err instanceof Error ? err.message : String(err)
      return null
    } finally {
      bar.style.width = '0'
      busy = false
    }
  }

  /** Record a motion: three repetitions (or `repeats`), with live progress. */
  async function captureMotion(name: string, repeats: number, into?: MotionTemplate): Promise<MotionTemplate | null> {
    if (busy) return null
    busy = true
    try {
      for (let n = 3; n > 0; n--) {
        status.textContent = `Recording motion "${name}": get ready… ${n}`
        await new Promise((r) => setTimeout(r, 900))
      }
      return await kit.recordMotion(name, {
        repeats,
        into,
        onProgress: (p) => {
          bar.style.width = `${(p.done / p.repeats) * 100}%`
          status.textContent = p.waiting ? 'Waiting for a hand…' : `Move, then pause. Repetition ${Math.min(p.done + 1, p.repeats)} of ${p.repeats}…`
        },
      })
    } catch (err) {
      status.textContent = err instanceof Error ? err.message : String(err)
      return null
    } finally {
      bar.style.width = '0'
      busy = false
    }
  }

  q('.record').addEventListener('click', async () => {
    const name = nameEl.value.trim().replace(/[^\w-]/g, '')
    if (!name) return void (status.textContent = 'Give the gesture a name first.')
    if (kind.value === 'motion') {
      const t = await captureMotion(name, 3)
      if (!t) return
      install(t)
      selected = `m:${name}`
      renderList()
      status.textContent = `Saved motion "${name}". Do it again; use "+ more" to add repetitions if it misses.`
      return
    }
    const samples = await capture(`Recording "${name}"`)
    if (!samples) return
    const t = buildTemplate(name, samples, [], { aspect: kit.imageAspect() })
    const clash = [...templates.values()].filter((o) => o.name !== name && templateSeparation(t, o) < 1)
    const replaces = BUILTIN_GESTURES.some((d) => d.name === name) ? ' (this replaces the built-in gesture of that name!)' : ''
    install(t)
    selected = `p:${name}`
    renderList()
    status.textContent = `Saved "${name}" (${samples.length} poses).${replaces}` + (clash.length ? ` Warning: too close to ${clash.map((c) => c.name).join(', ')}.` : ' Try it now.')
  })

  q('.not').addEventListener('click', async () => {
    if (!selected) return void (status.textContent = 'Select a gesture in the list first.')
    const name = selected.slice(2)
    if (selected.startsWith('m:')) {
      const t = await captureMotion(name, 1, motions.get(name))
      if (t) (install(t), (status.textContent = `Added a repetition to "${name}" (${t.samples.length} total).`))
      return
    }
    const samples = await capture(`Recording "not ${name}"`)
    if (!samples) return
    const old = templates.get(name)!
    install({ ...old, negatives: [...old.negatives, ...samples] })
    status.textContent = `"${name}" now ignores that pose.`
  })

  q('.export').addEventListener('click', async () => {
    await navigator.clipboard.writeText(JSON.stringify([...templates.values(), ...motions.values()]))
    status.textContent = 'Copied. Paste it into your app and use fromTemplate().'
  })

  q('.import').addEventListener('click', async () => {
    try {
      const list = JSON.parse(await navigator.clipboard.readText()) as PoseTemplate | MotionTemplate | (PoseTemplate | MotionTemplate)[]
      for (const t of Array.isArray(list) ? list : [list]) install(t)
      status.textContent = 'Imported.'
    } catch {
      status.textContent = 'The clipboard does not hold gesture JSON.'
    }
  })

  return { templates, motions, install }
}
