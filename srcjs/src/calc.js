// Calculated columns: columns the reader adds with a formula in the WHERE
// query's language, such as income / 1000 or IF(age >= 65, 'Older', 'Younger').
// They become ordinary store columns, so filters, sorting, counts and exports
// treat them like any other. A formula can use the file's columns, marks and
// other calculated columns, as long as it never comes back round to itself.
// Everything here is pure; index.js keeps the list and the panel they are
// written in.

import { parseQuery, compileFormula, resolveColumn, QueryError } from './query.js'
import { buildColumn } from './store.js'

/**
 * Reads a formula: its columns are looked up, nothing is worked out yet.
 * @param {string} text
 * @param {string[]} names the columns there are
 * @returns {{ ast: object, names: string[], find: (name: string) => string }} `names` are the
 *   columns it uses, and `find` gives the column a name in the formula stands for
 * @throws {QueryError} saying what is wrong with it
 */
export function readFormula(text, names) {
  const { ast, columns } = parseQuery(text, 'formula')
  if (!ast) throw new QueryError('Type a formula')
  const found = new Map()
  for (const c of columns) {
    const name = resolveColumn(c.name, names)
    if (!name) throw new QueryError(`Unknown column '${c.name}'`, c.pos)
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

// ---- formulas that use one another ---------------------------------------------

/** The columns a formula uses, or none when it cannot be read. Unknown names are left out. */
export function formulaUses(text, names) {
  try {
    return Array.from(new Set(parseQuery(text, 'formula').columns.map((c) => resolveColumn(c.name, names)).filter((name) => name !== null)))
  } catch {
    return []
  }
}

/**
 * The calculated columns that need any of these, directly or through others.
 * @param {string[]} names
 * @param {Map<string, string[]>} uses the columns each calculated column's formula uses
 * @returns {string[]} in the order of `uses`, without those asked about unless they need one another
 */
export function dependents(names, uses) {
  const hit = new Set()
  const next = names.slice()
  while (next.length) {
    const name = next.pop()
    for (const [calc, needs] of uses) {
      if (hit.has(calc) || !needs.includes(name)) continue
      hit.add(calc)
      next.push(calc)
    }
  }
  return Array.from(uses.keys()).filter((name) => hit.has(name))
}

/**
 * The formulas behind some columns: of the calculated ones among them, and of those they use in turn.
 * @param {string[]} names
 * @param {{ name: string, text: string }[]} formulas every formula there is
 * @param {string[]} all the columns there are
 */
export function formulasBehind(names, formulas, all) {
  const byName = new Map(formulas.map((f) => [f.name, f]))
  const hit = new Set()
  const next = names.slice()
  while (next.length) {
    const f = byName.get(next.pop())
    if (!f || hit.has(f.name)) continue
    hit.add(f.name)
    next.push(...formulaUses(f.text, all))
  }
  return formulas.filter((f) => hit.has(f.name)).map(({ name, text }) => ({ name, text }))
}

/**
 * Says why a column cannot use these others, when one of them is worked out from it.
 * @param {string} name the column the formula is for
 * @param {string[]} needs the columns its formula uses
 * @param {Map<string, string[]>} uses as for dependents()
 * @returns {string|null}
 */
export function circleProblem(name, needs, uses) {
  if (needs.includes(name)) return `'${name}' cannot use itself`
  const after = dependents([name], uses)
  const back = needs.find((need) => after.includes(need))
  return back === undefined ? null : `'${name}' cannot use '${back}', which is worked out from '${name}'`
}

/**
 * A formula after one of its columns was renamed.
 * @param {string[]} before the names there were
 * @param {string[]} after the names there are now
 */
export function renameInFormula(text, from, to, before, after) {
  let columns
  try {
    ({ columns } = parseQuery(text, 'formula'))
  } catch {
    return text
  }
  let out = text
  for (const c of columns.slice().sort((a, b) => b.pos - a.pos)) {
    if (resolveColumn(c.name, before) === from) out = out.slice(0, c.pos) + formulaName(to, after) + out.slice(c.end)
  }
  return out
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

