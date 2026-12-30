import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildColumn, cellText, typeTag } from '../src/store.js'
import {
  readFormula, buildCalculated, brokenCalculated, formulaName, formulaUses, dependents, circleProblem, renameInFormula, formulasBehind,
  serializeFormulas, deserializeFormulas,
} from '../src/calc.js'
import { makeMarker, setMarks } from '../src/markers.js'
import { compileQuery, parseQuery } from '../src/query.js'

const day = (...d) => d.map((x) => (x === null ? null : Date.UTC(2024, 2, x)))
const cols = {
  a: buildColumn('a', [1, 2, null, -4]),
  b: buildColumn('b', [10, null, null, 2.5]),
  c: buildColumn('c', [100, 200, null, 0]),
  region: buildColumn('region', ['West', 'South', null, 'West']),
  ok: buildColumn('ok', [true, false, null, true]),
  start: buildColumn('start', day(9, 10, 11, null), { kind: 'date' }),
  end: buildColumn('end', day(12, 10, 1, 5), { kind: 'date' }),
  // 05:00 UTC on 10 March is still 9 March in Chicago
  when: buildColumn('when', [Date.UTC(2024, 2, 10, 5), Date.UTC(2024, 2, 10, 7), null, Date.UTC(2024, 2, 11, 5)], { kind: 'datetime', tz: 'America/Chicago' }),
  'odd name': buildColumn('odd name', [1, 2, 3, 4]),
}
const names = Object.keys(cols)
const calc = (text, opts) => buildCalculated('new', text, readFormula(text, names), (name) => cols[name], 4, opts)
const texts = (text) => { const col = calc(text); return Array.from({ length: 4 }, (_, i) => cellText(col, i)) }
const fails = (text, want) => assert.throws(() => calc(text), (err) => { assert.match(err.short, want); return true })

test('arithmetic: a missing value gives a missing one', () => {
  assert.deepEqual(texts('a + b * 2'), ['21', null, null, '1'])
  assert.deepEqual(texts('c / a'), ['100', '100', null, '0'])
  assert.deepEqual(texts('a / c'), ['0.01', '0.01', null, null], 'division by zero is missing')
  assert.equal(typeTag(calc('a * 2')), 'int')
  assert.equal(typeTag(calc('b / 3')), 'dbl')
})

test('SUM, MEAN, MIN and MAX go across the row and skip missing values', () => {
  assert.deepEqual(texts('SUM(a, b, c)'), ['111', '202', null, '-1.5'])
  assert.deepEqual(texts('MEAN(a, b, c)'), ['37', '101', null, '-0.5'])
  assert.deepEqual(texts('min(a, b)'), ['1', '2', null, '-4'])
  assert.deepEqual(texts('MAX(a, b, 5)'), ['10', '5', '5', '5'])
  assert.deepEqual(texts('SUM(ok, ok)'), ['2', '0', null, '2'], 'TRUE counts as 1')
  assert.deepEqual(texts('MAX(start, end)'), ['2024-03-12', '2024-03-10', '2024-03-11', '2024-03-05'])
  fails('SUM(a)', /works across columns, so it needs at least two/)
  fails('SUM(a, region)', /'SUM' needs numbers, but 'region' is text/)
  fails('MAX(a, start)', /one kind, but these are a number and a date/)
})

test('ROUND, SQRT and LOG', () => {
  assert.deepEqual(texts('ROUND(b)'), ['10', null, null, '3'])
  assert.deepEqual(texts('ROUND(b / 3, 2)'), ['3.33', null, null, '0.83'])
  assert.deepEqual(texts('ROUND(c + 51, -2)'), ['200', '300', null, '100'])
  assert.deepEqual(texts('SQRT(a)'), ['1', '1.414214', null, null])
  assert.deepEqual(texts('LOG(c, 10)'), ['2', '2.30103', null, null])
  assert.deepEqual(texts('LOG(a)'), ['0', '0.6931472', null, null])
  fails('ROUND(b, a)', /whole number of decimals/)
  fails('LOG(b, 1)', /a base such as 10/)
})

