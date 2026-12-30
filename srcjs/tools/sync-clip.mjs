// Copies the QR code format from Twiddle, whose page and app read the codes:
//   node tools/sync-clip.mjs            (TWIDDLE_DIR, or ../../twiddle)
// Its files are used as they are. Change them in Twiddle (web/clip), not here.
import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const srcjs = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const twiddle = resolve(process.env.TWIDDLE_DIR || join(srcjs, '../../twiddle'))
const git = (...args) => execFileSync('git', ['-C', twiddle, ...args], { encoding: 'utf8' }).trim()
const files = ['src/clipcode.js', 'src/qr.js', 'vendor/qrcodegen.js', 'test/vectors.json', 'PROTOCOL.md']
for (const f of files) {
  const to = join(srcjs, 'vendor/clip', f)
  mkdirSync(dirname(to), { recursive: true })
  cpSync(join(twiddle, 'web/clip', f), to)
}
const dirty = !!git('status', '--porcelain', '--', 'web/clip')
writeFileSync(join(srcjs, 'vendor/clip/VERSION.json'), JSON.stringify({ from: 'https://github.com/jossammil/twiddle, web/clip', commit: git('rev-parse', 'HEAD'), dirty, files }, null, 2) + '\n')
console.log(`Copied ${files.length} files from Twiddle ${git('rev-parse', '--short', 'HEAD')}${dirty ? ' (with changes not committed there)' : ''}`)
