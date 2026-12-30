import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildColumn } from '../src/store.js'
import { FIGURES, figureChoices, figureFor, figureLabel, figureShort, columnFigure, formatFigure } from '../src/figures.js'

const all = (col) => Uint32Array.from({ length: col.n }, (_, i) => i)
const fig = (col, view, stat) => columnFigure(col, Uint32Array.from(view), stat).value

const num = buildColumn('num', [5, 3, null, 8, 1, 9, 2, null, 7, 4])
const lgl = buildColumn('lgl', [true, false, null, true, false, true, null, false, true, true])
const cat = buildColumn('cat', ['a', 'b', 'a', null, 'c', 'b', 'a', 'c', 'a', 'b'], { levels: ['c', 'b', 'a', 'unused'] })
const day = buildColumn('day', Array.from({ length: 10 }, (_, i) => (i === 3 ? null : Date.UTC(2024, 0, 10 - i))), { kind: 'date' })
const str = buildColumn('str', Array.from({ length: 200 }, (_, i) => (i % 10 ? 'v' + (i % 70) : null)))

test('the usual figure depends on the kind of column', () => {
  assert.deepEqual([num, lgl, cat, day, str].map((c) => figureFor(c)), ['mean', 'mean', 'distinct', 'min', 'distinct'])
  assert.equal(str.type, 'string')
  assert.equal(figureFor(num, 'median'), 'median')
  assert.equal(figureFor(num, 'none'), 'none')
  // A figure that does not suit the column falls back to the usual one.
  assert.equal(figureFor(cat, 'median'), 'distinct')
  assert.equal(figureFor(day, 'sum'), 'min')
  assert.equal(figureFor({ ...num, error: 'bad' }, 'mean'), 'none')
  for (const col of [num, lgl, cat, day, str]) for (const [key] of figureChoices(col)) assert.ok(FIGURES.has(key))
})

test('names', () => {
  assert.equal(figureLabel(day, 'min'), 'Earliest')
  assert.equal(figureShort(day, 'min'), 'Min')
  assert.equal(figureLabel(lgl, 'mean'), '% TRUE')
  assert.equal(figureShort(lgl, 'mean'), 'TRUE')
  assert.equal(figureShort(num, 'none'), '')
})

test('figures over every row leave missing values out', () => {
  assert.equal(fig(num, all(num), 'sum'), 39)
  assert.equal(fig(num, all(num), 'mean'), 39 / 8)
  assert.equal(fig(num, all(num), 'median'), 4.5)
  assert.equal(fig(num, all(num), 'min'), 1)
  assert.equal(fig(num, all(num), 'max'), 9)
  assert.equal(fig(num, all(num), 'missing'), 2)
  assert.equal(fig(num, all(num), 'distinct'), 8)
  assert.equal(columnFigure(num, all(num), 'mean').valid, 8)
})

test('figures follow the rows in view, in any order', () => {
  const view = [8, 2, 0, 1]
  assert.equal(fig(num, view, 'median'), 5)
  assert.equal(fig(num, view, 'mean'), 5)
  assert.equal(fig(num, view, 'missing'), 1)
  assert.equal(fig(lgl, view, 'mean'), 2 / 3)
  assert.equal(fig(lgl, view, 'sum'), 2)
  assert.equal(fig(cat, view, 'distinct'), 2)
  assert.equal(fig(cat, all(cat), 'distinct'), 3)
  assert.equal(fig(day, [0, 1, 3], 'min'), Date.UTC(2024, 0, 9))
  // Text: values 1 and 71 repeat, row 10 is missing.
  assert.equal(fig(str, [1, 71, 141, 2, 10], 'distinct'), 2)
  assert.equal(fig(str, [1, 71, 141, 2, 10], 'missing'), 1)
  assert.equal(fig(num, [0, 0 + 1, 2], 'distinct'), 2)
})

test('nothing to work from gives null, not zero', () => {
  for (const stat of ['mean', 'median', 'sum', 'min', 'max']) {
    assert.equal(fig(num, [], stat), null)
    assert.equal(fig(num, [2, 7], stat), null)
  }
  assert.equal(fig(num, [], 'missing'), 0)
  assert.equal(fig(num, [], 'distinct'), 0)
  assert.equal(formatFigure(num, 'mean', null), '–')
})

test('median matches sorting, whatever the order and ties', () => {
  let seed = 7
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const byHand = (xs) => {
    const s = xs.slice().sort((a, b) => a - b)
    const k = s.length >> 1
    return s.length & 1 ? s[k] : (s[k - 1] + s[k]) / 2
  }
  for (let len = 1; len <= 60; len++) {
    for (const make of [() => rnd() * 100 - 50, () => Math.floor(rnd() * 4), (_, i) => i, (_, i) => -i, () => 3]) {
      const xs = Array.from({ length: len }, make)
      const col = buildColumn('x', xs)
      assert.equal(fig(col, all(col), 'median'), byHand(xs), `${len}: ${xs}`)
    }
  }
  // The column itself is not reordered.
  const xs = Array.from({ length: 50 }, () => rnd())
  const col = buildColumn('x', xs)
  fig(col, all(col), 'median')
  assert.deepEqual(Array.from(col.num), xs)
})

test('infinite and not-a-number values', () => {
  const col = buildColumn('x', [1, Infinity, NaN, 4])
  assert.equal(fig(col, all(col), 'max'), Infinity)
  assert.equal(formatFigure(col, 'max', Infinity), 'Inf')
  assert.equal(fig(col, all(col), 'median'), 4)
  assert.equal(fig(col, [0, 2, 3], 'mean'), 2.5)
})

test('text of a figure', () => {
  assert.equal(formatFigure(num, 'mean', 61234.5678), '61234.57')
  assert.equal(formatFigure(num, 'mean', 61234.5678, { decimals: null, big: true }), '61,234.57')
  assert.equal(formatFigure(num, 'mean', 61234.5678, { decimals: 0, big: false }), '61235')
  assert.equal(formatFigure(num, 'sum', 6123456.5), '6,123,456.5')
  assert.equal(formatFigure(num, 'min', 1998), '1998')
  assert.equal(formatFigure(num, 'mean', 0.0123456), '0.01235')
  assert.equal(formatFigure(num, 'mean', -12), '-12')
  assert.equal(formatFigure(num, 'mean', 0.000012345), '0.000012345')
  assert.equal(formatFigure(num, 'missing', 12345), '12,345')
  assert.equal(formatFigure(lgl, 'mean', 2 / 3), '66.7%')
  assert.equal(formatFigure(lgl, 'sum', 12345), '12,345')
  assert.equal(formatFigure(day, 'min', Date.UTC(2024, 0, 2)), '2024-01-02')
  assert.equal(formatFigure(day, 'median', Date.UTC(2024, 0, 2, 12)), '2024-01-02')
  const at = buildColumn('at', [new Date(Date.UTC(2024, 0, 2, 3, 4, 5, 678))])
  assert.equal(formatFigure(at, 'max', at.num[0]), '2024-01-02 03:04:05.678')
  assert.equal(formatFigure(at, 'median', at.num[0]), '2024-01-02 03:04:06')
})
