import { AppURL, gModalStack, gSelection } from './00_globals.js';
import { RegisterAction, RegisterActions } from './00a_actions.js';
import { PluralWord, T } from './00b_i18n.js';
import {
  CompressFile, ConvertFile, DeCompressFile, DownloadSelectionAsZip,
  SendFilesToDevices,
} from './00c_lazy.js';
import { LoadUIState } from './01_state.js';
import {
  Bound, E, ETAText, HumanBytes, IsEmpty, PrefersReducedMotion, StrCmp,
} from './03_utils.js';
import { AddHandler, AddHTML, EncodeEntities, PromoteAnchorButtons } from './04_dom.js';
import { API, CSRFToken, RefreshCSRFToken } from './05_api.js';
import { CloseThisPopup, ExitFullScreen, Popup } from './06_popup.js';
import { DeepSearch, Search, Toast } from './07_search.js';
import {
  ChangeFontSize, ChooseSort, Login, RequireAuth, ToggleHiddenFiles,
  ToggleOneClickDownload, ToggleView,
} from './08_sort_view.js';
import {
  ChangeImage, CopyImageToClipboard, DeepSlideShow, GoToImage,
  NormalSlideShow, RandomImage, ResetSlideshowView, RotateImage,
  SetSlideshowRating, ShowSlideshowHelp, SlideshowZoomBy,
  ToggleSlideshowInfo, ToggleSlideshowPlay, ToggleSlideshowRepeat,
} from './09_slideshow.js';
import { EpubHotkey, SlideshowBookKeyBlocked } from './09b_bookreader.js';
import { DeleteFile, DeleteImage, GetSelectedFilePaths, UnDeleteFile } from './10_fileops.js';
import {
  CopyFile, DownloadAsAttachment, DuplicateFile, MoveFile, RenameFile,
  RunShellCommand,
} from './12c_fileops_ui.js';
import { AddFavoriteFile } from './12d_favorites.js';
import { EditImage, OpenFile } from './12e_openwith.js';
import { NewFolder, ShowRecentFiles } from './12f_newitems.js';
import { ShowHotkeys } from './14_drag_menus.js';
import { SelectAll, UpdateSelectionCount } from './15_render.js';
import { ViewFile } from './15a_codeviewer.js';
import {
  ApplySelectionToDOM, EntryDisplayName, GridMetricsFor,
  RefreshCurrentFolder, RowName, ScrollFileList, SwapPanes, ToggleDualPane,
  UpdateVisibleWindow, VisibleEntryNames,
} from './16_panes.js';
import { RefreshQuota } from './16c_quota.js';
import { state } from './state.js';


// ====================================================================
// Which way each navigation key scrolls. A table rather than four more
// `case` bodies, so the key names and the scroll kinds line up in one
// place and a fifth binding is one line.
var HOTKEY_SCROLL_KINDS = {
  'Home':     'top',
  'End':      'bottom',
  'PageUp':   'pageup',
  'PageDown': 'pagedown',
};

// ====================================================================
export async function OnHotkey(e)
{
  // Ignore keystrokes aimed at a control that is itself consuming them.
  //
  // <select> and contenteditable were missing: typing a letter into an
  // open <select> jumps to the matching option, and a bare `d` or `p`
  // here is Delete / Permanent Delete — so choosing "documents" from a
  // dropdown could soft-delete the selection behind it. Both are read
  // off the event target rather than from a list of known controls,
  // since contenteditable can be on any element at all.
  let target    = e.target;
  let targettag = target.tagName ? target.tagName.toLowerCase() : '';

  if (targettag == 'input'
    || targettag == 'textarea'
    || targettag == 'select'
    || target.isContentEditable
  )
  {
    return 0;
  }

  // Don't hijack browser/OS shortcuts (e.g. Cmd/Ctrl-D bookmark, which
  // previously triggered DeleteFile). Bare keys only.
  if (e.ctrlKey || e.metaKey || e.altKey)
  {
    // Ctrl/Cmd+A selects the entries, not the page text.
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey
      && e.key.toLowerCase() === 'a'
      && !(typeof gModalStack !== 'undefined' && gModalStack.length)
      && !E('.FullScreen'))
    {
      e.preventDefault();
      SelectAll(1);
    }

    return 0;
  }

  // Don't fire single-key actions while a modal/popup is open — they'd
  // run behind the overlay. gModalStack is the popup system's open-modal
  // stack (see OpenModal/CloseModal in 06_popup.js). The slideshow
  // overlay (.FullScreen) is not a registered modal, so its hotkeys
  // below are unaffected.
  if (typeof gModalStack !== 'undefined' && gModalStack.length)
  {
    return 0;
  }

  // Two key maps, not one: the slideshow overlay owns the arrow keys
  // and rebinds several letters, so a single switch would have needed a
  // guard on every case. Split by which surface has the screen.
  if (E('.FullScreen'))
  {
    OnSlideshowHotkey(e);
    return 0;
  }

  await OnListingHotkey(e);
}

// ====================================================================
// Slideshow keys. Runs only while a `.FullScreen` overlay has the
// screen, which is why it can claim the arrow keys outright.
//
// Lifted out of `OnHotkey` along with its sibling below: that
// function was three hundred and thirty-six lines of which all but
// forty were two mutually exclusive switch statements.
function OnSlideshowHotkey(e)
{
  // Crop stage: its own surface; Escape closes it (99_main.js).
  if (E('.CropStage') || SlideshowBookKeyBlocked(e.key))
  {
    return;
  }

  // EPUB reader: its own overlay and keys.
  if (E('.EpubReader'))
  {
    EpubHotkey(e);
    return;
  }

  switch (e.key)
  {
    case 'ArrowRight':
      ChangeImage(1);
      break;
    case 'ArrowLeft':
      ChangeImage(-1);
      break;
    case 'ArrowUp':
      DeleteImage();
      break;
    case 'ArrowDown':
      // Escape is handled by the global keydown handler above so it
      // fires even when an <input> in the overlay has focus.
      ExitFullScreen();
      break;
    case 'r':
      RandomImage();
      break;
    case 'q':
      RotateImage(-1);
      break;
    case 'w':
      RotateImage(1);
      break;
    case 'g':
      GoToImage();
      break;
    case 'f':
      AddFavoriteFile();
      break;
    case 'c':
      // Bare `c`, not Ctrl/Cmd+C: this handler returns early on any
      // modifier (see the guard above), and taking the OS copy key
      // away from a page that has selectable text would be worse than
      // the shortcut it bought. Advertised as `c` in
      // SLIDESHOW_CONTROLS, which is what writes the help popup.
      CopyImageToClipboard();
      break;
    case 'e':
      EditImage();
      break;
    case ' ':
      // Space scrolls .FullScreen (it carries overflow: auto), so the
      // default has to go or every play/pause also jumps the overlay.
      e.preventDefault();
      ToggleSlideshowPlay();
      break;
    case '+':
    case '=':
      SlideshowZoomBy(1.25);
      break;
    case '-':
      SlideshowZoomBy(1 / 1.25);
      break;
    case '0':
      ResetSlideshowView();
      break;
    case 'i':
      ToggleSlideshowInfo();
      break;
    case 'l':
      // Repeat the current audio/video track. Advertised as `l`
      // in SLIDESHOW_CONTROLS, which is what writes the help popup.
      ToggleSlideshowRepeat();
      break;
    case '?':
      ShowSlideshowHelp();
      break;
    case '1':
    case '2':
    case '3':
    case '4':
    case '5':
      // Same rule as the star strip: the rating you already have
      // toggles back off, so there is no separate "clear" key.
      SetSlideshowRating(parseInt(e.key, 10));
      break;
  }
}

// ====================================================================
// Roving-tabindex row navigation: move the focused row by one
// without needing Tab three times per row (menu, checkbox, link).
// Clamped, not wrapped — this is a file list, not a slideshow.
//
// Split out of OnListingHotkey, which this file's own bundle-size guard
// (see scripts/check-bundle.sh) caps at 250 lines.
// How many rendered entries share the first one's row, so Up and
// Down step a whole grid row. 1 in lists and when nothing is rendered.
function GridColumnCount()
{
  let list = E('.FileList');
  let rows = list ? list.querySelectorAll('.FileEntry') : [];

  if (!rows.length) { return 1; }

  let top = Math.round(rows[0].getBoundingClientRect().top);
  let n   = 0;

  while (n < rows.length && Math.abs(Math.round(rows[n].getBoundingClientRect().top) - top) <= 2)
  {
    n++;
  }

  return Math.max(1, n);
}

// ====================================================================
// Space toggles the selection of the focused entry (the row
// itself, or the roving-tabindex row when focus is on the page).
function ToggleFocusedSelection(e)
{
  let t     = e.target;
  let onrow = !!(t && t.classList && t.classList.contains('FileEntry'));

  if (!onrow && t !== document.body)
  {
    return;
  }

  let name = onrow ? RowName(t) : state.gFocusedRowName;

  if (name === null || name === undefined)
  {
    return;
  }

  e.preventDefault();

  if (gSelection.has(name))
  {
    gSelection.delete(name);
  } else
  {
    gSelection.add(name);
  }

  state.gLastSelectionAnchor = name;
  state.gFocusedRowName      = name;

  ApplySelectionToDOM();
  UpdateSelectionCount();
}

// ====================================================================
function MoveRowFocus(e)
{
  let names = VisibleEntryNames(state.currentdirs, state.currentfiles);

  if (!names.length) { return; }

  let cols  = GridColumnCount();
  let horiz = e.key === 'ArrowLeft' || e.key === 'ArrowRight';

  // Left/Right only mean something where entries sit side by side.
  if (horiz && cols < 2) { return; }

  let delta   = (e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : 1) * (horiz ? 1 : cols);
  let current = state.gFocusedRowName !== null ? names.indexOf(state.gFocusedRowName) : -1;
  let next    = (current < 0)
    ? 0
    : Bound(current + delta, 0, names.length - 1, 0);

  state.gFocusedRowName = names[next];

  ApplySelectionToDOM();
  FocusRowByName(state.gFocusedRowName);

  e.preventDefault();
}

