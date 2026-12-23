import { AppURL, gBackgroundTasks, gSelection } from './00_globals.js';
import { RegisterAction } from './00a_actions.js';
import { T } from './00b_i18n.js';
import {
  CompressFile, ConvertFile, DeCompressFile, LazyBundleLoaded,
  RefreshOpenPeerTaskPanels, SendFilesToDevices, ShowNearbyServers,
  ShowRecycleBin,
} from './00c_lazy.js';
import { BuildPaneQueryString, LoadUIState, SaveUIState } from './01_state.js';
import { ShowThemePicker } from './02_theme.js';
import {
  E, IsEmpty, Merge, NamePatternMatcher, SortMenuRows, SplitFileName, StrCmp, TimeDiffString,
  UTCToLocal,
} from './03_utils.js';
import { AddHandler, CancelBubble, EncodeEntities } from './04_dom.js';
import { API, StreamAPI } from './05_api.js';
import { CloseThisPopup, ErrorPopup, InputPopup, Parent, Popup } from './06_popup.js';
import { DeepSearch, Search, Toast, ToastHtml } from './07_search.js';
import { ChooseSort } from './08_sort_view.js';
import { DeleteFile } from './10_fileops.js';
import {
  DismissBackgroundTask, RestoreBackgroundTask, UpdateTasksToolbarBadge,
} from './11_streamtask.js';
import { CopyFile, DuplicateFile, MoveFile, RenameFile } from './12c_fileops_ui.js';
import { ShowFavoriteFoldersMenu } from './12d_favorites.js';
import { OpenFile } from './12e_openwith.js';
import { NewFolder, ShowQRCode, ShowRecentFiles } from './12f_newitems.js';
import { FetchDetachedJobs } from './12m_jobs.js';
import { CombineFiles, SelectionCanCombine } from './12s_combine.js';
import { SelectionHasMedia, ShowHotkeys, ShowPageMenu } from './14_drag_menus.js';
import {
  ApplySelectionToDOM, InvalidateVisibleEntriesCache, RenderFiles, RowName,
  ToggleDualPane, VisibleEntryNames,
} from './16_panes.js';
import { ViewModeById } from './16a_viewmodes.js';
import { state } from './state.js';


// ====================================================================
export function ShutdownServer()
{
  Popup(
    `<div class="whiteb Pad50">
      <p>
        Do you really want to shut down this server?
      </p>
      <div class="ButtonBar">
        <button type="button" class="Color1 ShutdownServerButton" data-action="popup.close">Yes, shut down!</button>
        <button type="button" data-action="popup.close">${T('Back')}</button>
      </div>
    </div>
    `
  );
  
  AddHandler(
    '.ShutdownServerButton',
    'click',
    async function()
    {
      await API('/_fileapi/shutdown');
    }
  );
}

// ====================================================================
export function SelectFile(e)
{
  OnSelect(e, state.currentelement);
}

// ====================================================================
// Extend the selection to cover everything between the already-selected
// rows and the row just clicked.
//
// This walks the selection model's index (VisibleEntryNames) rather than
// the DOM. The old version iterated `Q('.FileList a')`, which only ever
// saw the rows that happened to be rendered — so a range that spanned
// scrolled-away rows silently skipped them.
//
// Behaviour is preserved exactly: with nothing selected this is a no-op,
// and otherwise the range runs from the first-selected row (or the
// target, whichever is earlier) to the last-selected row (or the target,
// whichever is later). That is what the old forward/backward passes
// computed between them.
export function SelectToHere(e, el)
{
  CancelBubble(e);

  state.currentelement  = el ? Parent(el, 'a') : Parent(state.currentelement, 'a');

  let targetname  = RowName(state.currentelement);
  let names       = VisibleEntryNames(state.currentdirs, state.currentfiles);
  let target      = targetname === null ? -1 : names.indexOf(targetname);

  if (target >= 0)
  {
    let first = -1;
    let last  = -1;

    for (let i = 0; i < names.length; i++)
    {
      if (gSelection.has(names[i]))
      {
        if (first < 0) { first = i; }
        last = i;
      }
    }

    // No prior selection means no range to extend — same as before.
    if (first >= 0)
    {
      let lo = Math.min(first, target);
      let hi = Math.max(last, target);

      for (let i = lo; i <= hi; i++)
      {
        gSelection.add(names[i]);
      }

      ApplySelectionToDOM();
    }
  }

  UpdateSelectionCount();
}

// ====================================================================
// Select (or deselect) every entry in the active pane's listing.
//
// Iterates the listing, not the DOM. Reading `Q('.FileEntry')` meant
// select-all covered only the rendered rows, which is precisely what
// made row virtualization unsafe for the card and icon views.
export function SelectAll(select = 1)
{
  if (select)
  {
    for (let name of VisibleEntryNames(state.currentdirs, state.currentfiles))
    {
      gSelection.add(name);
    }
  } else
  {
    gSelection.clear();
    state.gLastSelectionAnchor  = null;
  }

  ApplySelectionToDOM();
  UpdateSelectionCount();
}

// ====================================================================
// Convenience wrapper for clearing the selection. Used by the
// selection-count badge's clear button.
// ====================================================================
export function SelectNone()
{
  SelectAll(0);
}

// ====================================================================
// Select every entry whose name matches a pattern the user types:
// `*100*png` in wildcard mode (the default), or a regular expression
// when the prompt's checkbox is ticked.
//
// ADDS to the existing selection rather than replacing it, the same way
// SelectAll(1) does, so two patterns in a row select their union and
// only an explicit Select None clears. Matching walks VisibleEntryNames
// — the same listing-model index SelectAll and the range select use —
// so it covers rows that virtualization has not painted.
export function SelectByPattern()
{
  let useRegex  = LoadUIState('selectByPatternRegex', false);

  InputPopup(
    T('Select files whose names match a pattern. Wildcards: * any text, ? one character.'),
    function(value)
    {
      let pattern = String(value || '').trim();

      if (!pattern)
      {
        return;
      }

      let box     = E('.SelectByPatternRegex');
      let isregex = box ? !!box.checked : false;

      // Remembered so a user who prefers regex does not re-tick the box
      // on every use, the way the single-key-shortcut switch is.
      SaveUIState('selectByPatternRegex', isregex);

      let matches;

      try
      {
        matches = NamePatternMatcher(pattern, isregex);
      } catch (_)
      {
        // Reported, not swallowed: an invalid regex that selected
        // nothing would read as "no files match" and send the user
        // looking for a filename problem that does not exist.
        Toast(T('That is not a valid regular expression'), 4000, 'error');
        return;
      }

      let matched = 0;

      for (let name of VisibleEntryNames(state.currentdirs, state.currentfiles))
      {
        if (matches(name))
        {
          gSelection.add(name);
          matched++;
        }
      }

      ApplySelectionToDOM();
      UpdateSelectionCount();

      if (!matched)
      {
        Toast(T('No files match that pattern'), 3000);
      }
    },
    {
      extrahtml: '<label class="SettingsCheckbox" style="display:block; margin-top:0.5em;">'
        + `<input type="checkbox" class="SelectByPatternRegex"${useRegex ? ' checked' : ''}> `
        + `${T('Use a regular expression instead')}</label>`
    }
  );
}

