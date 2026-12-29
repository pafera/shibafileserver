import { gActions, RegisterActions } from '../00a_actions.js';
import { T } from '../00b_i18n.js';
import { E, HumanBytes, StrCmp } from '../03_utils.js';
import { EncodeEntities, HTMLToDOM } from '../04_dom.js';
import { BatchBackground, StreamAPI } from '../05_api.js';
import { CloseModal, OpenModal, Parent } from '../06_popup.js';
import { RequireAuth } from '../08_sort_view.js';
import { ConfirmPermanentDelete, PermanentDeleteFiles } from '../10_fileops.js';
import { DismissBackgroundTask, OpenStreamingTask } from '../11_streamtask.js';
import { ProgressPanel } from '../11a_progress.js';
import { OfferBatchRetry } from '../16_panes.js';
import { ShowConflictDialog } from '../18_conflicts.js';
import { state } from '../state.js';

// ====================================================================
// Recycle Bin — listing and restoring `.deleted` entries.
//
// Same overlay pattern as Disk Usage (`OpenModal`, NOT `FullScreen`, so
// the slideshow keybindings do not conflict), and the same abort-on-
// close discipline: `listtrash` streams, so leaving must cancel it.
//
// Restore goes through `/_fileapi/undelete`, which refuses to clobber a
// live file at the restored path — a refusal this UI surfaces rather
// than works around.
// ====================================================================
// ====================================================================
// Recycle Bin — full-screen modal listing softly-deleted files with
// per-item and bulk restore. Pattern matches DiskUsage (OpenModal,
// NOT class FullScreen, so slideshow keybindings don't conflict).
// --------------------------------------------------------------------
// Abort handle for the in-flight trash scan. The scan walks the whole
// subtree, so closing the view has to stop it — otherwise the server
// keeps walking for a listing that has nowhere to go.
let gRecycleBinController = null;

// How many rows RenderRecycleBin actually paints. This is a whole-tree
// listing with no cap of its own — unlike the main listing's 400-entry
// virtualization threshold — so a large trash could inject tens of
// thousands of rows into one innerHTML assignment. Raised by the "show
// more" control; reset per scan.
let gRecycleBinRenderCap     = 200;
const RECYCLEBIN_RENDER_STEP = 200;

// --------------------------------------------------------------------
// What emptying the trash would give back.
//
// Summed from the rows rather than read from the server's summary line
// so the figure is live during the scan — the summary arrives last, and
// "how much space is this costing me?" is the question the user opened
// this view to answer. The server sends the same total in `totalbytes`;
// the two agree by construction, because a trashed directory's row
// carries its whole subtree (see listtrash in diskusage.shiba).
export function TrashTotalBytes(entries)
{
  let total = 0;

  for (let e of entries)
  {
    total += (e.size || 0);
  }

  return total;
}

function CloseRecycleBin()
{
  if (gRecycleBinController)
  {
    gRecycleBinController.abort();
    gRecycleBinController = null;
  }

  let el = E('.RecycleBinScreen');
  if (el) { CloseModal(el); }
}