// ====================================================================
// Opens a prompt one keypress later. The prompt focuses its own field,
// and focusing it inside this keydown sends the same key (and its keyup)
// into the field: `r` renamed the file to "r", `t` searched for "t".
// Short enough not to feel laggy, long enough to outlast the keyup.
const HOTKEY_PROMPT_DELAY = 250;

function OpenPromptSoon(fn)
{
  setTimeout(fn, HOTKEY_PROMPT_DELAY);
}

// ====================================================================
// Keys for the ordinary file listing.
//
// `async` because several of these await a mutation before the next
// repaint — `OnHotkey` was already async for the same reason.
export async function OnListingHotkey(e)
{
  // A11Y user preference: suppress bare single-character shortcuts,
  // which are a typing hazard for anyone navigating by keyboard — a
  // stray `d` soft-deletes the selection, `p` permanently deletes it.
  // Modifier combos already returned in `OnHotkey`; the arrow/paging
  // keys and Escape are multi-character and so unaffected, as is
  // slideshow navigation (`OnSlideshowHotkey`). Default off,
  // so existing behaviour is preserved. Toggled from the ❓ hotkey help
  // panel (see ShowHotkeys in 14_drag_menus.js).
  if (e.key.length === 1 && e.key !== ' '
    && LoadUIState('disableSingleKeyShortcuts', false))
  {
    return 0;
  }

  switch (e.key)
  {
    case ' ':
      ToggleFocusedSelection(e);
      break;
    case 'F2':
      if (!IsEmpty(GetSelectedFilePaths()))
      {
        e.preventDefault();
        RenameFile();
      }
      break;
    case 'a':
      SelectAll(1);
      break;
    case 'n':
      SelectAll(0);
      break;
    case 'm':
      if (!IsEmpty(GetSelectedFilePaths()))
      {
        MoveFile();
      }
      break;
    case 'c':
      if (!IsEmpty(GetSelectedFilePaths()))
      {
        CopyFile();
      }
      break;
    case 'D':
      if (!IsEmpty(GetSelectedFilePaths()))
      {
        await DuplicateFile();
      }
      break;
    case 'd':
      if (!IsEmpty(GetSelectedFilePaths()))
      {
        DeleteFile();
      }
      break;
    case 'p':
      if (!IsEmpty(GetSelectedFilePaths()))
      {
        DeleteFile(1);
      }
      break;
    // The physical Delete key does what 'd' does; Shift+Delete does
    // what 'p' does — DeleteFile(1) already routes through
    // ConfirmPermanentDelete (10_fileops.js), so this is only hotkey
    // wiring, not a second dialog. `disableSingleKeyShortcuts` above
    // only suppresses length-1 keys, and 'Delete' is not one, so a
    // keyboard user who turned that a11y toggle on still gets this key.
    case 'Delete':
      if (!IsEmpty(GetSelectedFilePaths()))
      {
        DeleteFile(e.shiftKey ? 1 : 0);
      }
      break;
    case 'u':
      if (!IsEmpty(GetSelectedFilePaths()))
      {
        UnDeleteFile();
      }
      break;
    case 'r':
      if (!IsEmpty(GetSelectedFilePaths()))
      {
        OpenPromptSoon(RenameFile);
      }
      break;
    case 'l':
      if (!IsEmpty(GetSelectedFilePaths()))
      {
        DownloadAsAttachment();
      }
      break;
    case 'q':
      if (!IsEmpty(GetSelectedFilePaths()))
      {
        DeCompressFile();
      }
      break;
    case 'e':
      ShowRecentFiles();
      break;
    case 'w':
      OpenPromptSoon(Login);
      break;
    case 'y':
      OpenPromptSoon(RunShellCommand);
      break;
    case 'v':
      ToggleView();
      break;
    case ';':
      ToggleOneClickDownload();
      break;
    case 's':
      ChooseSort();
      break;
    case 't':
      OpenPromptSoon(Search);
      break;
    case 'f':
      OpenPromptSoon(DeepSearch);
      break;
    case 'k':
      OpenPromptSoon(NewFolder);
      break;
    case 'V':
      await ViewFile();
      break;
    case 'Z':
      DownloadSelectionAsZip();
      break;
    case 'z':
      NormalSlideShow();
      break;
    case 'x':
      DeepSlideShow();
      break;
    case 'h':
    // `?` is what everyone tries first for help, in every tool this
    // one sits beside. An alias, not a replacement: `h` is what the
    // help panel itself documents and what existing users have.
    case '?':
      ShowHotkeys();
      break;
    // The three conventions borrowed from the file managers and
    // web apps this competes with. `/` is universally "search here";
    // it opens the same dialog `t` does, behind the same delay, so
    // the keypress is not typed into the input that is about to take
    // focus.
    case '/':
      e.preventDefault();
      OpenPromptSoon(Search);
      break;
    // Keyboard scrolling of the list. ScrollFileList only claims the
    // key when the list is its own scroll container (dual-pane) —
    // in single-pane the window scrolls and the browser's own
    // handling is already correct, so it is left alone rather than
    // reimplemented slightly differently.
    case 'Home':
    case 'End':
    case 'PageUp':
    case 'PageDown':
      if (ScrollFileList(HOTKEY_SCROLL_KINDS[e.key]))
      {
        e.preventDefault();
      }
      break;
    case 'ArrowUp':
    case 'ArrowDown':
    case 'ArrowLeft':
    case 'ArrowRight':
      MoveRowFocus(e);
      break;
    case 'i':
      await ToggleHiddenFiles();
      break;
    case 'g':
      await SendFilesToDevices();
      break;
    case 'b':
      await ConvertFile();
      break;
    case 'j':
      OpenPromptSoon(CompressFile);
      break;
    case 'o':
      await OpenFile();
      break;
    case '.':
      ChangeFontSize(1);
      break;
    case ',':
      ChangeFontSize(-1);
      break;
    case '\\':
      ToggleDualPane();
      break;
    case 'Tab':
      if (state.gDualPane)
      {
        e.preventDefault();
        SwapPanes();
      }
      break;
  }
}

// ====================================================================
// Focus the row for `name`, scrolling it into view first if row
// virtualization has it outside the rendered window.
//
// Scoped to the plain file list (list/card/icon), same as the ARIA grid
// semantics in BuildFileListHTML — the twelve alternate view modes
// window and scroll differently and are out of scope here.
export function FocusRowByName(name)
{
  if (name === null) { return; }

  var list = E('.FileList');

  if (!list) { return; }

  var escaped = CSS.escape(name);
  var row     = list.querySelector('.FileEntry[data-name="' + escaped + '"]');

  if (row)
  {
    row.focus();
    return;
  }

  // Off-screen under virtualization: work out where the row would sit
  // and scroll there, then repaint the window SYNCHRONOUSLY —
  // UpdateVisibleWindow, not the rAF-throttled scroll handler — so a
  // focus move does not visibly lag a frame behind the keypress.
  var names = VisibleEntryNames(state.currentdirs, state.currentfiles);
  var index = names.indexOf(name);

  if (index < 0) { return; }

  var tableview = state.gDualPane && state.filedisplaymode == 'list';
  var target;

  if (tableview)
  {
    target = index * 36; // FileListWindow's fixed table-row pitch
  } else
  {
    var metrics = GridMetricsFor(list, state.filedisplaymode, state.currentpath);

    // Nothing measured yet for this (mode, width, folder) — the window
    // is below GRID_VIRTUALIZE_MIN or hasn't painted once at this width.
    // Either way there is no pitch to scroll by, so give up rather than
    // guess.
    if (!metrics) { return; }

    target = Math.floor(index / metrics.columns) * metrics.pitch;
  }

  var style = window.getComputedStyle(list);

  if (style.overflowY === 'auto' || style.overflowY === 'scroll')
  {
    list.scrollTop = target;
  } else
  {
    // Single-pane: .FileList sits in normal document flow and the
    // WINDOW scrolls past it (see GridViewport).
    window.scrollTo(0, target + list.getBoundingClientRect().top + window.scrollY);
  }

  UpdateVisibleWindow();

  var row2 = list.querySelector('.FileEntry[data-name="' + escaped + '"]');

  if (row2) { row2.focus(); }
}

// `replaced` counts files this batch overwrote an existing name of,
// zeroed after each "All uploads complete" toast so it never leaks into a
// later, unrelated batch's count.
export var gUploadStats        = { total: 0, done: 0, failed: 0, replaced: 0 };

// Byte-level progress for the aggregate bar, and the per-folder split.
//
// A file COUNT is the wrong progress measure for the case that hurts:
// pick a folder of 400 photos and one 3 GB video and the count sits at
// 99% for as long as the whole upload actually takes. Bytes are what the
// user is waiting for, so bytes are what the bar shows — the count is
// still reported beside it, because "312 of 401" is what tells them
// whether anything is stuck.
//
// `folders` is keyed by the top-level directory each file is going into
// ('' for a plain multi-file pick), because a folder upload is what the
// user thinks they started: one operation, not four hundred.
var gUploadBytes        = { total: 0, loaded: 0, folders: {}, samples: [] };

// Minimum wall-clock gap between two ETA samples. The bars and the
// percentages still repaint on every progress event; only the sliding
// window the remaining-time estimate is derived from is throttled, so a
// burst of events spanning milliseconds cannot report "~0s" for an
// upload with ten minutes left.
export var UPLOAD_ETA_SAMPLE_MIN_MS = 400;

// How many (time, bytes) samples the estimate averages over. Ten at a
// 400 ms floor is about four seconds of history — long enough to ride
// out a stalled chunk, short enough to follow a real speed change.
export var UPLOAD_ETA_SAMPLES       = 10;

