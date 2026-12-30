import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildColumn } from '../src/store.js'
import { emptySpec } from '../src/filters.js'
import {
  isDefaultSpec, specToView, specFromView, makeView, normalizeView, viewSignature, parseSaved, serializeSaved,
  describeView, viewToR, viewWithout,
} from '../src/views.js'

const region = buildColumn('region', ['West', 'South', 'West', 'North', null])
const cols = { region, age: buildColumn('age', [20, 30, 40, 50, null]) }

const state = (over = {}) => {
  const age = { ...emptySpec(), min: 30, minText: '30' }
  const reg = { ...emptySpec(), codes: new Set([region.levels.indexOf('West')]), join: 'or' }
  return {
    columns: ['age', 'region'],
    specs: [['age', age], ['region', reg], ['hidden', { ...emptySpec(), contains: 'x' }]],
    colOf: (name) => cols[name],
    search: 'abc',
    searchRegex: false,
    searchInvert: true,
    where: '  income > 3 ',
    whereInvert: false,
    sort: [{ name: 'age', dir: 'desc' }],
    counts: null,
    ...over,
  }
}

test('untouched filter specs are left out of views', () => {
  assert.ok(isDefaultSpec(emptySpec()))
  assert.ok(isDefaultSpec({ ...emptySpec(), paused: true }))
  assert.ok(!isDefaultSpec({ ...emptySpec(), na: 'exclude' }))
  assert.ok(!isDefaultSpec({ ...emptySpec(), codes: new Set() }))
  const v = makeView('v', state({ specs: [['age', emptySpec()]] }))
  assert.deepEqual(v.filters, [])
})

test('category filters are stored as level text and matched back', () => {
  const stored = specToView({ ...emptySpec(), codes: new Set([region.levels.indexOf('West'), region.levels.indexOf('North')]) }, region)
  assert.deepEqual(stored.values.slice().sort(), ['North', 'West'])
  // Levels in a different order (for example a rebuilt marker column)
  const other = buildColumn('region', ['North', 'East', 'West'])
  const spec = specFromView(stored, other, emptySpec)
  assert.deepEqual(Array.from(spec.codes).map((c) => other.levels[c]).sort(), ['North', 'West'])
  const lost = specFromView({ ...stored, values: ['Gone'] }, other, emptySpec)
  assert.equal(lost.codes.size, 0)
})

test('views keep shown columns, filters, search, query and sort', () => {
  const v = makeView('Mine', state())
  assert.equal(v.name, 'Mine')
  assert.deepEqual(v.columns, ['age', 'region'])
  assert.deepEqual(v.filters.map(([n]) => n), ['age', 'region'])
  assert.equal(v.filters[1][1].join, 'or')
  assert.equal(v.where, 'income > 3')
  assert.equal(v.searchInvert, true)
  assert.deepEqual(v.sort, [{ name: 'age', dir: 'desc' }])
  assert.match(describeView(v), /2 columns · 2 filters · search · WHERE · sorted by age ↓/)
})

test('signatures ignore names and the counts panel but see every filter change', () => {
  const a = makeView('a', state())
  const b = makeView('b', state({ counts: { by: ['region'] } }))
  assert.equal(viewSignature(a), viewSignature(b))
  const c = makeView('c', state({ sort: [{ name: 'age', dir: 'asc' }] }))
  assert.notEqual(viewSignature(a), viewSignature(c))
  const s = state()
  s.specs[0][1].paused = true
  assert.notEqual(viewSignature(a), viewSignature(makeView('d', s)))
})

test('saved views round-trip through JSON and bad entries are dropped', () => {
  const v = makeView('One', state({ counts: { by: ['region', 'age'], bins: [null, 'range'], value: 'age', stat: 'median' } }))
  const text = serializeSaved([v, { name: '' }, { nope: 1 }, makeView('One', state())])
  const back = parseSaved(text)
  assert.equal(back.length, 1)
  assert.equal(viewSignature(back[0]), viewSignature(v))
  assert.deepEqual(back[0].counts, { by: ['region', 'age'], bins: [null, 'range'], value: 'age', stat: 'median' })
  assert.deepEqual(parseSaved('not json'), [])
  assert.deepEqual(parseSaved('null'), [])
})

