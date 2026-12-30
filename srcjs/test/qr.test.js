import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { inflateRawSync } from 'node:zlib'
import { CLIP_PAGE, ClipReader, frameText, makeMessage } from '../vendor/clip/src/clipcode.js'
import { qrMessage, QR_MAX_BYTES } from '../src/qrpanel.js'

const inflate = (b) => new Uint8Array(inflateRawSync(b))
const link = (m, n, size) => `${CLIP_PAGE}#${frameText(m, n, size)}`

test('the codes are the ones Twiddle reads (its shared examples)', async () => {
  const { messages } = JSON.parse(readFileSync(new URL('../vendor/clip/test/vectors.json', import.meta.url)))
  assert.ok(messages.length > 3)
  for (const v of messages) {
    const m = makeMessage(new TextEncoder().encode(v.text), v.deflated ? new Uint8Array(Buffer.from(v.deflated, 'base64')) : null)
    const r = new ClipReader()
    for (const { n, link: want } of v.frames) {
      assert.equal(link(m, n, v.blockSize), want)
      r.add(want)
    }
    assert.equal(await r.text(inflate), v.text)
  }
})

test('a table compressed here comes back exactly, with codes missed', async () => {
  const text = 'name\tnote\n' + Array.from({ length: 900 }, (_, i) => `Zoë ${i}\t“café” ${i * 7919 % 1000} 👋🏽`).join('\n')
  const m = qrMessage(text)
  assert.ok(m.payload.length < text.length / 2)
  const r = new ClipReader()
  let shown = 0
  for (let n = 0; !r.payload && n < 500; n++) {
    if (n % 3 === 1) continue
    r.add(link(m, n, 600))
    shown++
  }
  assert.equal(await r.text(inflate), text)
  assert.ok(shown <= r.need + 12, `${shown} codes for ${r.need}`)
})

test('nothing, and far too much, are refused in plain words', () => {
  assert.throws(() => qrMessage(''), /no text/)
  assert.throws(() => qrMessage(null), /too much for QR codes/)
  let seed = 1
  const noise = Array.from({ length: QR_MAX_BYTES * 2 }, () => String.fromCharCode(33 + ((seed = (seed * 48271) % 2147483647) % 90))).join('')
  assert.throws(() => qrMessage(noise), /too much for QR codes/)
})
