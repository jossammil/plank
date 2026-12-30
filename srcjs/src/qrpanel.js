// The QR code window: some text as one code, or as moving codes, for a phone's
// camera. Nothing leaves the page but light: the codes are drawn here, and the
// text goes in the part of a link that browsers do not send to the website.
// The format and the drawing are Twiddle's (vendor/clip/PROTOCOL.md).

import { deflateSync } from 'fflate'
import { CLIP_PAGE, makeMessage } from '../vendor/clip/src/clipcode.js'
import { Player, SPEEDS } from '../vendor/clip/src/qr.js'
import { h } from './dom.js'

/** More than this (compressed) would take minutes to scan. */
export const QR_MAX_BYTES = 400000
/** More cells than this are not even written out to see. */
export const QR_MAX_CELLS = 1e6
const TOO_MUCH = 'This is too much for QR codes: it would take minutes to scan. Filter the rows, show fewer columns, or select some cells.'

/** The text made ready for codes. Throws, in plain words, if it is empty or too long (null). */
export function qrMessage(text) {
  if (text === null) throw new Error(TOO_MUCH)
  const utf8 = new TextEncoder().encode(text)
  if (!utf8.length) throw new Error('There is no text here to show.')
  const message = makeMessage(utf8, deflateSync(utf8))
  if (message.payload.length > QR_MAX_BYTES) {
    throw new Error(TOO_MUCH)
  }
  return message
}

/**
 * @param {object} opts
 * @param {string} opts.title
 * @param {(names: boolean) => string|null} opts.make the text, with or without column names; null if it is far too long
 * @param {boolean} opts.names start with the column names
 * @param {{ width: number, height: number }} opts.room the space for the window
 * @returns {{ el: HTMLElement, player: Player }}
 */
export function qrPanel({ title, make, names, room }) {
  // Beside the code when there is width for it, so the code can use the height.
  const wide = room.width >= 560
  const side = Math.max(160, Math.min(440, wide ? room.width - 270 : room.width - 30, room.height - (wide ? 50 : 235)))
  const canvas = h('canvas', { class: 'pqv-qr-code', role: 'img', 'aria-label': 'QR code' })
  const player = new Player(canvas, CLIP_PAGE, () => side)
  const about = h('div', { class: 'pqv-qr-about', role: 'status' })
  const speeds = Object.keys(SPEEDS).map((key) => h('button', {
    class: 'pqv-toggle', type: 'button', text: key[0].toUpperCase() + key.slice(1), 'data-speed': key,
    onclick: () => {
      player.setSpeed(key)
      sync()
    },
  }))
  const pause = h('button', {
    class: 'pqv-btn pqv-btn-sm', type: 'button',
    onclick: () => {
      player.setPaused(!player.paused)
      sync()
    },
  })
  const moving = h('div', { class: 'pqv-qr-moving' }, h('span', { role: 'group', 'aria-label': 'Speed' }, speeds), pause)
  const box = (label, checked, onchange) => {
    const input = h('input', { type: 'checkbox', onchange })
    input.checked = checked
    return { input, row: h('label', { class: 'pqv-opt-item' }, input, h('span', { text: label })) }
  }
  const withNames = box('Column names', names, () => fill())
  const plain = box('Plain text, without a link', false, () => {
    player.plain = plain.input.checked
    player.draw()
    sync()
  })
  plain.row.title = 'For scanners that only show text. Some phones then offer a web search for it.'
  const opener = h('canvas', { class: 'pqv-qr-opener', role: 'img', 'aria-label': 'QR code that opens the scanner page' })
  const how = h('div', { class: 'pqv-qr-how' })
  const sync = () => {
    const on = !!player.message
    canvas.hidden = !on
    moving.hidden = !on || player.isOne
    opener.hidden = !on || player.isOne
    how.parentNode.hidden = !on
    if (!on) return
    plain.row.hidden = !player.canBePlain
    about.className = 'pqv-qr-about'
    about.textContent = player.describe()
    for (const b of speeds) b.setAttribute('aria-pressed', String(b.dataset.speed === player.speed))
    pause.textContent = player.paused ? 'Play' : 'Pause'
    how.textContent = (player.isPlain ? "Point a phone's camera at the code: it shows the text itself."
      : player.isOne ? "Point a phone's camera at the code and open the link. The page shows the text with a Copy button."
        : "Point a phone's camera at the small code and open the link. Tap Scan a code there, then point the phone at the moving codes.") +
      ' In Twiddle: Aa, then Scan.' + (player.isPlain ? '' : ' The text is not sent to the website.')
  }
  const fill = () => {
    player.stop()
    let text
    try {
      text = make(withNames.input.checked)
      player.show(qrMessage(text), text)
      if (!player.isOne) player.paintOpener(opener, 104)
      withNames.row.hidden = false
      sync()
    } catch (err) {
      sync()
      withNames.row.hidden = text !== '' // leaving out the names would not make it fit
      plain.row.hidden = true
      about.className = 'pqv-qr-about pqv-bad-text'
      about.textContent = String((err && err.message) || err)
    }
  }
  const el = h('div', { class: 'pqv-pop pqv-qr' + (wide ? ' pqv-qr-wide' : ''), role: 'dialog', 'aria-label': 'QR code', tabindex: '-1' },
    h('div', { class: 'pqv-pop-title', text: title }),
    h('div', { class: 'pqv-qr-body' }, canvas,
      h('div', { class: 'pqv-qr-side' }, about, moving,
        h('div', { class: 'pqv-qr-opts' }, withNames.row, plain.row),
        h('div', { class: 'pqv-qr-foot' }, opener, how))))
  fill()
  return { el, player }
}
