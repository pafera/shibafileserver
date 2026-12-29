import {
  AppURL, ARCHIVES, BOOKS, DOCUMENTS, EXECUTABLES, gLastBatchFailures,
  gSelection, gURLBase, NormalizeDirPath, PRESENTATIONS, SOURCECODE,
  SPREADSHEETS, StripURLBase, TEXTFILES, WEBPAGES,
} from './00_globals.js';
import { RegisterAction } from './00a_actions.js';
import { PluralWord, T } from './00b_i18n.js';
import {
  BuildAlternateViewHTML, LazyBundleLoaded, LoadLazyBundle,
  SizeFilmstrip,
} from './00c_lazy.js';
import {
  ApplyPaneStateToURL, LoadUIState, ReadPaneStateFromURL,
  UpdateDocumentTitle,
} from './01_state.js';
import { E, HumanBytes, IsString, SplitFileName, TimeDiffString, UTCToLocal } from './03_utils.js';
import { AddHandler, EncodeEntities, html, HTMLString, raw } from './04_dom.js';
import { API } from './05_api.js';
import { ClearNameFilter, SemanticTitle, Toast } from './07_search.js';
import { Login, ToggleSort, ToggleView } from './08_sort_view.js';
import { OnImageClick, SlideshowEntryKind, SlideshowOpensInCurrentTab } from './09_slideshow.js';
import { DismissBackgroundTask } from './11_streamtask.js';
import { OpenViewer } from './15a_codeviewer.js';
import { OpenThisFile } from './12e_openwith.js';
import { ProcessUploadFiles, UploadFile } from './13_hotkeys_upload.js';
import { OnFileMenu, WireFileRowDragAndDrop, WireUploadDragAndDrop } from './14_drag_menus.js';
import {
  FormatTableSize, IsNarrowScreen, OnSelect, RefreshTrashCount, RefreshTrashCountSoon, RenderActionToolbar,
  SelectToHere, SortComparators, SortFiles, UpdateSelectionCount,
} from './15_render.js';
import { ApplyViewModeClasses, IsAlternateViewMode, ViewModeById } from './16a_viewmodes.js';
import { QuotaStatsText, RefreshQuota } from './16c_quota.js';
import { FlushPendingWatchRefresh } from './17a_livewatch.js';
import { AUDIOS, IMAGES, OFFICE_DOCUMENTS, VIDEOS } from './generated/formats.js';
import { state } from './state.js';

let _shibaWindowScrollAttached;

// Sequence tokens for the two pane listings.
//
// Click folder A, then folder B before A's reply lands, and A's late
// reply used to render A's rows AND push A's URL over B's — so Back went
// to the wrong place too. Neither load function had any guard at all
// (the only AbortControllers in the tree are per-call timeouts in
// 05_api.js and the search/slideshow controllers), so the last reply to
// ARRIVE won rather than the last request to be MADE.
//
// Two counters rather than one, deliberately: the two panes write
// disjoint state (`currentpath`/`currentdirs`/`currentfiles` against
// `gOtherPath`/`gOtherDirs`/`gOtherFiles`), and RefreshCurrentFolder
// legitimately runs them back to back — a shared counter would make the
// second call cancel the first, which is a regression, not a fix.
let gActiveLoadSeq   = 0;
let gInactiveLoadSeq = 0;


// ====================================================================
// Build the inner HTML for a file list given dir/file arrays and the
// folder path they live under. Both panes of the dual-pane explorer
// and the single-pane RenderFiles() share this helper so that a
// row in the right pane behaves identically to a row in the left.
// `basepath` is the directory whose contents are being rendered —
// used for thumbnail URLs and folder/file href construction.
//
// In dual-pane mode the rows are emitted as a CSS-grid "table" with
// Name / Size / Modified columns instead of the single-pane card
// layout — `tableview` toggles this branch. Class names that the
// selection model and click delegates depend on (.FileEntry,
// .Directory, .FileName, .FileMenu, .MenuElement, .SelectBox,
// .SelectToHereBox) are kept identical so all existing handlers work.
export function UpdateFolderStats(dirCount, fileCount, totalSize)
{
  let el = E('.FolderStats');
  if (el)
  {
    let text = dirCount + ' ' + PluralWord(dirCount, 'folder', 'folders') + ' · ' + fileCount + ' ' + PluralWord(fileCount, 'file', 'files') + ' · ' + HumanBytes(totalSize);
    let free = state.freespace;
    if (free > 0) {
      text += ' · ' + HumanBytes(free) + ' ' + T('free');
    }
    text += QuotaStatsText();
    el.textContent = text;
  }
}

// ====================================================================
// True when an entry is filtered out of the listing.
//
// Two filters, one predicate, because every consumer of the listing has
// to agree on which entries exist: the row builders, VisibleEntryCount /
// VisibleEntryNames (the selection model's index), the six alternate
// view modes and the slideshow all ask this function and nothing else.
//
//   1. The hidden-file toggle. Tests the RAW filename, not the
//      displayed one: a search result is '/sub/.hidden', whose first
//      character is '/', and it has always been listed. Keep that.
//   2. The instant-search name filter (gNameFilter), which used to be
//      applied by hiding rendered rows — see the note on gNameFilter in
//      00_globals.js for why that could not work under virtualization.
//      This one tests the DISPLAYED name, since that is what the user
//      is typing against.
export function IsHiddenEntry(entry)
{
  if (entry.filename[0] == '.' && !state.showhiddenfiles)
  {
    return true;
  }

  if (state.gNameFilter && !EntryDisplayName(entry).toLowerCase().includes(state.gNameFilter))
  {
    return true;
  }

  return false;
}

// ====================================================================
// The name an entry is displayed and selected under — `filename` with
// any leading '/' stripped. Both row builders below derive their label
// this way; the selection model, `data-name` and GetSelectedFilePaths
// all key on the same string so they cannot drift apart.
export function EntryDisplayName(entry)
{
  return (entry.filename && entry.filename[0] == '/')
    ? entry.filename.slice(1)
    : entry.filename;
}