// Per-row File handle stash + monotonic id counter so retries
// after a row id is unset (e.g. duplicate rows from drag/drop) still find
// their File. Keyed by the same numeric id we put in the row class.
export var gUploadFileRefs     = {};
var gUploadRowCounter   = 0;
var gUploadCreatedDirs  = {};

// ====================================================================
// Build the URL the upload XHR posts to. relpath is the slash-separated
// directory under the current location (without filename); filename is
// the leaf. Both pieces are URI-encoded segment by segment so embedded
// slashes inside the relative path are preserved as path separators.
function MakeUploadUrl(relpath, filename)
{
  // currentpath is the decoded form of the active pane's folder.
  // window.location.pathname goes stale in dual-pane mode after LoadActivePane
  // (which updates currentpath but not the URL) and is also URL-encoded, which
  // would cause double-encoding here. We encode exactly once at the URL boundary.
  let basedir   = state.currentpath;

  if (relpath && relpath.length)
  {
    if (!basedir.endsWith('/'))
    {
      basedir  += '/';
    }
    let parts  = relpath.split('/').filter(p => p.length);
    basedir   += parts.join('/');
  }

  return AppURL(`/_fileapi/upload/${encodeURIComponent(filename)}/${encodeURIComponent(basedir)}`);
}

// ====================================================================
// Ensure each subdirectory along relpath exists on the server. Called
// before uploading a file from a folder drop / webkitdirectory pick.
// Cached per-page so we only POST once per dir.
async function EnsureUploadDir(relpath)
{
  if (!relpath || !relpath.length)
  {
    return;
  }

  let parts   = relpath.split('/').filter(p => p.length);
  let basedir = state.currentpath;
  if (!basedir.endsWith('/'))
  {
    basedir  += '/';
  }

  let acc  = '';
  for (let p of parts)
  {
    acc  = acc.length ? acc + '/' + p : p;

    if (gUploadCreatedDirs[acc])
    {
      continue;
    }

    let foldername  = basedir + acc;

    try
    {
      await API('/_fileapi/newfolder', { foldername: foldername });
    } catch (err)
    {
      // newfolder is idempotent server-side; ignore failures here and let
      // the upload itself report a real error.
    }

    gUploadCreatedDirs[acc]  = 1;
  }
}

// ====================================================================
// Original entry point used by the <input class="filetoupload"> change
// handler. Kept as a thin shim for backwards compatibility — all real
// work happens in ProcessUploadFiles.
export function UploadFile(fileselector = '.filetoupload', options = {})
{
  let el      = E(fileselector);
  let files   = el ? Array.from(el.files || []) : [];

  if (!files.length)
  {
    Toast(T('No file chosen!'), 5000, 'error');
    return;
  }

  // Snapshot the picked File objects into the deferred
  // closure. We reset the input below either way, so the closure must
  // own the file list directly — re-reading el.files post-login would
  // come back empty.
  if (!state.canwrite)
  {
    let snapshot      = files;
    let snapshotopts  = options;
    RequireAuth(function() { ProcessUploadFiles(snapshot, snapshotopts); });
    try { el.value = ''; } catch(_) {}
    return;
  }

  ProcessUploadFiles(files, options);

  // Reset the input so picking the same file again still triggers change.
  try { el.value = ''; } catch(_) {}
}

// ====================================================================
// The inside of one row's progress cell: a bar, its ETA, and the status
// text.
//
// A row used to be a bare percentage, which is the one shape that
// cannot be read at a glance — forty rows of two-digit numbers tell you
// nothing about which transfer is nearly done. The bar carries that,
// and the text stays because it is also where the non-numeric states
// live ('Resuming…', 'Retrying… (2/3)', 'Waiting…', 'Finished').
//
// The three spans are addressed separately afterwards, so a status
// message never wipes out the bar's position: only ShowUploadRowError
// replaces the whole cell, deliberately, because a failed row has no
// progress left to report.
//
// They sit inside a wrapper rather than laying the cell out directly,
// because every row is its own <table> and the columns only line up
// down the list while the cell keeps its `width` — which a `display`
// of anything but `table-cell` discards, leaving each row's bar at a
// different place across the dialog.
function UploadProgressCellHTML(progresstext)
{
  return '<span class="UploadRowProgress">'
    + '<span class="UploadRowTrack"><span class="UploadRowFill" style="width:0%"></span></span>'
    + '<span class="UploadETA UploadRowETA"></span>'
    + '<span class="UploadRowText">' + EncodeEntities(progresstext || '') + '</span>'
    + '</span>';
}

// ====================================================================
// Writes one row's status text, leaving the bar where it is.
function SetUploadRowText(filenum, text)
{
  let el = E('.UploadedFiles .Upload' + filenum + ' .UploadRowText');

  if (el)
  {
    el.innerText = text;
  }
}

// ====================================================================
// Paints one row's bar, percentage and remaining-time estimate.
//
// The ETA rides on the same sliding byte window the aggregate bars use,
// kept on the row's own gUploadFileRefs entry — so a row that is paused
// by the priority pre-emption and resumed later estimates from the
// transfer it is actually doing rather than from the gap.
function SetUploadRowProgress(filenum, loaded, total)
{
  let row = E('.UploadedFiles .Upload' + filenum);

  if (!row || !total)
  {
    return;
  }

  let percent = Math.min(100, Math.round(loaded / total * 100));
  let fill    = row.querySelector('.UploadRowFill');
  let text    = row.querySelector('.UploadRowText');
  let eta     = row.querySelector('.UploadRowETA');
  let entry   = gUploadFileRefs[filenum];

  if (fill)
  {
    fill.style.width = percent + '%';
  }

  if (text)
  {
    text.innerText = percent + '%';
  }

  if (eta && entry)
  {
    eta.innerText = UploadETAText(entry, loaded, total);
  }
}

// ====================================================================
// One row of the upload list.
//
// Both entry points build it — the picker / drag-drop path and the
// interrupted-upload resume — so the priority button cannot end up on
// one and not the other. `progresstext` is what the cell starts at,
// which differs between them ('0%' vs 'Resuming…').
function UploadRowHTML(id, displayname, progresstext)
{
  return `<table class="Width100P Border0 UploadRow Upload${id}" data-uploadid="${id}">
        <tr>
          <td>${EncodeEntities(displayname)}</td>
          <td class="Right ProgressCell">${UploadProgressCellHTML(progresstext)}</td>
          <td class="Right PriorityCell"><button type="button"
            class="UploadPriorityButton LinkButton" data-action="upload.prioritize"
            data-filenum="${id}" title="${EncodeEntities(T('Finish this one first'))}"
            >⬆</button></td>
        </tr>
      </table>`;
}

// ====================================================================
// Common pipeline used by the file picker, the folder picker, and the
// drag-and-drop handler. Files may carry a webkitRelativePath (folder
// pick) or a custom shibaRelativePath (drag-dropped folder traversal).
export async function ProcessUploadFiles(files, options)
{
  options  = options || {};

  if (!files || !files.length)
  {
    Toast(T('No file chosen!'), 5000, 'error');
    return;
  }

  gUploadStats.total += files.length;

  // Pre-create any directories the dropped/picked files want to live in.
  // Done once up-front so SendFile can post in parallel afterwards.
  let dirset  = {};
  for (let f of files)
  {
    let rp  = (f.shibaRelativePath || f.webkitRelativePath || '');
    if (rp)
    {
      let lastSlash  = rp.lastIndexOf('/');
      if (lastSlash > 0)
      {
        dirset[rp.substring(0, lastSlash)]  = 1;
      }
    }
  }
  for (let d of Object.keys(dirset))
  {
    await EnsureUploadDir(d);
  }

  for (let file of files)
  {
    let id        = gUploadRowCounter++;
    let rp        = (file.shibaRelativePath || file.webkitRelativePath || '');
    let dirpart   = '';
    let displayname = file.name;

    if (rp)
    {
      let lastSlash  = rp.lastIndexOf('/');
      if (lastSlash > 0)
      {
        dirpart      = rp.substring(0, lastSlash);
        displayname  = rp;
      }
    }

    // The folder this file counts towards in the aggregate: the TOP
    // level of its relative path, so a deep tree reports as one line
    // rather than one per subdirectory. '' is a plain multi-file pick.
    let folderkey = dirpart ? dirpart.split('/')[0] : '';

    // Only a file landing directly in the folder on screen can be
    // checked against what is already there — a dropped subfolder's
    // contents are not in `currentfiles` at all, and checking would
    // either miss real replaces or claim ones that are not. Exact,
    // case-sensitive match: case-folding would report a replace that
    // never happened on a case-sensitive (Linux) server, and the
    // opposite direction (missing one on a case-insensitive server)
    // is the safer failure.
    let willReplace = !dirpart
      && state.currentfiles.some(function(f) { return EntryDisplayName(f) === file.name; });

    gUploadFileRefs[id]  = {
      file:        file,
      dirpart:     dirpart,
      options:     options,
      folderkey:   folderkey,
      loaded:      0,
      willReplace: willReplace
    };

    NoteUploadBytesQueued(folderkey, file.size || 0);

    AddHTML('.UploadedFiles', UploadRowHTML(id, displayname, '0%'));

    let url  = MakeUploadUrl(dirpart, file.name);

    SendFile(id, url, file, options);
  }

  RenderUploadSummary();

  // `behavior` overrides CSS `scroll-behavior`, so the reduced-motion
  // block in index.css cannot reach this one — it has to ask directly.
  E('.UploadedFiles').scrollIntoView({
    behavior: PrefersReducedMotion() ? 'auto' : 'smooth',
    block:    'end'
  });
}

// ====================================================================
function MakeFileProgressHandler(filenum)
{
  return function(e)
  {
    SetUploadRowProgress(filenum, e.loaded || 0, e.total || 0);

    NoteUploadProgress(filenum, e.loaded || 0);
  }
}

