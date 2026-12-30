// End-to-end test of the embedding API (Plank.mount's options and the handle
// it returns), on a plain page served from a local server, as an app that
// embeds Plank would use it.
//
//   cd srcjs && npm run build && npm run e2e:embed
//   BROWSER=webkit npm run e2e:embed

import { chromium, webkit } from 'playwright'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const lib = path.join(root, 'inst/htmlwidgets/lib/plank')
const engine = process.env.BROWSER === 'webkit' ? 'webkit' : 'chromium'

const page = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>embed</title>
<link rel="stylesheet" href="/plank.css"><script src="/plank-core.js"></script>
<style>.box{height:420px;margin:8px;position:relative;display:flex}</style></head>
<body><div id="a" class="box"></div><div id="b" class="box"></div><div id="c" class="box"></div><div id="bar"></div></body></html>`
const files = {
  '/': ['text/html', page],
  '/plank.css': ['text/css', readFileSync(path.join(lib, 'plank.css'))],
  '/plank-core.js': ['text/javascript', readFileSync(path.join(lib, 'plank-core.js'))],
}
const server = createServer((req, res) => {
  const f = files[req.url.split('?')[0]]
  if (!f) { res.writeHead(req.url === '/favicon.ico' ? 204 : 404); res.end(); return }
  res.writeHead(200, { 'content-type': f[0] })
  res.end(f[1])
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const url = `http://127.0.0.1:${server.address().port}/`

