import { AppURL, gModalStack } from './00_globals.js';
import { RegisterActions } from './00a_actions.js';
import { T } from './00b_i18n.js';
import { E, HumanBytes, time } from './03_utils.js';
import { AddHandler, EncodeEntities, HTMLToDOM } from './04_dom.js';
import { API, NetworkErrorMessage } from './05_api.js';
import { CloseModal, CloseThisPopup, OpenModal, Parent, Popup } from './06_popup.js';
import { Toast } from './07_search.js';
import { EditorSaveFileState, EditorLoadFileStates, EditorLoadPrefs, EditorSavePrefs, EditorIsLargeFile, EditorMakeState, EditorSetWrap, EditorSetReadOnly, EditorApplyTheme, DetectLineEndings, NormalizeLineEndings, LineDiff, EditorOutline } from './15b_editorcm.js';
import { EditorOverlayHtml, EditorToolbarHtml, EditorTabsHtml, EditorStatusHtml, EditorPanelHtml, EditorMenuBoxHtml, EditorPaletteHtml, EditorSheetHtml, EditorCheatSheetHtml } from './15c_editorui.js';
import { EditorCommandById, EditorCommandKeymap, EditorCheatSheetRows, EditorInsertText, EditorMenuItems, EditorPaletteItems, EditorSheetItems, EditorToolbarItems } from './15d_editorcmds.js';
import { RenderFiles } from './16_panes.js';
import { state } from './state.js';

// ====================================================================
// The full-screen text editor.
//
// Design A (Chrome) for a desktop or tablet width, design D (Touch) for
// a phone, in one overlay: a menu bar, a toolbar, a tab strip and a
// status bar, plus a selection toolbar and an accessory key row that
// CSS shows only on a coarse pointer. Which one you get is a media
// query, not a branch — so rotating a tablet or attaching a keyboard
// never rebuilds anything, and there is one code path to keep correct
// rather than two.
//
// Four things changed from the version this replaces, and each was a
// real defect rather than a preference:
//
//   * Colours come from the theme tokens. The old overlay hardcoded
//     #1a1a2e / #0d0d1a, so on every one of the light themes the editor
//     was a black rectangle.
//   * Wrap, read-only and the syntax style are Compartments, so they
//     reconfigure in place. The viewer next door rebuilds its whole view
//     to toggle wrap, which throws away the undo history and the cursor.
//   * Saves are conditional. `savefile` now takes an optional
//     `expected_mtime`, so a buffer that went stale while it was open
//     cannot silently overwrite someone else's edit.
//   * It has tabs, so "several files open" is a state the editor can be
//     in rather than something the user works around.
//
// The command surface is not written here. 15d_editorcmds.js owns the
// table, 15c_editorui.js owns the markup, 15b_editorcm.js owns
// CodeMirror and the pure text logic; this file owns the session — what
// is open, what is dirty, and what a command does to it.

// ====================================================================
// The open session, or null. One editor at a time: the overlay is
// full-screen, so a second one would be invisible rather than parallel.
var gEditor = null;

// Set while a close the user has already confirmed is running, so the
// modal stack's close guard lets it through. The guard exists to make
// Escape ask about unsaved work; without this flag it would also refuse
// the "Discard changes" button that answered the question.
var gEditorForceClose = false;

// How long the change list waits after a keystroke before it re-diffs.
// Long enough that typing a sentence is one diff, short enough that
// stopping to read the panel does not feel like lag.
var EDITOR_DIFF_MS = 250;

// ====================================================================
/// Opens the editor on a file. `explicitpath` comes from the viewer's
/// Edit button; without it the path is read from the row the context
/// menu was invoked over, matching CopyFilePath and friends.
export async function EditFile(explicitpath)
{
  let target = EditorResolveTarget(explicitpath);

  if (!target)
  {
    Toast(T('No file selected'), 2000, 'error');
    return;
  }

  // Already open on this file: just show it.
  if (gEditor)
  {
    let existing = EditorBufferIndex(gEditor, target.path);

    if (existing >= 0)
    {
      EditorSwitchTab(existing);
      return;
    }

    await EditorAddTab(target.path, target.name);
    return;
  }

  await EditorOpen(target.path, target.name);
}

// ====================================================================
function EditorResolveTarget(explicitpath)
{
  if (explicitpath)
  {
    return { path: explicitpath, name: explicitpath.slice(explicitpath.lastIndexOf('/') + 1) };
  }

  let row    = Parent(state.currentelement, '.FileEntry');
  let nameEl = row ? row.querySelector('.FileName') : null;

  if (!nameEl)
  {
    return null;
  }

  let filename = nameEl.textContent;
  let filePath = state.currentpath === '/' ? '/' + filename : state.currentpath + '/' + filename;

  return { path: filePath, name: filename };
}

// ====================================================================
function EditorBufferIndex(ed, path)
{
  for (let i = 0; i < ed.buffers.length; i++)
  {
    if (ed.buffers[i].path === path) { return i; }
  }

  return -1;
}

// ====================================================================
function EditorActive()
{
  return gEditor ? gEditor.buffers[gEditor.active] : null;
}

// ====================================================================
// The URL for a file, one encoded segment at a time so a '/' stays a
// path separator and a space does not.
function EditorFileURL(path)
{
  return AppURL(path.split('/').map(s => encodeURIComponent(s)).join('/'));
}

// ====================================================================
// The file's size and last-modified time, without its body.
//
// A HEAD rather than a GET: the size decides whether the file can be
// opened at all, and reading 200 MB to discover that it is 200 MB is
// the freeze this check exists to prevent.
async function EditorStatFile(path)
{
  let response;

  try
  {
    response = await fetch(EditorFileURL(path), {
      method: 'HEAD', cache: 'no-store', credentials: 'same-origin'
    });
  }
  catch (err)
  {
    return { error: NetworkErrorMessage(err) };
  }

  if (!response.ok)
  {
    return { error: 'HTTP ' + response.status };
  }

  let size = parseInt(response.headers.get('Content-Length') || '0', 10);
  let modified = response.headers.get('Last-Modified') || '';
  let mtime = modified ? Math.floor(Date.parse(modified) / 1000) : 0;

  return {
    size: isFinite(size) ? size : 0,
    mtime: isFinite(mtime) ? mtime : 0,
  };
}

// ====================================================================
async function EditorReadFile(path)
{
  let response;

  try
  {
    response = await fetch(EditorFileURL(path), { cache: 'no-store', credentials: 'same-origin' });
  }
  catch (err)
  {
    return { error: NetworkErrorMessage(err) };
  }

  if (!response.ok)
  {
    return { error: 'HTTP ' + response.status };
  }

  try
  {
    return { content: await response.text() };
  }
  catch (err)
  {
    return { error: NetworkErrorMessage(err) };
  }
}

