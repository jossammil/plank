# plank 0.23.0

* **QR codes: text to a phone without a network.** Press `Q` to show the
  selected cells as a QR code, or the whole filtered table when nothing is
  selected. **Export** and the command palette have it too. Longer text plays as
  moving codes.
* **Any phone** can read them with its camera: the code is a link to a small
  page that shows the text with a **Copy** button. The text is in the part of
  the link that browsers do not send to the website. Twiddle's **Scan** reads
  them on an iPhone. **Plain text, without a link** is there for scanners that
  just show the text.
* **For pages that embed Plank:** `qrCode: false` leaves QR codes out. They are
  on otherwise; `apiVersion` is still 1.

# plank 0.22.0

* **Views keep a cross-table.** **Save view**, in a cross-table's tab, saves
  its setup with the columns and filters of its data: the two columns and how
  they are grouped, the figure, the totals and the order. Opening the view
  opens the cross-table again. The Views window can also save one with a view,
  or leave it out.
* **From R:** `plank_view(cross_table = c("region", "year"))`, or a list such as
  `list(rows = "region", columns = "year", show = "mean", value = "income",
  sort = "-total")`. **Copy as R code** writes it.
* Views opened one after another use the same cross-table tab.

# plank 0.21.0

* **Views keep the formulas they need.** A saved view brings back its
  calculated columns, even ones deleted since. If a column of the same name has
  another formula by then, the view's replaces it and says so; undo brings the
  other back.
* **From R:** `plank_view(calculated = c(income_k = "income / 1000"))` adds
  calculated columns to a view. Its other arguments can use them. The browser
  works them out, so the data in R does not change.
* **Copy as R code** writes the formulas too, with the filters and sorting that
  use them. It still leaves out marks, and columns worked out from marks, with
  a comment saying so.
* Longer messages in the header stay long enough to read.

# plank 0.20.0

* **Formulas can use calculated columns and marks,** not only the file's own
  columns. The new column is worked out again whenever a formula or a mark it
  uses changes, and keeps its filter. **Insert a column** lists them too.
* Marks that are numbers count as numbers where one is needed, as in
  `MEAN(rating_1, rating_2)` or `rating >= 3`; other marks count as missing
  there. The WHERE query does the same.
* Renaming a column updates the formulas that use it. Deleting one that others
  need says which would stop working, and asks first. A formula that would go
  round in a circle is refused.
* A new column's name can no longer match another in all but upper and lower
  case, because formulas and the WHERE query could not tell them apart.

# plank 0.19.0

* **Calculated columns.** **+ Calculated column**, at the top of the column
  list or in the command palette, adds a column from a formula such as
  `income / 1000` or `IF(age >= 65, 'Older', 'Younger')`. The first rows show
  as you type, and mistakes are explained.
* The new column, marked *fx*, sorts, filters, counts, cross-tabulates and
  exports like any other. Open it in the column list to change its formula or
  delete it; undo covers both.
* Formulas are saved in the browser with your marks, for that data set only,
  and kept in memory only for password-protected files. They use the file's
  own columns, not marks or other calculated columns.
* **New functions,** in formulas and in the WHERE query: `ROUND`, `SQRT`,
  `LOG` (natural, or `LOG(x, 10)`), `IF(condition, a, b)`, and `SUM`, `MEAN`,
  `MIN` and `MAX` across two or more columns, which skip missing values.
* **Dates add and subtract in days:** `end - start`, `visit_date + 7`,
  `visit_date - '2024-01-01'`. Other arithmetic on dates is now refused; it
  used to work on milliseconds.
* **Copy as R code** in Views leaves out marks and calculated columns, which
  are not in your R data, with a comment saying what was left out.
* Renaming a marker column keeps it pinned, and a WHERE query that used the
  old name says so.
* For pages that embed Plank: `getColumns()` gives each column a `calculated`
  flag. `Plank.apiVersion` stays 1.

# plank 0.18.0

* **Cross-table.** The new **Cross-table** button in the Counts panel opens a
  tab with one column's values down the side, another's across the top, and
  totals on both. Cells show the number of rows, a share of the row, the
  column or all rows, or the mean, median, sum, minimum or maximum of a number
  column. It is also in the command palette.
* It follows the filters of the tab it came from. Click any figure or total to
  see its rows there; **Undo filter** in the cross-table takes that back.
* Totals come from the rows themselves, so a total mean is the mean of every
  row, not of the means above it. They can be switched off.
