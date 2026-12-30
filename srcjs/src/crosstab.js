// The cross-table tab: a data tab's rows spread over the values of two
// columns, with totals. It follows that tab's filters, and clicking a cell
// goes back there to show the rows behind it. pivot.js does the counting.

import { h } from './dom.js'
import { readAppearance, applyAppearance } from './appearance.js'
import { BINS, STATS, defaultBin, groupKey } from './summary.js'
import {
  SHARES, MAX_COLS, needsValue, buildPivot, sortPivotRows, cellFormat, pivotColumns, pivotText, pivotCondition,
  cleanCross, orderFrom, sortText,
} from './pivot.js'
import { tableToColumns } from './table.js'
import { buildColumn, columnProblem } from './store.js'
import { VALUE_TAGS, csvField } from './counts.js'

const PAGE = 300
const READABLE = 40 // groups of a date column that still read well across a page
const SHOW_LABEL = Object.fromEntries(SHARES.concat(STATS))
const SWAP_ICON = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M3 5.5h9M9.5 3 12 5.5 9.5 8M13 10.5H4M6.5 8 4 10.5 6.5 13"/></svg>'

/** As in the Counts panel, but dates by the finest of day, month and year that still reads. */
function startBin(col) {
  if (col.type !== 'date' && col.type !== 'datetime') return defaultBin(col)
  return [defaultBin(col), 'month'].find((bin) => groupKey(col, bin).k <= READABLE) || 'year'
}

/**
 * @param {HTMLElement} el the tab's root element
 * @param {object} config { rows, cols, bins: [rows, cols], show, value, totals, sort }, by column name; see cleanCross()
 * @param {object} ctx from the shell
 * @param {object} ctx.source the data tab's viewer: { ds, state, fields(), getCol(name), formatOf(name),
 *   copyText(text), download(blob, name), undo() }
 * @param {() => string} ctx.sourceName its name, as on its tab
 * @param {object} ctx.store saved settings
 * @param {object} ctx.override what the embedding page set: { look }
 * @param {object} ctx.x the author's starting choices (theme, font...)
 * @param {boolean} ctx.standalone the viewer fills a page of its own
 * @param {(cond: string) => Promise} ctx.drill show the rows a condition selects, in the data tab
 * @param {(table: object, name: string, title: string) => void} ctx.openTable
 * @param {(name: string, title: string) => void} ctx.onName the tab's name changed
 * @param {() => void} ctx.onShown the table shown changed
 * @param {(name: string) => void} [ctx.saveView] keep this setup in a view of the data tab, offering that name
 */