const results = []
const check = (name, actual, want) => {
  const ok = JSON.stringify(actual) === JSON.stringify(want)
  results.push(ok)
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}: ${JSON.stringify(actual)}${ok ? '' : '  (expected ' + JSON.stringify(want) + ')'}`)
}

const browser = engine === 'webkit' ? await webkit.launch() : await chromium.launch({ channel: 'chrome' }).catch(() => chromium.launch())
console.log(`engine: ${engine} ${browser.version()}`)
const context = await browser.newContext({ viewport: { width: 1200, height: 900 }, colorScheme: 'light' })
const p = await context.newPage()
const errors = []
p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
p.on('pageerror', (e) => errors.push(String(e)))
let choosers = 0
p.on('filechooser', () => { choosers++ })
await p.goto(url)

const keys = () => p.evaluate(() => Object.keys(localStorage).sort())
const TABLE = { columns: ['id', 'name', 'score'], rows: [[1, 'ann', 2.5], [2, 'bob', null], [3, 'cy', 4]] }

check('version and API version', await p.evaluate(() => [typeof Plank.version, Plank.version !== 'dev', Plank.apiVersion]), ['string', true, 1])

// ---- options passed in win when nothing is remembered ----------------------
await p.evaluate(() => localStorage.setItem('plank.theme', 'starship'))
const a = await p.evaluate(async (table) => {
  const v = Plank.mount(document.getElementById('a'), { title: 'A', theme: 'dark', minimal: true, summary: { score: 'max' } }, { remember: false, allowOpen: false })
  window.va = v
  await v.openTable(table, { name: 'first' })
  await v.openTable({ columns: [{ name: 'x', values: [1, 2] }] }, { name: 'second' })
  const roots = Array.from(document.querySelectorAll('#a .pqv'))
  return {
    themes: roots.map((r) => r.dataset.theme),
    minimal: roots.map((r) => r.classList.contains('pqv-minimal')),
    summary: roots.map((r) => Array.from(r.querySelectorAll('.pqv-figname'), (e) => e.textContent)),
    tabs: v.tabs.map((t) => t.name),
    active: v.active,
    plus: document.querySelectorAll('#a .pqv-tabopen').length,
    rows: v.viewer.ds.n,
  }
}, TABLE)
check('remember:false: the theme passed in beats a saved one', a.themes, ['dark', 'dark'])
check('minimal from the payload reaches tabs opened later', a.minimal, [true, true])
check('summary from the payload: on in every tab, with the figures it names', a.summary, [['Mean', 'Distinct', 'Max'], ['Mean']])
check('openTable opens tabs', [a.tabs, a.active, a.rows], [['first', 'second'], 1, 2])
check('allowOpen:false: no + tab button', a.plus, 0)
await p.locator('#a .pqv:not([hidden]) .pqv-cell').first().click().catch(() => {})
await p.keyboard.press('o')
await p.waitForTimeout(200)
check('allowOpen:false: O opens nothing', choosers, 0)
check('remember:false writes nothing', await keys(), ['plank.theme'])

// ---- setTheme / setMinimal are shown, not saved -----------------------------
const b = await p.evaluate(async (table) => {
  const v = Plank.mount(document.getElementById('b'), { title: 'B' }, { storagePrefix: 'embedtest.' })
  window.vb = v
  await v.openTable(table, { name: 'one' })
  await v.openFiles([new File(['a,b\n1,x\n2,y\n'], 'two.csv', { type: 'text/csv' })])
  v.setTheme('dark')
  v.setMinimal(true)
  const roots = Array.from(document.querySelectorAll('#b .pqv'))
  return { themes: roots.map((r) => r.dataset.theme), minimal: roots.map((r) => r.classList.contains('pqv-minimal')), prefix: v.storagePrefix }
}, TABLE)
check('storagePrefix: saved theme under plank. is not read; setTheme applies to every tab', b.themes, ['dark', 'dark'])
check('setMinimal applies to every tab', b.minimal, [true, true])
check('handle reports its prefix', b.prefix, 'embedtest.')
check('setTheme/setMinimal are not saved', (await keys()).filter((k) => !k.startsWith('plank.')), [])
check('switching tabs keeps the theme set by the page', await p.evaluate(() => {
  window.vb.activate(0)
  return document.querySelector('#b .pqv').dataset.theme
}), 'dark')
check('setTheme refuses an unknown theme', await p.evaluate(() => { try { window.vb.setTheme('neon'); return 'no' } catch (e) { return /Unknown theme/.test(e.message) } }), true)
check('old theme names still work', await p.evaluate(() => { window.vb.setTheme('terminal'); return document.querySelector('#b .pqv').dataset.theme }), 'starship')

// ---- the reader's own choices are saved under the prefix, and cleared --------
await p.evaluate(() => window.vb.viewer.appearance.set('font', 'serif'))
check('a reader choice is saved under the prefix', (await keys()).includes('embedtest.font'), true)
check('storedItems lists it', await p.evaluate(() => window.vb.storedItems().map((i) => i.key)), ['embedtest.font'])
check('Plank.storedItems with the prefix agrees', await p.evaluate(() => Plank.storedItems({ prefix: 'embedtest.' }).map((i) => i.key)), ['embedtest.font'])
await p.evaluate(() => window.vb.clearSaved())
check('clearSaved clears its own prefix only', await keys(), ['plank.theme'])
check('clearSaved resets the open tabs (font back to the default)', await p.evaluate(() => document.querySelector('#b .pqv').dataset.font), 'mono')

// ---- what is on screen: getView, getColumns, getRows, onChange ----------------
await p.evaluate((table) => {
  const el = document.createElement('div')
  el.className = 'box'
  document.body.append(el)
  window.vd = Plank.mount(el, { title: 'D' }, { remember: false, allowOpen: false })
  window.shown = []
  window.stop = window.vd.onChange((s) => window.shown.push(s))
  window.before = [window.vd.getView(), window.vd.getColumns(), window.vd.getRows()]
  return window.vd.openTable({ ...table, types: { id: 'integer' } }, { name: 'people' })
}, TABLE)
const lastShown = (want) => p.waitForFunction((w) => {
  const s = window.shown.at(-1)
  return s !== undefined && JSON.stringify(s && { rows: s.rows, columns: s.columns }) === w
}, JSON.stringify(want)).then(() => true, () => false)
check('before a table is open, what is shown is null', await p.evaluate(() => window.before), [null, null, null])
check('onChange hears the table being drawn', await lastShown({ rows: 3, columns: ['id', 'name', 'score'] }), true)
check('getColumns names and types the columns', await p.evaluate(() => window.vd.getColumns().map((c) => [c.name, c.type, c.marker])),
  [['id', 'integer', false], ['name', 'text', false], ['score', 'number', false]])
await p.evaluate(() => window.vd.viewer.addWhere('id >= 2'))
check('onChange hears a filter', await lastShown({ rows: 2, columns: ['id', 'name', 'score'] }), true)
const d = await p.evaluate(() => {
  const view = window.vd.getView()
  const rows = window.vd.getRows()
  view[0] = 99 // a copy: the viewer's own is untouched
  return { view: Array.from(window.vd.getView()), typed: view instanceof Uint32Array, rows, one: window.vd.getRows({ start: 1, limit: 1 }).rows, total: window.shown.at(-1).total }
})
check('getView is the filtered rows, as a copy', [d.view, d.typed, d.total], [[1, 2], true, 3])
check('getRows gives their values', [d.rows.columns, d.rows.rows, d.rows.total], [['id', 'name', 'score'], [[2, 'bob', null], [3, 'cy', 4]], 2])
check('getRows takes a slice', d.one, [[3, 'cy', 4]])
check('getRows can be opened again', await p.evaluate(async () => {
  await window.vd.openTable(window.vd.getRows(), { name: 'copy' })
  return [window.vd.getColumns().map((c) => c.type), window.vd.getRows().rows]
}), [['integer', 'text', 'integer'], [[2, 'bob', null], [3, 'cy', 4]]])
check('onChange hears a new tab', await p.waitForFunction(() => window.shown.at(-1).name === 'copy').then(() => true, () => false), true)
await p.evaluate(() => window.vd.activate(0))
check('onChange hears a tab chosen', await p.waitForFunction(() => window.shown.at(-1).name === 'people').then(() => true, () => false), true)
check('closing the last tab reports null', await p.evaluate(async () => {
  window.vd.closeTab(1)
  window.vd.closeTab(0)
  await new Promise((r) => setTimeout(r, 200))
  return [window.shown.at(-1), window.vd.getView()]
}), [null, null])
check('the function onChange returns stops it', await p.evaluate(async (table) => {
  const n = window.shown.length
  window.stop()
  await window.vd.openTable(table, { name: 'again' })
  await new Promise((r) => setTimeout(r, 200))
  const same = window.shown.length === n
  window.vd.destroy()
  return same
}, TABLE), true)

// ---- calculated columns, as an embedding page sees them ----------------------------
{
  const e = await p.evaluate(async (table) => {
    const el = document.createElement('div')
    el.className = 'box'
    document.body.append(el)
    const v = Plank.mount(el, {}, { storagePrefix: 'calctest.', allowOpen: false })
    await v.openTable(table, { name: 'people' })
    el.querySelector('.pqv-pcalc').click()
    const panel = el.querySelector('.pqv-calcpanel')
    const set = (sel, text) => { const box = panel.querySelector(sel); box.value = text; box.dispatchEvent(new Event('input')) }
    set('input', 'double')
    set('textarea', 'score * 2')
    const wait = (ms) => new Promise((r) => setTimeout(r, ms))
    await wait(400)
    panel.querySelector('.pqv-primary').click()
    await wait(900)
    const out = {
      columns: v.getColumns().map((c) => [c.name, c.type, c.marker, c.calculated]),
      rows: v.getRows().rows,
      keys: Object.keys(localStorage).filter((k) => k.includes('calc.')).map((k) => k.replace(/[0-9a-f]{8}$/, '#')),
    }
    await v.clearSaved({ confirm: false })
    out.after = [v.getColumns().length, Object.keys(localStorage).filter((k) => k.startsWith('calctest.')).length]
    v.destroy()
    el.remove()
    return out
  }, TABLE)
  check('getColumns says which columns were calculated', e.columns,
    [['id', 'integer', false, false], ['name', 'text', false, false], ['score', 'number', false, false], ['double', 'integer', false, true]])
  check('getRows gives their values', e.rows, [[1, 'ann', 2.5, 5], [2, 'bob', null, null], [3, 'cy', 4, 8]])
  check('formulas are kept under the page\'s own prefix', e.keys, ['calctest.calc.#'])
  check('clearSaved takes them away', e.after, [3, 0])
}

// ---- cross-tables in an embedded viewer ------------------------------------------
{
  const e = await p.evaluate(async () => {
    const box = () => {
      const el = document.createElement('div')
      el.className = 'box'
      document.body.append(el)
      return el
    }
    const table = { columns: [{ name: 'team', values: ['a', 'a', 'b', 'b', 'b'] }, { name: 'won', values: [true, false, true, true, null] }, { name: 'points', values: [1, 2, 3, 4, null] }] }
    const wait = (ms) => new Promise((r) => setTimeout(r, ms))
    const crossBtn = (el) => Array.from(el.querySelectorAll('.pqv-counts-tools button')).filter((b) => b.textContent === 'Cross-table').length
    const out = {}
    // no more tabs wanted: no cross-tables, unless asked for
    out.buttons = []
    for (const opts of [{ allowOpen: false }, { allowOpen: false, crossTable: true }, {}, { crossTable: false }]) {
      const el = box()
      const v = Plank.mount(el, {}, { remember: false, ...opts })
      await v.openTable(table, { name: 't' })
      out.buttons.push(crossBtn(el))
      // a view with a cross-table opens only its rows where there are none
      const { views } = el.querySelector('.pqv').plank
      views.save('v', { rows: 'team', cols: 'won' })
      await views.apply('v')
      out.opened = (out.opened || []).concat(v.tabs.length)
      v.destroy()
      el.remove()
    }
    const el = box()
    const v = Plank.mount(el, { theme: 'dark', minimal: true }, { remember: false, allowOpen: false, crossTable: true })
    const shown = []
    v.onChange((s) => shown.push(s))
    await v.openTable(table, { name: 'games' })
    await v.openTable(table, { name: 'other' })
    v.activate(0)
    await wait(200)
    Array.from(el.querySelectorAll('.pqv-counts-tools button')).find((b) => b.textContent === 'Cross-table').click()
    await wait(250)
    out.tabs = v.tabs
    out.active = v.active
    out.view = v.getView()
    out.columns = v.getColumns().map((c) => [c.name, c.type])
    out.rows = v.getRows()
    out.heard = shown.at(-1)
    out.theme = v.viewer.tabStrip.closest('.pqv').dataset.theme
    out.toolbar = el.querySelector('.pqv-cross .pqv-toolbar').offsetHeight > 0
    // a filter set on the data tab by the page, while the cross-table is open
    await el.querySelector('.pqv').plank.addWhere("team = 'b'")
    await wait(250)
    out.followed = v.getRows().rows
    v.setTheme('starship')
    out.themes = Array.from(el.querySelectorAll('.pqv'), (r) => r.dataset.theme)
    // closing the data takes its cross-table with it, and leaves the other tab open
    v.closeTab(0)
    await wait(200)
    out.left = [v.tabs.map((t) => t.name), v.active, v.getRows().total]
    v.destroy()
    el.remove()
    return out
  })
  check('crossTable follows allowOpen unless given', e.buttons, [0, 1, 1, 0])
  check('and so do the cross-tables of views', e.opened, [1, 2, 2, 1])
  check('a cross-table is a tab of its own kind', [e.tabs, e.active], [[{ name: 'games', closable: true, kind: 'table' }, { name: 'other', closable: true, kind: 'table' }, { name: 'team × won', closable: true, kind: 'crossTable' }], 2])
  check('getView is null there: its rows are not rows of the data', e.view, null)
  check('getColumns and getRows give the figures', [e.columns, e.rows.rows, e.rows.total],
    [[['team', 'text'], ['FALSE', 'integer'], ['TRUE', 'integer'], ['NA', 'integer'], ['Total', 'integer']], [['a', 1, 1, 0, 2], ['b', 0, 2, 1, 3], ['Total', 1, 3, 1, 5]], 3])
  check('onChange hears it', e.heard, { tab: 2, name: 'team × won', kind: 'crossTable', columns: ['team', 'FALSE', 'TRUE', 'NA', 'Total'], rows: 3, total: 3 })
  check('it takes the theme, and keeps its controls in the minimal view', [e.theme, e.toolbar], ['dark', true])
  check('it follows a filter set while it is open', e.followed, [['b', 2, 1, 3], ['Total', 2, 1, 3]])
  check('setTheme reaches it', e.themes, ['starship', 'starship', 'starship'])
  check('closing the data closes its cross-table, not the other tab', e.left, [['other'], 0, 5])
}

// ---- QR codes, unless the page leaves them out ----------------------------------
{
  const q = await p.evaluate(async () => {
    const out = []
    for (const opts of [{}, { qrCode: false }]) {
      const el = document.createElement('div')
      el.style.cssText = 'height:420px;width:900px;position:relative'
      document.body.append(el)
      const v = Plank.mount(el, {}, { remember: false, allowOpen: false, ...opts })
      await v.openTable({ columns: [{ name: 'a', values: ['x', 'y'] }] }, { name: 't' })
      Array.from(el.querySelectorAll('.pqv-toolbar .pqv-btn')).find((b) => b.textContent === 'Export').click()
      const items = Array.from(el.querySelectorAll('.pqv-export-item'), (b) => b.dataset.format)
      const root = el.querySelector('.pqv')
      root.plank.grid.closePop()
      root.plank.grid.scroller.focus()
      root.plank.grid.scroller.dispatchEvent(new KeyboardEvent('keydown', { key: 'q', bubbles: true }))
      out.push([items.includes('qr'), items.length, el.querySelectorAll('.pqv-qr').length])
      v.destroy()
      el.remove()
    }
    return out
  })
  check('QR codes are on unless qrCode is false', q, [[true, 6, 1], [false, 5, 0]])
}

// ---- default storage and the 0.14 shell still work ----------------------------
const c = await p.evaluate(async () => {
  const el = document.getElementById('c')
  Plank.mount(el, { title: 'C', theme: 'dark' })
  await el.pqshell.openFiles([new File(['a\n1\n'], 'old.csv')])
  return { theme: el.querySelector('.pqv').dataset.theme, plus: el.querySelectorAll('.pqv-tabopen').length, tabs: el.pqshell.tabs.length }
})
check('without options the reader\'s saved theme wins over the author\'s', c.theme, 'starship')
check('el.pqshell.openFiles still works; + shown by default', [c.tabs, c.plus], [1, 1])
check('no migration marker is written when there is nothing to migrate', (await keys()).includes('plank.migrated'), false)

// ---- Plank.ui ----------------------------------------------------------------
const u = await p.evaluate(() => {
  const bar = document.getElementById('bar')
  const out = []
  const btn = Plank.ui.themeButton({ dark: false, onChange: (d) => out.push(d) })
  const reset = Plank.ui.resetButton(() => out.push('reset'))
  bar.append(btn, reset)
  btn.click()
  reset.click()
  const badge = Plank.ui.localBadge(bar, { storedItems: () => ['theme'], clearData: () => out.push('clear') })
  const size = btn.getBoundingClientRect().width
  badge.element.open = true
  const text = bar.querySelector('.pqv-ui-local-panel').textContent
  return { out, label: btn.getAttribute('aria-label'), size, badge: bar.querySelector('.pqv-ui-local-summary').textContent, stored: /Stored in this browser: theme/.test(text) }
})
check('themeButton toggles and reports', [u.out, u.label], [[true, 'reset'], 'Switch to light theme'])
check('buttons are 28px', u.size, 28)
check('local badge shows local and what is stored', [u.badge, u.stored], ['local', true])

// ---- destroy ------------------------------------------------------------------
check('destroy empties the element', await p.evaluate(() => { window.va.destroy(); return document.getElementById('a').children.length }), 0)

check('no console errors', errors, [])
const passed = results.filter(Boolean).length
console.log(`\n${engine} embed: ${passed}/${results.length} checks passed`)
await browser.close()
server.close()
process.exit(passed === results.length ? 0 : 1)
