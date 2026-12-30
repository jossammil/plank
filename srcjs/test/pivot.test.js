import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildColumn } from '../src/store.js'
import { groupKey } from '../src/summary.js'
import {
  buildPivot, sortPivotRows, cellFormat, pivotColumns, pivotText, pivotCondition, needsValue, cleanCross, orderFrom, sortText,
} from '../src/pivot.js'

const region = buildColumn('region', ['West', 'South', 'West', null, 'South', 'West', 'North', 'West'], { levels: ['North', 'South', 'West', 'Unused'] })
const ok = buildColumn('ok', [true, false, false, true, false, null, true, true])
const pay = buildColumn('pay', [10, 20, 30, 40, null, 60, null, 100])
const all = Uint32Array.from({ length: 8 }, (_, i) => i)
const R = groupKey(region)
const K = groupKey(ok)
const label = (key) => (id) => key.label(id)
const grid = (p) => p.rows.map((a) => p.cols.map((b) => { const c = p.cell(a, b); return c ? c.value : null }))

test('counts, with the groups in their own order and missing ones last', () => {
  const p = buildPivot(all, R, K, 'count')
  assert.deepEqual(p.rows.map(label(R)), ['North', 'South', 'West', 'NA'])
  assert.deepEqual(p.cols.map(label(K)), ['FALSE', 'TRUE', 'NA'])
  assert.deepEqual(grid(p), [[null, 1, null], [2, null, null], [1, 2, 1], [null, 1, null]])
  assert.deepEqual(p.rows.map((a) => p.rowTotal(a).value), [1, 2, 4, 1])
  assert.deepEqual(p.cols.map((b) => p.colTotal(b).value), [3, 4, 1])
  assert.equal(p.all.value, 8)
})

test('shares are of the row, the column or everything', () => {
  const at = (show) => {
    const p = buildPivot(all, R, K, show)
    return [p.cell(2, 1).value, p.rowTotal(2).value, p.colTotal(1).value, p.all.value]
  }
  assert.deepEqual(at('row'), [2 / 4, 1, 4 / 8, 1])
  assert.deepEqual(at('col'), [2 / 4, 4 / 8, 1, 1])
  assert.deepEqual(at('all'), [2 / 8, 4 / 8, 4 / 8, 1])
})

test('totals of a statistic come from the rows, not from the cells', () => {
  const p = buildPivot(all, R, K, 'mean', pay)
  // West: FALSE 30, TRUE (10 + 100) / 2 = 55, NA 60; the mean of those is not the total.
  assert.deepEqual(grid(p)[2], [30, 55, 60])
  assert.equal(p.rowTotal(2).value, 200 / 4)
  assert.equal(p.all.value, 260 / 6)
  assert.equal(p.colTotal(0).value, 25)
  // South FALSE has rows 1 and 4, and row 4 has no pay. North has no pay at all.
  assert.equal(p.cell(1, 0).value, 20)
  assert.equal(p.cell(0, 1).value, null)
  assert.equal(p.cell(0, 0), null)
  assert.equal(buildPivot(all, R, K, 'median', pay).all.value, 35)
  assert.equal(buildPivot(all, R, K, 'sum', pay).rowTotal(2).value, 200)
  assert.throws(() => buildPivot(all, R, K, 'mean'), /value column/)
})

test('only the rows in view count', () => {
  const p = buildPivot(Uint32Array.of(2, 0), R, K, 'count')
  assert.deepEqual(p.rows.map(label(R)), ['West'])
  assert.deepEqual(grid(p), [[1, 1]])
  const none = buildPivot(new Uint32Array(0), R, K, 'mean', pay)
  assert.deepEqual([none.rows, none.cols, none.all.value], [[], [], null])
  assert.equal(buildPivot(new Uint32Array(0), R, K, 'row').all.value, null)
})

test('one column: just the totals', () => {
  const p = buildPivot(all, R, null, 'count')
  assert.deepEqual(p.cols, [])
  assert.deepEqual(p.rows.map((a) => p.rowTotal(a).value), [1, 2, 4, 1])
  assert.deepEqual(pivotColumns(p, { totals: false, totalLabel: 'Rows' }),
    [{ name: 'region', values: ['North', 'South', 'West', null] }, { name: 'Rows', values: [1, 2, 4, 1] }])
})

test('sorting the rows', () => {
  const p = buildPivot(all, R, K, 'count')
  const order = (...args) => sortPivotRows(p, ...args).map(label(R)).join()
  assert.equal(order(), 'North,South,West,NA')
  assert.equal(order('key', 'desc'), 'West,South,North,NA')
  assert.equal(order('total', 'desc'), 'West,South,North,NA')
  assert.equal(order(0, 'desc'), 'South,West,North,NA')
  const m = buildPivot(all, R, K, 'mean', pay)
  const by = (...args) => sortPivotRows(m, ...args).map(label(R)).join()
  // North has no pay: last both ways.
  assert.equal(by('total', 'asc'), 'South,NA,West,North')
  assert.equal(by('total', 'desc'), 'West,NA,South,North')
})

