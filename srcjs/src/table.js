// Tables an embedding page hands to Plank directly (viewer.openTable), so it
// need not write them as parquet or CSV first. Pure: tested in test/table.test.js.

import { inferColumn } from './import.js'

const TYPES = new Set(['text', 'number', 'integer', 'boolean', 'date', 'datetime'])

const toText = (v) => (v == null ? null : typeof v === 'object' && !(v instanceof Date) ? JSON.stringify(v) : String(v))

function toTime(v) {
  if (v == null || v === '') return null
  if (v instanceof Date) return Number.isNaN(+v) ? null : +v
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  const t = Date.parse(String(v))
  return Number.isNaN(t) ? null : t
}

function toNumber(v) {
  if (v == null || v === '') return null
  if (typeof v === 'number') return Number.isNaN(v) ? null : v
  if (typeof v === 'bigint') return v
  if (typeof v === 'boolean') return v ? 1 : 0
  const n = Number(String(v).trim())
  return Number.isNaN(n) ? null : n
}

function toBoolean(v) {
  if (v == null || v === '') return null
  if (typeof v === 'boolean') return v
  if (typeof v === 'number') return v !== 0
  const s = String(v).trim().toLowerCase()
  return s === 'true' || s === 't' || s === '1' ? true : s === 'false' || s === 'f' || s === '0' ? false : null
}

/**
 * One column with a type the embedding page chose.
 * @returns {{name: string, values: any[], info: object}}
 */
function typedColumn(name, values, type) {
  switch (type) {
    case 'number':
    case 'integer':
      return { name, values: values.map(toNumber), info: { base: 'number', integer: type === 'integer' ? true : null } }
    case 'boolean':
      return { name, values: values.map(toBoolean), info: { base: 'boolean' } }
    case 'date':
    case 'datetime':
      return { name, values: values.map(toTime), info: { kind: type } }
    default:
      return { name, values: values.map(toText), info: {} }
  }
}

/** The type a column's values already have: numbers, booleans and dates are kept, the rest is text. */
function ownType(values) {
  let kind = null
  for (const v of values) {
    if (v == null) continue
    const k = typeof v === 'number' || typeof v === 'bigint' ? 'number'
      : typeof v === 'boolean' ? 'boolean'
        : v instanceof Date ? 'datetime' : 'text'
    if (kind === null) kind = k
    else if (kind !== k) return 'text'
    if (k === 'text') return 'text'
  }
  return kind || 'text'
}

/**
 * Turns a table into typed columns for datasetFromColumns().
 *
 * Either form works:
 *   { columns: [{ name, values, type? }, ...] }
 *   { columns: ['a', 'b'], rows: [[1, 'x'], [2, 'y']], types?: { a: 'integer' } }
 *
 * Types: text, number, integer, boolean, date, datetime. A column without a
 * type keeps numbers, booleans and Date objects as they are and shows anything
 * else as text; with `infer: true`, text columns are typed the way Plank types
 * a CSV file (numbers, logicals, dates; leading zeros stay text).
 * @param {object} table
 * @param {object} [opts] { infer }
 * @returns {{name: string, values: any[], info: object}[]}
 */
export function tableToColumns(table, opts = {}) {
  if (!table || !Array.isArray(table.columns)) throw new Error('openTable needs { columns: [...] }.')
  const types = table.types || {}
  let cols
  if (Array.isArray(table.rows)) {
    const names = table.columns.map((c) => (typeof c === 'string' ? c : c && c.name))
    cols = names.map((name, j) => ({
      name,
      values: table.rows.map((r) => (r == null ? null : r[j] === undefined ? null : r[j])),
      type: types[name] || (table.columns[j] && table.columns[j].type),
    }))
  } else {
    cols = table.columns.map((c) => ({ name: c && c.name, values: Array.from((c && c.values) || []), type: (c && c.type) || types[c && c.name] }))
  }
  const n = cols.length ? cols[0].values.length : 0
  const seen = new Set()
  return cols.map((c, j) => {
    let name = c.name == null || c.name === '' ? `V${j + 1}` : String(c.name)
    while (seen.has(name)) name += '_'
    seen.add(name)
    if (c.values.length !== n) throw new Error(`Column '${name}' has ${c.values.length} values; the first column has ${n}.`)
    if (c.type && !TYPES.has(c.type)) throw new Error(`Column '${name}': unknown type '${c.type}'.`)
    const type = c.type || ownType(c.values)
    if (!c.type && type === 'text' && opts.infer) {
      return inferColumn(name, c.values.map((v) => (v == null ? null : toText(v))))
    }
    return typedColumn(name, c.values, type)
  })
}