// ====================================================================
export function OnSelect(e, el)
{
  CancelBubble(e);

  let row   = Parent(el, "a");
  let name  = RowName(row);

  if (name === null)
  {
    return;
  }

  // Shift-click: range select from the last anchor to this row. The
  // anchor is a NAME, not an element — with virtualization the anchor
  // row can be scrolled out of the DOM, and a node reference would go
  // stale (the old `document.body.contains(...)` guard would then
  // silently downgrade the shift-click to a plain toggle).
  if (e && e.shiftKey && state.gLastSelectionAnchor !== null
    && state.gLastSelectionAnchor != name)
  {
    // The anchor has to be part of the selection for SelectToHere to
    // have a range endpoint to walk from.
    gSelection.add(state.gLastSelectionAnchor);
    state.currentelement  = row;
    SelectToHere(e, el);
    return;
  }

  // Plain click or Ctrl/Cmd-click: toggle just this row. Both behave
  // the same way (additive toggle) since selection state already
  // persists across clicks.
  if (gSelection.has(name))
  {
    gSelection.delete(name);
    row.classList.remove('Selected');
  } else
  {
    gSelection.add(name);
    row.classList.add('Selected');
  }

  // Anchor moves on any unmodified or modifier-without-shift click,
  // so the next shift-click ranges from this row.
  state.gLastSelectionAnchor  = name;

  UpdateSelectionCount();
}

// ====================================================================
// Recount currently selected rows and update the floating badge.
// Called by every selection-mutating function (OnSelect, SelectAll,
// SelectNone, SelectToHere).
// ====================================================================
export function UpdateSelectionCount()
{
  let filelist  = E('.FileList');

  if (!filelist)
  {
    return;
  }

  // The model, not the DOM: with virtualization the rendered rows are
  // only the ones on screen, so counting them would report a selection
  // that shrinks as the user scrolls.
  let count   = gSelection.size;

  // Drive the bottom selection bar from the same source
  // of truth. The bar is fixed to the bottom of the viewport and
  // slides up via the .Visible class when one or more rows are
  // selected. Rename is single-target only — visibility + overflow
  // packing are handled by ApplyToolbarOverflow.
  let bottombar = E('.SelectionBottomBar');

  if (bottombar)
  {
    if (count > 0)
    {
      bottombar.classList.add('Visible');
      document.body.classList.add('HasSelectionBar');
    } else
    {
      bottombar.classList.remove('Visible');
      document.body.classList.remove('HasSelectionBar');
    }

    let countel = bottombar.querySelector('.SelectionBottomBarCount');

    if (countel)
    {
      countel.innerText = count;
    }

    ApplyToolbarOverflow('.SelectionBottomBar');
  }
}

// ====================================================================
// Shared sort-comparator factory. Returns the { dircmp, filecmp } pair
// for a given sort mode so the active pane (SortFiles) and the inactive
// pane (SortInactiveLikeActive in 16_panes.js) sort with identical
// semantics. A null dircmp means "leave directories in their current
// order" (used by 'random'); a null return value means the mode is
// unknown. This is the single source of truth for sort ordering —
// callers must not re-implement the switch.
export function SortComparators(sortmethod)
{
  let nameasc  = (a, b) => StrCmp(a.filename, b.filename, 1);
  let namedesc = (a, b) => -StrCmp(a.filename, b.filename, 1);
  let extkey   = f => SplitFileName(f.filename)[1].toLowerCase();

  switch (sortmethod)
  {
    case 'size':
      return { dircmp: nameasc,  filecmp: (a, b) => a.size - b.size };
    case 'sizedesc':
      return { dircmp: nameasc,  filecmp: (a, b) => b.size - a.size };
    case 'modified':
    case 'modifieddiff':
      return { dircmp: nameasc,  filecmp: (a, b) => a.modified - b.modified };
    case 'modifieddesc':
    case 'modifieddiffdesc':
      return { dircmp: nameasc,  filecmp: (a, b) => b.modified - a.modified };
    case 'filename':
      return { dircmp: nameasc,  filecmp: nameasc };
    case 'filenamedesc':
      return { dircmp: namedesc, filecmp: namedesc };
    case 'extension':
      return { dircmp: nameasc,  filecmp: (a, b) => StrCmp(extkey(a), extkey(b), 1) };
    case 'extensiondesc':
      return { dircmp: namedesc, filecmp: (a, b) => -StrCmp(extkey(a), extkey(b), 1) };
    case 'random':
      return { dircmp: null,     filecmp: () => Math.random() - 0.5 };
    default:
      return null;
  }
}

// ====================================================================
export function SortFiles(sortmethod)
{
  state.currentsort = sortmethod;

  let cmp = SortComparators(sortmethod);

  if (!cmp)
  {
    ErrorPopup(`Sort ${EncodeEntities(sortmethod)} not supported!`);
    return;
  }

  if (cmp.dircmp)
  {
    state.currentdirs.sort(cmp.dircmp);
  }
  state.currentfiles.sort(cmp.filecmp);

  // The sort is in place, so the derived visible-entry array still
  // holds the old order and its identity check cannot tell.
  InvalidateVisibleEntriesCache();

  RenderFiles();
}