// ====================================================================
// Opens a file in a fresh overlay.
async function EditorOpen(path, name)
{
  let stat = await EditorStatFile(path);

  if (stat.error)
  {
    Toast(T('Could not read file') + ': ' + stat.error, 5000, 'error');
    return;
  }

  if (EditorIsLargeFile(stat.size))
  {
    ConfirmLargeFile(path, name, stat.size);
    return;
  }

  let read = await EditorReadFile(path);

  if (read.error)
  {
    Toast(T('Could not read file') + ': ' + read.error, 5000, 'error');
    return;
  }

  // Fetched after the body so the two are not competing, and before any
  // markup is planted so a failure leaves nothing half-built on screen.
  try
  {
    await LoadCodeMirror();
  }
  catch (err)
  {
    Toast(T('Could not load the editor') + ': ' + err.message, 5000, 'error');
    return;
  }

  EditorBuildOverlay();
  EditorMountBuffer(path, name, read.content, stat.size, stat.mtime, false);
  EditorUpdateChrome();
}

// ====================================================================
// Above the size limit, opening the file into an EditorView would
// freeze the tab — CodeMirror parses and lays out the whole document.
// Rather than refuse, offer the two things that actually work: the
// read-only viewer (which reads the tail, and follows), or an explicit
// "load it anyway" for the user who knows what they are asking for.
function ConfirmLargeFile(path, name, bytes)
{
  let mb = Math.round(bytes / (1024 * 1024));

  let popupclass = Popup(
    `<div class="Pad50 Raised" style="border: 0.1em outset #aaa; width: max-content; min-width: 24em;">
      <div>
        <p>${T('This file is')} ${mb} MB. ${T('Opening it in the editor may freeze the tab.')}</p>
      </div>
      <div class="Pad50">
        <div class="ButtonBar">
          <a class="Color3 LargeFileViewerButton" style="width: 16em;">${T('Open in the viewer')}</a>
          <a class="LargeFileAnywayButton" style="width: 16em;">${T('Load it anyway')}</a>
        </div>
      </div>
    </div>`,
    { closeonmouseout: 0, width: 'auto' }
  );

  AddHandler('.LargeFileViewerButton', 'click', function()
  {
    CloseThisPopup(popupclass);
    EditorOpenInViewer(path, name);
  });

  AddHandler('.LargeFileAnywayButton', 'click', async function()
  {
    CloseThisPopup(popupclass);

    let read = await EditorReadFile(path);

    if (read.error)
    {
      Toast(T('Could not read file') + ': ' + read.error, 5000, 'error');
      return;
    }

    try
    {
      await LoadCodeMirror();
    }
    catch (err)
    {
      Toast(T('Could not load the editor') + ': ' + err.message, 5000, 'error');
      return;
    }

    EditorBuildOverlay();
    EditorMountBuffer(path, name, read.content, bytes, 0, false);
    EditorUpdateChrome();
  });
}

// ====================================================================
// Opens another file as a tab in the open editor.
async function EditorAddTab(path, name)
{
  let stat = await EditorStatFile(path);

  if (stat.error)
  {
    Toast(T('Could not read file') + ': ' + stat.error, 5000, 'error');
    return;
  }

  if (EditorIsLargeFile(stat.size))
  {
    Toast(T('This file is too large to edit here') + ' — ' + T('open it in the viewer'), 5000, 'error');
    return;
  }

  let read = await EditorReadFile(path);

  if (read.error)
  {
    Toast(T('Could not read file') + ': ' + read.error, 5000, 'error');
    return;
  }

  EditorMountBuffer(path, name, read.content, stat.size, stat.mtime, false);
  EditorUpdateChrome();
}

// ====================================================================
// Builds the overlay shell once, and the CodeMirror view inside it.
function EditorBuildOverlay()
{
  let overlay = HTMLToDOM(EditorOverlayHtml());

  document.body.appendChild(overlay);
  document.body.classList.add('EditFileOpen');

  // Register as a modal AFTER the append (an OpenModal caller must append
  // first). OpenModal keeps Tab inside the overlay and returns focus to the
  // row that opened it.
  //
  // The third argument is the close GUARD, and it is what keeps the dirty
  // check reachable. Once the editor is on `gModalStack`, Escape reaches
  // `CloseModal` through `CloseTopModal` (99_main.js) — which does NOT
  // pass through EditorClose and would remove the overlay
  // unconditionally, silently discarding unsaved work. The
  // guard refuses the close and raises the same confirmation EditorClose
  // does, so Escape now gets the dirty check AND the focus trap.
  OpenModal(
    overlay,
    EditorAfterClose,
    function()
    {
      if (gEditorForceClose || !EditorIsDirty())
      {
        return true;
      }

      ConfirmDiscardEdits(overlay);
      return false;
    }
  );

  gEditor = {
    buffers:  [],
    active:   0,
    prefs:    EditorLoadPrefs(),
    files:    EditorLoadFileStates(),
    zen:      false,
    difftimer: null,
    savetimer: null,
    view:     null,
    menu:     '',
  };

  let ctx = EditorCtx();

  gEditor.ctx = ctx;

  // The view is created against the first buffer, in EditorMountBuffer.
  E('[data-toolbarslot]').innerHTML = EditorToolbarHtml(EditorToolbarItems(ctx));
  E('[data-status]').innerHTML = EditorStatusHtml();

  EditorApplyPrefs();
  EditorBindKeys();
  EditorBindUnload();
  EditorBindThemeWatch();
  EditorInstallStateHooks();

  // The overlay is removed by EditorClose, but a page-level teardown
  // (a modal cleanup, a test harness) can take it away first. Watching
  // for that is what keeps the document-level listeners from outliving
  // the overlay they belong to.
  gEditor.observer = new MutationObserver(function()
  {
    if (!E('#EditFileTextarea') && gEditor)
    {
      EditorTeardownListeners();
    }
  });
  gEditor.observer.observe(document.body, { childList: true, subtree: false });
}

// ====================================================================
// The syntax colours are built from the theme tokens, so a theme change
// has to rebuild the highlight style. Watching the attribute is how the
// editor follows the theme picker without either module knowing about
// the other — every other surface in the app just repaints, and this is
// the one that cannot, because CodeMirror's colours are generated class
// names rather than CSS it inherits.
function EditorBindThemeWatch()
{
  if (!gEditor)
  {
    return;
  }

  gEditor.ontheme = function()
  {
    if (gEditor && gEditor.view)
    {
      EditorApplyTheme(gEditor.view);
    }
  };

  gEditor.themewatch = new MutationObserver(gEditor.ontheme);
  gEditor.themewatch.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-theme'],
  });
}