export function mountCrossTable(el, config, ctx) {
  const { source } = ctx
  const cfg = { rows: null, cols: null, bins: [null, null], show: 'count', value: null, totals: true, ...config }
  cfg.bins = (cfg.bins || []).concat([null, null]).slice(0, 2)
  const order = { by: 'key', dir: 'asc' }
  let wanted = cfg.sort || null // an order asked for by its column's heading, until the columns are known
  delete cfg.sort
  let limit = PAGE
  let token = 0
  let dead = false
  let shown = null // { pivot, rows, cols, format }
  let asTable = null
  let drilled = null // the data tab's rows just after a figure was clicked here

  el.classList.add('pqv', 'pqv-cross')
  if (ctx.standalone) {
    el.classList.add('pqv-standalone')
    el.style.setProperty('--pqv-top', Math.max(0, Number(ctx.x.top_offset) || 0) + 'px')
  }
  const media = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null
  const paint = () => applyAppearance(el, { ...readAppearance(ctx.store.get, ctx.x), ...ctx.override.look }, !!(media && media.matches))
  paint()
  if (media && media.addEventListener) media.addEventListener('change', paint)

  // ---- controls ---------------------------------------------------------------
  const select = (label) => h('select', { class: 'pqv-input', 'aria-label': label })
  const rowSel = select('Rows')
  const rowBin = select('Group the rows by')
  const colSel = select('Columns')
  const colBin = select('Group the columns by')
  const showSel = select('Show')
  const valueSel = select('Value column')
  const word = (text) => h('span', { class: 'pqv-cross-word', text })
  const swapBtn = h('button', { class: 'pqv-btn pqv-icon', type: 'button', title: 'Swap rows and columns', 'aria-label': 'Swap rows and columns' })
  swapBtn.innerHTML = SWAP_ICON
  const totalsBtn = h('button', { class: 'pqv-toggle', type: 'button', text: 'Totals', title: 'Show or hide the totals', 'aria-pressed': 'true' })
  const copyBtn = h('button', { class: 'pqv-btn', type: 'button', text: 'Copy', title: 'Copy the whole cross-table as tab-separated text, for a spreadsheet' })
  const csvBtn = h('button', { class: 'pqv-btn', type: 'button', text: 'CSV', title: 'Save the whole cross-table as a CSV file' })
  const tableBtn = h('button', {
    class: 'pqv-btn', type: 'button', text: 'Open as table',
    title: 'Open these figures as an ordinary table in a new tab, to sort, filter or export to any format. It does not follow the filters.',
  })
  const saveBtn = h('button', {
    class: 'pqv-btn', type: 'button', text: 'Save view', hidden: !ctx.saveView,
    title: 'Save this cross-table, with the columns and filters of its data tab, under Views',
  })
  showSel.append(
    ...SHARES.map(([value, text]) => h('option', { value, text })),
    h('optgroup', { label: 'Of a number column' }, STATS.map(([value, text]) => h('option', { value, text }))))
  const title = h('div', { class: 'pqv-title' })
  const note = h('div', { class: 'pqv-cross-note', role: 'status' })
  const backBtn = h('button', { class: 'pqv-link', type: 'button', text: 'Undo filter', hidden: true,
    title: 'Take off the filter that clicking a figure added to the data tab' })
  const tabStrip = h('div', { class: 'pqv-tabs', role: 'tablist', 'aria-label': 'Open data', hidden: true })
  const table = h('table', { class: 'pqv-cross-table', role: 'grid' })
  const msg = h('div', { class: 'pqv-cross-msg', hidden: true })
  const body = h('div', { class: 'pqv-cross-body' }, table, msg)
  const more = h('button', { class: 'pqv-link', type: 'button', hidden: true })
  const count = h('span')
  const foot = h('div', { class: 'pqv-cross-foot' }, count, more,
    h('span', { class: 'pqv-cross-hint', text: 'Click a figure to see its rows in the data tab.' }))
  el.append(
    h('div', { class: 'pqv-header' }, h('div', { class: 'pqv-heading' }, title, note, backBtn)),
    h('div', { class: 'pqv-toolbar' },
      h('span', { class: 'pqv-cross-pick' }, word('Rows'), rowSel, rowBin),
      swapBtn,
      h('span', { class: 'pqv-cross-pick' }, word('Columns'), colSel, colBin),
      h('span', { class: 'pqv-cross-pick' }, word('Show'), showSel, valueSel),
      totalsBtn,
      h('div', { class: 'pqv-tright' }, copyBtn, csvBtn, tableBtn, saveBtn)),
    body, foot, tabStrip)

  const fields = () => source.fields()
  const numberFields = () => fields().filter((f) => VALUE_TAGS.has(f.tag))
  // The first number column in the data tab's table that is not already used.
  const defaultValue = () => {
    const free = numberFields().filter((f) => f.name !== cfg.rows && f.name !== cfg.cols)
    const inTable = new Set(source.state.cols.map((c) => c.name))
    const pick = free.find((f) => f.tag !== 'lgl' && inTable.has(f.name)) || free.find((f) => inTable.has(f.name)) || free[0] || numberFields()[0]
    return pick ? pick.name : null
  }
  const fillFields = () => {
    const list = fields()
    const names = new Set(list.map((f) => f.name))
    if (!names.has(cfg.rows)) {
      cfg.rows = list.length ? list[0].name : null
      cfg.bins[0] = null
    }
    if (cfg.cols && !names.has(cfg.cols)) {
      cfg.cols = null
      cfg.bins[1] = null
    }
    const numbers = numberFields()
    if (cfg.value && !numbers.some((f) => f.name === cfg.value)) cfg.value = null
    if (needsValue(cfg.show) && !cfg.value) cfg.value = defaultValue()
    if (needsValue(cfg.show) && !cfg.value) cfg.show = 'count'
    const fill = (sel, options, none, value) => {
      sel.textContent = ''
      if (none) sel.append(h('option', { value: '', text: none }))
      for (const f of options) sel.append(h('option', { value: f.name, text: f.name }))
      sel.value = value || ''
    }
    fill(rowSel, list, null, cfg.rows)
    fill(colSel, list, '(none)', cfg.cols)
    fill(valueSel, numbers, null, cfg.value)
    showSel.querySelector('optgroup').disabled = !numbers.length
    showSel.value = cfg.show
    valueSel.hidden = !needsValue(cfg.show)
    swapBtn.disabled = !cfg.cols
    totalsBtn.setAttribute('aria-pressed', String(cfg.totals))
    // With one column there is only the total to show.
    totalsBtn.disabled = !cfg.cols
  }
  const fillBins = (sel, col, k) => {
    const bins = col && BINS[col.type]
    sel.hidden = !bins
    if (!bins) return 'value'
    if (!bins.some(([key]) => key === cfg.bins[k])) cfg.bins[k] = startBin(col)
    sel.textContent = ''
    for (const [value, text] of bins) sel.append(h('option', { value, text }))
    sel.value = cfg.bins[k]
    return cfg.bins[k]
  }

  const by = () => (cfg.cols ? `${cfg.rows} × ${cfg.cols}` : String(cfg.rows))
  const what = () => (needsValue(cfg.show) ? `${SHOW_LABEL[cfg.show]} ${cfg.value}` : SHOW_LABEL[cfg.show])
  const describe = () => `${what()}: ${by()}`

  // ---- working it out -----------------------------------------------------------
  const fail = (text) => {
    shown = null
    asTable = null
    table.textContent = ''
    msg.textContent = text
    msg.hidden = false
    count.textContent = ''
    more.hidden = true
    for (const b of [copyBtn, csvBtn, tableBtn, saveBtn]) b.disabled = true
    ctx.onShown()
  }
  const timings = {}
  /** Count again over the rows the data tab shows now. */
  const update = async () => {
    const now = ++token
    fillFields()
    title.textContent = describe()
    title.title = describe()
    ctx.onName(by(), `Cross-table of ${ctx.sourceName()}: ${describe()}`)
    if (!cfg.rows) return fail('There are no columns to count by.')
    let cols
    try {
      cols = await Promise.all([cfg.rows, cfg.cols, needsValue(cfg.show) ? cfg.value : null].map((name) => (name ? source.getCol(name) : null)))
    } catch (err) {
      if (now === token) fail(String((err && err.message) || err))
      return
    }
    if (now !== token || dead) return
    const bad = cols.find((c) => c && c.error)
    if (bad) return fail(columnProblem(bad))
    const [rowCol, colCol, valueCol] = cols
    const t = performance.now()
    const rowKey = groupKey(rowCol, fillBins(rowBin, rowCol, 0))
    const colKey = colCol ? groupKey(colCol, fillBins(colBin, colCol, 1)) : null
    if (!colCol) colBin.hidden = true
    const view = source.state.view
    const pivot = buildPivot(view, rowKey, colKey, cfg.show, valueCol)
    const drawn = pivot.cols.slice(0, MAX_COLS)
    saveBtn.disabled = false
    if (wanted) {
      Object.assign(order, orderFrom(wanted, pivot))
      wanted = null
    }
    if (typeof order.by === 'number' && !drawn.includes(order.by)) Object.assign(order, { by: 'key', dir: 'asc' })
    shown = { pivot, cols: drawn, format: cellFormat(pivot, drawn, valueCol ? source.formatOf(valueCol.name) : null) }
    timings.count = performance.now() - t
    const all = source.ds.n
    note.textContent = `${ctx.sourceName()}: ${view.length === all ? '' : view.length.toLocaleString() + ' of '}${all.toLocaleString()} rows`
    note.title = 'Follows the filters of that tab'
    // Only while the click is the last thing that changed the rows there.
    backBtn.hidden = view !== drilled
    msg.hidden = view.length > 0
    msg.textContent = 'No rows match the current filters.'
    for (const b of [copyBtn, csvBtn, tableBtn]) b.disabled = !view.length
    draw()
  }

  // ---- drawing --------------------------------------------------------------------
  const draw = () => {
    const { pivot, cols, format } = shown
    const { rowKey, colKey } = pivot
    asTable = null
    shown.rows = sortPivotRows(pivot, order.by, order.dir)
    // One column down the side has only its total to show.
    const totalCol = cfg.totals || !colKey
    const totalRow = cfg.totals || !colKey
    const at = table.contains(document.activeElement) ? place(document.activeElement) : null
    const na = (id) => (id < 0 ? ' pqv-isna' : '')
    const sorter = (key, text, id = 0) => {
      const on = order.by === key
      const th = h('th', { scope: 'col', 'aria-sort': on ? (order.dir === 'asc' ? 'ascending' : 'descending') : null },
        h('button', { type: 'button', class: 'pqv-cross-sort' + na(id), title: `${text}\nClick to sort the rows by this`, onclick: () => sortBy(key) },
          h('span', { class: 'pqv-cross-label', text }), on ? h('span', { 'aria-hidden': 'true', text: order.dir === 'asc' ? '▲' : '▼' }) : null))
      return th
    }
    const span = colKey && cols.length ? 2 : null
    const corner = sorter('key', rowKey.col.name)
    corner.classList.add('pqv-cross-side')
    const total = totalCol ? sorter('total', colKey ? 'Total' : what()) : null
    if (total) total.classList.add('pqv-cross-total')
    for (const th of [corner, total]) if (th && span) th.setAttribute('rowspan', span)
    const head = h('thead', null, h('tr', null, corner,
      span ? h('th', { class: 'pqv-cross-group', scope: 'colgroup', colspan: cols.length, text: colKey.col.name }) : null, total))
    if (span) head.append(h('tr', { class: 'pqv-cross-labels' }, cols.map((b) => sorter(b, colKey.label(b), b))))

    const cell = (c, cls = '') => {
      const text = format(c)
      const none = !c || (c.value === 0 && pivot.show === 'count')
      return h('td', { class: (cls + (none ? ' pqv-cross-none' : '') + (c && c.value === null ? ' pqv-isna' : '')).trim() || null, role: 'gridcell', tabindex: '-1', text })
    }
    const rows = h('tbody')
    const n = Math.min(shown.rows.length, limit)
    for (let r = 0; r < n; r++) {
      const a = shown.rows[r]
      const label = rowKey.label(a)
      rows.append(h('tr', null,
        h('th', { class: 'pqv-cross-side' + na(a), scope: 'row', role: 'rowheader', tabindex: '-1', text: label === '' ? '(empty)' : label }),
        cols.map((b) => cell(pivot.cell(a, b))),
        totalCol ? cell(pivot.rowTotal(a), 'pqv-cross-total') : null))
    }
    table.replaceChildren(head, rows)
    if (totalRow && shown.rows.length) {
      table.append(h('tfoot', null, h('tr', null,
        h('th', { class: 'pqv-cross-side', scope: 'row', role: 'rowheader', text: 'Total' }),
        cols.map((b) => cell(pivot.colTotal(b))),
        totalCol ? cell(pivot.all, 'pqv-cross-total pqv-cross-all') : null)))
    }
    table.setAttribute('aria-label', describe())
    // Tab reaches one cell; the arrow keys move from there.
    const first = at && cellAt(at.r, at.c) ? cellAt(at.r, at.c) : cellAt(0, colKey && cols.length ? 1 : 0)
    if (first) {
      first.tabIndex = 0
      if (at) first.focus({ preventScroll: true })
    }
    const plural = (k, word) => `${k.toLocaleString()} ${word}${k === 1 ? '' : 's'}`
    const wide = pivot.cols.length > cols.length
    count.textContent = [
      shown.rows.length > n ? `Showing ${n.toLocaleString()} of ${plural(shown.rows.length, 'row')}.` : colKey ? `${plural(shown.rows.length, 'row')} × ${plural(pivot.cols.length, 'column')}.` : `${plural(shown.rows.length, 'row')}.`,
      wide ? `Only the first ${MAX_COLS} columns are drawn${cfg.totals ? '; the totals cover them all' : ''}.` : '',
    ].filter(Boolean).join(' ')
    more.hidden = shown.rows.length <= n
    more.textContent = `Show ${Math.min(PAGE, shown.rows.length - n).toLocaleString()} more`
    ctx.onShown()
  }
  const sortBy = (key) => {
    if (order.by === key) order.dir = order.dir === 'asc' ? 'desc' : 'asc'
    else Object.assign(order, { by: key, dir: key === 'key' ? 'asc' : 'desc' })
    draw()
    // The buttons were drawn again: keep the keyboard on the one pressed.
    const on = table.querySelector('th[aria-sort] button')
    if (on) on.focus({ preventScroll: true })
  }

  // ---- cells: the keyboard, and going to their rows ------------------------------------
  // Rows count from the first body row, columns from the row labels (0).
  const lines = () => Array.from(table.querySelectorAll('tbody tr, tfoot tr'))
  const cellAt = (r, c) => {
    const line = lines()[r]
    return line ? line.children[c] || null : null
  }
  const place = (node) => {
    const cell = node.closest && node.closest('tbody th, tbody td, tfoot th, tfoot td')
    return cell && table.contains(cell) ? { r: lines().indexOf(cell.parentElement), c: Array.from(cell.parentElement.children).indexOf(cell) } : null
  }
  /** The group ids behind a cell: { a, b }, each undefined where the cell is a total. */
  const idsAt = ({ r, c }) => {
    const inBody = r < Math.min(shown.rows.length, limit)
    return { a: inBody ? shown.rows[r] : undefined, b: c > 0 && c <= shown.cols.length ? shown.cols[c - 1] : undefined }
  }
  const go = async (node) => {
    const at = place(node)
    if (!at || !shown) return
    const { a, b } = idsAt(at)
    if (a !== undefined && b !== undefined && !shown.pivot.cell(a, b)) return // no rows to show
    const cond = pivotCondition(shown.pivot, a, b)
    if (!cond) return
    await ctx.drill(cond)
    drilled = source.state.view
  }
  const focusCell = (node) => {
    for (const td of table.querySelectorAll('[tabindex="0"]')) td.tabIndex = -1
    node.tabIndex = 0
    node.focus()
  }
  table.addEventListener('click', (e) => go(e.target))
  table.addEventListener('keydown', (e) => {
    const at = place(e.target)
    if (!at || e.ctrlKey || e.metaKey || e.altKey) return
    const last = lines().length - 1
    const wide = lines()[at.r].children.length - 1
    let { r, c } = at
    switch (e.key) {
      case 'ArrowUp': r--; break
      case 'ArrowDown': r++; break
      case 'ArrowLeft': c--; break
      case 'ArrowRight': c++; break
      case 'Home': c = 0; break
      case 'End': c = wide; break
      case 'Enter': case ' ':
        e.preventDefault()
        go(e.target)
        return
      default: return
    }
    e.preventDefault()
    const next = cellAt(Math.max(0, Math.min(last, r)), Math.max(0, Math.min(wide, c)))
    if (next) focusCell(next)
  })
  // The full story of a cell, on hover.
  table.addEventListener('mouseover', (e) => {
    const at = place(e.target)
    if (!at || !shown || e.target.title) return
    const { a, b } = idsAt(at)
    const { pivot, format } = shown
    const c = a === undefined ? (b === undefined ? pivot.all : pivot.colTotal(b)) : b === undefined ? pivot.rowTotal(a) : pivot.cell(a, b)
    const names = [a === undefined ? null : `${pivot.rowKey.col.name}: ${pivot.rowKey.label(a)}`,
      b === undefined ? null : `${pivot.colKey.col.name}: ${pivot.colKey.label(b)}`].filter(Boolean)
    const rows = c ? c.count : 0
    e.target.title = [names.join(', ') || 'Every row shown', pivot.show === 'count' ? null : `${what()}: ${format(c) || 'none'}`,
      `${rows.toLocaleString()} row${rows === 1 ? '' : 's'}`, rows && names.length ? 'Click to see them in the data tab' : null].filter(Boolean).join('\n')
  })

  // ---- acting on the controls ---------------------------------------------------------
  const changed = () => {
    limit = PAGE
    wanted = null
    Object.assign(order, { by: 'key', dir: 'asc' })
    body.scrollTo(0, 0)
    return update()
  }
  rowSel.addEventListener('change', () => { cfg.rows = rowSel.value; cfg.bins[0] = null; changed() })
  colSel.addEventListener('change', () => { cfg.cols = colSel.value || null; cfg.bins[1] = null; changed() })
  rowBin.addEventListener('change', () => { cfg.bins[0] = rowBin.value; changed() })
  colBin.addEventListener('change', () => { cfg.bins[1] = colBin.value; changed() })
  showSel.addEventListener('change', () => { cfg.show = showSel.value; update() })
  valueSel.addEventListener('change', () => { cfg.value = valueSel.value; update() })
  swapBtn.addEventListener('click', () => {
    ;[cfg.rows, cfg.cols] = [cfg.cols, cfg.rows]
    cfg.bins.reverse()
    changed()
  })
  totalsBtn.addEventListener('click', () => {
    cfg.totals = !cfg.totals
    totalsBtn.setAttribute('aria-pressed', String(cfg.totals))
    if (!cfg.totals && order.by === 'total') Object.assign(order, { by: 'key', dir: 'asc' })
    if (shown) draw()
  })
  backBtn.addEventListener('click', async () => {
    await source.undo()
    await update()
  })
  more.addEventListener('click', () => {
    limit += PAGE
    draw()
  })
  // The whole table, in the order shown: every row, not only those drawn.
  const columns = () => pivotColumns(shown.pivot, { rows: shown.rows, cols: shown.cols, totals: cfg.totals, totalLabel: what() })
  const text = (sep) => pivotText(columns()).map((row) => row.map(sep === ',' ? csvField : (s) => s.replace(/[\t\r\n]+/g, ' ')).join(sep)).join('\r\n') + '\r\n'
  const fileName = () => by().replace(/ × /g, '_by_').replace(/[^\w.-]+/g, '_')
  copyBtn.addEventListener('click', async () => {
    const ok = await source.copyText(text('\t'))
    copyBtn.textContent = ok ? 'Copied' : 'Copy failed'
    setTimeout(() => { copyBtn.textContent = 'Copy' }, 1500)
  })
  csvBtn.addEventListener('click', () => source.download(new Blob([text(',')], { type: 'text/csv;charset=utf-8' }), fileName()))
  saveBtn.addEventListener('click', () => ctx.saveView(by()))
  tableBtn.addEventListener('click', () => ctx.openTable({ columns: columns() }, `${by()} (table)`, describe()))

  const api = {
    crossTable: true,
    tabStrip, timings, update,
    ready: update(),
    config: () => ({ ...cfg, bins: cfg.bins.slice() }),
    /** What a view keeps: as config(), with the order, and without the usual groupings. */
    setup: () => {
      const { rowKey, colKey } = shown ? shown.pivot : {}
      const chosen = (key, bin) => (key && BINS[key.col.type] && bin !== startBin(key.col) ? bin : null)
      return cleanCross({
        ...cfg,
        bins: [chosen(rowKey, cfg.bins[0]), chosen(colKey, cfg.bins[1])],
        sort: shown ? sortText(order, shown.pivot) : wanted,
      })
    },
    /** Shows another setup, such as a view's. */
    use: (setup) => {
      const { sort, ...rest } = cleanCross(setup)
      Object.assign(cfg, rest)
      wanted = sort
      limit = PAGE
      body.scrollTo(0, 0)
      return update()
    },
    /** The table shown as store columns, for getColumns() and getRows(). */
    shown: () => {
      if (!shown) return null
      if (!asTable) {
        const cols = tableToColumns({ columns: columns() }).map((c) => buildColumn(c.name, c.values, c.info))
        asTable = { cols, view: Uint32Array.from({ length: cols[0].n }, (_, i) => i) }
      }
      return asTable
    },
    text,
    renameField: (from, to) => {
      if (cfg.rows === from) cfg.rows = to
      if (cfg.cols === from) cfg.cols = to
    },
    refreshLook: paint,
    // Its controls are what it is for, so the minimal view leaves them.
    setMinimal() {},
    forgetSaved: async () => paint(),
    destroy() {
      dead = true
      token++
      if (media && media.removeEventListener) media.removeEventListener('change', paint)
    },
  }
  el.plank = api
  return api
}