export async function ShowRecycleBin()
{
  // Close any existing instance before opening a new one.
  CloseRecycleBin();

  gRecycleBinRenderCap = 200;

  let overlay = HTMLToDOM(
    `<div class="RecycleBinScreen">
      <div class="RecycleBinHeader">
        <span class="RecycleBinTitle">\uD83D\uDDD1 ${T('Recycle Bin')}</span>
        <span class="RecycleBinCount"></span>
        <a class="RecycleBinExit" title="${EncodeEntities(T('Close (Esc)'))}">\u2715</a>
      </div>
      <div class="RecycleBinProgress"></div>
      <div class="RecycleBinBody">
        <div class="RecycleBinSpinner">\u23F3 ${T('Scanning for deleted files\u2026')}</div>
      </div>
    </div>`
  ).firstElementChild;

  document.body.appendChild(overlay);
  OpenModal(overlay, null);

  overlay.querySelector('.RecycleBinExit').onclick = CloseRecycleBin;

  gRecycleBinController = new AbortController();
  let mycontroller      = gRecycleBinController;

  let entries   = [];
  let painted   = 0;
  let lastpaint = 0;
  let anyerror  = '';

  // Repaint from what has arrived so far, newest-deleted first. The
  // scan used to return nothing until it had walked the entire tree,
  // with a spinner that said the same thing at second one and second
  // ninety. Throttled so a trash folder with thousands of entries does
  // not rebuild its table on every batch.
  function Repaint(force)
  {
    let now = Date.now();

    if (!force && (entries.length === painted || now - lastpaint < 300))
    {
      return;
    }

    painted   = entries.length;
    lastpaint = now;

    RenderRecycleBin(overlay, entries.slice().sort((a, b) => b.deleted_at - a.deleted_at));
  }

  let progress = ProgressPanel();

  overlay.querySelector('.RecycleBinProgress').appendChild(progress.el);

  let exitcode = await StreamAPI(
    '/_fileapi/listtrash',
    { stream: 1 },
    {
      onInfo: function(text)
      {
        let spinner = overlay.querySelector('.RecycleBinSpinner');

        if (spinner)
        {
          spinner.textContent = '\u23F3 ' + text;
        }
      },

      onProgress: progress.update,

      onResults: function(rows)
      {
        for (let e of rows)
        {
          entries.push(e);
        }

        overlay.querySelector('.RecycleBinCount').textContent =
          entries.length + ' ' + T('item(s)') + ', ' + HumanBytes(TrashTotalBytes(entries))
          + ' ' + T('so far\u2026');

        Repaint(false);
      },

      onError: function(text)
      {
        anyerror = String(text);
      },
    },
    mycontroller.signal
  );

  if (mycontroller === gRecycleBinController)
  {
    gRecycleBinController = null;
  }

  // The overlay may have been closed while the scan ran.
  if (!document.body.contains(overlay))
  {
    return;
  }

  if (exitcode === -2 || mycontroller.signal.aborted)
  {
    return;
  }

  progress.hide();

  if (anyerror && !entries.length)
  {
    overlay.querySelector('.RecycleBinBody').innerHTML =
      '<div class="RecycleBinError">\u26A0\uFE0F ' + EncodeEntities(anyerror) + '</div>';
    return;
  }

  Repaint(true);
}

// --------------------------------------------------------------------
// The Recycle Bin's filters.
//
// Both only became answerable when the trash started remembering how
// each entry got there. Before that, "who deleted this" was not recorded
// anywhere and "when" was the inode's ctime — a good proxy right up
// until something else touched the inode.
//
// Kept as module state rather than read out of the DOM at filter time,
// so the selection survives the repaints the streaming scan triggers
// every 300ms while it walks.
var gTrashFilterActor = '';
var gTrashFilterSince = 0;

// The "deleted in the last…" choices, in seconds. `0` is everything.
var TRASH_AGE_FILTERS = [
  { label: 'Any time',      seconds: 0 },
  { label: 'Last hour',     seconds: 3600 },
  { label: 'Last 24 hours', seconds: 86400 },
  { label: 'Last 7 days',   seconds: 604800 },
  { label: 'Last 30 days',  seconds: 2592000 }
];
// TRASH_AGE_FILTERS' labels are translated at render time in
// TrashFilterBarHTML (T(f.label)), not here — the table above also
// keys TrashEntryMatchesFilters' comparisons off these English strings.

function TrashEntryMatchesFilters(e)
{
  if (gTrashFilterActor && (e.deleted_by || '') !== gTrashFilterActor)
  {
    return false;
  }

  if (gTrashFilterSince && (e.deleted_at || 0) < gTrashFilterSince)
  {
    return false;
  }

  return true;
}

