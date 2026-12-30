// Sorting row indices by number keys: a radix sort, so a long table does not
// call a comparison function tens of millions of times.
//
// Every key becomes a 64-bit pattern whose unsigned order is the wanted
// order, and the rows are put in order 16 bits at a time, lowest first. Each
// pass is stable, so rows with equal keys keep the order they came in, and
// several keys are sorted by running the last one first. Digits that are the
// same in every row are skipped: whole numbers, dates, categories and text
// ranks need only some of the passes.

/** Below this many rows a comparison sort is as quick. */
export const RADIX_ROWS = 4096

const f64 = new Float64Array(1)
const i32 = new Int32Array(f64.buffer)
f64[0] = 1
const HI = i32[1] !== 0 ? 1 : 0 // where the sign and exponent are on this machine
const LO = 1 - HI
const TOP = -2147483648 // the sign bit

// The loops below are small functions of their own on purpose: browsers
// compile a loop like that sooner and better than one inside a long function.

/** The key of each row as two 32-bit words that sort, unsigned, in the wanted order. */
function toWords(view, key, desc, hi, lo) {
  const flip = desc ? -1 : 0
  for (let i = 0; i < view.length; i++) {
    const v = key[view[i]]
    if (v !== v) { // missing: last, whichever way the column is sorted
      hi[i] = lo[i] = -1
      continue
    }
    f64[0] = v + 0 // -0 and 0 are equal
    const h = i32[HI]
    const neg = h >> 31
    hi[i] = h ^ (neg | TOP) ^ flip
    lo[i] = i32[LO] ^ neg ^ flip
  }
}

/** How often each digit occurs; true when every row has the same one. */
function countDigits(word, shift, count) {
  count.fill(0)
  for (let i = 0; i < word.length; i++) count[(word[i] >>> shift) & 65535]++
  return count[(word[0] >>> shift) & 65535] === word.length
}

/** Counts to the position where each digit's rows start. */
function toStarts(count) {
  let sum = 0
  for (let k = 0; k < count.length; k++) {
    const c = count[k]
    count[k] = sum
    sum += c
  }
}

/** Move rows and their words to their places for one digit. */
function scatter(word, shift, next, rows, hi, lo, rowsTo, hiTo, loTo) {
  for (let i = 0; i < word.length; i++) {
    const at = next[(word[i] >>> shift) & 65535]++
    rowsTo[at] = rows[i]
    hiTo[at] = hi[i]
    loTo[at] = lo[i]
  }
}

/** Sort `view` stably by one key. */
function sortByKey(view, key, desc) {
  const m = view.length
  let a = { rows: view, hi: new Int32Array(m), lo: new Int32Array(m) }
  let b = { rows: new Uint32Array(m), hi: new Int32Array(m), lo: new Int32Array(m) }
  toWords(view, key, desc, a.hi, a.lo)
  const count = new Int32Array(65536)
  for (let digit = 0; digit < 4; digit++) {
    const word = digit < 2 ? a.lo : a.hi
    const shift = digit & 1 ? 16 : 0
    if (countDigits(word, shift, count)) continue
    toStarts(count)
    scatter(word, shift, count, a.rows, a.hi, a.lo, b.rows, b.hi, b.lo)
    const t = a
    a = b
    b = t
  }
  if (a.rows !== view) view.set(a.rows)
}

/**
 * Sort `view` (row indices) in place by number keys, NaN always last; rows
 * that tie on every key keep the order they came in.
 * @param {Uint32Array} view
 * @param {Float64Array[]} keys key per row, most important first
 * @param {boolean[]} desc largest first, per key
 */
export function radixSort(view, keys, desc) {
  if (view.length > 1) for (let j = keys.length - 1; j >= 0; j--) sortByKey(view, keys[j], desc[j])
  return view
}