// ====================================================================
// Render the always-on top toolbar: nav icons (page menu, recent files,
// QR), Home, the breadcrumb path for the current folder, and
// the action verbs (Upload, New folder, Search, ...).
//
// Mounted once at page load into the .ActionToolbar container, which
// is rendered server-side OUTSIDE .FileList so it survives the
// innerHTML wipes RenderFiles performs.
//
// Selection-driven verbs (Delete, Rename, Move, ...) do NOT live here —
// they're rendered into the .SelectionBottomBar that slides up from
// the bottom of the screen when the selection count > 0.
//
// After populating, ApplyToolbarOverflow() measures which buttons fit
// on a single line; anything past the edge is moved into a chevron
// popup at the right end so the bar never wraps and never grows the
// page chrome.
// ====================================================================
export function RenderActionToolbar()
{
  let bar = E('.ActionToolbar');

  if (!bar)
  {
    return;
  }

  let ls = [];

  ls.push('<button type="button" aria-label="' + EncodeEntities(T('Page menu'))
    + '" title="' + EncodeEntities(T('Page menu')) + '" data-action="toolbar.pagemenu">☰</button>');
  // On a phone Search leads the bar, so it is never pushed behind ».
  let searchbtn = '<button type="button" class="Color4" title="' + EncodeEntities(T('Search this folder')) + ' (t)" data-action="act.search">🔍 '
    + EncodeEntities(T('Search')) + '</button>';
  let narrow    = IsNarrowScreen();

  if (narrow)
  {
    ls.push(searchbtn);
  }
  // Breadcrumb anchors do a real browser navigation (full reload), so
  // in dual-pane mode they need the current pane query string appended
  // — otherwise clicking up to a parent folder would drop dual-pane
  // back to single. The query string is '' when dual-pane is off.
  // The & separators must be HTML-escaped since these go straight into
  // an href= attribute; lenient browsers tolerate raw & but strict
  // parsers (and validators) flag it.
  let panequery = BuildPaneQueryString().replace(/&/g, '&amp;');
  ls.push(`<a class="Breadcrumb" href="${AppURL('/')}${panequery}">🏠 ${EncodeEntities(T('Home'))}</a>`);

  let parts = state.currentpath.split('/');

  if (parts[1])
  {
    let currentdir = '';

    for (let i = 1, l = parts.length; i < l; i++)
    {
      currentdir += '/' + parts[i];
      let dirname = EncodeEntities(AppURL(currentdir));
      ls.push(`<a class="Breadcrumb" href="${dirname}${panequery}">${EncodeEntities(parts[i])}</a>`);
    }
  }

  ls.push('<button type="button" class="RecentFilesButton" aria-label="' + EncodeEntities(T('Recently uploaded files')) + '" title="' + EncodeEntities(T('Recently uploaded files')) + '" data-action="act.recentfiles">🆕</button>');
  ls.push('<button type="button" class="QRCodeButton" aria-label="Show this server\'s QR code" title="Show this server\'s QR code" data-action="act.qrcode">QR</button>');

  if (state.canwrite)
  {
    ls.push('<button type="button" class="Color3" title="' + EncodeEntities(T('Upload files')) + '" data-action="upload.choose">📤 '
      + EncodeEntities(T('Upload')) + '</button>');
    ls.push('<span class="UploadBadge"></span>');
    ls.push('<button type="button" class="Color3" title="' + EncodeEntities(T('New folder')) + ' (k)" data-action="act.newfolder">📁 '
      + EncodeEntities(T('New folder')) + '</button>');
  } else
  {
    ls.push(`<span class="ReadOnlyChip" title="${EncodeEntities(T('Needs write password'))}">🔒 ${EncodeEntities(T('Read-only'))}</span>`);
    ls.push(`<button type="button" class="Color3 ToolbarLoginButton" title="${EncodeEntities(T('Log in with the write password'))} (w)" data-action="act.login">🔑 ${EncodeEntities(T('Login'))}</button>`);
  }

  if (!narrow)
  {
    ls.push(searchbtn);
  }

  // Trash lives in the bin, not the folder; the chip opens it.
  if (state.canwrite && gTrashCount > 0)
  {
    ls.push(`<button type="button" class="Color2 RecycleBinChip" title="${EncodeEntities(T('Recycle Bin'))}" data-action="act.recyclebin">🗑 ${EncodeEntities(T('Recycle bin'))} (${gTrashCount})</button>`);
  }

  ls.push('<button type="button" class="Color4" title="' + EncodeEntities(T('Search recursively')) + ' (f)" data-action="act.deepsearch">🔎 '
    + EncodeEntities(T('Deep search')) + '</button>');
  // Sort for every view, not only the dual-pane table header.
  ls.push(`<button type="button" class="Color6 SortButton" title="${EncodeEntities(T('Sort') + ': ' + state.currentsort)} (s)" data-action="act.choosesort">⇅ ${EncodeEntities(T('Sort'))}</button>`);
  ls.push('<button type="button" class="Color2 FavoriteFoldersButton" title="' + EncodeEntities(T('Favorite folders')) + '" data-action="act.favoritesmenu">⭐ '
    + EncodeEntities(T('Favorites')) + '</button>');
  ls.push(`<button type="button" class="Color5${state.gDualPane ? ' Active' : ''}" title="Dual-pane explorer (\\)" data-action="act.toggledualpane">🗂️ ${EncodeEntities(T('Dual pane'))}${state.gDualPane ? ' ✅' : ''}</button>`);
  // Gated on `canread` for the same reason Upload is gated on `canwrite`
  // above: peer discovery is a READ-tier endpoint, so on a secured server
  // a visitor who has not logged in gets nothing from it. Offering the
  // button anyway advertised a feature that could only answer with a
  // login prompt. Reaching it from the ☰ menu still works and still shows
  // that prompt — the menu gates nothing, by its own convention.
  if (state.canread !== false)
  {
    ls.push('<button type="button" class="Color5" title="' + EncodeEntities(T('Find nearby Shiba servers')) + '" data-action="act.nearbyservers">🌐 '
      + EncodeEntities(T('Nearby')) + '</button>');
  }

  ls.push('<button type="button" class="Color5 TasksToolbarButton" title="' + EncodeEntities(T('Background & auto-sync tasks')) + '" data-action="act.taskspanel">⚙ '
    + EncodeEntities(T('Tasks')) + '</button>');
  // Sits beside Theme because both answer "how do I want this to look",
  // and carries the ACTIVE mode's name in its tooltip rather than in its
  // label: the thirteen names run from "List" to "Captioned Cards", and
  // a label that changes width would shuffle every button after it —
  // including the overflow chevron, whose position the toolbar-overflow
  // spec pins. `.Active` marks any view other than the default, the same
  // signal Dual pane uses.
  let viewmode = ViewModeById(state.filedisplaymode) || ViewModeById('list');
  let viewname = viewmode ? viewmode.name : 'List';

  // `▦` rather than an emoji: it is already this app's own symbol for
  // view style (the per-pane toggle uses it), and it renders identically
  // everywhere. 🎴 — the glyph the menu item uses — draws as a red
  // playing card on macOS, which reads as neither "view" nor "layout".
  ls.push(`<button type="button" class="Color6 ViewModeButton${state.filedisplaymode === 'list' ? '' : ' Active'}" title="View: ${EncodeEntities(viewname)} — click to change (v)" data-action="act.chooseview">▦ ${EncodeEntities(T('View'))}</button>`);
  ls.push('<button type="button" class="Color6" title="'
    + EncodeEntities(T('Choose a colour theme')) + '" data-action="act.themepicker">🎨 '
    + EncodeEntities(T('Theme')) + '</button>');
  ls.push('<button type="button" class="Color2" title="'
    + EncodeEntities(T('Show keyboard shortcuts (h)')) + '" data-action="act.hotkeys">❓ '
    + EncodeEntities(T('Help')) + '</button>');

  bar.innerHTML = ls.join('\n');

  // Stash the original markup so the chevron popup can re-emit it
  // verbatim (preserves classes, onclick, title attrs).
  for (let btn of bar.children)
  {
    btn.dataset.toolbarhtml  = btn.outerHTML;
  }

  // The Tasks toolbar button shows a count badge of any
  // backgrounded long-running tasks. Reapply on every re-render since
  // the toolbar wipes its own innerHTML on folder navigation.
  UpdateTasksToolbarBadge();

  ApplyToolbarOverflow('.ActionToolbar');
}

// ====================================================================
// Render the selection action bar. Mounted into the
// .SelectionBottomBar container which is fixed to the bottom of the
// viewport via CSS and slides up (.Visible class) when the user has
// at least one row selected. UpdateSelectionCount() drives the toggle.
// The Rename button carries .SelectionBarRename so it can be hidden
// when count != 1 (rename is single-target only).
// ====================================================================
export function RenderSelectionBottomBar()
{
  let bar = E('.SelectionBottomBar');

  if (!bar)
  {
    return;
  }

  let ls = [];

  ls.push('<span class="SelectionBottomBarCountLabel"><span class="SelectionBottomBarCount">0</span> ' + EncodeEntities(T('selected')) + '</span>');

  if (state.canwrite)
  {
    ls.push('<button type="button" class="Color1" title="' + EncodeEntities(T('Delete')) + ' (d)" data-action="act.delete">🗑 '
      + EncodeEntities(T('Delete')) + '</button>');
    ls.push('<button type="button" class="Color2 SelectionBarRename" title="' + EncodeEntities(T('Rename')) + ' (r)" data-action="act.rename">✏ '
      + EncodeEntities(T('Rename')) + '</button>');
    ls.push('<button type="button" class="Color2" title="' + EncodeEntities(T('Move')) + ' (m)" data-action="act.move">➡ '
      + EncodeEntities(T('Move')) + '</button>');
    ls.push('<button type="button" class="Color2" title="' + EncodeEntities(T('Copy')) + ' (c)" data-action="act.copy">📋 '
      + EncodeEntities(T('Copy')) + '</button>');
    ls.push('<button type="button" class="Color2" title="' + EncodeEntities(T('Duplicate')) + ' (D)" data-action="act.duplicate">📋 '
      + EncodeEntities(T('Duplicate')) + '</button>');
    ls.push('<button type="button" class="Color3" title="' + EncodeEntities(T('Compress to archive')) + ' (j)" data-action="act.compress">📦 '
      + EncodeEntities(T('Compress')) + '</button>');
    ls.push('<button type="button" class="Color3" title="' + EncodeEntities(T('Decompress archive')) + ' (q)" data-action="act.decompress">📂 '
      + EncodeEntities(T('Extract')) + '</button>');
    ls.push('<button type="button" class="Color3 SelectionBarConvert" title="' + EncodeEntities(T('Convert media')) + ' (b)" data-action="act.convert">🔄 '
      + EncodeEntities(T('Convert')) + '</button>');
    ls.push('<button type="button" class="Color3 SelectionBarCombine" title="' + EncodeEntities(T('Combine the selected files into one')) + '" data-action="act.combine">🔗 '
      + EncodeEntities(T('Combine')) + '</button>');
  }

  // Outside the `canwrite` block on purpose: streaming a ZIP writes
  // nothing to the served tree, so a read-only visitor can use it.
  ls.push('<button type="button" class="Color3" title="' + EncodeEntities(T('Download selection as a ZIP')) + ' (Z)" data-action="zip.download">⬇ '
      + EncodeEntities(T('Download ZIP')) + '</button>');
  ls.push('<button type="button" class="Color4 SelectionBarSend" title="' + EncodeEntities(T('Send to peer device')) + ' (g)" data-action="act.send">📤 '
      + EncodeEntities(T('Send')) + '</button>');
  ls.push('<button type="button" class="Color5" title="' + EncodeEntities(T('Open with external app')) + ' (o)" data-action="act.open">↗ '
      + EncodeEntities(T('Open')) + '</button>');
  ls.push('<button type="button" title="' + EncodeEntities(T('Clear selection')) + '" data-action="act.selectnone">✕ ' + EncodeEntities(T('Clear')) + '</button>');

  bar.innerHTML = ls.join('\n');

  // Stash original markup for the overflow chevron popup.
  for (let btn of bar.children)
  {
    btn.dataset.toolbarhtml  = btn.outerHTML;
  }
}

