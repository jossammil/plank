// End-to-end test of examples/demo.html in a real browser.
//
//   Rscript examples/make-demo.R            # from the package root
//   cd srcjs && npm run e2e                 # Chromium (or installed Chrome)
//   BROWSER=webkit npm run e2e              # WebKit, Safari's engine
//
// Row counts are compared with examples/demo-expected.json, which R writes
// alongside the demo by applying the same filters to the data frame.

import { chromium, webkit } from 'playwright'
import { readFileSync, existsSync, mkdirSync, mkdtempSync, copyFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import os from 'node:os'
import { fileURLToPath, pathToFileURL } from 'node:url'
import path from 'node:path'
import { inflateRawSync } from 'node:zlib'
import { decodeQR } from 'qr/decode.js'
import { CLIP_PAGE, OPENER, ClipReader } from '../vendor/clip/src/clipcode.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const demo = path.join(root, 'examples/demo.html')
const expected = JSON.parse(readFileSync(path.join(root, 'examples/demo-expected.json'), 'utf8'))
const engine = process.env.BROWSER === 'webkit' ? 'webkit' : 'chromium'
const shots = process.env.SHOTS || ''
if (shots && !existsSync(shots)) mkdirSync(shots, { recursive: true })

const results = []
const check = (name, actual, want) => {
  const ok = actual === want
  results.push(ok)
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}: ${JSON.stringify(actual)}${ok ? '' : '  (expected ' + JSON.stringify(want) + ')'}`)
}

const launch = engine === 'webkit'
  ? () => webkit.launch()
  : async () => {
    // Prefer an installed Chrome so local runs need no browser download.
    try {
      return await chromium.launch({ channel: 'chrome' })
    } catch {
      return chromium.launch()
    }
  }
const browser = await launch()
console.log(`engine: ${engine} ${browser.version()}`)
const context = await browser.newContext({ viewport: { width: 1440, height: 860 }, acceptDownloads: true, colorScheme: 'light' })
if (engine === 'chromium') await context.grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => {})
const page = await context.newPage()
const errors = []
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
page.on('pageerror', (e) => errors.push(String(e)))

const url = pathToFileURL(demo).href
const ready = (p) => p.waitForFunction(() => document.querySelector('.pqv')?.plank?.timings.firstTable, null, { timeout: 30000 })
await page.goto(url)
await ready(page)
const timings = await page.evaluate(() => document.querySelector('.pqv').plank.timings)
console.log('timings (ms):', JSON.stringify(timings, (k, v) => (typeof v === 'number' ? +v.toFixed(1) : v)))

const pqv = page.locator('.pqv')
const undoBtn = page.locator('.pqv-undo .pqv-btn').nth(0)
const redoBtn = page.locator('.pqv-undo .pqv-btn').nth(1)
// Waits for debounced updates; GitHub's machines (CI set) are slower.
const slow = process.env.CI ? 3 : 1
const step = () => page.waitForTimeout(650 * slow)
const toggleBtn = (text) => page.locator('.pqv-switches .pqv-toggle').getByText(text, { exact: true })
// Picks a choice in the Appearance window, opening it first if needed.
const lookBtn = page.locator('.pqv-header .pqv-pref-look')
const lookPanel = page.locator('.pqv-appearance')
const pickLook = async (group, value) => {
  if (!(await lookPanel.isVisible())) await lookBtn.click()
  await lookPanel.locator(`.pqv-ap-group[aria-label="${group}"] .pqv-ap-choice[data-value="${value}"]`).click()
}
const exportAs = async (format) => {
  await page.locator('.pqv-toolbar .pqv-btn', { hasText: 'Export' }).click()
  const [d] = await Promise.all([page.waitForEvent('download'), page.locator(`.pqv-export-item[data-format="${format}"]`).click()])
  await page.keyboard.press('Escape')
  return d
}
const settle = () => page.waitForTimeout(180 * slow)
const count = async () => +(/^([\d,]+)/.exec(await page.locator('.pqv-status').innerText())[1].replace(/,/g, ''))
const lastCompute = () => page.evaluate(() => +document.querySelector('.pqv').plank.timings.lastCompute.toFixed(2))
const hcell = (name) => page.locator(`.pqv-hcell[data-name="${name}"]`)
const clearBtn = page.locator('.pqv-btn', { hasText: 'Clear filters' })
const clear = async () => {
  if (await clearBtn.isVisible()) await clearBtn.click()
  await settle()
  check('  cleared back to all rows', await count(), expected.total)
}
const firstRow = async () => {
  await page.evaluate(() => {
    const g = document.querySelector('.pqv').plank.grid
    g.scroller.scrollLeft = 0
    g.render()
  })
  // A row is drawn in two parts: the pinned part (row number and pinned
  // columns) and the part that scrolls.
  const pinned = await page.locator('.pqv-pinrows .pqv-row').first().locator('.pqv-cell').allInnerTexts()
  const rest = await page.locator('.pqv-rows:not(.pqv-pinrows) .pqv-row').first().locator('.pqv-cell').allInnerTexts()
  return pinned.concat(rest)
}
const option = async (colName, value) => {
  await hcell(colName).locator('.pqv-opt').click()
  await page.locator(`.pqv-opts input[value="${value}"]`).check()
  await page.keyboard.press('Escape')
}
// Deletes a saved view from the Views window.
const deleteView = async (name) => {
  await page.locator('.pqv-toolbar .pqv-viewsbtn').click()
  const row = page.locator('.pqv-viewspanel .pqv-view').filter({ has: page.locator('.pqv-view-name', { hasText: new RegExp(`^${name}$`) }) })
  await row.locator('.pqv-link', { hasText: 'Delete' }).click()
  await row.locator('.pqv-link.pqv-danger', { hasText: 'Delete' }).click()
  await page.keyboard.press('Escape')
}
const query = async (text) => {
  await page.locator('.pqv-query-input').fill(text)
  await page.locator('.pqv-query-input').press('Enter')
  await settle()
}

// ---- basics -------------------------------------------------------------
check('status shows all rows', await page.locator('.pqv-status').innerText(), '100,000 rows')
check('columns listed in picker', await page.locator('.pqv-pitem').count(), 30)
check('columns shown by default', await page.locator('.pqv-hcell[data-name]').count(), 10)
check('no view is current at the start', await page.locator('.pqv-toolbar .pqv-viewsbtn').innerText(), 'Views')
check('rows in DOM are virtualised (< 80)', (await page.locator('.pqv-pinrows .pqv-row').count()) < 80, true)
check('the WHERE bar starts closed', await page.locator('.pqv-querybar').isVisible(), false)
await toggleBtn('WHERE').click()
check('the WHERE button opens it', await page.locator('.pqv-querybar').isVisible(), true)

// ---- standalone top offset ------------------------------------------------
const toolbarTop = await page.locator('.pqv-toolbar').evaluate((e) => e.getBoundingClientRect().top)
check('compact top band: toolbar within 48px of the top', toolbarTop > 20 && toolbarTop <= 48, true)
check('page marked standalone', await pqv.evaluate((e) => e.classList.contains('pqv-standalone')), true)
check('monospace font by default', await pqv.evaluate((e) => e.classList.contains('pqv-mono')), true)
const titleTop = await page.locator('.pqv-header .pqv-title').evaluate((e) => e.getBoundingClientRect().top)
check('a little room above the title (4-16px)', titleTop >= 4 && titleTop <= 16, true)
check('no Wider/Narrower button', await page.locator('.pqv-picker button', { hasText: /Wider|Narrower/ }).count(), 0)
check('title in the top band', await page.locator('.pqv-header .pqv-title').innerText(), 'Plank demo')
check('notes beside the title', /100,000 fake records/.test(await page.locator('.pqv-header .pqv-notes').innerText()), true)
check('data size shown', /^data\s*\d+(\.\d+)? MB$/i.test((await page.locator('.pqv-sizes .pqv-size').first().innerText()).replace(/\s+/g, ' ')), true)
if (shots) await page.screenshot({ path: `${shots}/${engine}-01-initial.png` })

// ---- column filters, invert and missing values ----------------------------
await hcell('age').locator('input').nth(0).fill('30')
await hcell('age').locator('input').nth(1).fill('40')
await settle()
check('age 30..40', await count(), expected.age_30_40)
await option('age', 'invert')
await settle()
check('age 30..40 inverted (NA included)', await count(), expected.total - expected.age_30_40)
check('NOT badge on age', await hcell('age').locator('.pqv-badge').first().innerText(), 'NOT')
check('options button highlighted', await hcell('age').locator('.pqv-opt.pqv-on').count(), 1)
await option('age', 'exclude')
await settle()
const ageNA = await page.evaluate(() => {
  const ds = document.querySelector('.pqv').plank.ds
  return ds.peek('age').nullCount
})
check('inverted and missing hidden', await count(), expected.total - expected.age_30_40 - ageNA)
await clear()

await option('income', 'only')
await settle()
check('income missing only', await count(), expected.income_na)
await clear()

// category checklist, then inverted
await hcell('region').locator('.pqv-levels').click()
await page.locator('.pqv-pop .pqv-link', { hasText: 'None' }).click()
await page.locator('.pqv-pop-item', { has: page.getByText('West', { exact: true }) }).locator('input').check()
await page.locator('.pqv-pop-item', { has: page.getByText('South', { exact: true }) }).locator('input').check()
await page.keyboard.press('Escape')
await settle()
check('region in West, South', await count(), expected.region_west_south)
await option('region', 'invert')
await settle()
check('region not in West, South', await count(), expected.total - expected.region_west_south)
await clear()

// category value finder with a regex
await hcell('state').locator('.pqv-levels').click()
await page.locator('.pqv-pop-find input').fill('^ala')
await page.locator('.pqv-pop-find .pqv-toggle').click()
check('regex value finder shows 2 states', await page.locator('.pqv-pop-item:visible').count(), 2)
await page.locator('.pqv-pop .pqv-link', { hasText: 'Only these' }).click()
await page.keyboard.press('Escape')
await settle()
check('state via regex finder', await count(), expected.search_regex_ala)
await clear()

// ---- counts beside a checklist's values follow the other filters ------------
{
  const popItems = () => page.locator('.pqv-pop-item').evaluateAll((els) => Object.fromEntries(els.map((e) => [
    e.querySelector('.pqv-pop-name').textContent, +e.querySelector('.pqv-pop-count').textContent.replace(/,/g, '')])))
  const list = async (name) => {
    await hcell(name).locator('.pqv-levels').click()
    const out = await popItems()
    await page.keyboard.press('Escape')
    return out
  }
  const same = (a, b) => JSON.stringify(Object.entries(a).filter(([, n]) => n).sort()) === JSON.stringify(Object.entries(b).filter(([, n]) => n).sort())
  const popNote = page.locator('.pqv-pop-note')

  check('checklist counts match R with no filters', same(await list('region'), expected.counts_region), true)
  await hcell('region').locator('.pqv-levels').click()
  check('no note about other filters while there are none', await popNote.isVisible(), false)
  check('the .* button fits inside the list', await page.evaluate(() => {
    const right = (s) => document.querySelector(s).getBoundingClientRect().right
    return right('.pqv-pop-find .pqv-toggle') <= right('.pqv-pop') - 4
  }), true)
  await page.locator('.pqv-pop .pqv-link', { hasText: 'None' }).click()
  await page.locator('.pqv-pop-item', { has: page.getByText('West', { exact: true }) }).locator('input').check()
  await step()
  check("ticking a value leaves its own list's counts alone", same(await popItems(), expected.counts_region), true)
  await page.keyboard.press('Escape')
  await settle()
  check('state counts within West match R', same(await list('state'), expected.facet_state_west), true)
  await hcell('state').locator('.pqv-levels').click()
  check('the note says the other filters are on', await popNote.isVisible(), true)
  check('the tooltip gives the count out of the whole column', await page.locator('.pqv-pop-item').first().getAttribute('title'),
    `Alabama: ${expected.facet_state_west.Alabama.toLocaleString('en-US')} of ${(await page.evaluate(() => document.querySelector('.pqv').plank.ds.peek('state').counts[0])).toLocaleString('en-US')} rows`)
  await page.keyboard.press('Escape')
  await hcell('age').locator('.pqv-opt').click()
  check('missing values are counted within West too', (await page.locator('.pqv-opts legend', { hasText: 'Missing values' }).textContent()).replace(/,(?=\d)/g, '').startsWith(`Missing values (${expected.facet_age_na_west}, `), true)
  await page.keyboard.press('Escape')
  // region is filtered to West; its own list still says what the others would add
  await hcell('age').locator('input').nth(1).fill('30')
  await settle()
  check("a column's own ticks do not zero the rest of its list", same(await list('region'), expected.facet_region_west_young), true)
  // a query typed while the list is open recounts it
  await hcell('region').locator('.pqv-levels').click()
  await page.evaluate(() => { const p = document.querySelector('.pqv').plank; document.querySelector('.pqv-query-input').value = "region = 'South'"; return p.runQuery() })
  await step()
  const south = await popItems()
  check('an open list recounts when the filters change', south.South > 0 && south.West === 0 && south.Midwest === 0, true)
  check('values with no rows left stay in the list, dimmed', await page.locator('.pqv-pop-item.pqv-pop-none').count(), 3)
  await page.keyboard.press('Escape')
  await clear()
  // OR filters: another column's list follows the group
  await option('age', 'or')
  await option('income', 'or')
  await hcell('age').locator('input').nth(0).fill('61')
  await hcell('income').locator('input').nth(0).fill('100000')
  await settle()
  check('state counts under two OR filters match R', same(await list('state'), expected.facet_state_or), true)
  console.log('   facet ms:', await page.evaluate(() => +document.querySelector('.pqv').plank.timings.lastFacet.toFixed(2)))
  await clear()
}

// ---- summary row: a figure per column over the rows shown --------------------
{
  const summaryBtn = page.locator('.pqv-toolbar .pqv-summarybtn')
  const foot = page.locator('.pqv-foot')
  const fig = (name) => page.locator(`.pqv-fcell[data-name="${name}"] .pqv-fig`)
  const figure = async (name) => (await fig(name).locator('.pqv-figval').textContent())
  // Every figure in a column's menu: { mean: '56.6', ... }
  const menu = async (name) => {
    await fig(name).click()
    const out = await page.locator('.pqv-figitem').evaluateAll((els) =>
      Object.fromEntries(els.map((e) => [e.dataset.figure, e.lastChild.textContent])))
    await page.keyboard.press('Escape')
    return out
  }
  const plain = (text) => +text.replace(/[,%]/g, '')
  // Text figures match exactly; numbers to the last digit shown.
  const agrees = async (label, want) => {
    for (const [name, stats] of Object.entries(want)) {
      const got = await menu(name)
      const wrong = Object.entries(stats).filter(([stat, v]) => (typeof v === 'string' ? got[stat] !== v
        : Math.abs(plain(got[stat]) - v) > 0.5 * 10 ** -((got[stat].replace('%', '').split('.')[1] || '').length || 0) + 1e-9 &&
          Math.abs(plain(got[stat]) / v - 1) > 1e-6))
      check(`${label}: ${name} matches R`, wrong.map(([stat, v]) => `${stat} ${got[stat]} not ${v}`).join('; '), '')
    }
  }
  check('summary row: off at first', await foot.isVisible(), false)
  const rowsBefore = await page.evaluate(() => document.querySelector('.pqv').plank.grid.geom().viewH)
  await summaryBtn.click()
  await settle()
  check('Summary button shows the row', [await foot.isVisible(), await summaryBtn.getAttribute('aria-pressed')].join(), 'true,true')
  check('the usual figures', (await page.locator('.pqv-figname').allTextContents()).join('|'), 'Distinct|Distinct|Distinct|Mean|Mean|Mean|TRUE|Min|Min|Distinct')
  check('the row takes its height from the rows', await page.evaluate((before) => {
    const g = document.querySelector('.pqv').plank.grid
    return g.geom().viewH === before - g.foot.offsetHeight && g.foot.offsetHeight >= 24
  }, rowsBefore), true)
  await agrees('every row', expected.figures_all)
  check('cells line up with their columns', await page.evaluate(() => {
    const g = document.querySelector('.pqv').plank.grid
    return Array.from(g.head.children).every((hc, k) => {
      const a = hc.getBoundingClientRect()
      const b = g.foot.children[k].getBoundingClientRect()
      return Math.abs(a.left - b.left) < 0.6 && Math.abs(a.width - b.width) < 0.6
    })
  }), true)

  await query("state = 'Alabama' AND age >= 65")
  await step()
  await agrees('filtered', expected.figures_alabama_old)
  check('the tooltip says how many values it covers', (await fig('income').getAttribute('title')).includes(' values, ') &&
    (await fig('income').getAttribute('title')).includes(`${expected.figures_alabama_old.income.missing} missing`), true)

  // the browser reports a scroll late, after a click that followed it
  const late = await page.evaluate(async () => {
    const s = document.querySelector('.pqv-scroller')
    const open = () => !!document.querySelector('.pqv-figpop')
    const wait = () => new Promise((resolve) => setTimeout(resolve, 400))
    s.scrollLeft = 0
    await wait()
    s.scrollLeft = 120
    document.querySelector('.pqv-fcell[data-name="income"] .pqv-fig').click()
    const out = [s.scrollLeft, open()]
    await wait()
    out.push(open())
    s.scrollLeft = 60
    await wait()
    out.push(open())
    s.scrollLeft = 0
    await wait()
    return out.join()
  })
  check('a menu opened right after scrolling stays, until the table scrolls again', late, '120,true,true,false')

  // choose another figure, with the keyboard
  await fig('income').focus()
  await page.keyboard.press('Enter')
  check('a figure opens its menu at the current choice', await page.evaluate(() => document.activeElement.dataset.figure), 'mean')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  check('chosen with the arrow keys', await fig('income').locator('.pqv-figname').textContent(), 'Median')
  check('the menu closes and the figure keeps the keyboard', await page.evaluate(() => [!!document.querySelector('.pqv-figpop'), document.activeElement.parentElement.dataset.name].join()), 'false,income')
  await step()
  await undoBtn.click()
  await step()
  check('undo brings the mean back', await fig('income').locator('.pqv-figname').textContent(), 'Mean')
  await redoBtn.click()
  await step()
  check('redo', await fig('income').locator('.pqv-figname').textContent(), 'Median')
  const median = await figure('income')

  // a view keeps the row and its figures
  await page.evaluate(() => document.querySelector('.pqv').plank.views.save('Medians'))
  check('R code for a view with the summary row', (await page.evaluate(() => document.querySelector('.pqv').plank.views.rCode())).includes('  summary = c(income = "median")'), true)
  await page.locator('.pqv-figmenu').click()
  await page.locator('.pqv-figitem', { hasText: 'Back to the usual figures' }).click()
  await step()
  check('back to the usual figures', await fig('income').locator('.pqv-figname').textContent(), 'Mean')
  check('other figures leave the view', await page.locator('.pqv-viewsbtn').innerText(), 'Views')
  await page.locator('.pqv-figmenu').click()
  await page.locator('.pqv-figitem', { hasText: 'Hide the summary row' }).click()
  check('its own menu hides the row', [await foot.isVisible(), await summaryBtn.getAttribute('aria-pressed')].join(), 'false,false')
  await page.evaluate(() => document.querySelector('.pqv').plank.views.apply('Medians'))
  await step()
  check('the view shows the row again', [await foot.isVisible(), await figure('income'), await page.locator('.pqv-viewsbtn').innerText()].join('|'), `true|${median}|View: Medians`)

  // the last row is above the summary row, never under it
  await page.locator('.pqv-query-input').fill('')
  await page.locator('.pqv-query-input').press('Enter')
  await settle()
  await page.locator('.pqv-scroller').focus()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Control+ArrowDown')
  await settle()
  const last = await page.evaluate(() => {
    const p = document.querySelector('.pqv').plank
    const row = Array.from(document.querySelectorAll('.pqv-pinrows .pqv-row')).find((r) => r._i === p.state.view[p.state.view.length - 1])
    return row ? [Math.round(row.getBoundingClientRect().bottom - p.grid.foot.getBoundingClientRect().top), p.grid.cursor.pos] : null
  })
  check('the last row sits just above it', !!last && Math.abs(last[0]) <= 1 && last[1] === expected.total - 1, true)
  // dragging near it scrolls, as at any edge
  await page.keyboard.press('Control+ArrowUp')
  await settle()
  const cellAt = await page.evaluate(() => {
    const g = document.querySelector('.pqv').plank.grid
    const f = g.foot.getBoundingClientRect()
    return { x: f.left + g.rowNumW + 30, y: f.top }
  })
  await page.mouse.move(cellAt.x, cellAt.y - 60)
  await page.mouse.down()
  await page.mouse.move(cellAt.x, cellAt.y - 3, { steps: 4 })
  await page.waitForTimeout(400)
  await page.mouse.up()
  check('dragging to its edge scrolls the table', await page.evaluate(() => document.querySelector('.pqv-scroller').scrollTop > 50), true)
  await page.keyboard.press('Escape')

  // pinned columns, sideways scrolling, no rows
  await page.evaluate(() => document.querySelector('.pqv').plank.togglePin('age'))
  await settle()
  await page.evaluate(() => { document.querySelector('.pqv-scroller').scrollLeft = 400 })
  await settle()
  check('a pinned column keeps its figure in view', await page.evaluate(() => {
    const at = (s) => document.querySelector(s).getBoundingClientRect().left
    return Math.abs(at('.pqv-fcell[data-name="age"]') - at('.pqv-hcell[data-name="age"]')) < 0.6
  }), true)
  await page.evaluate(() => { document.querySelector('.pqv-scroller').scrollLeft = 0; return document.querySelector('.pqv').plank.togglePin('age') })
  await query('age > 1000')
  await step()
  check('no rows: dashes and zeros', [await figure('age'), await figure('state'), await figure('visit_date')].join('|'), '–|0|–')
  check('no rows: the message is below the row', await page.evaluate(() =>
    document.querySelector('.pqv-empty').getBoundingClientRect().top >= document.querySelector('.pqv-foot').getBoundingClientRect().bottom - 1), true)
  await page.locator('.pqv-query-input').fill('')
  await page.locator('.pqv-query-input').press('Enter')
  await settle()

  // it is not data: copies and exports leave it out
  const csv = readFileSync(await (await exportAs('csv')).path(), 'utf8').trim().split(/\r?\n/)
  check('an export has the rows only', csv.length, expected.total + 1)

  // column formats, and the S key (minimal view included)
  await page.evaluate(() => {
    const p = document.querySelector('.pqv').plank
    p.chooseFigure('income', 'mean')
    p.grid.opts.onFormat('income', { decimals: 0, big: true })
  })
  check("a figure follows the column's display format", await figure('income'), Math.round(expected.figures_all.income.mean).toLocaleString('en-US'))
  await page.evaluate(() => document.querySelector('.pqv').plank.grid.opts.onFormat('income', null))
  await page.locator('.pqv-scroller').focus()
  await page.keyboard.press('m')
  await page.keyboard.press('s')
  check('S hides the row in the minimal view', await foot.isVisible(), false)
  await page.keyboard.press('s')
  check('and shows it, without leaving that view', [await foot.isVisible(), await page.locator('.pqv-toolbar').isVisible()].join(), 'true,false')
  await page.keyboard.press('m')
  if (shots) await page.screenshot({ path: `${shots}/${engine}-04b-summary.png` })
  console.log('   figures ms:', await page.evaluate(() => +document.querySelector('.pqv').plank.timings.lastFigures.toFixed(2)))
  // the reader's choice is remembered; leave it off for the rest of the tests
  if (await page.evaluate(() => { try { return localStorage.getItem('plank.summary') === '1' } catch { return false } })) {
    await page.reload()
    await ready(page)
    await step()
    check('still on after a reload', [await foot.isVisible(), await figure('state')].join(), 'true,51')
  }
  if (await foot.isVisible()) await summaryBtn.click()
  await deleteView('Medians')
  await clear()
}

// text column: regex, case-sensitive regex, exact and invert
await option('comment', 'regex')
await hcell('comment').locator('input.pqv-input').fill('^needs|voicemail')
await settle()
check('comment regex', await count(), expected.comment_regex)
console.log('   compute ms:', await lastCompute())
await hcell('comment').locator('.pqv-opt').click()
await page.locator('.pqv-opts .pqv-opt-check input').check()
await page.keyboard.press('Escape')
await hcell('comment').locator('input.pqv-input').fill('^Needs|voicemail')
await settle()
check('comment regex, case sensitive', await count(), expected.comment_regex_cs)
await option('comment', 'invert')
await settle()
check('comment regex inverted (NA included)', await count(), expected.total - expected.comment_regex_cs)
await hcell('comment').locator('input.pqv-input').fill('(broken')
await settle()
check('invalid regex flagged', await hcell('comment').locator('input.pqv-bad').count(), 1)
check('invalid regex ignored', await count(), expected.total)
await clear()
check('clear resets column options', await hcell('comment').locator('.pqv-opt.pqv-on').count(), 0)

await hcell('enrolled').locator('select').selectOption('T')
await settle()
check('enrolled TRUE', await count(), expected.enrolled_true)
await clear()

await hcell('visit_date').locator('input').nth(0).fill('2023-06')
await hcell('visit_date').locator('input').nth(1).fill('2023-06')
await settle()
check('visit_date within 2023-06', await count(), expected.visit_2023_06)
await clear()

await hcell('updated_at').locator('input').nth(0).fill('2024-03-10')
await hcell('updated_at').locator('input').nth(1).fill('2024-03-10')
await settle()
check('updated_at on 2024-03-10 (Chicago time)', await count(), expected.updated_march_local)
await clear()

// ---- global search ------------------------------------------------------
await page.locator('.pqv-search').fill('alaska')
await settle()
check('search alaska', await count(), expected.search_alaska)
await page.locator('.pqv-searchgroup .pqv-toggle', { hasText: 'NOT' }).click()
await settle()
check('search NOT alaska', await count(), expected.total - expected.search_alaska)
await clear()
await page.locator('.pqv-searchgroup .pqv-toggle', { hasText: '.*' }).click()
await page.locator('.pqv-search').fill('^ala')
await settle()
check('search regex ^ala', await count(), expected.search_regex_ala)
await page.locator('.pqv-search').fill('[')
await settle()
check('invalid search regex flagged', await page.locator('.pqv-search.pqv-bad').count(), 1)
await page.locator('.pqv-searchgroup .pqv-toggle', { hasText: '.*' }).click()
await clear()

// ---- WHERE query --------------------------------------------------------
const queries = [
  ["age > 30 AND region IN ('West', 'South')", 'q_age_region'],
  ["comment REGEXP '^(called|left)'", 'q_regex'],
  ["comment LIKE '%REVIEW%'", 'q_like'],
  ['income IS NULL OR income < 20000', 'q_null'],
  ["visit_date BETWEEN '2023-01' AND '2023-06'", 'q_dates'],
  ['YEAR(visit_date) = 2024 AND NOT enrolled', 'q_year_not'],
  ['measure_03 > 30', 'q_hidden'],
  ['income / 1000 >= 50', 'q_arith'],
]
for (const [text, key] of queries) {
  await query(text)
  check(`WHERE ${text}`, await count(), expected[key])
}
console.log('   query ms:', await page.evaluate(() => +document.querySelector('.pqv').plank.timings.lastQuery.toFixed(2)))

await query("age > 30 AND region IN ('West', 'South')")
await page.locator('.pqv-querybar .pqv-toggle', { hasText: 'NOT' }).click()
await settle()
check('WHERE inverted (NULLs included)', await count(), expected.total - expected.q_age_region)
await page.locator('.pqv-querybar .pqv-toggle', { hasText: 'NOT' }).click()
await settle()

// query combines with a column filter
await hcell('enrolled').locator('select').selectOption('T')
await settle()
check('WHERE + column filter', await count(), expected.q_age_region_enrolled)

await query('agee > 3')
check('unknown column error shown', /Unknown column 'agee'/.test(await page.locator('.pqv-query-msg').innerText()), true)
check('last valid query still applied', await count() < expected.total, true)
if (shots) await page.screenshot({ path: `${shots}/${engine}-02-query-error.png` })
await clear()
check('clear empties the query', await page.locator('.pqv-query-input').inputValue(), '')

// help examples insert into the box
await page.locator('.pqv-querybar .pqv-icon').click()
check('help lists examples', (await page.locator('.pqv-help-item').count()) >= 6, true)
if (shots) await page.screenshot({ path: `${shots}/${engine}-03-query-help.png` })
await page.locator('.pqv-help-item').first().click()
await settle()
check('help example runs', await count(), expected.q_age_region)
await clear()

// ---- sort ---------------------------------------------------------------
await hcell('income').locator('.pqv-hname').click()
await settle()
check('sort income asc: first record', (await firstRow())[1], expected.first_sorted_income)
await hcell('income').locator('.pqv-hname').click()
await hcell('income').locator('.pqv-hname').click()
await settle()
await hcell('comment').locator('.pqv-hname').click()
await settle()
check('sort text asc: first record', (await firstRow())[1], expected.first_sorted_comment)
console.log('   text sort ms:', await page.evaluate(() => +document.querySelector('.pqv').plank.timings.lastCompute.toFixed(0)))
await hcell('comment').locator('.pqv-hname').click()
await settle()
check('sort text desc: first record', (await firstRow())[1], expected.last_sorted_comment)
await hcell('comment').locator('.pqv-hname').click()
await settle()

// ---- export: CSV, Excel, R, parquet and clipboard -------------------------
await query("region = 'West'")
const estText = await page.locator('.pqv-sizes .pqv-size').nth(1).locator('.pqv-size-v').innerText()
const download = await exportAs('csv')
check('CSV file name', download.suggestedFilename(), 'Plank_demo.csv')
const csvBytes = readFileSync(await download.path())
const csv = csvBytes.toString('utf8').trimEnd().split('\r\n')
check('CSV rows = filtered rows', csv.length - 1, expected.region_exact_west)
const est = (() => { const m = /([\d.]+) (KB|MB)/.exec(estText); return +m[1] * (m[2] === 'MB' ? 1048576 : 1024) })()
console.log(`   export estimate ${estText}, actual ${(csvBytes.length / 1048576).toFixed(2)} MB`)
check('export size estimate within 5%', Math.abs(est - csvBytes.length) / csvBytes.length < 0.05, true)
const outDir = mkdtempSync(path.join(os.tmpdir(), 'plank-e2e-'))
for (const f of ['xlsx', 'rds', 'parquet']) {
  const d = await exportAs(f)
  check(`${f} file name`, d.suggestedFilename(), `Plank_demo.${f}`)
  copyFileSync(await d.path(), path.join(outDir, `west.${f}`))
}
console.log('   export ms (parquet):', await page.evaluate(() => +document.querySelector('.pqv').plank.timings.lastExport.toFixed(1)))
const shownCols = (await page.locator('.pqv-hcell[data-name]').evaluateAll((els) => els.map((e) => e.dataset.name))).join('|')
let rcheck = null
try {
  rcheck = JSON.parse(execFileSync('Rscript', [path.join(root, 'srcjs/test-e2e/check-exports.R'), outDir], { encoding: 'utf8' }))
} catch (err) {
  console.log('SKIP  reading exports in R (' + String(err.message).split('\n')[0] + ')')
}
if (rcheck) {
  for (const f of ['rds', 'parquet', 'xlsx']) {
    const r = rcheck[f]
    if (!r) {
      console.log(`SKIP  ${f} not readable in this R installation`)
      continue
    }
    check(`${f}: rows`, r.nrow, expected.region_exact_west)
    check(`${f}: columns`, r.names.join('|'), shownCols)
    check(`${f}: sum of income`, Math.abs(r.income_sum - expected.west_income_sum) < 1e-6 * expected.west_income_sum, true)
    check(`${f}: missing ages`, r.age_na, expected.west_age_na)
    check(`${f}: dates`, r.visit_first, expected.west_visit_first)
  }
  check('rds: types kept', rcheck.rds.classes, 'character|factor|character|integer|numeric|numeric|logical|Date|POSIXct|character')
  check('rds: time zone kept', rcheck.rds.tz, 'America/Chicago')
  check('rds: local times', rcheck.rds.updated_first, expected.west_updated_first)
  check('parquet: types kept', rcheck.parquet.classes, 'character|character|character|integer|numeric|numeric|logical|Date|POSIXct|character')
  check('xlsx: dates are dates', rcheck.xlsx.classes.split('|')[7], 'POSIXct')
}
// clipboard: tab-separated text. Safari only allows copying while the click
// is being handled, so record whether the copy call happens inside it.
await page.evaluate(() => {
  window.__copyInClick = []
  let inClick = false
  document.addEventListener('click', () => {
    inClick = true
    setTimeout(() => { inClick = false }, 0)
  }, true)
  const exec = document.execCommand.bind(document)
  document.execCommand = (cmd, ...rest) => {
    if (cmd === 'copy') window.__copyInClick.push(inClick)
    return exec(cmd, ...rest)
  }
  if (navigator.clipboard) {
    const write = navigator.clipboard.writeText.bind(navigator.clipboard)
    navigator.clipboard.writeText = (t) => {
      window.__copyInClick.push(inClick)
      return write(t)
    }
  }
})
await page.locator('.pqv-toolbar .pqv-btn', { hasText: 'Export' }).click()
await page.locator('.pqv-export-item[data-format="clip"]').click()
await page.waitForFunction(() => /Copied|did not allow/.test(document.querySelector('.pqv-export-msg')?.textContent || ''))
const clipMsg = await page.locator('.pqv-export-msg').innerText()
check('copy happens inside the click (Safari rule)', await page.evaluate(() => window.__copyInClick[0]), true)
check('clipboard copy reported', clipMsg, `Copied ${expected.region_exact_west.toLocaleString('en-US')} rows to the clipboard.`)
if (engine === 'chromium') {
  const clip = await page.evaluate(() => navigator.clipboard.readText()).catch(() => null)
  if (clip) {
    const lines = clip.trimEnd().split(/\r?\n/)
    check('clipboard rows', lines.length - 1, expected.region_exact_west)
    check('clipboard is tab-separated', lines[0], shownCols.replace(/\|/g, '\t'))
  }
}
await page.keyboard.press('Escape')
await clear()

// ---- QR codes -----------------------------------------------------------
// The codes on the screen are read back as a camera would, with another library.
{
  const pop = page.locator('.pqv-qr')
  /** The text of a code: one bit per pixel comes back from the page. */
  const readCode = (w, bits) => {
    const rgba = new Uint8Array(w * w * 4)
    for (let i = 0; i < w * w; i++) rgba.fill(bits[i] === '1' ? 255 : 0, i * 4, i * 4 + 3)
    for (let i = 3; i < rgba.length; i += 4) rgba[i] = 255
    return decodeQR({ width: w, height: w, data: rgba })
  }
  const scan = async (selector = '.pqv-qr-code') => {
    const { w, bits } = await page.evaluate((sel) => {
      const c = document.querySelector(sel)
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data
      let bits = ''
      for (let i = 0; i < d.length; i += 4) bits += d[i] > 127 ? '1' : '0'
      return { w: c.width, bits }
    }, selector)
    return readCode(w, bits)
  }
  const inflate = (b) => new Uint8Array(inflateRawSync(b))
  const textOf = async (code) => {
    const r = new ClipReader()
    r.add(code)
    return r.text(inflate)
  }
  /** Selects the first rows and columns. */
  const select = (rows, cols) => page.evaluate(([rows, cols]) => {
    const g = document.querySelector('.pqv').plank.grid
    g.scroller.focus({ preventScroll: true })
    g.setCursor(0, 1)
    g.setCursor(rows - 1, cols, true)
  }, [rows, cols])
  await select(3, 3)
  await page.keyboard.press('q')
  check('Q shows the selected cells as a code', await pop.locator('.pqv-pop-title').innerText(), 'QR code of 9 selected cells')
  const code = await scan()
  check('  the code is a link to the page that shows the text', code.startsWith(CLIP_PAGE + '#'), true)
  const shown = (await textOf(code)).split('\n').map((l) => l.split('\t'))
  check('  three rows of three, without column names', shown.map((r) => r.length).join(), '3,3,3')
  check('  the first cell', shown[0][0], 'R000001')
  check('  it says how much it holds', /^One code, \d+ characters$/.test(await pop.locator('.pqv-qr-about').innerText()), true)
  check('  one code needs no speed or opener', [await pop.locator('.pqv-qr-moving').isVisible(), await pop.locator('.pqv-qr-opener').isVisible()].join(), 'false,false')
  await pop.getByText('Column names').click()
  check('  with column names', (await textOf(await scan())).split('\n')[0], 'record_id\tstate\tregion')
  await pop.getByText('Plain text, without a link').click()
  check('  plain text is the text itself', (await scan()).split('\n').slice(0, 2).join('|'), `record_id\tstate\tregion|${shown[0].join('\t')}`)
  if (shots) await page.screenshot({ path: `${shots}/${engine}-qr-one.png` })
  await page.keyboard.press('q')
  check('  Q again closes it', await pop.count(), 0)
  await select(1, 1)
  await page.keyboard.press('q')
  check('one cell is just its text', await textOf(await scan()), 'R000001')
  await page.keyboard.press('Escape')
  check('  Esc closes it', await pop.count(), 0)

  // 25 rows with missing values: the same text as copying gives, to the letter.
  await select(25, 5)
  const copied = await page.evaluate(async () => {
    const { execCommand } = document
    const write = navigator.clipboard && navigator.clipboard.writeText
    let text = null
    document.execCommand = () => {
      text = document.activeElement.value
      return true
    }
    if (write) navigator.clipboard.writeText = async (t) => { text = t }
    document.querySelector('.pqv').plank.copySelection()
    await new Promise((r) => setTimeout(r, 100))
    document.execCommand = execCommand
    if (write) navigator.clipboard.writeText = write
    return text
  })
  await page.keyboard.press('q')
  check('the code holds what copying gives', (await textOf(await scan())) + '\n' === copied, true)
  await page.keyboard.press('Escape')

  // More than one code holds: read them as they go by.
  await select(400, 5)
  await page.keyboard.press('q')
  check('longer text moves', /^Moving codes, [\d,]+ characters\. The phone needs any \d+ or so/.test(await pop.locator('.pqv-qr-about').innerText()), true)
  check('  the small code opens the page', await scan('.pqv-qr-opener'), `${CLIP_PAGE}#${OPENER}`)
  if (shots) await page.screenshot({ path: `${shots}/${engine}-qr-moving.png` })
  const film = () => page.evaluate(async () => {
    const seen = new Map()
    const end = performance.now() + 5000
    while (performance.now() < end) {
      const c = document.querySelector('.pqv-qr-code')
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data
      let bits = ''
      for (let i = 0; i < d.length; i += 4) bits += d[i] > 127 ? '1' : '0'
      seen.set(bits, c.width)
      await new Promise((r) => setTimeout(r, 40))
    }
    return Array.from(seen)
  })
  const reader = new ClipReader()
  for (const [bits, w] of await film()) if (!reader.payload) reader.add(readCode(w, bits))
  check('  the codes give all of it back', reader.payload ? (await reader.text(inflate)).split('\n').length : `${reader.have} of ${reader.need}`, 400)
  await pop.locator('.pqv-btn', { hasText: 'Pause' }).click()
  const still = await scan()
  await page.waitForTimeout(500)
  check('  Pause holds a code still', (await scan()) === still, true)
  await pop.locator('.pqv-btn', { hasText: 'Play' }).click()
  await pop.locator('[data-speed="slow"]').click()
  check('  Slow makes smaller codes, more of them', (await scan()).length < still.length, true)
  // The window's timer ends with it.
  const canvas = await pop.locator('.pqv-qr-code').elementHandle()
  await page.keyboard.press('Escape')
  await page.waitForTimeout(600)
  const paints = await canvas.evaluate(async (c) => {
    let n = 0
    const g = c.getContext('2d')
    const fill = g.fillRect.bind(g)
    g.fillRect = (...a) => { n++; fill(...a) }
    await new Promise((r) => setTimeout(r, 900))
    return n
  })
  check('  closing it stops the codes', paints, 0)

  // The whole table, from the Export menu.
  await page.locator('.pqv-toolbar .pqv-btn', { hasText: 'Export' }).click()
  await page.locator('.pqv-export-item[data-format="qr"]').click()
  await pop.waitFor()
  check('a table too long to scan says so', /too much for QR codes.*Filter the rows/.test(await pop.locator('.pqv-qr-about').innerText()), true)
  check('  and shows no code', [await pop.locator('.pqv-qr-code').isVisible(), await pop.locator('.pqv-qr-how').isVisible(), await pop.locator('.pqv-opt-item >> visible=true').count()].join(), 'false,false,0')
  await page.keyboard.press('Escape')
  await query("record_id IN ('R000001', 'R000002')")
  await page.locator('.pqv-toolbar .pqv-btn', { hasText: 'Export' }).click()
  await page.locator('.pqv-export-item[data-format="qr"]').click()
  await pop.waitFor()
  check('a filtered table fits', await pop.locator('.pqv-pop-title').innerText(), 'QR code of 2 rows × 10 columns')
  const table = (await textOf(await scan())).split('\n')
  check('  with its column names', [table.length, table[0]].join('|'), `3|${shownCols.replace(/\|/g, '\t')}`)
  await page.keyboard.press('Escape')
  await query('')
}
await clear()

// ---- AND/OR column filters ----------------------------------------------
await hcell('age').locator('input').nth(0).fill('61')
await option('age', 'or')
await hcell('income').locator('input').nth(0).fill('100000')
await option('income', 'or')
await settle()
check('age >= 61 OR income >= 100000', await count(), expected.or_age_income)
check('OR badge on age', await hcell('age').locator('.pqv-badge', { hasText: 'OR' }).count(), 1)
await hcell('region').locator('.pqv-levels').click()
await page.locator('.pqv-pop .pqv-link', { hasText: 'None' }).click()
await page.locator('.pqv-pop-item', { has: page.getByText('West', { exact: true }) }).locator('input').check()
await page.keyboard.press('Escape')
await settle()
check('(age OR income) AND region West', await count(), expected.or_age_income_west)
await option('income', 'and')
await settle()
check('single OR acts like AND', await count(),
  await page.evaluate(() => {
    const p = document.querySelector('.pqv').plank
    const age = p.ds.peek('age'), inc = p.ds.peek('income'), reg = p.ds.peek('region')
    const west = reg.levels.indexOf('West')
    let k = 0
    for (let i = 0; i < p.ds.n; i++) if (age.num[i] >= 61 && inc.num[i] >= 100000 && reg.codes[i] === west) k++
    return k
  }))
await clear()

// ---- column list: selected first, tick order, drag to reorder -------------
const headNames = () => page.locator('.pqv-hcell[data-name]').evaluateAll((els) => els.map((e) => e.dataset.name))
const pickNames = (sel) => page.locator(`${sel} .pqv-pitem`).evaluateAll((els) => els.map((e) => e.dataset.name))
await page.locator('.pqv-pitem[data-name="measure_03"] input').check()
await settle()
check('ticked column joins the selected group last', (await pickNames('.pqv-psel')).slice(-1)[0], 'measure_03')
check('ticked column appears at the right of the table', (await headNames()).slice(-1)[0], 'measure_03')
// drag measure_03 by its grip to just above 'comment'; both fully in view
// first, so the list does not scroll itself (near its edges) during the drag
await page.locator('.pqv-plist').evaluate((list) => {
  const item = list.querySelector('.pqv-pitem[data-name="comment"]')
  list.scrollTop += item.getBoundingClientRect().top - list.getBoundingClientRect().top - 40
})
const src = await page.locator('.pqv-pitem[data-name="measure_03"] .pqv-grip').boundingBox()
const dst = await page.locator('.pqv-pitem[data-name="comment"]').boundingBox()
await page.mouse.move(src.x + src.width / 2, src.y + src.height / 2)
await page.mouse.down()
await page.mouse.move(src.x + 6, src.y - 10, { steps: 4 })
await page.mouse.move(dst.x + 40, dst.y + 6, { steps: 12 })
await page.mouse.up()
await settle()
let order = await headNames()
check('dragged column lands before comment', order[order.indexOf('comment') - 1], 'measure_03')
// and with the keyboard: Alt+Up moves it to the front
for (let k = 0; k < 10; k++) await page.locator('.pqv-pitem[data-name="measure_03"] input').press('Alt+ArrowUp')
await settle()
order = await headNames()
check('reordered column leads the table', order[0], 'measure_03')
check('picker selected group matches the table', JSON.stringify(await pickNames('.pqv-psel')), JSON.stringify(order))
await page.locator('.pqv-pitem[data-name="measure_03"] input').uncheck()
await settle()
check('unticked column returns to the other group',
  (await pickNames('.pqv-plist .pqv-pgroup-list:not(.pqv-psel)')).includes('measure_03'), true)

// ---- distribution charts ---------------------------------------------------
await page.waitForFunction(() => document.querySelectorAll('.pqv-pchart svg').length === 30, null, { timeout: 30000 })
check('every column has a chart', await page.locator('.pqv-pchart svg').count(), 30)
check('no overlay without filters', await page.locator('.pqv-pchart svg[data-on]').count(), 0)
await hcell('age').locator('input').nth(0).fill('30')
await hcell('age').locator('input').nth(1).fill('40')
await settle()
await page.waitForFunction((n) => {
  const els = Array.from(document.querySelectorAll('.pqv-pchart svg'))
  return els.length && els.every((e) => +e.getAttribute('data-on') === n)
}, expected.age_30_40, { timeout: 5000 }).catch(() => {})
const overlay = await page.locator('.pqv-pchart svg').evaluateAll((els) => els.map((e) => e.dataset.on))
check('every chart shows the filtered rows', overlay.every((v) => v !== undefined), true)
check('overlay totals equal the shown rows', overlay.every((v) => +v === +overlay[0]) && +overlay[0], expected.age_30_40)
if (shots) await page.screenshot({ path: `${shots}/${engine}-06-charts-or.png` })
await clear()
await page.waitForTimeout(400)
check('overlay cleared with filters', await page.locator('.pqv-pchart svg[data-on]').count(), 0)

// ---- marker columns --------------------------------------------------------
const markBtn = page.locator('.pqv-toolbar .pqv-btn', { hasText: 'Mark' })
await query("region = 'West'")
await markBtn.click()
check('mark value defaults to 1', await page.locator('.pqv-markpanel input[aria-label="Value to mark"]').inputValue(), '1')
check('mark note', /Marks are saved in this browser; Export includes them\.$/.test(await page.locator('.pqv-markpanel .pqv-opt-note').innerText()), true)
await page.locator('.pqv-markpanel input[aria-label="New column name"]').fill('review')
await page.locator('.pqv-markpanel input[aria-label="Value to mark"]').fill('yes')
await page.locator('.pqv-markpanel .pqv-btn', { hasText: 'filtered rows' }).first().click()
await settle()
check('mark message', /Marked 'review' = 'yes' on 24,?929|Marked 'review'/.test(await page.locator('.pqv-mark-msg').innerText()), true)
await page.keyboard.press('Escape')
check('marker column added to the table', (await headNames()).slice(-1)[0], 'review')
check('marker column in the picker', await page.locator('.pqv-pitem[data-name="review"]').count(), 1)
await clear()
await query("review = 'yes'")
check('WHERE on the marker column', await count(), expected.region_exact_west)
await query('')
await option('review', 'exclude')
await settle()
check('marker filter: marked rows only', await count(), expected.region_exact_west)
await clear()

// set one cell by hand
await query("region = 'South'")
await page.evaluate(() => { const g = document.querySelector('.pqv').plank.grid; g.scroller.scrollLeft = g.scroller.scrollWidth; g.render() })
await page.locator('.pqv-row').first().locator('.pqv-markcell').click()
await page.locator('.pqv-cellmark input').fill('maybe')
await page.locator('.pqv-cellmark input').press('Enter')
await settle()
await query("review = 'maybe'")
check('single cell marked', await count(), 1)
await query('review IS NOT NULL')
const mdl = await exportAs('csv')
const mcsv = readFileSync(await mdl.path(), 'utf8').trimEnd().split('\r\n')
check('CSV with markers starts with a row column', mcsv[0].split(',')[0], 'row')
check('CSV includes the marker column', mcsv[0].split(',').slice(-1)[0], 'review')
check('CSV marked rows', mcsv.length - 1, expected.region_exact_west + 1)
await clear()

const markStorage = await page.evaluate(() => { try { localStorage.setItem('plank.t', '1'); return true } catch { return false } })
if (markStorage) {
  await page.evaluate(() => document.querySelector('.pqv').plank.saveMarks())
  await page.reload()
  await ready(page)
  check('marker column restored after reload', await hcell('review').count(), 1)
  await query("review = 'yes'")
  check('restored marks', await count(), expected.region_exact_west)
  await clear()
} else {
  console.log('SKIP  marker persistence (storage unavailable for file:// pages in this browser)')
}
await markBtn.click()
await page.locator('.pqv-markpanel .pqv-link', { hasText: 'Delete column' }).click()
await page.locator('.pqv-markpanel .pqv-mark-confirm .pqv-link', { hasText: 'Delete' }).click()
await page.keyboard.press('Escape')
await settle()
check('marker column deleted', await hcell('review').count() + await page.locator('.pqv-pitem[data-name="review"]').count(), 0)
await step()
await undoBtn.click()
await step()
check('undo restores a deleted marker column', await hcell('review').count() + await page.locator('.pqv-pitem[data-name="review"]').count(), 2)
check('undo restores its marks', await page.evaluate(() => {
  const p = document.querySelector('.pqv').plank
  return p.ds.n - p.markers.get('review').nullCount
}) >= expected.region_exact_west, true)
await redoBtn.click()
await step()
check('redo deletes it again', await hcell('review').count(), 0)

// ---- column list: All / None, and the found columns ------------------------
const pact = (text) => page.locator('.pqv-ptop > .pqv-pactions:not(.pqv-pfound) .pqv-link').getByText(text, { exact: true })
const fact = (text) => page.locator('.pqv-pfound .pqv-link').getByText(text, { exact: true })
const orderBefore = await headNames()
await page.locator('.pqv-ptop input').fill('measure')
check('found bar shows the count', await page.locator('.pqv-pfound .pqv-pcount').innerText(), '10 found')
check('found bar reads count · All · None · Only', (await page.locator('.pqv-pfound').innerText()).replace(/\s+/g, ' ').trim(), '10 found · All · None · Only')
await fact('All').click()
await settle()
check('found All ticks only the found columns', (await headNames()).length, orderBefore.length + 10)
await fact('None').click()
await settle()
check('found None unticks only the found columns', (await headNames()).join('|'), orderBefore.join('|'))
await fact('Only').click()
await settle()
check('Only leaves just the found columns', (await headNames()).join('|'), Array.from({ length: 10 }, (_, i) => `measure_${String(i + 1).padStart(2, '0')}`).join('|'))
await pact('All').click()
await settle()
check('All ticks every column despite the search', (await headNames()).length, 30)
await pact('None').click()
await settle()
check('None unticks every column despite the search', (await headNames()).length, 0)
await page.locator('.pqv-ptop input').fill('')
check('found bar hides without a search', await page.locator('.pqv-pfound').isVisible(), false)
await page.evaluate((names) => {
  const p = document.querySelector('.pqv').plank
  p.picker.setSelected(names)
  p.picker.emit()
}, orderBefore)
await settle()
check('columns restored', (await headNames()).join('|'), orderBefore.join('|'))

// ---- undo / redo -------------------------------------------------------------
await step()
await hcell('age').locator('input').nth(0).fill('30')
await hcell('age').locator('input').nth(1).fill('40')
await step()
check('undo enabled after a change', await undoBtn.isEnabled(), true)
await page.locator('.pqv-pitem[data-name="age"] input[type=checkbox]').uncheck()
await step()
check('unticking a filtered column drops its filter', await count(), expected.total)
await undoBtn.click()
await step()
check('undo brings the column back', await hcell('age').count(), 1)
check('undo brings its filter back', await count(), expected.age_30_40)
check('undo restores the filter inputs', await hcell('age').locator('input').nth(0).inputValue(), '30')
check('column returns to its place', (await headNames()).indexOf('age'), 3)
await undoBtn.click()
await step()
check('second undo removes the filter', await count(), expected.total)
check('filter inputs emptied', await hcell('age').locator('input').nth(0).inputValue(), '')
await redoBtn.click()
await step()
check('redo re-applies the filter', await count(), expected.age_30_40)
await redoBtn.click()
await step()
check('redo unticks the column again', await hcell('age').count(), 0)
check('redo exhausted', await redoBtn.isDisabled(), true)
await page.locator('.pqv-status').click()
await page.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z')
await step()
check('keyboard undo', await count(), expected.age_30_40)
await query("region = 'West'")
await step()
await hcell('income').locator('.pqv-hname').click()
await step()
await undoBtn.click()
await step()
check('undo removes a sort', await hcell('income').getAttribute('aria-sort'), null)
await undoBtn.click()
await step()
check('undo restores the WHERE text', await page.locator('.pqv-query-input').inputValue(), '')
check('and its rows', await count(), expected.age_30_40)
await clear()

// ---- header filter switch ----------------------------------------------------
await hcell('age').locator('input').nth(0).fill('30')
await hcell('age').locator('input').nth(1).fill('40')
await settle()
check('funnel shown on a filtered column', await hcell('age').locator('.pqv-fbtn:visible').count(), 1)
check('no funnel on other columns', await page.locator('.pqv-fbtn:visible').count(), 1)
await hcell('age').locator('.pqv-fbtn').click()
await settle()
check('funnel switches the filter off', await count(), expected.total)
check('switched-off filter keeps its values', await hcell('age').locator('input').nth(0).inputValue(), '30')
await hcell('age').locator('.pqv-fbtn').click()
await settle()
check('funnel switches it back on', await count(), expected.age_30_40)

// ---- full query --------------------------------------------------------------
await toggleBtn('See Query').click()
await hcell('enrolled').locator('select').selectOption('T')
await option('age', 'invert')
await query("region IN ('West', 'South')")
const before = await count()
const fullText = await page.locator('.pqv-full-text').innerText()
console.log('   ' + fullText.replace(/\n/g, '\n   '))
check('full query lists every part', /age BETWEEN 30 AND 40\) IS NOT TRUE/.test(fullText) && /enrolled = TRUE/.test(fullText) && /region IN/.test(fullText), true)
await page.locator('.pqv-full .pqv-btn', { hasText: 'Edit as WHERE' }).click()
await settle()
await settle()
check('edit as WHERE keeps the same rows', await count(), before)
check('edit as WHERE clears the column filters', await page.locator('.pqv-fbtn:visible').count(), 0)
await clear()
check('full query empty after clear', await page.locator('.pqv-full-text').innerText(), 'No filters: every row is shown.')
await toggleBtn('See Query').click()
check('full query box hidden', await page.locator('.pqv-full').isVisible(), false)