// ====================================================================
// The href a row for `name` under `basepath` is emitted with.
//
// Extracted from the two row builders so that anything needing an
// entry's URL without a rendered row to read it off — the slideshow,
// which must cover the whole folder rather than the virtualized window —
// derives it the same way instead of reimplementing the encoding.
//
// `?isattachment=1` is deliberately NOT part of this: that suffix is a
// one-click-download affordance the anchor adds, not the file's address.
export function EntryHref(basepath, name)
{
  let path = EntryPath(basepath, name);
  // Absolute under a mount point: a root-relative name would resolve
  // against '/files' (no trailing slash) as '/name'.
  return gURLBase ? AppURL('/' + path.replace(/^\//, '')) : path;
}

// ` title="..."` for a semantic hit's row (kind, position, excerpt), or ''.
export function SemanticTitleAttr(basepath, name)
{
  let hit = state.gSemanticHits.get(EntryPath(basepath, name));

  return hit ? ` title="${EncodeEntities(SemanticTitle(hit))}"` : '';
}

// The same address WITHOUT the mount point: what the slideshow keeps,
// because its list doubles as the file paths it sends to the API.
export function EntryPath(basepath, name)
{
  return `${basepath != '/' ? '/' + encodeURIComponent(basepath.slice(1)) + '/' : ''}${encodeURIComponent(name)}`;
}

// ====================================================================
// The visible-entry array, derived once per (listing, filter,
// showhidden) rather than re-walked on every call. Virtualization
// windows the EMITTED rows but every caller here used to still walk
// every entry and re-test IsHiddenEntry — including per repainted
// animation frame while scrolling or typing into the instant-search
// filter, where IsHiddenEntry also lowercases a string per entry. In a
// 400,000-entry folder that is up to 400k predicate calls (and 400k
// allocations under the filter) per frame instead of per keystroke.
//
// Cached by identity of the `dirs`/`files` arrays plus the two things
// IsHiddenEntry consults, so a repaint of the SAME listing (scrolling,
// re-measuring) reuses it and only a real navigation, sort or filter
// change recomputes it.
var gVisibleEntriesCache = null;

export function GetVisibleEntries(dirs, files)
{
  var c = gVisibleEntriesCache;

  if (c && c.dirsSrc === dirs && c.filesSrc === files
    && c.filter === state.gNameFilter && c.showhidden === state.showhiddenfiles)
  {
    return c;
  }

  var visdirs  = [];
  var visfiles = [];
  for (let r of dirs)  { if (!IsHiddenEntry(r)) visdirs.push(r); }
  for (let r of files) { if (!IsHiddenEntry(r)) visfiles.push(r); }

  gVisibleEntriesCache = {
    dirsSrc:    dirs,
    filesSrc:   files,
    filter:     state.gNameFilter,
    showhidden: state.showhiddenfiles,
    dirs:       visdirs,
    files:      visfiles,
    count:      visdirs.length + visfiles.length
  };

  return gVisibleEntriesCache;
}

// ====================================================================
// Drop the derived array.
//
// The identity check above cannot see an in-place reorder: SortFiles
// and SortInactiveLikeActive sort the SAME array objects, so a cached
// `vis.files` keeps the pre-sort order and the repaint emits it. Every
// in-place sort of a listing array must call this, or choosing a sort
// option changes `currentsort` and nothing on screen.
export function InvalidateVisibleEntriesCache()
{
  gVisibleEntriesCache = null;
}

// ====================================================================
// Number of entries that will actually be rendered, i.e. after the
// hidden-file filter.
export function VisibleEntryCount(dirs, files)
{
  return GetVisibleEntries(dirs, files).count;
}

// ====================================================================
// Display names of every renderable entry, in the order the rows are
// emitted: directories first, then files, each in current sort order.
//
// This is the selection model's index. Range selection walks it, and
// GetSelectedFilePaths iterates it so the paths it returns keep listing
// order rather than Set insertion order — matching what reading the DOM
// used to produce.
export function VisibleEntryNames(dirs, files)
{
  var vis   = GetVisibleEntries(dirs, files);
  var names = [];
  for (let r of vis.dirs)  { names.push(EntryDisplayName(r)); }
  for (let r of vis.files) { names.push(EntryDisplayName(r)); }
  return names;
}

// ====================================================================
// Names of the active pane's selected entries, in listing order.
export function SelectedEntryNames()
{
  var names = [];
  for (let name of VisibleEntryNames(state.currentdirs, state.currentfiles))
  {
    if (gSelection.has(name)) { names.push(name); }
  }
  return names;
}

// ====================================================================
// The entry name a rendered row stands for.
//
// Reads the `data-name` attribute the row builders emit. Falls back to
// the visible `.FileName` text for any row built before that attribute
// existed (a stale cached bundle), which is what every caller used to
// do. Returns null when the element is not a file row.
export function RowName(el)
{
  if (!el) { return null; }

  var row = el.closest ? el.closest('.FileEntry') : null;

  if (!row) { return null; }

  if (row.hasAttribute && row.hasAttribute('data-name'))
  {
    return row.getAttribute('data-name');
  }

  var namenode = row.querySelector('.FileName');

  return namenode ? namenode.textContent : null;
}

// ====================================================================
// Re-project the selection model onto the rows currently in the DOM.
//
// Used by the selection mutators so they do not have to repaint the
// whole list to show a change. A full repaint does not need this —
// BuildFileListHTML stamps `.Selected` as it emits each row.
//
// Also re-projects the roving-tabindex focus (gFocusedRowName): the two
// walk the same rows, so one pass does both rather than two.
export function ApplySelectionToDOM()
{
  var list = E('.FileList');

  if (!list) { return; }

  var rows = list.querySelectorAll('a.FileEntry');

  for (let row of rows)
  {
    var name     = RowName(row);
    var selected = name !== null && gSelection.has(name);

    row.classList.toggle('Selected', selected);
    row.setAttribute('aria-selected', selected ? 'true' : 'false');
    row.setAttribute('tabindex', RowTabIndex(name, row === rows[0]));
  }
}

// ====================================================================
// Which of two roving-tabindex values a row should carry: '0' for the
// one row a Tab press should land on, '-1' for every other rendered
// row. `gFocusedRowName` wins once ArrowUp/ArrowDown has set it;
// before that, the first row is the Tab target, matching how a fresh
// listing behaves today (Tab reaches the first row).
export function RowTabIndex(name, isFirst)
{
  if (state.gFocusedRowName !== null)
  {
    return (name !== null && name === state.gFocusedRowName) ? '0' : '-1';
  }

  return isFirst ? '0' : '-1';
}

// ====================================================================
// Drop the active pane's selection. Called wherever the listing is
// replaced — folder navigation, refresh after a mutation, search
// results, recent files, pane swap — because the names in the model
// no longer refer to anything on screen.
//
// Sorting, re-rendering and the hidden-file toggle deliberately do NOT
// call this: the entries are the same, so the selection survives. That
// is a change from the DOM-backed behaviour, where re-sorting silently
// cleared the selection because innerHTML was rebuilt without the
// classes.
export function ClearSelectionModel()
{
  gSelection.clear();
  state.gLastSelectionAnchor = null;

  // A live-watch refresh held back because a selection existed should
  // not wait out the 1s SyncFolderWatch poll once the selection is
  // gone — the condition just cleared, so apply it now.
  if (typeof FlushPendingWatchRefresh === 'function')
  {
    FlushPendingWatchRefresh();
  }
}

// ====================================================================
// Summarize the per-item failures of the batch operation that just
// finished, and log each one against the item it belongs to.
//
// This is the payoff of the structured per-item errors: the server's
// NDJSON `x` lines carry `p` (the path this client sent) and `k` (a
// machine-readable code from src/util/error.shiba), so a 3-of-10000
// partial failure is now attributable. Previously the whole response
// was exit code 1 plus three prose sentences, with nothing tying an
// error to the item that produced it.
//
// `task` is the streaming-task handle; its log is where the per-item
// detail goes, since it survives the list refresh that follows.
//
// Note this deliberately does NOT re-select the failed rows: batch
// operations refresh the listing when their task closes, and a refresh
// clears the selection model (see ClearSelectionModel), so a selection
// made here would silently evaporate. The retry affordance is built on
// the failure paths instead of on the selection, which is what makes it
// immune to that refresh — see OfferBatchRetry.
function ReportBatchFailures(task)
{
  if (!gLastBatchFailures.length) { return 0; }

  var retryable = RetryableBatchFailureCount();
  var total     = gLastBatchFailures.length;

  if (task && task.error)
  {
    for (let failure of gLastBatchFailures)
    {
      var shown = failure.path;

      try { shown = decodeURIComponent(failure.path); }
      catch (e) { /* a bad escape is still worth showing raw */ }

      task.error(`  ↳ ${shown} [${failure.code}]`);
    }
  }

  Toast(
    retryable
      ? `${total} ${PluralWord(total, 'item', 'items')} failed — ${retryable} may succeed on a retry`
      : `${total} ${PluralWord(total, 'item', 'items')} failed`,
    6000,
    'error'
  );

  return total;
}

// ====================================================================
// How many of the last batch's failures a plain retry could plausibly
// fix. The `retryable` flag comes from IsRetryableErrorCode, which
// reads the table generated from src/util/error.shiba — a permission
// denial, a disabled feature or an existing destination will fail again
// identically, so counting them as retryable would waste the user's
// time.
function RetryableBatchFailureCount()
{
  return gLastBatchFailures.filter(f => f.retryable).length;
}

// ====================================================================
// Report the failures AND, when some of them could plausibly succeed on
// a second attempt, offer to run just those.
//
// This is what makes a partial batch failure actionable rather than
// merely legible. A 10 000-file move that fails on three used to end as
// three sentences and exit code 1: the user could read which files
// broke, but their only recovery was to find those three among ten
// thousand rows, re-select them by hand, and repeat the operation.
//
// `retryfn` is called with the failed paths — exactly the strings this
// client sent, echoed back on the NDJSON `p` field, so they can be fed
// straight back into the same endpoint with no re-derivation from the
// listing. That is the property that makes this survive the post-batch
// refresh: nothing here reads the selection or the DOM.
//
// Failures the server classified as non-retryable (permission denied, a
// disabled feature, a destination that already exists) are left out —
// they would fail again identically, and an offer that cannot work is
// worse than no offer.
//
// Returns the total failure count, like ReportBatchFailures.
export function OfferBatchRetry(task, retryfn)
{
  let total = ReportBatchFailures(task);

  if (!total || !task || typeof task.addAction !== 'function'
    || typeof retryfn !== 'function')
  {
    return total;
  }

  // Snapshot now. gLastBatchFailures is reset at the top of the next
  // StreamAPI call, and this button is meant to outlive that.
  let retrypaths = gLastBatchFailures
    .filter(f => f.retryable)
    .map(f => f.path);

  if (!retrypaths.length)
  {
    return total;
  }

  task.addAction(`🔁 Retry ${retrypaths.length} failed`, function()
  {
    // Close this overlay before the retry opens its own, so the two do
    // not stack. No refresh here — the retry's own task refreshes when
    // it closes, and the paths do not come from the listing anyway.
    DismissBackgroundTask(task.id, false);

    retryfn(retrypaths);
  });

  return total;
}

// ====================================================================
// Whole-operation retry for a failed streaming task: re-runs `runfn`
// IN PLACE on the same overlay via task.reset() — clear log, fresh
// AbortController, Cancel/Minimize restored — so the user does not have
// to repeat the dialogs that produced the operation's parameters.
//
// This is the counterpart to OfferBatchRetry for operations whose
// errors are not per-item (compress, decompress, transcode, convert,
// shell, undo): there are no failure paths to narrow to, and re-running
// the whole batch is safe because these operations are idempotent
// (rsync is the canonical example — already-transferred files are cheap
// no-ops). `runfn` is expected to call task.finish() again, and each
// failed run re-offers the button, so a retry that fails again can be
// retried again.
export function OfferRetry(task, runfn)
{
  if (!task || typeof task.addAction !== 'function' || typeof runfn !== 'function')
  {
    return;
  }

  task.addAction('🔁 Retry', function()
  {
    task.reset();
    runfn();
  });
}

// ====================================================================
// Adds an "Open this directory" button to a finished move/copy task so
// the user can jump straight to the folder the files landed in. It goes
// in the task's own button bar — the same place the retry affordances
// go — which is the bar on screen when the operation ends.
export function OfferOpenDestination(task, dir)
{
  if (!task || typeof task.addAction !== 'function' || !dir)
  {
    return;
  }

  task.addAction('📂 Open this directory', function()
  {
    // Close the overlay first so the folder it navigates to is not
    // hidden behind it. No refresh here — the navigation reloads the
    // pane anyway.
    DismissBackgroundTask(task.id, false);
    PaneNavigate(state.gActiveSide, dir);
  });
}

// ====================================================================
// Card / icon grid virtualization.
//
// The dual-pane table view has always windowed its rows — uniform 36 px
// pitch, absolute positioning. Card and icon mode could not, because
// selection used to live in DOM class names: dropping an off-screen row
// dropped its selection, which would have made "select all → delete"
// delete a subset. Now that gSelection is the source of truth and
// BuildFileListHTML re-stamps `.Selected` on every row it emits, a row
// can leave and re-enter the DOM freely.
//
// These two modes are CSS grids with `auto-fill` columns, so neither the
// column count nor the row pitch can be hardcoded the way 36 px could —
// the browser derives them from the container width. They are measured
// back out of a real paint and cached per (mode, container width).
//
// Off-screen rows are replaced by two full-width spacer divs rather than
// by absolute positioning, so the visible entries keep flowing through
// the existing grid rules; none of the card or icon CSS changed.

// Below this many entries every row is rendered. Ordinary folders live
// here and keep their exact current layout — windowing only earns its
// complexity on the folders that are slow today.
export var GRID_VIRTUALIZE_MIN = 400;

// How many entries the measurement pass paints. Must exceed one grid row
// so the pitch can be read as the offset between two rows; a few rows'
// worth is plenty at any realistic column count.
var GRID_MEASURE_SAMPLE = 120;

// Grid rows rendered above and below the viewport so a fast scroll does
// not expose blank space before the next repaint lands.
var GRID_OVERSCAN_ROWS = 4;

// Context a PgUp/PgDn keeps, at each edge. Roughly one table row; the
// point is that the line the reader stopped at is still on screen after
// the jump, not that it lands anywhere exact.
var KEYBOARD_PAGE_OVERLAP_PX = 36;

// Measured geometry, keyed by mode, container width AND folder — the
// first two decide what `auto-fill` resolves the column count to, and
// the third decides how tall a typical card in that grid turns out to
// be, because the card's height is driven by how many lines its
// filename wraps to.
//
// The folder was missing from this key, and it does not stay missing
// just because the geometry usually agrees between folders. Navigation
// is pushState, so this cache outlives every folder change: whichever
// grid was measured FIRST at a given width went on governing the row
// height of every folder visited afterwards. A folder of long names
// inherited a short folder's pitch and clipped the size and date lines
// off every card; a folder of short names inherited a long one's and
// drew each row at twice the height it needed. The same folder at the
// same width would render two different ways depending only on how the
// user had arrived at it.
//
// The cost is one extra measurement pass per large folder — a bounded
// 120-entry render whose result is read back before the browser ever
// paints it, against a listing fetch that just carried thousands of
// entries over the network.
var gGridMetrics = {};

function GridMetricsKey(mode, width, path)
{
  return mode + '@' + width + '@' + (path || '');
}

// --------------------------------------------------------------------
// Cached geometry for this container/mode/folder, or null if not yet
// measured. Never measures: BuildFileListHTML runs before the paint it
// would need.
export function GridMetricsFor(container, mode, path)
{
  if (!container) { return null; }
  return gGridMetrics[GridMetricsKey(mode, container.clientWidth, path)] || null;
}

// --------------------------------------------------------------------
// Read the column count and row pitch back out of a freshly painted
// grid and cache them. Returns true only when something NEW was learned,
// which is the caller's signal that repainting is now worthwhile.
//
// Fails quietly when the sample is too small to show a row break; the
// caller then just keeps rendering every row.
//
// The geometry taken is the MEDIAN sampled row's, not the first row's.
// This used to read `items[0].offsetHeight` and the gap to row two, and
// that is not "the height of a card" — the grid rows are `auto` and its
// items stretch, so every item in a row reports its ROW's height, which
// is the height of the tallest card in it. One long filename anywhere
// in row one therefore set the height of every row in the folder.
//
// It is not a hypothetical: a Screenshots folder of 5314 entries whose
// first row held a 180-character name measured 197px, while 23 of the
// 24 sampled rows were 95px. Every row in the folder was then pinned to
// 197px and drawn with 102px of dead space, which is what the whole
// grid looks like when it is "sometimes too tall".
//
// The median is the right statistic rather than the minimum: the point
// is the height a typical card needs, and the minimum is whatever the
// one row of uniformly short names happened to be, which would clip the
// second line off most of the folder. Outliers are clipped, which is
// what the pin already does to anything exceeding it.
//
// Height and pitch are taken TOGETHER from that one median row rather
// than as two independent medians, so they cannot describe rows of
// different heights and leave the spacer arithmetic off by a gap.
function RefreshGridMetrics(container, mode, totalCount, path)
{
  if (!container || totalCount < GRID_VIRTUALIZE_MIN) { return false; }
  if (state.gDualPane && mode == 'list') { return false; }   // table view, not a grid

  var key = GridMetricsKey(mode, container.clientWidth, path);

  if (gGridMetrics[key]) { return false; }

  var items = container.querySelectorAll('a.FileEntry');

  if (items.length < 2) { return false; }

  // Every item in the first grid row shares an offsetTop; the first one
  // that differs begins row two.
  var firstTop = items[0].offsetTop;
  var columns  = 0;

  while (columns < items.length && items[columns].offsetTop === firstTop)
  {
    columns++;
  }

  if (columns < 1 || items.length <= columns) { return false; }

  // One (height, pitch) pair per sampled row. A row needs at least one
  // item below it to have a pitch at all, so the sample's last row
  // contributes nothing and the loop stops before it.
  var rows = [];

  for (var start = 0; start + columns < items.length; start += columns)
  {
    var rowheight = 0;

    for (var i = start; i < start + columns; i++)
    {
      rowheight = Math.max(rowheight, items[i].offsetHeight);
    }

    var rowpitch = items[start + columns].offsetTop - items[start].offsetTop;

    if (rowpitch > 0 && rowheight > 0)
    {
      rows.push({ height: rowheight, pitch: rowpitch });
    }
  }

  if (!rows.length) { return false; }

  rows.sort(function(a, b) { return a.height - b.height; });

  var typical = rows[Math.floor(rows.length / 2)];

  gGridMetrics[key] = {
    columns: columns,
    pitch:   typical.pitch,
    height:  typical.height
  };

  return true;
}

// --------------------------------------------------------------------
// Where the grid sits relative to what the user can see.
//
// The panes scroll differently and the spacer maths has to know which:
// in dual-pane the list element scrolls itself, while in single-pane
// .FileList sits in normal document flow and the WINDOW scrolls past it.
// Reading container.scrollTop in the latter case always yields 0, which
// would pin the window to the top of the folder forever.
export function GridViewport(container)
{
  var style   = window.getComputedStyle(container);
  var scrolls = (style.overflowY === 'auto' || style.overflowY === 'scroll');

  if (scrolls)
  {
    return { top: container.scrollTop, height: container.clientHeight || 600 };
  }

  // Document scroll: the grid begins partway down the page, below the
  // toolbar, so its own top edge is the origin. A negative rect.top is
  // how far it has scrolled up out of view.
  var rect = container.getBoundingClientRect();

  return { top: Math.max(0, -rect.top), height: window.innerHeight || 600 };
}

// --------------------------------------------------------------------
// Pin the row height while a container is being virtualized.
//
// Card mode's rows are `grid-auto-rows: auto`, so a filename wrapping to
// a second line makes its row taller than the pitch the spacers were
// sized from, and every row below it drifts. Pinning makes the measured
// pitch true by construction rather than by assumption.
//
// The height is pinned on the ENTRIES, via a custom property, and NOT
// through `grid-auto-rows`. That distinction is load-bearing: the
// spacer pads are themselves grid items, so a fixed `grid-auto-rows`
// caps their rows at one entry height and their 10 000-pixel heights
// simply overflow, contributing nothing to the container. The grid then
// collapses to the height of the rendered window and the scrollbar is
// wrong by the entire length of the folder.
//
// So while virtualizing: `grid-auto-rows: auto` (inline, to beat icon
// mode's 12em rule), uniform explicit height on each entry, and the pads
// free to size their own rows to their content.
function ApplyGridVirtualization(container, mode, totalCount, path)
{
  if (!container) { return; }

  var metrics = (state.gDualPane && mode == 'list')
    ? null
    : GridMetricsFor(container, mode, path);

  var virtualizing = !!(metrics && totalCount >= GRID_VIRTUALIZE_MIN);

  if (virtualizing)
  {
    container.style.gridAutoRows = 'auto';
    container.style.setProperty('--shiba-row-height', metrics.height + 'px');
  } else
  {
    container.style.gridAutoRows = '';
    container.style.removeProperty('--shiba-row-height');
  }

  // `.Virtualized` applies that height to the entries and turns OFF the
  // `content-visibility` fallback in index.css. The two are
  // alternatives, not partners: below the threshold the browser skips
  // off-screen entries for us, and above it we drop them from the DOM
  // outright — but then the rows have to lay out normally, because the
  // spacer heights are computed from a measured row height that
  // content-visibility would replace with its placeholder.
  container.classList.toggle('Virtualized', virtualizing);
}

// --------------------------------------------------------------------
// Paint a list container, measuring and repainting once if this is the
// first time a grid of this size and width has been rendered.
//
// Measurement needs a real paint to read back, so the first call emits a
// bounded sample (GRID_MEASURE_SAMPLE rows), measures it, and repaints
// with the true window. That can only succeed once per (mode, width),
// so this settles immediately and never repaints twice again.
function PaintFileList(container, dirs, files, basepath, mode, scrollTop, selection)
{
  if (!container) { return; }

  var activemode = mode || state.filedisplaymode;

  // Alternate view modes own their whole container: they emit their own
  // scroll height and position their own rows, so none of the card-grid
  // measurement below describes them.
  //
  // Clearing the two pins is not optional. Switching out of a measured
  // card grid leaves `--shiba-row-height` and an inline `gridAutoRows`
  // behind, and both would then size rows belonging to a layout that
  // never asked for them.
  if (IsAlternateViewMode(activemode))
  {
    container.style.gridAutoRows = '';
    container.style.removeProperty('--shiba-row-height');
    container.classList.remove('Virtualized');

    // Grid semantics are scoped to the plain file list only; an alternate view has
    // its own layout and role expectations, so strip what the previous
    // mode may have left behind.
    container.removeAttribute('role');
    container.removeAttribute('aria-multiselectable');

    ApplyViewModeClasses(container, activemode);

    // The renderers are in the on-demand bundle (00c_lazy.js). A mode
    // restored from preferences or a ?view= link reaches here on first
    // paint, so load and repaint rather than drawing nothing.
    if (!LazyBundleLoaded())
    {
      container.innerHTML = '<div class="LoadingSpinner"><div class="SpinnerRing"></div><div class="SpinnerText">Loading\u2026</div></div>';
      LoadLazyBundle().then(RenderFiles, function() {});
      return;
    }

    container.innerHTML = BuildFileListHTML(
      dirs, files, basepath, activemode, scrollTop, selection
    );

    // Filmstrip sizes its box to the window rather than to its content,
    // and can only do that once the markup is in the document — its top
    // edge depends on how the toolbar above it wrapped.
    SizeFilmstrip(container);

    return;
  }

  ApplyViewModeClasses(container, activemode);
  container.setAttribute('role', 'grid');
  container.setAttribute('aria-multiselectable', 'true');

  var total     = VisibleEntryCount(dirs, files);
  var measuring = total >= GRID_VIRTUALIZE_MIN
    && !GridMetricsFor(container, mode, basepath);

  // Which scroll offset the window is computed from is a property of
  // the mode, not of the caller, so resolve it here rather than making
  // every call site remember the rule.
  //
  // The table view scrolls its own element, so its offset is that
  // element's scrollTop. A grid asks GridViewport instead, which also
  // covers the single-pane case where .FileList sits in normal document
  // flow and the WINDOW scrolls past it — there the element's scrollTop
  // is permanently 0, and passing it through would snap the window back
  // to the top of the folder on every repaint.
  var offset = (state.gDualPane && mode == 'list') ? scrollTop : null;

  if (measuring)
  {
    // The measurement sample has to lay out under THIS mode's own CSS,
    // so strip the two things that would distort what we read back:
    //
    //  * the row-height pin left behind by the previous mode, width or
    //    folder. Switching list -> icon is exactly this case — icon
    //    rows are 12em, but the list pin would hold the sample at ~53px
    //    and we would measure the old geometry and cache it under the
    //    new mode's key.
    //  * the `content-visibility` fallback, which reports
    //    `contain-intrinsic-size` instead of a real height for anything
    //    off-screen. `.Virtualized` disables it (see index.css).
    //
    // ApplyGridVirtualization below re-establishes both correctly.
    //
    // Removing the pin is NOT optional and its absence is not visible
    // from reading this branch alone: `.Virtualized` is what ACTIVATES
    // `height: var(--shiba-row-height)`, so adding the class while the
    // previous paint's pin is still on the container clamps every card
    // in the sample to the old height. The measurement then reads that
    // height back, caches it as this grid's own, and the mistake is
    // permanent for the life of the page — a stale value laundered
    // into a freshly measured one. This branch described the removal in
    // its comment for a long time without performing it, which was a
    // live bug on every resize: a new width means a new key, so the
    // next paint measures, and it measured the previous width's pin.
    container.style.gridAutoRows = '';
    container.style.removeProperty('--shiba-row-height');
    container.classList.add('Virtualized');
  }

  // Only `list` reaches here — every other mode returned above — so
  // there is no `.IconView` to toggle. That class belonged to the old
  // letterboxed thumbnail grid, which Crop Grid (still spelled `icon`)
  // replaced; ApplyViewModeClasses now carries the mode class instead.
  container.innerHTML = BuildFileListHTML(dirs, files, basepath, mode, offset, selection);

  if (RefreshGridMetrics(container, mode, total, basepath))
  {
    container.innerHTML = BuildFileListHTML(dirs, files, basepath, mode, null, selection);
  }

  ApplyGridVirtualization(container, mode, total, basepath);
}

// ====================================================================
// How one file entry is drawn: its icon markup, the file-type class the
// CSS colours it with, its extension, and a lowercase `kind` slug.
//
// Extracted from BuildFileListHTML because the alternate view modes in
// 16a_viewmodes.js need exactly the same classification. A second copy
// of this chain would drift the moment an extension set changed — and
// the two halves would disagree about which files are media, which is
// what decides whether a thumbnail is requested at all.
//
// `kind` is the classification the alternate modes group and colour by.
// It is derived here rather than re-derived from `fileclass` at each
// call site, so there is one mapping instead of one per mode.
export function FileEntryVisual(entry, basepath, displayname)
{
  // Suffix, not substring: `release.deleted.txt` is a live file. The
  // same rule the delete path applies (IsTrashedPath, 10_fileops.js) —
  // an over-eager ⛔ here would claim a live file is trash.
  let deleted   = entry.filename.endsWith('.deleted') || entry.modified == 0;
  let fileparts = SplitFileName(entry.filename);
  let extension = fileparts[1].toLowerCase();

  let out = {
    extension:  extension,
    icon:       deleted ? '⛔' : '❓',
    fileclass:  'Unknown',
    kind:       'unknown',
    ismedia:    false
  };

  if (IMAGES.has(extension) || VIDEOS.has(extension) || OFFICE_DOCUMENTS.has(extension))
  {
    let thumbpath = encodeURIComponent(
      basepath + (basepath == '/' ? '' : '/') + displayname
    );
    let isimage   = IMAGES.has(extension);
    let isvideo   = !isimage && VIDEOS.has(extension);
    // An office document's tile is the first page of the PDF
    // LibreOffice converts it to (`/_thumbnailer` handles the
    // conversion server-side, same URL shape as an image or video).
    let fallback  = isimage ? '🖼️' : (isvideo ? '🎬' : '📰');

    out.icon      = `<img alt="" draggable="false" loading="lazy" src="${AppURL('/_thumbnailer')}${thumbpath}" data-error-action="thumb.fallback" data-fallback="${fallback}">`;
    out.fileclass = isimage ? 'Images' : (isvideo ? 'Videos' : 'Documents');
    out.kind      = isimage ? 'image' : (isvideo ? 'video' : 'document');
    out.ismedia   = true;

    return out;
  }

  // Ordered exactly as the original chain was, so classification is
  // unchanged for any extension appearing in more than one set.
  let table = [
    [DOCUMENTS,     '📰',        'Documents',     'document'],
    [BOOKS,         '📘',        'Books',         'book'],
    [AUDIOS,        '🔊',        'Audio',         'audio'],
    [ARCHIVES,      '📦',        'Archives',      'archive'],
    [EXECUTABLES,   '📟',        'Executables',   'executable'],
    [SPREADSHEETS,  '📊',        'Spreadsheets',  'spreadsheet'],
    [PRESENTATIONS, '👩🏼‍🏫',      'Presentations', 'presentation'],
    [TEXTFILES,     '📄',        'TextFiles',     'text'],
    [WEBPAGES,      '🌐',        'Webpages',      'webpage'],
    [SOURCECODE,    '🗒️',        'SourceCode',    'source']
  ];

  for (let row of table)
  {
    if (row[0].has(extension))
    {
      out.icon      = row[1];
      out.fileclass = row[2];
      out.kind      = row[3];

      return out;
    }
  }

  return out;
}

// ====================================================================
// The message shown when a folder has no visible rows. Which message
// depends on why it is empty — a private server the caller has not
// logged into reads very differently from a folder that really is empty.
//
// Shared with the alternate view modes, which must not each grow their
// own idea of what an empty folder says.
export function FileListEmptyStateHTML()
{
  // `canread` is the server's own read gate (`may_read`), reported at
  // page load and re-reported by every login and logout. It is the
  // whole condition: false means the listing was refused, true means
  // the folder really is empty.
  //
  // The test used to be `enableprivatefiles && !loggedin`, which is one
  // of the two ways a server closes its reads and misses the other
  // entirely. A server secured with passwords alone — the ordinary
  // case, and the one the config file's own example shows — told a
  // logged-out visitor "This folder is empty. Use 📤 Upload or drag
  // files here to add content", which is both false and an invitation
  // to an operation they cannot perform.
  if (state.canread === false)
  {
    return `
<div class="EmptyState Pad50 Center">
  <p class="Bold">This server requires login.</p>
  <p>Use the button below to log in.</p>
  <div class="ButtonBar">
    <button type="button" class="Color3" data-action="act.login">Login</button>
  </div>
</div>`;
  }

  // An active name filter explains the empty list by itself.
  if (state.gNameFilter)
  {
    return `
<div class="SearchEmptyState EmptyState Pad50 Center">
  <p>🔍 ${EncodeEntities(T('No files match your search.'))}</p>
</div>`;
  }

  if (state.gFileListContext === 'deepsearch')
  {
    return `
<div class="EmptyState Pad50 Center">
  <p>🔎 Deep search found nothing.</p>
  <p class="Color2">Try a shorter or different search term, or check if hidden files are excluded.</p>
</div>`;
  }

  if (state.gFileListContext === 'search')
  {
    return `
<div class="EmptyState Pad50 Center">
  <p>🔍 No files match your search.</p>
</div>`;
  }

  // An empty folder on a server nobody can write to. The generic line
  // below invites an operation that will be refused, and the refusal
  // ("requires login") sends the reader looking for a password that
  // does not exist — see `window.writepossible`.
  if (state.writepossible === false)
  {
    return `
<div class="EmptyState Pad50 Center">
  <p>📁 This folder is empty.</p>
  <p class="Color2">This server is read-only: no write password is configured, so
    nothing can be uploaded, renamed or deleted through it.</p>
</div>`;
  }

  return `
<div class="EmptyState Pad50 Center">
  <p>📁 This folder is empty.</p>
  <p class="Color2">Use 📤 Upload or drag files here to add content.</p>
</div>`;
}

// ====================================================================
// Computes which slice of a listing is actually emitted, and how much
// off-screen height to reserve for the rest.
//
// Two schemes, because the two layouts are different shapes. The
// dual-pane table view has a uniform 36 px pitch and positions its
// rows absolutely inside a spacer. Card and icon mode are CSS grids
// whose column count and row pitch come from `auto-fill`, so they are
// MEASURED out of a real paint and then windowed with two full-width
// pads.
//
// Extracted from `BuildFileListHTML`, which had grown to three hundred
// lines by holding the geometry, the sort header, both row loops and
// the assembly in one body. This half is arithmetic over a container
// and a count; it emits no markup.
function FileListWindow(totalCount, tableview, activemode, basepath, scrollTop)
{
  var rowHeight   = 36;
  var overscan    = 10;
  var totalHeight = totalCount * rowHeight;
  var startIndex  = 0;
  var endIndex    = totalCount;

  // Grid (card / icon) virtualization state.
  var gridvirtual = false;
  var gridprobe   = false;
  var gridTopPad  = 0;
  var gridBotPad  = 0;

  if (tableview)
  {
    // Compute the visible window from scroll position.
    if (scrollTop === undefined || scrollTop === null)
    {
      var listEl = (basepath === state.gOtherPath && state.gDualPane)
        ? E('.FileListInactive')
        : E('.FileList');
      scrollTop = (listEl && listEl.scrollTop > 0) ? listEl.scrollTop : 0;
    }

    if (totalCount > 0)
    {
      var container = E('.FileList') || E('.FileListInactive');
      var clientH = 0;
      if (container)
      {
        clientH = container.clientHeight || container.parentElement.clientHeight || 600;
      }
      startIndex = Math.max(0, Math.floor(scrollTop / rowHeight) - overscan);
      endIndex   = Math.min(totalCount, Math.ceil((scrollTop + clientH) / rowHeight) + overscan);
    }
  }
  else if (totalCount >= GRID_VIRTUALIZE_MIN)
  {
    var gridContainer = (state.gDualPane && basepath === state.gOtherPath)
      ? E('.FileListInactive')
      : E('.FileList');
    var metrics = GridMetricsFor(gridContainer, activemode, basepath);

    if (!metrics)
    {
      // Nothing has been painted for this folder at this width yet, so
      // the column count and row pitch are unknown. Emit a bounded
      // sample; PaintFileList measures it and repaints with the real
      // window — once per (mode, width, folder) for the life of the
      // page.
      gridprobe  = true;
      startIndex = 0;
      endIndex   = Math.min(totalCount, GRID_MEASURE_SAMPLE);
    }
    else if (gridContainer)
    {
      gridvirtual = true;

      var viewport = GridViewport(gridContainer);
      var gridTop  = (scrollTop === undefined || scrollTop === null)
        ? viewport.top
        : scrollTop;

      var gridRows = Math.ceil(totalCount / metrics.columns);
      var firstRow = Math.max(0, Math.floor(gridTop / metrics.pitch) - GRID_OVERSCAN_ROWS);
      var lastRow  = Math.min(
        gridRows,
        Math.ceil((gridTop + viewport.height) / metrics.pitch) + GRID_OVERSCAN_ROWS
      );

      startIndex = firstRow * metrics.columns;
      endIndex   = Math.min(totalCount, lastRow * metrics.columns);
      gridTopPad = firstRow * metrics.pitch;
      gridBotPad = (gridRows - lastRow) * metrics.pitch;
    }
  }

  return {
    rowHeight:   rowHeight,
    totalHeight: totalHeight,
    startIndex:  startIndex,
    endIndex:    endIndex,
    gridvirtual: gridvirtual,
    gridprobe:   gridprobe,
    gridTopPad:  gridTopPad,
    gridBotPad:  gridBotPad,
  };
}

// ====================================================================
// The clickable column header for dual-pane table view.
//
// An arrow per column: filled for the column currently sorted on,
// greyed for the others, and pointing the way the next click would
// sort.
function SortHeaderButtonsHTML()
{
  var nameArrow = (state.currentsort === 'filename') ? '<span class="SortArrow">↑</span>'
    : (state.currentsort === 'filenamedesc') ? '<span class="SortArrow">↓</span>'
    : '<span class="SortArrow SortArrowInactive">↑</span>';
  var sizeArrow = (state.currentsort === 'sizedesc') ? '<span class="SortArrow">↓</span>'
    : (state.currentsort === 'size') ? '<span class="SortArrow">↑</span>'
    : '<span class="SortArrow SortArrowInactive">↓</span>';
  var modArrow  = (state.currentsort === 'modifieddesc') ? '<span class="SortArrow">↓</span>'
    : (state.currentsort === 'modified') ? '<span class="SortArrow">↑</span>'
    : '<span class="SortArrow SortArrowInactive">↓</span>';

  return `
  <button type="button" role="columnheader" data-action="sort.togglefilename">${T('Name')} ${nameArrow}</button>
  <button type="button" role="columnheader" data-action="sort.togglesize">${T('Size')} ${sizeArrow}</button>
  <button type="button" role="columnheader" data-action="sort.togglemodified">${T('Modified')} ${modArrow}</button>`;
}

function FileTableSortHeaderHTML()
{
  return `
<div class="FileTableHeader" role="row">
  <div role="columnheader"></div>${SortHeaderButtonsHTML()}
  <div role="columnheader"></div>
</div>
  `;
}

// ====================================================================
// Clickable Name / Size / Modified headers above the default
// (single-pane) list. A bar outside .FileList, so repaints and
// virtualization never touch it; hidden in every other view.
function UpdateSortHeaderBar()
{
  let list = E('.FileList');

  if (!list)
  {
    return;
  }

  let bar = E('.SortHeaderBar');

  if (state.filedisplaymode !== 'list' || state.gDualPane)
  {
    if (bar) { bar.hidden = true; }
    return;
  }

  if (!bar)
  {
    bar = document.createElement('div');
    bar.className = 'SortHeaderBar';
    bar.setAttribute('role', 'row');
    list.parentNode.insertBefore(bar, list);
  }

  bar.hidden    = false;
  bar.innerHTML = SortHeaderButtonsHTML();
}

// ====================================================================
// `selection` is the Set of selected display names for the pane being
// rendered, or null for a pane that cannot hold a selection (the
// inactive one). Passed in rather than read off a global so a pane can
// never paint the other pane's selection when both happen to be showing
// the same folder.
// The `target` attribute a file row's anchor carries: ` target="_blank"` for
// everything that opens in a tab of its own, and nothing for the pictures,
// videos and sounds that play in the overlay here. See
// [`SlideshowOpensInCurrentTab`] for why the split falls there.
function RowTargetAttr(filename)
{
  return SlideshowOpensInCurrentTab(filename) ? '' : ' target="_blank" rel="noopener"';
}

// One directory row's markup. Lifted out of BuildFileListHTML to keep that
// function under the length ceiling; `tableview` picks the column layout and
// everything else is the same row contract either way.
function DirectoryRowHTML(r, basepath, tableview, selection, rowIndex)
{
  let diricon  = r.filename.endsWith('.deleted') ? '⛔' : '📂';
  let dirname  = EntryDisplayName(r);
  let dirhref  = EntryHref(basepath, dirname);
  let selected = !!(selection && selection.has(dirname));
  let selclass = selected ? ' Selected' : '';
  let ariaselected = selected ? 'true' : 'false';
  let tabindex = RowTabIndex(dirname, rowIndex === 0);

  if (tableview)
  {
    // html`` escapes every interpolation, so `dirname` is safe here
    // without a call to remember. `raw()` marks the deliberate markup.
    return HTMLString(html`
<a class="FileEntry FileRow Directory${raw(selclass)}" draggable="true" href="${raw(dirhref)}" data-name="${dirname}" role="row" aria-selected="${ariaselected}" tabindex="${tabindex}">
  <div class="FileIcon" role="gridcell">${diricon}</div>
  <div class="FileName" role="gridcell">${dirname}</div>
  <div class="FileSize" role="gridcell"></div>
  <div class="Modified" role="gridcell">${state.currentsort.includes('diff') ? TimeDiffString(r.modified) : UTCToLocal(r.modified)}</div>
  <div class="FileMenu" role="gridcell">
    <div class="MenuElement" role="button" tabindex="0" title="File actions menu" data-action="row.menu">☰</div>
    <div class="SelectBox" role="button" tabindex="0" title="Toggle selection" data-action="row.select">☐</div>
    <div class="SelectToHereBox" role="button" tabindex="0" title="Select all from previous selection to here" data-action="row.selecttohere">📍</div>
  </div>
</a>`);
  }

  return HTMLString(html`
<a class="FileEntry Directory${raw(selclass)}" draggable="true" href="${raw(dirhref)}" data-name="${dirname}" role="row" aria-selected="${ariaselected}" tabindex="${tabindex}">
  <table>️
    <tr>
      <td class="FileIcon" role="gridcell">
        ${diricon}
      </td>
      <td class="FileDescription" role="gridcell">
        <div class="FileName">${dirname}</div>
      </td>
      <td class="FileMenu" role="gridcell">
        <div class="MenuElement" role="button" tabindex="0" title="File actions menu" data-action="row.menu">☰</div>
        <div class="SelectBox" role="button" tabindex="0" title="Toggle selection" data-action="row.select">☐</div>
        <div class="SelectToHereBox" role="button" tabindex="0" title="Select all from previous selection to here" data-action="row.selecttohere">📍</div>
      </td>
    </tr>
  </table>
</a>`);
}

function BuildFileListHTML(dirs, files, basepath, mode, scrollTop, selection)
{
  // The alternate view modes own their whole container, including their
  // own windowing, so they are dispatched before any of the card/table
  // geometry below is computed for a layout they do not use.
  if (IsAlternateViewMode(mode || state.filedisplaymode))
  {
    return BuildAlternateViewHTML(
      dirs, files, basepath, mode || state.filedisplaymode, scrollTop, selection
    );
  }

  let ls          = [];
  let headerHtml  = '';
  let activemode  = mode || state.filedisplaymode;
  let tableview   = state.gDualPane && activemode == 'list';

  // Filtered once and shared with the row loops below — GetVisibleEntries.
  var vis = GetVisibleEntries(dirs, files);

  // Class suffix that projects the selection model onto a row, so a row
  // scrolled back into view returns already selected.
  function isSelected(name)
  {
    return !!(selection && selection.has(name));
  }

  function selClass(name)
  {
    return isSelected(name) ? ' Selected' : '';
  }

  var totalCount = vis.count;

  // ----------------------------------------------------------------
  // Virtualization setup
  //
  // Two schemes: the dual-pane table view positions its uniform 36 px
  // rows absolutely inside a spacer container, while card and icon mode
  // are CSS grids and instead reserve their off-screen height with two
  // full-width pads (see the grid helpers above).
  //
  // Both are safe only because selection lives in gSelection rather than
  // in DOM class names — a row leaving the window no longer takes its
  // selection with it.
  // ----------------------------------------------------------------
  var win = FileListWindow(totalCount, tableview, activemode, basepath, scrollTop);

  var rowHeight   = win.rowHeight;
  var totalHeight = win.totalHeight;
  var startIndex  = win.startIndex;
  var endIndex    = win.endIndex;
  var gridvirtual = win.gridvirtual;
  var gridprobe   = win.gridprobe;
  var gridTopPad  = win.gridTopPad;
  var gridBotPad  = win.gridBotPad;

  // True when only a slice of the entries is emitted, so both row loops
  // below know to skip everything outside [startIndex, endIndex).
  var windowed = tableview || gridvirtual || gridprobe;

  // The sort header, dual-pane table view only — the other modes have
  // no columns to sort by.
  if (tableview)
  {
    headerHtml = FileTableSortHeaderHTML();
  }

  // ----------------------------------------------------------------
  // Helper: wrap row HTML in a VirtualRow div with absolute positioning
  // (tableview / list mode only — card/icon mode renders directly for CSS grid)
  // ----------------------------------------------------------------
  function VirtualRow(rowContent, idx)
  {
    var topPx = idx * rowHeight;
    return `
<div class="VirtualRow" role="presentation" style="position:absolute;top:${topPx}px;left:0;right:0;height:${rowHeight}px">
  ${rowContent}
</div>`;
  }

  function pushRow(html, idx)
  {
    ls.push(tableview ? VirtualRow(html, idx) : html);
  }

  // Build directory rows. `vis.dirs` is already filtered and hidden-free
  // (GetVisibleEntries), so this indexes straight into the window.
  var dirsLen  = vis.dirs.length;
  var dirStart = windowed ? Math.max(0, startIndex) : 0;
  var dirEnd   = windowed ? Math.min(dirsLen, endIndex) : dirsLen;

  for (let rowIndex = dirStart; rowIndex < dirEnd; rowIndex++)
  {
    pushRow(DirectoryRowHTML(vis.dirs[rowIndex], basepath, tableview, selection, rowIndex), rowIndex);
  }

  // Build file rows, continuing the same row-index sequence: `rowIndex`
  // is offset by how many directory rows exist.
  var filesLen  = vis.files.length;
  var fileStart = windowed ? Math.max(0, startIndex - dirsLen) : 0;
  var fileEnd   = windowed ? Math.min(filesLen, endIndex - dirsLen) : filesLen;

  for (let idx = fileStart; idx < fileEnd; idx++)
  {
    let r        = vis.files[idx];
    let rowIndex = dirsLen + idx;

    let filename    = EntryDisplayName(r);
    let visual      = FileEntryVisual(r, basepath, filename);
    let fileicon    = visual.icon;
    let extension   = visual.extension;
    let fileclass   = visual.fileclass;

    let href  = EntryHref(basepath, filename);

    if (state.oneclickdownload)
    {
      href += '?isattachment=1';
    }

    // `target` on the anchor makes "open in its own tab" the browser's own
    // behaviour, so ctrl-click, middle-click and "open link in new tab" keep
    // working without this code being consulted at all.
    let targetattr = RowTargetAttr(filename);

    if (tableview)
    {
      pushRow(HTMLString(html`
<a class="FileEntry FileRow File ${raw(fileclass)} ${extension}${raw(selClass(filename))}"
    draggable="true"
    href="${raw(href)}"${raw(targetattr)}
    data-name="${filename}"${raw(SemanticTitleAttr(basepath, filename))}
    role="row" aria-selected="${isSelected(filename) ? 'true' : 'false'}" tabindex="${RowTabIndex(filename, rowIndex === 0)}"
    ${raw(state.oneclickopen ? `data-action="file.openthis"` : '')}>
  <div class="FileIcon" role="gridcell">${raw(fileicon)}</div>
  <div class="FileName" role="gridcell">${filename}</div>
  <div class="FileSize" role="gridcell">${FormatTableSize(r.size)}</div>
  <div class="Modified" role="gridcell">${state.currentsort.includes('diff') ? TimeDiffString(r.modified) : UTCToLocal(r.modified)}</div>
  <div class="FileMenu" role="gridcell">
    <div class="MenuElement" role="button" tabindex="0" title="File actions menu" data-action="row.menu">☰</div>
    <div class="SelectBox" role="button" tabindex="0" title="Toggle selection" data-action="row.select">☐</div>
    <div class="SelectToHereBox" role="button" tabindex="0" title="Select all from previous selection to here" data-action="row.selecttohere">📍</div>
  </div>
</a>`), rowIndex);
    } else
    {
      pushRow(HTMLString(html`
<a class="FileEntry File ${raw(fileclass)} ${extension}${raw(selClass(filename))}"
    draggable="true"
    href="${raw(href)}"${raw(targetattr)}
    data-name="${filename}"${raw(SemanticTitleAttr(basepath, filename))}
    role="row" aria-selected="${isSelected(filename) ? 'true' : 'false'}" tabindex="${RowTabIndex(filename, rowIndex === 0)}"
    ${raw(state.oneclickopen ? `data-action="file.openthis"` : '')}>
  <table>️
    <tr>
      <td class="FileIcon" role="gridcell">
        ${raw(fileicon)}
      </td>
      <td class="FileDescription" role="gridcell">
        <div class="FileName">${filename}</div>
        <div class="FileSize">${FormatTableSize(r.size)}</div>
        <div class="Modified">${state.currentsort.includes('diff') ? TimeDiffString(r.modified) : UTCToLocal(r.modified)}</div>
      </td>
      <td class="FileMenu" role="gridcell">
        <div class="MenuElement" role="button" tabindex="0" title="File actions menu" data-action="row.menu">☰</div>
        <div class="SelectBox" role="button" tabindex="0" title="Toggle selection" data-action="row.select">☐</div>
        <div class="SelectToHereBox" role="button" tabindex="0" title="Select all from previous selection to here" data-action="row.selecttohere">📍</div>
      </td>
    </tr>
  </table>
</a>`), rowIndex);
    }
  }

  // ----------------------------------------------------------------
  // Return the assembled HTML
  // ----------------------------------------------------------------
  // When there are no visible rows, emit the appropriate empty-state
  // outside the virtualized container so it displays full-height.
  if (!totalCount)
  {
    return headerHtml + FileListEmptyStateHTML();
  }

  // Tableview (list) mode: virtualized container with a spacer div
  // providing the full scroll height, and visible rows positioned
  // absolutely on top of it.
  if (tableview)
  {
    return headerHtml + `
<div class="VirtualContainer" role="presentation">
  <div role="presentation" style="height:${totalHeight}px;pointer-events:none"></div>
  ${ls.join('\n')}
</div>`;
  }

  // Card/icon mode above the threshold: the off-screen rows collapse
  // into two full-width spacers that reserve exactly their scroll
  // height. The visible entries stay direct children of the grid, so
  // `auto-fill` places them exactly as it always has.
  if (gridvirtual)
  {
    return `<div class="VirtualPad" role="presentation" style="height:${gridTopPad}px"></div>`
      + ls.join('\n')
      + `<div class="VirtualPad" role="presentation" style="height:${gridBotPad}px"></div>`;
  }

  // Card/icon mode below the threshold, and the measurement pass: rows
  // rendered directly so the CSS grid auto-fill layout works as usual.
  return headerHtml + ls.join('\n');
}

// ====================================================================
// Per-pane requestAnimationFrame handles for virtualized scroll
// updates. These are kept separate so a scroll event in the active pane
// cannot cancel a pending update in the inactive pane (and vice-versa).
// Non-null means "a repaint is already scheduled for the next frame".
var gScrollUpdatePending = null;       // active pane
var gInactiveScrollUpdatePending = null; // inactive pane

// --------------------------------------------------------------------
// True when a pane's list is windowing its rows and therefore has to be
// repainted as the user scrolls: the dual-pane table view always, and a
// card/icon grid once the folder is large enough to virtualize.
function PaneIsVirtualized(mode, dirs, files)
{
  if (state.gDualPane && mode == 'list') { return true; }

  return VisibleEntryCount(dirs, files) >= GRID_VIRTUALIZE_MIN;
}

// The scheduler in AttachScrollHandler owns gScrollUpdatePending and
// clears it before calling this, so nothing is reset here.
export function UpdateVisibleWindow()
{
  if (!PaneIsVirtualized(state.filedisplaymode, state.currentdirs, state.currentfiles)) return;

  var container = E('.FileList');
  if (!container) return;

  // Card/icon grids in single-pane mode scroll with the document, not
  // with the element, so let BuildFileListHTML resolve the offset via
  // GridViewport rather than forcing a container scrollTop of 0 on it.
  var scrollTop = (state.gDualPane && state.filedisplaymode == 'list') ? container.scrollTop : null;

  PaintFileList(container, state.currentdirs, state.currentfiles, state.currentpath, state.filedisplaymode, scrollTop, gSelection);
}

function AttachScrollHandler()
{
  var container = E('.FileList');
  if (!container) return;

  // A requestAnimationFrame THROTTLE, not a trailing debounce.
  //
  // The debounce this replaced cleared and re-armed a 16 ms timer on
  // every scroll event, so during a continuous fling — which fires
  // events far closer together than 16 ms — the timer never elapsed and
  // the window was repainted only when the user paused. What the user
  // saw while actually scrolling was the blank space the spacers
  // reserve. A rAF throttle instead repaints on the FIRST event of each
  // frame and coalesces the rest, which is both smoother and strictly
  // less work.
  var schedule = function() {
    if (gScrollUpdatePending) return;
    gScrollUpdatePending = requestAnimationFrame(function() {
      gScrollUpdatePending = null;
      UpdateVisibleWindow();
    });
  };

  // Single-pane card/icon mode leaves .FileList in normal document flow,
  // so the element never fires a scroll event — the window does. Bound
  // once for the page; UpdateVisibleWindow returns immediately when
  // nothing is windowed, so it costs nothing in the other modes.
  if (!_shibaWindowScrollAttached)
  {
    _shibaWindowScrollAttached = true;
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule, { passive: true });

    // Filmstrip's height is a function of the window, so only a resize
    // can change it. Kept off `schedule` on purpose: that one also runs
    // on every frame of a scroll, and this forces layout.
    window.addEventListener('resize', function() {
      if (LazyBundleLoaded()) { SizeFilmstrip(document); }
    }, { passive: true });
  }

  // Use a flag on the element to avoid stacking listeners across
  // re-renders; the element persists across innerHTML swaps so the
  // flag survives.
  if (container._scrollAttached) return;
  container._scrollAttached = true;
  container.addEventListener('scroll', schedule);
}

export function RenderFiles()
{
  // Remove loading spinner if present
  var spinner = E('.LoadingSpinner');
  if (spinner) spinner.remove();

  let activelist = E('.FileList');

  if (activelist)
  {
    // PaintFileList also measures the grid on its first paint at this
    // width and repaints once with the real window (see its comment).
    PaintFileList(activelist, state.currentdirs, state.currentfiles, state.currentpath, state.filedisplaymode, activelist.scrollTop, gSelection);
    // Keep the mode classes in sync with the active pane's mode on
    // every repaint, so folder navigation does not lose the styling the
    // current mode depends on. PaintFileList applies them too; this
    // covers the paths that reach here without one.
    ApplyViewModeClasses(activelist, state.filedisplaymode);
  }

  UpdateSortHeaderBar();

  // Attach a debounced scroll listener for virtualized window updates.
  AttachScrollHandler();

  // When the dual-pane explorer is open, the inactive
  // pane's DOM lives alongside the active one and must be repainted
  // with its own state whenever the active pane re-renders (so that
  // sort changes, hidden-file toggles, view-mode switches apply
  // symmetrically). The inactive pane's path is updated in its
  // header by RenderInactivePane().
  if (state.gDualPane)
  {
    RenderInactivePane();
  }

  // The previous anchor row is no longer in the DOM after re-render.
  state.gLastSelectionAnchor  = null;
  // Likewise for the context-menu target. It is a detached node now, but
  // Parent()/querySelector still resolve against it, so leaving it set
  // would silently fold the last right-clicked file into the *next*
  // operation's payload even though nothing is selected on screen.
  state.currentelement        = 0;
  UpdateSelectionCount();

  // Update folder stats in the upload form (moved from .FileList
  // header to the right of the "Upload folder" button).
  let totalSize = state.currentfiles.reduce(function(sum, f) { return sum + (f.size || 0); }, 0);
  UpdateFolderStats(state.currentdirs.length, state.currentfiles.length, totalSize);

  // Delegated thumbnail-click handler. Previously a separate listener was
  // attached to every thumbnail <img> in the folder (one per row); a large
  // folder rebinds hundreds of listeners on every repaint. Instead bind ONE
  // capture-phase listener per list container and dispatch off the click
  // target. Capture phase (not bubble) is required so this runs before the
  // file anchor's own onclick (OpenThisFile, when oneclickopen is set) and
  // before default navigation — reproducing the old behaviour where the
  // per-img listener's stopPropagation suppressed both. AddHandler re-binds
  // on each repaint, but addEventListener de-dupes identical (element,
  // 'click'/'tap', capture) registrations, so the persistent containers
  // never accumulate listeners across renders. Both list elements are wired
  // (in dual-pane both panes hold thumbnails); the elements persist across
  // SwapPanes' class flips, so binding by element stays correct.
  AddHandler(
    '.FileList, .FileListInactive',
    'click tap',
    OnFileListImageClick,
    true
  );

  // Same capture-phase pattern as the thumbnail dispatcher above: ONE
  // listener per persistent list container, deduped by addEventListener
  // across repaints. Runs before the anchor's default navigation, and takes
  // the click over only for the media the overlay can play.
  AddHandler(
    '.FileList, .FileListInactive',
    'click tap',
    OnFileListOpenInBrowserClick,
    true
  );
}

// ====================================================================
// Default click behavior: a click on a row opens the file. Pictures,
// videos and sounds open HERE, in the slideshow overlay, because flipping to
// the next one is the point of the gesture. Everything else — a PDF, a text
// file, a book, an archive, an office document — opens in a tab of its own,
// which is the only place a PDF viewer, the print dialog and a real download
// live; those rows carry `target="_blank"` so the browser does it without
// this handler being consulted.
//
// Capture phase on the list containers, like OnFileListImageClick, so
// it runs before the anchor navigates and before any bubble-phase
// handler. Everything that is not a plain left click — modifiers,
// middle button, clicks on the select/menu boxes — falls through to
// the browser's own handling.
//
// By the time this runs, OnPaneClick (capture on .DualPaneContainer,
// an ancestor) has already swapped panes for an inactive-pane click,
// so `currentpath` is the pane the clicked row lives in and EditFile
// resolves the path correctly.
export function OnFileListOpenInBrowserClick(e)
{
  let target = e.target;

  if (!target || !target.closest)
  {
    return;
  }

  // Selection boxes and the row menu must keep their own behavior.
  if (target.closest('.SelectBox, .SelectToHereBox, .MenuElement'))
  {
    return;
  }

  // Modified or non-primary clicks mean "browser default" (new tab,
  // new window, save link) — do not take those over.
  if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey
    || (e.button !== undefined && e.button !== 0))
  {
    return;
  }

  let anchor = target.closest('a.FileEntry');

  if (!anchor || anchor.classList.contains('Directory'))
  {
    return;
  }

  // A thumbnail click already opened the viewer (OnFileListImageClick),
  // and the filmstrip keeps its own click meaning.
  if (e.defaultPrevented || target.closest('.AltFilmStrip'))
  {
    return;
  }

  let name  = anchor.dataset.name || '';

  // A semantic text/code hit opens the code viewer at its line.
  let hit   = state.gSemanticHits.get(EntryPath(state.currentpath, name));

  if (hit && (hit.segment === 'text' || hit.segment === 'code') && hit.loc > 0
    && SlideshowEntryKind(name) === 'text')
  {
    e.preventDefault();
    e.stopPropagation();
    OpenViewer((state.currentpath === '/' ? '' : state.currentpath) + '/' + name, name, hit.loc);
    return;
  }

  // Only a picture, a video or a sound plays here, in the overlay. Every
  // other file's row carries `target="_blank"`, so the browser opens it in a
  // tab of its own — taking the click over here would undo exactly that.
  if (!SlideshowOpensInCurrentTab(name))
  {
    return;
  }

  e.preventDefault();
  e.stopPropagation();

  state.currentelement = anchor;
  OnImageClick(e);
}
// ====================================================================
// Delegated thumbnail-click dispatcher (see RenderFiles). Fires on the
// list container in capture phase and forwards to OnImageClick only when
// the click landed on an image thumbnail whose file entry carries one of
// the slideshow-eligible extension classes. Non-image clicks (folders,
// video thumbnails, filenames, row menus/selection boxes) are ignored so
// they keep their existing navigation / selection behaviour. The extension
// set is kept byte-for-byte identical to the previous per-img selector so
// exactly the same files open the slideshow.
function OnFileListImageClick(e)
{
  let target = e.target;

  if (!target || !target.closest)
  {
    return;
  }

  // Only a click on the thumbnail <img> itself opens the slideshow —
  // matching the old `.apng img, .avif img, ...` binding.
  let img = target.closest('img');

  if (!img)
  {
    return;
  }

  // The enclosing file entry must be an image type eligible for the
  // slideshow (same extension classes the previous handler matched).
  if (!img.closest('.apng, .avif, .gif, .jpg, .jpeg, .png, .svg, .webp'))
  {
    return;
  }

  // Filmstrip is the one view where clicking a thumbnail means "show me
  // this one in the preview beside it", not "open the slideshow" —
  // choosing between similar frames is the whole reason that mode
  // exists, and a full-screen takeover on every click defeats it.
  //
  // This listener runs in the CAPTURE phase and stops propagation, so
  // without the exemption the strip's own delegated action would never
  // run at all: the click would be consumed before it reached the
  // document-level dispatcher. The large preview is still
  // an ordinary image entry, so clicking THAT opens the slideshow.
  if (img.closest('.AltFilmStrip'))
  {
    return;
  }

  // OnImageClick reads e.target (the <img>), walks up to the enclosing
  // <a>, and calls preventDefault()/stopPropagation() — which in this
  // capture-phase context also prevents the anchor's onclick and default
  // navigation from firing, exactly as before.
  OnImageClick(e);
}

