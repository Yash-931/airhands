import { BUILTIN_GESTURES, buildTemplate, fromTemplate, templateSeparation, type Holokit, type PoseTemplate } from 'holokit'

/** Where recorded gestures are kept, shared by every example page on this origin. */
export const GESTURE_STORE = 'holokit.diagnostics.gestures'

export interface RecorderPanel {
  readonly templates: ReadonlyMap<string, PoseTemplate>
  /** Teach the kit a template (and remember it). */
  install(t: PoseTemplate): void
}

const STYLE = `
.rp .rec { display: flex; gap: 6px; margin: 6px 0; }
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
export function mountRecorder(kit: Holokit, root: HTMLElement, onChange: (templates: PoseTemplate[]) => void = () => {}): RecorderPanel {
  if (!document.getElementById('rp-style')) {
    const style = document.createElement('style')
    style.id = 'rp-style'
    style.textContent = STYLE
    document.head.append(style)
  }
  root.classList.add('rp')
  root.innerHTML = `
    <div class="rec"><input class="name" placeholder="name, e.g. peace" maxlength="24" /><button class="record">Record</button></div>
    <div class="status">Hold a pose, wobble it slightly, and hold ~2 s. Records one hand.</div>
    <div class="progress"><i></i></div>
    <div class="list"></div>
    <div class="rec"><button class="ghost not" title="Record a pose that must NOT match the selected gesture">+ not this</button><button class="ghost export">Copy JSON</button><button class="ghost import">Paste JSON</button></div>`
  const q = <T extends HTMLElement>(sel: string) => root.querySelector<T>(sel)!
  const status = q('.status')
  const bar = q('.progress i')
  const nameEl = q<HTMLInputElement>('.name')

  const templates = new Map<string, PoseTemplate>()
  let selected: string | null = null
  let busy = false

  const persist = () => {
    localStorage.setItem(GESTURE_STORE, JSON.stringify([...templates.values()]))
    onChange([...templates.values()])
  }

  const renderList = () => {
    q('.list').innerHTML = [...templates.keys()]
      .map((n) => `<div class="grow ${n === selected ? 'sel' : ''}" data-n="${n}"><span class="nm">${n}</span><span class="num">${templates.get(n)!.samples.length} poses</span><button data-del="${n}">×</button></div>`)
      .join('')
    q('.list').querySelectorAll<HTMLElement>('.grow').forEach((row) => {
      row.addEventListener('click', (e) => {
        const del = (e.target as HTMLElement).dataset.del
        if (del) {
          templates.delete(del)
          kit.engine.remove(del)
          if (selected === del) selected = null
          persist()
        } else selected = row.dataset.n!
        renderList()
      })
    })
  }

  const install = (t: PoseTemplate) => {
    templates.set(t.name, t)
    kit.gesture(t.name, fromTemplate(t), { minHoldMs: 80 })
    persist()
    renderList()
  }

  try {
    for (const t of JSON.parse(localStorage.getItem(GESTURE_STORE) ?? '[]') as PoseTemplate[]) {
      templates.set(t.name, t)
      kit.gesture(t.name, fromTemplate(t), { minHoldMs: 80 })
    }
  } catch {
    /* ignore a corrupt store */
  }
  renderList()
  queueMicrotask(() => onChange([...templates.values()]))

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

  q('.record').addEventListener('click', async () => {
    const name = nameEl.value.trim().replace(/[^\w-]/g, '')
    if (!name) return void (status.textContent = 'Give the gesture a name first.')
    const samples = await capture(`Recording "${name}"`)
    if (!samples) return
    const t = buildTemplate(name, samples, [], { aspect: kit.imageAspect() })
    const clash = [...templates.values()].filter((o) => o.name !== name && templateSeparation(t, o) < 1)
    const replaces = BUILTIN_GESTURES.some((d) => d.name === name) ? ' (this replaces the built-in gesture of that name!)' : ''
    install(t)
    selected = name
    renderList()
    status.textContent = `Saved "${name}" (${samples.length} poses).${replaces}` + (clash.length ? ` Warning: too close to ${clash.map((c) => c.name).join(', ')}.` : ' Try it now.')
  })

  q('.not').addEventListener('click', async () => {
    if (!selected) return void (status.textContent = 'Select a gesture in the list first.')
    const samples = await capture(`Recording "not ${selected}"`)
    if (!samples) return
    const old = templates.get(selected)!
    install({ ...old, negatives: [...old.negatives, ...samples] })
    status.textContent = `"${selected}" now ignores that pose.`
  })

  q('.export').addEventListener('click', async () => {
    await navigator.clipboard.writeText(JSON.stringify([...templates.values()]))
    status.textContent = 'Copied. Paste it into your app and use fromTemplate().'
  })

  q('.import').addEventListener('click', async () => {
    try {
      const list = JSON.parse(await navigator.clipboard.readText()) as PoseTemplate | PoseTemplate[]
      for (const t of Array.isArray(list) ? list : [list]) install(t)
      status.textContent = 'Imported.'
    } catch {
      status.textContent = 'The clipboard does not hold gesture JSON.'
    }
  })

  return { templates, install }
}
