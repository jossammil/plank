// Browser storage. Every key Plank keeps (preferences, marks, formulas, views) starts
// with one prefix, "plank." unless the page embedding Plank picks another, so
// apps that share a site (and so share localStorage) never read or clear each
// other's settings. Storage can be unavailable (private windows, blocked site
// data, some local files), so every access is guarded.
//
// Plank was called pqview before 0.14.0; its saved keys ("pqview.*") are
// copied once to "plank.*", so readers keep them. The old keys are left alone.

export const PREFIX = 'plank.'
const OLD_PREFIX = 'pqview.'
const DONE = 'migrated'

/** A storage object that lives only as long as the page. */
export function memoryStorage() {
  const m = new Map()
  return {
    get length() { return m.size },
    key: (i) => Array.from(m.keys())[i] ?? null,
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)) },
    removeItem: (k) => { m.delete(k) },
  }
}

function browserStorage() {
  try {
    return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null
  } catch {
    return null
  }
}

/** A prefix as given by an embedder, or the default. */
export function cleanPrefix(prefix) {
  return typeof prefix === 'string' && prefix.length ? prefix : PREFIX
}

/**
 * Keys of `storage` that start with `prefix`, the migration marker left out.
 * @returns {string[]} full key names
 */
function ownKeys(storage, prefix) {
  const keys = []
  try {
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i)
      if (k && k.startsWith(prefix) && k !== prefix + DONE) keys.push(k)
    }
  } catch {
    // blocked
  }
  return keys
}

/**
 * Plank's storage for one viewer.
 * @param {object} [opts]
 * @param {string} [opts.prefix] key prefix, "plank." by default
 * @param {boolean} [opts.remember] false: keep everything in memory only
 * @param {Storage} [opts.storage] the storage to use (tests); localStorage by default
 */
export function createStore(opts = {}) {
  const prefix = cleanPrefix(opts.prefix)
  const remember = opts.remember !== false
  const backing = remember ? (opts.storage !== undefined ? opts.storage : browserStorage()) : memoryStorage()
  if (remember && prefix === PREFIX) migrateKeys(backing)
  // Unguarded access with the prefix applied, for callers that report failures
  // (marks: "storage is full or blocked").
  const raw = {
    getItem: (k) => (backing ? backing.getItem(prefix + k) : null),
    setItem: (k, v) => {
      if (!backing) throw new Error('Storage is not available.')
      backing.setItem(prefix + k, v)
    },
    removeItem: (k) => { if (backing) backing.removeItem(prefix + k) },
  }
  return {
    prefix,
    remember,
    raw,
    get(k) {
      try { return raw.getItem(k) } catch { return null }
    },
    set(k, v) {
      try {
        raw.setItem(k, v)
        return true
      } catch {
        return false
      }
    },
    remove(k) {
      try { raw.removeItem(k) } catch { /* ignore */ }
    },
    /** What is stored: [{ key, bytes }] with full key names. */
    items: () => (backing ? itemsOf(backing, prefix) : []),
    /** Removes every key with this prefix. */
    clear: () => { if (backing) clearOf(backing, prefix) },
  }
}

function itemsOf(storage, prefix) {
  return ownKeys(storage, prefix).sort().map((key) => {
    let bytes = 0
    try { bytes = (key.length + (storage.getItem(key) || '').length) * 2 } catch { /* blocked */ }
    return { key, bytes }
  })
}

function clearOf(storage, prefix) {
  for (const k of ownKeys(storage, prefix)) {
    try { storage.removeItem(k) } catch { /* ignore */ }
  }
}

/**
 * What Plank keeps in this browser under a prefix (for an embedder's own
 * "stored data" panel).
 * @param {object} [opts] { prefix, storage }
 * @returns {{key: string, bytes: number}[]} full key names and rough sizes (UTF-16)
 */
export function storedItems(opts = {}) {
  const storage = opts.storage !== undefined ? opts.storage : browserStorage()
  return storage ? itemsOf(storage, cleanPrefix(opts.prefix)) : []
}

/**
 * Removes everything Plank keeps under a prefix. For "plank." the migration
 * marker stays, so old pqview settings are not copied back.
 * @param {object} [opts] { prefix, storage }
 */
export function clearStored(opts = {}) {
  const storage = opts.storage !== undefined ? opts.storage : browserStorage()
  if (storage) clearOf(storage, cleanPrefix(opts.prefix))
}

/**
 * Copy every "pqview.x" key to "plank.x" (unless that is already set), once.
 * The marker that it ran is written only when there were old keys.
 * @param {Storage} storage localStorage, or anything with its methods
 * @returns {number} how many keys were copied
 */
export function migrateKeys(storage) {
  try {
    if (!storage || storage.getItem(PREFIX + DONE)) return 0
    const keys = []
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i)
      if (k && k.startsWith(OLD_PREFIX)) keys.push(k)
    }
    if (!keys.length) return 0
    let n = 0
    for (const k of keys) {
      const to = PREFIX + k.slice(OLD_PREFIX.length)
      if (storage.getItem(to) === null) {
        storage.setItem(to, storage.getItem(k))
        n++
      }
    }
    storage.setItem(PREFIX + DONE, '1')
    return n
  } catch {
    return 0
  }
}
