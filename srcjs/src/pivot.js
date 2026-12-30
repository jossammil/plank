// Cross-tables: the rows of a view spread over the values of two columns, with
// totals down the side and along the bottom. Everything here is pure: columns
// and a view in, a table out. crosstab.js draws it.

import { BINS, STATS, countGroups, formatStat, statDecimals } from './summary.js'
import { columnFigure } from './figures.js'

/** What the cells can show that needs no value column: [key, label]. */
export const SHARES = [
  ['count', 'Number of rows'], ['row', '% of row'], ['col', '% of column'], ['all', '% of all rows'],
]
const SHARE_KEYS = new Set(SHARES.map(([key]) => key))

/** True for a statistic of a value column (mean, median...), false for counts and shares. */
export const needsValue = (show) => !SHARE_KEYS.has(show)

const SHOWS = new Set(SHARES.concat(STATS).map(([key]) => key))
const BIN_KEYS = new Set(Object.values(BINS).flat().map(([key]) => key))

/**
 * A cross-table's setup as a view keeps it, or null when it names no column.
 * `sort` is 'rows' (their labels), 'total' or the heading of a column, with '-'
 * in front for the other way round. A null grouping is the usual one.
 */
export function cleanCross(raw) {
  const text = (v) => (typeof v === 'string' && v ? v : null)
  if (!raw || typeof raw !== 'object' || !text(raw.rows)) return null
  const show = SHOWS.has(raw.show) ? raw.show : 'count'
  const bins = Array.isArray(raw.bins) ? raw.bins : []
  return {
    rows: raw.rows,
    cols: text(raw.cols),
    bins: [0, 1].map((k) => (BIN_KEYS.has(bins[k]) ? bins[k] : null)),
    show,
    value: needsValue(show) ? text(raw.value) : null,
    totals: raw.totals !== false,
    sort: text(raw.sort) || 'rows',
  }
}

/** The order a setup's `sort` asks for, as sortPivotRows() takes it: by label when its column is not there. */
export function orderFrom(sort, pivot) {
  const find = (s) => (s === 'rows' ? 'key' : s === 'total' ? 'total'
    : pivot.colKey ? pivot.cols.find((b) => pivot.colKey.label(b) === s) : undefined)
  const up = find(sort)
  if (up !== undefined) return { by: up, dir: 'asc' }
  const down = sort.startsWith('-') ? find(sort.slice(1)) : undefined
  return down === undefined ? { by: 'key', dir: 'asc' } : { by: down, dir: 'desc' }
}

/** The reverse of orderFrom(). */
export function sortText({ by, dir }, pivot) {
  return (dir === 'desc' ? '-' : '') + (by === 'key' ? 'rows' : by === 'total' ? 'total' : pivot.colKey.label(by))
}

/** Columns drawn at most: a wider table cannot be read, or drawn quickly. Totals cover them all. */
export const MAX_COLS = 100

/** Group ids present in some groups, in the key's own order, missing last. */
function inOrder(groups, key) {
  const rank = (id) => (id < 0 ? Infinity : key.rank[id])
  return groups.map((g) => g.a).sort((x, y) => rank(x) - rank(y) || 0)
}

/**
 * Counts the rows of `view` in each combination of one or two group keys.
 *
 * Totals are worked out from the rows themselves, not from the cells, so a
 * total mean is the mean of all its rows and a total median their median.
 *
 * @param {Uint32Array} view row indices
 * @param {object} rowKey groupKey() of the column down the side
 * @param {object|null} colKey groupKey() of the column across the top, or null
 * @param {string} show 'count' | 'row' | 'col' | 'all', or a statistic from STATS
 * @param {object|null} [valueCol] number or logical column the statistic is of
 * @returns {object} { rowKey, colKey, show, valueCol, rows: id[], cols: id[], cell(a, b), rowTotal(a),
 *   colTotal(b), all }. Ids are group ids (-1 = missing). A cell is { count, value }: value is what it
 *   shows, null where there is nothing to show. cell() is null for a combination without rows.
 */
export function buildPivot(view, rowKey, colKey, show, valueCol = null) {
  const stat = needsValue(show) ? show : null
  if (stat && !valueCol) throw new Error('This figure needs a value column.')
  const total = view.length
  const count = (keys) => countGroups(view, keys, stat ? valueCol : null, stat || undefined)
  const rowGroups = count([rowKey])
  const colGroups = colKey ? count([colKey]) : []
  const cells = colKey ? count([rowKey, colKey]) : []

  const rowBy = new Map(rowGroups.map((g) => [g.a, g]))
  const colBy = new Map(colGroups.map((g) => [g.a, g]))
  const width = colKey ? colKey.k + 1 : 1
  const at = (a, b) => (a + 1) * width + b + 1
  const cellBy = new Map(cells.map((g) => [at(g.a, g.b), g]))

  const share = (n, of) => (of ? n / of : null)
  // What a cell shows, from its group and the rows in its row and column.
  const shown = (g, inRow, inCol) => {
    switch (show) {
      case 'count': return g.count
      case 'row': return share(g.count, inRow)
      case 'col': return share(g.count, inCol)
      case 'all': return share(g.count, total)
      default: return g.value
    }
  }
  const make = (g, inRow, inCol) => ({ count: g.count, value: shown(g, inRow, inCol) })
  return {
    rowKey, colKey, show, valueCol,
    rows: inOrder(rowGroups, rowKey),
    cols: colKey ? inOrder(colGroups, colKey) : [],
    cell: (a, b) => {
      const g = cellBy.get(at(a, b))
      return g ? make(g, rowBy.get(a).count, colBy.get(b).count) : null
    },
    rowTotal: (a) => make(rowBy.get(a), rowBy.get(a).count, total),
    colTotal: (b) => make(colBy.get(b), total, colBy.get(b).count),
    all: make({ count: total, value: stat ? columnFigure(valueCol, view, stat).value : null }, total, total),
  }
}