// ====================================================================
// Adds a buffer to the session and makes it the visible one.
function EditorMountBuffer(path, name, content, size, mtime, readonly)
{
  // Whatever is on the view belongs to the buffer being switched away
  // from, and EditorState is immutable — so without this, opening a
  // second file discards the first one's edits (and its undo history).
  if (gEditor.view)
  {
    EditorSyncActiveState();
  }

  let dot = name.lastIndexOf('.');
  let ext = dot > 0 ? name.substring(dot + 1).toLowerCase() : '';
  let ctx = gEditor.ctx;

  let buf = {
    path:      path,
    name:      name,
    ext:       ext,
    saved:     content,
    readonly:  !!readonly,
    size:      size,
    mtime:     mtime,
    savedat:   0,
    eol:       DetectLineEndings(content),
    changes:   [],
    outline:   [],
    state:     EditorMakeState({
      doc:      content,
      ext:      ext,
      wrap:     gEditor.prefs.wrap,
      readonly: readonly || gEditor.prefs.readonly,
      extra:    EditorViewExtras(ctx),
    }),
  };

  gEditor.buffers.push(buf);
  gEditor.active = gEditor.buffers.length - 1;

  if (!gEditor.view)
  {
    gEditor.view = new PFCodeMirror.EditorView({
      state:  buf.state,
      parent: E('#EditFileTextarea'),
    });
  }
  else
  {
    gEditor.view.setState(buf.state);
  }

  EditorRestoreViewState(buf);
  gEditor.view.focus();
  EditorScheduleDiff();
}

// ====================================================================
// The extensions that need the session: the app's keymap, and a
// listener that keeps the chrome in step with the document.
function EditorViewExtras(ctx)
{
  return [
    EditorCommandKeymap(ctx),
    PFCodeMirror.EditorView.updateListener.of(EditorOnUpdate),
  ];
}

// ====================================================================
function EditorOnUpdate(update)
{
  if (!gEditor || !EditorActive())
  {
    return;
  }

  if (update.docChanged)
  {
    EditorScheduleDiff();
    EditorUpdateTabs();
    EditorUpdateStatus();
  }

  if (update.selectionSet || update.docChanged)
  {
    EditorUpdateStatus();
    EditorUpdateSelectionBar();
  }

  // A viewport change is the only reliable signal that the user scrolled,
  // and the scroll offset is part of what is remembered per file.
  if (update.viewportChanged)
  {
    EditorRememberViewState();
  }
}

// ====================================================================
// Design D's selection toolbar appears only when there IS a selection.
//
// The element is always in the DOM and CSS decides whether a coarse
// pointer may see it at all; this only toggles the second condition, so
// a desktop never has to lay it out. The `[hidden]` attribute rather
// than a class because that is what the markup ships with, and a rule
// that has to out-specify `[hidden]` is a rule that will eventually
// lose.
function EditorUpdateSelectionBar()
{
  let bar = E('[data-selbar]');

  if (!bar || !gEditor || !gEditor.view)
  {
    return;
  }

  bar.hidden = gEditor.view.state.selection.main.empty;
}

// ====================================================================
function EditorRememberViewState()
{
  let buf = EditorActive();

  if (!buf || !gEditor.view)
  {
    return;
  }

  let head = gEditor.view.state.selection.main.head;
  let line = gEditor.view.state.doc.lineAt(head).number;

  gEditor.files[buf.path] = {
    line:  line,
    top:   gEditor.view.scrollDOM ? gEditor.view.scrollDOM.scrollTop : 0,
    at:    Math.floor(time()),
  };

  EditorSaveFileState(buf.path, gEditor.files[buf.path]);
}

// ====================================================================
function EditorRestoreViewState(buf)
{
  let rec = gEditor.files[buf.path];

  if (!rec || !rec.line || !gEditor.view)
  {
    return;
  }

  let line = Math.min(rec.line, gEditor.view.state.doc.lines);
  let pos  = gEditor.view.state.doc.line(line).from;

  gEditor.view.dispatch({ selection: { anchor: pos } });

  if (rec.top && gEditor.view.scrollDOM)
  {
    gEditor.view.scrollDOM.scrollTop = rec.top;
  }
}

// ====================================================================
// The change list and the outline are both O(document) and both run on
// a keystroke, so they are debounced together.
function EditorScheduleDiff()
{
  if (gEditor.difftimer)
  {
    clearTimeout(gEditor.difftimer);
  }

  gEditor.difftimer = setTimeout(function()
  {
    if (gEditor)
    {
      EditorRecomputeDiff();
    }
  }, EDITOR_DIFF_MS);
}

// ====================================================================
function EditorRecomputeDiff()
{
  let buf = EditorActive();

  if (!buf || !gEditor.view)
  {
    return;
  }

  let live = gEditor.view.state.doc.toString();

  buf.changes = LineDiff(buf.saved, live);
  buf.outline = EditorOutline(live, buf.ext);

  EditorUpdateStatus();
  EditorUpdatePanel();
}

// ====================================================================
// Whether the visible buffer differs from what is on disk.
function EditorIsDirty()
{
  let buf = EditorActive();

  if (!buf || !gEditor.view)
  {
    return false;
  }

  return gEditor.view.state.doc.toString() !== buf.saved;
}

// ====================================================================
// The context every command is handed. This is the entire surface a
// command knows about the editor — which is what keeps 15d testable
// without a DOM.
function EditorCtx()
{
  return {
    view:            () => (gEditor ? gEditor.view : null),
    prefs:           () => gEditor.prefs,
    isReadOnly:      () => { let b = EditorActive(); return !!((b && b.readonly) || gEditor.prefs.readonly); },
    isDirty:         EditorIsDirty,
    save:            EditorSave,
    revert:          EditorRevert,
    download:        EditorDownload,
    checkDisk:       EditorCheckDisk,
    close:           () => EditorClose(null),
    setWrap:         EditorSetWrapPref,
    setFontSize:     EditorSetFontSize,
    setFontFamily:   EditorSetFontFamily,
    setPanel:        EditorSetPanel,
    setReadOnly:     EditorSetReadOnlyPref,
    setLineEndings:  EditorSetLineEndings,
    goToLine:        EditorGoToLine,
    showCheatSheet:  EditorShowCheatSheet,
    openViewer:      EditorOpenViewerForActive,
    toggleZen:       EditorToggleZen,
  };
}

// ====================================================================
// Preferences --------------------------------------------------------

function EditorApplyPrefs()
{
  let root = E('.EditorOverlay');

  if (!root)
  {
    return;
  }

  // Font size and family go in as custom properties rather than as a
  // style on the CodeMirror content element. The view renders into a
  // generated DOM it owns, so anything that has to reach inside it is a
  // property the CSS passes down — and a property is also what the
  // gutter, the search panel and the tooltips inherit, so one write
  // sizes the whole editor rather than just the text.
  let stacks = {
    mono:  'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
    sans:  'var(--font-stack)',
    serif: 'Georgia, Cambria, "Times New Roman", serif',
  };

  root.style.setProperty('--ed-fs', gEditor.prefs.fontsize + 'px');
  root.style.setProperty('--ed-ff', stacks[gEditor.prefs.fontfamily] || stacks.mono);
  root.setAttribute('data-fontfamily', gEditor.prefs.fontfamily);

  E('[data-panel]').hidden = !gEditor.prefs.panel;
  root.classList.toggle('EditorZen', gEditor.zen);
}

