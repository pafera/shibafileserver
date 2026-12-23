import { AppURL } from './00_globals.js';
import { RegisterActions } from './00a_actions.js';
import { T } from './00b_i18n.js';
import { E, Merge, SplitDirPath } from './03_utils.js';
import { EncodeEntities, HTMLToDOM } from './04_dom.js';
import { NetworkErrorMessage } from './05_api.js';
import { CloseThisPopup, Parent } from './06_popup.js';
import { Toast } from './07_search.js';
import { GetSelectedFilePaths } from './10_fileops.js';
import { LoadCodeMirror } from './15_editfile.js';
import { state } from './state.js';

// ====================================================================
// Read-only source/log viewer with syntax highlighting and a follow
// (tail -f) mode.
//
// The editor already covers "I need to change this file". What was
// missing is the far more common reason to reach for a file server on a
// remote box in the first place: reading a config or watching a log.
// Doing that through the editor means loading the whole file into a
// <textarea> that can save over it with one stray keystroke, and doing
// it by download means a round trip to an app that will not follow the
// file as it grows.
//
// Three deliberate properties:
//
//   * It cannot write. There is no save path in this file at all, so
//     "open the production config to check a value" carries no risk of
//     changing it.
//   * It reads the TAIL of a large file, not the head. A 400 MB log
//     opened from the top shows you the least interesting bytes in it
//     and takes a minute to do so.
//   * Follow mode uses HTTP Range against the file's own URL rather
//     than a new endpoint. The bytes are already served, already
//     range-capable via NamedFile, and already access-controlled — a
//     dedicated "tail" endpoint would be a second policy row and a
//     second place to forget a check, for no capability the browser
//     does not already have.
//
// Highlighting is CodeMirror's (window.PFCodeMirror, built by
// scripts/build-codemirror.mjs and fetched on demand by
// LoadCodeMirror), in a read-only EditorView. The
// hand-rolled tokenizer this file used to carry is gone: CodeMirror's
// per-language parsers are strictly better, and the "wrong highlight is
// worse than none" rule is now enforced by LanguageFor returning [] for
// unknown extensions rather than by a family-guess.

// How much of a large file the viewer loads up front. Enough to hold
// the interesting end of a log, small enough to highlight instantly.
var VIEWER_TAIL_BYTES     = 512 * 1024;

// How often follow mode asks whether the file has grown.
var VIEWER_POLL_MS        = 2000;

// Stop following after this many consecutive failures, so a deleted or
// rotated file does not poll forever behind a tab nobody is watching.
var VIEWER_MAX_FAILURES   = 5;

// Live viewer state. Only one viewer can be open at a time, which is
// what makes a single module-level record sufficient.
var gViewer = null;

// The read-only view. Created per open, destroyed in CloseViewer.
var gViewerView = null;

// ====================================================================
// Builds the read-only view. Kept in one place because ShowViewer and
// ToggleViewerWrap both need to construct one with the same extension
// set — the wrap toggle rebuilds the view rather than dispatching a
// reconfiguration, which keeps the extension list in exactly one place.
function ViewerMakeView(text, ext, wrap)
{
  return new PFCodeMirror.EditorView({
    state: PFCodeMirror.EditorState.create({
      doc: text,
      extensions: [
        ...PFCodeMirror.extensions,
        PFCodeMirror.LanguageFor(ext),
        PFCodeMirror.EditorView.editable.of(false),
        wrap ? PFCodeMirror.EditorView.lineWrapping : [],
      ],
    }),
    parent: E('.CodeViewerScroll'),
  });
}

// ====================================================================
// Opens the viewer on the file the context menu was invoked over.
export async function ViewFile()
{
  // Two entry points, two ways of naming the file. The context menu
  // sets `currentelement`; the hotkey has only the selection. Falling
  // back rather than requiring the menu is what makes `V` usable at all
  // — otherwise the hotkey would silently do nothing whenever the last
  // menu happened to have been opened another way.
  let row     = Parent(state.currentelement, '.FileEntry');
  let nameEl  = row ? row.querySelector('.FileName') : null;

  if (nameEl)
  {
    let filename = nameEl.textContent;
    let filepath = state.currentpath === '/' ? '/' + filename : state.currentpath + '/' + filename;
    await OpenViewer(filepath, filename);
    return;
  }

  let selected = GetSelectedFilePaths();

  if (!selected.length)
  {
    Toast('No file selected', 2000, 'error');
    return;
  }

  let filepath = selected[0];
  let filename = SplitDirPath(filepath)[1];

  await OpenViewer(filepath, filename);
}