test('the Counts bars choice is kept when valid and dropped otherwise', () => {
  const counts = (bars) => makeView('B', state({ counts: { by: ['region'], value: 'age', stat: 'mean', bars } })).counts
  assert.equal(counts('value').bars, 'value')
  assert.equal(counts('rows').bars, 'rows')
  assert.equal('bars' in counts('sideways'), false)
  assert.equal('bars' in counts(undefined), false)
  assert.equal('bars' in counts(1), false)
  const back = parseSaved(serializeSaved([makeView('B', state({ counts: { by: ['region'], value: 'age', bars: 'rows' } }))]))
  assert.equal(back[0].counts.bars, 'rows')
  assert.equal(normalizeView({ name: 'x', counts: { by: ['region'], bars: 'value' } }).counts.bars, 'value')
  assert.equal('bars' in normalizeView({ name: 'x', counts: 'region' }).counts, false)
})

test('views from R: missing parts get defaults; scalars become lists', () => {
  const v = normalizeView({ name: ' West ', where: "region = 'West'", sort: { name: 'age', dir: 'desc' }, counts: 'region' })
  assert.equal(v.name, 'West')
  assert.equal(v.columns, null)
  assert.deepEqual(v.filters, [])
  assert.deepEqual(v.sort, [{ name: 'age', dir: 'desc' }])
  assert.deepEqual(v.counts.by, ['region'])
  assert.equal(normalizeView({ columns: ['a'] }), null)
  assert.deepEqual(normalizeView({ name: 'x', columns: 'a' }).columns, ['a'])
})

test('R code for a view', () => {
  const v = makeView('', state({ counts: { by: ['region'] } }))
  const code = viewToR(v, 'age >= 30 AND "odd \\\\ name" = \'x\'', 'My "view"')
  assert.equal(code, [
    '"My \\"view\\"" = plank_view(',
    '  columns = c("age", "region"),',
    '  where = "age >= 30 AND \\"odd \\\\\\\\ name\\" = \'x\'",',
    '  sort = "-age",',
    '  counts = "region"',
    ')',
  ].join('\n'))
  const bare = viewToR(makeView('', state({ columns: [], sort: [] })), '')
  assert.equal(bare, 'plank_view(\n  columns = character(0)\n)')
})

test('a view brings the formulas of its calculated columns', () => {
  const formulas = [{ name: 'per year', text: 'income / age', tag: 'dbl' }, { name: 'older', text: "age >= 65 AND note != \"x\"" }]
  const v = makeView('c', state({ calculated: formulas }))
  assert.deepEqual(v.calculated, formulas.map(({ name, text }) => ({ name, text })))
  assert.deepEqual(parseSaved(serializeSaved([v]))[0].calculated, v.calculated)
  assert.notEqual(viewSignature(v), viewSignature(makeView('c', state())), 'another formula is another view')
  assert.equal(viewSignature(v), viewSignature({ ...v, calculated: v.calculated.slice().reverse() }))
  const old = { ...v }
  delete old.calculated
  assert.equal(viewSignature(old), viewSignature(makeView('c', state())), 'views saved before there were any')
  assert.match(viewToR(v, ''), /\n {2}columns = c\("age", "region"\),\n {2}calculated = c\("per year" = "income \/ age", older = "age >= 65 AND note != \\"x\\""\),\n/)
  assert.deepEqual(viewWithout(v, new Set(['older'])).view.calculated, [{ name: 'per year', text: 'income / age' }])
  assert.deepEqual(normalizeView({ name: 'x' }).calculated, [])
  assert.deepEqual(normalizeView({ name: 'x', calculated: [{ name: 'a', text: 'b' }, { name: 'a', text: 'c' }, { name: 'z', text: ' ' }, null, 'q', { text: 'b' }] }).calculated, [{ name: 'a', text: 'b' }])
})

test('a view keeps a cross-table', () => {
  const cross = { rows: 'region', cols: 'age', bins: [null, 'range'], show: 'mean', value: 'age', totals: false, sort: '-total' }
  const v = makeView('x', state({ cross }))
  assert.deepEqual(v.cross, cross)
  assert.deepEqual(parseSaved(serializeSaved([v]))[0].cross, cross)
  assert.equal(viewSignature(v), viewSignature(makeView('x', state())), 'like the Counts panel, it does not decide by itself')
  assert.match(describeView(v), /cross-table region × age$/)
  assert.match(viewToR(v, ''), /\n {2}cross_table = list\(rows = "region", columns = "age", columns_by = "range", show = "mean", value = "age", totals = FALSE, sort = "-total"\)\n\)$/)
  const short = (c) => /cross_table = (.*)\n/.exec(viewToR(makeView('x', state({ cross: c })), ''))[1]
  assert.equal(short({ rows: 'region', cols: 'age' }), 'c("region", "age")')
  assert.equal(short({ rows: 'region' }), '"region"')
  assert.equal(short({ rows: 'region', cols: 'age', show: 'col' }), 'list(rows = "region", columns = "age", show = "column")')
  assert.equal(viewWithout(v, new Set(['age'])).view.cross, null)
  assert.deepEqual(viewWithout(v, new Set(['other'])).view.cross, cross)
  assert.equal(normalizeView({ name: 'x' }).cross, null)
  assert.deepEqual(normalizeView({ name: 'x', cross: { rows: 'a' } }).cross, { rows: 'a', cols: null, bins: [null, null], show: 'count', value: null, totals: true, sort: 'rows' })
})