* Click a heading to sort by it. **Copy** and **CSV** give the whole table, and
  **Open as table** makes it an ordinary tab to filter or export.
* Undo and redo keys now act on the open tab only. With several tabs open they
  could also change the others.
* For pages that embed Plank: `crossTable: false` in `Plank.mount()`'s options
  leaves cross-tables out. Unless given, it follows `allowOpen`. Each of
  `tabs`, and what `onChange()` reports, now has a `kind`: `'table'` or
  `'crossTable'`. While a cross-table is open, `getColumns()` and `getRows()`
  give its figures and `getView()` is `null`, because its rows are not rows of
  the data. `Plank.apiVersion` stays 1.

# plank 0.17.0

* **Summary row.** The new **Summary** button (or the `S` key) shows a row at
  the foot of the table with a figure for each column: the mean of numbers,
  the share TRUE of logical columns, the earliest date, the number of distinct
  values of text. It covers the rows your filters keep and follows them.
* Click a figure to see all of that column's: mean, median, sum, minimum,
  maximum, missing and distinct. Choose one to show it instead, or none. Undo
  takes a choice back, and saved views keep the row and its figures.
* The row works in the minimal view and with pinned columns. It is never part
  of a copy or an export. Whether it shows is remembered in the browser.
* From R: `plank(df, summary = TRUE)`, or `summary = c(income = "median")` to
  choose some columns' figures; `plank_view(summary = )` for a view.
* A menu opened on a cell right after scrolling, such as a mark's, no longer
  closes by itself.
* For pages that embed Plank: `Plank.mount(el, { summary: true })` starts with
  the row on, or `{ summary: { income: 'median' } }`. `Plank.apiVersion` stays 1.

# plank 0.16.1

* The counts beside the values in a column's checklist now follow your other
  filters, the search and the WHERE query. The column's own ticks are left
  out, so a value you have not ticked still shows how many rows it would
  bring back. Values with no rows left stay in the list, dimmed. The number
  of missing values in a column's filter options works the same way.
* The `.*` button beside "Find value" in a checklist is no longer cut off.

# plank 0.16.0

## For pages that embed Plank

* The handle `Plank.mount()` returns now says what is on screen, after the
  reader's filters, search, sort and column choices: `getView()` (row
  numbers), `getColumns()` (names and types) and `getRows({ start, limit })`
  (the values, in the form `openTable()` takes).
* `onChange(fn)` calls `fn` when that changes, and returns a function that
  stops it.
* `Plank.apiVersion` stays 1: nothing that worked before changed.

## Speed

* Sorting a long table is about six times faster. On 1.5 million rows a click
  on a number column took about 425 ms and now takes under 70 ms, in Chrome
  and Safari's engine. The first sort of a text column still has to rank its
  text, which takes longer (about 1.3 s there); later sorts of it are fast.

# plank 0.15.0

## For pages that embed Plank

* `Plank.mount(el, x, opts)` takes embedding options: `storagePrefix` (keys
  Plank keeps in the browser; default `"plank."`), `remember = false` (save
  nothing, so the options passed in always apply) and `allowOpen = false`
  (no "+" tab, Open button, O key or file drop).
* `Plank.mount()` returns a documented handle: `ready`, `openFiles()`,
  `openTable()`, `setTheme()`, `setMinimal()`, `tabs`, `active`,
  `activate()`, `closeTab()`, `storedItems()`, `clearSaved()` and
  `destroy()`. `setTheme()` and `setMinimal()` change open viewers without
  saving anything.
* `openTable()` opens a table passed in as columns or rows, typed or not,
  without writing it as parquet first.
* `Plank.storedItems()` and `Plank.clearStored()` list and clear what Plank
  keeps under a prefix.
* `Plank.ui` offers the "local" badge, a light/dark button and a reset
  button, with Plank's icons and sizes, for an embedding page's header.
* `Plank.version` and `Plank.apiVersion` (1) report what is loaded.
* `element.pqshell` and `element.plank` still work, but they are internals;
  use the handle.

## Fixes

* Tabs opened in the browser now take the `minimal` and `top_offset` choices
  from R, as the first tab does.
* `plank.migrated` is written only when there were old pqview settings to
  copy.

## Other changes

* A "Clear what Plank saved in this browser…" command in the palette
  (Ctrl/Cmd+K) removes appearance choices, marks and saved views, and
  resets the open tabs.
* The blank viewer page shows the "local" badge: what the page has
  contacted and what it keeps in this browser.

# plank 0.14.0

* Renamed from pqview. Saved settings, marks and views carry over.