// ====================================================================
// Dual-pane explorer
// --------------------------------------------------------------------
// The wrapper div .DualPaneContainer is created on enable, holds the
// existing .FileList plus a new sibling .FileListInactive, and is
// torn down on disable. Each pane has a header (.PaneHeader) showing
// its current path with Up/Refresh actions. Folder anchor clicks in
// either pane are intercepted (capture-phase listener wired in
// EnableDualPane) and routed through NavigatePane so the browser
// doesn't full-reload — only the affected pane re-fetches via the
// /_fileapi/getfolders endpoint with includefiles=1.
// ====================================================================

// ====================================================================
// Toggle entry point — wired to the toolbar button, the page menu
// entry, and the `\` hotkey.
export function ToggleDualPane()
{
  if (state.gDualPane)
  {
    DisableDualPane();
  } else
  {
    EnableDualPane();
  }
}

// ====================================================================
// Per-pane thumbnail toggle — called from the pane header button.
// Delegates to ToggleView() for the active pane (which toggles
// filedisplaymode and re-renders), or toggles gOtherDisplayMode +
// RenderInactivePane() for the inactive pane so each side is
// controlled independently.
function TogglePaneView(side)
{
  if (side == state.gActiveSide)
  {
    ToggleView();
  } else
  {
    // Mirrors ToggleView's two-way behaviour for the inactive pane:
    // into thumbnails, then back to whatever mode that pane was in.
    state.gOtherDisplayMode = (state.gOtherDisplayMode == 'icon')
      ? (state.gLastListMode || 'list')
      : 'icon';

    RenderInactivePane();
    ApplyPaneStateToURL();
    RenderActionToolbar();
  }
}