// ====================================================================
// Opens the viewer on an explicit path.
//
// Exported because the text editor's "Open in the read-only viewer"
// command needs it, and 15_editfile.js cannot import it: this module
// imports LoadCodeMirror from there, so a direct import back would be a
// cycle. Reaching it through `pf.OpenViewer` is the same escape hatch
// the codebase uses for every other upward call.
// `line` (optional, 1-based) scrolls to that line; ignored for a tail view.
export async function OpenViewer(filepath, filename, line)
{
  let url = AppURL(filepath.split('/').map(s => encodeURIComponent(s)).join('/'));

  let head;

  try
  {
    head = await fetch(url, { method: 'HEAD', cache: 'no-store', credentials: 'same-origin' });
  } catch (err)
  {
    Toast(T('Could not open the file') + ': ' + NetworkErrorMessage(err), 5000, 'error');
    return;
  }

  if (!head.ok)
  {
    Toast(T('Could not open the file') + ': HTTP ' + head.status, 5000, 'error');
    return;
  }

  let total = parseInt(head.headers.get('Content-Length') || '0', 10);

  if (!isFinite(total))
  {
    total = 0;
  }

  // Read from the end for anything large. A log opened at byte zero
  // shows you the least useful part of it and spends the wait doing so.
  let truncated = total > VIEWER_TAIL_BYTES;
  let headers   = truncated
    ? { 'Range': 'bytes=' + (total - VIEWER_TAIL_BYTES) + '-' }
    : {};

  let response;

  try
  {
    response = await fetch(url, { headers: headers, cache: 'no-store', credentials: 'same-origin' });
  } catch (err)
  {
    Toast(T('Could not read the file') + ': ' + NetworkErrorMessage(err), 5000, 'error');
    return;
  }

  if (!response.ok)
  {
    Toast(T('Could not read') + ': HTTP ' + response.status, 5000, 'error');
    return;
  }

  let text = await response.text();

  // A byte-range cut lands mid-line and mid-UTF-8-sequence. Dropping
  // the partial first line is honest; showing half a line as if it were
  // whole is not.
  if (truncated)
  {
    let nl = text.indexOf('\n');
    text = (nl === -1) ? text : text.substring(nl + 1);
  }

  // The highlighter is fetched on demand (LoadCodeMirror in
  // 15_editfile.js), so it has to be here before ShowViewer constructs
  // an EditorView out of it.
  try
  {
    await LoadCodeMirror();
  } catch (err)
  {
    Toast('Could not load the viewer: ' + err.message, 5000, 'error');
    return;
  }

  ShowViewer({
    url:        url,
    filepath:   filepath,
    filename:   filename,
    lang:       ViewerExtensionFor(filename),
    text:       text,
    offset:     total,
    truncated:  truncated,
  });

  if (line > 0 && !truncated && gViewerView)
  {
    let doc = gViewerView.state.doc;

    gViewerView.dispatch({
      selection:      { anchor: doc.line(Math.min(Math.floor(line), doc.lines)).from },
      scrollIntoView: true,
    });
  }
}

// ====================================================================
// Lowercase extension of a filename, or ''.
//
// The CodeMirror equivalent of the old family-guess: the exact
// extension drives LanguageFor, which returns [] (plain text) for
// anything unknown.
function ViewerExtensionFor(filename)
{
  let base = (filename || '').toLowerCase();
  let dot  = base.lastIndexOf('.');
  return dot > 0 ? base.substring(dot + 1) : base;
}

// ====================================================================
function ShowViewer(state)
{
  CloseViewer();

  gViewer = Merge({ following: false, failures: 0, timer: null }, state);

  let note = state.truncated
    ? `<span class="CodeViewerNote">showing the last ${Math.round(VIEWER_TAIL_BYTES / 1024)} KB</span>`
    : '';

  let markup = `
    <div class="CodeViewer">
      <div class="CodeViewerBar">
        <span class="CodeViewerTitle">${EncodeEntities(state.filepath)}</span>
        ${note}
        <button type="button" class="Color3 CodeViewerFollow LinkButton" data-action="viewer.follow">▶ Follow</button>
        <button type="button" class="CodeViewerWrap LinkButton" data-action="viewer.wrap">↩ Wrap</button>
        <button type="button" class="CodeViewerClose LinkButton" data-action="viewer.close">✕</button>
      </div>
      <div class="CodeViewerScroll"></div>
    </div>`;

  document.body.appendChild(HTMLToDOM(markup));

  gViewerView = ViewerMakeView(state.text, state.lang, false);

  // Escape closes. Bound here rather than in OnHotkey because the
  // viewer deliberately does NOT carry the `.FullScreen` class: that
  // class is how OnHotkey decides a request is for the slideshow, so
  // wearing it would route every keystroke in the viewer to
  // ChangeImage/RotateImage/DeleteImage — and `r` would fire
  // RandomImage while you were reading a log.
  gViewer.onkey = function(e)
  {
    if (e.key === 'Escape')
    {
      CloseViewer();
    }
  };

  document.addEventListener('keydown', gViewer.onkey);

  gViewer.lines = gViewerView.state.doc.lines;

  // Land at the bottom for a tail, at the top for a whole file — the
  // interesting end differs, and scrolling a 500 000-line log by hand
  // to find "now" is the thing this is meant to save.
  if (state.truncated)
  {
    let scroll = E('.CodeViewerScroll');
    if (scroll) { scroll.scrollTop = scroll.scrollHeight; }
  }
}

