// Saved views: named states of the table (columns and their order, the
// formulas of calculated ones, pinned columns, column filters, search, WHERE
// query, sort, the Counts panel, the summary row and a cross-table) that can be
// switched between. Views are kept per data set in the browser, and a
// report's author can add views from R (see plank_view()).

import { FIGURES } from './figures.js'
import { cleanCross } from './pivot.js'

const SPEC_KEYS = ['na', 'min', 'max', 'minText', 'maxText', 'contains', 'mode', 'caseSensitive', 'bool', 'invert', 'join', 'paused']
const SPEC_DEFAULT = {
  na: 'any', min: null, max: null, minText: '', maxText: '', contains: '', mode: 'contains',
  caseSensitive: false, bool: null, invert: false, join: 'and', paused: false,
}

/** True when a filter spec does nothing and has no options set. */
export function isDefaultSpec(spec) {
  if (spec.codes != null) return false
  for (const k of SPEC_KEYS) {
    if (k === 'paused') continue
    if ((spec[k] ?? SPEC_DEFAULT[k]) !== SPEC_DEFAULT[k]) return false
  }
  return true
}

/**
 * A filter spec as stored in a view: category codes become their level
 * text, so the view survives levels being renumbered (marker columns).
 */
export function specToView(spec, col) {
  const out = {}
  for (const k of SPEC_KEYS) out[k] = spec[k] ?? SPEC_DEFAULT[k]
  out.values = spec.codes == null ? null
    : Array.from(spec.codes).sort((a, b) => a - b).map((c) => (col && col.levels ? col.levels[c] : null)).filter((v) => v != null)
  return out
}

/** The live filter spec for a stored one; level text is matched back to codes. */
export function specFromView(stored, col, emptySpec) {
  const spec = emptySpec()
  for (const k of SPEC_KEYS) if (stored[k] !== undefined) spec[k] = stored[k]
  if (Array.isArray(stored.values) && col && col.levels) {
    const index = new Map(col.levels.map((l, i) => [l, i]))
    spec.codes = new Set(stored.values.map((v) => index.get(v)).filter((c) => c !== undefined))
  }
  return spec
}

/**
 * Builds a view from the viewer's state.
 * @param {object} s { columns, specs: [name, spec][], colOf(name), search, searchRegex,
 *   searchInvert, where, whereInvert, sort: {name, dir}[], pinned: string[], counts,
 *   summary: the summary row's chosen figures by column name, or null when it is off,
 *   calculated: { name, text }[], the formulas the view needs,
 *   cross: the setup of a cross-table (see cleanCross in pivot.js), or null }
 */
export function makeView(name, s) {
  const filters = []
  for (const [col, spec] of s.specs) {
    if (!s.columns.includes(col) || isDefaultSpec(spec)) continue
    filters.push([col, specToView(spec, s.colOf(col))])
  }
  return {
    name,
    columns: s.columns.slice(),
    filters,
    search: s.search || '',
    searchRegex: !!s.searchRegex,
    searchInvert: !!s.searchInvert,
    where: (s.where || '').trim(),
    whereInvert: !!s.whereInvert,
    sort: s.sort.map((x) => ({ name: x.name, dir: x.dir === 'desc' ? 'desc' : 'asc' })),
    pinned: (s.pinned || []).filter((name) => s.columns.includes(name)),
    formats: (s.formats || []).filter(([name]) => s.columns.includes(name))
      .map(([n, f]) => [n, { decimals: f.decimals ?? null, big: !!f.big }])
      .sort((a, b) => (a[0] < b[0] ? -1 : 1)),
    counts: s.counts ? cleanCounts(s.counts) : null,
    summary: cleanSummary(s.summary, s.columns),
    calculated: cleanFormulas(s.calculated),
    cross: cleanCross(s.cross),
  }
}

function cleanFormulas(list) {
  const seen = new Set()
  return (Array.isArray(list) ? list : []).filter((f) => {
    if (!f || typeof f.name !== 'string' || !f.name || typeof f.text !== 'string' || !f.text.trim() || seen.has(f.name)) return false
    seen.add(f.name)
    return true
  }).map(({ name, text }) => ({ name, text }))
}

// The summary row's figures: { income: 'median' }, or {} when each column
// shows its usual one. Null leaves the row as it is.
function cleanSummary(s, columns = null) {
  if (s === true) return {}
  if (!s || typeof s !== 'object' || Array.isArray(s)) return Array.isArray(s) && !s.length ? {} : null
  return Object.fromEntries(Object.entries(s)
    .filter(([name, stat]) => FIGURES.has(stat) && (!columns || columns.includes(name))))
}

// What the bars of the Counts panel measure. Left out when unset, so the
// panel picks its default.
const BARS = new Set(['rows', 'value'])