// ====================================================================
// Build the right-pane skeleton, wrap the existing file list in
// .DualPaneContainer + .Pane.PaneLeft, append a sibling .Pane.PaneRight
// containing .FileListInactive, then load the inactive pane's
// initial contents (defaults to mirroring the active pane's path on
// first activation; restored from localStorage on subsequent reloads).
export function EnableDualPane()
{
  let filelist = E('.FileList');

  if (!filelist || filelist.parentElement.classList.contains('Pane'))
  {
    return;
  }

  // Pane state is URL-authoritative: a refresh / shared link round-trips
  // exactly. ReadPaneStateFromURL returns single-pane defaults when no
  // query params are present, which is the right behaviour for a fresh
  // toolbar toggle from single-pane mode.
  let urlstate = ReadPaneStateFromURL();
  let restoring = urlstate.dual === 1;

  state.gDualPane = 1;
  state.gActiveSide = restoring ? urlstate.active : 'left';

  if (restoring)
  {
    state.filedisplaymode   = urlstate.view;
    state.gOtherDisplayMode = urlstate.otherview;
  } else
  {
    // Fresh toggle from single-pane: mirror the active pane's mode to
    // the inactive side so the first paint is symmetric.
    state.gOtherDisplayMode = state.filedisplaymode;
  }

  let inactivepath = restoring ? urlstate.other : state.currentpath;
  if (!IsString(inactivepath) || !inactivepath.length)
  {
    inactivepath = state.currentpath;
  }

  let container = document.createElement('div');
  container.className = 'DualPaneContainer';

  let leftpane  = document.createElement('div');
  leftpane.className  = 'Pane PaneLeft' + (state.gActiveSide === 'left'  ? ' PaneActive' : '');

  let rightpane = document.createElement('div');
  rightpane.className = 'Pane PaneRight' + (state.gActiveSide === 'right' ? ' PaneActive' : '');

  // The existing .FileList already holds the server-rendered active-
  // pane content (matching the URL pathname == active pane's path).
  // Place it in whichever physical side the URL says is active so the
  // initial paint matches the URL, then the inactive side gets a fresh
  // .FileListInactive that LoadInactivePane will populate.
  let activepane    = (state.gActiveSide === 'left') ? leftpane  : rightpane;
  let inactivepane  = (state.gActiveSide === 'left') ? rightpane : leftpane;
  let inactiveside  = (state.gActiveSide === 'left') ? 'right'   : 'left';

  activepane.appendChild(BuildPaneHeader(state.gActiveSide, state.currentpath));
  inactivepane.appendChild(BuildPaneHeader(inactiveside, inactivepath));

  let inactivelist = document.createElement('div');
  inactivelist.className = 'FileListInactive';
  inactivepane.appendChild(inactivelist);

  // Splice the wrapper into the document where .FileList currently
  // sits, then move the existing .FileList into the active pane so
  // its already-rendered children (and any selection state) survive
  // the reparenting.
  filelist.parentElement.insertBefore(container, filelist);
  activepane.appendChild(filelist);
  container.appendChild(leftpane);
  container.appendChild(rightpane);

  // Activating a pane on click is handled by a delegated listener so
  // it survives the inactive pane's innerHTML repaints.
  container.addEventListener('click', OnPaneClick, true);

  // Drag-and-drop was wired on .FileList at page load; the inactive
  // pane's list element is brand new, so wire it now so cross-pane
  // drag-and-drop works in both directions.
  WireFileRowDragAndDrop(inactivelist);

  RenderActionToolbar();
  // Re-render the active pane so its previously-rendered card rows
  // are replaced with table rows now that dual-pane is on, and to
  // pick up the (possibly restored-from-URL) view mode.
  RenderFiles();
  LoadInactivePane(inactivepath, false);
  ApplyPaneStateToURL();
}