// ---- column list: checkbox only, details, tooltips, drag from the item, resize --
const scoreBox = page.locator('.pqv-pitem[data-name="score"] input[type=checkbox]')
const scoreWas = await scoreBox.isChecked()
await page.locator('.pqv-pitem[data-name="region"] .pqv-pmain').click()
check('clicking an item does not toggle its checkbox', await page.locator('.pqv-pitem[data-name="region"] input[type=checkbox]').isChecked(), true)
check('clicking an item opens its details', await page.locator('.pqv-pitem[data-name="region"] .pqv-pdetail').isVisible(), true)
check('details list every region', await page.locator('.pqv-pitem[data-name="region"] .pqv-dtable tbody tr').count(), 4)
await page.locator('.pqv-pitem[data-name="region"] .pqv-pmain').click()
check('second click closes details', await page.locator('.pqv-pitem[data-name="region"] .pqv-pdetail').isVisible(), false)
await page.locator('.pqv-pitem[data-name="age"] .pqv-pmain').click()
check('number details show a summary', await page.locator('.pqv-pitem[data-name="age"] .pqv-dsum dt', { hasText: 'median' }).count(), 1)
await page.locator('.pqv-pitem[data-name="age"] .pqv-pmain').click()
check('score checkbox untouched', await scoreBox.isChecked(), scoreWas)
await page.locator('.pqv-pitem[data-name="region"]').scrollIntoViewIfNeeded()
await page.locator('.pqv-pitem[data-name="region"] .pqv-pchart svg g').first().hover()
check('chart bar tooltip', /rows \(\d+%\)/.test(await page.locator('.pqv-tip').innerText()) && await page.locator('.pqv-tip').isVisible(), true)
await page.mouse.move(700, 500)
check('tooltip hides', await page.locator('.pqv-tip').isVisible(), false)
// drag an unselected column by its name into the table, before 'comment'
await page.locator('.pqv-pitem[data-name="measure_01"]').scrollIntoViewIfNeeded()
const src2 = await page.locator('.pqv-pitem[data-name="measure_01"] .pqv-pmain').boundingBox()
const dst2 = await page.locator('.pqv-pitem[data-name="comment"]').boundingBox()
await page.mouse.move(src2.x + 30, src2.y + 8)
await page.mouse.down()
await page.mouse.move(src2.x + 30, src2.y - 20, { steps: 4 })
await page.mouse.move(dst2.x + 40, dst2.y + 6, { steps: 15 })
await page.mouse.up()
await settle()
order = await headNames()
check('dragging an unselected column adds it at the drop point', order[order.indexOf('comment') - 1], 'measure_01')
check('dragging did not open its details', await page.locator('.pqv-pitem[data-name="measure_01"] .pqv-pdetail').isVisible(), false)
await page.locator('.pqv-pitem[data-name="measure_01"] input').uncheck()
await settle()
// resize the panel
const w0 = await page.locator('.pqv-picker').evaluate((e) => e.offsetWidth)
const rz = await page.locator('.pqv-presizer').boundingBox()
await page.mouse.move(rz.x + 4, rz.y + 200)
await page.mouse.down()
await page.mouse.move(rz.x + 154, rz.y + 200, { steps: 6 })
await page.mouse.up()
const w1 = await page.locator('.pqv-picker').evaluate((e) => e.offsetWidth)
check('panel resized by dragging its edge', Math.abs(w1 - w0 - 150) <= 3, true)
await page.locator('.pqv-presizer').dblclick()
check('double-clicking the edge toggles the width', await page.locator('.pqv-picker').evaluate((e) => e.offsetWidth), 270)

