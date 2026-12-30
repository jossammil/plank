// Bundles the viewer (app + hyparquet) into one classic script for htmlwidgets.
import { build } from 'esbuild'
import { readFileSync } from 'node:fs'

const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'))

const result = await build({
  entryPoints: ['src/index.js'],
  bundle: true,
  minify: true,
  format: 'iife',
  globalName: 'Plank',
  platform: 'browser',
  target: ['es2020'],
  legalComments: 'none',
  define: { __PLANK_VERSION__: JSON.stringify(version) },
  banner: {
    js: '/*! Plank viewer. Bundles hyparquet and hyparquet-writer (MIT, (c) Hyperparam) and ' +
      'fflate and fzstd (MIT, (c) Arjun Barrett), and QR Code generator (MIT, (c) Project Nayuki); see the COPYRIGHTS file of the plank R package. */',
  },
  outfile: '../inst/htmlwidgets/lib/plank/plank-core.js',
  metafile: true,
})
const [file, info] = Object.entries(result.metafile.outputs)[0]
console.log(`${file}: ${(info.bytes / 1024).toFixed(1)} KB`)
