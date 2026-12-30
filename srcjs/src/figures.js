// One figure for a whole column over the rows on screen: the summary row at
// the foot of the table. Everything here is pure: a column and a view in, a
// number and its text out.

import { formatNumber, formatNumberAs, formatDate, formatDateTime } from './format.js'
import { columnStats } from './store.js'

const NUMBER = [
  ['mean', 'Mean'], ['median', 'Median'], ['sum', 'Sum'], ['min', 'Min'], ['max', 'Max'],
  ['missing', 'Missing'], ['distinct', 'Distinct'],
]
const TIME = [
  ['min', 'Earliest'], ['max', 'Latest'], ['median', 'Median'], ['missing', 'Missing'], ['distinct', 'Distinct'],
]
const LOGICAL = [['mean', '% TRUE'], ['sum', 'Number TRUE'], ['missing', 'Missing']]
const TEXT = [['distinct', 'Distinct'], ['missing', 'Missing']]
const NONE = ['none', 'None']

/** Every figure a column can show, by the names R and saved views use. */
export const FIGURES = new Set(NUMBER.map(([key]) => key).concat('none'))

/** The figures that make sense for a column: [key, label], the usual one first. */
export function figureChoices(col) {
  if (col.error) return [NONE]
  const list = col.type === 'number' ? NUMBER
    : col.type === 'date' || col.type === 'datetime' ? TIME
      : col.type === 'boolean' ? LOGICAL : TEXT
  return list.concat([NONE])
}

/** The figure a column shows: the one chosen if it suits the column, else its usual one. */
export function figureFor(col, chosen) {
  const list = figureChoices(col)
  return list.some(([key]) => key === chosen) ? chosen : list[0][0]
}

/** A figure's name in full, as in the menu: "Earliest". */
export function figureLabel(col, stat) {
  const found = figureChoices(col).find(([key]) => key === stat)
  return found ? found[1] : ''
}

/** Its short name, for the cell under a column. */
export function figureShort(col, stat) {
  if (stat === 'none') return ''
  if (col.type === 'boolean' && (stat === 'mean' || stat === 'sum')) return 'TRUE'
  return NUMBER.find(([key]) => key === stat)[1]
}

// Which value each row holds, as small whole numbers (-1 where missing), so
// counting the distinct values of a view is one pass. Built once per column.
function valueIds(col) {
  if (col.type === 'category') return { ids: col.codes, k: col.levels.length }
  if (col._ids) return col._ids
  const n = col.n
  const src = col.num || col.str
  const ids = new Int32Array(n)
  const index = new Map()
  for (let i = 0; i < n; i++) {
    if (col.isNull[i]) {
      ids[i] = -1
      continue
    }
    let id = index.get(src[i])
    if (id === undefined) {
      id = index.size
      index.set(src[i], id)
    }
    ids[i] = id
  }
  col._ids = { ids, k: index.size }
  return col._ids
}

/**
 * The k-th smallest value (from 0) of `a`, found by partitioning in place:
 * afterwards nothing before position k is larger than it.
 */
function selectNth(a, k) {
  let lo = 0
  let hi = a.length - 1
  while (lo < hi) {
    // The middle of three keeps sorted input fast.
    const mid = (lo + hi) >> 1
    const x = a[lo]
    const y = a[mid]
    const z = a[hi]
    const pivot = x < y ? (y < z ? y : x < z ? z : x) : (x < z ? x : y < z ? z : y)
    let i = lo
    let j = hi
    while (i <= j) {
      while (a[i] < pivot) i++
      while (a[j] > pivot) j--
      if (i <= j) {
        const t = a[i]
        a[i++] = a[j]
        a[j--] = t
      }
    }
    if (k <= j) hi = j
    else if (k >= i) lo = i
    else break
  }
  return a[k]
}

function median(a) {
  const k = a.length >> 1
  const high = selectNth(a, k)
  if (a.length & 1) return high
  let low = -Infinity
  for (let i = 0; i < k; i++) if (a[i] > low) low = a[i]
  return (low + high) / 2
}

/**
 * One figure of a column over the rows of `view`. Missing values are left
 * out, as R's na.rm = TRUE does.
 * @returns {{ value: number|null, valid: number }} `valid` is the number of rows with a value;
 *   the figure is null when there are none to work it out from
 */
export function columnFigure(col, view, stat) {
  const m = view.length
  const nul = col.isNull
  if (stat === 'missing' || stat === 'distinct') {
    let missing = 0
    // Every row, in whatever order: the column list knows these already.
    if (m === col.n) missing = col.nullCount
    else for (let r = 0; r < m; r++) missing += nul[view[r]]
    const valid = m - missing
    if (stat === 'missing') return { value: missing, valid }
    if (m === col.n) return { value: columnStats(col).distinct, valid }
    const { ids, k } = valueIds(col)
    const seen = new Uint8Array(k)
    let value = 0
    for (let r = 0; r < m; r++) {
      const id = ids[view[r]]
      if (id >= 0 && !seen[id]) {
        seen[id] = 1
        value++
      }
    }
    return { value, valid }
  }
  const num = col.num
  let valid = 0
  let value = 0
  if (stat === 'median') {
    const vals = new Float64Array(m)
    for (let r = 0; r < m; r++) {
      const v = num[view[r]]
      if (v === v) vals[valid++] = v
    }
    value = valid ? median(vals.subarray(0, valid)) : null
  } else if (stat === 'min' || stat === 'max') {
    value = stat === 'min' ? Infinity : -Infinity
    for (let r = 0; r < m; r++) {
      const v = num[view[r]]
      if (v !== v) continue
      valid++
      if (stat === 'min' ? v < value : v > value) value = v
    }
  } else {
    for (let r = 0; r < m; r++) {
      const v = num[view[r]]
      if (v !== v) continue
      valid++
      value += v
    }
    if (stat === 'mean') value /= valid
  }
  return { value: valid ? value : null, valid }
}

/** The text of a figure. `fmt` is the column's own number format, if it has one. */
export function formatFigure(col, stat, value, fmt = null) {
  if (value === null) return '–'
  if (stat === 'missing' || stat === 'distinct') return value.toLocaleString()
  switch (col.type) {
    case 'date': return formatDate(value)
    case 'datetime': return formatDateTime(stat === 'median' ? Math.round(value / 1000) * 1000 : value, col.zone)
    case 'boolean': return stat === 'mean' ? (value * 100).toFixed(1) + '%' : value.toLocaleString()
    default: {
      // Like the column's own numbers, but a total always gets its commas.
      const big = stat === 'sum' || !!(fmt && fmt.big)
      if (fmt && fmt.decimals != null) return formatNumberAs(value, col.digits, { decimals: fmt.decimals, big })
      if (stat === 'min' || stat === 'max') return formatNumberAs(value, col.digits, { decimals: null, big })
      const size = Math.abs(value)
      if (!Number.isFinite(value) || size >= 1e15 || (size > 0 && size < 1e-4)) return formatNumber(value, 6)
      return formatNumberAs(+(size < 1 ? value.toPrecision(4) : value.toFixed(2)), 17, { decimals: null, big })
    }
  }
}