// ---- counts panel --------------------------------------------------------------
const countsBtn = page.locator('.pqv-toolbar .pqv-btn', { hasText: /^Counts$/ })
const cpanel = page.locator('.pqv-counts')
const csel = (label) => cpanel.locator(`select[aria-label="${label}"]`)
const cwait = () => page.waitForTimeout(400)
const crows = () => cpanel.locator('tbody tr').evaluateAll((trs) => trs.map((tr) =>
  Array.from(tr.querySelectorAll('td')).map((td) => td.innerText.trim())))
const num = (t) => +t.replace(/,/g, '')
const crowOf = (label) => cpanel.locator('tbody tr').filter({ has: page.locator('td.pqv-ck', { hasText: new RegExp(`^${label}$`) }) })
const sorted = (o) => JSON.stringify(Object.entries(o).sort())
// Finds a group by its label(s) through the panel's API: [index, count]
const cgroup = (label) => page.evaluate((label) => {
  const r = document.querySelector('.pqv').plank.counts.result
  const j = r.groups.findIndex((g) => r.keys.map((k, i) => k.label(i ? g.b : g.a)).join(' ') === label)
  return j < 0 ? null : [j, r.groups[j].count]
}, label)
await clear()
await countsBtn.click()
await cwait()
check('counts panel opens', await cpanel.isVisible(), true)
check('counts button pressed', await countsBtn.getAttribute('aria-pressed'), 'true')
check('counts by the first shown factor at first', await csel('Count rows by').inputValue(), 'state')
await csel('Count rows by').selectOption('region')
await cwait()
let crow = await crows()
check('one row per region', crow.length, 4)
check('region counts match R', sorted(Object.fromEntries(crow.map((r) => [r[0], num(r[1])]))), sorted(expected.counts_region))
check('largest group first', crow[0][0], 'South')
check('shares add to 100%', Math.round(crow.reduce((a, r) => a + parseFloat(r[2]), 0)), 100)
check('counts info line', await cpanel.locator('.pqv-counts-info').innerText(), '4 groups · 100,000 rows')
await cpanel.locator('th button', { hasText: 'Rows' }).click()
check('sorting by rows ascending', (await crows())[0][0], 'Northeast')
await csel('Then by').selectOption('enrolled')
await cwait()
crow = await crows()
check('two columns: every combination, missing included', sorted(Object.fromEntries(crow.map((r) => [`${r[0]} ${r[1]}`, num(r[2])]))), sorted(expected.counts_region_enrolled))
await csel('Then by').selectOption('')
await csel('Value column').selectOption('income')
await cwait()
crow = await crows()
// R rounds to 7 significant digits; the panel shows every mean with the same decimals
check('mean income per region matches R', sorted(Object.fromEntries(crow.map((r) => [r[0], num(r[3])]))),
  sorted(expected.mean_income_region))
check('value column header', await cpanel.locator('thead th').nth(3).innerText(), 'Mean income')
await csel('Value column').selectOption('')
await cwait()

// click a group to keep only it; Exclude hides it
await step()
await crowOf('West').locator('td').first().click()
await settle()
check('clicking a group filters to it', await count(), expected.region_exact_west)
check('the group condition goes into WHERE', await page.locator('.pqv-query-input').inputValue(), "region = 'West'")
await cwait()
check('counts follow the filters', (await crows()).length, 1)
await step()
await undoBtn.click()
await settle()
check('undo removes the group filter', await count(), expected.total)
await cwait()
const westRow = crowOf('West')
await westRow.hover()
await westRow.locator('.pqv-counts-ex').click()
await settle()
check('Exclude hides the group', await count(), expected.total - expected.region_exact_west)
check('exclude condition', await page.locator('.pqv-query-input').inputValue(), "region != 'West'")
await query("age > 30 OR age IS NULL")
const beforeGroup = await count()
await cwait()
await crowOf('South').locator('td').first().click()
await settle()
check('a group adds to an existing WHERE with brackets', await page.locator('.pqv-query-input').inputValue(), "(age > 30 OR age IS NULL) AND region = 'South'")
check('rows after adding a group', await count() < beforeGroup, true)
await clear()

// dates by month, numbers in ranges, date-times by local hour
await csel('Count rows by').selectOption('visit_date')
await cwait()
await csel('Group values of the first column by').selectOption('month')
await cwait()
check('months of visit_date, plus missing', await page.evaluate(() => document.querySelector('.pqv').plank.counts.result.groups.length), expected.visit_months)
check('June 2023 visits', (await cgroup('2023-06'))[1], expected.visit_2023_06)
await csel('Count rows by').selectOption('income')
await cwait()
check('incomes fall in ranges by default', await csel('Group values of the first column by').inputValue(), 'range')
check('incomes under 100,000', (await cgroup('[0, 100000)'))[1], expected.income_under_100k)
await csel('Count rows by').selectOption('updated_at')
await cwait()
await csel('Group values of the first column by').selectOption('hour')
await cwait()
const dstHour = await cgroup('2024-03-10 01:00')
check('the hour before clocks went forward', dstHour && dstHour[1], expected.updated_dst_hour)
await page.evaluate((j) => document.querySelector('.pqv').plank.counts.drill(j, false), dstHour[0])
await settle()
check('filtering to that hour finds the same rows', await count(), expected.updated_dst_hour)
await clear()

// copy and download the counts
await csel('Count rows by').selectOption('region')
await cwait()
const [cdl] = await Promise.all([page.waitForEvent('download'), cpanel.locator('.pqv-btn', { hasText: 'CSV' }).click()])
check('counts CSV file name', cdl.suggestedFilename(), 'Plank_demo_counts.csv')
const ccsv = readFileSync(await cdl.path(), 'utf8').trimEnd().split('\r\n')
check('counts CSV header', ccsv[0], 'region,rows,percent')
check('counts CSV rows', ccsv.length, 5)
if (engine === 'chromium') {
  await cpanel.locator('.pqv-btn', { hasText: 'Copy' }).click()
  const clip = await page.evaluate(() => navigator.clipboard.readText().catch(() => ''))
  check('counts copied as tab-separated text', clip.split(/\r?\n/)[0], 'region\trows\tpercent')
}
if (shots) await page.screenshot({ path: `${shots}/${engine}-06-counts.png` })
await cpanel.locator('.pqv-btn[aria-label="Close the Counts panel"]').click()
check('counts panel closes', await cpanel.isVisible(), false)
check('counts button released', await countsBtn.getAttribute('aria-pressed'), 'false')

// ---- cross-table: two columns in a tab of their own --------------------------------
{
  const X = '.pqv-cross:not([hidden])'
  const x = page.locator(X)
  const pick = async (label, value) => {
    await x.getByLabel(label, { exact: true }).selectOption(value)
    await settle()
  }
  // The table as text: { header: [...], rows: { West: { FALSE: '1,234', ..., Total: ... } } }
  const read = () => page.evaluate((X) => {
    const t = document.querySelector(X + ' .pqv-cross-table')
    const texts = (els) => Array.from(els, (e) => (e.querySelector('.pqv-cross-label') || e).textContent)
    const labels = texts(t.querySelectorAll('.pqv-cross-labels th'))
    if (t.querySelector('thead .pqv-cross-total')) labels.push('Total')
    const rows = {}
    for (const tr of t.querySelectorAll('tbody tr, tfoot tr')) {
      const [name, ...cells] = texts(tr.children)
      rows[name] = Object.fromEntries(cells.map((c, k) => [labels[k], c]))
    }
    return { labels, names: Object.keys(rows), rows }
  }, X)
  const plain = (text) => +text.replace(/[,%]/g, '')
  // Every cell agrees with R to the last digit shown.
  const agrees = async (label, want) => {
    const got = await read()
    const wrong = []
    for (const [r, cells] of Object.entries(want)) {
      for (const [k, v] of Object.entries(cells)) {
        const text = (got.rows[r] || {})[k] || 'nothing'
        const digits = (text.replace('%', '').split('.')[1] || '').length
        if (!(Math.abs(plain(text) - v) <= 0.5 * 10 ** -digits + 1e-9 * Math.abs(v))) wrong.push(`${r}/${k} ${text} not ${v}`)
      }
    }
    check(`${label} matches R, totals too`, [got.names.length, got.labels.length, wrong.join('; ')].join('|'), '5|4|')
  }
  const tabNames = () => page.locator('.pqv:not([hidden]) .pqv-tab').allTextContents()
  const goTo = async (name) => {
    await page.locator('.pqv:not([hidden]) .pqv-tab', { hasText: name }).click()
    await settle()
  }

  await page.evaluate(() => document.querySelector('.pqv').plank.addWhere('age >= 0')) // a first change, to undo past
  await step()
  await clear()
  await page.keyboard.press('k')
  await settle()
  await page.locator('.pqv-counts select').nth(0).selectOption('region')
  await settle()
  await page.locator('.pqv-counts-tools button', { hasText: 'Cross-table' }).click()
  await settle()
  check('Cross-table opens a tab with the panel\'s column down the side', [(await tabNames()).at(-1).startsWith('region × '), await x.getByLabel('Rows', { exact: true }).inputValue()].join(), 'true,region')
  await pick('Columns', 'enrolled')
  check('its tab and title say what it shows', [(await tabNames()).at(-1), await x.locator('.pqv-title').textContent()].join('|'), 'region × enrolled|Number of rows: region × enrolled')
  await agrees('cross-table: rows', expected.cross_rows)
  await pick('Show', 'mean')
  await pick('Value column', 'income')
  await agrees('cross-table: mean income', expected.cross_mean_income)
  await pick('Show', 'median')
  await agrees('cross-table: median income', expected.cross_median_income)
  await pick('Show', 'sum')
  await agrees('cross-table: total income', expected.cross_sum_income)
  await pick('Show', 'count')

  // sorting by a column, and by the labels again
  const sorts = (name) => x.locator('.pqv-cross-sort', { hasText: name })
  await sorts('TRUE').click()
  const byTrue = Object.entries(expected.cross_rows).filter(([r]) => r !== 'Total').sort((a, b) => b[1].TRUE - a[1].TRUE).map(([r]) => r)
  check('a column header sorts the rows, largest first; the total stays last', (await read()).names.join(), [...byTrue, 'Total'].join())
  check('the header says so', await x.locator('th[aria-sort]').evaluateAll((els) => els.map((e) => `${e.getAttribute('aria-sort')} ${e.querySelector('.pqv-cross-label').textContent}`).join()), 'descending TRUE')
  await sorts('region').click()
  check('the first header sorts by the labels', (await read()).names.join(), Object.keys(expected.cross_rows).join())

  // totals off and on, swapping
  await x.locator('.pqv-toggle', { hasText: 'Totals' }).click()
  const bare = await read()
  check('Totals off takes both away', [bare.names.length, bare.labels.join()].join('|'), '4|FALSE,TRUE,NA')
  await x.locator('.pqv-toggle', { hasText: 'Totals' }).click()
  await x.getByLabel('Swap rows and columns').click()
  await settle()
  const swapped = await read()
  check('Swap turns it on its side', [swapped.names.join(), swapped.rows.TRUE.West].join('|'), `FALSE,TRUE,NA,Total|${expected.cross_rows.West.TRUE.toLocaleString('en-US')}`)
  await x.getByLabel('Swap rows and columns').click()
  await settle()

  // copying and saving
  const lines = (await page.evaluate((X) => document.querySelector(X).plank.text('\t'), X)).trim().split('\r\n')
  check('Copy has the header, every row and the totals', [lines.length, lines[0], lines.at(-1).split('\t').at(-1)].join('|'), `6|region\tFALSE\tTRUE\tNA\tTotal|${expected.total}`)
  const [csv] = await Promise.all([page.waitForEvent('download'), x.locator('button', { hasText: 'CSV' }).click()])
  check('CSV is named after the columns', csv.suggestedFilename().endsWith('_region_by_enrolled.csv'), true)
  check('CSV holds plain numbers', readFileSync(await csv.path(), 'utf8').split('\r\n')[1], `Midwest,${Object.values(expected.cross_rows.Midwest).join(',')}`)

  // a figure's rows, and back
  await x.locator('tbody tr', { hasText: 'West' }).last().locator('td').nth(1).click()
  await step()
  check('clicking a figure shows its rows in the data tab', [await count(), await page.locator('.pqv-query-input').first().inputValue()].join('|'), `${expected.cross_rows.West.TRUE}|region = 'West' AND enrolled = TRUE`)
  await goTo('region × enrolled')
  check('the cross-table has followed', [(await read()).names.join(), await x.locator('.pqv-cross-note').textContent()].join('|'),
    `West,Total|Plank demo: ${expected.cross_rows.West.TRUE.toLocaleString('en-US')} of 100,000 rows`)
  await x.locator('button', { hasText: 'Undo filter' }).click()
  await step()
  await agrees('Undo filter brings them all back: it', expected.cross_rows)
  check('and has nothing more to undo', await x.locator('button', { hasText: 'Undo filter' }).isVisible(), false)

  // the keyboard: one stop, arrows, Enter
  const focused = () => page.evaluate(() => document.activeElement.textContent)
  await x.locator('tbody [tabindex="0"]').focus()
  await page.keyboard.press('End')
  await page.keyboard.press('ArrowDown')
  check('arrow keys move from cell to cell', await focused(), expected.cross_rows.Northeast.Total.toLocaleString('en-US'))
  check('one cell takes the Tab key', await x.locator('.pqv-cross-table [tabindex="0"]').count(), 1)
  await page.keyboard.press('Enter')
  await step()
  check('Enter on a total shows the whole row\'s', [await count(), await page.locator('.pqv-query-input').first().inputValue()].join('|'), `${expected.cross_rows.Northeast.Total}|region = 'Northeast'`)
  await clear()

  // filters set in the data tab
  await query('age >= 65')
  await step()
  await goTo('region × enrolled')
  await pick('Show', 'row')
  await agrees('cross-table of a filtered table: % of row', expected.cross_share_older)
  check('no Undo filter for a filter set by hand', await x.locator('button', { hasText: 'Undo filter' }).isVisible(), false)
  // undo keys belong to the tab in view
  await page.evaluate(() => document.activeElement.blur())
  await page.keyboard.press('ControlOrMeta+z')
  await step()
  check('undo keys leave the hidden data tab alone', await page.evaluate(() => document.querySelector('.pqv').plank.state.view.length < 100000), true)
  await goTo('Plank demo')
  await query('age > 1000')
  await step()
  await goTo('region × enrolled')
  check('no rows: it says so', [await x.locator('.pqv-cross-msg').textContent(), await x.locator('tbody tr').count(), await x.locator('button', { hasText: 'Copy' }).isDisabled()].join('|'), 'No rows match the current filters.|0|true')
  await goTo('Plank demo')
  await query('')
  await step()

  // ranges, months, long and wide tables
  await goTo('region × enrolled')
  await pick('Show', 'count')
  await pick('Columns', 'visit_date')
  check('many days start grouped by month', [await x.getByLabel('Group the columns by').inputValue(), (await read()).labels.length].join(), `month,${expected.visit_months + 1}`)
  await x.getByLabel('Group the columns by').selectOption('value')
  await settle()
  check('at most 100 columns are drawn, and it says so', [await x.locator('.pqv-cross-labels th').count(), (await x.locator('.pqv-cross-foot').textContent()).includes('Only the first 100 columns are drawn; the totals cover them all.')].join(), '100,true')
  check('totals still cover every column', (await read()).rows.Total.Total, '100,000')
  await pick('Columns', 'enrolled')
  await pick('Rows', 'record_id')
  check('a long table starts with 300 rows', await x.locator('tbody tr').count(), 300)
  await x.locator('.pqv-cross-foot button').click()
  check('Show 300 more', await x.locator('tbody tr').count(), 600)
  check('headers and totals stay in view', await page.evaluate((X) => {
    const box = document.querySelector(X + ' .pqv-cross-body')
    box.scrollTop = 2000
    const r = (s) => document.querySelector(`${X} ${s}`).getBoundingClientRect()
    const b = box.getBoundingClientRect()
    return [Math.abs(r('thead').top - b.top) < 3000, Math.abs(r('thead th').top - b.top) < 2, Math.abs(r('tfoot th').bottom - (b.top + box.clientHeight)) < 2].join()
  }, X), 'true,true,true')
  await pick('Columns', '')
  check('one column alone shows its total', await x.locator('thead .pqv-cross-label').allTextContents().then((t) => t.join()), 'record_id,Number of rows')
  await pick('Rows', 'region')
  await pick('Columns', 'enrolled')

  // the same one is not opened twice; another is
  await goTo('Plank demo')
  await page.locator('.pqv-counts').getByLabel('Then by', { exact: true }).selectOption('enrolled')
  await settle()
  await page.locator('.pqv-counts-tools button', { hasText: 'Cross-table' }).click()
  await settle()
  check('asking for the same cross-table shows the open one', (await tabNames()).join('|'), 'Plank demo|region × enrolled')
  await x.locator('button', { hasText: 'Open as table' }).click()
  await step()
  check('Open as table: an ordinary tab with the same figures', await page.evaluate(() => {
    const p = document.querySelector('.pqv:not([hidden])').plank
    return [p.ds.n, p.state.cols.map((c) => c.name).join(), p.state.cols.at(-1).num[4]].join('|')
  }), `5|region,FALSE,TRUE,NA,Total|${expected.total}`)
  await page.locator('.pqv:not([hidden]) .pqv-tabclose').last().click()
  await settle()
  await goTo('region × enrolled')
  await page.locator('.pqv:not([hidden]) .pqv-tabclose').click()
  await settle()
  check('closing it goes back to the data', [await page.locator('.pqv-cross').count(), await page.evaluate(() => document.querySelector('.pqv').hidden)].join(), '0,false')
  await page.locator('.pqv-counts').getByLabel('Then by', { exact: true }).selectOption('')
  await page.locator('.pqv-counts-tools button').last().click()
  await settle()
}