// ====================================================================
// Aggregate upload progress.
//
// The per-file rows were the whole of the feedback, which is exactly
// backwards for the case that motivated the folder picker: four hundred
// rows scrolling past tell you something is happening and nothing about
// how long it will take. These four functions keep one byte total, one
// per-folder total, and render both.

// Adds a queued file's size to the totals.
function NoteUploadBytesQueued(folderkey, size)
{
  gUploadBytes.total += size;

  let folder = gUploadBytes.folders[folderkey];

  if (!folder)
  {
    folder = gUploadBytes.folders[folderkey] = { total: 0, loaded: 0, files: 0, done: 0, samples: [] };
  }

  folder.total += size;
  folder.files++;
}

// Records where one file has got to. `loaded` is absolute, not a delta,
// because that is what XHR reports — accumulating deltas would drift
// every time a chunked resume re-sent a slice.
function NoteUploadProgress(filenum, loaded)
{
  let entry = gUploadFileRefs[filenum];

  if (!entry) { return; }

  let clamped = Math.min(loaded, entry.file ? (entry.file.size || 0) : loaded);
  let delta   = clamped - (entry.loaded || 0);

  if (!delta) { return; }

  entry.loaded = clamped;

  gUploadBytes.loaded += delta;

  let folder = gUploadBytes.folders[entry.folderkey || ''];

  if (folder) { folder.loaded += delta; }

  RenderUploadSummary();
}

// Settles one file's contribution at its full size, whatever the last
// progress event said.
//
// XHR does not guarantee a final `progress` at 100%, and the resumable
// path reports per-chunk offsets that the last chunk's event may not
// finish. Without this the bar would stall a few bytes short of the end
// on exactly the uploads that took longest.
function SettleUploadBytes(filenum)
{
  let entry = gUploadFileRefs[filenum];

  if (!entry) { return; }

  let size  = entry.file ? (entry.file.size || 0) : 0;
  let delta = size - (entry.loaded || 0);

  entry.loaded = size;

  gUploadBytes.loaded += delta;

  let folder = gUploadBytes.folders[entry.folderkey || ''];

  if (folder)
  {
    folder.loaded += delta;
    folder.done++;
  }

  RenderUploadSummary();
}

// Remaining-time estimate for one progress bar, as "~1:23", or '' when
// there is not yet enough to say.
//
// Derived from BYTES rather than from the percentage the bar shows: the
// uploader knows exactly how many bytes are left, so there is no reason
// to go through a rounded percent and inherit its quantization on a
// multi-gigabyte transfer.
//
// `state` is the object that owns the bar — `gUploadBytes` for the
// overall row, a folder record for a folder row — and carries the
// sliding sample window across renders, which matters because
// RenderUploadSummary rebuilds the markup from scratch every time.
export function UploadETAText(state, loaded, total)
{
  if (!state.samples)
  {
    state.samples = [];
  }

  let samples  = state.samples;
  let now      = Date.now();
  let previous = samples[samples.length - 1];

  // Nothing resets the running totals — a second batch picked half an
  // hour later adds to the same counters — so a window left over from
  // the previous batch would span that whole idle gap and report an ETA
  // measured in hours for its first few seconds. A gap longer than the
  // window itself means the samples describe a different transfer.
  if (previous && now - previous.t > UPLOAD_ETA_SAMPLE_MIN_MS * UPLOAD_ETA_SAMPLES)
  {
    samples.length = 0;
    previous       = null;
  }

  if (!previous || now - previous.t >= UPLOAD_ETA_SAMPLE_MIN_MS)
  {
    samples.push({ t: now, b: loaded });

    if (samples.length > UPLOAD_ETA_SAMPLES)
    {
      samples.shift();
    }
  }

  if (!total || loaded >= total || samples.length < 2)
  {
    return '';
  }

  let first = samples[0];
  let last  = samples[samples.length - 1];
  let db    = last.b - first.b;
  let dt    = last.t - first.t;

  if (dt <= 0 || db <= 0)
  {
    return '';
  }

  return ETAText((total - loaded) / (db / dt) / 1000);
}

// Draws the bar. Lazily creates its container above the file rows, so
// nothing is added to the page for a session that never uploads.
function RenderUploadSummary()
{
  let container = E('.UploadedFiles');

  if (!container) { return; }

  let summary = E('.UploadSummary');

  if (!summary)
  {
    summary = document.createElement('div');
    summary.className = 'UploadSummary';
    container.parentNode.insertBefore(summary, container);
  }

  if (!gUploadStats.total)
  {
    summary.innerHTML = '';
    return;
  }

  let percent = gUploadBytes.total
    ? Math.min(100, Math.round(gUploadBytes.loaded / gUploadBytes.total * 100))
    : 0;

  // One line per folder, but only when there is more than one thing to
  // distinguish. A single plain multi-file pick already has the overall
  // bar, and repeating it under a blank folder name would be noise.
  let keys = Object.keys(gUploadBytes.folders).filter(function(k)
  {
    return k !== '';
  });

  let folderrows = '';

  if (keys.length)
  {
    folderrows = keys.sort(StrCmp).map(function(k)
    {
      let f   = gUploadBytes.folders[k];
      let pc  = f.total ? Math.min(100, Math.round(f.loaded / f.total * 100)) : 0;
      let eta = UploadETAText(f, f.loaded, f.total);

      return '<div class="UploadFolderProgress">'
        + '<span class="UploadFolderName">📁 ' + EncodeEntities(k) + '</span>'
        + '<span class="UploadProgressTrack"><span class="UploadProgressFill" style="width:'
        + pc + '%"></span></span>'
        + '<span class="UploadETA">' + EncodeEntities(eta) + '</span>'
        + '<span class="UploadFolderCount">' + f.done + '/' + f.files + '</span>'
        + '</div>';
    }).join('');
  }

  let totaleta = UploadETAText(gUploadBytes, gUploadBytes.loaded, gUploadBytes.total);

  summary.innerHTML =
    '<div class="UploadSummaryTotal">'
    + '<span class="UploadProgressTrack"><span class="UploadProgressFill" style="width:'
    + percent + '%"></span></span>'
    + '<span class="UploadETA">' + EncodeEntities(totaleta) + '</span>'
    + '<span class="UploadSummaryText">'
    + percent + '% · ' + gUploadStats.done + ' of ' + gUploadStats.total + ' files · '
    + EncodeEntities(HumanBytes(gUploadBytes.loaded)) + ' of '
    + EncodeEntities(HumanBytes(gUploadBytes.total))
    + '</span></div>'
    + folderrows;
}

// ====================================================================
// Mark a row as failed and replace its progress cell with a Retry button.
// The File reference is looked up out of gUploadFileRefs by id when the
// user clicks retry, so even after a re-render the button still works.
function ShowUploadRowError(filenum, message)
{
  let cell  = E('.UploadedFiles .Upload' + filenum + ' .ProgressCell');

  if (!cell)
  {
    return;
  }

  cell.innerHTML  =
    `<span class="UploadError">${EncodeEntities(message || 'Failed')}</span>
     <button type="button" class="Color3 Raised Rounded Pad25 UploadRetryButton LinkButton" data-action="upload.retry" data-filenum="${filenum}">🔄 Retry</button>`;
}

// ====================================================================
// Click handler for per-row 🔄 Retry. Re-runs SendFile with the same
// File object stashed in gUploadFileRefs.
function RetryUpload(filenum)
{
  let entry  = gUploadFileRefs[filenum];

  if (!entry)
  {
    Toast('Upload data was lost. Please re-pick the file.', 5000, 'error');
    return;
  }

  let cell  = E('.UploadedFiles .Upload' + filenum + ' .ProgressCell');

  if (cell)
  {
    // The whole cell, because ShowUploadRowError replaced it with the
    // error message and the Retry button this click came from.
    cell.innerHTML  = UploadProgressCellHTML('0%');
  }

  // The estimate's window describes the attempt that just failed.
  entry.samples  = [];

  let url  = MakeUploadUrl(entry.dirpart, entry.file.name);

  SendFile(filenum, url, entry.file, entry.options);
}

// ====================================================================
// Auto-collapse a successful upload row a few seconds after it finishes,
// so the progress list never grows unbounded. Delay matches existing
// Toast-style timing without being so fast the user can't read it.
function CollapseUploadRow(filenum)
{
  setTimeout(
    function()
    {
      let row  = E('.UploadedFiles .Upload' + filenum);
      if (row && row.parentNode)
      {
        row.parentNode.removeChild(row);
      }
      delete gUploadFileRefs[filenum];
    },
    2500
  );
}

// ====================================================================
// Resumable upload tuning.
//
// Chunking is not free — each slice is a round trip plus an fsync — so
// it is reserved for transfers big enough that losing one actually
// hurts. Below the threshold the original single-request path runs
// unchanged, which is also what keeps peer-to-peer sends and scripted
// clients on exactly the behaviour they have.
var UPLOAD_CHUNK_BYTES          = 8 * 1024 * 1024;
export var UPLOAD_RESUMABLE_MIN_BYTES  = 16 * 1024 * 1024;

// How many times one chunk is re-attempted before the row is failed.
// A dropped hotspot usually comes back within a few seconds, and each
// attempt re-probes the server's offset, so a retry can never duplicate
// bytes even if the failure happened mid-write.
var UPLOAD_CHUNK_RETRIES        = 4;

// ====================================================================
// Header the server reports its staged byte count in. Named once so the
// three places that read it cannot drift.
var UPLOAD_OFFSET_HEADER  = 'X-Shiba-Upload-Offset';

