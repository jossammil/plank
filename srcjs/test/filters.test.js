import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildColumn } from '../src/store.js'
import { computeView, facetCounts, emptySpec, isActive, textError, compileRegex, hasOptions } from '../src/filters.js'

const N = 12
const num = buildColumn('num', [5, 3, null, 8, 1, 9, 2, null, 7, 4, 6, 10])
const names = ['apple', 'Banana', 'cherry', null, 'apple pie', 'date', 'elder', 'fig', 'grape', 'kiwi', 'lime', 'mango']
// force a plain string column (12 distinct of 12 would otherwise be a category)
const many = []
for (let i = 0; i < 200; i++) many.push('filler_' + i)
const str = buildColumn('str', names.concat(many))
const cat = buildColumn('cat', ['a', 'b', 'a', 'c', null, 'b', 'a', 'c', 'a', 'b', 'a', 'c'], { levels: ['c', 'b', 'a'] })
const lgl = buildColumn('lgl', [true, false, null, true, false, true, null, false, true, true, false, false])
const day = buildColumn('day', Array.from({ length: N }, (_, i) => Date.UTC(2024, 0, 1 + i)), { kind: 'date' })

const spec = (over) => Object.assign(emptySpec(), over)
const rows = (q) => Array.from(computeView(Object.assign({ n: N }, q)))

test('no filters returns every row in order', () => {
  assert.deepEqual(rows({}), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11])
  assert.equal(isActive(num, emptySpec()), false)
})

test('numeric range is inclusive and drops missing values', () => {
  assert.deepEqual(rows({ filters: [{ col: num, spec: spec({ min: 3, max: 6 }) }] }), [0, 1, 9, 10])
  assert.deepEqual(rows({ filters: [{ col: num, spec: spec({ min: 9 }) }] }), [5, 11])
  assert.deepEqual(rows({ filters: [{ col: num, spec: spec({ max: 1 }) }] }), [4])
})

test('missing-value toggle', () => {
  assert.deepEqual(rows({ filters: [{ col: num, spec: spec({ na: 'only' }) }] }), [2, 7])
  assert.equal(rows({ filters: [{ col: num, spec: spec({ na: 'exclude' }) }] }).length, 10)
  assert.equal(isActive(num, spec({ na: 'exclude' })), true)
})

test('text contains is case-insensitive', () => {
  const view = Array.from(computeView({ n: str.n, filters: [{ col: str, spec: spec({ contains: 'APPLE' }) }] }))
  assert.deepEqual(view, [0, 4])
})

test('category membership', () => {
  const a = cat.levels.indexOf('a')
  const c = cat.levels.indexOf('c')
  assert.deepEqual(rows({ filters: [{ col: cat, spec: spec({ codes: new Set([c]) }) }] }), [3, 7, 11])
  assert.equal(rows({ filters: [{ col: cat, spec: spec({ codes: new Set([a, c]) }) }] }).length, 8)
  assert.deepEqual(rows({ filters: [{ col: cat, spec: spec({ codes: new Set() }) }] }), [])
})

test('boolean and date filters', () => {
  assert.deepEqual(rows({ filters: [{ col: lgl, spec: spec({ bool: true }) }] }), [0, 3, 5, 8, 9])
  assert.deepEqual(rows({ filters: [{ col: lgl, spec: spec({ bool: false }) }] }), [1, 4, 7, 10, 11])
  const range = spec({ min: Date.UTC(2024, 0, 3), max: Date.UTC(2024, 0, 5) })
  assert.deepEqual(rows({ filters: [{ col: day, spec: range }] }), [2, 3, 4])
})

test('filters on several columns are combined with AND', () => {
  const a = cat.levels.indexOf('a')
  assert.deepEqual(rows({
    filters: [
      { col: num, spec: spec({ min: 5 }) },
      { col: cat, spec: spec({ codes: new Set([a]) }) },
    ],
  }), [0, 8, 10])
})

test('global search: every term must appear in some column', () => {
  const cols = [num, cat, lgl, day]
  assert.deepEqual(rows({ search: '2024-01-03', searchCols: cols }), [2])
  assert.deepEqual(rows({ search: 'true c', searchCols: cols }), [3])
  assert.deepEqual(rows({ search: '10', searchCols: [num] }), [11])
  assert.deepEqual(rows({ search: 'zzz', searchCols: cols }), [])
  assert.equal(rows({ search: '   ', searchCols: cols }).length, N)
})

test('sorting: missing last in both directions, stable, multi-key', () => {
  assert.deepEqual(rows({ sort: [{ col: num, dir: 'asc' }] }), [4, 6, 1, 9, 0, 10, 8, 3, 5, 11, 2, 7])
  assert.deepEqual(rows({ sort: [{ col: num, dir: 'desc' }] }), [11, 5, 3, 8, 10, 0, 9, 1, 6, 4, 2, 7])
  // factor level order is c, b, a
  assert.deepEqual(rows({ sort: [{ col: cat, dir: 'asc' }] }), [3, 7, 11, 1, 5, 9, 0, 2, 6, 8, 10, 4])
  assert.deepEqual(
    rows({ sort: [{ col: cat, dir: 'asc' }, { col: num, dir: 'desc' }] }),
    [11, 3, 7, 5, 9, 1, 8, 10, 0, 6, 2, 4],
  )
})