// ---- calculated columns ------------------------------------------------------------
{
  const panel = page.locator('.pqv-calcpanel')
  const nameBox = panel.getByLabel('Column name', { exact: true })
  const formula = panel.getByLabel('Formula', { exact: true })
  const say = panel.locator('.pqv-mark-msg')
  const ask = () => page.waitForTimeout(350 * slow)
  const plank = (fn, arg) => page.evaluate(([f, a]) => (0, eval)(`(${f})`)(document.querySelector('.pqv').plank, a), [String(fn), arg])
  const type = async (name, text) => {
    if (name) await nameBox.fill(name)
    await formula.fill(text)
    await ask()
  }
  const add = async (name, text) => {
    await page.locator('.pqv-pcalc').click()
    await type(name, text)
    await panel.locator('.pqv-primary').click()
    await step()
  }
  // The column as R worked it out: missing values, their sum, and rows over a limit.
  const agrees = async (name, want, over) => {
    const got = await plank((pl, n) => {
      const c = pl.state.cols.find((x) => x.name === n)
      let sum = 0
      for (let i = 0; i < c.n; i++) if (!c.isNull[i]) sum += c.num[i]
      return { missing: c.nullCount, sum }
    }, name)
    await query(`${name} > ${over}`)
    await step()
    check(`${name} matches R: missing values, sum, rows over ${over}`, [got.missing, Math.abs(got.sum / want.sum - 1) < 1e-9, await count()].join(), [want.missing, true, want.over].join())
    await clear()
  }

  await page.locator('.pqv-pcalc').click()
  check('the panel starts with a name to type over', [await nameBox.inputValue(), await page.evaluate(() => getSelection().toString() || document.activeElement.value)].join(), 'calc,calc')
  check('nothing to add until there is a formula', await panel.locator('.pqv-primary').isDisabled(), true)
  await type('ratio', 'income / agee')
  check('a mistake is said plainly', [await say.textContent(), await panel.locator('.pqv-primary').isDisabled()].join('|'), "Unknown column 'agee' (at character 10)|true")
  await type('region', 'income / age')
  check('a name already taken is refused', await say.textContent(), "There is already a column called 'region'.")
  await type('ratio', 'income / age')
  check('the preview shows the columns it uses and the result', (await panel.locator('.pqv-calc-preview th').allTextContents()).join(), 'income,age,ratio')
  const first = await panel.locator('.pqv-calc-preview tbody tr').first().locator('td').allTextContents()
  check('and the first rows', Math.abs(first[0].replace(/,/g, '') / first[1] / first[2] - 1) < 1e-5, true)
  // closing the panel keeps what was typed
  await page.keyboard.press('Escape')
  await page.locator('.pqv-pcalc').click()
  check('a formula half written is still there', [await nameBox.inputValue(), await formula.inputValue()].join('|'), 'ratio|income / age')
  await formula.press('Enter')
  await step()
  check('Enter adds the column at the end of the table', await plank((pl) => pl.state.cols.at(-1).name), 'ratio')
  check('its header and its line in the list are marked fx', [await hcell('ratio').locator('.pqv-fx').textContent(), await page.locator('.pqv-pitem[data-name="ratio"] .pqv-fx').textContent(), await page.locator('.pqv-pitem[data-name="ratio"] .pqv-tag').textContent()].join(), 'fx,fx,dbl')
  check('the column count includes it', await page.locator('.pqv-toolbar .pqv-btn').first().textContent(), await plank((pl) => `Columns ${pl.state.cols.length}/${pl.picker.items.size}`))
  await agrees('ratio', expected.calc_ratio, 1000)
  await add('row_mean', 'MEAN(measure_01, measure_02, measure_03)')
  await agrees('row_mean', expected.calc_row_mean, 21)
  await add('row_max', 'MAX(measure_01, measure_02, measure_03)')
  await agrees('row_max', expected.calc_row_max, 32)
  await add('days', "visit_date - '2022-01-01'")
  await agrees('days', expected.calc_days, 500)
  await add('log_income', 'LOG(income)')
  await agrees('log_income', expected.calc_log, 11)

  // text and conditions: filter, count, sort
  await add('age_group', "IF(age >= 65, 'Older', 'Younger')")
  await hcell('age_group').locator('.pqv-levels').click()
  const older = page.locator('.pqv-pop-item', { hasText: 'Older' })
  check('its checklist counts match R', await older.locator('.pqv-pop-count').textContent(), expected.calc_group.Older.toLocaleString('en-US'))
  await page.locator('.pqv-pop-item', { hasText: 'Younger' }).click()
  await settle()
  check('filtering by it', await count(), expected.calc_group.Older)
  check('R code writes the formulas, and the filter on one of them', (await plank((pl) => pl.views.rCode())).split('\n').slice(-3).join('\n'), [
    `  calculated = c(ratio = "income / age", row_mean = "MEAN(measure_01, measure_02, measure_03)", row_max = "MAX(measure_01, measure_02, measure_03)", days = "visit_date - '2022-01-01'", log_income = "LOG(income)", age_group = "IF(age >= 65, 'Older', 'Younger')"),`,
    `  where = "age_group = 'Older'"`,
    ')',
  ].join('\n'))
  await page.keyboard.press('Escape')
  await clear()
  await page.keyboard.press('k')
  await settle()
  await csel('Count rows by').selectOption('age_group')
  await csel('Value column').selectOption('income')
  await settle()
  check('counted by it, the means match R', await page.locator('.pqv-counts tbody tr').evaluateAll((rows) => rows.map((r) => r.children[0].textContent).sort().join()), 'NA,Older,Younger')
  const means = await page.locator('.pqv-counts').innerText()
  check('mean income per group', [expected.calc_group_income.Older, expected.calc_group_income.Younger].every((v) => means.includes(v.toFixed(2)) || means.includes(String(v))), true)
  await csel('Value column').selectOption('')
  await csel('Count rows by').selectOption('region')
  await page.keyboard.press('Escape')
  await page.locator('.pqv-counts-tools button').last().click()
  await settle()

  // exports hold it like any other column
  await query("region = 'West' AND age = 40")
  await step()
  const csv = readFileSync(await (await exportAs('csv')).path(), 'utf8').trim().split(/\r?\n/)
  check('CSV has the new columns, and no row numbers for them', csv[0].replace(/"/g, ''), await plank((pl) => pl.state.cols.map((c) => c.name).join()))
  check('with their values', csv.slice(1).every((l) => l.endsWith(',Younger')), true)
  await clear()

  // renaming, a new formula, and undo
  const item = page.locator('.pqv-pitem[data-name="age_group"]')
  await item.locator('.pqv-pmain').click()
  await settle()
  check('its details give the formula', await item.locator('.pqv-calc-acts code').textContent(), "= IF(age >= 65, 'Older', 'Younger')")
  await item.locator('.pqv-calc-acts button', { hasText: 'Edit formula' }).click()
  check('editing starts from what it has', [await nameBox.inputValue(), await formula.inputValue()].join('|'), "age_group|IF(age >= 65, 'Older', 'Younger')")
  await type('retired', 'age >= 65')
  await panel.locator('.pqv-primary').click()
  await step()
  check('a new name and formula', await plank((pl) => { const c = pl.state.cols.at(-1); return [c.name, c.type].join() }), 'retired,boolean')
  await query('retired')
  await step()
  check('the WHERE query can use it', await count(), expected.calc_group.Older)
  await query('')
  await step()
  await page.evaluate(() => document.querySelector('.pqv').plank.undo())
  await step()
  await page.evaluate(() => document.querySelector('.pqv').plank.undo())
  await step()
  await page.evaluate(() => document.querySelector('.pqv').plank.undo())
  await step()
  check('undo goes back to the old formula', await plank((pl) => { const c = pl.state.cols.at(-1); return [c.name, c.type, pl.state.view.length].join() }), 'age_group,category,100000')

  await page.locator('.pqv-pcalc').click()
  await type('again', 'ratio * 2')
  await panel.getByLabel('Insert a column').selectOption('score')
  await ask()
  check('Insert a column writes its name', await formula.inputValue(), 'ratio * 2score')
  await type('again', 'score')
  await page.keyboard.press('Escape')

  // formulas that use other calculated columns
  const lineOf = (name) => page.locator(`.pqv-pitem[data-name="${name}"]`)
  const openLine = async (name) => {
    if (!(await lineOf(name).locator('.pqv-calc-acts').isVisible())) await lineOf(name).locator('.pqv-pmain').click()
    await settle()
  }
  const edits = async (name) => {
    await openLine(name)
    await lineOf(name).locator('.pqv-calc-acts button', { hasText: 'Edit formula' }).click()
  }
  const undo = async () => {
    await page.evaluate(() => document.querySelector('.pqv').plank.undo())
    await step()
  }
  // Queries typed along the way are steps of their own.
  const undoUntil = async (fn) => {
    for (let k = 0; k < 12 && !(await plank(fn)); k++) await undo()
  }
  const times = (k) => ({ missing: expected.calc_ratio.missing, sum: expected.calc_ratio.sum * k, over: expected.calc_ratio.over })
  await add('double', 'ratio * 2')
  await agrees('double', times(2), 2000)
  await add('four', 'double + ratio * 2')
  await agrees('four', times(4), 4000)
  await edits('ratio')
  check('Insert a column leaves out itself and what is worked out from it', await panel.locator('.pqv-input optgroup option').evaluateAll((os) => os.map((o) => o.value).join()), 'row_mean,row_max,days,log_income,age_group')
  await type('', 'four / 2')
  check('a formula cannot go round in a circle', [await say.textContent(), await panel.locator('.pqv-primary').isDisabled()].join('|'), "'ratio' cannot use 'four', which is worked out from 'ratio'|true")
  await type('', 'ratio + 1')
  check('or use itself', await say.textContent(), "'ratio' cannot use itself")
  await type('', 'income / age * 10')
  await panel.locator('.pqv-primary').click()
  await step()
  await agrees('four', times(40), 40000)
  await undoUntil((pl) => pl.calculated().find((c) => c.name === 'ratio').text === 'income / age')
  await agrees('four', times(4), 4000)
  await edits('ratio')
  await type('per year', 'income / age')
  await panel.locator('.pqv-primary').click()
  await step()
  check('formulas follow a new name', await plank((pl) => pl.calculated().slice(-3).map((c) => c.name + ' = ' + c.text).sort().join('; ')), 'double = "per year" * 2; four = double + "per year" * 2; per year = income / age')
  await agrees('four', times(4), 4000)
  await undoUntil((pl) => pl.calculated().some((c) => c.name === 'ratio'))

  // deleting one that others need
  await openLine('ratio')
  await lineOf('ratio').locator('.pqv-calc-acts button', { hasText: 'Delete' }).click()
  check('deleting a column others need asks first', await lineOf('ratio').locator('.pqv-mark-confirm span').innerText(), "'double' and 'four' need it and will stop working. ")
  await lineOf('ratio').locator('.pqv-mark-confirm button', { hasText: 'Keep' }).click()
  check('Keep keeps it', await plank((pl) => pl.picker.items.has('ratio')), true)
  await lineOf('ratio').locator('.pqv-calc-acts button', { hasText: 'Delete' }).click()
  await lineOf('ratio').locator('.pqv-mark-confirm button', { hasText: 'Delete anyway' }).click()
  await step()
  check('then they say what is wrong', [await hcell('double').locator('.pqv-hname').getAttribute('title'), await hcell('four').locator('.pqv-hname').getAttribute('title')].map((t) => t.split('\n')[0]).join('; '),
    "double: its formula does not work (Unknown column 'ratio'); four: its formula does not work (Unknown column 'ratio')")
  await undo()
  check('undo brings all of them back', await plank((pl) => ['ratio', 'double', 'four'].map((n) => pl.state.cols.find((c) => c.name === n)).every((c) => c && !c.error)), true)
  await agrees('four', times(4), 4000)

  // formulas that use marks
  const west = await plank((pl) => pl.state.cols.find((c) => c.name === 'region').counts[pl.state.cols.find((c) => c.name === 'region').levels.indexOf('West')])
  const mark = async (name, value, isNew) => {
    await markBtn.click()
    if (isNew) await page.locator('.pqv-markpanel input[aria-label="New column name"]').fill(name)
    await page.locator('.pqv-markpanel input[aria-label="Value to mark"]').fill(value)
    await page.locator('.pqv-markpanel .pqv-btn', { hasText: 'filtered rows' }).first().click()
    await settle()
    const said = await page.locator('.pqv-markpanel .pqv-mark-msg').innerText()
    await page.keyboard.press('Escape')
    await settle()
    return said
  }
  await query("region = 'West'")
  await mark('weight', '3', true)
  await clear()
  await add('weighted', 'weight * 10')
  const tally = (name) => plank((pl, n) => { const c = pl.state.cols.find((x) => x.name === n); let sum = 0; for (let i = 0; i < c.n; i++) if (!c.isNull[i]) sum += c.num[i]; return [c.nullCount, sum].join() }, name)
  check('marks that are numbers count as numbers', await tally('weighted'), [expected.total - west, west * 30].join())
  await add('kind', "IF(weight IS NULL, 'none', IF(weight = 3, 'three', 'more'))")
  await hcell('kind').locator('.pqv-levels').click()
  await page.locator('.pqv-pop-item', { hasText: 'none' }).click()
  await page.keyboard.press('Escape')
  await settle()
  check('filtered by a column worked out from marks', await count(), west)
  check('R code leaves out marks and what needs them, and says so', await plank((pl) => {
    const code = pl.views.rCode()
    return code.split('\n').filter((l) => l.startsWith('#')).concat(/weight|kind/.test(code.slice(code.indexOf('plank_view('))), /four = "double \+ ratio \* 2"/.test(code)).join('; ')
  }), '# Left out, because only this browser has them: weight; # Left out, because they are worked out from marks: weighted, kind; # Left out with them: the filter on kind; false; true')
  await query("region = 'West' AND state = 'Alabama'")
  const some = await count()
  await mark('weight', '5')
  check('new marks work the formula out again, and the filter still holds', [await count(), await tally('weighted')].join(), [0, expected.total - west, west * 30 + some * 20].join())
  await query('')
  check('  without the query', await count(), west - some)
  await clear()
  await query('weighted = 50')
  check('WHERE follows too', await count(), some)
  await query('')
  await step()
  await markBtn.click()
  await page.locator('.pqv-markpanel select[aria-label="Marker column"]').selectOption('weight')
  await page.locator('.pqv-markpanel .pqv-link', { hasText: 'Delete column' }).click()
  check('deleting marks that formulas need says so', await page.locator('.pqv-markpanel .pqv-mark-confirm span').innerText(), "Delete 'weight' and its marks? 'weighted' and 'kind' need it and will stop working. ")
  await page.keyboard.press('Escape')

  // kept for the next visit
  const kept = ['age_group chr', 'days int', 'double dbl', 'four dbl', 'kind chr', 'log_income dbl', 'ratio dbl', 'row_max dbl', 'row_mean dbl', 'weighted int']
  const storageOk = await page.evaluate(() => { try { localStorage.setItem('plank.t', '1'); localStorage.removeItem('plank.t'); return true } catch { return false } })
  await page.waitForTimeout(600 * slow)
  if (storageOk) {
    check('formulas are saved, not values', await page.evaluate(() => {
      const key = Object.keys(localStorage).find((k) => k.startsWith('plank.calc.'))
      return JSON.parse(localStorage.getItem(key)).cols.map((c) => c.name + ' ' + c.tag).sort().join()
    }), kept.join())
    await page.reload()
    await page.waitForFunction((n) => document.querySelector('.pqv')?.plank?.state?.cols.filter((c) => c.calculated).length === n, kept.length)
    await settle()
    check('after a reload, formulas that use others and marks still work', [await plank((pl) => pl.state.cols.filter((c) => c.calculated && c.error).length), await tally('weighted')].join(), [0, expected.total - west, west * 30 + some * 20].join())
    await agrees('four', times(4), 4000)
  }
  await markBtn.click()
  await page.locator('.pqv-markpanel select[aria-label="Marker column"]').selectOption('weight')
  await page.locator('.pqv-markpanel .pqv-link', { hasText: 'Delete column' }).click()
  await page.locator('.pqv-markpanel .pqv-mark-confirm .pqv-link', { hasText: 'Delete' }).click()
  await settle()
  await page.keyboard.press('Escape')
  // deleting, from the details and through undo
  for (const name of ['weighted', 'kind', 'row_mean', 'row_max', 'days', 'log_income', 'age_group', 'four', 'double', 'ratio']) {
    const it = page.locator(`.pqv-pitem[data-name="${name}"]`)
    if (!(await it.locator('.pqv-calc-acts').isVisible())) await it.locator('.pqv-pmain').click()
    await it.locator('.pqv-calc-acts button', { hasText: 'Delete' }).click()
    await settle()
  }
  await step()
  check('deleted', await plank((pl) => [pl.calculated().length, pl.picker.items.has('ratio')].join()), '0,false')
  await undoBtn.click()
  await step()
  check('undo brings them back', await plank((pl) => pl.calculated().some((c) => c.name === 'ratio') && pl.state.cols.some((c) => c.name === 'ratio' && c.nullCount > 0)), true)
  await plank((pl) => pl.redo())
  await step()
  check('redo deletes again', await plank((pl) => pl.picker.items.has('ratio')), false)
  await page.waitForTimeout(600 * slow)
  if (storageOk) check('and nothing stays saved', await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('plank.calc.')).length), 0)
  // the palette, with the list closed
  await page.locator('.pqv-pcalc').click()
  await type('again', 'score')
  await page.keyboard.press('Escape')
  const palette = page.locator('.pqv-palette input')
  await page.locator('.pqv-scroller').focus()
  await page.keyboard.press('ControlOrMeta+k')
  await palette.fill('calculated')
  await page.keyboard.press('Enter')
  await settle()
  check('the palette opens the panel, with what was typed before', [await panel.isVisible(), await formula.inputValue()].join(), 'true,score')
  await type('calc', '')
  await page.keyboard.press('Escape')
}

// ---- views ----------------------------------------------------------------------
const viewsBtn = page.locator('.pqv-toolbar .pqv-viewsbtn')
const vpanel = page.locator('.pqv-viewspanel')
const openViews = async () => {
  if (!(await vpanel.isVisible())) await viewsBtn.click()
}
const applyView = async (name) => {
  await openViews()
  await vpanel.locator('.pqv-view-apply').filter({ has: page.locator('.pqv-view-name', { hasText: new RegExp(`^${name}$`) }) }).click()
  await settle()
  await step()
}
await openViews()
check('views from R are listed', (await vpanel.locator('.pqv-view-name').allInnerTexts()).join('|'), 'Older West|Region by enrolment|Income for age|Older incomes')
await applyView('Older West')
check('R view: rows', await count(), expected.view_older_west)
check('R view: columns', (await headNames()).join('|'), 'record_id|state|region|age|income|enrolled')
check('R view: sorted by income, largest first', (await firstRow())[1], expected.view_older_west_first)
check('R view: WHERE shown', await page.locator('.pqv-query-input').inputValue(), "age >= 65 AND region = 'West'")
check('Views button names the current view', await viewsBtn.innerText(), 'View: Older West')
await hcell('age').locator('input').nth(0).fill('70')
await settle()
await step()
check('changing a filter leaves the view', await viewsBtn.innerText(), 'Views')
const c70 = await count()
await openViews()
await vpanel.locator('input[aria-label="View name"]').fill('Seventy')
await vpanel.locator('.pqv-btn', { hasText: 'Save' }).click()
check('view saved', await vpanel.locator('.pqv-mark-msg').innerText(), "Saved 'Seventy'.")
check('saved view listed', (await vpanel.locator('.pqv-view-name').allInnerTexts()).join('|'), 'Older West|Region by enrolment|Income for age|Older incomes|Seventy')
check('saved view is current', await vpanel.locator('.pqv-view-on .pqv-view-name').innerText(), 'Seventy')
const rCode = await page.evaluate(() => document.querySelector('.pqv').plank.views.rCode())
check('R code for the view', rCode, [
  '"Seventy" = plank_view(',
  '  columns = c("record_id", "state", "region", "age", "income", "enrolled"),',
  '  where = "age >= 70 AND (age >= 65 AND region = \'West\')",',
  '  sort = "-income"',
  ')',
].join('\n'))
await page.keyboard.press('Escape')
await applyView('Region by enrolment')
check('view with counts: all rows', await count(), expected.total)
check('view with counts: default columns', (await headNames()).length, 10)
await cwait()
check('view with counts opens the panel', await cpanel.isVisible(), true)
check('view with counts: two columns', (await crows()).length, 12)
check('view with counts is current', await viewsBtn.innerText(), 'View: Region by enrolment')
await cpanel.locator('.pqv-btn[aria-label="Close the Counts panel"]').click()
check('the Counts panel closes', await cpanel.isVisible(), false)
// The label follows 300 ms after the last change, later on a busy machine.
const closedAt = Date.now()
await page.waitForFunction(() => document.querySelector('.pqv-viewsbtn').textContent === 'Views', null, { timeout: 5000 }).catch(() => {})
console.log('   view label ms:', Date.now() - closedAt)
check('closing its counts leaves the view', await viewsBtn.innerText(), 'Views')
await applyView('Seventy')
check('saved view restores rows', await count(), c70)
check('saved view restores the column filter', await hcell('age').locator('input').nth(0).inputValue(), '70')
await undoBtn.click()
await settle()
check('undo goes back to the previous view', await count(), expected.total)
await step()
await redoBtn.click()
await settle()
check('redo returns to the saved view', await count(), c70)
if (markStorage) {
  await page.reload()
  await ready(page)
  await openViews()
  check('saved view kept after reload', (await vpanel.locator('.pqv-view-name').allInnerTexts()).includes('Seventy'), true)
  await applyView('Seventy')
  check('saved view works after reload', await count(), c70)
  check('restored filter after reload', await hcell('age').locator('input').nth(0).inputValue(), '70')
} else {
  console.log('SKIP  view persistence (storage unavailable for file:// pages in this browser)')
}
await openViews()
const myView = vpanel.locator('.pqv-view').filter({ has: page.locator('.pqv-view-name', { hasText: /^Seventy$/ }) })
await myView.locator('.pqv-link', { hasText: 'Rename' }).click()
await vpanel.locator('input[aria-label="New name for Seventy"]').fill('Over seventy')
await vpanel.locator('input[aria-label="New name for Seventy"]').press('Enter')
check('view renamed', (await vpanel.locator('.pqv-view-name').allInnerTexts()).join('|'), 'Older West|Region by enrolment|Income for age|Older incomes|Over seventy')
const renamed = vpanel.locator('.pqv-view').filter({ has: page.locator('.pqv-view-name', { hasText: /^Over seventy$/ }) })
await renamed.locator('.pqv-link', { hasText: 'Delete' }).click()
await renamed.locator('.pqv-link.pqv-danger', { hasText: 'Delete' }).click()
check('view deleted', (await vpanel.locator('.pqv-view-name').allInnerTexts()).join('|'), 'Older West|Region by enrolment|Income for age|Older incomes')
await page.keyboard.press('Escape')
if (await cpanel.isVisible()) await cpanel.locator('.pqv-btn[aria-label="Close the Counts panel"]').click()