test('cells as text', () => {
  const text = (show, col = null, fmt = null) => {
    const p = buildPivot(all, R, K, show, col)
    const f = cellFormat(p, p.cols, fmt)
    return p.rows.map((a) => p.cols.map((b) => f(p.cell(a, b))).concat(f(p.rowTotal(a))).join(' ')).concat(f(p.all))
  }
  assert.deepEqual(text('count'), ['0 1 0 1', '2 0 0 2', '1 2 1 4', '0 1 0 1', '8'])
  assert.deepEqual(text('row')[2], '25.0% 50.0% 25.0% 100.0%')
  // Means share two decimals; no rows is blank, no values is NA.
  assert.deepEqual(text('mean', pay), [' NA  NA', '20.00   20.00', '30.00 55.00 60.00 50.00', ' 40.00  40.00', '43.33'])
  assert.deepEqual(text('mean', pay, { decimals: 0, big: false })[4], '43')
  assert.deepEqual(text('sum', pay)[2], '30 110 60 200')
  assert.equal(text('mean', ok)[4], '57.1%')
  assert.equal(needsValue('row'), false)
  assert.equal(needsValue('median'), true)
})

test('small shares and small means do not read as nothing', () => {
  const n = 5000
  const a = buildColumn('a', Array.from({ length: n }, (_, i) => (i ? 'x' : 'y')))
  const v = buildColumn('v', Array.from({ length: n }, () => 0.00123456))
  const view = Uint32Array.from({ length: n }, (_, i) => i)
  const p = buildPivot(view, groupKey(a), null, 'all')
  const f = cellFormat(p, [])
  assert.deepEqual(p.rows.map((id) => f(p.rowTotal(id))), ['>99.9%', '<0.1%'])
  const m = buildPivot(view, groupKey(a), null, 'mean', v)
  assert.equal(cellFormat(m, [])(m.all), '0.001235')
})

test('as plain columns, for copying, files and new tables', () => {
  const p = buildPivot(all, R, K, 'row')
  const cols = pivotColumns(p)
  assert.deepEqual(cols.map((c) => c.name), ['region', 'FALSE', 'TRUE', 'NA', 'Total'])
  assert.deepEqual(cols[0].values, ['North', 'South', 'West', null, 'Total'])
  assert.deepEqual(cols[2].values, [100, 0, 50, 100, 50])
  const m = pivotColumns(buildPivot(all, R, K, 'mean', pay), { totals: false })
  assert.deepEqual(m.map((c) => c.name), ['region', 'FALSE', 'TRUE', 'NA'])
  assert.deepEqual(pivotText(m), [['region', 'FALSE', 'TRUE', 'NA'], ['North', 'NA', 'NA', 'NA'], ['South', '20', 'NA', 'NA'],
    ['West', '30', '55', '60'], ['NA', 'NA', '40', 'NA']])
  // Only the columns drawn, in the order given.
  assert.deepEqual(pivotColumns(p, { rows: [2, 0], cols: [1], totals: false }).map((c) => c.values), [['West', 'North'], [50, 100]])
})

test('the condition behind a cell and a total', () => {
  const p = buildPivot(all, R, K, 'count')
  assert.equal(pivotCondition(p, 2, 1), "region = 'West' AND ok = TRUE")
  assert.equal(pivotCondition(p, -1, -1), 'region IS NULL AND ok IS NULL')
  assert.equal(pivotCondition(p, 2), "region = 'West'")
  assert.equal(pivotCondition(p, undefined, 0), 'ok = FALSE')
  assert.equal(pivotCondition(p), '')
})

test('a setup for a view: what it lacks is filled in, and what is wrong is dropped', () => {
  const usual = { rows: 'a', cols: null, bins: [null, null], show: 'count', value: null, totals: true, sort: 'rows' }
  assert.deepEqual(cleanCross({ rows: 'a' }), usual)
  assert.deepEqual(cleanCross({ rows: 'a', cols: '', bins: ['week', 3], show: 'average', value: 'b', totals: 'no', sort: 5 }), usual)
  assert.deepEqual(cleanCross({ rows: 'a', bins: 'month' }), usual)
  const full = { rows: 'a', cols: 'b', bins: ['month', null], show: 'median', value: 'c', totals: false, sort: '-West' }
  assert.deepEqual(cleanCross(full), full)
  assert.equal(cleanCross({ ...full, show: 'row' }).value, null, 'a share has no value column')
  for (const bad of [null, 'a', [], {}, { rows: '' }, { cols: 'a' }]) assert.equal(cleanCross(bad), null)
})

test('the order of a setup goes by headings, so it outlives the group numbers', () => {
  const p = buildPivot(all, groupKey(region), groupKey(ok), 'count')
  const id = (label) => p.cols.find((b) => p.colKey.label(b) === label)
  for (const [text, order] of [
    ['rows', { by: 'key', dir: 'asc' }], ['-rows', { by: 'key', dir: 'desc' }], ['-total', { by: 'total', dir: 'desc' }],
    ['TRUE', { by: id('TRUE'), dir: 'asc' }], ['-NA', { by: id('NA'), dir: 'desc' }],
  ]) {
    assert.deepEqual(orderFrom(text, p), order)
    assert.equal(sortText(order, p), text)
  }
  assert.deepEqual(orderFrom('-Gone', p), { by: 'key', dir: 'asc' })
  assert.deepEqual(orderFrom('TRUE', buildPivot(all, groupKey(region), null, 'count')), { by: 'key', dir: 'asc' })
  // a heading that starts with a minus is itself first
  const t = buildColumn('t', [-5, 5, -5, 5, -5, 5, 5, 5])
  const q = buildPivot(all, groupKey(region), groupKey(t, 'value'), 'count')
  const minus = q.cols.find((b) => q.colKey.label(b) === '-5')
  if (minus !== undefined) assert.deepEqual([orderFrom('-5', q), orderFrom('--5', q)], [{ by: minus, dir: 'asc' }, { by: minus, dir: 'desc' }])
})