// ====================================================================
// Hide buttons that don't fit on one line and surface
// them through a chevron popup at the right edge. Reusable across
// .ActionToolbar and .SelectionBottomBar.
//
// Re-runs on window resize and on selection-count changes (which both
// alter button visibility and bar width).
//
// Strategy: clear prior chevron, reset all buttons to their selection-
// driven visibility, then let flex-wrap tell us which ones land on
// row 2+. Those become the chevron's popup contents.
// ====================================================================
export function ApplyToolbarOverflow(barselector)
{
  let bar = E(barselector);

  if (!bar)
  {
    return;
  }

  // Tear down any prior chevron so its width doesn't double-count.
  let priorchev = bar.querySelector('.ActionToolbarOverflow');

  if (priorchev)
  {
    priorchev.remove();
  }

  // Selection state drives which selection-only items (Rename) are
  // visually present at all in the bottom bar.
  let selcount  = gSelection.size;

  let candidates = [];

  for (let btn of bar.children)
  {
    // Skip non-button decorations like the "N selected" label.
    if (!btn.matches('a, button, select, input'))
    {
      continue;
    }

    let isrename   = btn.classList.contains('SelectionBarRename');
    let isconvert  = btn.classList.contains('SelectionBarConvert');
    let iscombine  = btn.classList.contains('SelectionBarCombine');
    let visible    = (!isrename || selcount == 1)
      && (!isconvert || SelectionHasMedia())
      && (!iscombine || SelectionCanCombine());

    if (!visible)
    {
      btn.style.display    = 'none';
      btn.dataset.overflow = '0';
      continue;
    }

    btn.style.display    = '';
    btn.dataset.overflow = '0';
    candidates.push(btn);
  }

  if (!candidates.length)
  {
    return;
  }

  // Detect row wraps by watching offsetLeft. Flex items always flow
  // left-to-right within a row, so when a button's offsetLeft drops
  // back toward zero, the layout has wrapped to a new row. This is
  // robust to within-row offsetTop variance — emojis like 🗑 and 🎞
  // can render slightly taller than other glyphs, which with
  // align-items:center perturbs offsetTop without indicating a wrap.
  let isOnRow1 = (btn, idx) =>
  {
    if (idx == 0)
    {
      return true;
    }

    let prev = candidates[idx - 1];
    return btn.offsetLeft > prev.offsetLeft;
  };

  let row1count = 0;

  for (let i = 0; i < candidates.length; i++)
  {
    if (isOnRow1(candidates[i], i))
    {
      row1count++;
    } else
    {
      break;
    }
  }

  if (row1count == candidates.length)
  {
    return;
  }

  // Add the chevron, then hide every button that wrapped past row 1.
  // The chevron itself may push the trailing visible button onto row 2
  // — recompute and keep trimming until the chevron sits on row 1.
  let chev = document.createElement('button');
  chev.type        = 'button';
  chev.className   = 'Color6 LinkButton ActionToolbarOverflow';
  chev.title       = T('More actions');
  // `title` alone loses the accessible-name computation once an
  // element has visible text content — and '»' counts as visible text
  // here — so a screen reader announced this button by its glyph
  // instead of its purpose. aria-label wins that computation.
  chev.setAttribute('aria-label', T('More actions'));
  chev.innerHTML   = '»';
  chev.onclick     = function() { ShowToolbarOverflowPopup(barselector, chev); };
  bar.appendChild(chev);

  for (let i = row1count; i < candidates.length; i++)
  {
    candidates[i].style.display    = 'none';
    candidates[i].dataset.overflow = '1';
  }

  // Re-pack with the chevron in place — if the chevron itself wrapped,
  // hide the trailing visible button and try again.
  //
  // The chevron has `margin-left: auto`, which on flex-wrap pushes it
  // to the right edge of whatever row it lands on. That makes
  // offsetLeft useless for wrap detection — when the chevron orphans
  // onto row 2 alone, its offsetLeft is still ≈ container right edge,
  // identical to where it would sit on row 1. Use offsetTop instead:
  // candidates[0] is always on row 1, so any item whose top is at or
  // below candidates[0].offsetTop + offsetHeight is on row 2+.
  // (align-items:center on .ButtonBar guarantees this comparison is
  // safe even when emoji glyphs perturb individual item heights.)
  while (true)
  {
    let visible = candidates.filter(b => b.dataset.overflow != '1');

    if (!visible.length)
    {
      break;
    }

    let row1bottom  = candidates[0].offsetTop + candidates[0].offsetHeight;
    let chevWrapped = chev.offsetTop >= row1bottom;

    if (!chevWrapped)
    {
      break;
    }

    let lastvis = visible[visible.length - 1];
    lastvis.style.display    = 'none';
    lastvis.dataset.overflow = '1';
  }
}

// ====================================================================
// Build the chevron's popup from any toolbar buttons currently flagged
// as overflow. Re-emits the original HTML (stashed in
// data-toolbarhtml) so click handlers and styling carry over without
// duplication.
//
// The overflowed buttons also have to close this popup after acting, and
// they used to get that by string-rewriting their own attribute
// (`.replace('onclick="', 'onclick="CloseThisPopup(this); ')`) — patching
// code inside an HTML attribute, and silently a no-op for any button
// whose attribute was spelled even slightly differently.
//
// `data-action` has a better answer: put `popup.close` on the CONTAINER.
// The dispatcher walks from the target upward invoking each action it
// meets, so the button's own action runs first and the container's
// `popup.close` second — which is exactly `Fn(); CloseThisPopup(this)`,
// with nothing rewritten. This is what the dispatcher re-implements
// bubbling for instead of using closest().
// ====================================================================
export function ShowToolbarOverflowPopup(barselector, anchor)
{
  let bar = E(barselector);

  if (!bar)
  {
    return;
  }

  // .ContextMenu is what WireMenuSemantics (06_popup.js, invoked
  // from OpenModal) keys off to give this popup real ARIA menu
  // semantics (role="menu", menuitem roving tabindex, ArrowUp/Down/
  // Home/End). The matching index.css reset undoes the visual side
  // effect of adding it.
  let items = [];

  for (let btn of bar.children)
  {
    if (btn.dataset.overflow == '1' && btn.dataset.toolbarhtml)
    {
      items.push(btn.dataset.toolbarhtml);
    }
  }

  // Sorted by visible label at render time. Without this the popup
  // listed whatever buttons happened to wrap, in the toolbar's own
  // layout order — so the same action sat in a different place at a
  // different window width.
  let ls = ['<div class="ActionToolbarOverflowMenu ButtonBar ContextMenu" data-action="popup.close">'];

  ls.push(...SortMenuRows(items));
  ls.push('</div>');

  Popup(
    ls.join('\n'),
    {
      parent:   anchor,
      position: 'top',
      width:    '16em'
    }
  );
}