// a view that brings a calculated column
{
  const formulas = () => page.evaluate(() => document.querySelector('.pqv').plank.calculated().map((c) => `${c.name} = ${c.text}`).join('; '))
  const perYear = page.locator('.pqv-pitem[data-name="per_year"]')
  check('its column is not there until the view is used', await perYear.count(), 0)
  await applyView('Income for age')
  check('the view brings its calculated column', [(await headNames()).join('|'), await formulas()].join('; '), 'record_id|state|age|income|per_year; per_year = income / age')
  check('its rows and their order match R', [await count(), (await firstRow())[1]].join(), [expected.view_per_year, expected.view_per_year_first].join())
  check('and it is the current view', await viewsBtn.innerText(), 'View: Income for age')
  check('R code writes the formula', await page.evaluate(() => document.querySelector('.pqv').plank.views.rCode()), [
    '"Income for age" = plank_view(',
    '  columns = c("record_id", "state", "age", "income", "per_year"),',
    '  calculated = c(per_year = "income / age"),',
    '  where = "(per_year > 1000)",',
    '  sort = "-per_year"',
    ')',
  ].join('\n'))
  // the reader changes the formula, then opens the view again
  if (!(await perYear.locator('.pqv-calc-acts').isVisible())) await perYear.locator('.pqv-pmain').click()
  await settle()
  await perYear.locator('.pqv-calc-acts button', { hasText: 'Edit formula' }).click()
  await page.locator('.pqv-calcpanel').getByLabel('Formula', { exact: true }).fill('income / age / 12')
  await page.waitForTimeout(350 * slow)
  await page.locator('.pqv-calcpanel .pqv-primary').click()
  await step()
  check('another formula leaves the view', await viewsBtn.innerText(), 'Views')
  await openViews()
  await vpanel.locator('input[aria-label="View name"]').fill('By month')
  await vpanel.locator('.pqv-btn', { hasText: 'Save' }).click()
  await applyView('Income for age')
  check('opening it again puts its formula back, and says so', [await formulas(), await count(), await page.locator('.pqv-selinfo').innerText()].join('; '),
    `per_year = income / age; ${expected.view_per_year}; 'per_year' now has the formula of this view. Undo brings yours back.`)
  await undoBtn.click()
  await step()
  check('undo brings the reader\'s back', await formulas(), 'per_year = income / age / 12')
  // a saved view brings back a column that was deleted
  await query('')
  if (!(await perYear.locator('.pqv-calc-acts').isVisible())) await perYear.locator('.pqv-pmain').click()
  await settle()
  await perYear.locator('.pqv-calc-acts button', { hasText: 'Delete' }).click()
  await step()
  check('deleted', await perYear.count(), 0)
  await applyView('By month')
  check('a saved view brings its column back', [await formulas(), (await headNames()).at(-1), await viewsBtn.innerText()].join('; '), 'per_year = income / age / 12; per_year; View: By month')
  await query('')
  if (!(await perYear.locator('.pqv-calc-acts').isVisible())) await perYear.locator('.pqv-pmain').click()
  await settle()
  await perYear.locator('.pqv-calc-acts button', { hasText: 'Delete' }).click()
  await step()
  await deleteView('By month')
}

// a view that opens a cross-table
{
  const x = page.locator('.pqv-cross:not([hidden])')
  const tabNames = () => page.locator('.pqv:not([hidden]) .pqv-tab').allTextContents()
  const goTo = async (name) => {
    await page.locator('.pqv:not([hidden]) .pqv-tab', { hasText: name }).click()
    await settle()
  }
  const rowNames = () => x.locator('tbody th').allTextContents()
  // The buttons of the data tab, which is hidden while a cross-table is open.
  const label = () => page.locator('.pqv-viewsbtn').first().textContent()
  const rCode = () => page.evaluate(() => document.querySelector('.pqv').plank.views.rCode())
  await applyView('Older incomes')
  check('the view opens its cross-table', [(await tabNames()).join('|'), await x.locator('.pqv-title').textContent()].join('; '), 'Plank demo|region × enrolled; Mean income: region × enrolled')
  check('in the order it asks for, over its rows, as in R', JSON.stringify([await rowNames(), (await x.locator('tbody td.pqv-cross-total').allTextContents()).map((t) => +t.replace(/,/g, ''))]),
    JSON.stringify([expected.view_cross.order, expected.view_cross.totals]))
  check('the view is current while it is open', await label(), 'View: Older incomes')
  await goTo('Plank demo')
  check('the data tab has its filter', await count(), expected.view_cross.rows)
  check('R code includes the cross-table', (await rCode()).split('\n').slice(-3).join('\n'),
    '  where = "(age >= 65)",\n  cross_table = list(rows = "region", columns = "enrolled", show = "mean", value = "income", sort = "-total")\n)')
  await openViews()
  const withCross = vpanel.getByLabel('With the cross-table')
  check('Views offers the open cross-table, or none', (await withCross.locator('option').allTextContents()).join('|'), 'region × enrolled|(none)')
  await page.keyboard.press('Escape')

  // change it, and save it from its own tab
  await goTo('region × enrolled')
  await x.getByLabel('Show', { exact: true }).selectOption('row')
  await settle()
  check('another figure leaves the view', await label(), 'Views')
  await x.getByLabel('Columns', { exact: true }).selectOption('visit_date')
  await x.getByLabel('Group the columns by').selectOption('year')
  await settle()
  await x.locator('.pqv-cross-sort', { hasText: '2023' }).click()
  await x.locator('button', { hasText: 'Totals' }).click()
  await settle()
  const before = JSON.stringify([await x.locator('.pqv-title').textContent(), await rowNames()])
  await x.locator('button', { hasText: 'Save view' }).click()
  check('Save view offers a name', await vpanel.locator('input[aria-label="View name"]').inputValue(), 'region × visit_date')
  await vpanel.locator('input[aria-label="View name"]').press('Enter')
  await settle()
  check('and comes back to the cross-table', [(await tabNames()).at(-1), await x.locator('.pqv-toast').textContent()].join('; '), "region × visit_date; Saved 'region × visit_date' under Views, with this cross-table.")
  check('the saved view is current', await label(), 'View: region × visit_date')
  check('R code writes the whole setup', (await rCode()).split('\n').at(-2),
    `  cross_table = list(rows = "region", columns = "visit_date", columns_by = "year", show = "row", totals = FALSE, sort = "-2023")`)

  // switching views uses the same tab; a closed one comes back
  await goTo('Plank demo')
  await applyView('Older incomes')
  check('another view uses the same tab', (await tabNames()).join('|'), 'Plank demo|region × enrolled')
  await page.locator('.pqv:not([hidden]) .pqv-tabclose').click()
  await settle()
  check('closing its cross-table leaves the view', await label(), 'Views')
  if (markStorage) {
    await page.reload()
    await ready(page)
    await settle()
  }
  await applyView('region × visit_date')
  check('a saved view brings its cross-table back as it was', JSON.stringify([await x.locator('.pqv-title').textContent(), await rowNames()]), before)
  check('totals and all', [await x.locator('.pqv-cross-total').count(), await x.locator('th[aria-sort]').textContent(), await label()].join('; '), '0; 2023▼; View: region × visit_date')

  // saved without it
  await goTo('Plank demo')
  await openViews()
  await withCross.selectOption('')
  await vpanel.locator('input[aria-label="View name"]').fill('Only rows')
  await vpanel.locator('input[aria-label="View name"]').press('Enter')
  check('a view can leave it out', (await vpanel.locator('.pqv-view').filter({ hasText: 'Only rows' }).locator('.pqv-view-desc').textContent()).includes('cross-table'), false)
  await page.keyboard.press('Escape')
  await page.locator('.pqv:not([hidden]) .pqv-tabclose').click()
  await settle()
  await deleteView('Only rows')
  await deleteView('region × visit_date')
  await query('')
}
await applyView('Older West')
await page.locator('.pqv-query-input').fill('')
await page.locator('.pqv-query-input').press('Enter')
await clear()
const defaultCols = ['record_id', 'state', 'region', 'age', 'income', 'score', 'enrolled', 'visit_date', 'updated_at', 'comment']
await page.evaluate(async (cols) => {
  const p = document.querySelector('.pqv').plank
  p.picker.setSelected(cols)
  p.picker.emit()
}, defaultCols)
await settle()

// ---- row panel -------------------------------------------------------------------
const dpanel = page.locator('.pqv-detail')
const dvalue = (name) => dpanel.locator('.pqv-detail-item').filter({ has: page.locator('.pqv-detail-cname', { hasText: new RegExp(`^${name}$`) }) }).locator('.pqv-detail-value').innerText()
const rowNum = (k) => page.locator('.pqv-pinrows .pqv-row').nth(k).locator('.pqv-rownum')
await page.evaluate(async () => {
  const p = document.querySelector('.pqv').plank
  p.state.sort = []
  p.grid.setSort([])
  await p.runQuery()
  p.grid.scroller.scrollTop = 0
  p.grid.scroller.scrollLeft = 0
  p.grid.render()
})
check('row panel closed at first', await dpanel.isVisible(), false)
await rowNum(0).click()
await settle()
check('clicking a row number opens the row panel', await dpanel.isVisible(), true)
check('row panel title', await dpanel.locator('.pqv-detail-title').innerText(), 'Row 1')
check('row panel place in the rows', await dpanel.locator('.pqv-detail-where').innerText(), '1 of 100,000 shown')
check('row panel value', await dvalue('record_id'), 'R000001')
await page.waitForTimeout(400)
check('row panel reads columns not in the table', /^\d/.test(await dvalue('measure_01')), true)
check('row panel: every column listed', await dpanel.locator('.pqv-detail-item').count(), 30)
check('the row is highlighted in the table', await page.locator('.pqv-pinrows .pqv-row.pqv-current .pqv-rownum').innerText(), '1')
await dpanel.locator('button[aria-label="Next row"]').click()
check('next row', await dpanel.locator('.pqv-detail-title').innerText(), 'Row 2')
await page.keyboard.press('ArrowDown')
check('down key steps to the next row', await dpanel.locator('.pqv-detail-title').innerText(), 'Row 3')
await page.keyboard.press('ArrowUp')
check('up key steps back', await dvalue('record_id'), 'R000002')
await dpanel.locator('input[aria-label="Find column in this row"]').fill('measure')
check('find a column in the row panel', await dpanel.locator('.pqv-detail-item:visible').count(), 10)
await dpanel.locator('input[aria-label="Find column in this row"]').fill('')
const fullIncome = await page.evaluate(() => {
  const p = document.querySelector('.pqv').plank
  return String(p.ds.peek('score').num[1])
})
check('row panel shows full precision', await dvalue('score'), fullIncome)
if (engine === 'chromium') {
  await dpanel.locator('.pqv-btn', { hasText: 'Copy' }).click()
  await page.waitForTimeout(300)
  const clip = await page.evaluate(() => navigator.clipboard.readText().catch(() => ''))
  check('row copied as name and value lines', clip.split(/\r?\n/)[0], 'record_id\tR000002')
  check('row copy has every column', clip.trimEnd().split(/\r?\n/).length, 30)
}
await query("region = 'West'")
check('row panel: row filtered out', await dpanel.locator('.pqv-detail-where').innerText(), 'Not in the filtered rows')
check('row panel: no next row outside the filter', await dpanel.locator('button[aria-label="Next row"]').isDisabled(), true)
await page.locator('.pqv-rows .pqv-row').first().locator('.pqv-cell').first().click()
await settle()
check('while open, clicking a row shows it', await dvalue('region'), 'West')
check('row panel follows the filtered rows', await dpanel.locator('.pqv-detail-where').innerText(), `1 of ${expected.region_exact_west.toLocaleString('en-US')} shown`)
await page.keyboard.press('Escape')
check('Escape closes the row panel', await dpanel.isVisible(), false)
await settle()
check('no row highlighted after closing', await page.locator('.pqv-row.pqv-current').count(), 0)
await rowNum(0).click()
await rowNum(0).click()
check('clicking the same row number again closes it', await dpanel.isVisible(), false)
await clear()

// ---- pinned columns ----------------------------------------------------------------
const pinBtn = (name) => hcell(name).locator('.pqv-pinbtn')
const sortBy = async (name) => {
  await hcell(name).locator('.pqv-hname').click()
  await settle()
}
const pinOrder = await headNames()
await hcell('income').hover()
await pinBtn('income').click()
await settle()
let order2 = await headNames()
check('pinning moves the column to the left', order2[0], 'income')
check('pinned column marked', await hcell('income').evaluate((e) => e.classList.contains('pqv-hpin')), true)
await hcell('comment').hover()
await pinBtn('comment').click()
await settle()
order2 = await headNames()
check('second pinned column follows the first', order2.slice(0, 2).join('|'), 'income|comment')
check('picker follows the table order', (await pickNames('.pqv-psel')).slice(0, 2).join('|'), 'income|comment')
const pinX = await hcell('comment').evaluate((e) => e.getBoundingClientRect().left)
await page.evaluate(() => { const g = document.querySelector('.pqv').plank.grid; g.scroller.scrollLeft = 600; g.render() })
await settle()
check('pinned header stays put when scrolling sideways', Math.abs(await hcell('comment').evaluate((e) => e.getBoundingClientRect().left) - pinX) < 1, true)
const pinCellX = await page.locator('.pqv-pinrows .pqv-row').first().locator('.pqv-cell').nth(2).evaluate((e) => e.getBoundingClientRect().left)
check('pinned cells stay under their header', Math.abs(pinCellX - pinX) < 1, true)
check('pinned layer shows the right values', await page.locator('.pqv-pinrows .pqv-row').first().locator('.pqv-cell').nth(0).innerText(), '1')
check('scrolled columns are drawn too', await page.locator('.pqv-rows:not(.pqv-pinrows) .pqv-row').first().locator('.pqv-cell').count() > 0, true)
await page.evaluate(() => { const g = document.querySelector('.pqv').plank.grid; g.scroller.scrollLeft = 0; g.render() })
await sortBy('income')
check('sorting a pinned column', (await firstRow())[1], String(+(await page.evaluate(() => Math.min(...document.querySelector('.pqv').plank.ds.peek('income').num.filter((v) => v === v)))).toPrecision(7)))
await sortBy('income')
await sortBy('income')
await step()
await hcell('income').hover()
await pinBtn('income').click()
await settle()
order2 = await headNames()
check('unpinned column goes after the pinned ones', order2.slice(0, 2).join('|'), 'comment|income')
await step()
await undoBtn.click()
await settle()
check('undo pins it again', (await headNames()).slice(0, 2).join('|'), 'income|comment')
check('undo restores the pin marks', await hcell('income').evaluate((e) => e.classList.contains('pqv-hpin')), true)
check('R code includes pinned columns', /pin = c\("income", "comment"\)/.test(await page.evaluate(() => document.querySelector('.pqv').plank.views.rCode())), true)
await page.evaluate(() => { const p = document.querySelector('.pqv').plank; p.togglePin('income'); p.togglePin('comment') })
await settle()
await page.evaluate(async (cols) => {
  const p = document.querySelector('.pqv').plank
  p.picker.setSelected(cols)
  p.picker.emit()
}, pinOrder)
await settle()
check('no pinned columns left', await page.locator('.pqv-hcell.pqv-hpin[data-name]').count(), 0)

// ---- number formats ------------------------------------------------------------
await page.evaluate(() => { const g = document.querySelector('.pqv').plank.grid; g.scroller.scrollTop = 0; g.scroller.scrollLeft = 0; g.render() })
const incomeIdx = (await headNames()).indexOf('income') + 1
const incomeBefore = (await firstRow())[incomeIdx]
await step() // the column changes above are their own undo step
await hcell('income').locator('.pqv-opt').click()
await page.locator('.pqv-opts select[aria-label="income decimals"]').selectOption('2')
await page.locator('.pqv-opt-format input[type=checkbox]').check()
check('format options stay open while changing', await page.locator('.pqv-opts').isVisible(), true)
await page.keyboard.press('Escape')
await step() // and the format is its own step
const incomeRaw = await page.evaluate(() => { const p = document.querySelector('.pqv').plank; return p.ds.peek('income').num[p.state.view[0]] })
const want = incomeRaw.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
check('income shown with 2 decimals and separators', (await firstRow())[incomeIdx], want)
check('format leaves filters alone', await count(), expected.total)
await hcell('income').locator('input').nth(0).fill('100000')
await settle()
check('filters still use plain numbers', await count(), expected.total - expected.income_under_100k - expected.income_na)
await clear()
await step()
// Undo until the format is gone: how many steps that takes depends on whether
// the format and the filter were recorded together (timing).
let undos = 0
for (; undos < 4 && await page.evaluate(() => document.querySelector('.pqv').plank.state.formats.has('income')); undos++) {
  await undoBtn.click()
  await settle()
}
check('undo removes the format', (await firstRow())[incomeIdx], incomeBefore)
for (let k = 0; k < undos; k++) {
  await redoBtn.click()
  await settle()
}
check('redo brings it back', (await firstRow())[incomeIdx], want)
await clear()

// ---- Shiny inputs -------------------------------------------------------------------
const shinyIn = await page.evaluate(async () => {
  const sent = {}
  window.Shiny = { setInputValue: (k, v) => { sent[k] = v } }
  const shell = document.querySelector('.pqv-shell')
  const oldId = shell.id
  shell.id = 'tbl'
  const p = document.querySelector('.pqv').plank
  await p.runQuery()
  p.openDetail(4)
  await new Promise((r) => setTimeout(r, 500))
  const out = { rows: sent.tbl_rows.length, first: sent.tbl_rows[0], state: sent.tbl_state, row: sent.tbl_row }
  p.closeDetail()
  out.closed = sent.tbl_row
  delete window.Shiny
  shell.id = oldId
  return out
})
check('Shiny: filtered row numbers', shinyIn.rows, expected.total)
check('Shiny: row numbers count from 1', shinyIn.first, 1)
check('Shiny: state', [shinyIn.state.rows_shown, shinyIn.state.rows_total, shinyIn.state.columns.length].join(), `${expected.total},${expected.total},10`)
check('Shiny: open row', shinyIn.row, 5)
check('Shiny: closed row', shinyIn.closed, null)

// ---- theme and font choices persist across reloads ------------------------
await pickLook('Theme', 'dark')
check('theme switched to dark', await pqv.getAttribute('data-theme'), 'dark')
const bodyBg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor)
check('page background follows the theme', bodyBg !== 'rgb(255, 255, 255)' && bodyBg !== 'rgba(0, 0, 0, 0)', true)
const monoFont = await page.locator('.pqv-cell').first().evaluate((e) => getComputedStyle(e).fontFamily)
check('mono font in use', /mono|Menlo|Consolas/i.test(monoFont), true)
await pickLook('Font', 'sans')
await settle()
const cellFont = await page.locator('.pqv-cell').first().evaluate((e) => getComputedStyle(e).fontFamily)
check('Sans font turns monospace off', /mono|Menlo|Consolas/i.test(cellFont), false)
if (shots) await page.screenshot({ path: `${shots}/${engine}-04-dark-sans.png` })
await page.keyboard.press('Escape')
await page.reload()
await ready(page)
const storage = await page.evaluate(() => { try { localStorage.setItem('plank.t', '1'); return true } catch { return false } })
if (storage) {
  check('theme remembered after reload', await pqv.getAttribute('data-theme'), 'dark')
  check('font choice remembered after reload', await pqv.evaluate((e) => e.classList.contains('pqv-mono')), false)
} else {
  console.log('SKIP  preference persistence (storage unavailable for file:// pages in this browser)')
}
await pickLook('Theme', 'auto')
await pickLook('Font', 'mono')
await page.keyboard.press('Escape')

// query bar can be hidden with the WHERE switch, and stays as it was left
await toggleBtn('WHERE').click()
check('query bar hidden', await page.locator('.pqv-querybar').isVisible(), false)
if (storage) {
  await page.reload()
  await ready(page)
  check('a closed WHERE bar stays closed after reload', await page.locator('.pqv-querybar').isVisible(), false)
}
await toggleBtn('WHERE').click()
if (storage) {
  await page.reload()
  await ready(page)
  check('an open WHERE bar stays open after reload', await page.locator('.pqv-querybar').isVisible(), true)
}

// ---- scrolling ----------------------------------------------------------
const scroll = await page.evaluate(() => {
  const g = document.querySelector('.pqv').plank.grid
  const max = g.scroller.scrollHeight - g.scroller.clientHeight
  const times = []
  for (let k = 0; k < 200; k++) {
    g.scroller.scrollTop = Math.random() * max
    const t = performance.now()
    g.render()
    times.push(performance.now() - t)
  }
  times.sort((a, b) => a - b)
  g.scroller.scrollTop = max
  g.render()
  const lastRow = g.pinEl.lastChild.firstChild.textContent
  g.scroller.scrollTop = 0
  return { median: +times[100].toFixed(2), p95: +times[190].toFixed(2), lastRow }
})
console.log('render per scroll frame (ms):', JSON.stringify(scroll))
check('scrolling reaches the last row', scroll.lastRow, '100000')

// ---- sort and counts given in R ----------------------------------------------
const remount = await page.evaluate(async () => {
  const el = document.querySelector('.pqv-shell')
  const x = JSON.parse(document.querySelector('script[type="application/json"][data-for]').textContent).x
  const api = window.Plank.mount(el, { ...x, sort: [{ name: 'income', dir: 'desc' }], counts: ['region'], pin: ['comment'] })
  await api.ready
  await new Promise((resolve) => setTimeout(resolve, 500))
  return {
    open: !el.querySelector('.pqv-counts').hidden,
    groups: api.counts.result ? api.counts.result.groups.length : null,
    sort: api.state.sort.map((s) => s.name + ' ' + s.dir).join(),
    pinned: api.state.pinned.join(),
    first: api.state.cols[0].name,
  }
})
check('sort from R applied at start', remount.sort, 'income desc')
check('pin from R applied at start', remount.pinned + ' ' + remount.first, 'comment comment')
check('counts from R open the panel', remount.open, true)
check('counts from R: one row per region', remount.groups, 4)
check('first row is the largest income', (await firstRow())[6], String(+expected.top_income.toPrecision(7)))

// ---- narrow screen --------------------------------------------------------
const narrow = await browser.newContext({ viewport: { width: 420, height: 800 } })
const npage = await narrow.newPage()
await npage.goto(url)
await ready(npage)
if (shots) await npage.screenshot({ path: `${shots}/${engine}-05-narrow.png` })
check('no page-level horizontal scroll at 420px', await npage.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true)

// ---- top band, toolbar order and the Appearance window ------------------------
await page.reload()
await ready(page)
const box = (loc) => loc.boundingBox()
{
  const searchBox = await box(page.locator('.pqv-toolbar .pqv-search'))
  const colsBox = await box(page.locator('.pqv-toolbar > .pqv-btn').first())
  const whereBox = await box(toggleBtn('WHERE'))
  const fullBox = await box(toggleBtn('See Query'))
  check('toolbar: Columns starts the toolbar', /^Columns/.test(await page.locator('.pqv-toolbar > .pqv-btn').first().innerText()), true)
  check('toolbar: Columns, WHERE, See Query left of the search box',
    colsBox.x + colsBox.width <= whereBox.x && whereBox.x + whereBox.width <= fullBox.x && fullBox.x + fullBox.width <= searchBox.x, true)
  const rights = await page.locator('.pqv-toolbar button:visible').evaluateAll((els) =>
    els.map((e) => ({ views: e.classList.contains('pqv-viewsbtn'), right: e.getBoundingClientRect().right })))
  const maxRight = Math.max(...rights.map((r) => r.right))
  check('toolbar: Views is the right-most control', rights.find((r) => r.views).right, maxRight)
  const exportBox = await box(page.locator('.pqv-toolbar .pqv-btn', { hasText: 'Export' }))
  const countsBox = await box(page.locator('.pqv-toolbar .pqv-btn', { hasText: 'Counts' }))
  const summaryBox = await box(page.locator('.pqv-toolbar .pqv-summarybtn'))
  const markBox = await box(page.locator('.pqv-toolbar .pqv-btn', { hasText: /^Mark$/ }))
  const undoBox = await box(undoBtn)
  check('toolbar: undo, Counts, Summary, Mark, Export to the right of the search, in that order',
    undoBox.x > searchBox.x + searchBox.width && countsBox.x > undoBox.x && summaryBox.x > countsBox.x && markBox.x > summaryBox.x &&
    exportBox.x > markBox.x, true)
}

// the row count sits in the top band, left of the data size
check('row count left the toolbar', await page.locator('.pqv-toolbar .pqv-status').count(), 0)
const status = page.locator('.pqv-header .pqv-status')
check('row count in the top band', await status.innerText(), '100,000 rows')
check('row count keeps role=status', await status.getAttribute('role'), 'status')
{
  const sBox = await box(status)
  const dBox = await box(page.locator('.pqv-sizes .pqv-size').first())
  check('row count just left of DATA', sBox.x + sBox.width <= dBox.x && dBox.x - (sBox.x + sBox.width) < 40, true)
  check('row count on the line of the sizes', Math.abs((sBox.y + sBox.height / 2) - (dBox.y + dBox.height / 2)) <= 4, true)
}
await page.locator('.pqv-search').fill('Alaska')
await settle()
check('row count updates when filtering', await status.innerText(), `${expected.search_alaska.toLocaleString('en-US')} of 100,000 rows`)
await page.locator('.pqv-search').fill('')
await settle()