test('IF: a missing condition gives a missing value', () => {
  assert.deepEqual(texts("IF(a >= 2, 'high', 'low')"), ['low', 'high', null, 'low'])
  assert.deepEqual(texts("IF(a IS NULL OR a < 0, 'odd', region)"), ['West', 'South', 'odd', 'odd'])
  assert.deepEqual(texts('IF(ok, a, NULL)'), ['1', null, null, '-4'])
  assert.deepEqual(texts('IF(ok, start, end)'), ['2024-03-09', '2024-03-10', null, null])
  assert.deepEqual(texts("IF(a > 0, IF(b > 5, 'x', 'y'), 'z')"), ['x', null, null, 'z'])
  assert.equal(calc("IF(a > 0, 'x', 'y')").type, 'category')
  fails("IF(a > 0, 'x', 1)", /one kind, but these are text and a number/)
  fails('IF(a, 1, 2)', /'a' is not a logical column/)
  fails('IF(ok, 1)', /needs a condition and two values/)
  fails('IF(ok, NULL, NULL)', /only missing ones/)
})

test('a condition gives TRUE or FALSE', () => {
  const col = calc('a > 0 AND ok')
  assert.equal(col.type, 'boolean')
  assert.deepEqual(texts('a > 0 AND ok'), ['TRUE', 'FALSE', null, 'FALSE'])
  assert.deepEqual(texts('region IS NULL'), ['FALSE', 'FALSE', 'TRUE', 'FALSE'])
  assert.deepEqual(texts('ok'), ['TRUE', 'FALSE', null, 'TRUE'])
})

test('dates: days between, days away, and their parts', () => {
  assert.deepEqual(texts('end - start'), ['3', '0', '-10', null])
  assert.deepEqual(texts('start + 7'), ['2024-03-16', '2024-03-17', '2024-03-18', null])
  assert.deepEqual(texts('1 + start'), ['2024-03-10', '2024-03-11', '2024-03-12', null])
  assert.deepEqual(texts("end - '2024-03-01'"), ['11', '9', '0', '4'])
  assert.deepEqual(texts('YEAR(start + 365)'), ['2025', '2025', '2025', null])
  assert.equal(typeTag(calc('start - 1')), 'date')
  // the clock in Chicago says 9, 10 and 11 March
  assert.deepEqual(texts('DAY(when)'), ['9', '10', null, '11'])
  const later = calc('when + 1')
  assert.equal(later.type, 'datetime')
  assert.equal(later.tz, 'America/Chicago')
  assert.deepEqual(texts('when + 1 - when'), ['1', '1', null, '1'])
  fails('start * 2', /'\*' does not work on dates/)
  fails('start + end', /'-' gives the days between them/)
  fails('2 - start', /'-' does not work on dates/)
  fails('-start', /'-' does not work on dates/)
})

test('text', () => {
  assert.deepEqual(texts('UPPER(region)'), ['WEST', 'SOUTH', null, 'WEST'])
  assert.deepEqual(texts('LENGTH(region)'), ['4', '5', null, '4'])
  assert.equal(calc('UPPER(region)').type, 'category')
})

test('the same functions work in a WHERE query', () => {
  const rows = (text) => { const t = compileQuery(parseQuery(text).ast, (name) => cols[name]); return [0, 1, 2, 3].filter((i) => t(i) === 1) }
  assert.deepEqual(rows('SUM(a, b) > 5'), [0])
  assert.deepEqual(rows("start + 1 >= '2024-03-11'"), [1, 2])
  assert.deepEqual(rows('end - start > 1'), [0])
  assert.deepEqual(rows("IF(ok, 'y', 'n') = 'n'"), [1])
})