test('a view keeps the summary row when it is on', () => {
  const on = makeView('s', state({ summary: { age: 'median', gone: 'mean', region: 'average' } }))
  assert.deepEqual(on.summary, { age: 'median' })
  assert.equal(makeView('s', state()).summary, null)
  assert.deepEqual(makeView('s', state({ summary: {} })).summary, {})
  // Like the Counts panel, it is not part of what makes a view current by itself.
  assert.equal(viewSignature(on), viewSignature(makeView('s', state())))
  assert.match(describeView(on), /summary row/)
  assert.deepEqual(parseSaved(serializeSaved([on]))[0].summary, { age: 'median' })
  // From R: TRUE, a named list, an empty list, or left out.
  assert.deepEqual(normalizeView({ name: 'x', summary: true }).summary, {})
  assert.deepEqual(normalizeView({ name: 'x', summary: { a: 'sum' } }).summary, { a: 'sum' })
  assert.deepEqual(normalizeView({ name: 'x', summary: [] }).summary, {})
  assert.equal(normalizeView({ name: 'x' }).summary, null)
  assert.equal(normalizeView({ name: 'x', summary: 'yes' }).summary, null)
})

test('R code for the summary row', () => {
  const code = (summary, columns) => viewToR(makeView('', state({ columns, sort: [], specs: [], summary })), '')
  assert.match(code({}, ['age']), /summary = TRUE\n/)
  assert.match(code({ age: 'median' }, ['age']), /summary = c\(age = "median"\)/)
  assert.match(code({ 'odd "name"': 'sum', 'if': 'min', '.2x': 'max', '.x': 'max' }, ['odd "name"', 'if', '.2x', '.x']),
    /summary = c\("odd \\"name\\"" = "sum", "if" = "min", "\.2x" = "max", \.x = "max"\)/)
})

test('pinned columns are part of a view', () => {
  const v = makeView('p', state({ pinned: ['region', 'gone'] }))
  assert.deepEqual(v.pinned, ['region'])
  assert.notEqual(viewSignature(v), viewSignature(makeView('p', state())))
  assert.match(describeView(v), /1 pinned/)
  assert.match(viewToR(v, ''), /pin = "region"/)
  assert.deepEqual(normalizeView({ name: 'x', pinned: 'a' }).pinned, ['a'])
  assert.deepEqual(parseSaved(serializeSaved([v]))[0].pinned, ['region'])
})

test('R code without the columns added in the browser', () => {
  const v = makeView('x', state({
    columns: ['age', 'ratio', 'region'], pinned: ['ratio'], sort: [{ name: 'ratio', dir: 'desc' }, { name: 'age', dir: 'asc' }],
    specs: [['ratio', { ...emptySpec(), min: 2, minText: '2' }]],
    counts: { by: ['ratio', 'region'] }, summary: { ratio: 'max', age: 'min' },
  }))
  const { view, left, filtered } = viewWithout(v, new Set(['ratio', 'unused']))
  assert.deepEqual([view.columns, view.pinned, view.sort, view.filters, view.counts.by, view.summary, left, filtered],
    [['age', 'region'], [], [{ name: 'age', dir: 'asc' }], [], ['region'], { age: 'min' }, ['ratio'], ['ratio']])
  assert.equal(viewWithout({ ...v, counts: { by: ['ratio'] } }, new Set(['ratio'])).view.counts, null)
  assert.deepEqual(v.columns, ['age', 'ratio', 'region'], 'the view itself is untouched')
  // a line break in a name cannot end the comment
  assert.match(viewToR(view, '', '', ['Left out: a\nsystem("x")']), /^# Left out: a system\("x"\)\nplank_view\(/)
  assert.ok(!viewToR(v, '').startsWith('#'))
})