// ====================================================================
function EditorSetFontSize(px)
{
  gEditor.prefs.fontsize = Math.max(9, Math.min(32, Math.round(px)));
  EditorApplyPrefs();
  EditorSavePrefs(gEditor.prefs);
  EditorUpdateStatus();
}

// ====================================================================
function EditorSetFontFamily(which)
{
  gEditor.prefs.fontfamily = which;
  EditorApplyPrefs();
  EditorSavePrefs(gEditor.prefs);
}

// ====================================================================
// Wrap and read-only are Compartments on the LIVE view, reconfigured in
// place.
//
// The alternative — rebuilding each buffer's EditorState from its text —
// is what the viewer next door does, and it silently discards the undo
// history and the cursor: the state object IS the history. Reconfiguring
// keeps both, and since every buffer's state is built with the same
// Compartment instances, re-applying the preference on tab switch is all
// it takes to keep the other tabs in step.
function EditorApplyCompartments()
{
  if (!gEditor || !gEditor.view)
  {
    return;
  }

  let buf = EditorActive();

  EditorSetWrap(gEditor.view, !!gEditor.prefs.wrap);
  EditorSetReadOnly(gEditor.view, !!((buf && buf.readonly) || gEditor.prefs.readonly));
}

// ====================================================================
function EditorSetWrapPref(on)
{
  gEditor.prefs.wrap = on ? 1 : 0;

  EditorSetWrap(gEditor.view, !!on);
  EditorSavePrefs(gEditor.prefs);
  EditorUpdateStatus();
}

// ====================================================================
function EditorSetReadOnlyPref(on)
{
  let buf = EditorActive();

  if (!buf) { return; }

  gEditor.prefs.readonly = on ? 1 : 0;

  // The visible buffer only: this is a per-session mode, and silently
  // making every other tab read-only as well would be a surprise the
  // tab strip cannot show.
  buf.readonly = !!on;

  EditorSetReadOnly(gEditor.view, on);
  EditorUpdateChrome();
  EditorSavePrefs(gEditor.prefs);
}

// ====================================================================
function EditorSetPanel(on)
{
  gEditor.prefs.panel = on ? 1 : 0;

  E('[data-panel]').hidden = !on;
  EditorSavePrefs(gEditor.prefs);

  if (on)
  {
    EditorRecomputeDiff();
  }
}

// ====================================================================
function EditorToggleZen()
{
  gEditor.zen = !gEditor.zen;
  EditorApplyPrefs();
}

// ====================================================================
// Line endings -------------------------------------------------------

function EditorSetLineEndings(eol)
{
  let buf = EditorActive();
  let view = gEditor.view;

  if (!buf || !view || EditorIsReadOnly())
  {
    return;
  }

  let doc  = view.state.doc.toString();
  let next = NormalizeLineEndings(doc, eol);

  if (next === doc)
  {
    Toast(T('Already') + ' ' + eol.toUpperCase(), 2000, 'info');
    return;
  }

  view.dispatch({ changes: { from: 0, to: doc.length, insert: next } });
  buf.eol = eol;

  EditorUpdateStatus();
  Toast(T('Line endings') + ': ' + eol.toUpperCase(), 2000, 'success');
}

// ====================================================================
function EditorIsReadOnly()
{
  let buf = EditorActive();

  return !!((buf && buf.readonly) || gEditor.prefs.readonly);
}

// ====================================================================
// Saving -------------------------------------------------------------

// `closeAfter` is the Save-and-close command. Plain Save deliberately
// keeps the editor open: the previous behaviour closed on every save, so
// a config you were iterating on had to be reopened each time.
async function EditorSave(closeAfter)
{
  let buf = EditorActive();

  if (!buf || !gEditor) { return; }

  if (EditorIsReadOnly())
  {
    Toast(T('This buffer is read-only'), 3000, 'error');
    return;
  }

  let content = gEditor.view.state.doc.toString();
  let payload = { path: buf.path, content: content };

  // The precondition. Absent when the server sent no Last-Modified, in
  // which case the write is unconditional — the same as before — rather
  // than refused over a header the server chose not to send.
  if (buf.mtime)
  {
    payload.expected_mtime = buf.mtime;
  }

  let resp = await API('/_fileapi/savefile', payload);

  // `API()` has already toasted the server's own message and returned
  // the `0` failure sentinel, so a second toast here could only be less
  // informative. The one case that needs more than a toast is a refused
  // precondition, which is a question rather than an error.
  if (!resp)
  {
    if (state.gLastErrorCode === 'file-changed')
    {
      EditorShowConflict(buf);
    }
    return;
  }

  // Success is the ABSENCE of failure, not a field to test — every
  // buffered route answers a successful mutation with `{}`. The two
  // fields the route now adds are read when present and ignored when
  // not, so an older server is not a failure.
  buf.saved   = content;
  buf.savedat = Math.floor(time());
  buf.size    = (resp && resp.size) || content.length;
  buf.mtime   = (resp && resp.mtime) ? resp.mtime : 0;
  buf.changes = [];

  EditorUpdateStatus();
  EditorUpdatePanel();
  EditorUpdateTabs();
  Toast(T('Saved'), 2000, 'success');
  RenderFiles();

  if (closeAfter)
  {
    EditorClose(null, true);
  }
}

// ====================================================================
// A refused precondition: the file changed on disk while this buffer
// was open. Three answers, and the one that loses data is not the
// default.
function EditorShowConflict(buf)
{
  let popupclass = Popup(
    `<div class="Pad50 Raised" style="border: 0.1em outset #aaa; width: max-content; min-width: 26em;">
      <div>
        <p><b>${T('This file changed on disk since you opened it.')}</b></p>
        <p>${T('Saving now would overwrite that change.')}</p>
      </div>
      <div class="Pad50">
        <div class="ButtonBar">
          <a class="Color3 ConflictReloadButton" style="width: 16em;">${T('Reload from disk')}</a>
          <button type="button" class="ConflictKeepButton" style="width: 16em;">${T('Keep editing')}</button>
        </div>
        <div class="ButtonBar">
          <button type="button" class="ConflictOverwriteButton">${T('Overwrite the file anyway')}</button>
        </div>
      </div>
    </div>`,
    { closeonmouseout: 0, width: 'auto' }
  );

  AddHandler('.ConflictReloadButton', 'click', async function()
  {
    CloseThisPopup(popupclass);

    let stat = await EditorStatFile(buf.path);
    let read = await EditorReadFile(buf.path);

    if (read.error)
    {
      Toast(T('Could not read file') + ': ' + read.error, 5000, 'error');
      return;
    }

    buf.saved   = read.content;
    buf.mtime   = stat.error ? 0 : stat.mtime;
    buf.size    = stat.error ? read.content.length : stat.size;
    buf.changes = [];

    let line = 1;

    buf.state = EditorMakeState({
      doc:      read.content,
      ext:      buf.ext,
      wrap:     gEditor.prefs.wrap,
      readonly: buf.readonly || gEditor.prefs.readonly,
      extra:    EditorViewExtras(gEditor.ctx),
    });

    gEditor.view.setState(buf.state);
    gEditor.view.dispatch({ selection: { anchor: gEditor.view.state.doc.line(line).from } });

    EditorUpdateStatus();
    EditorUpdatePanel();
    EditorUpdateTabs();
    Toast(T('Reloaded from disk'), 2000, 'success');
  });

  AddHandler('.ConflictKeepButton', 'click', function()
  {
    CloseThisPopup(popupclass);
  });

  AddHandler('.ConflictOverwriteButton', 'click', async function()
  {
    CloseThisPopup(popupclass);

    // The explicit override. The precondition is dropped for this one
    // write only — the mtime the server answers with becomes the next
    // one, so the guard is back in force immediately afterwards.
    let content = gEditor.view.state.doc.toString();
    let resp = await API('/_fileapi/savefile', { path: buf.path, content: content });

    if (!resp) { return; }

    buf.saved   = content;
    buf.savedat = Math.floor(time());
    buf.size    = (resp && resp.size) || content.length;
    buf.mtime   = (resp && resp.mtime) ? resp.mtime : 0;
    buf.changes = [];

    EditorUpdateStatus();
    EditorUpdatePanel();
    Toast(T('Saved'), 2000, 'success');
    RenderFiles();
  });
}