// ====================================================================
// Names one resumable transfer. With the total and the signed-in
// principal it keys the server's part file, so another user, or a
// different file of the same name, never attaches to it. Derived from the
// file (not random) so a resume after a reload finds its part again.
export function UploadIdFor(size, modified)
{
  return 'f' + Math.floor(Math.abs(Number(size) || 0)).toString(36)
    + '-' + Math.floor(Math.abs(Number(modified) || 0)).toString(36);
}

// ====================================================================
// Asks the server how many bytes of this upload it already holds.
//
// Returns 0 for any answer we cannot interpret, including an outright
// failure. Zero means "send the whole thing", which is always correct if
// wasteful; guessing high would skip bytes and silently truncate.
async function ProbeUploadOffset(url, size, modified)
{
  try
  {
    let response  = await fetch(url, {
      method:       'HEAD',
      cache:        'no-store',
      credentials:  'same-origin',
      headers:      {
        'X-Shiba-Upload-Id':      UploadIdFor(size, modified),
        'X-Shiba-Upload-Length':  String(size),
      },
    });

    if (!response.ok)
    {
      return 0;
    }

    let raw  = response.headers.get(UPLOAD_OFFSET_HEADER);
    let n    = raw ? parseInt(raw, 10) : 0;

    return (isFinite(n) && n > 0) ? n : 0;
  } catch (err)
  {
    return 0;
  }
}

// ====================================================================
// POSTs one slice and resolves with {ok, status, offset, message}.
//
// XHR rather than fetch purely for `upload.progress`: without it the
// bar would jump 8 MB at a time, which on a slow link looks identical
// to a stall — the thing progressive feedback exists to rule out. It is
// also what makes a slice interruptible: `control` is where the live
// xhr is parked so PreemptForJob can stop it mid-flight.
function SendUploadChunk(url, blob, start, end, total, onprogress, control, uploadid)
{
  return new Promise(function(resolve)
  {
    let xhr  = new XMLHttpRequest();

    xhr.open('POST', url, true);

    if (control)
    {
      control.xhr  = xhr;
    }

    let csrftoken  = CSRFToken();

    if (csrftoken)
    {
      xhr.setRequestHeader('X-CSRF-Token', csrftoken);
    }

    // Inclusive end, per RFC 9110 — the server parses it the same way,
    // and an exclusive reading here would drop one byte per chunk.
    xhr.setRequestHeader('Content-Range', `bytes ${start}-${end}/${total}`);

    if (uploadid)
    {
      xhr.setRequestHeader('X-Shiba-Upload-Id', uploadid);
    }

    if (onprogress)
    {
      xhr.upload.addEventListener('progress', onprogress);
    }

    xhr.onload  = function()
    {
      let header  = xhr.getResponseHeader(UPLOAD_OFFSET_HEADER);
      let offset  = header ? parseInt(header, 10) : NaN;
      let json    = null;

      try
      {
        json  = JSON.parse(xhr.responseText);
      } catch (err)
      {
        json  = null;
      }

      if (!isFinite(offset) && json && typeof json.offset === 'number')
      {
        offset  = json.offset;
      }

      resolve({
        ok:       xhr.status >= 200 && xhr.status < 300,
        status:   xhr.status,
        offset:   isFinite(offset) ? offset : null,
        body:     xhr.responseText || '',
        message:  (json && json.errors) ? json.errors.join(' / ') : '',
      });
    };

    xhr.onerror   = function() { resolve({ ok: false, status: 0, offset: null, message: 'Network error' }); };
    xhr.ontimeout = function() { resolve({ ok: false, status: 0, offset: null, message: 'Timed out' }); };

    // abort() fires `onabort`, NOT `onerror` — without this handler a
    // pre-empted slice would leave its promise pending forever and the
    // transfer would hold its concurrency slot for the rest of the
    // session, which is the opposite of what pre-empting it was for.
    xhr.onabort   = function() { resolve({ ok: false, status: 0, offset: null, aborted: true, message: 'Paused' }); };

    xhr.send(blob);
  });
}

// ====================================================================
// Uploads `file` a slice at a time, resuming whatever the server already
// has.
//
// The offset is always the SERVER's, never ours: every response carries
// the authoritative value and we re-seek to it. That is what makes a
// retry safe after a failure whose outcome we could not observe — a
// connection that dropped after the server committed the bytes but
// before we saw the reply is indistinguishable, from here, from one
// that dropped before, and blindly resending would duplicate them.
//
// Resolves 'done' when the file is uploaded and 'preempted' when
// PreemptForJob stopped it to free the large lane. The caller
// distinguishes the two: 'preempted' is a pause that re-queues, not a
// failure, so no counter moves and the row keeps its progress.
async function SendFileResumable(job)
{
  let filenum  = job.filenum;
  let url      = job.url;
  let file     = job.file;
  let options  = job.options = job.options || {};
  let control  = job.control;

  let total    = file.size;
  let modified = file.lastModified || 0;
  let uploadid = UploadIdFor(total, modified);
  let offset   = await ProbeUploadOffset(url, total, modified);

  // A staging file at least as large as the source is stale — a
  // different file uploaded under the same name, or a part left by a
  // build that framed chunks differently. Starting over is the only
  // answer that cannot produce a corrupt result.
  if (offset >= total)
  {
    offset  = 0;
  }

  if (offset > 0)
  {
    SetUploadRowProgress(filenum, offset, total);
    SetUploadRowText(filenum, 'Resuming at ' + Math.round(offset / total * 100) + '%');
  }

  // Bytes the server already holds count towards the aggregate bar, or
  // a resumed transfer would report the whole file as still outstanding.
  NoteUploadProgress(filenum, offset);

  let attempts  = 0;

  while (offset < total)
  {
    if (control && control.aborted)
    {
      return 'preempted';
    }

    let end    = Math.min(offset + UPLOAD_CHUNK_BYTES, total) - 1;
    let blob   = file.slice(offset, end + 1);
    let base   = offset;

    let result = await SendUploadChunk(
      url,
      blob,
      offset,
      end,
      total,
      function(e)
      {
        if (!e.lengthComputable)
        {
          return;
        }

        SetUploadRowProgress(filenum, base + e.loaded, total);

        // The aggregate bar is fed here too. The single-request path does
        // it through MakeFileProgressHandler; this path had only the row
        // cell, so every transfer big enough to be chunked — which is
        // exactly the one worth watching — left the summary bar at 0%
        // until the file finished and SettleUploadBytes jumped it.
        NoteUploadProgress(filenum, base + e.loaded);
      },
      control,
      uploadid
    );

    // Stopped on purpose. The server truncates an interrupted slice back
    // to the offset it started at, so what is lost is at most this one
    // chunk — never the whole transfer. Aborting mid-slice rather than
    // waiting for the boundary is deliberate: on the slow link this
    // feature exists for, waiting out 8 MB is most of the delay the
    // user just asked us to remove.
    if (result.aborted)
    {
      return 'preempted';
    }

    // A stale CSRF token is recoverable, and worth recovering from most
    // of all here: this is the longest thing the user can lose.
    if (result.status === 403 && result.body && result.body.indexOf('CSRF') !== -1
      && !options.csrfretried)
    {
      options.csrfretried  = true;

      let token  = await RefreshCSRFToken();

      if (token)
      {
        continue;
      }
    }

    if (result.ok)
    {
      attempts  = 0;
      offset    = (result.offset !== null) ? result.offset : end + 1;

      // The server's offset is the authoritative one, and a chunk's
      // final `progress` event is not guaranteed to arrive at all.
      NoteUploadProgress(filenum, offset);
      continue;
    }

    // 409 is not a failure — it is the server telling us where it
    // actually is. Re-seek and carry on without spending a retry.
    if (result.status === 409 && result.offset !== null)
    {
      offset  = Math.min(result.offset, total);
      NoteUploadProgress(filenum, offset);
      continue;
    }

    // A permission or configuration refusal repeats identically, so
    // retrying it only makes the user wait longer to read the message.
    if (result.status >= 400 && result.status !== 408 && result.status !== 429)
    {
      throw new Error(result.message || ('HTTP ' + result.status));
    }

    attempts++;

    if (attempts > UPLOAD_CHUNK_RETRIES)
    {
      throw new Error(result.message || 'Upload interrupted');
    }

    SetUploadRowText(filenum, 'Retrying… (' + attempts + '/' + UPLOAD_CHUNK_RETRIES + ')');

    // Back off, then ask the server where it really is rather than
    // assuming our own last-known offset survived the failure.
    await new Promise(function(r) { setTimeout(r, 1000 * attempts); });

    let probed  = await ProbeUploadOffset(url, total, modified);

    if (probed > 0 && probed <= total)
    {
      offset  = probed;
      NoteUploadProgress(filenum, offset);
    }
  }

  return 'done';
}

// ====================================================================
// Shared success/failure bookkeeping, so the single-request and
// resumable paths cannot drift on the counters that drive the badge and
// the "all uploads complete" toast.
export function FinishUploadRow(filenum, ok, message)
{
  state.fileslefttoupload--;
  ReleaseUploadSlot(filenum);

  if (!ok)
  {
    Toast(message || 'Upload failed', 5000, 'error');
    ShowUploadRowError(filenum, message || 'Failed');
    gUploadStats.done++;
    UpdateUploadBadge();
    // A failed file still leaves the queue, so its bytes have to leave
    // the outstanding total too — otherwise the bar can never reach
    // 100% and the summary claims work is still in progress when
    // nothing is running.
    SettleUploadBytes(filenum);
    return;
  }

  SetUploadRowProgress(filenum, 1, 1);
  SetUploadRowText(filenum, 'Finished');

  gUploadStats.done++;
  UpdateUploadBadge();
  SettleUploadBytes(filenum);

  if (gUploadFileRefs[filenum] && gUploadFileRefs[filenum].willReplace)
  {
    gUploadStats.replaced++;
  }

  CollapseUploadRow(filenum);

  if (state.fileslefttoupload == 0)
  {
    // The old file went to trash (rename_noreplace / the invariant
    // that a replaced entry is trashed, never removed), so the toast
    // says so rather than leaving the user to wonder if it is gone for
    // good.
    let message = T('All uploads complete');

    if (gUploadStats.replaced)
    {
      message += ' — ' + gUploadStats.replaced + ' '
        + PluralWord(gUploadStats.replaced, 'file replaced', 'files replaced')
        + ' (' + T('recoverable from trash') + ')';
    }

    Toast(message, 2500, 'success');
    gUploadStats.replaced = 0;

    // Defer the refresh long enough for the user to see the final
    // upload state and for the row collapse animation to play.
    setTimeout(function() { RefreshCurrentFolder(); RefreshQuota(true); }, 1500);
  }
}