test('inverted filters keep the true complement, missing values included', () => {
  const normal = rows({ filters: [{ col: num, spec: spec({ min: 3, max: 6 }) }] })
  const inverted = rows({ filters: [{ col: num, spec: spec({ min: 3, max: 6, invert: true }) }] })
  assert.deepEqual(inverted, [2, 3, 4, 5, 6, 7, 8, 11])
  assert.equal(normal.length + inverted.length, N)
  // the missing option still applies on top
  const noNA = rows({ filters: [{ col: num, spec: spec({ min: 3, max: 6, invert: true, na: 'exclude' }) }] })
  assert.deepEqual(noNA, [3, 4, 5, 6, 8, 11])

  const c = cat.levels.indexOf('c')
  assert.deepEqual(rows({ filters: [{ col: cat, spec: spec({ codes: new Set([c]), invert: true }) }] }), [0, 1, 2, 4, 5, 6, 8, 9, 10])
  assert.deepEqual(rows({ filters: [{ col: lgl, spec: spec({ bool: true, invert: true }) }] }), [1, 2, 4, 6, 7, 10, 11])
  // invert without a value filter does nothing
  assert.equal(rows({ filters: [{ col: num, spec: spec({ invert: true }) }] }).length, N)
})

test('text match modes: contains, exact, regex, case sensitivity', () => {
  const m = (over) => Array.from(computeView({ n: str.n, filters: [{ col: str, spec: spec(over) }] }))
  assert.deepEqual(m({ contains: 'APPLE' }), [0, 4])
  assert.deepEqual(m({ contains: 'APPLE', caseSensitive: true }), [])
  assert.deepEqual(m({ contains: 'apple', mode: 'exact' }), [0])
  assert.deepEqual(m({ contains: 'banana', mode: 'exact' }), [1])
  assert.deepEqual(m({ contains: 'banana', mode: 'exact', caseSensitive: true }), [])
  assert.deepEqual(m({ contains: '^(apple|date)$', mode: 'regex' }), [0, 5])
  assert.deepEqual(m({ contains: '^b', mode: 'regex', caseSensitive: true }), [])
  assert.deepEqual(m({ contains: '^B', mode: 'regex', caseSensitive: true }), [1])
  const inverted = m({ contains: '^filler_', mode: 'regex', invert: true })
  assert.deepEqual(inverted, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11])
})

test('an invalid regex is reported and ignored instead of hiding rows', () => {
  const s = spec({ contains: '(unclosed', mode: 'regex' })
  assert.match(textError(s), /Unterminated group|missing \)/i)
  assert.equal(isActive(str, s), false)
  assert.equal(computeView({ n: str.n, filters: [{ col: str, spec: s }] }).length, str.n)
  assert.equal(textError(spec({ contains: '(unclosed' })), null)
  assert.equal(compileRegex('a+').re.test('AAA'), true)
  assert.equal(compileRegex('a+', true).re.test('AAA'), false)
})

test('global search: regex mode and NOT', () => {
  const cols = [num, cat, lgl, day]
  assert.deepEqual(rows({ search: '^c$', searchRegex: true, searchCols: [cat] }), [3, 7, 11])
  assert.deepEqual(rows({ search: '2024-01-0[1-3]', searchRegex: true, searchCols: cols }), [0, 1, 2])
  const hits = rows({ search: 'true c', searchCols: cols })
  const misses = rows({ search: 'true c', searchInvert: true, searchCols: cols })
  assert.deepEqual(hits, [3])
  assert.equal(hits.length + misses.length, N)
  assert.deepEqual(rows({ search: '^c$', searchRegex: true, searchInvert: true, searchCols: [cat] }), [0, 1, 2, 4, 5, 6, 8, 9, 10])
  // a broken pattern leaves every row in place
  assert.equal(rows({ search: '[', searchRegex: true, searchCols: cols }).length, N)
})

test('a query mask combines with the column filters', () => {
  const queryMask = Uint8Array.from([1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0])
  assert.deepEqual(rows({ queryMask, filters: [{ col: num, spec: spec({ min: 4 }) }] }), [0, 3, 5])
  assert.equal(hasOptions(emptySpec()), false)
  assert.equal(hasOptions(spec({ invert: true })), true)
})

test('OR filters: a row needs any one of them, plus every AND filter', () => {
  const big = spec({ min: 9, join: 'or' })
  const c = spec({ codes: new Set([0]), join: 'or' }) // level 'c'
  assert.deepEqual(rows({ filters: [{ col: num, spec: big }, { col: cat, spec: c }] }), [3, 5, 7, 11])
  assert.deepEqual(rows({
    filters: [{ col: num, spec: big }, { col: cat, spec: c }, { col: lgl, spec: spec({ bool: true }) }],
  }), [3, 5])
})