// notes fit on a wide screen: no expand button
check('notes fit: no expand button', await page.locator('.pqv-notes-more').isVisible(), false)

// the Appearance window
check('Appearance button labelled', await lookBtn.getAttribute('aria-label'), 'Appearance')
await lookBtn.click()
check('Appearance window opens', await lookPanel.isVisible(), true)
check('Appearance button expanded', await lookBtn.getAttribute('aria-expanded'), 'true')
check('Appearance window is a dialog', await lookPanel.getAttribute('role'), 'dialog')
check('focus moves to the chosen theme', await page.evaluate(() => document.activeElement.dataset.value), 'auto')
{
  const pBox = await box(lookPanel)
  const bBox = await box(lookBtn)
  check('Appearance window sits below its button', pBox.y >= bBox.y + bBox.height, true)
}
for (const theme of ['classic', 'modern', 'dark', 'vintage', 'starship', 'auto']) {
  await pickLook('Theme', theme)
  check(`preset ${theme} sets data-theme`, await pqv.getAttribute('data-theme'), theme)
}
check('one preset checked', await lookPanel.locator('.pqv-ap-themes [aria-checked="true"]').count(), 1)
// arrow keys move the theme choice
await lookPanel.locator('.pqv-ap-themes [aria-checked="true"]').focus()
await page.keyboard.press('ArrowRight')
check('arrow key picks the next theme', await pqv.getAttribute('data-theme'), 'classic')
await pickLook('Theme', 'starship')
{
  const st = await page.locator('.pqv-toolbar > .pqv-btn').first().evaluate((e) => {
    const c = getComputedStyle(e)
    return { font: c.fontFamily, caps: c.textTransform, round: parseFloat(c.borderTopLeftRadius), bg: c.backgroundColor }
  })
  check('Starship: condensed capitals on the controls', /Narrow|Antonio|Condensed/i.test(st.font) && st.caps === 'uppercase', true)
  check('Starship: pill buttons in lilac', st.round >= 12 && st.bg === 'rgb(204, 153, 204)', true)
  check('Starship: the elbow on the title band', await page.locator('.pqv-header').evaluate((e) => parseFloat(getComputedStyle(e).borderLeftWidth) >= 12), true)
  check('Starship: the table keeps the chosen font', await pqv.evaluate((e) => e.classList.contains('pqv-mono')), true)
  check('Starship: the font setting stays enabled', await lookPanel.locator('.pqv-ap-group[aria-label="Font"] .pqv-ap-choice').first().isDisabled(), false)
  check('Starship: counted as a dark theme', await pqv.evaluate((e) => e.classList.contains('pqv-dark')), true)
}
if (shots) await page.screenshot({ path: `${shots}/${engine}-06-starship.png` })
await pickLook('Accent colour', 'pink')
check('accent colour applied', await pqv.getAttribute('data-accent'), 'pink')
const pinkDark = await pqv.evaluate((e) => getComputedStyle(e).getPropertyValue('--pqv-accent').trim())
await pickLook('Theme', 'classic')
const pinkLight = await pqv.evaluate((e) => getComputedStyle(e).getPropertyValue('--pqv-accent').trim())
check('accent has a light and a dark shade', pinkDark !== pinkLight && !!pinkLight, true)
await pickLook('Accent colour', '')
check('theme default accent', await pqv.getAttribute('data-accent'), null)
await page.keyboard.press('Escape')
check('Escape closes the Appearance window', await lookPanel.count(), 0)
check('focus returns to the Appearance button', await lookBtn.evaluate((e) => e === document.activeElement), true)
await lookBtn.click()
await lookBtn.click()
check('the button closes the window again', await lookPanel.count(), 0)
await lookBtn.click()
await page.locator('.pqv-gridwrap').click({ position: { x: 400, y: 300 } })
check('an outside click closes the window', await lookPanel.count(), 0)

// font, text size and row spacing change the table
const cellStyle = () => page.locator('.pqv-rows:not(.pqv-pinrows) .pqv-cell').first().evaluate((e) => {
  const cs = getComputedStyle(e)
  return { font: cs.fontFamily, size: cs.fontSize, row: e.parentNode.getBoundingClientRect().height }
})
const lookBefore = await cellStyle()
await pickLook('Font', 'serif')
await pickLook('Text size', 'large')
await pickLook('Row spacing', 'roomy')
await settle()
const lookAfter = await cellStyle()
check('serif font in the table', /Palatino|Georgia|Iowan|serif/i.test(lookAfter.font) && !/mono/i.test(lookAfter.font), true)
check('larger text in the table', parseFloat(lookAfter.size) > parseFloat(lookBefore.size), true)
check('roomy rows are taller', lookAfter.row, 32)
check('Appearance window stays open while changing settings', await lookPanel.isVisible(), true)
{
  const aligned = await page.evaluate(() => {
    const g = document.querySelector('.pqv').plank.grid
    g.scroller.scrollTop = 5000
    g.render()
    const pin = g.pinEl.firstChild.getBoundingClientRect().top
    const row = g.rowsEl.firstChild.getBoundingClientRect().top
    g.scroller.scrollTop = g.scroller.scrollHeight
    g.render()
    const last = g.pinEl.lastChild.firstChild.textContent
    g.scroller.scrollTop = 0
    g.render()
    return { same: Math.abs(pin - row) < 0.5, last }
  })
  check('roomy rows: pinned layer stays aligned when scrolling', aligned.same, true)
  check('roomy rows: scrolling reaches the last row', aligned.last, '100000')
}
await pickLook('Text size', 'small')
await pickLook('Row spacing', 'compact')
await settle()
const lookSmall = await cellStyle()
check('smaller text in the table', parseFloat(lookSmall.size) < parseFloat(lookBefore.size), true)
check('compact rows are shorter', lookSmall.row, 22)
if (shots) await page.screenshot({ path: `${shots}/${engine}-07-serif-compact.png` })
await page.keyboard.press('Escape')
if (storage) {
  await page.reload()
  await ready(page)
  const kept = await cellStyle()
  check('font kept after reload', /Palatino|Georgia|Iowan|serif/i.test(kept.font), true)
  check('text size kept after reload', kept.size, lookSmall.size)
  check('row spacing kept after reload', kept.row, 22)
  // saved choices from older versions still count
  await page.evaluate(() => {
    for (const k of ['font', 'size', 'density', 'accent']) localStorage.removeItem('plank.' + k)
    localStorage.setItem('plank.theme', 'light')
    localStorage.setItem('plank.mono', '0')
  })
  await page.reload()
  await ready(page)
  check('old theme "light" becomes Classic', await pqv.getAttribute('data-theme'), 'classic')
  check('old Mono off becomes the sans font', await pqv.getAttribute('data-font'), 'sans')
}
await lookBtn.click()
await lookPanel.locator('.pqv-link', { hasText: 'Reset to defaults' }).click()
check('reset: theme back to auto', await pqv.getAttribute('data-theme'), 'auto')
check('reset: font back to mono', await pqv.getAttribute('data-font'), 'mono')
check('reset: normal row height', (await cellStyle()).row, 26)
await page.keyboard.press('Escape')

// top_offset from R adds its pixels above the band; the band is always
// shown, even without a title or notes and outside a page of its own
{
  const offset = await page.evaluate(async () => {
    const el = document.querySelector('.pqv-shell')
    const x = JSON.parse(document.querySelector('script[type="application/json"][data-for]').textContent).x
    const top = () => el.querySelector('.pqv-toolbar').getBoundingClientRect().top
    await window.Plank.mount(el, { ...x, top_offset: 0 }).ready
    const t0 = top()
    await window.Plank.mount(el, { ...x, top_offset: 40 }).ready
    const t40 = top()
    await window.Plank.mount(el, x).ready
    const host = document.createElement('div')
    host.style.cssText = 'position:fixed;left:0;top:0;width:700px;height:400px'
    document.body.append(host)
    const { title, notes, ...plain } = x
    await window.Plank.mount(host, plain).ready
    const header = host.querySelector('.pqv-header')
    const out = {
      diff: Math.round(t40 - t0),
      shown: !!header && header.getBoundingClientRect().height > 0,
      count: header ? header.querySelector('.pqv-status').textContent : '',
      standalone: host.querySelector('.pqv').classList.contains('pqv-standalone'),
    }
    host.pqshell.destroy()
    host.remove()
    return out
  })
  check('top_offset adds its pixels above the band', offset.diff, 40)
  check('band shown without title or notes, inside a page', offset.shown && !offset.standalone, true)
  check('band holds the row count there', offset.count, '100,000 rows')
}

// narrow screens: three toolbar rows, the notes button and the window fit
{
  const smallCtx = await browser.newContext({ viewport: { width: 375, height: 812 } })
  const spage = await smallCtx.newPage()
  await spage.goto(url)
  await ready(spage)
  check('no page-level horizontal scroll at 375px', await spage.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true)
  const top = (sel) => spage.locator(sel).first().evaluate((e) => Math.round(e.getBoundingClientRect().top))
  const row1 = await top('.pqv-toolbar > .pqv-btn')
  check('375px: WHERE and See Query on the first row', [await top('.pqv-switches')].every((t) => Math.abs(t - row1) <= 2), true)
  check('375px: Views on the first row', Math.abs((await top('.pqv-viewsbtn')) - row1) <= 2, true)
  const row2 = await top('.pqv-searchgroup')
  const row3 = await top('.pqv-undo')
  check('375px: search on its own row, actions below', row2 > row1 + 20 && row3 > row2 + 20, true)
  check('375px: Export on the actions row', Math.abs((await top('.pqv-toolbar .pqv-btn:text("Export")')) - row3) <= 2, true)
  const overlap = await spage.evaluate(() => {
    const els = Array.from(document.querySelectorAll('.pqv-toolbar > *, .pqv-header .pqv-status, .pqv-header .pqv-size, .pqv-header .pqv-pref-look'))
      .filter((e) => e.offsetParent !== null && !e.classList.contains('pqv-tsep')).map((e) => e.getBoundingClientRect())
    for (let a = 0; a < els.length; a++) {
      for (let b = a + 1; b < els.length; b++) {
        const p = els[a]
        const q = els[b]
        if (p.left < q.right - 1 && q.left < p.right - 1 && p.top < q.bottom - 1 && q.top < p.bottom - 1) return true
      }
    }
    return els.some((r) => r.right > window.innerWidth + 0.5)
  })
  check('375px: nothing in the band or toolbar overlaps', overlap, false)
  const more = spage.locator('.pqv-notes-more')
  check('375px: long notes get an expand button', await more.isVisible(), true)
  check('expand button starts collapsed', await more.getAttribute('aria-expanded'), 'false')
  await more.click()
  check('expand button expands the notes', await more.getAttribute('aria-expanded'), 'true')
  check('expanded notes wrap', await spage.locator('.pqv-notes').evaluate((e) => getComputedStyle(e).whiteSpace), 'pre-line')
  check('expand button now says less', await more.innerText(), 'less')
  await more.click()
  check('collapses again', await more.getAttribute('aria-expanded'), 'false')
  await spage.locator('.pqv-header .pqv-pref-look').click()
  const pop = await spage.locator('.pqv-appearance').boundingBox()
  check('375px: Appearance window fits on screen', pop.x >= 0 && pop.x + pop.width <= 375 && pop.y + pop.height <= 812, true)
  if (shots) await spage.screenshot({ path: `${shots}/${engine}-08-narrow-appearance.png` })
  await smallCtx.close()
}

// ---- column list: All / None on the group headings ---------------------------
{
  const gsel = page.locator('.pqv-pgroup', { has: page.locator('.pqv-pgroup-link', { hasText: 'None' }) })
  const gother = page.locator('.pqv-pgroup', { has: page.locator('.pqv-pgroup-link', { hasText: 'All' }) })
  const selNone = gsel.locator('.pqv-pgroup-link')
  const otherAll = gother.locator('.pqv-pgroup-link')
  const findBox = page.locator('.pqv-ptop input')
  const fileOrder = await page.evaluate(() => document.querySelector('.pqv').plank.picker.fileOrder.slice())
  const setCols = async (names) => {
    await page.evaluate((n) => {
      const p = document.querySelector('.pqv').plank
      p.picker.setSelected(n)
      p.picker.emit()
    }, names)
    await settle()
  }
  const pcount = () => page.locator('.pqv-ptop > .pqv-pactions:not(.pqv-pfound) .pqv-pcount').innerText()
  await findBox.fill('')
  await setCols(['comment', 'age', 'region'])
  check('group headings show their links', [await selNone.isVisible(), await otherAll.isVisible()].join(), 'true,true')
  check('In table None title', await selNone.getAttribute('title'), 'Remove the 3 columns in the table')
  check('Other All title', await otherAll.getAttribute('title'), `Add the ${fileOrder.length - 3} other columns to the table, in file order`)
  await selNone.click()
  await settle()
  check('In table None empties the table header', (await headNames()).length, 0)
  check('In table None: picker count updates', await pcount(), `0 of ${fileOrder.length} selected`)
  check('In table None: every column back in file order', (await pickNames('.pqv-plist .pqv-pgroup-list:not(.pqv-psel)')).join('|'), fileOrder.join('|'))
  check('headings hide when nothing is in the table', await page.locator('.pqv-pgroup:visible').count(), 0)

  await setCols(['comment', 'age'])
  await otherAll.click()
  await settle()
  const appended = ['comment', 'age'].concat(fileOrder.filter((n) => n !== 'comment' && n !== 'age'))
  check('Other All appends the others in file order', (await headNames()).join('|'), appended.join('|'))
  check('Other All: picker count updates', await pcount(), `${fileOrder.length} of ${fileOrder.length} selected`)
  check('Other columns heading hides when it is empty', await gother.isVisible(), false)
  check('focus moves to In table None after Other All', await page.evaluate(() => {
    const a = document.activeElement
    return !!a && a.classList.contains('pqv-pgroup-link') && !!a.closest('.pqv-pgroup') && a.textContent === 'None'
  }), true)

  // with a search typed, the links act on just the found columns
  const base = ['comment', 'age', 'measure_02', 'measure_05', 'region']
  await setCols(base)
  await findBox.fill('measure')
  await settle()
  check('search: In table None title', await selNone.getAttribute('title'), 'Remove the 2 found columns in the table')
  check('search: Other All title', await otherAll.getAttribute('title'), 'Add the 8 found columns not in the table, in file order')
  await selNone.click()
  await settle()
  check('search: In table None removes only found columns', (await headNames()).join('|'), 'comment|age|region')
  check('search: In table heading hides with no found columns in it', await gsel.isVisible(), false)
  await setCols(['comment', 'measure_04'])
  await findBox.fill('measure')
  await settle()
  await otherAll.click()
  await settle()
  const measures = fileOrder.filter((n) => n.startsWith('measure') && n !== 'measure_04')
  check('search: Other All appends only found columns', (await headNames()).join('|'), ['comment', 'measure_04'].concat(measures).join('|'))
  check('search: Other All link hides when it would do nothing', await otherAll.isVisible(), false)
  check('search: other columns untouched', (await headNames()).includes('age'), false)

  // keyboard, and the list keeps its scroll position
  await findBox.fill('')
  await setCols(fileOrder.slice(0, 15))
  const plist = page.locator('.pqv-plist')
  // scroll into the Other columns group, so its heading is stuck at the top
  await plist.evaluate((e) => {
    const head = e.querySelector('.pqv-pgroup-list.pqv-psel + .pqv-pgroup')
    e.scrollTop = head.getBoundingClientRect().top - e.getBoundingClientRect().top + e.scrollTop + 120
  })
  const top0 = await plist.evaluate((e) => e.scrollTop)
  await otherAll.focus()
  await page.keyboard.press('Enter')
  await settle()
  check('Other All by keyboard', (await headNames()).length, fileOrder.length)
  // (Chrome keeps the spot exactly; Safari has no scroll anchoring and moves a little)
  check('list does not jump back to the top', await plist.evaluate((e) => e.scrollTop) >= top0 * 0.75, true)
  // focus moved to the In table None link, so Enter again removes them all
  await page.keyboard.press('Enter')
  await settle()
  check('In table None by keyboard', (await headNames()).length, 0)
  check('focus stays in the column list', await page.evaluate(() => !!document.activeElement?.closest('.pqv-picker')), true)
  check('list does not jump to the top', await plist.evaluate((e) => e.scrollTop) > 0, true)
  if (shots) await page.screenshot({ path: `${shots}/${engine}-picker-groups.png` })
}

// ---- counts: bars for the value, resizable columns, shared decimals ---------
{
  if (!(await cpanel.isVisible())) await countsBtn.click()
  await cwait()
  await csel('Count rows by').selectOption('region')
  await csel('Value column').selectOption('income')
  await csel('Statistic').selectOption('mean')
  await cwait()
  const barsBox = cpanel.locator('.pqv-counts-bars')
  const barsOn = () => barsBox.locator('button[aria-pressed="true"]').innerText()
  // Per row: the group, the value text, the width of the value cell's bar and whether the % cell has one.
  const vbars = () => cpanel.locator('tbody tr').evaluateAll((trs) => trs.map((tr) => {
    const bar = tr.querySelector('td.pqv-cv .pqv-cbar')
    return {
      label: tr.querySelector('td.pqv-ck').innerText.trim(),
      value: tr.querySelector('td.pqv-cv').innerText.trim(),
      w: bar ? bar.getBoundingClientRect().width : null,
      neg: !!(bar && bar.classList.contains('pqv-cbar-neg')),
      pctBar: !!tr.querySelector('td.pqv-cp .pqv-cbar'),
    }
  }))
  const decimals = (rows) => Array.from(new Set(rows.map((r) => (r.value.split('.')[1] || '').length)))
  check('Bars choice shown with a value column', await barsBox.isVisible(), true)
  check('bars show the value by default', await barsOn(), 'Value')
  let vb = await vbars()
  check('value bars: one bar in each value cell, none in %', vb.every((r) => r.w > 0 && !r.pctBar), true)
  const widest = vb.reduce((a, r) => (r.w > a.w ? r : a)).label
  const largest = Object.entries(expected.mean_income_region).reduce((a, e) => (e[1] > a[1] ? e : a))[0]
  check('the widest bar is the group with the largest mean', widest, largest)
  check('every mean shows the same decimals', decimals(vb).join(), '2')
  await barsBox.locator('button', { hasText: 'Rows' }).click()
  vb = await vbars()
  check('Rows moves the bars back to the % cells', vb.every((r) => r.w === null && r.pctBar), true)
  check('Rows is pressed', await barsOn(), 'Rows')

  // a saved view keeps the Bars choice
  await openViews()
  await vpanel.locator('input[aria-label="View name"]').fill('Bars by rows')
  await vpanel.locator('.pqv-btn', { hasText: 'Save' }).click()
  await page.keyboard.press('Escape')
  await barsBox.locator('button', { hasText: 'Value' }).click()
  check('Value is pressed again', await barsOn(), 'Value')
  await applyView('Bars by rows')
  await cwait()
  check('a saved view keeps the Bars choice', await barsOn(), 'Rows')
  check('the view saved bars: rows', await page.evaluate(() => document.querySelector('.pqv').plank.counts.config().bars), 'rows')
  await barsBox.locator('button', { hasText: 'Value' }).click()

  // negative statistics: bars diverge from a zero line
  await csel('Value column').selectOption('score')
  await csel('Statistic').selectOption('min')
  await cwait()
  vb = await vbars()
  check('a negative minimum gets a bar of its own colour', vb.filter((r) => r.neg).map((r) => r.label).join(), 'South')
  check('the zero line is drawn in every value cell', await cpanel.locator('td.pqv-cv .pqv-czero').count(), vb.length)
  check('minimum scores share their decimals', decimals(vb).join(), '4')
  const south = await crowOf('South').evaluate((tr) => {
    const bar = tr.querySelector('td.pqv-cv .pqv-cbar').getBoundingClientRect()
    const zero = tr.querySelector('td.pqv-cv .pqv-czero').getBoundingClientRect()
    return Math.abs(bar.right - (zero.left + zero.width / 2))
  })
  check('the negative bar ends at the zero line', south < 1.5, true)
  if (shots) await cpanel.screenshot({ path: `${shots}/${engine}-07-counts-negative.png` })
  await csel('Value column').selectOption('income')
  await csel('Statistic').selectOption('mean')
  await cwait()

  // drag the right edge of the Rows header
  const rowsTh = cpanel.locator('thead th[data-col="count"]')
  const thWidth = () => rowsTh.evaluate((e) => e.getBoundingClientRect().width)
  const sortState = () => rowsTh.getAttribute('aria-sort')
  const sort0 = await sortState()
  const w0 = await thWidth()
  const gb = await rowsTh.locator('.pqv-ccol-grip').boundingBox()
  const gx = gb.x + gb.width / 2
  const gy = gb.y + gb.height / 2
  await page.mouse.move(gx, gy)
  await page.mouse.down()
  await page.mouse.move(gx + 30, gy, { steps: 3 })
  await page.mouse.move(gx + 60, gy, { steps: 3 })
  await page.mouse.up()
  const w1 = await thWidth()
  check('dragging a header edge widens that column by the drag', Math.abs(w1 - w0 - 60) <= 2, true)
  check('the table switches to fixed widths', await cpanel.locator('table.pqv-counts-fixed').count(), 1)
  check('the handle does not sort', await sortState(), sort0)
  await query("region != 'West'")
  await cwait()
  check('recounted after the filter', (await crows()).length, 3)
  check('the width survives a recount', Math.round(await thWidth()), Math.round(w1))
  await cpanel.locator('th button', { hasText: 'Rows' }).click()
  check('the width survives sorting', Math.round(await thWidth()), Math.round(w1))
  await rowsTh.locator('.pqv-ccol-grip').focus()
  await page.keyboard.press('ArrowLeft')
  check('arrow keys resize too', Math.round(await thWidth()), Math.round(w1) - 10)
  await rowsTh.locator('.pqv-ccol-grip').dblclick()
  check('double-click goes back to automatic widths', await cpanel.locator('table.pqv-counts-fixed').count(), 0)
  await page.mouse.move(gx, gy)
  await page.mouse.down()
  await page.mouse.move(gx + 40, gy, { steps: 3 })
  await page.mouse.up()
  await csel('Then by').selectOption('enrolled')
  await cwait()
  check('widths reset when the columns change', await cpanel.locator('table.pqv-counts-fixed').count(), 0)
  await csel('Then by').selectOption('')
  await cwait()
  await query('')
}

// ---- export: missing values as ----------------------------------------------
// RFC 4180 reader that remembers which cells were quoted.
const parseCSV = (text) => {
  const rows = []
  let row = []
  let cell = ''
  let quoted = false
  let inQuotes = false
  const end = () => {
    row.push({ v: cell, q: quoted })
    cell = ''
    quoted = false
  }
  for (let k = 0; k < text.length; k++) {
    const ch = text[k]
    if (inQuotes) {
      if (ch !== '"') cell += ch
      else if (text[k + 1] === '"') cell += text[++k]
      else inQuotes = false
    } else if (ch === '"') {
      inQuotes = quoted = true
    } else if (ch === ',') {
      end()
    } else if (ch === '\r' && text[k + 1] === '\n') {
      end()
      rows.push(row)
      row = []
      k++
    } else {
      cell += ch
    }
  }
  return rows
}
const openExport = () => page.locator('.pqv-toolbar .pqv-btn', { hasText: 'Export' }).click()
const setMissing = async (mode, custom) => {
  await openExport()
  await page.locator('.pqv-export-na-mode').selectOption(mode)
  if (custom !== undefined) await page.locator('.pqv-export-na-text').fill(custom)
  await page.keyboard.press('Escape')
}
const csvColumn = async (name) => {
  const d = await exportAs('csv')
  const text = readFileSync(await d.path(), 'utf8')
  const rows = parseCSV(text)
  const k = rows[0].findIndex((c) => c.v === name)
  return { text, rows, cells: rows.slice(1).map((r) => r[k]) }
}
await page.reload()
await ready(page)
await query("region = 'West'")
const westNulls = await page.evaluate(() => {
  const api = document.querySelector('.pqv').plank
  const nulls = (name) => {
    const col = api.ds.peek(name)
    let k = 0
    for (const i of api.state.view) k += col.isNull[i]
    return k
  }
  return { income: nulls('income'), comment: nulls('comment') }
})
check('missing values: West has missing incomes and comments', westNulls.income > 0 && westNulls.comment > 0, true)

