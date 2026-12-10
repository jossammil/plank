// Header pieces shared with pages that embed Plank (Plank.ui): the "local"
// badge, a reset button and a light/dark button, with one set of icons and
// sizes (28px, 32px on touch screens). Styles: plank.css, "pqv-ui-". They
// take their colours from Plank's tokens inside a viewer and from the page's
// --panel/--ink/--border/--muted (or currentColor) outside one.
//
// The badge is ported from plank-compare's local-badge.js.

const svg = (paths) => `<svg viewBox="0 0 24 24" class="pqv-ui-icon" aria-hidden="true" focusable="false">${paths}</svg>`
export const ICONS = {
  shield: svg('<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M9.5 11.5h5v4h-5z"/><path d="M10.5 11.5V10a1.5 1.5 0 0 1 3 0v1.5"/>'),
  reset: svg('<path d="M4 12a8 8 0 1 0 2.4-5.7"/><path d="M4 4v4h4"/>'),
  moon: svg('<path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z"/>'),
  sun: svg('<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4L6 18M18 6l1.4-1.4"/>'),
}

const LOCK_POLICY = "connect-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' blob:; worker-src blob:"

function element(tag, text, attrs = {}) {
  const node = document.createElement(tag)
  if (text != null) node.textContent = text
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value)
  return node
}

/**
 * A square icon button.
 * @param {object} o { icon: SVG markup or a key of ICONS, label, onClick }
 */
export function iconButton({ icon, label, onClick }) {
  const btn = element('button', null, { type: 'button', class: 'pqv-ui-btn', 'aria-label': label, title: label })
  btn.innerHTML = ICONS[icon] || icon
  if (onClick) btn.addEventListener('click', onClick)
  return btn
}

/** A reset button (an arrow going round). */
export function resetButton(onClick, { label = 'Reset' } = {}) {
  return iconButton({ icon: 'reset', label, onClick })
}

/**
 * A light/dark switch: a moon while light, a sun while dark.
 * @param {object} o { dark: boolean, onChange(dark) }
 * @returns {HTMLButtonElement} with setDark(boolean)
 */
export function themeButton({ dark = false, onChange } = {}) {
  const btn = iconButton({ icon: 'moon', label: '' })
  const show = (on) => {
    dark = !!on
    btn.innerHTML = dark ? ICONS.sun : ICONS.moon
    const label = dark ? 'Switch to light theme' : 'Switch to dark theme'
    btn.setAttribute('aria-label', label)
    btn.title = label
  }
  btn.addEventListener('click', () => {
    show(!dark)
    if (onChange) onChange(dark)
  })
  btn.setDark = show
  show(dark)
  return btn
}