// ====================================================================
export function DisableDualPane()
{
  let container = E('.DualPaneContainer');

  if (!container)
  {
    state.gDualPane = 0;
    state.gActiveSide = 'left';
    ApplyPaneStateToURL();
    return;
  }

  // The .FileList element already lives in whichever physical side
  // is active (EnableDualPane builds the DOM that way, and SwapPanes
  // keeps the invariant by flipping classnames). currentpath /
  // currentdirs / currentfiles already match. Just move .FileList
  // out of the container and drop the rest.
  let filelist  = container.querySelector('.FileList');
  let parent    = container.parentElement;

  if (filelist && parent)
  {
    parent.insertBefore(filelist, container);
  }

  container.removeEventListener('click', OnPaneClick, true);
  container.remove();

  state.gDualPane = 0;
  // Reset so a subsequent EnableDualPane (without ?active=right in
  // the URL) starts with the active pane on the left as expected.
  state.gActiveSide = 'left';
  // Strips ?dual / ?other / ?active / ?view / ?otherview from the URL
  // since BuildPaneQueryString returns '' when gDualPane is off.
  ApplyPaneStateToURL();

  RenderActionToolbar();
  // Repaint so the freshly-restored .FileList reflects current state.
  RenderFiles();
}

// ====================================================================
function BuildPaneHeader(side, path)
{
  let header  = document.createElement('div');
  header.className = 'PaneHeader';
  header.dataset.side = side;
  header.innerHTML = `
    <span class="PaneStatus" title="Active pane">●</span>
    <span class="PanePath" title="${EncodeEntities(path)}">${EncodeEntities(path)}</span>
    <span class="PaneSpacer"></span>
    <button type="button" class="PaneButton PaneToggleView${state.gDualPane ? '' : ' Hidden'}" title="Toggle thumbnail view" data-action="pane.toggleview" data-side="${side}">▦</button>
    <button type="button" class="PaneButton PaneUp"      title="Up one folder"     data-action="pane.up" data-side="${side}">↑</button>
    <button type="button" class="PaneButton PaneHome"    title="Go to root"        data-action="pane.home" data-side="${side}">🏠</button>
    <button type="button" class="PaneButton PaneRefresh" title="Refresh this pane" data-action="pane.refresh" data-side="${side}">⟳</button>
    <button type="button" class="PaneButton PaneSwap"    title="Swap panes (Tab)"  data-action="pane.swap">⇄</button>
  `;
  return header;
}