// ====================================================================
// How many uploads may be in flight at once.
//
// Dropping a folder of 2 000 files used to open 2 000 XHRs in one
// synchronous loop. The browser caps its own per-host connections, so
// the surplus does not go faster — it queues inside the browser, where
// this code cannot see it: every row shows 0%, nothing can be
// cancelled, and the per-chunk retry logic in SendFileResumable backs
// off against a connection that was never dialled. Six is comfortably
// above the ~6 the browser would give us anyway, so throughput is
// unchanged while progress becomes truthful.
export var UPLOAD_MAX_CONCURRENT = 6;

// Of those six slots, how many a LARGE transfer may occupy.
//
// The cap above makes progress honest; this one makes it useful. Six
// big files share one uplink six ways, so they all crawl and all land
// together at the end — the user watching a 1 GB video they need on the
// other machine gets it no sooner than the five they do not care about.
// Holding the large lane at two gives the first two roughly three times
// the bandwidth each and finishes them in about a third of the time,
// while the total is unchanged: bandwidth is conserved, only its
// allocation moves. Small files keep the full six, because their cost
// is round trips rather than bytes and starving them would trade a real
// stall for an imaginary one.
export var UPLOAD_MAX_CONCURRENT_LARGE = 2;

// Waiting transfers in insertion order, what is running now, and the two
// in-flight counts the lanes are enforced against.
export var gUploadQueue         = [];
export var gUploadRunning       = {};


// ====================================================================
// Whether this transfer counts against the large lane.
//
// Deliberately the SAME threshold as the resumable path rather than a
// number of its own, and that is load-bearing: everything in the large
// lane is therefore chunked, which is what makes it safe to pre-empt.
// The server is already holding a chunked transfer's staged bytes, so
// stopping one costs at most the slice in flight. Split the two numbers
// apart and the lane can hold a whole-body upload that has nothing
// staged, whose pre-emption would silently re-send it from zero.
function IsLargeUpload(file)
{
  return !!file && (file.size || 0) >= UPLOAD_RESUMABLE_MIN_BYTES;
}

// ====================================================================
// Enqueue one transfer. `fileslefttoupload` is incremented HERE rather
// than when the transfer actually starts, so the "all uploads complete"
// toast in FinishUploadRow still counts everything the user handed us
// and cannot fire while items are still waiting for a slot.
export function SendFile(filenum, url, file, options)
{
  options  = options || {};

  state.fileslefttoupload++;

  QueueUpload({
    filenum:  filenum,
    url:      url,
    file:     file,
    options:  options,
    large:    IsLargeUpload(file),
    // Read back off the per-file record rather than off `options`, so a
    // re-send — the CSRF retry, or the ⟳ button — keeps a promotion the
    // user already made instead of dropping the file to the back of the
    // queue for a reason they never see. It cannot live on `options`:
    // ProcessUploadFiles hands ONE object to every file in the batch,
    // so writing there would promote all of them.
    priority: (gUploadFileRefs[filenum] && gUploadFileRefs[filenum].priority) || 0,
    control:  null,
  });

  PumpUploadQueue();
}

// ====================================================================
// Put a job back in line. Separate from SendFile because the re-queue
// paths must NOT re-count the transfer: a pre-empted file never left
// `fileslefttoupload`, and counting it twice would leave the "all
// uploads complete" toast permanently one short.
export function QueueUpload(job)
{
  gUploadQueue.push(job);
}

// ====================================================================
// Start transfers until no queued job fits a free lane.
//
// It SCANS rather than shifting, for two reasons. The queue is ordered
// by arrival but served by priority, so the job to start is the highest
// priority one, ties going to whoever arrived first. And a large job at
// the head whose lane is full must not block the small files behind it
// — head-of-line blocking here would idle five of six slots behind one
// video, which is a worse outcome than the sharing this replaced.
function PumpUploadQueue()
{
  while (state.gUploadInFlight < UPLOAD_MAX_CONCURRENT)
  {
    let pick  = -1;

    for (let i = 0; i < gUploadQueue.length; i++)
    {
      if (gUploadQueue[i].large && state.gUploadLargeInFlight >= UPLOAD_MAX_CONCURRENT_LARGE)
      {
        continue;
      }

      // Strictly greater, so equal priorities keep arrival order.
      if (pick === -1 || gUploadQueue[i].priority > gUploadQueue[pick].priority)
      {
        pick  = i;
      }
    }

    if (pick === -1)
    {
      break;
    }

    let job  = gUploadQueue.splice(pick, 1)[0];

    state.gUploadInFlight++;

    if (job.large)
    {
      state.gUploadLargeInFlight++;
    }

    gUploadRunning[job.filenum]  = job;

    StartUpload(job);
  }
}

// ====================================================================
// Release this transfer's slot and let the next one in. Called from
// FinishUploadRow (both outcomes), from the CSRF-retry path, and from
// the pre-emption path — each of which re-queues rather than continuing
// to hold its slot.
//
// Keyed on the running record rather than counting blindly, so a slot
// can only ever be given back by the transfer that holds it: a double
// release now finds nothing to release instead of driving the count
// negative and over-subscribing the lane.
export function ReleaseUploadSlot(filenum)
{
  let job  = gUploadRunning[filenum];

  if (job)
  {
    delete gUploadRunning[filenum];

    if (state.gUploadInFlight > 0)
    {
      state.gUploadInFlight--;
    }

    if (job.large && state.gUploadLargeInFlight > 0)
    {
      state.gUploadLargeInFlight--;
    }
  }

  PumpUploadQueue();
}

// ====================================================================
// The ⬆ button: finish this file before the others.
//
// Reordering alone would buy nothing — the queue is already served in
// arrival order, so the first files picked already START first. What
// makes them FINISH first is the large lane above, and what this does
// is decide which two transfers get it.
export function PrioritizeUpload(filenum)
{
  let job  = gUploadRunning[filenum];

  if (!job)
  {
    for (let queued of gUploadQueue)
    {
      if (queued.filenum === filenum)
      {
        job  = queued;
        break;
      }
    }
  }

  if (!job)
  {
    Toast(T('That upload has already finished.'), 3000);
    return;
  }

  job.priority  = ++state.gUploadPriority;

  if (gUploadFileRefs[filenum])
  {
    gUploadFileRefs[filenum].priority  = job.priority;
  }

  let row  = E('.UploadedFiles .Upload' + filenum);

  if (row)
  {
    row.classList.add('Prioritized');
  }

  // A transfer already running is at the front by definition; the new
  // priority only protects it from being pre-empted by a later click.
  if (!gUploadRunning[filenum])
  {
    PreemptForJob(job);
  }

  PumpUploadQueue();
}

// ====================================================================
// Make room in the large lane for `job` by stopping the least important
// transfer occupying it.
//
// Only a large — therefore chunked — transfer is ever pre-empted. Its
// bytes are staged on the server, so the next start resumes where it
// stopped and the interruption costs at most the slice in flight. The
// small lane is never touched: a whole-body upload has nothing staged
// and would have to re-send from zero, which costs more than the wait
// it would save.
function PreemptForJob(job)
{
  if (!job.large || state.gUploadLargeInFlight < UPLOAD_MAX_CONCURRENT_LARGE)
  {
    return;
  }

  let victim  = null;

  for (let key of Object.keys(gUploadRunning))
  {
    let running  = gUploadRunning[key];

    // A transfer at or above this priority is not in the way — stopping
    // it would just trade one file's wait for another's.
    if (!running.large || !running.control || running.priority >= job.priority)
    {
      continue;
    }

    if (!victim || running.priority < victim.priority)
    {
      victim  = running;
    }
  }

  if (victim)
  {
    AbortUpload(victim);
  }
}

// ====================================================================
// Stop one running resumable transfer.
//
// This is a pause, not a failure: SendFileResumable resolves
// 'preempted', StartUpload puts the job back in the queue, and no
// counter moves. The row says so rather than showing an error, because
// nothing went wrong and a red line here would send the user looking
// for a problem that does not exist.
function AbortUpload(job)
{
  if (!job.control || job.control.aborted)
  {
    return;
  }

  job.control.aborted  = true;

  if (job.control.xhr)
  {
    try { job.control.xhr.abort(); } catch (err) {}
  }

  SetUploadRowText(job.filenum, T('Waiting…'));
}

