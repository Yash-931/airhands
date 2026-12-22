const KEY = 'airhands.demo.panelHidden'

const STYLE = `
.hud { transition: transform .18s ease, opacity .18s ease; }
.hud.hud-hidden { transform: translateX(-100%); opacity: 0; pointer-events: none; }
.hud-toggle { position: fixed; top: 16px; z-index: 30; width: 22px; height: 44px; padding: 0; display: grid; place-items: center;
  font: 14px/1 var(--sans, system-ui); color: var(--mute, #8d9097); background: var(--rail, #0d0f12);
  border: 1px solid var(--line, rgba(236,232,224,.1)); border-left: 0; border-radius: 0 6px 6px 0; cursor: pointer; transition: left .18s ease, color .12s; }
.hud-toggle:hover { color: var(--bone, #ece8e0); background: var(--rail, #0d0f12); }
.clean .hud-toggle { display: none; }
`

/**
 * A handle on the edge of the side panel (`.hud`) that slides it out of the way and back, like a normal
 * sidebar. The `H` key does the same. The choice is remembered; narrow screens start with it closed.
 * Works for panels that appear later too (React renders them after load).
 */
export function installHudToggle(selector = '.hud'): void {
  if (document.querySelector('.hud-toggle')) return
  const style = document.createElement('style')
  style.textContent = STYLE
  document.head.append(style)

  const stored = localStorage.getItem(KEY)
  let hidden = stored === null ? window.innerWidth < 720 : stored === '1'

  const button = document.createElement('button')
  button.className = 'hud-toggle'
  button.type = 'button'
  button.setAttribute('aria-controls', 'hud-panel')
  let hud: HTMLElement | null = null

  const apply = () => {
    if (!hud) return
    // Closing the panel with focus inside it (H key) would drop focus on the page: keep it on the handle.
    if (hidden && hud.contains(document.activeElement)) button.focus()
    hud.classList.toggle('hud-hidden', hidden)
    // A hidden panel is only moved off-screen, so without this Tab would still walk through its invisible controls.
    hud.inert = hidden
    // The handle sits on the panel's right edge while it is open, and on the screen's left edge when it is not.
    button.style.left = hidden ? '0px' : `${hud.offsetLeft + hud.offsetWidth}px`
    button.textContent = hidden ? '›' : '‹'
    button.title = hidden ? 'Show panel (H)' : 'Hide panel (H)'
    button.setAttribute('aria-label', button.title)
    button.setAttribute('aria-expanded', String(!hidden))
  }
  const toggle = () => {
    hidden = !hidden
    localStorage.setItem(KEY, hidden ? '1' : '0')
    apply()
  }
  button.addEventListener('click', toggle)
  window.addEventListener('keydown', (e) => {
    const t = e.target as HTMLElement | null
    if (e.key.toLowerCase() !== 'h' || e.metaKey || e.ctrlKey || e.altKey || t?.matches('input, textarea, select, [contenteditable]')) return
    toggle()
  })
  window.addEventListener('resize', apply)

  const attach = () => {
    const found = document.querySelector<HTMLElement>(selector)
    if (!found) return false
    hud = found
    hud.id ||= 'hud-panel'
    document.body.append(button)
    apply()
    return true
  }
  const start = () => {
    if (attach()) return
    // The panel is rendered later (React): watch until it appears.
    const observer = new MutationObserver(() => attach() && observer.disconnect())
    observer.observe(document.body, { childList: true, subtree: true })
  }
  if (document.body) start()
  else window.addEventListener('DOMContentLoaded', start, { once: true })
}