test('what is wrong with a formula is said plainly', () => {
  fails('  ', /^Type a formula$/)
  fails('a +', /^Unexpected end of formula$/)
  fails('nope * 2', /^Unknown column 'nope'$/)
  fails('AVG(a, b)', /^Unknown function AVG\(\)$/)
  fails('toString(a)', /^Unknown function toString\(\)$/)
  fails('region * 2', /'\*' needs numbers, but 'region' is text/)
  fails('NULL', /only missing ones/)
})

test('marks are text, and count as numbers where a number is wanted', () => {
  const rating = makeMarker('rating', 4)
  setMarks(rating, [0], '10')
  setMarks(rating, [1], ' 2.5 ')
  setMarks(rating, [2], 'unsure')
  const all = { ...cols, rating }
  const run = (text, at = all) => {
    const col = buildCalculated('new', text, readFormula(text, Object.keys(at)), (name) => at[name], 4)
    return Array.from({ length: 4 }, (_, i) => cellText(col, i))
  }
  assert.deepEqual(run('rating * 2'), ['20', '5', null, null])
  assert.deepEqual(run('MEAN(rating, a)'), ['5.5', '2.25', null, '-4'])
  assert.deepEqual(run('MAX(rating, 3)'), ['10', '3', '3', '3'])
  assert.deepEqual(run('rating >= 9'), ['TRUE', 'FALSE', null, null], 'by size, not as text')
  assert.deepEqual(run('9 <= rating'), ['TRUE', 'FALSE', null, null])
  assert.deepEqual(run('rating = 10'), ['TRUE', 'FALSE', 'FALSE', null])
  assert.deepEqual(run("IF(rating = 'unsure', 'ask', 'fine')"), ['fine', 'fine', 'ask', null])
  assert.deepEqual(run('UPPER(rating)'), ['10', ' 2.5 ', 'UNSURE', null])
  // the WHERE query sees them the same way
  const test1 = compileQuery(parseQuery('rating BETWEEN 2 AND 9').ast, () => rating)
  assert.deepEqual([0, 1, 2, 3].map(test1), [0, 1, 2, 2])

  const flag = makeMarker('flag', 4)
  assert.deepEqual(run('SUM(flag, a)', { ...cols, flag }), ['1', '2', null, '-4'], 'nothing marked yet')
  setMarks(flag, [0, 1], 'yes')
  assert.throws(() => run('flag * 2', { ...cols, flag }), /'\*' needs numbers, but 'flag' is text/)
})

test('formulas that use one another', () => {
  const list = ['a', 'b', 'x', 'y', 'z', 'odd name']
  assert.deepEqual(formulaUses('X + a * "odd name" + a', list), ['x', 'a', 'odd name'])
  assert.deepEqual([formulaUses('gone + a', list), formulaUses('a +', list)], [['a'], []])
  const uses = new Map([['z', ['y']], ['y', ['x', 'b']], ['x', ['a']], ['w', ['b']]])
  assert.deepEqual(dependents(['a'], uses), ['z', 'y', 'x'])
  assert.deepEqual(dependents(['x'], uses), ['z', 'y'])
  assert.deepEqual(dependents(['b'], uses), ['z', 'y', 'w'])
  assert.deepEqual(dependents(['z'], uses), [])
  assert.equal(circleProblem('x', ['a'], uses), null)
  assert.equal(circleProblem('w', ['z'], uses), null)
  assert.equal(circleProblem('x', ['x'], uses), "'x' cannot use itself")
  assert.equal(circleProblem('x', ['a', 'z'], uses), "'x' cannot use 'z', which is worked out from 'x'")
  // saved by hand or damaged: every column in the circle is told so, and one that only uses it is not
  const ring = new Map([['p', ['q']], ['q', ['p']], ['r', ['q']]])
  assert.deepEqual(dependents(['p'], ring), ['p', 'q', 'r'])
  assert.deepEqual([...ring].map(([name, needs]) => circleProblem(name, needs, ring) !== null), [true, true, false])
  // a column whose own formula is broken
  const broken = brokenCalculated('x', 'gone', 4, 'no')
  assert.throws(() => buildCalculated('y', 'x + 1', readFormula('x + 1', ['x']), () => broken, 4), /The formula of 'x' does not work/)
})