// ====================================================================
// Actually send one file. Everything below this point assumes it holds
// a concurrency slot; only PumpUploadQueue may call it.
export function StartUpload(job)
{
  let filenum  = job.filenum;
  let url      = job.url;
  let file     = job.file;
  let options  = job.options = job.options || {};

  // Large transfers go out in resumable slices. This is the case the
  // whole feature exists for: a 2 GB video over a hotspot that drops at
  // 90% used to restart from zero, even though the bytes were sitting
  // right there in the staging file.
  if (job.large)
  {
    // Remembered before the first byte goes out, so a tab closed one
    // second later still leaves a trail back to the staged bytes. Kept
    // on failure — that is the case the record exists for — and cleared
    // only on success. A record whose bytes are gone costs one HEAD on
    // the next load and then removes itself.
    RememberPendingUpload(url, file);

    // The pre-emption handle, fresh per attempt. It lives on the job
    // because gUploadRunning is how PreemptForJob reaches the live xhr.
    job.control  = { aborted: false, xhr: null };

    SendFileResumable(job).then(
      function(outcome)
      {
        if (outcome === 'preempted')
        {
          // Straight back into the queue at its own priority. Its bytes
          // are staged on the server, so the next start resumes rather
          // than restarts — and it never left `fileslefttoupload`,
          // which is why nothing here touches that count.
          job.control  = null;
          QueueUpload(job);
          ReleaseUploadSlot(filenum);
          return;
        }

        ForgetPendingUpload(url);
        FinishUploadRow(filenum, true);
      },
      function(err) { FinishUploadRow(filenum, false, err && err.message ? err.message : String(err)); }
    );

    return;
  }

  options.timeout = options.timeout || 600;

  let xhr = new XMLHttpRequest();

  xhr.open('post', url, true);

  // The body is the raw file, so there is no JSON envelope to carry a
  // CSRF token — the header form is the only one that works here.
  let csrftoken  =  CSRFToken();

  if (csrftoken)
  {
    xhr.setRequestHeader('X-CSRF-Token', csrftoken);
  }

  xhr.timeout  =  options.timeout * 1000;

  xhr.upload.addEventListener(
    "progress",
    MakeFileProgressHandler(filenum, file.name)
  );

  xhr.onload  =  function()
  {
    // A stale CSRF token is recoverable and worth recovering from here
    // above all: an upload is the longest thing the user can lose, and
    // a session that expired while the tab sat open would otherwise
    // fail every file with an error naming a token they cannot see.
    // Re-sending the body is real cost, so exactly one attempt — and
    // only when the server actually named CSRF as the reason.
    if (xhr.status === 403 && xhr.responseText
      && xhr.responseText.indexOf('CSRF') !== -1
      && !options.csrfretried)
    {
      // SendFile below re-counts this transfer when it re-queues it,
      // so drop the current count here; and hand the concurrency slot
      // back so a waiting file can start while the token is refreshed.
      state.fileslefttoupload--;
      ReleaseUploadSlot(filenum);

      RefreshCSRFToken().then(function(token)
      {
        if (token)
        {
          options.csrfretried = true;
          SendFile(filenum, url, file, options);
        } else
        {
          Toast('Upload failed: session expired. Please reload.', 6000, 'error');
          ShowUploadRowError(filenum, 'Session expired');
          gUploadStats.done++;
          UpdateUploadBadge();
        }
      });

      return;
    }

    let jsondata;
    try
    {
      jsondata  = JSON.parse(xhr.responseText);
    } catch (err)
    {
      jsondata  = { errors: ['Invalid server response'] };
    }

    // Both outcomes go through FinishUploadRow so the two upload paths
    // cannot drift on the counters that drive the badge and the "all
    // uploads complete" toast. The error branch here used to skip
    // `gUploadStats.done++` while onerror/ontimeout did it, so a single
    // server-reported failure left the badge stuck one short of its
    // total for the rest of the session.
    if (jsondata.errors)
    {
      FinishUploadRow(filenum, false, jsondata.errors.join(' / '));
    } else
    {
      FinishUploadRow(filenum, true);
    }
  }

  xhr.onerror  =  function()
  {
    FinishUploadRow(filenum, false, 'Network error');
  }

  xhr.ontimeout  =  function()
  {
    FinishUploadRow(filenum, false, 'Timed out');
  }

  xhr.send(file);
}

// ====================================================================
// Recursively walk a DataTransferItem entry (from a drag-dropped folder)
// and collect File objects, stamping each with shibaRelativePath so the
// upload pipeline preserves the dropped folder structure on the server.
async function ReadDroppedEntries(entry, prefix, out)
{
  if (!entry)
  {
    return;
  }

  if (entry.isFile)
  {
    await new Promise(function(resolve)
    {
      entry.file(
        function(file)
        {
          file.shibaRelativePath  = prefix + file.name;
          out.push(file);
          resolve();
        },
        function() { resolve(); }
      );
    });
    return;
  }

  if (entry.isDirectory)
  {
    let reader   = entry.createReader();
    let nextprefix = prefix + entry.name + '/';

    // readEntries returns at most ~100 entries per call; loop until empty.
    while (true)
    {
      let batch  = await new Promise(function(resolve)
      {
        reader.readEntries(
          function(es) { resolve(es); },
          function()   { resolve([]); }
        );
      });

      if (!batch || !batch.length)
      {
        break;
      }

      for (let child of batch)
      {
        await ReadDroppedEntries(child, nextprefix, out);
      }
    }
  }
}

// ====================================================================
// Drag-and-drop handler. Uses webkitGetAsEntry where available so
// dropped folders are walked recursively. Falls back to top-level
// dataTransfer.files (no folder support) when the browser does not
// expose entry APIs.
export async function HandleUploadDrop(e)
{
  e.preventDefault();
  e.stopPropagation();

  document.body.classList.remove('DropTarget');

  if (!state.canwrite)
  {
    Toast('Login required to upload.', 5000, 'error');
    return;
  }

  let collected  = [];

  let items  = e.dataTransfer && e.dataTransfer.items;

  if (items && items.length && items[0].webkitGetAsEntry)
  {
    let entries  = [];
    for (let i = 0; i < items.length; i++)
    {
      if (items[i].kind === 'file')
      {
        let entry  = items[i].webkitGetAsEntry();
        if (entry)
        {
          entries.push(entry);
        }
      }
    }
    for (let entry of entries)
    {
      await ReadDroppedEntries(entry, '', collected);
    }
  } else if (e.dataTransfer && e.dataTransfer.files)
  {
    collected  = Array.from(e.dataTransfer.files);
  }

  if (!collected.length)
  {
    return;
  }

  ProcessUploadFiles(collected, {});
}

// ====================================================================
// Paste-to-upload: a pasted screenshot or files copied from the OS file
// manager go into the same upload queue a drop does, by calling
// HandleUploadDrop itself rather than re-implementing the entry walk
// and queueing logic. `ClipboardEvent.clipboardData` exposes `.files`
// the same way `DataTransfer` does, so a minimal shim — no-op
// preventDefault/stopPropagation, and `dataTransfer` pointed at the
// clipboard data — feeds it straight into the drop path.
//
// Two guards a drop does not need: a paste has no drag to distinguish
// it from an ordinary paste into a text field, so a paste aimed at an
// <input>, a <textarea> or a contenteditable is left alone entirely —
// checked on the event target, same as OnHotkey does for keystrokes.
// And a drop has an obvious target under the cursor; a paste does not,
// so a Toast is the only sign anything happened at all.
export function OnUploadPaste(e)
{
  let target    = e.target;
  let targettag = target && target.tagName ? target.tagName.toLowerCase() : '';

  if (targettag == 'input'
    || targettag == 'textarea'
    || (target && target.isContentEditable)
  )
  {
    return;
  }

  let clipboard = e.clipboardData || window.clipboardData;
  let files     = clipboard ? Array.from(clipboard.files || []) : [];

  if (!files.length)
  {
    return;
  }

  e.preventDefault();

  // HandleUploadDrop re-checks canwrite itself and reports "Login
  // required to upload." there — this toast only fires once that
  // guard has passed, so a logged-out paste is not told twice.
  if (state.canwrite)
  {
    Toast(T(files.length === 1 ? 'Uploading pasted file…' : 'Uploading pasted files…'), 2000, 'info');
  }

  HandleUploadDrop({
    preventDefault:  function() {},
    stopPropagation: function() {},
    dataTransfer:    clipboard
  });
}

AddHandler(window, 'paste', OnUploadPaste);

// ====================================================================
function UpdateUploadBadge()
{
  var remaining = gUploadStats.total - gUploadStats.done;
  var badge = E('.UploadBadge');
  if (!badge) return;

  let text    = remaining > 0 ? '\u2191' + remaining : '';
  let resized = text.length !== badge.textContent.length;

  badge.textContent = text;

  // The top bar is fitted to its contents, and refits on a resize.
  if (resized) { window.dispatchEvent(new Event('resize')); }
}

// ====================================================================
// Delegated actions for the markup above (see 00a_actions.js).
//
// The row number travelled as an interpolated call argument
// (`RetryUpload(${filenum})`); it now travels as a data attribute, which
// is the whole reason a delegated handler can replace the attribute.
RegisterAction('upload.retry', (e, el) => RetryUpload(+el.dataset.filenum));
RegisterAction('upload.prioritize', (e, el) => PrioritizeUpload(+el.dataset.filenum));
RegisterAction('upload.choose',       () => E('.filetoupload').click());
RegisterAction('upload.choosefolder', () => E('.filetouploadfolder').click());

// ====================================================================
// Interrupted uploads that outlive the page.
//
// The protocol has always been resumable — the server holds the staged
// bytes in `<name>.shiba-part` and reports the verified offset on HEAD
// — but the KNOWLEDGE that a partial upload exists lived only in the JS
// heap. Reload the tab, or come back tomorrow, and the client started
// from zero while its own bytes sat on the server the whole time.
//
// So the record outlives the page: name, size, target URL, when. Three
// things about the design:
//
//  * The record is a HINT, never a source of truth. On load each one is
//    checked with the same HEAD probe a live resume uses, and the
//    server's answer decides everything — 0 bytes means the record is
//    stale (the upload was refused, or the sweep in upload.shiba collected
//    it), and >= size means a different file now occupies that name.
//    Nothing here can make the client skip bytes, because nothing here
//    is trusted to say where to start.
//
//  * The user must re-pick the file. A browser cannot re-read a File
//    across a reload — the handle is gone with the page — so the dialog
//    asks for it back rather than pretending it can carry on by itself.
//    Once picked, the ordinary resumable path takes over and the probe
//    does the rest.
//
//  * Records expire on the client at roughly the server's own retention
//    for staging files, so the list cannot grow into a graveyard of
//    uploads whose bytes were collected months ago.

