import { test } from 'node:test'
import assert from 'node:assert/strict'
import { migrateKeys, createStore, storedItems, clearStored } from '../src/storage.js'

const fake = (init) => {
  const m = new Map(Object.entries(init))
  return {
    get length() { return m.size },
    key: (i) => Array.from(m.keys())[i] ?? null,
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
    map: m,
  }
}

test('old pqview keys are copied to plank keys once', () => {
  const s = fake({ 'pqview.theme': 'dark', 'pqview.views.abc': '[1]', 'plank.font': 'sans', 'pqview.font': 'serif', other: 'x' })
  assert.equal(migrateKeys(s), 2)
  assert.equal(s.getItem('plank.theme'), 'dark')
  assert.equal(s.getItem('plank.views.abc'), '[1]')
  assert.equal(s.getItem('plank.font'), 'sans', 'a newer choice is kept')
  assert.equal(s.getItem('pqview.theme'), 'dark', 'old keys are left alone')
  s.setItem('pqview.theme', 'vintage')
  assert.equal(migrateKeys(s), 0, 'only once')
  assert.equal(s.getItem('plank.theme'), 'dark')
})

test('missing or blocked storage is fine', () => {
  assert.equal(migrateKeys(null), 0)
  assert.equal(migrateKeys({ getItem: () => { throw new Error('blocked') } }), 0)
})

test('migration writes nothing when there are no old keys', () => {
  const s = fake({ 'plank.theme': 'dark' })
  assert.equal(migrateKeys(s), 0)
  assert.equal(s.getItem('plank.migrated'), null)
})

test('a store reads and writes only under its prefix', () => {
  const s = fake({ 'plank.theme': 'dark', 'other.theme': 'vintage' })
  const a = createStore({ prefix: 'other.', storage: s })
  assert.equal(a.get('theme'), 'vintage')
  a.set('font', 'serif')
  assert.equal(s.getItem('other.font'), 'serif')
  assert.equal(s.getItem('plank.font'), null)
  const p = createStore({ storage: s })
  assert.equal(p.prefix, 'plank.')
  assert.equal(p.get('theme'), 'dark')
})

test('remember: false reads and writes nothing in the browser', () => {
  const s = fake({ 'plank.theme': 'dark' })
  const before = new Map(s.map)
  const m = createStore({ remember: false, storage: s })
  assert.equal(m.get('theme'), null, 'saved choices are not read')
  assert.equal(m.set('theme', 'vintage'), true)
  assert.equal(m.get('theme'), 'vintage', 'kept in memory')
  assert.deepEqual(s.map, before)
  assert.deepEqual(m.items().map((i) => i.key), ['plank.theme'])
})

test('items and clear cover only their prefix, and keep the migration marker', () => {
  const s = fake({ 'plank.theme': 'dark', 'plank.marks.x': '[]', 'plank.migrated': '1', 'plank-compare-theme': 'light', 'denr.plank.font': 'sans' })
  assert.deepEqual(storedItems({ storage: s }).map((i) => i.key), ['plank.marks.x', 'plank.theme'])
  assert.ok(storedItems({ storage: s })[0].bytes > 0)
  assert.deepEqual(storedItems({ prefix: 'denr.plank.', storage: s }).map((i) => i.key), ['denr.plank.font'])
  clearStored({ storage: s })
  assert.deepEqual(Array.from(s.map.keys()).sort(), ['denr.plank.font', 'plank-compare-theme', 'plank.migrated'])
  createStore({ prefix: 'denr.plank.', storage: s }).clear()
  assert.equal(s.getItem('denr.plank.font'), null)
})

test('a store survives blocked storage', () => {
  const blocked = { get length() { throw new Error('blocked') }, getItem() { throw new Error('blocked') }, setItem() { throw new Error('blocked') }, removeItem() { throw new Error('blocked') } }
  const st = createStore({ storage: blocked })
  assert.equal(st.get('theme'), null)
  assert.equal(st.set('theme', 'x'), false)
  assert.doesNotThrow(() => st.remove('theme'))
  assert.deepEqual(st.items(), [])
  assert.doesNotThrow(() => st.clear())
  assert.throws(() => st.raw.setItem('marks.x', '1'))
  assert.deepEqual(storedItems({ storage: null }), [])
})
