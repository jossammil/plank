// Calculated columns: columns the reader adds with a formula in the WHERE
// query's language, such as income / 1000 or IF(age >= 65, 'Older', 'Younger').
// They become ordinary store columns, so filters, sorting, counts and exports
// treat them like any other. Everything here is pure; index.js keeps the list
// and the panel they are written in.

import { parseQuery, compileFormula, resolveColumn, QueryError } from './query.js'
import { buildColumn } from './store.js'

/**
 * Reads a formula: its columns are looked up, nothing is worked out yet.
 * @param {string} text
 * @param {string[]} names the file's own columns
 * @param {string[]} [added] columns added in the browser, which a formula cannot use
 * @returns {{ ast: object, names: string[], find: (name: string) => string }} `names` are the
 *   columns it uses, and `find` gives the column a name in the formula stands for
 * @throws {QueryError} saying what is wrong with it
 */
export function readFormula(text, names, added = []) {
  const { ast, columns } = parseQuery(text, 'formula')
  if (!ast) throw new QueryError('Type a formula')
  const found = new Map()
  for (const c of columns) {
    const name = resolveColumn(c.name, names)
    if (!name) {
      throw new QueryError(resolveColumn(c.name, added)
        ? `'${c.name}' was added here; a formula can only use the file's own columns`
        : `Unknown column '${c.name}'`, c.pos)
    }
    found.set(c.name, name)
  }
  return { ast, names: Array.from(new Set(found.values())), find: (name) => found.get(name) }
}

/**
 * Works a formula out into a column.
 * @param {string} name
 * @param {string} text the formula
 * @param {object} read from readFormula()
 * @param {(name: string) => object} getCol the decoded columns it uses
 * @param {number} n rows of the data
 * @param {object} [opts] { digits, rows: only these rows, for a preview }
 */
export function buildCalculated(name, text, read, getCol, n, { digits = 7, rows = null } = {}) {
  const v = compileFormula(read.ast, (ref) => getCol(read.find(ref)))
  if (v.type === 'null') throw new QueryError('This formula gives no values, only missing ones')
  const count = rows ? rows.length : n
  const values = new Array(count)
  const bool = v.type === 'bool'
  for (let k = 0; k < count; k++) {
    const x = v.f(rows ? rows[k] : k)
    values[k] = bool && x !== null ? !!x : x
  }
  const info = { digits }
  if (v.unit) Object.assign(info, { kind: v.unit, tz: v.tz })
  else if (v.type === 'num') info.base = 'number'
  else if (bool) info.base = 'boolean'
  return describe(buildColumn(name, values, info), text)
}

/** Stands in for a formula that no longer works, so the table still opens. */
export function brokenCalculated(name, text, n, message) {
  return describe(buildColumn(name, new Array(n).fill(null), { error: message }), text)
}

function describe(col, text) {
  col.calculated = true
  col.formula = text
  col.label = formulaLabel(text)
  return col
}

/** How a formula is shown under a column's name. */
export const formulaLabel = (text) => '= ' + text.replace(/\s+/g, ' ').trim()

/** A column name as a formula writes it: quoted when it has to be. */
export function formulaName(name, names) {
  const plain = /^[A-Za-z_À-￿][A-Za-z0-9_.À-￿]*$/.test(name)
  try {
    const { ast } = plain ? parseQuery(name) : {}
    if (ast && ast.t === 'truth' && ast.a.t === 'col' && resolveColumn(name, names) === name) return name
  } catch {
    // a word of the language, such as NOT
  }
  return '"' + name.replace(/"/g, '""') + '"'
}

// ---- saving ------------------------------------------------------------------

/** What the browser keeps: names and formulas, never values. The type is kept so the list can show it at once. */
export function serializeFormulas(calcs) {
  return JSON.stringify({ v: 1, cols: calcs.map(({ name, text, tag }) => ({ name, text, tag })) })
}

/** Saved formulas; anything damaged, repeated or named like a column of the file is dropped. */
export function deserializeFormulas(json, has) {
  let raw
  try {
    raw = JSON.parse(json || 'null')
  } catch {
    return []
  }
  if (!raw || raw.v !== 1 || !Array.isArray(raw.cols)) return []
  const seen = new Set()
  const out = []
  for (const c of raw.cols) {
    if (!c || typeof c.name !== 'string' || !c.name || typeof c.text !== 'string' || has(c.name) || seen.has(c.name)) continue
    seen.add(c.name)
    out.push({ name: c.name, text: c.text, tag: typeof c.tag === 'string' ? c.tag.slice(0, 8) : '' })
  }
  return out
}