// ====================================================================
// Server-tasks management panel.
//
// Shows the full list of tasks defined in shibafileservertasks.cfg
// and lets the user add/edit/delete/run them and view their rolling
// log without hand-editing the config file.
//
// The /_fileapi/servertasks endpoint accepts:
//   { command: "list" }                                        -> { tasks: [...] }
//   { command: "run",    title: <title> }                      -> { data: <output> }
//   { command: "delete", title: <title> }                      -> { tasks: [...] }
//   { command: "add",    task: {...} }                         -> { tasks: [...] }  
//   { command: "update", title: <oldtitle>, task: {...} }      -> { tasks: [...] }  
//
// The endpoint requires SHELL-level access (login as shell admin).
// ====================================================================
export async function ShowTasksPanel()
{
  // The endpoint requires SHELL access. The background-tasks
  // section is purely client-side, so a non-shell user must still see
  // their running tasks here. Do the fetch directly (bypassing the
  // ErrorPopup that API() would surface on auth failure) and treat any
  // failure as "no auto-sync access" — the server-tasks half then
  // shows a hint, while the background-tasks half renders normally.
  let servertasks = [];
  let serverError = false;

  // The server's own list of running jobs, for the ones this page has
  // no overlay for — a minimized transcode survives a folder
  // navigation, but gBackgroundTasks does not. Tolerant by the same
  // reasoning as the servertasks fetch below.
  await FetchDetachedJobs();

  try
  {
    let response  = await fetch(AppURL('/_fileapi/servertasks'), {
      method:   'POST',
      cache:    'no-cache',
      headers:  { 'Content-Type': 'application/json' },
      body:     JSON.stringify({ command: 'list' })
    });

    if (!response.ok)
    {
      serverError = true;
    }
    else
    {
      let json = await response.json();
      if (json.errors)
      {
        serverError = true;
      }
      else if (!IsEmpty(json.tasks))
      {
        servertasks = json.tasks;
      }
    }
  }
  catch (err)
  {
    serverError = true;
  }

  let popupclass  = Popup(
    `<div class="TasksPanel ServerTasksPanel Pad50 whiteb">
      <div class="TitleBar Flex">
        <h2 class="Width100P">Tasks</h2>
      </div>
      <div class="TasksPanelSection">
        <div class="TitleBar Flex">
          <h3 class="Width100P">Background tasks</h3>
        </div>
        <div class="BackgroundTasksList"></div>
      </div>
      <div class="TasksPanelSection">
        <div class="TitleBar Flex">
          <h3 class="Width100P">Auto-sync tasks</h3>
        </div>
        <div class="ButtonBar">
          <button type="button" class="Color3" data-action="task.new">+ New Task</button>
          <button type="button" class="Color4" data-action="menu.showtaskspanel">⟳ Refresh</button>
        </div>
        <div class="ServerTasksList"></div>
      </div>
      <div class="ButtonBar">
        <button type="button" data-action="popup.close">${T('Close')}</button>
      </div>
    </div>`,
    {
      extraclasses: 'FullScreenPopup',
      left:         '0',
      top:          '0',
      width:        '100vw',
      height:       '100vh',
      maxHeight:    '100vh'
    }
  );

  RenderBackgroundTasksList();

  if (serverError)
  {
    let container = E(popupclass + ' .ServerTasksList');
    if (container)
    {
      container.innerHTML = '<div class="Pad50 Center Color2">Auto-sync tasks require shell login.</div>';
    }
  }
  else
  {
    RenderServerTasksList(servertasks, popupclass);
  }
}

// ====================================================================
// Backwards-compat alias — old call sites (and the panel's own
// onclick attributes) still call ShowServerTasksPanel().
async function ShowServerTasksPanel()
{
  return ShowTasksPanel();
}

// ====================================================================
// Render the background-tasks list inside the Tasks panel.
// ====================================================================
export function RenderBackgroundTasksList()
{
  let container = E('.TasksPanel .BackgroundTasksList');

  if (!container)
  {
    return;
  }

  if (!gBackgroundTasks.length && !state.gDetachedJobs.length)
  {
    container.innerHTML = '<div class="Pad50 Center Color2">No background tasks. Click 🗕 Minimize on a long-running task to keep it running here. Finished jobs are listed under ☰ → Background Jobs.</div>';
    return;
  }

  let ls  = [];

  for (let task of gBackgroundTasks)
  {
    let title     = EncodeEntities(task.title);
    let elapsed   = Math.max(0, Math.round((Date.now() - task.startedAt) / 1000));
    let elapsedstr = elapsed < 60
      ? elapsed + 's'
      : (Math.floor(elapsed / 60) + 'm ' + (elapsed % 60) + 's');

    let statusicon;
    let statuscls;
    let statustext;

    if (!task.finished)
    {
      statusicon  = task.minimized ? '⏳' : '👁';
      statuscls   = 'BgTaskRunning';
      statustext  = task.minimized ? 'Running in background' : 'Running (visible)';
    }
    else if (task.success)
    {
      statusicon  = '✅';
      statuscls   = 'BgTaskOk';
      statustext  = task.summary || 'Finished';
    }
    else
    {
      statusicon  = '⚠️';
      statuscls   = 'BgTaskFailed';
      statustext  = task.summary || 'Finished with errors';
    }

    let openLabel = task.finished
      ? '👁 Show output'
      : (task.minimized ? '⤢ Restore' : '⤢ Bring to front');

    ls.push(`
      <div class="BackgroundTaskRow Bordered Pad50 ${statuscls}" data-id="${task.id}">
        <div class="Flex Width100P">
          <div class="Pad50 Width100P">
            <div class="Bold">${statusicon} ${title}</div>
            <div class="BackgroundTaskStatus">${EncodeEntities(statustext)}</div>
            <div class="BackgroundTaskMeta">Elapsed: ${elapsedstr}</div>
          </div>
        </div>
        <div class="ButtonBar">
          <button type="button" class="Color3" data-action="job.restore" data-jobid="${task.id}">${openLabel}</button>
          <button type="button" class="Color1" data-action="job.dismiss" data-jobid="${task.id}">${task.finished ? '✕ Remove' : '🗑 Cancel'}</button>
        </div>
      </div>
    `);
  }

  // Jobs the server is still running that this page has no overlay for
  // — everything started before the last folder navigation, since that
  // is a real page load and takes gBackgroundTasks with it. Watching
  // one reattaches through /_fileapi/jobwatch and gives back an
  // ordinary streaming overlay.
  for (let job of state.gDetachedJobs)
  {
    let jobid = EncodeEntities(String(job.id));
    let title = EncodeEntities(job.title || job.kind || 'Background job');

    ls.push(`
      <div class="BackgroundTaskRow Bordered Pad50 BgTaskRunning" data-job="${jobid}">
        <div class="Flex Width100P">
          <div class="Pad50 Width100P">
            <div class="Bold">⏳ ${title}</div>
            <div class="BackgroundTaskStatus">Running on the server</div>
            <div class="BackgroundTaskMeta">Started ${EncodeEntities(TimeDiffString(job.created))}</div>
          </div>
        </div>
        <div class="ButtonBar">
          <button type="button" class="Color3" data-action="jobs.attach" data-job="${jobid}" data-jobtitle="${title}" data-jobkind="${EncodeEntities(job.kind)}">👁 Watch</button>
          <button type="button" class="Color1" data-action="jobs.cancelfrompanel" data-job="${jobid}">⛔ Cancel</button>
        </div>
      </div>
    `);
  }

  container.innerHTML = ls.join('\n');
}