function cleanCounts(c) {
  if (!c || !Array.isArray(c.by) || !c.by.length || typeof c.by[0] !== 'string') return null
  const out = {
    by: c.by.filter((x) => typeof x === 'string' && x).slice(0, 2),
    bins: Array.isArray(c.bins) ? c.bins.slice(0, 2).map((b) => (typeof b === 'string' ? b : null)) : [],
    value: typeof c.value === 'string' && c.value ? c.value : null,
    stat: typeof c.stat === 'string' ? c.stat : 'mean',
  }
  if (BARS.has(c.bars)) out.bars = c.bars
  return out
}

/**
 * Checks a view read from storage or sent from R, filling in defaults.
 * Returns null when it is not usable.
 */
export function normalizeView(raw) {
  if (!raw || typeof raw !== 'object' || typeof raw.name !== 'string' || !raw.name.trim()) return null
  const strings = (x) => (Array.isArray(x) ? x.filter((v) => typeof v === 'string') : typeof x === 'string' ? [x] : [])
  const filters = Array.isArray(raw.filters)
    ? raw.filters.filter((f) => Array.isArray(f) && typeof f[0] === 'string' && f[1] && typeof f[1] === 'object')
    : []
  const sort = (Array.isArray(raw.sort) ? raw.sort : raw.sort ? [raw.sort] : [])
    .filter((x) => x && typeof x.name === 'string')
    .map((x) => ({ name: x.name, dir: x.dir === 'desc' ? 'desc' : 'asc' }))
  return {
    name: raw.name.trim(),
    columns: raw.columns == null ? null : strings(raw.columns),
    filters,
    search: typeof raw.search === 'string' ? raw.search : '',
    searchRegex: !!raw.searchRegex,
    searchInvert: !!raw.searchInvert,
    where: typeof raw.where === 'string' ? raw.where.trim() : '',
    whereInvert: !!raw.whereInvert,
    sort,
    pinned: strings(raw.pinned),
    formats: Array.isArray(raw.formats)
      ? raw.formats.filter((f) => Array.isArray(f) && typeof f[0] === 'string' && f[1] && typeof f[1] === 'object')
      : null,
    counts: raw.counts == null ? null : cleanCounts(Array.isArray(raw.counts) || typeof raw.counts === 'string'
      ? { by: strings(raw.counts) } : raw.counts),
    summary: cleanSummary(raw.summary),
    calculated: cleanFormulas(raw.calculated),
    cross: cleanCross(raw.cross),
  }
}

/**
 * What decides the rows and columns of a view, as text, so the current
 * state can be matched against saved views. The Counts panel, the summary row
 * and the cross-table are left out.
 */
export function viewSignature(v) {
  return JSON.stringify([
    v.columns, v.filters.map(([n, s]) => [n, SPEC_KEYS.map((k) => s[k]), s.values]),
    v.search, v.searchRegex, v.searchInvert, v.where, v.whereInvert, v.sort.map((x) => [x.name, x.dir]),
    v.pinned || [],
    v.formats || [],
    (v.calculated || []).map((f) => [f.name, f.text]).sort((a, b) => (a[0] < b[0] ? -1 : 1)),
  ])
}

/** Parses the JSON saved in the browser into a list of views. */
export function parseSaved(text) {
  let raw
  try {
    raw = JSON.parse(text)
  } catch {
    return []
  }
  const list = Array.isArray(raw) ? raw : raw && Array.isArray(raw.views) ? raw.views : []
  const out = []
  const seen = new Set()
  for (const r of list) {
    const v = normalizeView(r)
    if (v && v.columns && !seen.has(v.name)) {
      seen.add(v.name)
      out.push(v)
    }
  }
  return out
}

export function serializeSaved(views) {
  return JSON.stringify({ version: 1, views })
}

/** A short description such as "6 columns · 2 filters · WHERE · sorted by age". */
export function describeView(v) {
  const parts = []
  if (v.columns) parts.push(`${v.columns.length} column${v.columns.length === 1 ? '' : 's'}`)
  const nf = v.filters.filter(([, s]) => !s.paused).length
  if (nf) parts.push(`${nf} filter${nf === 1 ? '' : 's'}`)
  if (v.search.trim()) parts.push('search')
  if (v.where) parts.push('WHERE')
  if (v.pinned && v.pinned.length) parts.push(`${v.pinned.length} pinned`)
  if (v.sort.length) parts.push('sorted by ' + v.sort.map((s) => s.name + (s.dir === 'desc' ? ' ↓' : '')).join(', '))
  if (v.counts) parts.push('counts by ' + v.counts.by.join(' × '))
  if (v.summary) parts.push('summary row')
  if (v.cross) parts.push('cross-table ' + [v.cross.rows, v.cross.cols].filter(Boolean).join(' × '))
  return parts.join(' · ') || 'no filters'
}