// ====================================================================
// Asks whether the file changed on disk, without writing anything.
// This is the panel's "Check disk" button, and it is the question the
// editor has to be able to answer before a save rather than after.
async function EditorCheckDisk(verbose)
{
  let buf = EditorActive();

  if (!buf)
  {
    return;
  }

  let stat = await EditorStatFile(buf.path);
  let note = E('[data-slot="disk"]');

  if (stat.error)
  {
    if (note) { note.textContent = T('Could not check') + ': ' + stat.error; }
    return;
  }

  let stale = buf.mtime && stat.mtime && stat.mtime !== buf.mtime;

  if (note)
  {
    note.textContent = stale
      ? T('changed on disk')
      : T('disk: unchanged');
    note.classList.toggle('Warn', !!stale);
  }

  if (verbose)
  {
    Toast(stale ? T('The file changed on disk') : T('The file on disk is unchanged'),
      stale ? 5000 : 2000, stale ? 'error' : 'success');
  }
}

// ====================================================================
// Throws away the local edits and reloads from the server.
async function EditorRevert()
{
  let buf = EditorActive();

  if (!buf) { return; }

  if (!EditorIsDirty())
  {
    Toast(T('No changes to revert'), 2000, 'info');
    return;
  }

  let read = await EditorReadFile(buf.path);

  if (read.error)
  {
    Toast(T('Could not read file') + ': ' + read.error, 5000, 'error');
    return;
  }

  buf.state = EditorMakeState({
    doc:      read.content,
    ext:      buf.ext,
    wrap:     gEditor.prefs.wrap,
    readonly: buf.readonly || gEditor.prefs.readonly,
    extra:    EditorViewExtras(gEditor.ctx),
  });

  gEditor.view.setState(buf.state);
  buf.saved   = read.content;
  buf.changes = [];

  EditorUpdateStatus();
  EditorUpdatePanel();
  EditorUpdateTabs();
  Toast(T('Reverted to the saved version'), 2000, 'success');
}