// ====================================================================
function CloseViewer()
{
  if (gViewerView)
  {
    gViewerView.destroy();
    gViewerView = null;
  }

  if (gViewer && gViewer.timer)
  {
    clearTimeout(gViewer.timer);
  }

  if (gViewer && gViewer.onkey)
  {
    document.removeEventListener('keydown', gViewer.onkey);
  }

  gViewer = null;

  let el = E('.CodeViewer');

  if (el && el.parentNode)
  {
    el.parentNode.removeChild(el);
  }
}

// ====================================================================
// Toggles follow mode.
function ToggleViewerFollow()
{
  if (!gViewer)
  {
    return;
  }

  gViewer.following = !gViewer.following;
  gViewer.failures  = 0;

  let btn = E('.CodeViewerFollow');

  if (btn)
  {
    btn.innerText = gViewer.following ? '⏸ Following' : '▶ Follow';
    btn.classList.toggle('Active', gViewer.following);
  }

  if (gViewer.following)
  {
    PollViewer();
  }
  else if (gViewer.timer)
  {
    clearTimeout(gViewer.timer);
    gViewer.timer = null;
  }
}

// ====================================================================
// Toggles soft wrapping. Off by default: a log's columns usually mean
// something, and wrapping destroys the alignment that makes them
// scannable.
function ToggleViewerWrap()
{
  if (!gViewerView)
  {
    return;
  }

  gViewer.wrap = !gViewer.wrap;

  // Rebuild with the new wrap setting — the extension list then stays
  // defined in exactly one place (ViewerMakeView), and the old view's
  // scroll position is carried over so the toggle is not disorienting.
  let scrollTop = E('.CodeViewerScroll').scrollTop;
  let doc       = gViewerView.state.doc.toString();

  gViewerView.destroy();
  gViewerView = ViewerMakeView(doc, gViewer.lang, gViewer.wrap);

  E('.CodeViewerScroll').scrollTop = scrollTop;
}

// ====================================================================
// One poll of follow mode: ask for everything past the offset we have.
//
// A 416 means the file is now SHORTER than our offset, which is what a
// log rotation looks like from here. Restarting from zero rather than
// giving up is the behaviour `tail -F` has and the one people expect.
async function PollViewer()
{
  if (!gViewer || !gViewer.following)
  {
    return;
  }

  let viewer = gViewer;

  try
  {
    let response = await fetch(viewer.url, {
      headers:      { 'Range': 'bytes=' + viewer.offset + '-' },
      cache:        'no-store',
      credentials:  'same-origin',
    });

    // Still open on the same file?
    if (gViewer !== viewer || !viewer.following)
    {
      return;
    }

    if (response.status === 416)
    {
      // Truncated or rotated. Reopen from the top of the new file.
      viewer.following = false;
      await OpenViewer(viewer.filepath, viewer.filename);
      ToggleViewerFollow();
      return;
    }

    if (response.status === 206)
    {
      let chunk = await response.text();

      if (chunk.length)
      {
        AppendToViewer(chunk);
        viewer.offset += new TextEncoder().encode(chunk).length;
      }

      viewer.failures = 0;
    }
    else if (response.status !== 200 && response.status !== 304)
    {
      viewer.failures++;
    }
  } catch (err)
  {
    viewer.failures++;
  }

  if (gViewer !== viewer)
  {
    return;
  }

  if (viewer.failures >= VIEWER_MAX_FAILURES)
  {
    Toast('Stopped following: the file is no longer readable', 5000, 'error');
    ToggleViewerFollow();
    return;
  }

  viewer.timer = setTimeout(PollViewer, VIEWER_POLL_MS);
}

// ====================================================================
// Appends newly-read bytes, keeping the view pinned to the bottom only
// if it was already there — scrolling back to read something and then
// being yanked to the end by an arriving line is the single most
// irritating thing a log viewer can do.
function AppendToViewer(chunk)
{
  let scroll = E('.CodeViewerScroll');

  if (!scroll || !gViewerView)
  {
    return;
  }

  let atbottom = (scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight) < 40;

  // The chunk is raw text dispatched into the document — CodeMirror
  // renders it as DOM text nodes, never as HTML, so a log line
  // containing `<script>` arrives as visible text. That was the old
  // tokenizer's escaping invariant; the view gives it to us structurally.
  gViewerView.dispatch({
    changes: { from: gViewerView.state.doc.length, insert: chunk }
  });

  gViewer.lines = gViewerView.state.doc.lines;

  if (atbottom)
  {
    scroll.scrollTop = scroll.scrollHeight;
  }
}

// ====================================================================
RegisterActions({
  'viewer.follow':  function()      { ToggleViewerFollow(); },
  'viewer.wrap':    function()      { ToggleViewerWrap(); },
  'viewer.close':   function()      { CloseViewer(); },
  'viewer.open':    function(e, el) { ViewFile(); CloseThisPopup(el); },
});