test('a single OR filter works like AND, and inactive OR filters are ignored', () => {
  const big = spec({ min: 9, join: 'or' })
  assert.deepEqual(rows({ filters: [{ col: num, spec: big }] }), [5, 11])
  assert.deepEqual(rows({ filters: [{ col: num, spec: big }, { col: cat, spec: spec({ join: 'or' }) }] }), [5, 11])
})

test('OR combines with invert and missing-value rules per column', () => {
  const c = spec({ codes: new Set([0]), join: 'or' })
  assert.deepEqual(rows({ filters: [{ col: num, spec: spec({ min: 9, invert: true, join: 'or' }) }, { col: cat, spec: c }] }),
    [0, 1, 2, 3, 4, 6, 7, 8, 9, 10, 11])
  assert.deepEqual(rows({ filters: [{ col: num, spec: spec({ na: 'only', join: 'or' }) }, { col: cat, spec: c }] }),
    [2, 3, 7, 11])
  assert.equal(hasOptions(spec({ join: 'or' })), true)
})

// ---- counts beside a checklist's values -----------------------------------

const facet = (col, q) => {
  const { counts, missing, rows } = facetCounts(col, { n: N, ...q })
  return { ...(counts ? Object.fromEntries(col.levels.map((l, c) => [l, counts[c]])) : {}), missing, rows }
}
const only = (...levels) => new Set(levels.map((l) => cat.levels.indexOf(l)))

test('checklist counts: every row without filters', () => {
  assert.deepEqual(facet(cat, {}), { a: 5, b: 3, c: 3, missing: 1, rows: 12 })
  assert.deepEqual(facet(cat, {}), { ...Object.fromEntries(cat.levels.map((l, c) => [l, cat.counts[c]])), missing: cat.nullCount, rows: N })
})

test("checklist counts follow other filters, the search and WHERE, but not the column's own", () => {
  const own = { col: cat, spec: spec({ codes: only('a') }) }
  const big = { col: num, spec: spec({ min: 5 }) } // rows 0 a, 3 c, 5 b, 8 a, 10 a, 11 c
  assert.deepEqual(facet(cat, { filters: [own] }), { a: 5, b: 3, c: 3, missing: 1, rows: 12 })
  assert.deepEqual(facet(cat, { filters: [own, big] }), { a: 3, b: 1, c: 2, missing: 0, rows: 6 })
  // the own column's missing-values rule and NOT are left out too
  const odd = { col: cat, spec: spec({ codes: only('a'), invert: true, na: 'exclude' }) }
  assert.deepEqual(facet(cat, { filters: [odd] }), { a: 5, b: 3, c: 3, missing: 1, rows: 12 })
  // a filter that is switched off does not count
  assert.equal(facet(cat, { filters: [{ col: num, spec: spec({ min: 5, paused: true }) }] }).rows, 12)
  assert.deepEqual(facet(cat, { search: 'true', searchCols: [lgl] }), { a: 2, b: 2, c: 1, missing: 0, rows: 5 })
  const queryMask = Uint8Array.from({ length: N }, (_, i) => (i < 5 ? 1 : 0))
  assert.deepEqual(facet(cat, { queryMask }), { a: 2, b: 1, c: 1, missing: 1, rows: 5 })
  assert.deepEqual(Array.from(queryMask), [1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0], 'the mask passed in is not changed')
})

test('the counts of the ticked values add up to the rows shown', () => {
  const filters = [{ col: cat, spec: spec({ codes: only('a', 'c') }) }, { col: num, spec: spec({ min: 5 }) }]
  const f = facet(cat, { filters })
  assert.equal(f.a + f.c, rows({ filters }).length)
})

test('checklist counts with OR filters', () => {
  const or = (col, over) => ({ col, spec: spec({ join: 'or', ...over }) })
  const high = or(num, { min: 9 }) // rows 5 b, 11 c
  const yes = or(lgl, { bool: true }) // rows 0 a, 3 c, 5 b, 8 a, 9 b
  // a column outside the group follows the group
  assert.deepEqual(facet(cat, { filters: [high, yes] }), { a: 2, b: 2, c: 2, missing: 0, rows: 6 })
  // one inside it adds its rows whatever the others keep
  const mine = or(cat, { codes: only('a') })
  assert.deepEqual(facet(cat, { filters: [mine, high, yes] }), { a: 5, b: 3, c: 3, missing: 1, rows: 12 })
  // AND filters still apply to it
  const early = { col: day, spec: spec({ max: Date.UTC(2024, 0, 6) }) }
  assert.deepEqual(facet(cat, { filters: [mine, high, early] }), { a: 2, b: 2, c: 1, missing: 1, rows: 6 })
})

test('missing values under the other filters, for a column without a checklist', () => {
  const b = { col: cat, spec: spec({ codes: only('b', 'c') }) } // rows 1, 3, 5, 7, 9, 11; row 7 has no number
  assert.deepEqual(facet(num, { filters: [b, { col: num, spec: spec({ na: 'exclude' }) }] }), { missing: 1, rows: 6 })
})
