const KEY = 'airhands.demo.panelHidden'
/** Narrower than this, the panel is a sheet along the bottom instead of a rail on the left (see example.css). */
const SHEET = window.matchMedia('(max-width: 720px)')

const STYLE = `
.hud { transition: transform .18s ease, opacity .18s ease; }
.hud.hud-hidden { transform: translateX(-100%); opacity: 0; pointer-events: none; }
.hud-toggle { position: fixed; top: 16px; z-index: 30; width: 24px; height: 44px; padding: 0; display: grid; place-items: center;
  font: 14px/1 var(--sans, system-ui); color: var(--mute, #8d9097); background: var(--rail, #0d0f12);
  border: 1px solid var(--line, rgba(236,232,224,.1)); border-left: 0; border-radius: 0 6px 6px 0; cursor: pointer; transition: left .18s ease, bottom .18s ease, color .12s; }
.hud-toggle:hover { color: var(--bone, #ece8e0); background: var(--rail, #0d0f12); }
@media (pointer: coarse) { .hud-toggle { width: 44px; } }
@media (max-width: 720px) {
  .hud.hud-hidden { transform: translateY(100%); }
  .hud-toggle { top: auto; left: 50%; transform: translateX(-50%); width: auto; padding: 0 20px; font-size: 13px; font-weight: 500; color: var(--bone, #ece8e0);
    border: 1px solid var(--line-2, rgba(236,232,224,.2)); border-bottom: 0; border-radius: 8px 8px 0 0; }
}
.clean .hud-toggle { display: none; }
`

let hud: HTMLElement | null = null
let insets = { left: 0, bottom: 0 }

/** The part of the window the panel covers, in CSS pixels: an open rail on the left, or along the bottom the sheet and its tab (the tab alone while the sheet is closed). */
export const panelInsets = (): { readonly left: number; readonly bottom: number } => insets

/** The rail's width whenever the panel is a rail, open or not (0 when it is a bottom sheet). For layouts that should not change when it opens. */
export const railWidth = (): number => {
  if (SHEET.matches) return 0
  if (hud) return hud.offsetWidth
  // Not rendered yet (React draws it after the scene): the width the stylesheet gives it.
  return parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--rail-w')) || 0
}

/**
 * A handle on the edge of the side panel (`.hud`) that slides it out of the way and back. The `H` key
 * does the same. On narrow screens the panel is a sheet along the bottom and the handle a "Controls"
 * tab on its top edge. The choice is remembered; narrow screens start with it closed.
 * Works for panels that appear later too (React renders them after load).
 *
 * `--panel-left` and `--panel-bottom` on the root element (and `panelInsets()`) say how much of the window
 * the panel covers, so other things can stay clear of it.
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

  const apply = () => {
    if (!hud) return
    // Closing the panel with focus inside it (H key) would drop focus on the page: keep it on the handle.
    if (hidden && hud.contains(document.activeElement)) button.focus()
    hud.classList.toggle('hud-hidden', hidden)
    // A hidden panel is only moved off-screen, so without this Tab would still walk through its invisible controls.
    hud.inert = hidden
    const sheet = SHEET.matches
    // The handle sits on the open panel's edge (the rail's right, the sheet's top), or on the window's edge.
    button.style.left = sheet ? '' : hidden ? '0px' : `${hud.offsetLeft + hud.offsetWidth}px`
    button.style.bottom = !sheet ? '' : hidden ? '0px' : `${hud.offsetHeight}px`
    button.textContent = sheet ? (hidden ? 'Controls' : 'Hide controls') : hidden ? '›' : '‹'
    const label = sheet ? (hidden ? 'Show controls' : 'Hide controls') : hidden ? 'Show panel (H)' : 'Hide panel (H)'
    button.title = label
    button.setAttribute('aria-label', label)
    button.setAttribute('aria-expanded', String(!hidden))
    if (sheet) insets = { left: 0, bottom: (hidden ? 0 : hud.offsetHeight) + button.offsetHeight }
    else insets = { left: hidden ? 0 : hud.offsetLeft + hud.offsetWidth, bottom: 0 }
    document.documentElement.style.setProperty('--panel-left', `${insets.left}px`)
    document.documentElement.style.setProperty('--panel-bottom', `${insets.bottom}px`)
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
  SHEET.addEventListener('change', apply)

  const attach = () => {
    const found = document.querySelector<HTMLElement>(selector)
    if (!found) return false
    hud = found
    hud.id ||= 'hud-panel'
    document.body.append(button)
    // The sheet's height follows its content (a status line appearing, a list growing): keep the handle on its edge.
    new ResizeObserver(apply).observe(hud)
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
