import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sortView } from '../src/filters.js'
import { radixSort, RADIX_ROWS } from '../src/rowsort.js'

const sorted = (nums, desc = false) =>
  Array.from(radixSort(Uint32Array.from(nums, (_, i) => i), [Float64Array.from(nums)], [desc]), (i) => nums[i])

test('numbers of every kind sort in order, missing always last', () => {
  const nums = [3, NaN, -Infinity, 0.5, -2, 1e308, Infinity, 5e-324, -5e-324, 0, NaN, -1e308]
  const up = [-Infinity, -1e308, -2, -5e-324, 0, 5e-324, 0.5, 3, 1e308, Infinity]
  assert.deepEqual(sorted(nums), [...up, NaN, NaN])
  assert.deepEqual(sorted(nums, true), [...up.reverse(), NaN, NaN])
})

test('ties keep the row order in both directions, and -0 ties with 0', () => {
  for (const desc of [false, true]) {
    const view = radixSort(Uint32Array.of(0, 1, 2, 3, 4), [Float64Array.of(0, -0, 7, 0, 7)], [desc])
    assert.deepEqual(Array.from(view), desc ? [2, 4, 0, 1, 3] : [0, 1, 3, 2, 4])
  }
})

test('the radix sort and the comparison sort agree', () => {
  // A small generator, so that a failure can be repeated.
  let seed = 7
  const rand = () => (seed = (seed * 48271) % 2147483647) / 2147483647
  const int = (n) => Math.floor(rand() * n)
  const odd = [NaN, 0, -0, Infinity, -Infinity, 1, -1, 1.5]
  const kinds = [() => odd[int(odd.length)], () => int(5) - 2, () => (rand() - 0.5) * 1e6, () => 1.6e12 + int(2000) * 864e5]
  for (let round = 0; round < 300; round++) {
    const n = 1 + int(200)
    const sort = Array.from({ length: 1 + int(3) }, () => {
      const make = kinds[int(kinds.length)]
      return { col: { n, num: Float64Array.from({ length: n }, make) }, dir: int(2) ? 'desc' : 'asc' }
    })
    const rows = Array.from({ length: n }, (_, i) => i).filter(() => rand() < 0.8)
    assert.deepEqual(
      Array.from(sortView(Uint32Array.from(rows), sort, 0)),
      Array.from(sortView(Uint32Array.from(rows), sort, Infinity)), `round ${round}`)
  }
})

test('a long view takes the radix path', () => {
  const n = RADIX_ROWS + 10
  const num = Float64Array.from({ length: n }, (_, i) => (i * 7919) % n)
  const view = sortView(Uint32Array.from({ length: n }, (_, i) => i), [{ col: { n, num }, dir: 'desc' }])
  for (let i = 1; i < n; i++) assert.ok(num[view[i - 1]] > num[view[i]])
})