// The filter bar. Rebuilt on every repaint like the rest of the panel,
// so the actor list grows as the scan finds entries deleted by people it
// has not seen yet.
function TrashFilterBarHTML(entries)
{
  let actors = [];

  for (let e of entries)
  {
    if (e.deleted_by && actors.indexOf(e.deleted_by) === -1)
    {
      actors.push(e.deleted_by);
    }
  }

  actors.sort(StrCmp);

  // Nothing recorded an actor: every entry predates the trash manifest,
  // or this server has no named accounts and nobody is distinguishable
  // from anybody else. A one-option filter is furniture.
  let actorselect = '';

  if (actors.length > 1 || (actors.length === 1 && entries.some(function(e) { return !e.deleted_by; })))
  {
    actorselect = '<label class="TrashFilterLabel">' + T('Deleted by')
      + '<select class="TrashFilterActor">'
      + '<option value="">' + T('Anyone') + '</option>'
      + actors.map(function(a)
        {
          let sel = (a === gTrashFilterActor) ? ' selected' : '';

          return '<option value="' + EncodeEntities(a) + '"' + sel + '>'
            + EncodeEntities(a) + '</option>';
        }).join('')
      + '</select></label>';
  }

  let ageselect = '<label class="TrashFilterLabel">' + T('When')
    + '<select class="TrashFilterAge">'
    + TRASH_AGE_FILTERS.map(function(f)
      {
        // Compared against the stored cutoff rather than the window, so
        // the selection survives a repaint that happens a second later.
        let sel = (f.seconds === gTrashFilterWindow) ? ' selected' : '';

        return '<option value="' + f.seconds + '"' + sel + '>'
          + EncodeEntities(T(f.label)) + '</option>';
      }).join('')
    + '</select></label>';

  return '<div class="TrashFilterBar">' + actorselect + ageselect + '</div>';
}

// The chosen age window in seconds, kept beside the derived cutoff so
// the <select> can be re-rendered with the right option marked.
var gTrashFilterWindow = 0;

RegisterActions({
  'recyclebin.showmore': function(e, el)
  {
    gRecycleBinRenderCap += RECYCLEBIN_RENDER_STEP;
    let overlay = Parent(el, '.RecycleBinScreen');
    if (overlay && gRecycleBinEntries)
    {
      RenderRecycleBin(overlay, gRecycleBinEntries);
    }
  },

  'recyclebin.filter': function()
  {
    let actorel = E('.TrashFilterActor');
    let ageel   = E('.TrashFilterAge');

    gTrashFilterActor  = actorel ? actorel.value : '';
    gTrashFilterWindow = ageel ? (parseInt(ageel.value, 10) || 0) : 0;

    // Stored as an absolute cutoff, not as a window: the filter is
    // applied on every repaint, and a window recomputed each time would
    // let an entry drift out of "the last hour" while the user was
    // looking at it.
    gTrashFilterSince = gTrashFilterWindow
      ? Math.floor(Date.now() / 1000) - gTrashFilterWindow
      : 0;

    let overlay = E('.RecycleBinScreen');

    if (overlay && gRecycleBinEntries)
    {
      RenderRecycleBin(overlay, gRecycleBinEntries);
    }
  }
});

// The full, unfiltered listing as it stands, so a filter change can
// repaint without rescanning.
var gRecycleBinEntries = null;