// ====================================================================
function UpdatePaneHeader(side, path)
{
  let pane = E('.Pane' + (side == 'left' ? 'Left' : 'Right'));
  if (!pane) return;
  let pathel = pane.querySelector('.PanePath');
  if (pathel)
  {
    pathel.textContent = path;
    pathel.title = path;
  }
}

// ====================================================================
// Repaint the inactive pane's .FileListInactive from gOther* state.
// Called by RenderFiles whenever the active pane re-renders so sort,
// hidden-files toggle, view-mode, etc. propagate to both sides.
function UpdateInactiveVisibleWindow()
{
  if (!state.gDualPane) return;
  if (!PaneIsVirtualized(state.gOtherDisplayMode, state.gOtherDirs, state.gOtherFiles)) return;

  var container = E('.FileListInactive');
  if (!container) return;

  // The inactive pane always scrolls itself (it lives inside a pane
  // with its own overflow), so its own scrollTop is the right offset
  // in table mode; grid mode resolves it via GridViewport.
  var scrollTop = (state.gOtherDisplayMode == 'list') ? container.scrollTop : null;

  PaintFileList(container, state.gOtherDirs, state.gOtherFiles, state.gOtherPath, state.gOtherDisplayMode, scrollTop, null);
}

function AttachInactiveScrollHandler()
{
  var container = E('.FileListInactive');
  if (!container) return;
  if (container._scrollAttached) return;
  container._scrollAttached = true;
  // Same rAF throttle as the active pane — see AttachScrollHandler.
  container.addEventListener('scroll', function() {
    if (gInactiveScrollUpdatePending) return;
    gInactiveScrollUpdatePending = requestAnimationFrame(function() {
      gInactiveScrollUpdatePending = null;
      UpdateInactiveVisibleWindow();
    });
  });
}