// ====================================================================
// The Tasks panel's Cancel/Remove button. Confirms before
// killing a running task. After dismissal, re-renders the panel.
// ====================================================================
function DismissBackgroundTaskFromPanel(id)
{
  let task = gBackgroundTasks.find(function(t) { return t.id == id; });

  if (!task)
  {
    return;
  }

  if (!task.finished && !confirm('Cancel "' + task.title + '"?'))
  {
    return;
  }

  // refreshAfter=false here — the user is on the panel, not on the
  // streaming overlay. The folder will refresh next time they navigate.
  DismissBackgroundTask(id, false);
}

// ====================================================================
// Renders the list of tasks into the ServerTasksList container of the
// open panel. Pulled out so RefreshServerTasksList can call it after
// add/edit/delete operations without rebuilding the whole popup.
// ====================================================================
function RenderServerTasksList(tasks, popupclass)
{
  let container = E(popupclass + ' .ServerTasksList');

  if (!container)
  {
    return;
  }

  if (!tasks.length)
  {
    container.innerHTML = '<div class="Pad50 Center">No tasks defined yet. Click "+ New Task" to add one.</div>';
    return;
  }

  container.innerHTML = tasks.map(BuildServerTaskRowHTML).join('\n');
}

// ====================================================================
// Pure HTML builder for one auto-sync task row. Shared by the unified
// Tasks panel (RenderServerTasksList) and the per-peer Tasks view
// (ShowServerTasks) so both render identical rows with the same set
// of actions (Run / Edit / Log / Delete).
// ====================================================================
export function BuildServerTaskRowHTML(task)
{
  let title       = EncodeEntities(task.title);
  let titleattr   = title.replace(/"/g, '&quot;');
  let interval    = task.autosyncminutes == 9999
    ? 'Manual only'
    : task.autosyncminutes + ' min';

  let nextsync    = task.autosyncminutes == 9999 || !task.nextsynctime
    ? '—'
    : UTCToLocal(task.nextsynctime);

  let lastlog     = '';

  if (!IsEmpty(task.log))
  {
    let entry   = task.log[task.log.length - 1];
    let parts   = entry.split('\t');

    lastlog     = parts.length == 2
      ? UTCToLocal(parseInt(parts[0])) + ' — ' + EncodeEntities(parts[1])
      : EncodeEntities(entry);
  }

  let target      = task.syncfolderpath
    ? task.syncfolderpath
    : (Array.isArray(task.command) ? task.command.join(' ') : '');

  return `
    <div class="ServerTaskRow Bordered Pad50" data-title="${titleattr}">
      <div class="Flex Width100P">
        <div class="Pad50 Width100P">
          <div class="Bold">${title}</div>
          <div>→ ${EncodeEntities(task.hostname || '')}</div>
          <div class="ServerTaskTarget">${EncodeEntities(target)}</div>
          <div>Every ${interval} · Next: ${nextsync}</div>
          ${lastlog ? `<div class="ServerTaskLastLog">${lastlog}</div>` : ''}
        </div>
      </div>
      <div class="ButtonBar">
        <button type="button" class="Color3" data-action="task.run">▶ Run now</button>
        <button type="button" class="Color2" data-action="task.edit">✏ Edit</button>
        <button type="button" class="Color4" data-action="task.log">📋 Log</button>
        <button type="button" class="Color1" data-action="task.delete">🗑 Delete</button>
      </div>
    </div>
  `;
}

// ====================================================================
// Re-fetch the task list and re-render. Used after add/edit/delete/run
// so the panel always reflects the server's view of shibafileservertasks.cfg.
// ====================================================================
async function RefreshServerTasksList()
{
  let panel = E('.ServerTasksPanel');

  if (panel)
  {
    let returned    = await API('/_fileapi/servertasks', { command: 'list' });
    let container   = panel.querySelector('.ServerTasksList');

    if (returned && container)
    {
      // Clear and re-render. The selector-based lookup inside
      // RenderServerTasksList still works because .ServerTasksPanel
      // is uniquely identifying inside the popup.
      RenderServerTasksList(IsEmpty(returned.tasks) ? [] : returned.tasks, '.ServerTasksPanel');
    }
  }

  // Also refresh any open peer-task panels in the Nearby Servers view
  // so a Run/Edit/Delete from the unified panel is reflected without
  // a manual rescan.
  // No panel can be open before the on-demand bundle has loaded.
  if (LazyBundleLoaded())
  {
    await RefreshOpenPeerTaskPanels();
  }
}

// ====================================================================
// Edit form for a server task. Pass an empty title to add a new task,
// or an existing task title to load and edit that row.
// ====================================================================
async function EditServerTask(existingtitle)
{
  let task = {
    title:            '',
    hostname:         '',
    password:         '',
    syncfolderpath:   '',
    command:          [],
    autosyncminutes:  60,
    flags:            0
  };

  if (existingtitle)
  {
    let returned  = await API('/_fileapi/servertasks', { command: 'list' });

    if (!returned || IsEmpty(returned.tasks))
    {
      ErrorPopup('Could not load existing task — list returned empty.');
      return;
    }

    let found = 0;

    for (let r of returned.tasks)
    {
      if (r.title == existingtitle)
      {
        found = r;
        break;
      }
    }

    if (!found)
    {
      ErrorPopup(`Task "${EncodeEntities(existingtitle)}" no longer exists.`);
      return;
    }

    task = Merge(task, found);
  }

  let manual            = task.autosyncminutes == 9999;
  let intervalvalue     = manual ? 60 : task.autosyncminutes;
  let commandtext       = Array.isArray(task.command) ? task.command.join('\n') : '';
  // When editing an existing task that has a password set, show a
  // placeholder instead of the value so the stored password is not
  // exposed in the form. On save, an empty field means "keep as-is".
  let haspassword       = existingtitle && task.password;
  let passwordvalue     = haspassword ? '' : EncodeEntities(task.password);
  let passwordplaceholder = haspassword ? '(unchanged)' : '';
  // Stash the current password in a data attribute so SaveServerTask()
  // can re-use it when the user leaves the field blank (meaning "keep
  // the existing password").  The stored value is never rendered into
  // the visible input so it is not exposed in the DOM as plain text.
  // NOTE: the server's 'update' already replaces the whole task record, so
  // the original password must be sent back when the user didn't change
  // it.  No server-side changes are needed for this approach — we just
  // always send a non-empty password (either the new one or the old one).
  let storedpassword  = task.password;

  let popupclass  = Popup(
    `<div class="ServerTaskEdit Pad50 whiteb" data-existingtitle="${EncodeEntities(existingtitle || '')}">
      <div class="TitleBar"><h3>${existingtitle ? 'Edit Task' : 'New Task'}</h3></div>
      <table class="Pad50 Width100P">
        <tr>
          <td>Title</td>
          <td><input type="text" class="STE_Title Width100P" value="${EncodeEntities(task.title)}"></td>
        </tr>
        <tr>
          <td>Destination hostname</td>
          <td><input type="text" class="STE_Hostname Width100P" placeholder="server-name (matches a nearby server's hostname)" value="${EncodeEntities(task.hostname)}"></td>
        </tr>
        <tr>
          <td>Password</td>
          <td><input type="password" class="STE_Password Width100P" value="${passwordvalue}" placeholder="${EncodeEntities(passwordplaceholder)}" data-haspassword="${haspassword ? '1' : '0'}" data-storedpassword="${EncodeEntities(storedpassword)}"></td>
        </tr>
        <tr>
          <td>Sync folder path</td>
          <td><input type="text" class="STE_SyncFolderPath Width100P" placeholder="/path/under/serverroot" value="${EncodeEntities(task.syncfolderpath)}"></td>
        </tr>
        <tr>
          <td>Command<br><span class="Color2">(one arg per line, leave blank if syncing)</span></td>
          <td><textarea class="STE_Command Width100P" style="height: 6em;">${EncodeEntities(commandtext)}</textarea></td>
        </tr>
        <tr>
          <td>Sync every (minutes)</td>
          <td>
            <input type="number" class="STE_AutoSyncMinutes" min="1" max="60" value="${intervalvalue}" ${manual ? 'disabled style="opacity:0.5"' : ''}>
            ${manual ? '<span class="Color2" style="margin-left:0.4em; font-size:0.85em;">(manual only)</span>' : ''}
            <label style="margin-left: 1em;">
              <input type="checkbox" class="STE_ManualOnly" data-change-action="task.manualonly" ${manual ? 'checked' : ''}>
              Manual only
            </label>
          </td>
        </tr>
      </table>
      <div class="ButtonBar">
        <button type="button" class="Color3" data-action="task.save">💾 Save</button>
        <button type="button" data-action="popup.close">${T('Cancel')}</button>
      </div>
    </div>`,
    {
      width:  '36em'
    }
  );

  return popupclass;
}

// ====================================================================
// Toggle handler for the "Manual only" checkbox in the edit form.
// Disables the minutes input when checked since 9999 means manual.
// ====================================================================
function OnManualOnlyToggle(checkbox)
{
  let row     = Parent(checkbox, '.ServerTaskEdit');

  if (!row)
  {
    return;
  }

  let minutes = row.querySelector('.STE_AutoSyncMinutes');

  if (minutes)
  {
    minutes.disabled      = checkbox.checked;
    minutes.style.opacity = checkbox.checked ? '0.5' : '';
  }

  // Show/hide the "(manual only)" hint label next to the minutes input.
  let hint = minutes && minutes.nextElementSibling;
  if (hint && hint.tagName === 'SPAN')
  {
    hint.style.display  = checkbox.checked ? '' : 'none';
  } else if (minutes)
  {
    // Hint span doesn't exist yet (wasn't checked on render) — create it.
    if (checkbox.checked)
    {
      let span        = document.createElement('span');
      span.className  = 'Color2';
      span.style.cssText = 'margin-left:0.4em; font-size:0.85em;';
      span.textContent = '(manual only)';
      minutes.insertAdjacentElement('afterend', span);
    }
  }
}

// ====================================================================
// Read the edit form and POST to /_fileapi/servertasks. existingtitle
// is the title prior to editing (empty string for a brand new task).
// ====================================================================
async function SaveServerTask(existingtitle)
{
  let edit = E('.ServerTaskEdit');

  if (!edit)
  {
    return;
  }

  let title           = edit.querySelector('.STE_Title').value.trim();
  let hostname        = edit.querySelector('.STE_Hostname').value.trim();
  let passwordfield   = edit.querySelector('.STE_Password');
  // When editing an existing task with a password, the field starts
  // empty with placeholder "(unchanged)". If the user didn't type a
  // new password we fall back to the original value stashed in
  // data-storedpassword, so the server receives the correct password
  // and doesn't accidentally clear it.
  let password        = passwordfield.value
                          || (passwordfield.dataset.haspassword === '1'
                              ? passwordfield.dataset.storedpassword || ''
                              : '');
  let syncfolderpath  = edit.querySelector('.STE_SyncFolderPath').value.trim();
  let commandtext     = edit.querySelector('.STE_Command').value;
  let manualonly      = edit.querySelector('.STE_ManualOnly').checked;
  let minutes         = parseInt(edit.querySelector('.STE_AutoSyncMinutes').value || '60', 10);

  if (!title)
  {
    ErrorPopup('Title is required.');
    return;
  }

  if (!syncfolderpath && !commandtext.trim())
  {
    ErrorPopup('Either a sync folder path or a command must be provided.');
    return;
  }

  if (!manualonly && (isNaN(minutes) || minutes < 1 || minutes > 60))
  {
    ErrorPopup('Sync interval must be between 1 and 60 minutes (or check "Manual only").');
    return;
  }

  let command = commandtext
    .split('\n')
    .map(s => s.trim())
    .filter(s => s.length > 0);

  let payload = {
    command:  existingtitle ? 'update' : 'add',
    title:    existingtitle,
    task:     {
      title:            title,
      hostname:         hostname,
      password:         password,
      syncfolderpath:   syncfolderpath,
      command:          command,
      autosyncminutes:  manualonly ? 9999 : minutes,
      flags:            0
    }
  };

  let returned = await API('/_fileapi/servertasks', payload);

  if (!returned)
  {
    return;
  }

  CloseThisPopup(edit);
  Toast(existingtitle ? 'Task updated.' : 'Task added.', 1500, 'success');
  await RefreshServerTasksList();
}

// ====================================================================
// "Run now" handler. Runs the task synchronously via the server and
// refreshes the panel so the user sees updated nextsynctime / log.
// ====================================================================
async function RunServerTask(tasktitle)
{
  ToastHtml(`Running &#8220;${EncodeEntities(tasktitle)}&#8221;&hellip;`, 2000);

  let returned = await API(
    '/_fileapi/servertasks',
    {
      command:  'run',
      title:    tasktitle
    }
  );

  if (!returned)
  {
    return;
  }

  Toast('Task finished.', 1500, 'success');
  await RefreshServerTasksList();
}

// ====================================================================
// Confirms then deletes the task by title. Refreshes the list on success.
// ====================================================================
async function DeleteServerTask(tasktitle)
{
  if (!confirm(`Delete the task "${tasktitle}"?`))
  {
    return;
  }

  let returned = await API(
    '/_fileapi/servertasks',
    {
      command:  'delete',
      title:    tasktitle
    }
  );

  if (!returned)
  {
    return;
  }

  Toast('Task deleted.', 1500, 'success');
  await RefreshServerTasksList();
}

// ====================================================================
// Show the rolling log entries for a task. Log entries are stored as
// "<unixtimestamp>\t<message>" by the server; we render the timestamp
// in the user's local zone. Most recent first.
// ====================================================================
async function ShowServerTaskLog(tasktitle)
{
  let returned = await API('/_fileapi/servertasks', { command: 'list' });

  if (!returned || IsEmpty(returned.tasks))
  {
    ErrorPopup('Could not load tasks.');
    return;
  }

  let task = 0;

  for (let r of returned.tasks)
  {
    if (r.title == tasktitle)
    {
      task = r;
      break;
    }
  }

  if (!task)
  {
    ErrorPopup(`Task "${EncodeEntities(tasktitle)}" not found.`);
    return;
  }

  let logs = [];

  if (!IsEmpty(task.log))
  {
    // Reverse so the most recent entry sits at the top.
    for (let i = task.log.length - 1; i >= 0; i--)
    {
      let entry = task.log[i];
      let parts = entry.split('\t');

      logs.push(parts.length == 2
        ? UTCToLocal(parseInt(parts[0])) + '\t' + parts[1]
        : entry);
    }
  }

  Popup(
    `<div class="Pad50 whiteb">
      <div class="TitleBar"><h3>Log: ${EncodeEntities(tasktitle)}</h3></div>
      <pre class="Pad50 ServerTaskLog">${logs.length ? EncodeEntities(logs.join('\n')) : '(no log entries yet)'}</pre>
      <div class="ButtonBar">
        <button type="button" data-action="popup.close">${T('Close')}</button>
      </div>
    </div>`,
    {
      width:      '40em',
      maxHeight:  '70vh'
    }
  );
}

// ====================================================================
// Human-readable byte size for the dual-pane table-view Size column.
// The card view keeps the legacy "kilobytes" format for backward
// compatibility, but the table column is too narrow for raw KB on
// large files.
export function FormatTableSize(n)
{
  if (n < 1024)                    return n + ' B';
  if (n < 1024 * 1024)             return (n / 1024).toFixed(0) + ' K';
  if (n < 1024 * 1024 * 1024)      return (n / 1024 / 1024).toFixed(1) + ' M';
  return (n / 1024 / 1024 / 1024).toFixed(2) + ' G';
}

// ====================================================================
// Delegated actions for the top toolbar and the bottom selection bar
// (see 00a_actions.js).
//
// The `act.` prefix marks a button that runs its function and closes
// NOTHING — the counterpart `menu.` actions in 14_drag_menus.js wrap the
// same functions and also close the menu they were invoked from. Keeping
// them as two names rather than one that always closes matters: a
// toolbar button living inside a panel (Rescan inside the nearby-servers
// overlay, for instance) must refresh the panel in place, not dismiss it.
//
// The overflow chevron reuses these same buttons verbatim and gets the
// closing behaviour from a `popup.close` on its container — see
// ShowToolbarOverflowPopup.
RegisterAction('act.recentfiles',    () => ShowRecentFiles());
RegisterAction('act.choosesort',     () => ChooseSort());
RegisterAction('act.recyclebin',     () => ShowRecycleBin());

// ====================================================================
// True on a phone-sized viewport.
export function IsNarrowScreen()
{
  return !!(window.matchMedia && window.matchMedia('(max-width: 640px)').matches);
}

// ====================================================================
// How many entries the trash holds, for the toolbar chip.
// One listtrash scan at a time; a call during a scan queues one rerun.
var gTrashCount      = 0;
var gTrashCountBusy  = false;
var gTrashCountAgain = false;

// When the last scan started, and the trailing call RefreshTrashCountSoon
// has queued, if any.
var gTrashCountStarted = 0;
var gTrashCountTimer   = null;

// The least time between two counts a live-watch refresh may cause.
var TRASH_COUNT_MIN_INTERVAL_MS = 60000;

// ====================================================================
// The trash count for a re-list nobody asked for. Every live-watch
// refresh used to recount at once, and under a busy served root (a
// home directory, where something changes every few seconds) that was
// a listtrash back to back for as long as the tab stayed open. At most
// one count a minute now, and always one after the last change, so the
// chip still settles on the right number. Only the server puts files in
// the trash, and the user's own deletes count at once through
// RefreshTrashCount.
export function RefreshTrashCountSoon()
{
  if (!state.canwrite || gTrashCountTimer)
  {
    return;
  }

  let wait = Math.max(0, gTrashCountStarted + TRASH_COUNT_MIN_INTERVAL_MS - Date.now());

  gTrashCountTimer = setTimeout(function()
  {
    gTrashCountTimer = null;
    RefreshTrashCount();
  }, wait);
}

export async function RefreshTrashCount()
{
  if (!state.canwrite)
  {
    return;
  }

  if (gTrashCountBusy)
  {
    gTrashCountAgain = true;
    return;
  }

  gTrashCountBusy    = true;
  gTrashCountStarted = Date.now();

  let n      = 0;
  let failed = false;

  try
  {
    let code = await StreamAPI(
      '/_fileapi/listtrash',
      { stream: 1 },
      {
        onResults: function(rows) { n += rows.length; },
        onError:   function() { failed = true; },
      }
    );

    failed = failed || code !== 0;
  } catch (e)
  {
    failed = true;
  }

  gTrashCountBusy = false;

  if (!failed && n !== gTrashCount)
  {
    gTrashCount = n;
    RenderActionToolbar();
  }

  if (gTrashCountAgain)
  {
    gTrashCountAgain = false;
    RefreshTrashCount();
  }
}
RegisterAction('act.qrcode',         () => ShowQRCode());
RegisterAction('act.newfolder',      () => NewFolder());
RegisterAction('act.search',         () => Search());
RegisterAction('act.deepsearch',     () => DeepSearch());
RegisterAction('act.toggledualpane', () => ToggleDualPane());
RegisterAction('act.nearbyservers',  () => ShowNearbyServers());
RegisterAction('act.taskspanel',     () => ShowTasksPanel());
RegisterAction('act.themepicker',    () => ShowThemePicker());
RegisterAction('act.hotkeys',        () => ShowHotkeys());
RegisterAction('act.delete',         () => DeleteFile());
RegisterAction('act.rename',         () => RenameFile());
RegisterAction('act.move',           () => MoveFile());
RegisterAction('act.copy',           () => CopyFile());
RegisterAction('act.duplicate',      () => DuplicateFile());
RegisterAction('act.compress',       () => CompressFile());
RegisterAction('act.decompress',     () => DeCompressFile());
RegisterAction('act.convert',        () => ConvertFile());
RegisterAction('act.combine',        () => CombineFiles());
RegisterAction('act.send',           () => SendFilesToDevices());
RegisterAction('act.open',           () => OpenFile());
RegisterAction('act.selectnone',     () => SelectNone());

RegisterAction('toolbar.pagemenu',   (e, el) => ShowPageMenu(el));
RegisterAction('act.favoritesmenu',  (e, el) => ShowFavoriteFoldersMenu(e, el));

// ====================================================================
// Server-tasks panel. The task title used to be dug out of the DOM
// inside the attribute itself
// (`RunServerTask(this.closest('.ServerTaskRow').dataset.title)`); the
// same lookup now lives in the handler, where it is readable.
RegisterAction('task.new',    () => EditServerTask(''));
RegisterAction('task.run',    (e, el) => RunServerTask(ServerTaskTitleFor(el)));
RegisterAction('task.edit',   (e, el) => EditServerTask(ServerTaskTitleFor(el)));
RegisterAction('task.log',    (e, el) => ShowServerTaskLog(ServerTaskTitleFor(el)));
RegisterAction('task.delete', (e, el) => DeleteServerTask(ServerTaskTitleFor(el)));

RegisterAction('task.save', (e, el) =>
{
  let edit = el.closest('.ServerTaskEdit');
  SaveServerTask(edit ? edit.dataset.existingtitle : '');
});

// The only non-click, non-error attribute in the app was this one
// checkbox (`onchange=`), which is why the dispatcher grew a `change`
// listener rather than being left click-only.
RegisterAction('task.manualonly', (e, el) => OnManualOnlyToggle(el));

// Row title lookup, shared by the four row actions above.
function ServerTaskTitleFor(el)
{
  let row = el.closest('.ServerTaskRow');
  return row ? row.dataset.title : '';
}

// ====================================================================
// Background-job panel rows. The job id was an interpolated call
// argument; it is a data attribute now. Both functions compare ids
// loosely, so the raw string is fine.
RegisterAction('job.restore', (e, el) => RestoreBackgroundTask(el.dataset.jobid));
RegisterAction('job.dismiss', (e, el) => DismissBackgroundTaskFromPanel(el.dataset.jobid));