// --------------------------------------------------------------------
// Paints the Recycle Bin table and wires its restore buttons.
//
// Called repeatedly as the scan streams in, so it rebuilds everything
// it owns \u2014 including the toolbar, whose label carries a count that
// would otherwise go stale mid-scan.
function RenderRecycleBin(overlay, allentries)
{
  let body = overlay.querySelector('.RecycleBinBody');

  // Remembered whole, so changing a filter repaints instead of
  // rescanning — the scan is a recursive walk that can take half a
  // minute on a large tree.
  gRecycleBinEntries = allentries;

  let entries = allentries.filter(TrashEntryMatchesFilters);

  if (!allentries.length)
  {
    body.innerHTML = '<div class="RecycleBinEmpty">\uD83D\uDDD1 ' + T('No recently deleted files') + '</div>';
    overlay.querySelector('.RecycleBinCount').textContent = '';
    return;
  }

  if (!entries.length)
  {
    // A filter matching nothing is a different state from an empty
    // trash, and saying so is what keeps the filter bar on screen for
    // the user to widen.
    body.innerHTML = TrashFilterBarHTML(allentries)
      + '<div class="RecycleBinEmpty">' + T('No deleted files match this filter') + '</div>';

    overlay.querySelector('.RecycleBinCount').textContent =
      '0 ' + T('of') + ' ' + allentries.length + ' ' + T('item(s)');

    BindTrashFilterHandlers(overlay);
    return;
  }

  // Build table
  let html = TrashFilterBarHTML(allentries)
    + '<table class="RecycleBinTable">'
    + '<thead><tr>'
    + '<th style="width:40px"></th>'
    + '<th>' + T('Name') + '</th>'
    + '<th>' + T('Original location') + '</th>'
    + '<th style="width:100px;text-align:right">' + T('Size') + '</th>'
    + '<th style="width:160px">' + T('Deleted') + '</th>'
    + '<th style="width:120px">' + T('By') + '</th>'
    + '<th style="width:100px"></th>'
    + '</tr></thead><tbody>';

  let rendercount = Math.min(entries.length, gRecycleBinRenderCap);

  for (let i = 0; i < rendercount; i++)
  {
    let e      = entries[i];
    let icon   = e.is_directory ? '\uD83D\uDCC2' : '\uD83D\uDCC4';
    let name   = EncodeEntities(e.original_name);
    let loc    = EncodeEntities(e.original_path || '/');
    let size   = HumanBytes(e.size);
    let date   = e.deleted_at ? new Date(e.deleted_at * 1000).toLocaleString() : '\u2014';
    let by     = EncodeEntities(e.deleted_by || '\u2014');
    // An entry the manifest does not know is shown with its inferred
    // name marked, because the Recycle Bin is where somebody decides
    // whether to restore something and an inferred original name is a
    // good guess rather than a fact.
    let namehint = e.exact ? '' : ' (' + T('name inferred') + ')';
    // Use a data attribute for the current path so special characters
    // in filenames don't need HTML-escaping in onclick handlers.
    html += '<tr class="RecycleBinRow" data-size="' + (e.size || 0) + '"'
      + (e.is_directory ? ' data-isdir="1"' : '') + '>'
      + '<td>' + icon + '</td>'
      + '<td class="RecycleBinName" title="' + name + EncodeEntities(namehint) + '">'
      + name + '</td>'
      + '<td class="RecycleBinLoc"  title="' + loc  + '">' + loc  + '</td>'
      + '<td class="RecycleBinSize">' + size + '</td>'
      + '<td class="RecycleBinDate">' + date + '</td>'
      + '<td class="RecycleBinBy" title="' + by + '">' + by + '</td>'
      + '<td><a class="RecycleBinRestoreBtn" data-path="' + EncodeEntities(e.current_path) + '">\u21A9 ' + T('Restore') + '</a></td>'
      + '</tr>';
  }

  html += '</tbody></table>';

  if (entries.length > rendercount)
  {
    html += '<div class="RecycleBinShowMore">'
      + '<a class="RecycleBinShowMoreBtn" data-action="recyclebin.showmore">'
      + T('Show') + ' ' + Math.min(RECYCLEBIN_RENDER_STEP, entries.length - rendercount) + ' ' + T('more')
      + ' (' + (entries.length - rendercount) + ' ' + T('remaining') + ')'
      + '</a></div>';
  }

  body.innerHTML = html;

  let totalbytes = TrashTotalBytes(entries);

  overlay.querySelector('.RecycleBinCount').textContent =
    (entries.length === allentries.length
      ? entries.length + ' ' + T('item(s)') + ', '
      : entries.length + ' ' + T('of') + ' ' + allentries.length + ' ' + T('item(s)') + ', ')
    + HumanBytes(totalbytes);

  BindTrashFilterHandlers(overlay);

  // Wire restore buttons.
  for (let btn of overlay.querySelectorAll('.RecycleBinRestoreBtn'))
  {
    btn.onclick = function()
    {
      RecycleBinRestoreOne(btn);
    };
  }

  // Add the toolbar above the table. Style matches DiskUsageToolbar.
  // Replaced rather than appended: this runs once per repaint, and both
  // labels carry a figure that would otherwise go stale mid-scan.
  //
  // Both buttons carry `data-action`. Restore All previously carried
  // nothing at all \u2014 no attribute, no listener, no `onclick` \u2014 so the
  // button had been inert for its whole life while the function behind
  // it sat there fully written.
  let existing = overlay.querySelector('.RecycleBinToolbar');

  if (existing)
  {
    existing.remove();
  }

  // Both buttons act on the rows currently RENDERED, which is what a
  // filter is for — and is exactly why the labels have to say so. A
  // button reading "Empty Trash" that destroys a filtered subset is
  // wrong in the safe direction; one reading it while the user believes
  // the filter is off is wrong in the other.
  let filtered = entries.length !== allentries.length;

  let toolbar = HTMLToDOM(
    '<div class="RecycleBinToolbar">'
    + '<button type="button" class="RecycleBinRestoreAll LinkButton" data-action="recyclebin.restoreall">'
    + '\u21A9 ' + T('Restore') + ' ' + (filtered ? T('These') : T('All')) + ' (' + entries.length + ')</button>'
    + '<button type="button" class="RecycleBinEmpty LinkButton" data-action="recyclebin.empty">'
    + '\uD83D\uDDD1 ' + (filtered ? T('Delete These') : T('Empty Trash'))
    + ' (' + HumanBytes(totalbytes) + ')</button>'
    + '</div>'
  ).firstElementChild;
  body.parentNode.insertBefore(toolbar, body);
}