await openExport()
const naSelect = page.locator('.pqv-export-na-mode')
check('missing values: Empty by default', await naSelect.inputValue(), 'empty')
check('missing values: select is labelled', await naSelect.evaluate((e) => e.labels[0].textContent), 'Missing values as')
check('missing values: options', (await naSelect.locator('option').allInnerTexts()).join('|'), 'Empty|NA|NULL|Custom')
check('missing values: note on R and parquet', /R data and parquet keep real missing values/.test(await page.locator('.pqv-export-na-note').innerText()), true)
check('missing values: no custom box until Custom', await page.locator('.pqv-export-na-text').isVisible(), false)
// keyboard: Tab from the last format reaches the select
await page.locator('.pqv-export-item').last().focus()
await page.keyboard.press('Tab')
check('missing values: select reachable by Tab', await naSelect.evaluate((e) => e === document.activeElement), true)
await page.keyboard.press('Escape')

await setMissing('NA')
const estTitle = await page.locator('.pqv-size-export').getAttribute('title')
check('missing values: export estimate knows the setting', /written as "NA"/.test(estTitle), true)
let naCsv = await csvColumn('income')
check('missing values NA: CSV rows', naCsv.rows.length - 1, expected.region_exact_west)
check('missing values NA: missing incomes are NA', naCsv.cells.filter((c) => c.v === 'NA' && !c.q).length, westNulls.income)
check('missing values NA: no blank incomes', naCsv.cells.filter((c) => c.v === '').length, 0)
naCsv = await csvColumn('comment')
check('missing values NA: missing comments are NA', naCsv.cells.filter((c) => c.v === 'NA' && !c.q).length, westNulls.comment)
check('missing values NA: no blank comments', naCsv.cells.filter((c) => c.v === '').length, 0)

await setMissing('custom', 'n/a, missing')
await openExport()
check('missing values: custom box shown for Custom', await page.locator('.pqv-export-na-text').isVisible(), true)
await page.keyboard.press('Escape')
const customCsv = await csvColumn('income')
check('missing values custom: every row has every column', customCsv.rows.every((r) => r.length === customCsv.rows[0].length), true)
check('missing values custom: quoted because of the comma', customCsv.cells.filter((c) => c.v === 'n/a, missing' && c.q).length, westNulls.income)
check('missing values custom: raw text quoted', customCsv.text.includes('"n/a, missing"'), true)

if (storage) {
  await page.reload()
  await ready(page)
  await openExport()
  check('missing values: choice remembered after reload', await naSelect.inputValue(), 'custom')
  check('missing values: custom text remembered after reload', await page.locator('.pqv-export-na-text').inputValue(), 'n/a, missing')
  await page.keyboard.press('Escape')
  await query("region = 'West'")
} else {
  console.log('SKIP  missing-value setting persistence (storage unavailable for file:// pages in this browser)')
}

await setMissing('empty')
const emptyCsv = await csvColumn('income')
check('missing values Empty: missing incomes are blank', emptyCsv.cells.filter((c) => c.v === '' && !c.q).length, westNulls.income)
check('missing values Empty: no unquoted NA cells', emptyCsv.cells.filter((c) => c.v === 'NA' && !c.q).length, 0)

// the menu with the setting fits a phone screen
const phone = await browser.newContext({ viewport: { width: 375, height: 760 } })
const ppage = await phone.newPage()
await ppage.goto(url)
await ready(ppage)
await ppage.locator('.pqv-toolbar .pqv-btn', { hasText: 'Export' }).click()
await ppage.locator('.pqv-export-na-mode').selectOption('custom')
const fit = await ppage.evaluate(() => {
  const r = document.querySelector('.pqv-exportmenu').getBoundingClientRect()
  const box = document.querySelector('.pqv-export-na-text').getBoundingClientRect()
  return { inside: r.left >= 0 && r.right <= window.innerWidth, box: box.right <= r.right && box.width >= 40, scroll: document.documentElement.scrollWidth <= window.innerWidth }
})
if (shots) await ppage.screenshot({ path: `${shots}/${engine}-06-export-missing-375.png` })
check('missing values: menu fits at 375px', fit.inside && fit.box, true)
check('missing values: no horizontal scroll at 375px', fit.scroll, true)
await phone.close()

// ---- 0.12 fixes: scaled-scroll spacing, toolbar and header at mid widths, short export menu ----
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 860 }, colorScheme: 'light' })
  const p = await ctx.newPage()
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(url)
  await ready(p)
  const pick = async (group, value) => {
    if (!(await p.locator('.pqv-appearance').isVisible())) await p.locator('.pqv-header .pqv-pref-look').click()
    await p.locator(`.pqv-appearance .pqv-ap-group[aria-label="${group}"] .pqv-ap-choice[data-value="${value}"]`).click()
    await p.waitForTimeout(150)
  }
  // 2,000,000 rows (the demo's rows repeated) makes the grid map the scroll position proportionally.
  const firstShown = () => p.evaluate(() => {
    const g = document.querySelector('.pqv').plank.grid
    const geo = g.geom()
    return Math.round(g.topFromScroll(g.scroller.scrollTop, geo) / geo.rowH)
  })
  await p.evaluate(() => {
    const api = document.querySelector('.pqv').plank
    const n = api.ds.n
    const v = new Uint32Array(2000000)
    for (let k = 0; k < v.length; k++) v[k] = k % n
    api.grid.setView(v)
    api.grid.render()
    const g = api.grid
    const geo = g.geom()
    g.scroller.scrollTop = g.scrollFromTop(1000000 * geo.rowH, geo)
    g.render()
  })
  check('2M rows: the grid scales its scrolling', await p.evaluate(() => document.querySelector('.pqv').plank.grid.geom().scaled), true)
  const before = await firstShown()
  check('2M rows: scrolled to about row 1,000,000', Math.abs(before - 1000000) < 50, true)
  for (const d of ['roomy', 'compact', 'normal']) {
    await pick('Row spacing', d)
    check(`2M rows: same first row after ${d} spacing`, Math.abs((await firstShown()) - before) <= 1, true)
  }
  await p.keyboard.press('Escape')

  // dragged column widths survive a text-size change
  const wOf = () => p.evaluate(() => document.querySelector('.pqv').plank.grid.widths.get('state'))
  const handle = p.locator('.pqv-hcell[data-name="state"] .pqv-resizer')
  const hb = await handle.boundingBox()
  await p.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2)
  await p.mouse.down()
  await p.mouse.move(hb.x + hb.width / 2 + 90, hb.y + hb.height / 2, { steps: 4 })
  await p.mouse.up()
  const dragged = await wOf()
  await pick('Text size', 'large')
  check('dragged width kept after a text-size change', await wOf(), dragged)
  await pick('Text size', 'normal')
  await p.keyboard.press('Escape')

  // toolbar and header at widths where they used to wrap badly
  for (const w of [900, 750, 600]) {
    await p.evaluate((w) => { document.querySelector('.pqv').style.width = w + 'px' }, w)
    await p.waitForTimeout(150)
    const r = await p.evaluate(() => {
      const rect = (s) => document.querySelector(s).getBoundingClientRect()
      const root = rect('.pqv')
      const views = rect('.pqv-viewsbtn')
      const exp = Array.from(document.querySelectorAll('.pqv-toolbar .pqv-btn')).find((b) => b.textContent === 'Export').getBoundingClientRect()
      const sep = rect('.pqv-tsep')
      const buttons = Array.from(document.querySelectorAll('.pqv-toolbar button')).filter((b) => b.offsetParent).map((b) => b.getBoundingClientRect())
      const status = rect('.pqv-status')
      const more = document.querySelector('.pqv-notes-more')
      const mr = more && !more.hidden ? more.getBoundingClientRect() : null
      const pal = rect('.pqv-pref-look')
      return {
        viewsRight: Math.round(views.right) >= Math.max(...buttons.map((b) => Math.round(b.right))),
        viewsWithExport: Math.abs(views.top - exp.top) < 2,
        sepWithViews: Math.abs((sep.top + sep.bottom) / 2 - (views.top + views.bottom) / 2) < 4 && sep.right <= views.left,
        inside: buttons.every((b) => b.left >= root.left - 1 && b.right <= root.right + 1),
        pillClear: !mr || mr.right <= status.left || mr.bottom <= status.top || mr.top >= status.bottom,
        palette: pal.left >= root.left && pal.right <= root.right + 1,
      }
    })
    check(`toolbar at ${w}px: Views is right-most`, r.viewsRight, true)
    check(`toolbar at ${w}px: Views stays on the line with Export`, r.viewsWithExport, true)
    check(`toolbar at ${w}px: the separator sits just before Views`, r.sepWithViews, true)
    check(`toolbar at ${w}px: every button inside the widget`, r.inside, true)
    check(`header at ${w}px: the notes button clear of the row count`, r.pillClear, true)
    check(`header at ${w}px: the Appearance button not clipped`, r.palette, true)
  }
  await p.evaluate(() => { document.querySelector('.pqv').style.width = '' })

  // a short widget: the export menu's message stays in view
  await p.evaluate(() => { document.querySelector('.pqv').style.height = '400px' })
  await p.waitForTimeout(150)
  await p.locator('.pqv-toolbar .pqv-btn', { hasText: 'Export' }).click()
  const em = await p.evaluate(() => {
    const pop = document.querySelector('.pqv-exportmenu')
    const root = document.querySelector('.pqv').getBoundingClientRect()
    const r = pop.getBoundingClientRect()
    return {
      fits: r.bottom <= root.bottom + 1,
      msgAfterTitle: pop.children[1].classList.contains('pqv-export-msg'),
      listScrolls: getComputedStyle(pop.querySelector('.pqv-export-list')).overflowY === 'auto',
    }
  })
  check('short widget: export menu fits', em.fits, true)
  check('export menu: the message sits under the title', em.msgAfterTitle, true)
  check('export menu: the format list scrolls', em.listScrolls, true)
  await p.keyboard.press('Escape')

  // focus is visible on filled (selected / pressed) controls
  await p.locator('.pqv-header .pqv-pref-look').click()
  await p.locator('.pqv-appearance .pqv-ap-group[aria-label="Text size"] .pqv-ap-choice[aria-checked="true"]').focus()
  await p.keyboard.press('ArrowRight')
  await p.keyboard.press('ArrowLeft')
  const ring = await p.evaluate(() => getComputedStyle(document.activeElement).boxShadow)
  check('focus ring drawn on the selected Text size option', /inset/.test(ring), true)
  await p.keyboard.press('Escape')
  await ctx.close()
}

// ---- keyboard: cell cursor, selection and copy, shortcuts, palette, minimal view ----
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 860 }, colorScheme: 'light' })
  const p = await ctx.newPage()
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(url)
  await ready(p)
  // Record what is copied (the copy goes through a hidden text box).
  await p.evaluate(() => {
    window.__copied = []
    const exec = document.execCommand.bind(document)
    document.execCommand = (cmd, ...rest) => {
      if (cmd === 'copy') window.__copied.push(document.activeElement && document.activeElement.value)
      return exec(cmd, ...rest)
    }
  })
  const g = (fn) => p.evaluate(fn)
  const cur = () => g(() => {
    const gr = document.querySelector('.pqv').plank.grid
    return gr.cursor ? `${gr.cursor.pos}:${gr.cursor.name}` : null
  })
  const names = await g(() => document.querySelector('.pqv').plank.state.cols.map((c) => c.name))
  const cellBox = async (pos, name) => {
    const r = await p.evaluate(({ pos, name }) => {
      const gr = document.querySelector('.pqv').plank.grid
      const c = gr.colIndex(name)
      const sc = gr.scroller.getBoundingClientRect()
      const geo = gr.geom()
      const top = gr.topFromScroll(gr.scroller.scrollTop, geo)
      const pinW = gr.lefts[gr.pinCount + 1]
      const left = c <= gr.pinCount ? gr.lefts[c] : gr.lefts[c] - gr.scroller.scrollLeft
      return { x: sc.left + Math.max(left, c <= gr.pinCount ? 0 : pinW) + 10, y: sc.top + gr.head.offsetHeight + pos * geo.rowH - top + geo.rowH / 2 }
    }, { pos, name })
    return r
  }
  const age = names.indexOf('age')
  let b = await cellBox(0, 'age')
  await p.mouse.click(b.x, b.y)
  check('click puts the cursor on the cell', await cur(), '0:age')
  // The box is drawn on the next animation frame, which a busy CI runner can delay.
  const boxDrawn = await p.locator('.pqv-cur:not([hidden])').first().waitFor({ state: 'attached', timeout: 2000 }).then(() => true, () => false)
  check('the cursor box is drawn', boxDrawn, true)
  await p.keyboard.press('ArrowDown')
  await p.keyboard.press('ArrowDown')
  await p.keyboard.press('ArrowRight')
  check('arrow keys move the cursor', await cur(), `2:${names[age + 1]}`)
  await p.keyboard.press('Shift+ArrowDown')
  await p.keyboard.press('Shift+ArrowDown')
  await p.keyboard.press('Shift+ArrowLeft')
  const range = await g(() => {
    const r = document.querySelector('.pqv').plank.grid.range()
    return { r0: r.r0, r1: r.r1, cols: r.cols.map((c) => c.name).join(), cells: r.cells }
  })
  check('Shift+arrows select a block', `${range.r0}-${range.r1} ${range.cols} ${range.cells}`, `2-4 ${names[age]},${names[age + 1]} 6`)
  await p.waitForTimeout(150)
  const want = await g(() => {
    const api = document.querySelector('.pqv').plank
    const r = api.grid.range()
    let sum = 0
    let k = 0
    for (const col of r.cols) {
      for (let q = r.r0; q <= r.r1; q++) {
        const i = api.state.view[q]
        if (col.type === 'number' && !col.isNull[i]) {
          sum += col.num[i]
          k++
        }
      }
    }
    return `6 cells · sum ${sum.toLocaleString(undefined, { maximumFractionDigits: 2 })}`
  })
  check('the readout shows the count and sum', (await p.locator('.pqv-selinfo').innerText()).startsWith(want), true)
  await p.keyboard.press('Control+c')
  await p.waitForTimeout(100)
  const plain = (await g(() => window.__copied.at(-1))) || ''
  check('Ctrl+C copies the block without names', plain.trimEnd().split('\n').map((l) => l.split('\t').length).join(), '2,2,2')
  await p.keyboard.press('Control+Shift+c')
  await p.waitForTimeout(100)
  const withHead = (await g(() => window.__copied.at(-1))) || ''
  check('Ctrl+Shift+C adds the column names', withHead.split('\n')[0], `${names[age]}\t${names[age + 1]}`)
  check('the readout reports the copy', /Copied 6 cells/.test(await p.locator('.pqv-selinfo').innerText()), true)
  await p.keyboard.press('Escape')
  check('Esc collapses the block to the cursor', await g(() => document.querySelector('.pqv').plank.grid.range().cells), 1)
  await p.keyboard.press('Control+End')
  const n = await g(() => document.querySelector('.pqv').plank.state.view.length)
  check('Ctrl+End goes to the last cell', await cur(), `${n - 1}:${names[names.length - 1]}`)
  check('the last row is scrolled into view', await p.locator('.pqv-cur:not([hidden])').count() >= 1, true)
  await p.keyboard.press('Control+Home')
  check('Ctrl+Home goes to the first cell', await cur(), `0:${names[0]}`)
  // Alt/Option + Left/Right: the screen's edges, then a screen further
  {
    const edge = () => g(() => {
      const gr = document.querySelector('.pqv').plank.grid
      const sc = gr.scroller
      const P = gr.pinCount
      const pinW = gr.lefts[P + 1]
      const c = gr.colIndex(gr.cursor.name)
      const fully = (k) => k > P && k <= gr.cols.length && gr.lefts[k] >= sc.scrollLeft + pinW - 0.5 && gr.lefts[k + 1] <= sc.scrollLeft + sc.clientWidth + 0.5
      return { c, ncol: gr.cols.length, scroll: sc.scrollLeft, fully: fully(c), nextFully: fully(c + 1), prevFully: fully(c - 1), overflow: gr.lefts[gr.cols.length + 1] > sc.clientWidth + 1 }
    })
    const e0 = await edge()
    if (e0.overflow) {
      await p.keyboard.press('Alt+ArrowRight')
      await p.waitForTimeout(60)
      const e1 = await edge()
      check('Alt+Right: the right edge of the screen, no scrolling', e1.fully && !e1.nextFully && e1.scroll === 0 && e1.c > 1, true)
      await p.keyboard.press('Alt+ArrowRight')
      await p.waitForTimeout(60)
      const e2 = await edge()
      check('Alt+Right again: the edge of the next screen', e2.c > e1.c && e2.fully && (e2.c === e2.ncol || !e2.nextFully) && e2.scroll > 0, true)
      await p.keyboard.press('Alt+ArrowLeft')
      await p.waitForTimeout(60)
      const e3 = await edge()
      check('Alt+Left: the left edge of the screen', e3.c < e2.c && e3.fully && !e3.prevFully && e3.scroll === e2.scroll, true)
      await p.keyboard.press('Shift+Alt+ArrowRight')
      await p.waitForTimeout(60)
      const sel = await g(() => document.querySelector('.pqv').plank.grid.range())
      check('Shift+Alt+Right selects to the edge', sel.cols.length > 1 && sel.r0 === sel.r1, true)
      for (let k = 0; k < 6; k++) await p.keyboard.press('Alt+ArrowLeft')
      await p.waitForTimeout(60)
      check('Alt+Left repeated ends at the first column', await cur(), `0:${names[0]}`)
    } else {
      console.log('SKIP  Alt+arrows (every column fits on screen)')
    }
  }
  await p.keyboard.press('Enter')
  await p.waitForTimeout(150)
  check('Enter opens the row panel', await p.locator('.pqv-detail').isVisible(), true)
  await p.keyboard.press('Escape')
  await p.waitForTimeout(100)
  check('Esc closes the row panel', await p.locator('.pqv-detail').isVisible(), false)

  // drag to select
  const a = await cellBox(1, names[1])
  b = await cellBox(4, names[2])
  await p.mouse.move(a.x, a.y)
  await p.mouse.down()
  await p.mouse.move(b.x, b.y, { steps: 5 })
  await p.mouse.up()
  check('dragging selects a block', await g(() => document.querySelector('.pqv').plank.grid.range().cells), 8)

  // shortcuts
  await p.locator('.pqv-scroller').focus()
  await p.keyboard.press('?')
  check('? opens the shortcut sheet', await p.locator('.pqv-keys').isVisible(), true)
  await p.keyboard.press('Escape')
  check('Esc closes it', await p.locator('.pqv-keys').count(), 0)
  const helpBtn = p.locator('.pqv-header .pqv-pref-help')
  check('a ? button in the top band', await helpBtn.getAttribute('aria-label'), 'About Plank and keyboard shortcuts')
  await helpBtn.click()
  check('the ? button opens the shortcut sheet', await p.locator('.pqv-keys').isVisible(), true)
  {
    const about = await p.locator('.pqv-keys .pqv-keys-about').innerText()
    check('  it starts with what Plank is', /^Plank is a data viewer/.test(about) && /plank file \(\.plank\.html\)/.test(about), true)
    check('  and the credit', /Frankensteined by MillJS\.$/.test(about.trim()), true)
    check('  the about lines come first', await p.locator('.pqv-keys-body > *').first().evaluate((e) => e.className), 'pqv-keys-about')
  }
  check('  and is marked expanded', await helpBtn.getAttribute('aria-expanded'), 'true')
  {
    const sb = await p.locator('.pqv-keys').boundingBox()
    const bb = await helpBtn.boundingBox()
    check('  the sheet opens under it', sb.y >= bb.y + bb.height - 1, true)
  }
  await helpBtn.click()
  check('a second click closes it', await p.locator('.pqv-keys').count(), 0)
  check('  and is marked collapsed', await helpBtn.getAttribute('aria-expanded'), 'false')
  await p.keyboard.press('g')
  await p.locator('.pqv-goto input').fill('500')
  await p.keyboard.press('Enter')
  check('G goes to a row by its number', await g(() => document.querySelector('.pqv').plank.grid.range().row), 499)
  await p.keyboard.press('/')
  check('/ focuses the search', await g(() => document.activeElement.classList.contains('pqv-search')), true)
  // Esc from a text box goes back to the table, cursor where it was
  {
    const onTable = () => g(() => document.activeElement === document.querySelector('.pqv').plank.grid.scroller)
    await p.keyboard.press('Escape')
    check('Esc from the search goes back to the table', await onTable(), true)
    const before = await cur()
    await p.keyboard.press('w')
    check('W focuses the WHERE box', await g(() => document.activeElement.classList.contains('pqv-query-input')), true)
    await p.keyboard.type('age > 50')
    await p.keyboard.press('Escape')
    await p.waitForTimeout(300)
    check('Esc from WHERE goes back to the table', await onTable(), true)
    check('  the condition is kept and applied', [await p.locator('.pqv-query-input').inputValue(), await g(() => document.querySelector('.pqv').plank.state.queryMask !== null)].join(), 'age > 50,true')
    check('  the cursor is where it was', (await cur()).split(':')[1], before.split(':')[1])
    await p.keyboard.press('ArrowDown')
    check('  and arrows move it again', +(await cur()).split(':')[0], Math.min(+before.split(':')[0], await g(() => document.querySelector('.pqv').plank.state.view.length - 1)) + 1)
    await p.locator('.pqv-hcell[data-name="age"] input').first().click()
    await p.keyboard.press('Escape')
    check('Esc from a column filter goes back to the table', await onTable(), true)
    await p.locator('.pqv-query-input').fill('')
    await p.locator('.pqv-query-input').press('Enter')
    await p.waitForTimeout(300)
  }
  await p.locator('.pqv-scroller').focus()

  // minimal view
  await p.keyboard.press('m')
  check('M: minimal view hides the top band', await p.locator('.pqv-header').isVisible(), false)
  check('M: and the toolbar', await p.locator('.pqv-toolbar').isVisible(), false)
  check('M: and the column list', await p.locator('.pqv-picker').isVisible(), false)
  check('M: the table stays, with its filters', await p.locator('.pqv-hcell input').first().isVisible(), true)
  check('M: the corner button shows it is on', await p.locator('.pqv-corner').getAttribute('aria-pressed'), 'true')
  await p.keyboard.press('e')
  const em = await p.evaluate(() => {
    const pop = document.querySelector('.pqv-exportmenu')
    if (!pop) return null
    const r = pop.getBoundingClientRect()
    const root = document.querySelector('.pqv').getBoundingClientRect()
    return r.top >= root.top && r.left >= root.left && r.right <= root.right + 1
  })
  check('E in minimal view opens Export from the corner', em, true)
  await p.keyboard.press('Escape')
  await p.locator('.pqv-corner').click()
  check('the corner button brings the toolbar back', await p.locator('.pqv-toolbar').isVisible(), true)

  // command palette
  await p.locator('.pqv-scroller').focus()
  await p.keyboard.press('Control+k')
  check('Ctrl+K opens the palette', await p.locator('.pqv-palette').isVisible(), true)
  await p.keyboard.type('theme vintage')
  await p.keyboard.press('Enter')
  check('palette: Theme: Vintage', await g(() => document.querySelector('.pqv').dataset.theme), 'vintage')
  check('palette closes after running', await p.locator('.pqv-palette').count(), 0)
  await p.keyboard.press('Control+k')
  await p.keyboard.type('go to column measure_07')
  await p.keyboard.press('Enter')
  await p.waitForTimeout(400)
  check('palette: Go to column shows and selects it', (await cur() || '').endsWith(':measure_07'), true)
  await p.keyboard.press('Control+k')
  await p.keyboard.type('#120')
  check('palette: a number offers Go to row', await p.locator('.pqv-palette-item[aria-selected="true"] .pqv-palette-label').innerText(), 'Go to row 120')
  await p.keyboard.press('Enter')
  check('palette: Go to row', await g(() => document.querySelector('.pqv').plank.grid.range().row), 119)
  await p.keyboard.press('Control+k')
  await p.keyboard.press('Escape')
  check('Esc closes the palette', await p.locator('.pqv-palette').count(), 0)
  await g(() => document.querySelector('.pqv').plank.appearance.reset())
  await ctx.close()
}