var UPLOAD_PENDING_KEY      = 'shiba-pending-uploads';

// Slightly longer than the server's UPLOAD_PART_RETENTION_HOURS (24), so
// the *server* is what decides a part is gone, and the client's copy
// never disappears while the bytes are still there.
export var UPLOAD_PENDING_MAX_AGE  = 48 * 3600 * 1000;

// Bound on remembered uploads, oldest dropped first. localStorage is a
// few megabytes shared with everything else this app persists.
var UPLOAD_PENDING_MAX      = 50;

// Interrupted uploads confirmed by the server on this page load.
var gInterruptedUploads     = [];

export function ReadPendingUploads()
{
  try
  {
    let raw = localStorage.getItem(UPLOAD_PENDING_KEY);

    if (!raw) { return []; }

    let list = JSON.parse(raw);

    return Array.isArray(list) ? list : [];
  }
  catch (e)
  {
    // Unparseable or unavailable (private browsing). An empty list
    // costs the user a re-upload; throwing would break the page load.
    return [];
  }
}

function WritePendingUploads(list)
{
  try
  {
    localStorage.setItem(UPLOAD_PENDING_KEY, JSON.stringify(list.slice(-UPLOAD_PENDING_MAX)));
  }
  catch (e)
  {
    // Storage full or unavailable — resumption within this page still
    // works, it just will not survive a reload.
  }
}

// Records that `file` is being uploaded to `url`, so a reload can find
// it again. Keyed by URL: that is what the resume has to reproduce, and
// re-uploading the same name to the same folder is the same transfer.
export function RememberPendingUpload(url, file)
{
  let list = ReadPendingUploads().filter(function(r) { return r.url !== url; });

  list.push({
    url:      url,
    name:     file.name,
    size:     file.size,
    modified: file.lastModified || 0,
    folder:   state.currentpath,
    started:  Date.now(),
  });

  WritePendingUploads(list);
}

export function ForgetPendingUpload(url)
{
  WritePendingUploads(
    ReadPendingUploads().filter(function(r) { return r.url !== url; })
  );
}

// --------------------------------------------------------------------
// Asks the server which remembered uploads it still holds bytes for, and
// offers to resume them.
//
// Runs on load. Everything it can rule out locally (expired records) is
// ruled out before a single request goes out, so the common case — no
// pending uploads, or only stale ones — costs nothing.
export async function CheckInterruptedUploads()
{
  let now     = Date.now();
  let records = ReadPendingUploads().filter(function(r)
  {
    return r && r.url && r.size > 0 && (now - (r.started || 0)) < UPLOAD_PENDING_MAX_AGE;
  });

  if (records.length !== ReadPendingUploads().length)
  {
    WritePendingUploads(records);
  }

  if (!records.length) { return; }

  let live = [];

  for (let r of records)
  {
    let offset = await ProbeUploadOffset(r.url, r.size, r.modified);

    // 0 means the server has nothing — the record is stale. >= size
    // means something else is at that name now; starting over is the
    // only answer that cannot corrupt, and that is what a fresh pick
    // does anyway.
    if (offset > 0 && offset < r.size)
    {
      r.offset = offset;
      live.push(r);
    }
    else
    {
      ForgetPendingUpload(r.url);
    }
  }

  gInterruptedUploads = live;

  RenderResumeBanner();
}

// --------------------------------------------------------------------
// The standing "N uploads can be resumed" notice.
//
// This used to be a fifteen-second toast, which is the wrong shape for
// what it says. A toast reports an event; a partially-uploaded file is a
// *state*, and it persists across reloads by design — the whole point of
// remembering the record was that the bytes outlive the page. A notice
// that has already faded by the time the user finishes reading the
// folder listing leaves them with no way back to it short of another
// reload.
//
// So it is a banner: it stays until the uploads are resumed or the user
// dismisses it, and dismissing it is per-page rather than per-record —
// the records themselves are only forgotten when the server says it no
// longer holds the bytes.
function RenderResumeBanner()
{
  let banner = E('.ResumeUploadBanner');

  if (!banner) { return; }

  if (!gInterruptedUploads.length)
  {
    banner.hidden    = true;
    banner.innerHTML = '';
    return;
  }

  let count = gInterruptedUploads.length;

  // How much is already on the server, so the offer says what it is
  // worth taking up. "Resume 2 uploads" and "resume 2 uploads, 1.4 GB
  // already sent" are different decisions.
  let staged = gInterruptedUploads.reduce(function(sum, r)
  {
    return sum + (r.offset || 0);
  }, 0);

  banner.innerHTML =
    '<span class="ResumeUploadText">↑ ' + count + ' interrupted upload'
    + (count === 1 ? '' : 's')
    + ' can be resumed — ' + EncodeEntities(HumanBytes(staged))
    + ' is already on the server.</span>'
    + '<a class="Color3 ResumeUploadButton" data-action="upload.showinterrupted">Resume…</a>'
    + '<a class="ResumeUploadDismiss" data-action="upload.dismissresume" '
    + 'title="Hide this until the next reload">✕</a>';

  banner.hidden = false;

  PromoteAnchorButtons(banner);
}

// --------------------------------------------------------------------
// The resume dialog: what the server still holds, and a picker to hand
// the files back.
function ShowInterruptedUploads()
{
  if (!gInterruptedUploads.length)
  {
    Toast('No interrupted uploads to resume', 3000, 'info');
    return;
  }

  let rows = gInterruptedUploads.map(function(r)
  {
    let percent = Math.round(r.offset / r.size * 100);

    return '<tr>'
      + '<td>' + EncodeEntities(r.name) + '</td>'
      + '<td>' + EncodeEntities(r.folder || '/') + '</td>'
      + '<td class="Right">' + percent + '% of ' + HumanBytes(r.size) + '</td>'
      + '</tr>';
  }).join('');

  Popup(
    `<div class="Pad50 Raised" style="border:0.1em outset #aaa; max-width:90vw;">
      <div class="TitleBar">↑ Resume interrupted uploads</div>
      <div class="Pad50">
        <p>
          The server still holds part of these files. Choose the same
          files again and the upload continues from where it stopped —
          your browser cannot re-open them by itself after a reload.
        </p>
        <table class="Width100P Border0 InterruptedUploadTable">
          <thead>
            <tr><th>File</th><th>Folder</th><th class="Right">Uploaded</th></tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
        <div class="ButtonBar" style="margin-top:0.5em;">
          <button type="button" class="Color3" data-action="upload.pickresume">📁 Choose files</button>
          <button type="button" data-action="popup.close">${T('Cancel')}</button>
        </div>
        <input type="file" multiple class="ResumeFilePicker" style="display:none"
          data-change-action="upload.resumepicked">
      </div>
    </div>`,
    { closeonmouseout: 0, width: 'auto' }
  );
}

// --------------------------------------------------------------------
// Matches re-picked files against the interrupted list and restarts
// them.
//
// Matched on name AND size: a same-named file of a different size is a
// different file, and appending its bytes to the staged ones would
// produce a corrupt result that still reported success. The server's
// offset check cannot catch that — it verifies the position, not the
// provenance — so this is the only place the question can be asked.
function ResumePickedUploads(files)
{
  let resumed = 0;

  for (let file of files)
  {
    let match = gInterruptedUploads.find(function(r)
    {
      return r.name === file.name && r.size === file.size;
    });

    if (!match)
    {
      Toast(
        EncodeEntities(file.name) + ' does not match an interrupted upload'
        + ' — upload it normally instead',
        6000,
        'error'
      );
      continue;
    }

    let id = gUploadRowCounter++;

    gUploadFileRefs[id] = {
      file:      file,
      dirpart:   '',
      options:   {},
      folderkey: '',
      // Not zero: the server already holds `match.offset` bytes, and
      // counting the resume as starting from nothing would make the
      // aggregate bar report a 90%-complete upload as barely begun.
      loaded:    match.offset || 0
    };

    NoteUploadBytesQueued('', file.size || 0);

    gUploadBytes.loaded += (match.offset || 0);

    let resumefolder = gUploadBytes.folders[''];

    if (resumefolder) { resumefolder.loaded += (match.offset || 0); }

    AddHTML('.UploadedFiles', UploadRowHTML(id, file.name, T('Resuming…')));

    // The RECORDED url, not one rebuilt from currentpath: the user may
    // have navigated elsewhere since, and the resume has to land in the
    // folder the staged bytes belong to.
    gUploadStats.total++;

    SendFile(id, match.url, file, {});

    gInterruptedUploads = gInterruptedUploads.filter(function(r) { return r !== match; });

    resumed++;
  }

  // The banner reflects what is still outstanding, so it shrinks as
  // files are handed back and disappears when the last one is.
  RenderResumeBanner();
  RenderUploadSummary();

  if (resumed)
  {
    // By selector, not by element: the picker lives inside the popup and
    // CloseThisPopup walks up to the .Popup ancestor from whatever it is
    // handed. The picked File objects are already captured above, so the
    // input going away with the dialog costs nothing.
    CloseThisPopup('.ResumeFilePicker');
  }
}

RegisterActions({
  'upload.showinterrupted': function() { ShowInterruptedUploads(); },
  'upload.dismissresume':   function()
  {
    // The records are left alone. This hides the notice for this page
    // view only: forgetting them here would throw away staged bytes the
    // server is still holding, which is the opposite of what a ✕ on a
    // notice means.
    let banner = E('.ResumeUploadBanner');

    if (banner) { banner.hidden = true; }
  },
  'upload.pickresume':      function() { E('.ResumeFilePicker').click(); },
  'upload.resumepicked':    function(e, el)
  {
    let files = Array.from(el.files || []);

    try { el.value = ''; } catch (_) {}

    ResumePickedUploads(files);
  },
});