// The two <select>s are rebuilt on every repaint, so their handlers are
// bound here rather than once. `change`, not the delegated click
// dispatcher: `data-change-action` exists for exactly this, but the
// panel is not built from the action registry and one binding site is
// clearer than two mechanisms.
function BindTrashFilterHandlers(overlay)
{
  for (let el of overlay.querySelectorAll('.TrashFilterActor, .TrashFilterAge'))
  {
    el.addEventListener('change', function()
    {
      gActions['recyclebin.filter']();
    });
  }
}

// --------------------------------------------------------------------
// Permanently removes everything currently listed.
//
// Goes through ConfirmPermanentDelete \u2014 the same dialog the file list
// uses \u2014 rather than a bespoke "are you sure?": it lists exactly the
// paths that are about to be destroyed, with thumbnails and sizes, and
// it is already the modal the user has been trained by. Reusing it also
// means this cannot drift from the confirmation the rest of the app
// gives for the same irreversible operation.
async function RecycleBinEmpty()
{
  let screen = E('.RecycleBinScreen');

  if (!screen) { return; }

  // Sourced from the filtered DATA, not from the rendered rows: the
  // "show more" cap (see RenderRecycleBin) means the DOM only ever
  // holds a window of what a filter matches, and "Empty Trash (N)"'s
  // own label promises acting on all N \u2014 scraping the rows would
  // silently leave everything past the cap in the trash while telling
  // the user it was gone.
  if (!gRecycleBinEntries) { return; }

  let filtered = gRecycleBinEntries.filter(TrashEntryMatchesFilters);

  let paths  = [];
  let sizes  = {};
  let dirs   = new Set();

  // The preview strips this prefix off each path to get a display name,
  // and looks its size up by that name. Trash paths are root-relative
  // and can name any subdirectory, so the prefix is just the leading
  // slash \u2014 the rest stays visible, which is what the user needs to see
  // when the same filename was deleted from three different folders.
  for (let e of filtered)
  {
    let path = e.current_path;

    paths.push(path);

    let dispname = path.replace('/', '');

    sizes[dispname] = Number(e.size || 0);

    // The manifest knows what each trashed entry was: a trashed folder
    // is the one entry in here that can be an entire subtree.
    if (e.is_directory) { dirs.add(dispname); }
  }

  if (!paths.length) { return; }

  if (!state.canwrite)
  {
    RequireAuth(RecycleBinEmpty);
    return;
  }

  ConfirmPermanentDelete(paths, async function()
  {
    await PermanentDeleteFiles(paths);

    // Re-scan: what is left is whatever failed to delete, which is
    // exactly what the user needs to see.
    ShowRecycleBin();
  }, '/', sizes, dirs);
}

