// ====================================================================
// The frontend's shared mutable state, in one object.
//
// An ES module import is a read-only binding, so a variable that more
// than one module (or a test) reassigns cannot simply be exported. It
// lives here instead and every read and write says `state.x`. A value
// only one module touches stays a plain variable in that module, and an
// object that is mutated in place but never replaced (gSelection,
// gActions) is exported by its owner. See docs/architecture.md.

// The page bootstrap: the JSON island src/features/page.shiba
// writes. Reading it here keeps those values off the global object.
const boot = ReadBootstrap();

function ReadBootstrap()
{
  let el = typeof document !== 'undefined' ? document.getElementById('shiba-bootstrap') : null;

  return el ? JSON.parse(el.textContent) : {};
}

function ReadCSRFToken()
{
  let el = typeof document !== 'undefined' ? document.querySelector('meta[name="csrf-token"]') : null;

  return el ? el.getAttribute('content') || '' : '';
}

export const state = {
  // ---- Page bootstrap (page.shiba) ----
  displaymode:             'none',
  serverurl:               '',
  loggedin:                boot.loggedin,
  canwrite:                boot.canwrite,
  canshell:                boot.canshell,
  canadmin:                boot.canadmin,
  canmanage:               boot.canmanage === true,
  urldownload:             !!boot.urldownload,
  semanticsearch:          !!boot.semanticsearch,
  rooterror:               boot.rooterror || '',
  writepossible:           boot.writepossible !== false,
  passkeys:                boot.passkeys || {},
  codemirrorversion:       boot.codemirrorversion || '',
  lazyversion:             boot.lazyversion || '',
  canread:                 boot.canread !== false,
  enableprivatefiles:      boot.enableprivatefiles,
  currentdirs:             boot.currentdirs,
  currentfiles:            boot.currentfiles,
  currentsort:             boot.currentsort,
  currentfontsize:         boot.fontsize,
  lastusedfolders:         boot.lastusedfolders,
  lastusedservers:         boot.lastusedservers,
  showhiddenfiles:         boot.showhiddenfiles,
  firstrun:                !!boot.firstrun,
  // First run AND a direct loopback visitor: ⚙ Settings opens for them.
  localsetup:              !!boot.localsetup,
  // Names this installation while nothing is secured yet; see SetupDismissed.
  setupid:                 boot.setupid || '',
  missingtools:            boot.missingtools || [],
  mediaformats:            boot.mediaformats || {},
  oneclickdownload:        boot.oneclickdownload,
  oneclickopen:            boot.oneclickopen,
  freespace:               boot.freespace,
  maxsearchseconds:        boot.maxsearchseconds || 300,
  indexstatus:             boot.indexstatus || {},
  urlbase:                 boot.basepath || '',
  hostname:                boot.hostname || '',
  csrf_token:              ReadCSRFToken(),

  // ---- 00_globals.js ----
  filestosend:             [],

  // Name of the row anchoring a shift-click range (last unmodified click).
  // A name rather than an element: with virtualization the anchor row can
  // be scrolled out of the DOM and a node reference would go stale.
  gLastSelectionAnchor:    null,

  // Name of the row that currently owns the roving tabindex (ArrowUp/
  // ArrowDown navigation) — a name, not an element, for the same
  // virtualization reason as gLastSelectionAnchor.
  gFocusedRowName:         null,
  filedisplaymode:         'list',
  pointerx:                0,
  pointery:                0,
  currentelement:          0,
  imageangle:              0,

  // Slideshow pinch-zoom + pan state. zoomscale==1 + zero
  // translation is the rest state where ordinary swipe gestures handle
  // next/prev/exit/delete. Once zoomed, single-finger drag pans instead.
  zoomscale:               1,
  zoomtx:                  0,
  zoomty:                  0,
  pinchstartdist:          0,
  pinchstartscale:         1,
  lastdragx:               0,
  lastdragy:               0,
  lasttaptime:             0,
  currentpath:             undefined, // Set by 00_globals.js.

  // Dual-pane (Midnight Commander–style) explorer.
  // gDualPane is the on/off toggle. The "active" pane is whichever
  // pane the user last interacted with; its dirs/files/path are kept
  // in the existing global trio (currentdirs/currentfiles/currentpath)
  // and its DOM list keeps the .FileList class so every existing
  // selector and helper continues to target it. The inactive pane's
  // state is tracked in the gOther* trio below and lives in a sibling
  // list with the .FileListInactive class. Activating a pane is just
  // a swap of these two trios + a swap of the two list classnames —
  // no DOM rebuild, so already-rendered rows and their selection state
  // are preserved.
  gDualPane:               0,
  gActiveSide:             'left', // 'left' | 'right' — physical side of active pane
  gOtherPath:              '/',
  gOtherDirs:              [],
  gOtherFiles:             [],

  // Per-pane view mode in dual-pane explorer. filedisplaymode tracks the
  // active pane; gOtherDisplayMode tracks the inactive pane. Both flip
  // alongside the *path/dirs/files trio in SwapPanes so the mode follows
  // the pane through Tab / ⇄ swaps. Lets the user press `v` on one pane
  // and leave the other untouched.
  gOtherDisplayMode:       'list',

  // Deferred-action capture for login interruptions.
  // When an action requires write auth and the user isn't logged in, the
  // closure is stashed here, the login modal opens, and Login()'s success
  // branch replays it instead of reloading the page (which would lose the
  // user's intent — selected files, target folder, typed name, etc.).
  gPendingAction:          null,
  gNextBackgroundTaskId:   0,

  // Running server-side jobs (`/_fileapi/jobs`) that this page is NOT
  // already showing as a gBackgroundTasks entry.
  //
  // gBackgroundTasks lives in page memory, and single-pane folder
  // navigation is a real browser navigation — so minimizing a transcode
  // and then opening a folder wiped the list while ffmpeg kept running,
  // and the ⚙ Tasks panel the Minimize toast points at answered "No
  // background tasks". The server's job registry is the durable record;
  // this is the panel's copy of it, refreshed on page load and whenever
  // the panel is opened. Matched to in-page tasks by task.jobid so a
  // visible overlay is not also listed as detached.
  gDetachedJobs:           [],

  // Tracks what the file list currently shows: 'folder' | 'search' | 'deepsearch'
  gFileListContext:        'folder',

  // Instant-search name filter, lower-cased, or '' for no filter.
  //
  // This is a MODEL-level filter, applied by IsHiddenEntry alongside the
  // hidden-file toggle, because the DOM is only ever the rendered window.
  // The previous implementation walked `Q('.Directory, .File')` and set
  // `display:none` on the non-matches, which in a folder past
  // GRID_VIRTUALIZE_MIN saw only the ~40-120 rows currently painted:
  // matches outside the window never appeared, "No files match" showed
  // while hundreds matched, hiding rows desynchronised the spacer
  // arithmetic, and the next scroll repaint rebuilt from the model and
  // silently dropped the filter. Filtering the model instead makes it
  // correct in every one of the thirteen view modes for free.
  //
  // Cleared whenever the listing is replaced (see LoadActivePane).
  gNameFilter:             '',
  gFolderTags:             undefined, // Set by 00_globals.js.

  // ---- 05_api.js ----
  // The `code` from the most recent buffered response that failed, or ''
  // when the last one succeeded. See the assignment in StreamAPI's
  // buffered sibling below.
  gLastErrorCode:          '',

  // Prose of the last `errors` reply, for callers that show it inline (`quiet`).
  gLastErrorMessage:       '',

  // ---- 07_search.js ----
  // Saved searches, kept server-side beside the favorite folders
  // (/_fileapi/savedsearches). The bar sits under the deep-search prompt.
  gSavedSearches:          [],
  // Semantic results: EntryPath -> {segment, loc, kind, excerpt}. Cleared per listing.
  gSemanticHits:           new Map(),

  // ---- 09_slideshow.js ----
  // The persisted display rotation (0/90/180/270) per href, from the same
  // batched fetch. See gUserRotatedHrefs below for why this does not
  // clobber a rotation the user has already dialled in this session.
  gSlideshowRotations:     {},

  // Video and audio in the slideshow overlay.
  //
  // Both render into `.FullScreenDocument` (RenderSlideshowDocument),
  // alongside text/PDF/office — the overlay already had a full-screen
  // surface, next/previous, a counter and an escape route, and neither
  // medium needed a viewer of its own.
  //
  // `gSlideshowMediaElement` is the one currently on screen, so the
  // Media Session action handlers and the repeat toggle can reach it
  // without a DOM query, and so ChangeImage can pause it before the next
  // item's markup replaces it.
  gSlideshowMediaElement:  null,

  // ---- 13_hotkeys_upload.js ----
  fileslefttoupload:       0,
  gUploadInFlight:         0,
  gUploadLargeInFlight:    0,

  // Monotonic, so a second ⬆ click genuinely lands in FRONT of the first:
  // two files promoted in order should start in that order, which a plain
  // boolean flag cannot express.
  gUploadPriority:         0,

  // ---- 16a_viewmodes.js ----
  // The mode `v` returns to when leaving the pictures, so the hotkey still
  // behaves like the two-way toggle it has always been even though there
  // are now thirteen modes.
  gLastListMode:           'list',

  // ---- 16c_quota.js ----
  gQuota:                  null,

  // ---- Formerly window properties ----
  slideshowhrefs:          undefined,
  slideshowposition:       undefined,
  slideshowbook:           undefined,
  slideshowplaytimer:      undefined,
  swipelock:               undefined,
  EditFileSave:            undefined,
  EditFileClose:           undefined,
};

if (Array.isArray(state.lastusedfolders))
{
  state.lastusedfolders.sort();
}
