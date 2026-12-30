// Keyboard shortcuts: which key does what, when a key press is ordinary typing,
// and the help sheet that lists them.

import { h } from './dom.js'

/** What Plank is, shown at the top of the help sheet and on the website. */
export const ABOUT = {
  lead: 'Plank is a data viewer that runs entirely in your browser: no server, no install, nothing uploaded.',
  file: 'A plank file (.plank.html) is one web page with the data packed inside, so it can be emailed, shared or opened offline.',
  credit: 'Frankensteined by MillJS.',
}

/** Single keys that jump to a tool, active while focus is not in a text box. */
export const SHORTCUTS = [
  ['palette', 'Ctrl/⌘ K', 'Command palette: run any action or go to a column'],
  ['search', '/', 'Search the visible columns'],
  ['where', 'W', 'WHERE query'],
  ['columns', 'C', 'Find a column in the column list'],
  ['counts', 'K', 'Counts panel'],
  ['summary', 'S', 'Summary row: a figure for each column'],
  ['export', 'E', 'Export'],
  ['qr', 'Q', 'QR code of the selected cells, or of the whole table, for a phone\'s camera'],
  ['views', 'V', 'Views'],
  ['appearance', 'A', 'Appearance'],
  ['minimal', 'M', 'Minimal view: just the table'],
  ['open', 'O', 'Open a file as a new tab'],
  ['goto', 'G', 'Go to a row'],
  ['help', '?', 'About Plank and keyboard shortcuts'],
  ['table', 'Esc', 'Back to the table from a text box (WHERE, search, a filter), cursor where it was'],
]

/** Keys of the table itself (focus on the table). */
export const GRID_KEYS = [
  ['Arrows', 'Move the cell cursor'],
  ['Shift + arrows, click or drag', 'Select a block of cells'],
  ['Ctrl/⌘ + arrows, Home, End', 'Jump to the edges of the data'],
  ['Alt/Option + ← →', 'Jump to the left or right edge of the screen; again for the next screen'],
  ['Page Up, Page Down', 'Move by a screen'],
  ['Tab, Shift+Tab', 'Next or previous cell'],
  ['Ctrl/⌘ A', 'Select every shown cell'],
  ['Ctrl/⌘ C', 'Copy the selection (with Shift: and the column names)'],
  ['Enter', 'Row details'],
  ['Esc', 'Close a panel, or clear the selection'],
  ['Ctrl/⌘ Z, Shift+Ctrl/⌘ Z', 'Undo, redo'],
]

const KEY_OF = { '/': 'search', w: 'where', c: 'columns', k: 'counts', s: 'summary', e: 'export', q: 'qr', v: 'views', a: 'appearance', m: 'minimal', o: 'open', g: 'goto', '?': 'help', ':': 'palette' }

/** The key that triggers a shortcut, for button tooltips ("Export (E)"). */
export const keyHint = (name) => {
  const s = SHORTCUTS.find((x) => x[0] === name)
  return s ? s[1] : ''
}

/** True when the key press belongs to a text box (shortcuts stay out of the way). */
export function isTyping(t) {
  if (!t) return false
  if (t.isContentEditable) return true
  const tag = t.tagName
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true
  if (tag === 'INPUT') return !['checkbox', 'radio', 'button', 'submit', 'range', 'color', 'file'].includes(t.type)
  return false
}

/** The shortcut a key press asks for, or null. */
export function shortcutFor(e) {
  if (e.altKey || e.repeat) return null
  if (e.ctrlKey || e.metaKey) return !e.shiftKey && (e.key === 'k' || e.key === 'K') ? 'palette' : null
  return KEY_OF[e.key] || null
}

/** The help sheet: the shortcuts and the table's own keys. */
export function helpSheet() {
  const table = (rows) => h('table', { class: 'pqv-keys-table' },
    h('tbody', null, rows.map(([key, what]) => h('tr', null,
      h('td', null, h('kbd', { text: key })),
      h('td', { text: what })))))
  return h('div', { class: 'pqv-pop pqv-keys', role: 'dialog', 'aria-label': 'Keyboard shortcuts' },
    h('div', { class: 'pqv-pop-title', text: 'About Plank and keyboard shortcuts' }),
    h('div', { class: 'pqv-keys-body' },
      h('p', { class: 'pqv-keys-about' },
        ABOUT.lead + ' ' + ABOUT.file + ' ',
        h('em', { text: ABOUT.credit })),
      h('div', { class: 'pqv-keys-head', text: 'Anywhere in the viewer' }),
      table(SHORTCUTS.map((s) => [s[1], s[2]])),
      h('div', { class: 'pqv-keys-head', text: 'In the table' }),
      table(GRID_KEYS)),
    h('div', { class: 'pqv-pop-foot pqv-opt-note', text: 'Single-letter keys work when the cursor is not in a text box.' }))
}