// ---- opening files: tabs, drag and drop, errors, the blank page ------------------------
{
  const { mkdtempSync, writeFileSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { buildColumn } = await import('../src/store.js')
  const { toXLSX } = await import('../src/export.js')
  const dir = mkdtempSync(path.join(tmpdir(), 'pqv-open-'))
  const csv = path.join(dir, 'people.csv')
  writeFileSync(csv, 'name,age,joined,active\nAda,36,2024-01-05,TRUE\nGrace,NA,2023-12-31,FALSE\n"Lin, Q",41,,TRUE\n')
  const tsv = path.join(dir, 'plain.tsv')
  writeFileSync(tsv, 'a\tb\n1\tx\n2\ty\n')
  const xlsx = path.join(dir, 'book.xlsx')
  const xcols = [buildColumn('n', [1, 2, 3]), buildColumn('when', [Date.UTC(2024, 0, 1), Date.UTC(2024, 5, 30), null], { kind: 'date' })]
  writeFileSync(xlsx, Buffer.from(await (await toXLSX(xcols, Uint32Array.of(0, 1, 2), {})).arrayBuffer()))
  const zstd = path.join(root, 'srcjs/test/fixtures/zstd.parquet')
  const xls = path.join(dir, 'old.xls')
  writeFileSync(xls, 'not really excel')

  const ctx = await browser.newContext({ viewport: { width: 1440, height: 860 }, colorScheme: 'light' })
  const p = await ctx.newPage()
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(url)
  await ready(p)
  const shown = '.pqv-shell > .pqv:not([hidden])'
  const tabNames = () => p.locator(`${shown} .pqv-tab`).allInnerTexts()
  const openWith = async (files, how = 'key') => {
    const chooser = p.waitForEvent('filechooser')
    if (how === 'key') {
      await p.locator(`${shown} .pqv-scroller`).focus()
      await p.keyboard.press('o')
    } else await p.locator(`${shown} .pqv-pref-open`).click()
    await (await chooser).setFiles(files)
  }
  const waitTabs = (k) => p.waitForFunction((k) => document.querySelectorAll('.pqv-shell > .pqv').length === k &&
    document.querySelector('.pqv-shell').plank.timings && document.querySelector('.pqv-shell').plank.timings.firstTable, k, { timeout: 15000 })
  const activeApi = (fn) => p.evaluate(fn)

  await openWith([csv])
  await waitTabs(2)
  check('open: the file becomes a second tab', (await tabNames()).join('|'), 'Plank demo|people.csv')
  check('open: tabs show once there are two', await p.locator(`${shown} .pqv-tabs`).isVisible(), true)
  check('tabs sit at the foot, under the table', await p.evaluate((sel) => {
    const root = document.querySelector(sel)
    const strip = root.querySelector('.pqv-tabs').getBoundingClientRect()
    const table = root.querySelector('.pqv-scroller').getBoundingClientRect()
    return strip.top >= table.bottom - 1 && Math.abs(strip.bottom - root.getBoundingClientRect().bottom) <= 2
  }, shown), true)
  check('messages stay above the tabs', await p.evaluate((sel) => {
    const root = document.querySelector(sel)
    const toast = root.querySelector('.pqv-toast')
    return !toast || toast.hidden || toast.getBoundingClientRect().bottom <= root.querySelector('.pqv-tabs').getBoundingClientRect().top
  }, shown), true)
  check('open: its rows are counted', await p.locator(`${shown} .pqv-status`).innerText(), '3 rows')
  check('open: CSV column types are guessed', await activeApi(() => document.querySelector('.pqv-shell').plank.ds.fields.map((f) => f.tag).join()), 'chr,int,date,lgl')
  check('open: quoted text with a comma survives', await activeApi(async () => {
    const api = document.querySelector('.pqv-shell').plank
    const col = await api.ds.column('name')
    return col.levels ? col.levels[col.codes[2]] : null
  }), 'Lin, Q')
  await p.locator(`${shown} .pqv-tab`).first().click()
  check('tabs: no stale "Reading" message left on the first tab', await p.evaluate(() =>
    Array.from(document.querySelectorAll('.pqv-shell > .pqv:first-child .pqv-toast')).every((t) => t.hidden)), true)
  check('tabs: switching back shows the demo', await p.locator(`${shown} .pqv-status`).innerText(), `${expected.total.toLocaleString('en-US')} rows`)

  await openWith([tsv, xlsx, zstd], 'button')
  await waitTabs(5)
  await p.waitForFunction(() => document.querySelector('.pqv-shell').plank.ds.n === 5, null, { timeout: 15000 })
  check('open: several files at once, each a tab', (await tabNames()).join('|'), 'Plank demo|people.csv|plain.tsv|book.xlsx|zstd.parquet')
  check('open: zstd parquet decodes', await p.locator(`${shown} .pqv-status`).innerText(), '5 rows')
  await p.locator(`${shown} .pqv-tab`, { hasText: 'book.xlsx' }).click()
  check('open: Excel dates keep their type', await activeApi(() => document.querySelector('.pqv-shell').plank.ds.fields.map((f) => f.tag).join()), 'int,date')

  // undo stays with its tab
  await p.locator(`${shown} .pqv-search`).fill('2')
  await p.waitForTimeout(400)
  await p.locator(`${shown} .pqv-scroller`).focus()
  await p.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z')
  await p.waitForTimeout(200)
  check('undo acts on the tab in view', await p.locator(`${shown} .pqv-search`).inputValue(), '')
  check('other tabs are untouched', await p.evaluate(() => document.querySelector('.pqv').plank.state.search), '')

  // closing a tab
  await p.locator(`${shown} .pqv-tabwrap-on .pqv-tabclose`).click()
  check('close: the tab goes', (await tabNames()).join('|'), 'Plank demo|people.csv|plain.tsv|zstd.parquet')
  check('close: the first tab cannot be closed', await p.locator(`${shown} .pqv-tabwrap`).first().locator('.pqv-tabclose').count(), 0)

  // drop a file
  await p.evaluate(() => {
    const dt = new DataTransfer()
    dt.items.add(new File(['k,v\n1,a\n2,b\n'], 'dropped.csv', { type: 'text/csv' }))
    const shell = document.querySelector('.pqv-shell')
    shell.dispatchEvent(new DragEvent('dragenter', { dataTransfer: dt, bubbles: true, cancelable: true }))
    shell.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }))
  })
  await waitTabs(5)
  check('drop: a dropped file opens as a tab', (await tabNames()).at(-1), 'dropped.csv')
  check('drop: the hint goes away', await p.locator('.pqv-drop').count(), 0)

  // a file that cannot be read
  await openWith([xls])
  await p.waitForSelector(`${shown} .pqv-toast-bad`)
  check('open: an old .xls file says why it cannot be read', /Could not open old\.xls: .*\.xls/.test(await p.locator(`${shown} .pqv-toast`).innerText()), true)
  check('open: no tab for it', await p.locator('.pqv-shell > .pqv').count(), 5)

  // the blank page
  await p.evaluate(() => window.Plank.mount(document.querySelector('.pqv-shell'), { title: 'Open data' }))
  check('blank: a page that opens files', await p.locator('.pqv-blank').isVisible(), true)
  check('blank: titled', await p.locator('.pqv-blank-title').innerText(), 'Open data')
  const chooser = p.waitForEvent('filechooser')
  await p.locator('.pqv-blank-open').click()
  await (await chooser).setFiles([csv])
  await waitTabs(1)
  check('blank: the file replaces it', await p.locator('.pqv-blank').count(), 0)
  check('blank: one tab, no tab strip', await p.locator(`${shown} .pqv-tabs`).isVisible(), false)
  check('blank: the opened file can be closed again', await p.evaluate(() => document.querySelector('.pqv-shell').pqshell.tabs[0].closable), true)
  await p.evaluate(() => document.querySelector('.pqv-shell').pqshell.closeTab(0))
  check('blank: closing the last file brings the blank page back', await p.locator('.pqv-blank').isVisible(), true)
  await ctx.close()
}

// ---- password protection ------------------------------------------------------
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: 'light' })
  const p = await ctx.newPage()
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(pathToFileURL(path.join(root, 'examples/demo-locked.html')).href)
  await p.waitForSelector('.pqv-lock')
  check('locked: asks for the password', await p.locator('.pqv-lock-input').isVisible(), true)
  check('locked: shows the title only', await p.locator('.pqv-lock-title').innerText(), 'Locked demo')
  check('locked: no table before unlocking', await p.locator('.pqv-toolbar, .pqv-scroller').count(), 0)
  check('locked: the password box has the focus', await p.evaluate(() => document.activeElement.classList.contains('pqv-lock-input')), true)
  await p.locator('.pqv-lock-input').fill('not it')
  await p.keyboard.press('Enter')
  await p.waitForFunction(() => /Wrong password/.test(document.querySelector('.pqv-lock-msg').textContent), null, { timeout: 15000 })
  check('locked: a wrong password is refused', await p.locator('.pqv-lock-msg').innerText(), 'Wrong password. Try again.')
  await p.locator('.pqv-lock-input').fill('plank test')
  await p.locator('.pqv-lock-btn').click()
  await ready(p)
  check('unlocked: the lock goes', await p.locator('.pqv-lock').count(), 0)
  check('unlocked: the hidden WHERE query applies', await p.locator('.pqv-status').innerText(),
    `${expected.locked_west.toLocaleString('en-US')} of ${expected.locked_rows.toLocaleString('en-US')} rows`)
  check('unlocked: the hidden notes show', await p.locator('.pqv-notes').innerText(), 'Protected notes')
  check('unlocked: factor levels came through', await p.evaluate(async () => {
    const col = await document.querySelector('.pqv').plank.ds.column('state')
    return col.factor === true || !!col.levels
  }), true)
  await p.locator('.pqv-toolbar .pqv-btn', { hasText: 'Views' }).click()
  check('unlocked: views are kept for the session only', await p.locator('.pqv-views-group').last().textContent(), 'Saved until the page is closed')
  await p.keyboard.press('Escape')
  await p.locator('.pqv-pcalc').click()
  check('unlocked: formulas are kept for the session only', (await p.locator('.pqv-calcpanel .pqv-opt-note').textContent()).includes('Formulas are kept until the page is closed'), true)
  await p.locator('.pqv-calcpanel').getByLabel('Formula', { exact: true }).fill('age * 2')
  await p.locator('.pqv-calcpanel .pqv-primary').click()
  await p.waitForTimeout(700 * slow)
  check('unlocked: a calculated column works', await p.evaluate(() => document.querySelector('.pqv').plank.state.cols.at(-1).name), 'calc')
  check('unlocked: nothing about the data in browser storage', await p.evaluate(() =>
    Object.keys(window.localStorage).filter((k) => /^plank\.(marks|views|calc)\./.test(k)).length), 0)
  await ctx.close()
}

// ---- text colour ------------------------------------------------------------------
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: 'light' })
  const p = await ctx.newPage()
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(url)
  await ready(p)
  const cellColor = () => p.locator('.pqv-rows:not(.pqv-pinrows) .pqv-row .pqv-cell').first().evaluate((e) => getComputedStyle(e).color)
  const pick = async (group, value) => {
    if (!(await p.locator('.pqv-appearance').isVisible())) await p.locator('.pqv-header .pqv-pref-look').click()
    await p.locator(`.pqv-appearance .pqv-ap-group[aria-label="${group}"] .pqv-ap-choice[data-value="${value}"]`).click()
  }
  const before = await cellColor()
  await pick('Text colour', 'navy')
  check('text colour: navy on a light theme', await cellColor(), 'rgb(30, 58, 138)')
  check('text colour: the accent is unchanged', await p.locator('.pqv').evaluate((e) => getComputedStyle(e).getPropertyValue('--pqv-accent').trim()), '#1d5fd1')
  await pick('Accent colour', 'green')
  check('text colour and accent are separate choices', [await cellColor(), await p.locator('.pqv').evaluate((e) => getComputedStyle(e).getPropertyValue('--pqv-accent').trim())].join(' '), 'rgb(30, 58, 138) #2b7a3a')
  await pick('Theme', 'dark')
  check('text colour: a light shade on a dark theme', await cellColor(), 'rgb(191, 219, 254)')
  await pick('Theme', 'starship')
  await pick('Text colour', 'amber')
  check('text colour: amber on Starship', await cellColor(), 'rgb(255, 176, 46)')
  if (storage) {
    await p.reload()
    await ready(p)
    check('text colour survives a reload', await cellColor(), 'rgb(255, 176, 46)')
  }
  await p.locator('.pqv-header .pqv-pref-look').click()
  await p.locator('.pqv-appearance .pqv-link', { hasText: 'Reset to defaults' }).click()
  check('reset brings back the theme text colour', await cellColor(), before)
  await ctx.close()
}

// ---- Clear filters appears beside the search without moving anything ----------
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 860 }, colorScheme: 'light' })
  const p = await ctx.newPage()
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(url)
  await ready(p)
  const xs = () => p.evaluate(() => Array.from(document.querySelectorAll('.pqv-tright button, .pqv-searchgroup > *'))
    .map((b) => Math.round(b.getBoundingClientRect().left)).join())
  const before = await xs()
  await p.locator('.pqv-hcell[data-name="age"] input').first().fill('40')
  await p.waitForTimeout(400)
  const clear = p.locator('.pqv-btn', { hasText: 'Clear filters' })
  check('Clear filters shows once a filter is set', await clear.isVisible(), true)
  check('nothing else moves when it shows', await xs(), before)
  const pos = await p.evaluate(() => {
    const r = (s) => document.querySelector(s).getBoundingClientRect()
    return { clear: r('.pqv-clear'), not: Array.from(document.querySelectorAll('.pqv-searchgroup .pqv-toggle')).at(-1).getBoundingClientRect(), undo: r('.pqv-undo') }
  })
  check('it sits right of NOT and left of undo', pos.clear.left >= pos.not.right && pos.clear.right <= pos.undo.left && Math.abs(pos.clear.top - pos.not.top) < 4, true)
  await clear.click()
  await p.waitForTimeout(300)
  check('nothing moves when it goes again', await xs(), before)
  // narrow: it shares the search's row
  await p.setViewportSize({ width: 375, height: 760 })
  await p.locator('.pqv-hcell[data-name="age"] input').first().fill('40')
  await p.waitForTimeout(400)
  const row = await p.evaluate(() => {
    const s = document.querySelector('.pqv-searchgroup').getBoundingClientRect()
    const c = document.querySelector('.pqv-clear').getBoundingClientRect()
    return Math.abs(s.top - c.top) < 6 && c.right <= window.innerWidth
  })
  check('narrow: Clear filters on the search row', row, true)
  await ctx.close()
}

// ---- copy column names as c("a", "b") -------------------------------------------
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 860 }, colorScheme: 'light' })
  if (engine === 'chromium') await ctx.grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => {})
  const p = await ctx.newPage()
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(url)
  await ready(p)
  // record what is copied, in any browser
  await p.evaluate(() => {
    window.__copied = []
    if (navigator.clipboard) navigator.clipboard.writeText = (t) => { window.__copied.push(t); return Promise.resolve() }
    const exec = document.execCommand.bind(document)
    document.execCommand = (cmd, ...rest) => {
      if (cmd === 'copy') window.__copied.push(document.activeElement && document.activeElement.value)
      return exec(cmd, ...rest)
    }
  })
  const copied = () => p.evaluate(() => window.__copied.at(-1))
  if (!(await p.locator('.pqv-picker').isVisible())) {
    await p.locator('.pqv-toolbar .pqv-btn').first().click() // open the column list
    await p.waitForTimeout(200)
  }
  const shown = await p.evaluate(() => document.querySelector('.pqv').plank.picker.selected())
  const rv = (names) => 'c(' + names.map((n) => `"${n}"`).join(', ') + ')'
  const topCopy = p.locator('.pqv-ptop > .pqv-pactions:not(.pqv-pfound) .pqv-pcopy')
  check('copy button beside the selected count', await topCopy.count(), 1)
  check('  labelled with its count', await topCopy.getAttribute('aria-label'), `Copy the ${shown.length} column names in the table, in table order as c("…")`)
  await topCopy.click()
  await p.waitForTimeout(150)
  check('  copies every column in the table as c(...)', await copied(), rv(shown))
  check('  and says so', await p.locator('.pqv-selinfo').innerText().catch(() => ''), `Copied ${shown.length} column names`)
  // a search: the In table heading copies the matching columns in the table,
  // the search strip copies every match
  await p.locator('.pqv-ptop .pqv-input').fill('inc')
  await p.waitForTimeout(150)
  const found = await p.evaluate(() => document.querySelector('.pqv').plank.picker.foundNames())
  const inTable = await p.evaluate(() => document.querySelector('.pqv').plank.picker.groupTargets().inTable)
  check('the search finds columns', found.length > 0, true)
  await p.locator('.pqv-pgroup .pqv-pcopy').first().click()
  await p.waitForTimeout(150)
  check('In table copy: the matching columns in the table', await copied(), rv(inTable))
  await p.locator('.pqv-pfound .pqv-pcopy').click()
  await p.waitForTimeout(150)
  check('search strip copy: every matching column', await copied(), rv(found))
  await ctx.close()
}

// ---- controls at the bottom ----------------------------------------------------------
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 860 }, colorScheme: 'light' })
  const p = await ctx.newPage()
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(url)
  await ready(p)
  const look = p.locator('.pqv-header .pqv-pref-look')
  await look.click()
  await p.locator('.pqv-appearance .pqv-ap-group[aria-label="Controls"] .pqv-ap-choice[data-value="bottom"]').click()
  await p.waitForTimeout(250)
  check('Controls: bottom is set', await p.locator('.pqv').getAttribute('data-controls'), 'bottom')
  const r = (s) => p.locator(s).first().boundingBox()
  const grid = await r('.pqv-gridwrap')
  const tb = await r('.pqv-toolbar')
  const head = await r('.pqv-header')
  check('the toolbar sits below the table', tb.y >= grid.y + grid.height - 1, true)
  check('the title band sits below the toolbar', head.y >= tb.y + tb.height - 1, true)
  check('the table starts near the top', grid.y < 40, true)
  {
    const pb = await r('.pqv-appearance')
    const lb = await look.boundingBox()
    check('the Appearance window follows its button and opens above it', pb.y + pb.height <= lb.y + 1 && pb.y >= 0, true)
  }
  await p.keyboard.press('Escape')
  await p.locator('.pqv-toolbar .pqv-btn', { hasText: 'Export' }).click()
  {
    const pb = await r('.pqv-exportmenu')
    const eb = await p.locator('.pqv-toolbar .pqv-btn', { hasText: 'Export' }).boundingBox()
    check('Export opens above its button', pb.y + pb.height <= eb.y + 1 && pb.y >= 0, true)
  }
  await p.keyboard.press('Escape')
  await p.locator('.pqv-toolbar .pqv-viewsbtn').click()
  {
    const pb = await r('.pqv-pop')
    const vb = await p.locator('.pqv-toolbar .pqv-viewsbtn').boundingBox()
    check('Views opens above its button', pb.y + pb.height <= vb.y + 1 && pb.y >= 0, true)
  }
  await p.keyboard.press('Escape')
  if (shots) await p.screenshot({ path: `${shots}/${engine}-30-controls-bottom.png` })
  await p.reload()
  await ready(p)
  const storageOk = await p.evaluate(() => { try { localStorage.setItem('plank.t', '1'); return true } catch { return false } })
  if (storageOk) check('Controls: bottom is remembered', await p.locator('.pqv').getAttribute('data-controls'), 'bottom')
  // an old Terminal choice opens as Starship
  if (storageOk) {
    await p.evaluate(() => localStorage.setItem('plank.theme', 'terminal'))
    await p.reload()
    await ready(p)
    check('a saved Terminal theme opens as Starship', await p.locator('.pqv').getAttribute('data-theme'), 'starship')
    if (shots) await p.screenshot({ path: `${shots}/${engine}-31-starship-bottom.png` })
  }
  await p.locator('.pqv-header .pqv-pref-look').click()
  await p.locator('.pqv-appearance .pqv-link', { hasText: 'Reset to defaults' }).click()
  check('reset puts the controls back on top', await p.locator('.pqv').getAttribute('data-controls'), 'top')
  await ctx.close()
}

// ---- fine-tuning: decor, shapes, controls font, contrast ---------------------------
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 860 }, colorScheme: 'light' })
  const p = await ctx.newPage()
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(url)
  await ready(p)
  const root = p.locator('.pqv')
  const lookOpen = async () => {
    if (!(await p.locator('.pqv-appearance').isVisible())) await p.locator('.pqv-header .pqv-pref-look').click()
  }
  const pick = async (group, value) => {
    await lookOpen()
    const more = p.locator('.pqv-ap-more')
    if (!(await more.evaluate((e) => e.open))) await p.locator('.pqv-ap-more-sum').click()
    await p.locator(`.pqv-appearance .pqv-ap-group[aria-label="${group}"] .pqv-ap-choice[data-value="${value}"]`).click()
    await p.waitForTimeout(100)
  }
  const css = (sel, prop) => p.locator(sel).first().evaluate((e, k) => getComputedStyle(e)[k], prop)
  const btn = '.pqv-toolbar > .pqv-btn'
  await lookOpen()
  check('More options starts folded', await p.locator('.pqv-ap-more').evaluate((e) => e.open), false)
  await p.locator('.pqv-ap-more-sum').click()
  check('  and opens', await p.locator('.pqv-ap-group[aria-label="Decor"]').isVisible(), true)
  check('every setting starts at the theme\'s own', (await p.locator('.pqv-ap-more [aria-checked="true"]').evaluateAll((els) => els.map((e) => e.dataset.value))).join(), 'theme,theme,theme,normal')
  // Starship, then decor off: no elbow, plain buttons
  await p.locator('.pqv-appearance .pqv-ap-group[aria-label="Theme"] .pqv-ap-choice[data-value="starship"]').click()
  check('Starship: decor on by default', await root.getAttribute('data-decor'), 'on')
  check('  elbow on the title band', parseFloat(await css('.pqv-header', 'borderLeftWidth')) >= 12, true)
  await pick('Decor', 'off')
  check('Decor off: no elbow', parseFloat(await css('.pqv-header', 'borderLeftWidth')) < 2, true)
  check('Decor off: buttons not filled lilac', await css(btn, 'backgroundColor') !== 'rgb(204, 153, 204)', true)
  check('Decor off: Starship keeps its pill shapes', parseFloat(await css(btn, 'borderTopLeftRadius')) >= 12, true)
  if (shots) await p.screenshot({ path: `${shots}/${engine}-32-starship-plain.png` })
  // Classic with decor on
  await p.locator('.pqv-appearance .pqv-ap-group[aria-label="Theme"] .pqv-ap-choice[data-value="classic"]').click()
  await pick('Decor', 'on')
  check('Classic + Decor on: elbow', parseFloat(await css('.pqv-header', 'borderLeftWidth')) >= 12, true)
  check('  in the accent colour', await css('.pqv-header', 'borderLeftColor'), 'rgb(29, 95, 209)')
  if (shots) await p.screenshot({ path: `${shots}/${engine}-33-classic-decor.png` })
  await pick('Decor', 'theme')
  // shapes
  await pick('Shapes', 'pill')
  check('Shapes: pill', parseFloat(await css(btn, 'borderTopLeftRadius')) >= 12, true)
  await pick('Shapes', 'square')
  check('Shapes: square', parseFloat(await css(btn, 'borderTopLeftRadius')) <= 3, true)
  // controls font
  await pick('Controls font', 'condensed')
  check('Controls font: condensed capitals', await css(btn, 'textTransform'), 'uppercase')
  await pick('Controls font', 'serif')
  check('Controls font: serif', /Georgia|Palatino|serif/i.test(await css(btn, 'fontFamily')) && (await css(btn, 'textTransform')) !== 'uppercase', true)
  check('  the table font is its own setting', await root.evaluate((e) => e.classList.contains('pqv-mono')), true)
  // contrast
  const line = () => css('.pqv-toolbar', 'borderBottomColor')
  const normal = await line()
  await pick('Contrast', 'high')
  const high = await line()
  await pick('Contrast', 'soft')
  const soft = await line()
  // rgb(0-255) or color(srgb 0-1) as the browser reports a mixed colour
  const lum = (c) => { const m = c.match(/[\d.]+/g).map(Number); const k = c.startsWith('color(') ? 255 : 1; return (m[0] + m[1] + m[2]) * k }
  check('Contrast: high lines are darker, soft lighter (light theme)', lum(high) < lum(normal) && lum(soft) > lum(normal), true)
  await p.locator('.pqv-appearance .pqv-link', { hasText: 'Reset to defaults' }).click()
  check('reset clears the fine-tuning', [await root.getAttribute('data-decor'), await root.getAttribute('data-shape'), await root.getAttribute('data-uifont'), await root.getAttribute('data-contrast')].join(), 'off,,,normal')
  await p.keyboard.press('Escape')
  // settings saved under the old name (pqview.*) carry over
  const storageOk = await p.evaluate(() => { try { localStorage.setItem('plank.t', '1'); return true } catch { return false } })
  if (storageOk) {
    await p.evaluate(() => {
      for (const k of Object.keys(localStorage)) if (k.startsWith('plank.')) localStorage.removeItem(k)
      localStorage.setItem('pqview.theme', 'vintage')
    })
    await p.reload()
    await ready(p)
    check('a theme saved by pqview carries over to Plank', await root.getAttribute('data-theme'), 'vintage')
  }
  await ctx.close()
}

check('no console errors', errors.length, 0)
if (errors.length) console.log(errors.slice(0, 5).join('\n'))
const passed = results.filter(Boolean).length
console.log(`\n${engine}: ${passed}/${results.length} checks passed`)
await browser.close()
process.exit(passed === results.length ? 0 : 1)