export function RenderInactivePane()
{
  let inactivelist = E('.FileListInactive');
  if (!inactivelist) return;
  // The inactive pane has its own width, so it needs its own grid
  // measurement — PaintFileList handles that.
  PaintFileList(inactivelist, state.gOtherDirs, state.gOtherFiles, state.gOtherPath, state.gOtherDisplayMode, inactivelist.scrollTop, null);
  // Apply the mode classes from the inactive pane's OWN mode, so the
  // two panes can sit in different view styles simultaneously.
  ApplyViewModeClasses(inactivelist, state.gOtherDisplayMode);
  // Attach scroll handler for the inactive pane's virtualized window
  AttachInactiveScrollHandler();
}

// ====================================================================
// Fetch the inactive pane's listing (dirs + files) and re-render.
// Used on initial dual-pane activation, on Refresh, and on inactive-
// pane folder navigation.
// `pushHistory` defaults to true — moving the inactive pane is a
// navigation and should be undoable. Pass false when the history entry
// already describes this state (popstate, enabling dual-pane, and the
// post-mutation refresh, which is not a navigation at all).
export async function LoadInactivePane(path, pushHistory)
{
  // Normalized on the way in. This is where a path from the URL, a
  // favorite, a search result or a pane header enters the state, and
  // every path built from it afterwards assumes no trailing slash.
  // An empty path still means the root.
  path = NormalizeDirPath(path);

  if (pushHistory === undefined) pushHistory = true;

  // Show loading spinner in the inactive pane
  var inactivelist = E('.FileListInactive');
  if (inactivelist)
  {
    inactivelist.innerHTML = '<div class="LoadingSpinner"><div class="SpinnerRing"></div><div class="SpinnerText">Loading\u2026</div></div>';
  }

  // Its own counter: the two panes hold disjoint state and
  // RefreshCurrentFolder runs them back to back on purpose.
  const seq = ++gInactiveLoadSeq;

  let resp = await API(
    '/_fileapi/getfolders',
    {
      dirname:        path,
      includefiles:   1
    },
    // Revalidate rather than re-download. The live watcher and every
    // post-mutation refresh re-list the folder already on screen, and
    // an unchanged folder now costs a 304 instead of its whole body.
    { etag: true }
  );

  // Superseded — see the same guard in LoadActivePane.
  if (seq !== gInactiveLoadSeq)
  {
    return;
  }

  if (!resp)
  {
    // Remove spinner on failure too — leave the empty container
    if (inactivelist && inactivelist.querySelector('.LoadingSpinner'))
    {
      inactivelist.innerHTML = '';
    }
    return;
  }

  state.gOtherPath  = path;
  state.gOtherDirs  = resp.dirinfos || [];
  state.gOtherFiles = resp.files    || [];
  state.freespace = resp.freespace || 0;

  // Apply the active pane's sort to the inactive pane so both sides
  // stay visually consistent. SortFiles operates on the active globals,
  // so we briefly mirror the inactive arrays through them.
  SortInactiveLikeActive();

  let inactiveside = (state.gActiveSide == 'left') ? 'right' : 'left';
  UpdatePaneHeader(inactiveside, state.gOtherPath);
  ApplyPaneStateToURL(pushHistory);
  // Breadcrumb hrefs include the dual-pane query string (so a full-
  // reload navigation preserves the layout) — that string depends on
  // gOtherPath, so the toolbar has to be re-emitted whenever the
  // inactive pane moves.
  RenderActionToolbar();

  RenderInactivePane();
}

// ====================================================================
// Fetch and render the listing for the folder the page was opened on.
//
// The server used to inline this listing into the page's bootstrap
// island, so it walked the directory once to build the HTML and the
// client walked it again through getfolders on the very next
// navigation. Nothing was gained by inlining it — .FileList ships
// empty and every row is built here in BuildFileListHTML — while the
// document grew without bound with the folder. There is now one code
// path for listing a folder, and this is it.
//
// `canread` is bootstrapped by the server. When the client may not
// read, skip the fetch rather than firing a request we know will be
// refused, so the login empty-state renders exactly as it did before.
export async function LoadInitialListing()
{
  if (!state.canread)
  {
    state.currentdirs  = [];
    state.currentfiles = [];
    RenderFiles();
    return;
  }

  // No history push: this listing IS the entry the browser is already
  // sitting on, and pushing it would leave a duplicate that swallows
  // the user's first Back press.
  await LoadActivePane(state.currentpath, false);
}

// ====================================================================
// Per-folder view. A mode the user picked for this folder wins;
// otherwise a mostly-image folder shows as the gallery grid when the
// global mode is the default list. The auto choice is never persisted.
var gAutoViewed = false;

export function IsMostlyImages(files)
{
  let total  = 0;
  let images = 0;

  for (let r of files || [])
  {
    if (IsHiddenEntry(r)) { continue; }

    total++;

    if (IMAGES.has(SplitFileName(EntryDisplayName(r))[1].toLowerCase())) { images++; }
  }

  return images >= 4 && images >= total * 0.6;
}

export function ApplyFolderView()
{
  if (state.gDualPane) { return; }

  let chosen = LoadUIState('folderViews', {})[state.currentpath];
  // Phones with no saved choice default to compact rows.
  let fallback = IsNarrowScreen() ? 'ledger' : 'list';
  let global = LoadUIState('viewMode', fallback);

  if (!ViewModeById(global)) { global = fallback; }

  if (chosen && ViewModeById(chosen))
  {
    state.filedisplaymode = chosen;
    gAutoViewed     = false;
  }
  else if (global === fallback && IsMostlyImages(state.currentfiles))
  {
    state.filedisplaymode = 'icon';
    gAutoViewed     = true;
  }
  else
  {
    state.filedisplaymode = global;
    gAutoViewed     = false;
  }
}

// ====================================================================
// Reload the active pane's listing in place (used when dual-pane is
// on and the user navigates to a folder in the active pane — we
// replace the global trio rather than reload the whole page).
//
// `pushHistory` defaults to true — a navigation should be undoable.
// Pass false when the listing being loaded is the one the current
// history entry already represents (see LoadInitialListing).
export async function LoadActivePane(path, pushHistory)
{
  // Normalized on the way in — see LoadInactivePane. Every caller is
  // covered by this one line: navigation, popstate, favorites, search
  // results, pane headers and the initial listing alike.
  path = NormalizeDirPath(path);

  if (pushHistory === undefined) pushHistory = true;

  // Show loading spinner in the active pane
  var activelist = E('.FileList');
  if (activelist)
  {
    activelist.innerHTML = '<div class="LoadingSpinner"><div class="SpinnerRing"></div><div class="SpinnerText">Loading\u2026</div></div>';
  }

  // Claim this load. See `gActiveLoadSeq` for why a reply that arrives
  // late must not be applied.
  const seq = ++gActiveLoadSeq;

  let resp = await API(
    '/_fileapi/getfolders',
    {
      dirname:        path,
      includefiles:   1
    },
    // Revalidate rather than re-download. The live watcher and every
    // post-mutation refresh re-list the folder already on screen, and
    // an unchanged folder now costs a 304 instead of its whole body.
    { etag: true }
  );

  // A newer load for this pane started while this one was in flight. Its
  // reply — or the spinner it installed — owns the pane now, so applying
  // this one would render the folder the user already left AND push its
  // URL over the newer one, making Back land somewhere they never were.
  if (seq !== gActiveLoadSeq)
  {
    return;
  }

  if (!resp)
  {
    // RenderFiles() won't be called on failure, so clear spinner manually
    if (activelist && activelist.querySelector('.LoadingSpinner'))
    {
      activelist.innerHTML = '';
    }
    return;
  }

  // New listing: the selected names no longer refer to anything here,
  // and neither does the instant-search filter that was narrowing the
  // folder we just left. A re-listing of the same folder keeps the
  // filter: the live watcher causes those by itself, and the narrowed
  // list would jump back to the whole folder under the person reading it.
  ClearSelectionModel();

  if (pushHistory || path !== state.currentpath) { ClearNameFilter(); }

  state.currentpath  = path;
  state.currentdirs  = resp.dirinfos || [];
  state.currentfiles = resp.files    || [];
  UpdateDocumentTitle(state.currentpath);
  state.freespace = resp.freespace || 0;
  RefreshQuota(false);
  state.gFileListContext = 'folder';
  state.gSemanticHits    = new Map();
  ApplyFolderView();

  SortFiles(state.currentsort);
  UpdatePaneHeader(state.gActiveSide, state.currentpath);
  // Keep the browser URL pathname in sync with the active pane so a
  // refresh restores this folder (instead of snapping back to whatever
  // URL the user originally landed on). Breadcrumb hrefs are also
  // re-rendered with the fresh path here.
  ApplyPaneStateToURL(pushHistory);
  RenderActionToolbar();
}

// ====================================================================
// Drop-in replacement for window.location.reload(1) after a file
// mutation. Re-fetches the current folder via /_fileapi/getfolders
// (includefiles=1) and re-renders in place, preserving scroll/slideshow
// state. In dual-pane mode the inactive side is also refreshed because
// cross-pane move/copy and transcode output can land there.
export async function RefreshCurrentFolder(options)
{
  // Neither call pushes. This is a re-listing of the folder already on
  // screen, not a navigation: pushing here meant deleting five files
  // left five identical history entries, so Back appeared dead until
  // the user had pressed it once per mutation — and the live-watch
  // auto-refresh did the same thing without the user acting at all.
  await LoadActivePane(state.currentpath, false);

  if (state.gDualPane)
  {
    await LoadInactivePane(state.gOtherPath, false);
  }

  // A live-watch refresh is not the user acting, and recounting the
  // trash on every one kept a listtrash running nonstop on a busy root.
  if (options && options.fromwatch)
  {
    RefreshTrashCountSoon();
  }
  else
  {
    RefreshTrashCount();
  }
}

