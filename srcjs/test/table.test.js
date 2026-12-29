import { test } from 'node:test'
import assert from 'node:assert/strict'
import { tableToColumns, viewRows } from '../src/table.js'
import { datasetFromColumns } from '../src/load.js'

test('columns keep the types their values have; anything mixed is text', () => {
  const cols = tableToColumns({
    columns: [
      { name: 'n', values: [1, 2.5, null] },
      { name: 'b', values: [true, null, false] },
      { name: 'd', values: [new Date(Date.UTC(2024, 0, 2)), null, null] },
      { name: 'mixed', values: [1, 'a', null] },
      { name: 'zip', values: ['00501', '10001', null] },
      { name: 'obj', values: [{ a: 1 }, null, null] },
    ],
  })
  assert.deepEqual(cols.map((c) => c.info), [
    { base: 'number', integer: null }, { base: 'boolean' }, { kind: 'datetime' }, {}, {}, {},
  ])
  assert.deepEqual(cols[3].values, ['1', 'a', null])
  assert.deepEqual(cols[4].values, ['00501', '10001', null], 'leading zeros stay')
  assert.equal(cols[5].values[0], '{"a":1}')
  assert.equal(cols[2].values[0], Date.UTC(2024, 0, 2))
})

test('rows with names, and types given by the page', () => {
  const cols = tableToColumns({
    columns: ['id', 'when', 'ok', 'note'],
    rows: [['1', '2024-03-01', 'true', 'x'], ['2', '', 'false', null], ['3', '2024-03-05', null, 'z']],
    types: { id: 'integer', when: 'date', ok: 'boolean' },
  })
  assert.deepEqual(cols.map((c) => c.name), ['id', 'when', 'ok', 'note'])
  assert.deepEqual(cols[0].values, [1, 2, 3])
  assert.equal(cols[0].info.integer, true)
  assert.deepEqual(cols[1].values, [Date.UTC(2024, 2, 1), null, Date.UTC(2024, 2, 5)])
  assert.deepEqual(cols[2].values, [true, false, null])
  assert.deepEqual(cols[3].values, ['x', null, 'z'])
})

test('infer: true types text the way a CSV file is typed', () => {
  const cols = tableToColumns({ columns: ['a', 'b', 'c'], rows: [['1', 'TRUE', '007'], ['2.5', 'FALSE', '008']] }, { infer: true })
  assert.equal(cols[0].info.base, 'number')
  assert.equal(cols[1].info.base, 'boolean')
  assert.deepEqual(cols[2].values, ['007', '008'])
})

test('names are made unique and bad tables are refused', () => {
  const cols = tableToColumns({ columns: [{ name: 'a', values: [1] }, { name: 'a', values: [2] }, { values: [3] }] })
  assert.deepEqual(cols.map((c) => c.name), ['a', 'a_', 'V3'])
  assert.throws(() => tableToColumns(null), /columns/)
  assert.throws(() => tableToColumns({ columns: [{ name: 'a', values: [1, 2] }, { name: 'b', values: [1] }] }), /has 1 values/)
  assert.throws(() => tableToColumns({ columns: [{ name: 'a', values: [1], type: 'money' }] }), /unknown type/)
})

test('the columns open as a dataset', async () => {
  const ds = datasetFromColumns(tableToColumns({ columns: ['x', 'y'], rows: [[1, 'a'], [2, 'b']] }))
  assert.equal(ds.n, 2)
  const x = await ds.column('x')
  assert.equal(x.type, 'number')
  assert.equal(x.integer, true)
  assert.notEqual((await ds.column('y')).type, 'number')
})

test('viewRows gives the rows shown as plain values, in the form openTable takes', async () => {
  const table = {
    columns: ['id', 'when', 'ok', 'group', 'rate'],
    rows: [[1, '2024-03-01', true, 'a', 0.5], [2, null, false, 'b', null], [3, '2024-03-05', null, null, 2]],
    types: { id: 'integer', when: 'date', ok: 'boolean', group: 'text', rate: 'number' },
  }
  const ds = datasetFromColumns(tableToColumns(table), {})
  const cols = await Promise.all(table.columns.map((name) => ds.column(name)))
  // Sorted the other way round, the second row filtered out.
  const out = viewRows(cols, Uint32Array.from([2, 0]))
  assert.deepEqual(out, {
    columns: table.columns, types: table.types,
    rows: [[3, '2024-03-05', null, null, 2], [1, '2024-03-01', true, 'a', 0.5]],
    start: 0, total: 2,
  })
  const again = datasetFromColumns(tableToColumns(out), {})
  const back = await Promise.all(out.columns.map((name) => again.column(name)))
  assert.deepEqual(viewRows(back, Uint32Array.from([0, 1])).rows, out.rows, 'round trip')
})

test('viewRows takes a slice, and odd limits do no harm', async () => {
  const ds = datasetFromColumns(tableToColumns({ columns: [{ name: 'n', values: [0, 1, 2, 3, 4] }] }), {})
  const col = await ds.column('n')
  const view = Uint32Array.from([4, 3, 2, 1, 0])
  const n = (o) => viewRows([col], view, o).rows.map((r) => r[0])
  assert.deepEqual(n({ start: 1, limit: 2 }), [3, 2])
  assert.deepEqual(n({ start: 4, limit: 10 }), [0])
  assert.deepEqual(n({ start: 99 }), [])
  assert.deepEqual(n({ limit: 0 }), [])
  assert.deepEqual(n({ limit: -3 }), [])
  assert.deepEqual(n({ limit: Infinity }), [4, 3, 2, 1, 0])
  assert.deepEqual(n({ start: 'x', limit: null }), [4, 3, 2, 1, 0])
})
