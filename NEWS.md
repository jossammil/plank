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