const rString = (s) => '"' + String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n')
  .replace(/\r/g, '\\r').replace(/\t/g, '\\t') + '"'
const rVector = (xs) => (xs.length === 1 ? rString(xs[0]) : `c(${xs.map(rString).join(', ')})`)

// A name in c(name = ...): as it is when R can read it, else quoted.
const R_WORDS = new Set(['if', 'else', 'repeat', 'while', 'function', 'for', 'in', 'next', 'break', 'TRUE', 'FALSE', 'NULL',
  'Inf', 'NaN', 'NA', 'NA_integer_', 'NA_real_', 'NA_character_', 'NA_complex_'])
const rName = (s) => (/^(?:[A-Za-z]|\.(?![0-9]))[A-Za-z0-9._]*$/.test(s) && !R_WORDS.has(s) ? s : rString(s))

/**
 * A view without the columns R cannot be told about: marks, and calculated
 * columns that need them.
 * @param {object} v a view
 * @param {Set<string>} added their names
 * @returns {{ view: object, left: string[], filtered: string[] }} the names left out, and
 *   those of them that had a filter
 */
export function viewWithout(v, added) {
  const keep = (name) => !added.has(name)
  const sorts = v.sort.filter((s) => !keep(s.name)).map((s) => s.name)
  const by = v.counts ? v.counts.by : []
  const left = Array.from(new Set(v.columns.concat(sorts, by).filter((name) => !keep(name))))
  return {
    view: {
      ...v,
      columns: v.columns.filter(keep),
      filters: v.filters.filter(([name]) => keep(name)),
      sort: v.sort.filter((s) => keep(s.name)),
      pinned: (v.pinned || []).filter(keep),
      counts: v.counts && by.some(keep) ? { ...v.counts, by: by.filter(keep) } : null,
      summary: v.summary ? Object.fromEntries(Object.entries(v.summary).filter(([name]) => keep(name))) : null,
      calculated: (v.calculated || []).filter((f) => keep(f.name)),
      cross: v.cross && [v.cross.rows, v.cross.cols, v.cross.value].every((name) => !name || keep(name)) ? v.cross : null,
    },
    left,
    filtered: v.filters.filter(([name, s]) => !keep(name) && !s.paused).map(([name]) => name),
  }
}

/**
 * R code for plank_view() that reproduces a view: the column filters and
 * search are written into `where` (the same text as See Query shows).
 * @param {object} v a view
 * @param {string} where the combined WHERE condition
 * @param {string} [name] view name, written as `"name" = plank_view(...)` for a list of views
 * @param {string[]} [notes] what to say above the code, as R comments
 */
export function viewToR(v, where, name = '', notes = []) {
  const args = []
  args.push(`columns = ${v.columns.length ? rVector(v.columns) : 'character(0)'}`)
  if (v.calculated && v.calculated.length) {
    args.push(`calculated = c(${v.calculated.map((f) => `${rName(f.name)} = ${rString(f.text)}`).join(', ')})`)
  }
  if (where) args.push(`where = ${rString(where)}`)
  if (v.pinned && v.pinned.length) args.push(`pin = ${rVector(v.pinned)}`)
  if (v.sort.length) args.push(`sort = ${rVector(v.sort.map((s) => (s.dir === 'desc' ? '-' : '') + s.name))}`)
  if (v.counts) args.push(`counts = ${rVector(v.counts.by)}`)
  if (v.summary) {
    const chosen = Object.entries(v.summary)
    args.push(`summary = ${chosen.length ? `c(${chosen.map(([name, stat]) => `${rName(name)} = ${rString(stat)}`).join(', ')})` : 'TRUE'}`)
  }
  if (v.cross) {
    const c = v.cross
    const parts = [`rows = ${rString(c.rows)}`]
    if (c.cols) parts.push(`columns = ${rString(c.cols)}`)
    const plain = parts.length
    if (c.bins[0]) parts.push(`rows_by = ${rString(c.bins[0])}`)
    if (c.bins[1]) parts.push(`columns_by = ${rString(c.bins[1])}`)
    if (c.show !== 'count') parts.push(`show = ${rString(c.show === 'col' ? 'column' : c.show)}`)
    if (c.value) parts.push(`value = ${rString(c.value)}`)
    if (!c.totals) parts.push('totals = FALSE')
    if (c.sort !== 'rows') parts.push(`sort = ${rString(c.sort)}`)
    args.push(`cross_table = ${parts.length > plain ? `list(${parts.join(', ')})` : rVector([c.rows, c.cols].filter(Boolean))}`)
  }
  const code = `plank_view(\n  ${args.join(',\n  ')}\n)`
  // A column name may hold a line break; the comment must not end there.
  const above = notes.map((line) => `# ${line.replace(/\s+/g, ' ')}\n`).join('')
  return above + (name ? `${rString(name)} = ${code}` : code)
}