// ====================================================================
// A local copy, without leaving the editor. The `isattachment` query
// parameter is the same one the context menu's Download uses.
function EditorDownload()
{
  let buf = EditorActive();

  if (!buf) { return; }

  let a = document.createElement('a');

  a.href = EditorFileURL(buf.path) + '?isattachment';
  a.download = buf.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

// ====================================================================
function EditorOpenViewerForActive()
{
  let buf = EditorActive();

  if (!buf) { return; }

  let path = buf.path;
  let name = buf.name;

  EditorClose(null, true);
  EditorOpenInViewer(path, name);
}

// ====================================================================
// 15a_codeviewer.js owns the viewer, and it imports LoadCodeMirror from
// this file — so importing its opener here would be a cycle. Reaching it
// through `pf` is the same escape hatch the codebase uses for every
// other upward call, and it resolves at click time, long after both
// modules have evaluated.
function EditorOpenInViewer(path, name)
{
  let open = window.pf && window.pf.OpenViewer;

  if (typeof open !== 'function')
  {
    Toast(T('The viewer is not available'), 3000, 'error');
    return;
  }

  open(path, name);
}

// ====================================================================
// Closing ------------------------------------------------------------

// `force` skips the dirty check, for the dialog's own "Discard changes"
// button and for a completed save.
function EditorClose(el, force)
{
  if (!force && EditorIsDirty())
  {
    ConfirmDiscardEdits(el);
    return;
  }

  // Scoped to `.EditorOverlay` rather than the `.FullScreen` the old
  // code used. `E()` returns the FIRST match, and `.FullScreen` is a
  // class the slideshow and several other overlays also wear — so a
  // close while one of those was open removed the wrong element and
  // left the editor on screen.
  let fs = el ? el.closest('.EditorOverlay') : E('.EditorOverlay');

  if (!fs)
  {
    return;
  }

  // The guard on the modal stack would otherwise refuse the very close
  // the user just confirmed.
  gEditorForceClose = true;

  let registered = gModalStack.some(function(entry) { return entry.element === fs; });

  try
  {
    CloseModal(fs);
  }
  finally
  {
    gEditorForceClose = false;
  }

  // CloseModal runs the teardown through the modal's own onClose. An
  // overlay something else already unregistered (ExitFullScreen, or the
  // MutationObserver below) still needs it.
  if (!registered)
  {
    EditorAfterClose();
  }
}

// ====================================================================
// Everything that has to happen exactly once when the overlay goes away,
// however it went away — the Discard button, the ✕, Escape, or
// ExitFullScreen. It lives on the modal's `onClose` so the Escape path
// (CloseTopModal -> CloseModal) runs it too; that path never reaches
// EditorClose.
function EditorAfterClose()
{
  document.body.classList.remove('EditFileOpen');

  EditorRememberViewState();
  EditorTeardownListeners();

  if (gEditor && gEditor.view)
  {
    gEditor.view.destroy();
  }

  gEditor = null;

  delete state.EditFileSave;
  delete state.EditFileClose;
}

// ====================================================================
// Everything that has to be undone when the overlay goes away, in one
// place — a listener that outlives its overlay is a click that fires
// into a null session.
function EditorTeardownListeners()
{
  if (!gEditor)
  {
    return;
  }

  if (gEditor.onkey)
  {
    document.removeEventListener('keydown', gEditor.onkey, true);
    gEditor.onkey = null;
  }

  if (gEditor.onunload)
  {
    window.removeEventListener('beforeunload', gEditor.onunload);
    gEditor.onunload = null;
  }

  if (gEditor.difftimer)
  {
    clearTimeout(gEditor.difftimer);
    gEditor.difftimer = null;
  }

  if (gEditor.observer)
  {
    gEditor.observer.disconnect();
    gEditor.observer = null;
  }

  if (gEditor.themewatch)
  {
    gEditor.themewatch.disconnect();
    gEditor.themewatch = null;
  }
}

// ====================================================================
// In-app confirmation for closing with unsaved changes. Same shape as
// ConfirmPermanentDelete in 10_fileops.js: a two-button Popup(), not
// window.confirm(), so it matches the rest of the app's modal styling
// and cannot be suppressed by a browser's "prevent dialogs" setting.
function ConfirmDiscardEdits(el)
{
  let popupclass = Popup(
    `<div class="Pad50 Raised" style="border: 0.1em outset #aaa; width: max-content; min-width: 20em;">
      <div>
        <p>${T('You have unsaved changes.')}</p>
      </div>
      <div class="Pad50">
        <div class="ButtonBar">
          <a class="Color1 DiscardEditsButton" style="width: 16em;">
            ${T('Discard changes')}
          </a>
          <button type="button" data-action="popup.close" style="width: 16em;">
            ${T('Keep editing')}
          </button>
        </div>
      </div>
    </div>`,
    { closeonmouseout: 0, width: 'auto' }
  );

  AddHandler(
    '.DiscardEditsButton',
    'click',
    function()
    {
      CloseThisPopup(popupclass);
      EditorClose(el, true);
    }
  );
}

// ====================================================================
// Tabs ---------------------------------------------------------------

function EditorSwitchTab(index)
{
  if (!gEditor || index < 0 || index >= gEditor.buffers.length || index === gEditor.active)
  {
    return;
  }

  EditorRememberViewState();
  EditorSyncActiveState();
  gEditor.active = index;

  gEditor.view.setState(EditorActive().state);
  EditorApplyCompartments();
  EditorRestoreViewState(EditorActive());
  gEditor.view.focus();

  EditorUpdateChrome();
}

// ====================================================================
// Writes the view's CURRENT state back into the buffer record.
//
// EditorState is immutable: every dispatch produces a new state object
// on the view, so `buf.state` still points at the state the tab was
// OPENED with. Without this, switching away and back restores the file
// as it was when opened — the edit is gone, and so is the undo history
// that could have recovered it. `setState` is what makes tabs cheap;
// this is the other half of that trade.
function EditorSyncActiveState()
{
  let buf = EditorActive();

  if (buf && gEditor && gEditor.view)
  {
    buf.state = gEditor.view.state;
  }
}

// ====================================================================
function EditorCloseTab(index)
{
  if (!gEditor || index < 0 || index >= gEditor.buffers.length)
  {
    return;
  }

  let buf = gEditor.buffers[index];
  let live = index === gEditor.active ? gEditor.view.state.doc.toString() : null;

  // The dirty check is per tab, because "unsaved changes" is a property
  // of the buffer rather than of the editor.
  if (live !== null && live !== buf.saved)
  {
    EditorConfirmCloseTab(index);
    return;
  }

  EditorDropTab(index);
}

// ====================================================================
function EditorConfirmCloseTab(index)
{
  let name = gEditor.buffers[index].name;

  let popupclass = Popup(
    `<div class="Pad50 Raised" style="border: 0.1em outset #aaa; width: max-content; min-width: 20em;">
      <div><p>${T('You have unsaved changes.')} <b>${EncodeEntities(name)}</b></p></div>
      <div class="Pad50">
        <div class="ButtonBar">
          <a class="Color1 DiscardTabButton" style="width: 16em;">${T('Discard changes')}</a>
          <button type="button" data-action="popup.close" style="width: 16em;">${T('Keep editing')}</button>
        </div>
      </div>
    </div>`,
    { closeonmouseout: 0, width: 'auto' }
  );

  AddHandler('.DiscardTabButton', 'click', function()
  {
    CloseThisPopup(popupclass);
    EditorDropTab(index);
  });
}

// ====================================================================
function EditorDropTab(index)
{
  // The tab being removed may be the visible one, and its live state is
  // on the view rather than in its record — the same reason
  // EditorSyncActiveState exists. Not needed for the dirty check below
  // (which reads the view directly), but it keeps the record honest for
  // anything that inspects it afterwards.
  if (index === gEditor.active)
  {
    EditorSyncActiveState();
  }

  gEditor.buffers.splice(index, 1);

  if (!gEditor.buffers.length)
  {
    EditorClose(null, true);
    return;
  }

  if (gEditor.active >= gEditor.buffers.length)
  {
    gEditor.active = gEditor.buffers.length - 1;
  }
  else if (index < gEditor.active)
  {
    gEditor.active--;
  }

  gEditor.view.setState(EditorActive().state);
  EditorUpdateChrome();
}

// ====================================================================
// Chrome -------------------------------------------------------------

function EditorUpdateChrome()
{
  EditorUpdateTabs();
  EditorUpdateStatus();
  EditorUpdateSelectionBar();
  EditorUpdatePanel();

  // Drives the status bar's read-only stripe. Set here rather than in
  // EditorSetReadOnlyPref so the panel's toggle, the menu's and a tab
  // switch all reach it through one path.
  let root = E('.EditorOverlay');

  if (root)
  {
    root.setAttribute('data-readonly', EditorIsReadOnly() ? '1' : '0');
  }
}

// ====================================================================
function EditorUpdateTabs()
{
  let el = E('[data-tabs]');

  if (!el || !gEditor)
  {
    return;
  }

  let tabs = gEditor.buffers.map(function(buf, i)
  {
    let live = i === gEditor.active && gEditor.view
      ? gEditor.view.state.doc.toString()
      : null;

    return {
      name:  buf.name,
      dirty: live !== null ? live !== buf.saved : false,
    };
  });

  el.innerHTML = EditorTabsHtml(tabs, gEditor.active);
  el.hidden = gEditor.buffers.length < 2;
}

// ====================================================================
function EditorUpdateStatus()
{
  let buf = EditorActive();

  if (!buf || !gEditor.view)
  {
    return;
  }

  let view = gEditor.view;
  let head = view.state.selection.main.head;
  let line = view.state.doc.lineAt(head);
  let text = view.state.doc.toString();

  EditorSetSlot('pos', T('Ln') + ' ' + line.number + ', ' + T('Col') + ' ' + (head - line.from + 1));
  EditorSetSlot('counts', view.state.doc.lines + ' ' + T('lines') + ' · ' + HumanBytes(text.length));
  EditorSetSlot('indent', T('Spaces') + ': 4');
  EditorSetSlot('eol', buf.eol.toUpperCase());

  let dirty = text !== buf.saved;
  let dirtyEl = E('[data-slot="dirty"]');

  if (dirtyEl)
  {
    dirtyEl.textContent = dirty ? '● ' + T('Unsaved changes') : '';
    dirtyEl.classList.toggle('Warn', dirty);
  }

  EditorSetSlot('saved', buf.savedat ? T('saved') + ' ' + TimeAgo(buf.savedat) : T('last saved — never'));

  let meta = E('[data-meta]');

  if (meta)
  {
    meta.textContent = buf.name + ' · ' + view.state.doc.lines + ' ' + T('lines');
  }
}

// ====================================================================
function EditorSetSlot(name, text)
{
  let el = E('[data-slot="' + name + '"]');

  if (el)
  {
    el.textContent = text;
  }
}

// ====================================================================
function TimeAgo(seconds)
{
  let diff = Math.floor(time()) - seconds;

  if (diff < 5)    { return T('just now'); }
  if (diff < 60)   { return diff + 's ' + T('ago'); }
  if (diff < 3600) { return Math.floor(diff / 60) + 'm ' + T('ago'); }

  return Math.floor(diff / 3600) + 'h ' + T('ago');
}

// ====================================================================
function EditorUpdatePanel()
{
  let el = E('[data-panel]');
  let buf = EditorActive();

  if (!el || !buf || el.hidden)
  {
    return;
  }

  el.innerHTML = EditorPanelHtml({
    facts: [
      { k: 'Size',         v: HumanBytes(buf.size) },
      { k: 'Lines',        v: gEditor.view.state.doc.lines },
      { k: 'Line endings', v: buf.eol.toUpperCase() },
      { k: 'Characters',   v: gEditor.view.state.doc.length },
      { k: 'Modified',     v: buf.savedat ? TimeAgo(buf.savedat) : T('never') },
      { k: 'Permissions',  v: EditorIsReadOnly() ? T('read-only') : T('writable') },
    ],
    changes:  buf.changes,
    outline:  buf.outline,
    disknote: '',
  });
}

// ====================================================================
// Menus, palette and sheets ------------------------------------------

function EditorOpenMenu(menuId)
{
  let box = E('[data-menubox]');

  if (!box) { return; }

  if (gEditor.menu === menuId)
  {
    EditorCloseMenu();
    return;
  }

  gEditor.menu = menuId;
  box.innerHTML = EditorMenuBoxHtml(menuId, EditorMenuItems(gEditor.ctx, menuId));
  box.hidden = false;

  EditorSyncMenuButtons();
}

// ====================================================================
function EditorCloseMenu()
{
  let box = E('[data-menubox]');

  if (box)
  {
    box.hidden = true;
    box.innerHTML = '';
  }

  if (gEditor)
  {
    gEditor.menu = '';
    EditorSyncMenuButtons();
  }
}

// ====================================================================
function EditorSyncMenuButtons()
{
  let all = document.querySelectorAll('.EditorMenuButton');

  for (let el of all)
  {
    el.setAttribute('aria-expanded', el.getAttribute('data-menu') === (gEditor ? gEditor.menu : '') ? 'true' : 'false');
  }
}

// ====================================================================
function EditorShowPalette()
{
  let box = E('[data-sheet]');

  if (!box) { return; }

  box.innerHTML = EditorPaletteHtml();
  box.hidden = false;

  let input = E('.EditorPaletteInput');

  if (!input) { return; }

  EditorFillPalette('');
  input.focus();

  input.addEventListener('input', function() { EditorFillPalette(input.value); });
}

// ====================================================================
function EditorFillPalette(query)
{
  let list = E('[data-palettelist]');

  if (!list) { return; }

  let items = EditorPaletteItems(gEditor.ctx, query);

  list.innerHTML = items.map(function(it)
  {
    return `<button type="button" class="EditorPaletteItem${it.disabled ? ' Disabled' : ''}" role="option"`
      + ` data-action="editor.cmd" data-cmd="${it.id}">`
      + `<span class="EditorMenuLabel">${T(it.label)}</span>`
      + (it.key ? `<span class="EditorMenuKey">${EncodeEntities(it.key)}</span>` : '')
      + '</button>';
  }).join('');

  if (!items.length)
  {
    list.innerHTML = `<div class="EditorPanelEmpty">${T('No matching command')}</div>`;
  }
}

// ====================================================================
function EditorShowSheet()
{
  let box = E('[data-sheet]');

  if (!box) { return; }

  box.innerHTML = EditorSheetHtml('Commands', EditorSheetItems(gEditor.ctx));
  box.hidden = false;
}

// ====================================================================
function EditorShowCheatSheet()
{
  let box = E('[data-sheet]');

  if (!box) { return; }

  box.innerHTML = EditorCheatSheetHtml(EditorCheatSheetRows());
  box.hidden = false;
}

// ====================================================================
function EditorCloseSheet()
{
  let box = E('[data-sheet]');

  if (box)
  {
    box.hidden = true;
    box.innerHTML = '';
  }
}

// ====================================================================
// Go to line. A prompt rather than a search panel: the search panel is
// CodeMirror's and handles finding text, while "take me to line 900" is
// one number and does not deserve a panel of its own.
function EditorGoToLine()
{
  let view = gEditor.view;
  let total = view.state.doc.lines;

  let popupclass = Popup(
    `<div class="Pad50 Raised" style="border: 0.1em outset #aaa; width: max-content; min-width: 18em;">
      <div><p>${T('Go to line')} (1–${total})</p></div>
      <div class="Pad50">
        <input type="text" class="GoToLineInput" style="width: 100%" inputmode="numeric">
        <div class="ButtonBar">
          <a class="Color3 GoToLineButton" style="width: 12em;">${T('Go')}</a>
          <button type="button" data-action="popup.close" style="width: 12em;">${T('Cancel')}</button>
        </div>
      </div>
    </div>`,
    { closeonmouseout: 0, width: 'auto' }
  );

  function jump()
  {
    let input = E('.GoToLineInput');
    let n = parseInt(input ? input.value : '0', 10);

    if (!isFinite(n) || n < 1)
    {
      return;
    }

    CloseThisPopup(popupclass);

    let line = Math.min(Math.max(1, Math.round(n)), view.state.doc.lines);
    let pos  = view.state.doc.line(line).from;

    view.dispatch({ selection: { anchor: pos }, scrollIntoView: true });
    view.focus();
  }

  AddHandler('.GoToLineButton', 'click', jump);

  let input = E('.GoToLineInput');

  if (input)
  {
    input.focus();
    input.addEventListener('keydown', function(e)
    {
      if (e.key === 'Enter')
      {
        e.preventDefault();
        jump();
      }
    });
  }
}

// ====================================================================
// Keyboard -----------------------------------------------------------

// Only the two bindings that have to work from anywhere in the overlay.
// Escape is deliberately absent: 99_main.js already routes it through
// the dirty check, and a second handler here would close the overlay
// twice for one keypress.
function EditorBindKeys()
{
  gEditor.onkey = function(e)
  {
    if (!gEditor)
    {
      return;
    }

    let mod = e.ctrlKey || e.metaKey;

    if (mod && (e.key === 's' || e.key === 'S'))
    {
      e.preventDefault();
      e.stopPropagation();
      EditorSave(e.shiftKey);
      return;
    }

    if (mod && (e.key === 'k' || e.key === 'K'))
    {
      e.preventDefault();
      e.stopPropagation();
      EditorShowPalette();
      return;
    }

    if (mod && (e.key === 'i' || e.key === 'I'))
    {
      e.preventDefault();
      e.stopPropagation();
      EditorSetPanel(!gEditor.prefs.panel);
      return;
    }

    // `?` on its own, as in every editor that has one.
    if (!mod && e.key === '?' && !EditorFocusIsText())
    {
      e.preventDefault();
      EditorShowCheatSheet();
      return;
    }

    if (e.key === 'Escape')
    {
      // The overlay's own layers dismiss first, and only once none is
      // open does Escape reach the close path.
      if (gEditor.menu)
      {
        e.preventDefault();
        e.stopPropagation();
        EditorCloseMenu();
      }
      else if (E('[data-sheet]') && !E('[data-sheet]').hidden)
      {
        e.preventDefault();
        e.stopPropagation();
        EditorCloseSheet();
      }
    }
  };

  document.addEventListener('keydown', gEditor.onkey, true);
}

// ====================================================================
function EditorFocusIsText()
{
  let el = document.activeElement;

  if (!el || !el.tagName)
  {
    return false;
  }

  return el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable;
}

// ====================================================================
function EditorBindUnload()
{
  // Native tab-close/reload prompt while dirty. Browsers ignore custom
  // text in modern versions, so no translated string is needed.
  gEditor.onunload = function(e)
  {
    if (EditorIsDirty())
    {
      e.preventDefault();
      e.returnValue = '';
    }
  };

  window.addEventListener('beforeunload', gEditor.onunload);
}

// ====================================================================
// Actions ------------------------------------------------------------
//
// Registered once, at load, and they are no-ops when no editor is open:
// the registry outlives any one session, so a late click must find
// nothing rather than a stale closure.

function EditorRunCommand(id)
{
  if (!gEditor)
  {
    return;
  }

  let cmd = EditorCommandById(gEditor.ctx, id);

  if (!cmd)
  {
    return;
  }

  if (cmd.enabled && !cmd.enabled())
  {
    return;
  }

  // Dismissed BEFORE the command runs, not after.
  //
  // Closing afterwards looks equivalent and is not: several commands
  // open a surface of their own (the cheat sheet, go-to-line's prompt,
  // the conflict dialog), and closing the sheet afterwards shut the one
  // they had just opened. Order is the whole fix.
  EditorCloseMenu();
  EditorCloseSheet();

  cmd.run();
}

// ====================================================================
RegisterActions({
  'editor.cmd': function(e, el)
  {
    EditorRunCommand(el.getAttribute('data-cmd'));
  },

  'editor.menu': function(e, el)
  {
    EditorOpenMenu(el.getAttribute('data-menu'));
  },

  'editor.tab': function(e, el)
  {
    EditorSwitchTab(parseInt(el.getAttribute('data-index'), 10));
  },

  'editor.tabclose': function(e, el)
  {
    // The close button sits inside the tab, so without this the click
    // would also switch to the tab it is closing.
    e.stopPropagation();
    EditorCloseTab(parseInt(el.getAttribute('data-index'), 10));
  },

  'editor.panel': function()
  {
    if (gEditor) { EditorSetPanel(!gEditor.prefs.panel); }
  },

  'editor.more': function()
  {
    EditorShowSheet();
  },

  'editor.sheetclose': function()
  {
    EditorCloseSheet();
  },

  'editor.insert': function(e, el)
  {
    if (!gEditor) { return; }

    let text = el.getAttribute('data-text');

    // The key row's arrows move the cursor rather than inserting a
    // character; everything else is literal.
    if (text === '←' || text === '→')
    {
      EditorMoveCursor(text === '←' ? -1 : 1);
      return;
    }

    if (text === 'Tab')
    {
      PFCodeMirror.insertTab(gEditor.view);
      return;
    }

    EditorInsertText(gEditor.view, text);
  },

  'editor.gotoline': function(e, el)
  {
    if (!gEditor) { return; }

    let n = parseInt(el.getAttribute('data-line'), 10);

    if (!isFinite(n) || n < 1) { return; }

    let line = Math.min(n, gEditor.view.state.doc.lines);
    let pos  = gEditor.view.state.doc.line(line).from;

    gEditor.view.dispatch({ selection: { anchor: pos }, scrollIntoView: true });
    gEditor.view.focus();
  },
});

// ====================================================================
function EditorMoveCursor(delta)
{
  let view = gEditor.view;
  let sel  = view.state.selection.main;
  let pos  = Math.max(0, Math.min(view.state.doc.length, sel.head + delta));

  view.dispatch({ selection: { anchor: pos }, scrollIntoView: true });
  view.focus();
}

// ====================================================================
// The two legacy action names. They were the old markup's hooks, and
// state.EditFileSave / state.EditFileClose are still the API 99_main.js
// and the unit tests call, so both spellings stay live.
RegisterActions({
  'editfile.save':  function()       { if (gEditor) { EditorSave(false); } },
  'editfile.close': function(e, el)  { EditorClose(el); },
});

// ====================================================================
// The state-level entry points. These are what 99_main.js's Escape
// handler and the existing tests call, and they exist only while the
// overlay is open — hence the `delete` in EditorClose.
function EditorInstallStateHooks()
{
  state.EditFileSave = function()
  {
    return EditorSave(false);
  };

  state.EditFileClose = function(el, force)
  {
    EditorClose(el, force);
  };
}

// ====================================================================
// The editor component, fetched once, the first time anything needs it.
//
// It used to be concatenated into `index.js`: most of the bundle,
// downloaded by every visitor whether or not a text file was ever
// opened, and re-downloaded on every deploy because the URL is
// content-hashed. Most sessions list a folder and never open an editor
// at all, and the ones that do can afford one round trip at the moment
// they ask.
//
// The promise is cached rather than the boolean, so two callers racing
// (the editor and the viewer, or a double-click) share one request
// instead of injecting two <script> tags. A failure clears the cache so
// a later attempt can retry rather than being told forever that
// CodeMirror is unavailable.
let gCodeMirrorLoad = null;

export function LoadCodeMirror()
{
  if (window.PFCodeMirror)
  {
    return Promise.resolve(true);
  }

  if (gCodeMirrorLoad)
  {
    return gCodeMirrorLoad;
  }

  gCodeMirrorLoad = new Promise(function(resolve, reject)
  {
    let el = document.createElement('script');

    // The same content-hashed token every other asset carries, so the
    // browser caches it for the week `_static` allows and refetches it
    // exactly when its bytes change.
    el.src = AppURL('/_static/codemirror.js')
      + (state.codemirrorversion ? '?v=' + encodeURIComponent(state.codemirrorversion) : '');

    el.onload  = function() { resolve(true); };
    el.onerror = function() { reject(new Error('could not load the editor component')); };

    document.head.appendChild(el);
  }).catch(function(err)
  {
    gCodeMirrorLoad = null;
    throw err;
  });

  return gCodeMirrorLoad;
}