async function RecycleBinRestoreOne(btnEl)
{
  let path  = btnEl.getAttribute('data-path');
  let files = [path];

  if (!state.canwrite)
  {
    RequireAuth(function() { RecycleBinRestoreOne(btnEl); });
    return;
  }

  await RunUndelete(files, T('Restoring 1 file\u2026'), '\u2705 ' + T('Restored successfully'));
}

// --------------------------------------------------------------------
// The one place a restore is actually issued.
//
// "Restore this one" and "Restore all" used to be two copies of the same
// twenty lines, which is exactly the shape that lets a fix land in one
// and not the other — this file's own header records `undelete` growing
// a destination-exists guard long after `rename` had one, for that
// reason. The conflict handling below is new, and it would have been a
// third opportunity to make the same mistake.
//
// Exit code -3 with a "C" line means the destination is occupied. That
// is not a failure: it is the server asking which of three things to do,
// and 18_conflicts.js already knows how to ask.
async function RunUndelete(files, title, successmessage)
{
  let task = OpenStreamingTask(title, '#003d00', { refreshOnClose: true });

  let anyerror = false;
  let conflicts = null;

  let exitcode = await StreamAPI(
    '/_fileapi/undelete',
    { files: files, background: BatchBackground(files.length) },
    {
      onJob:      function(id) { task.jobid = id; },
      onInfo:     function(t) { task.info(t); },
      onProgress: function(v) { task.progress(v); },
      onError:    function(t) { anyerror = true; task.error(t); },
      onConflict: function(obj) { conflicts = obj; },
    },
    task.signal
  );

  if (exitcode === -3 && conflicts && conflicts.c && conflicts.c.length > 0)
  {
    task.finish(false, '\u26A0\uFE0F ' + conflicts.c.length + ' ' + T('name(s) already taken\u2026'));
    DismissBackgroundTask(task.id, false);

    // `todir` is empty on purpose: a restore's destination comes from
    // its own `.deleted` name, and the server ignores the field for this
    // operation rather than letting a client choose where a restore
    // lands.
    await ShowConflictDialog(conflicts.c, 'undelete', '', files);
    return;
  }

  if (exitcode === -2 || task.signal.aborted) {
    task.finish(false, '\u26D4 ' + T('Cancelled'));
  } else if (exitcode === 0 && !anyerror) {
    task.finish(true, successmessage);
    // Re-scan the Recycle Bin to reflect the updated list.
    ShowRecycleBin();
  } else {
    OfferBatchRetry(task, function(paths)
    {
      RunUndelete(paths, title, successmessage);
    });
    task.finish(false, '\u26A0\uFE0F ' + T('Finished with errors'));
  }
}

// The Recycle Bin's own toolbar. `act.`-style names, not `menu.`: these
// buttons live inside the overlay and must not dismiss it — both actions
// re-scan the view in place when they finish.
RegisterActions({
  'recyclebin.restoreall': function() { RecycleBinRestoreAll(); },
  'recyclebin.empty':      function() { RecycleBinEmpty(); },
});

async function RecycleBinRestoreAll()
{
  let screen = E('.RecycleBinScreen');
  if (!screen) return;

  // Sourced from the filtered DATA rather than the rendered rows — see
  // the comment in RecycleBinEmpty. "Restore All (N)" must restore all
  // N even when the render cap means fewer than N rows are on screen.
  if (!gRecycleBinEntries) return;

  let paths = gRecycleBinEntries
    .filter(TrashEntryMatchesFilters)
    .map(function(e) { return e.current_path; });

  if (!paths.length) return;

  if (!state.canwrite)
  {
    RequireAuth(RecycleBinRestoreAll);
    return;
  }

  await RunUndelete(
    paths,
    T('Restoring') + ' ' + paths.length + ' ' + T('file(s)'),
    '\u2705 ' + T('All items restored')
  );
}