/** Hosts the page's own security policy lets it connect to. */
export function allowedHosts(policies) {
  let hosts = null
  for (const policy of policies) {
    const directives = Object.fromEntries(policy.split(';').map((part) => part.trim().split(/\s+/))
      .filter(([name]) => name).map(([name, ...sources]) => [name.toLowerCase(), sources]))
    const sources = directives['connect-src'] || directives['default-src']
    if (!sources) continue
    const listed = sources.filter((source) => source !== "'none'")
      .map((source) => (source === "'self'" ? 'this site' : source.replace(/^https?:\/\//, '').replace(/\/.*$/, '')))
    // Every policy applies, so a host must be allowed by all of them.
    hosts = hosts === null ? listed : hosts.filter((host) => listed.includes(host))
  }
  return hosts || ['any host']
}

export function formatSize(bytes) {
  return bytes >= 1e6 ? (bytes / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(bytes / 1e3)) + ' KB'
}

/**
 * The "local" badge: a header control that reports, in good faith, what the
 * page has contacted and stored.
 * @param {HTMLElement} container the badge is put first in it
 * @param {object} options
 *   storedItems() → names of what is stored; clearData(); sourceUrl;
 *   uses: { host: 'when it is used' }; saveApp() → size in bytes (optional);
 *   offlineNote; onLock()
 * @returns {{ locked: () => boolean, refresh: () => void, destroy: () => void }}
 */
export function localBadge(container, options = {}) {
  const requests = new Map()
  let blocked = 0
  let locked = false
  const menu = element('details', null, { class: 'pqv-ui-local', 'data-state': 'local' })
  const summary = element('summary', null, { class: 'pqv-ui-local-summary' })
  const label = element('span', 'local')
  summary.innerHTML = ICONS.shield
  summary.append(label)
  const panel = element('div', null, { class: 'pqv-ui-local-panel', role: 'group', 'aria-label': 'What this page contacts and stores' })
  menu.append(summary, panel)
  container.prepend(menu)

  const note = element('p', null, { class: 'pqv-ui-local-note' })
  note.append("Experimental. This panel is offered in good faith, but it may not catch everything this page does. For the full record, open your browser's developer tools and check the Network tab.")
  if (options.sourceUrl) {
    note.append(' The ', element('a', 'source code is on GitHub', { href: options.sourceUrl, target: '_blank', rel: 'noopener noreferrer' }), '.')
  }

  const check = (text, warn = false) => {
    const item = element('li', null, warn ? { class: 'pqv-ui-warn' } : {})
    const body = element('span')
    body.append(...[].concat(text))
    item.append(body)
    return item
  }
  const policies = () => [...document.querySelectorAll('meta[http-equiv="Content-Security-Policy" i]')].map((meta) => meta.content)

  function paint() {
    const total = [...requests.values()].reduce((sum, count) => sum + count, 0)
    const online = total > 0
    menu.dataset.state = online ? 'online' : 'local'
    const status = locked ? 'Network blocked' : online ? 'Used network' : 'Local only'
    label.textContent = locked ? 'blocked' : online ? 'network' : 'local'
    summary.setAttribute('aria-label', `${status}, beta. Show what this page contacts and stores.`)
    summary.title = `${status} (beta)`

    const checks = element('ul', null, { class: 'pqv-ui-local-checks' })
    checks.append(check('Files you open are read inside this browser tab. This page has no upload feature.'))
    checks.append(online
      ? check(`${total.toLocaleString()} network ${total === 1 ? 'request' : 'requests'} since this page loaded: ` +
        [...requests].map(([host, count]) => `${host} (${count})`).join(', ') + '.', true)
      : check('No network requests since this page loaded.'))
    const hosts = allowedHosts(policies())
    const uses = options.uses || {}
    checks.append(check(locked
      ? 'Network is blocked for this tab until you reload the page.'
      : hosts.length
        ? "The page's security policy allows connections only to " +
          hosts.map((host) => host + (uses[host] ? ', ' + uses[host] : '')).join('; ') + '.'
        : "The page's security policy blocks all network connections."))
    if (blocked) checks.append(check(`${blocked.toLocaleString()} blocked connection ${blocked === 1 ? 'attempt' : 'attempts'}.`, true))
    const stored = options.storedItems ? options.storedItems() : []
    if (stored.length && options.clearData) {
      const clear = element('button', 'Clear', { type: 'button', class: 'pqv-ui-link' })
      clear.onclick = () => { menu.open = false; options.clearData() }
      checks.append(check(['Stored in this browser: ' + stored.join(', ') + '. ', clear]))
    } else {
      checks.append(check(stored.length ? 'Stored in this browser: ' + stored.join(', ') + '.' : 'Nothing is stored in this browser.'))
    }

    const actions = element('div', null, { class: 'pqv-ui-local-actions' })
    let saveNote = null
    if (options.saveApp) {
      const save = element('button', 'Save app for offline use', { type: 'button' })
      saveNote = element('p', 'Saves this app as one HTML file. Open it any time, even with Wi-Fi off.', { class: 'pqv-ui-local-small' })
      save.onclick = () => {
        const size = options.saveApp()
        saveNote.textContent = `Saved as one ${formatSize(size)} HTML file. Open it any time, even with Wi-Fi off.` +
          (options.offlineNote ? ' ' + options.offlineNote : '')
      }
      actions.append(save)
    }
    if (!locked && hosts.length) {
      const lock = element('button', 'Block network', { type: 'button', title: 'Block every connection from this tab until it reloads' })
      lock.onclick = () => lockNetwork()
      actions.append(lock)
    }
    const heading = element('h2', status)
    heading.append(element('span', 'beta', { class: 'pqv-ui-local-beta' }))
    panel.replaceChildren(heading, note, checks, ...(actions.childNodes.length ? [actions] : []), ...(saveNote ? [saveNote] : []))
  }

  function lockNetwork() {
    if (locked) return
    // A second policy can only narrow the first, and it lasts until the page reloads.
    document.head.append(element('meta', null, { 'http-equiv': 'Content-Security-Policy', content: LOCK_POLICY }))
    locked = true
    if (options.onLock) options.onLock()
    paint()
    const first = panel.querySelector('button')
    if (first) first.focus()
  }

  function record(entry) {
    if (!/^https?:/.test(entry.name)) return
    const host = new URL(entry.name).host
    requests.set(host, (requests.get(host) || 0) + 1)
    if (menu.open) paint()
    else paintSummary()
  }
  // Only the summary changes while the panel is closed.
  const paintSummary = () => {
    const online = requests.size > 0
    menu.dataset.state = online ? 'online' : 'local'
    label.textContent = locked ? 'blocked' : online ? 'network' : 'local'
  }
  let observer = null
  try {
    observer = new PerformanceObserver((list) => list.getEntries().forEach(record))
    observer.observe({ type: 'resource', buffered: true })
  } catch {
    // resource timing is unavailable
  }
  const onViolation = (event) => {
    // Count blocked network addresses, not blocked inline styles or images.
    if (!/^(https?|wss?):/.test(event.blockedURI)) return
    blocked++
    if (menu.open) paint()
  }
  const onDocClick = (event) => { if (!menu.contains(event.target)) menu.open = false }
  document.addEventListener('securitypolicyviolation', onViolation)
  document.addEventListener('click', onDocClick)
  menu.addEventListener('toggle', () => { if (menu.open) paint() })
  menu.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && menu.open) {
      event.stopPropagation()
      menu.open = false
      summary.focus()
    }
  })
  paint()
  return {
    element: menu,
    locked: () => locked,
    refresh: paint,
    destroy() {
      if (observer) observer.disconnect()
      document.removeEventListener('securitypolicyviolation', onViolation)
      document.removeEventListener('click', onDocClick)
      menu.remove()
    },
  }
}

export const ui = { ICONS, iconButton, resetButton, themeButton, localBadge, allowedHosts, formatSize }