test('the formulas behind some columns', () => {
  const list = [{ name: 'x', text: 'a * 2', tag: 'int' }, { name: 'y', text: 'x + b' }, { name: 'z', text: 'b' }, { name: 'w', text: 'W2 +' }]
  const all = ['a', 'b', 'x', 'y', 'z', 'w']
  const names = (...of) => formulasBehind(of, list, all).map((f) => f.name)
  assert.deepEqual(names('a', 'y'), ['x', 'y'])
  assert.deepEqual(names('z', 'w', 'gone'), ['z', 'w'])
  assert.deepEqual(names('a'), [])
  assert.deepEqual(formulasBehind(['x'], list, all), [{ name: 'x', text: 'a * 2' }])
})

test('renaming a column changes the formulas that use it', () => {
  const before = ['a', 'b', 'odd name', 'Mean']
  const to = (text, from, name) => renameInFormula(text, from, name, before, before.map((x) => (x === from ? name : x)))
  assert.equal(to('a + A * b / "a"', 'a', 'income'), 'income + income * b / income')
  assert.equal(to("IF(a > 1, 'a', `b`)", 'a', 'my col'), "IF(\"my col\" > 1, 'a', `b`)")
  assert.equal(to('MEAN(Mean, a)', 'Mean', 'avg'), 'MEAN(avg, a)', 'not the function')
  assert.equal(to('"odd name"\n + 1', 'odd name', 'x"y'), '"x""y"\n + 1')
  assert.equal(to('a +', 'a', 'z'), 'a +', 'one that cannot be read is left alone')
  assert.equal(to('b', 'a', 'z'), 'b')
})

test('the column says where it came from, and a preview works out only its rows', () => {
  const col = calc('a\n  * 2')
  assert.deepEqual([col.calculated, col.label, col.formula], [true, '= a * 2', 'a\n  * 2'])
  const some = calc('a * 2', { rows: [3, 0] })
  assert.deepEqual([some.n, cellText(some, 0), cellText(some, 1)], [2, '-8', '2'])
  const broken = brokenCalculated('new', 'gone * 2', 4, "Unknown column 'gone'")
  assert.deepEqual([broken.n, broken.nullCount, broken.error, broken.calculated], [4, 4, "Unknown column 'gone'", true])
})

test('names are quoted only when they need it', () => {
  const all = ['a', 'odd name', 'not', 'x"y', 'Sepal.Length', 'A', 'sum']
  assert.deepEqual(all.map((name) => formulaName(name, all)), ['a', '"odd name"', '"not"', '"x""y"', 'Sepal.Length', 'A', 'sum'])
})

test('formulas are saved without values, and damaged ones are dropped', () => {
  const json = serializeFormulas([{ name: 'x', text: 'a * 2', tag: 'int', col: cols.a }, { name: 'a', text: 'b', tag: 'dbl' }])
  assert.equal(json, '{"v":1,"cols":[{"name":"x","text":"a * 2","tag":"int"},{"name":"a","text":"b","tag":"dbl"}]}')
  assert.deepEqual(deserializeFormulas(json, (name) => name in cols), [{ name: 'x', text: 'a * 2', tag: 'int' }])
  assert.deepEqual(deserializeFormulas('{"v":1,"cols":[{"name":"x"},null,{"name":"y","text":"a"},{"name":"y","text":"b"}]}', () => false), [{ name: 'y', text: 'a', tag: '' }])
  for (const bad of [null, '', 'nonsense', '{"v":2,"cols":[]}', '[]']) assert.deepEqual(deserializeFormulas(bad, () => false), [])
})