/**
 * The rows of a cross-table in another order: by their label ('key'), their
 * total ('total') or one column's cells (its group id). Rows with nothing to
 * sort by come last either way, and ties keep the label order.
 */
export function sortPivotRows(pivot, by = 'key', dir = 'asc') {
  const { rowKey } = pivot
  const sign = dir === 'desc' ? -1 : 1
  if (by === 'key') {
    const known = pivot.rows.filter((id) => id >= 0)
    if (sign < 0) known.reverse()
    return known.concat(pivot.rows.filter((id) => id < 0))
  }
  const value = new Map(pivot.rows.map((a) => {
    const c = by === 'total' ? pivot.rowTotal(a) : pivot.cell(a, by)
    // No rows counts as none of them, but a mean of no rows is unknown.
    return [a, c ? c.value : needsValue(pivot.show) ? null : 0]
  }))
  const rank = (id) => (id < 0 ? Infinity : rowKey.rank[id])
  return pivot.rows.slice().sort((x, y) => {
    const a = value.get(x)
    const b = value.get(y)
    if (a === null || b === null) return (a === null) - (b === null) || rank(x) - rank(y) || 0
    return sign * (a - b) || rank(x) - rank(y) || 0
  })
}

const percent = (v) => {
  const p = v * 100
  if (p > 0 && p < 0.05) return '<0.1%'
  if (p > 99.95 && p < 100) return '>99.9%'
  return p.toFixed(1) + '%'
}

/**
 * How a cross-table writes its cells: text(cell) for the screen. Statistics
 * share their number of decimals, so they line up. A combination without rows
 * is 0, or blank for a statistic; one without values is NA.
 */
export function cellFormat(pivot, cols, fmt = null) {
  const { show, valueCol } = pivot
  if (!needsValue(show)) {
    const text = show === 'count' ? (v) => v.toLocaleString() : percent
    return (cell) => text(cell ? cell.value || 0 : 0)
  }
  const values = [pivot.all.value]
  for (const b of cols) values.push(pivot.colTotal(b).value)
  // A long table's decimals are read off its first few thousand rows.
  for (const a of pivot.rows.slice(0, 3000)) {
    values.push(pivot.rowTotal(a).value)
    for (const b of cols) {
      const c = pivot.cell(a, b)
      if (c) values.push(c.value)
    }
  }
  // Means and medians of whole numbers need two decimals, not seven digits.
  const cap = show === 'mean' || show === 'median' ? 2 : 6
  const small = values.some((v) => v !== null && v !== 0 && Math.abs(v) < 1)
  const decimals = statDecimals(values, valueCol.digits || 7, small ? 6 : cap)
  // Totals get their commas, as in the summary row.
  if (show === 'sum') fmt = { decimals: fmt ? fmt.decimals : null, big: true }
  return (cell) => (cell ? formatStat(cell.value, valueCol, show, fmt, decimals) : '')
}

/** Plain value for a copy or a file: percentages as numbers from 0 to 100, null where there is none. */
function plainValue(pivot, cell) {
  const { show, valueCol } = pivot
  if (!needsValue(show)) {
    const v = cell ? cell.value || 0 : 0
    return show === 'count' ? v : +(v * 100).toFixed(4)
  }
  if (!cell || cell.value === null) return null
  return valueCol.type === 'boolean' && show === 'mean' ? +(cell.value * 100).toFixed(4) : cell.value
}

/**
 * The whole cross-table as plain columns: the row labels, one column of
 * numbers per group across the top, then the total. A total row comes last.
 * @param {object} pivot from buildPivot()
 * @param {object} opts { rows: ids in display order, cols: ids drawn, totals: boolean, totalLabel }
 * @returns {{ name: string, values: (string|number|null)[] }[]}
 */
export function pivotColumns(pivot, { rows = pivot.rows, cols = pivot.cols, totals = true, totalLabel = 'Total' } = {}) {
  const { rowKey, colKey } = pivot
  const withTotal = totals || !colKey
  const line = (cellOf, total) => rows.map((a) => plainValue(pivot, cellOf(a))).concat(totals ? [plainValue(pivot, total)] : [])
  const out = [{ name: rowKey.col.name, values: rows.map((a) => (a < 0 ? null : rowKey.label(a))).concat(totals ? ['Total'] : []) }]
  for (const b of cols) out.push({ name: colKey.label(b), values: line((a) => pivot.cell(a, b), pivot.colTotal(b)) })
  if (withTotal) out.push({ name: colKey ? 'Total' : totalLabel, values: line((a) => pivot.rowTotal(a), pivot.all) })
  return out
}

/** The same as text rows, header first, for copying or CSV. Missing values are NA. */
export function pivotText(columns) {
  const n = columns[0].values.length
  const out = [columns.map((c) => c.name)]
  for (let r = 0; r < n; r++) out.push(columns.map((c) => (c.values[r] === null ? 'NA' : String(c.values[r]))))
  return out
}

/** WHERE condition for the rows behind a cell. Leave out `a` or `b` for a total. */
export function pivotCondition(pivot, a, b) {
  const parts = []
  if (a !== undefined) parts.push(pivot.rowKey.cond(a))
  if (b !== undefined && pivot.colKey) parts.push(pivot.colKey.cond(b))
  return parts.join(' AND ')
}