// ====================================================================
// Repaint .UploadFormContainer based on canwrite. Server renders the
// initial state; this is what we call after a login/logout flips
// canwrite at runtime so the upload UI appears or disappears without
// a full page reload. The .filetoupload / .filetouploadfolder change
// handlers are re-bound here because the inputs are recreated.
export function RenderUploadForm()
{
  let container = E('.UploadFormContainer');

  if (!container)
  {
    return;
  }

  if (state.canwrite)
  {
    container.innerHTML = `
<h3>${T('Upload Files Here')}</h3>

<form class="UploadForm">
  <div class="UploadFormRow">
    <input type="file" class="filetoupload" multiple hidden aria-label="${T('Upload Files Here')}">
    <button type="button" class="Color3 Raised Rounded Pad50 LinkButton ChooseFilesButton" data-action="upload.choose">📤 ${T('Choose files')}</button>
    <span class="Dim">${T('or drop files anywhere on this page')}</span>
    <input type="file" class="filetouploadfolder" webkitdirectory directory multiple style="display:none">
    <button type="button" class="Color3 Raised Rounded Pad50 UploadFolderButton LinkButton" data-action="upload.choosefolder">📁 ${T('Upload folder')}</button>
    <span class="FolderStats"></span>
  </div>
  <div class="UploadedFiles"></div>
</form>
`;

    // Populate stats for the current folder (folder stats are now
    // rendered inside the upload form, not the file list).
    let totalSize = state.currentfiles.reduce(function(sum, f) { return sum + (f.size || 0); }, 0);
    UpdateFolderStats(state.currentdirs.length, state.currentfiles.length, totalSize);

    AddHandler(
      '.filetoupload',
      'change',
      function()
      {
        UploadFile();
      }
    );

    AddHandler(
      '.filetouploadfolder',
      'change',
      function()
      {
        let el     = E('.filetouploadfolder');
        let files  = el ? Array.from(el.files || []) : [];
        if (!files.length)
        {
          return;
        }
        ProcessUploadFiles(files, {});
        try { el.value = ''; } catch(_) {}
      }
    );

    WireUploadDragAndDrop();
  } else
  {
    container.innerHTML = '';
  }
}

// ====================================================================
// Apply currentsort to gOther* arrays in place, using the SAME
// comparator factory the active pane uses (SortComparators in
// 15_render.js) so the inactive pane never sorts differently from the
// active one. Unknown modes fall back to name-ascending, matching the
// active pane's default ordering. A null dircmp ('random') leaves the
// inactive directories in place, just like the active side.
function SortInactiveLikeActive()
{
  let cmp = SortComparators(state.currentsort) || SortComparators('filename');

  if (cmp.dircmp)
  {
    state.gOtherDirs.sort(cmp.dircmp);
  }
  state.gOtherFiles.sort(cmp.filecmp);

  // Same in-place reorder as SortFiles, and the cache may be holding
  // the inactive pane's arrays if that pane painted last.
  InvalidateVisibleEntriesCache();
}

// ====================================================================
// Click delegate wired to .DualPaneContainer in capture phase. Two
// jobs: (1) figure out which physical side was clicked; if it's the
// inactive side, swap state so the click target now lives in the
// active pane. (2) If a folder anchor was clicked, intercept the
// browser's default navigation and re-fetch in place. File anchors
// are left to navigate normally (download / preview).
function OnPaneClick(e)
{
  let pane = e.target.closest ? e.target.closest('.Pane') : null;
  if (!pane) return;

  let clickedside = pane.classList.contains('PaneLeft') ? 'left' : 'right';

  // Activating the other pane: swap state + classnames so the
  // selectors that look at .FileList now find the clicked side.
  if (clickedside != state.gActiveSide)
  {
    SwapPanes();
  }

  // Header buttons handle their own onclick — let them through.
  if (e.target.closest && e.target.closest('.PaneHeader'))
  {
    return;
  }

  let folderanchor = e.target.closest ? e.target.closest('a.FileEntry.Directory') : null;

  if (folderanchor)
  {
    // Don't intercept when the user is selecting (the row checkbox
    // and menu element bubble up into the anchor click).
    if (e.target.closest('.SelectBox')
      || e.target.closest('.SelectToHereBox')
      || e.target.closest('.MenuElement'))
    {
      return;
    }

    e.preventDefault();
    e.stopPropagation();
    // Folder anchors at root render with a relative href (e.g.
    // href="Documents") that the browser would resolve against the
    // current location. We bypass that and resolve against the
    // active pane's own currentpath instead, so the right pane
    // can be at /foo while the browser URL is still /.
    let raw = folderanchor.getAttribute('href') || '';
    let path;
    if (raw.charAt(0) === '/')
    {
      path = decodeURIComponent(StripURLBase(raw));
    } else
    {
      let sep = state.currentpath.endsWith('/') ? '' : '/';
      path = state.currentpath + sep + decodeURIComponent(raw);
    }
    LoadActivePane(path);
  }
}

// ====================================================================
// Scrolls the active file list by keyboard.
//
// `kind` is 'top' | 'bottom' | 'pageup' | 'pagedown'. Returns true when
// this handled the key, false when the browser should.
//
// Which element scrolls is a property of the mode, and it is the same
// rule GridViewport encodes: in dual-pane the list is its own overflow
// container, while in single-pane .FileList sits in normal document
// flow and the WINDOW scrolls past it. That distinction is the whole
// reason this function exists — when the window scrolls, Home / End /
// PgUp / PgDn already work, and taking them over would only risk
// diverging from the platform's own behaviour. When a div scrolls and
// nothing inside it has focus, the browser does nothing at all, which
// is the case the virtualized dual-pane list has always been in.
//
// Nothing here repaints: the debounced scroll listener AttachScrollHandler
// bound to this same element already does, so a keyboard scroll goes
// through exactly the path a wheel scroll does.
export function ScrollFileList(kind)
{
  var container = E('.FileList');

  if (!container) { return false; }

  var style = window.getComputedStyle(container);

  if (style.overflowY !== 'auto' && style.overflowY !== 'scroll')
  {
    return false;
  }

  // A page keeps two rows of context, the convention every list view
  // and text editor follows — a full-viewport jump loses the line the
  // reader was on.
  var page = Math.max(1, container.clientHeight - 2 * KEYBOARD_PAGE_OVERLAP_PX);

  switch (kind)
  {
    case 'top':
      container.scrollTop = 0;
      break;
    case 'bottom':
      container.scrollTop = container.scrollHeight;
      break;
    case 'pageup':
      container.scrollTop -= page;
      break;
    case 'pagedown':
      container.scrollTop += page;
      break;
    default:
      return false;
  }

  return true;
}

// ====================================================================
// Swap the two panes: classnames on the lists (so .FileList tracks
// the active side) and the global state trios. The DOM children of
// each pane are not moved — only the lists' identifiers and the JS
// state. Header active-pane indicators are updated to match.
export function SwapPanes()
{
  let container = E('.DualPaneContainer');
  if (!container) return;

  let active   = container.querySelector('.FileList');
  let inactive = container.querySelector('.FileListInactive');
  if (!active || !inactive) return;

  // Clear scroll-attached flags so the new .FileList / .FileListInactive
  // get their own scroll handlers after the class swap.
  delete active._scrollAttached;
  delete inactive._scrollAttached;

  active.classList.remove('FileList');
  active.classList.add('FileListInactive');
  inactive.classList.remove('FileListInactive');
  inactive.classList.add('FileList');

  let leftpane  = container.querySelector('.PaneLeft');
  let rightpane = container.querySelector('.PaneRight');
  if (leftpane && rightpane)
  {
    leftpane.classList.toggle('PaneActive');
    rightpane.classList.toggle('PaneActive');
  }

  // Swap state trios.
  let tmppath  = state.currentpath;
  let tmpdirs  = state.currentdirs;
  let tmpfiles = state.currentfiles;
  state.currentpath  = state.gOtherPath;
  state.currentdirs  = state.gOtherDirs;
  state.currentfiles = state.gOtherFiles;
  state.gOtherPath   = tmppath;
  state.gOtherDirs   = tmpdirs;
  state.gOtherFiles  = tmpfiles;

  // View mode follows the active pane through the swap, so the pane
  // the user just focused keeps reporting its own list/icon state to
  // ToggleView and the toolbar.
  let tmpmode       = state.filedisplaymode;
  state.filedisplaymode   = state.gOtherDisplayMode;
  state.gOtherDisplayMode = tmpmode;

  state.gActiveSide = (state.gActiveSide == 'left') ? 'right' : 'left';

  // Drop the selection on swap. It belonged to the pane that just
  // became inactive, and GetSelectedFilePaths reads the active pane's
  // basedir — so carrying it across would attach the new active pane's
  // directory to filenames from the other one.
  //
  // This used to strip `.Selected` off the old pane's rows; the model
  // is now the source of truth, and the repaint below re-projects it.
  // The instant-search filter goes for the same reason: it was typed
  // against the listing that just became inactive.
  ClearSelectionModel();
  ClearNameFilter();

  // URL pathname follows the active pane through the swap, and ?active
  // flips left↔right. Without this, refreshing after a swap would put
  // the user back on the pre-swap side.
  ApplyPaneStateToURL();

  RenderActionToolbar();
  UpdateSelectionCount();

  // Folder stats live outside the panes now, so the swap alone
  // doesn't update them — do it explicitly.
  let totalSize = state.currentfiles.reduce(function(sum, f) { return sum + (f.size || 0); }, 0);
  UpdateFolderStats(state.currentdirs.length, state.currentfiles.length, totalSize);
}

// ====================================================================
// Pane header button handlers
export function PaneNavigate(side, path)
{
  if (side == state.gActiveSide)
  {
    LoadActivePane(path);
  } else
  {
    LoadInactivePane(path);
  }
}

function PaneUp(side)
{
  let path = (side == state.gActiveSide) ? state.currentpath : state.gOtherPath;
  if (path == '/' || path == '') return;
  let parent = path.replace(/\/[^\/]*$/, '');
  if (!parent) parent = '/';
  PaneNavigate(side, parent);
}

function PaneRefresh(side)
{
  let path = (side == state.gActiveSide) ? state.currentpath : state.gOtherPath;
  PaneNavigate(side, path);
}

// ====================================================================
// Delegated actions for the pane headers, the table-view sort header and
// the per-row controls (see 00a_actions.js).
//
// The per-row actions (`row.*`) are the ones the migration note in
// 00a_actions.js is about: they sit inside the file list, whose container
// carries a CAPTURE-phase listener (OnFileListImageClick) that calls
// stopPropagation for thumbnail clicks. Capture runs before bubble, so
// that listener still suppresses these exactly as it suppressed the
// inline attributes.
RegisterAction('sort.togglefilename', () => ToggleSort('filename'));
RegisterAction('sort.togglesize',     () => ToggleSort('size'));
RegisterAction('sort.togglemodified', () => ToggleSort('modified'));

RegisterAction('row.menu',          (e, el) => OnFileMenu(e, el));
RegisterAction('row.select',        (e, el) => OnSelect(e, el));
RegisterAction('row.selecttohere',  (e, el) => SelectToHere(e, el));
RegisterAction('file.openthis',     (e, el) => OpenThisFile(el));

RegisterAction('act.login',         () => Login());

// The pane side used to be interpolated into the call
// (`PaneUp('${side}')`); it is a data attribute now.
RegisterAction('pane.toggleview', (e, el) => TogglePaneView(el.dataset.side));
RegisterAction('pane.up',         (e, el) => PaneUp(el.dataset.side));
RegisterAction('pane.home',       (e, el) => PaneNavigate(el.dataset.side, '/'));
RegisterAction('pane.refresh',    (e, el) => PaneRefresh(el.dataset.side));
RegisterAction('pane.swap',       () => SwapPanes());

// Thumbnail 404 → emoji stand-in. Capture-phase, because `error` does not
// bubble; see 00a_actions.js.
RegisterAction('thumb.fallback', (e, el) =>
{
  el.outerHTML = el.dataset.fallback || '';
});
