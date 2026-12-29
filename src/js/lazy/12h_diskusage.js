import { alreadydeleted } from '../00_globals.js';
import { E, HumanBytes } from '../03_utils.js';
import { AddHandler, EncodeEntities, HTMLToDOM } from '../04_dom.js';
import { BatchBackground, StreamAPI, TreeBackground } from '../05_api.js';
import { CloseModal, CloseThisPopup, OpenModal, Popup } from '../06_popup.js';
import { RequireAuth } from '../08_sort_view.js';
import { BuildDeletePreviewHTML, PermanentDeleteFiles } from '../10_fileops.js';
import { OpenStreamingTask } from '../11_streamtask.js';
import { ProgressPanel } from '../11a_progress.js';
import { OfferBatchRetry, RefreshCurrentFolder } from '../16_panes.js';
import { state } from '../state.js';

// ====================================================================
// Disk Usage — the ranked bar chart overlay.
//
// Registered as a modal and deliberately NOT given the `FullScreen`
// class: `OnHotkey` uses that class to decide a keystroke belongs to
// the slideshow.
//
// It carries its OWN selection model (`gDiskUsageSelected`) rather than
// reusing `gSelection`, because its rows are drill-down targets in a
// tree the file list is not currently showing. The abort controller is
// load-bearing — closing the overlay must stop the walk, or the server
// keeps walking a tree for a listing nobody will receive.
// ====================================================================
// ====================================================================
// Disk Usage — full-screen ranked bar chart of how much space each
// immediate child of a directory uses (folders are summed recursively
// server-side). Registered as a modal (NOT class "FullScreen") so the
// slideshow's arrow-key hotkeys in OnHotkey() are not triggered, and
// Escape closes it via the modal stack.
// --------------------------------------------------------------------
let gDiskUsagePath = '/';

// Filenames (relative to gDiskUsagePath) currently ticked in the Disk Usage
// view. Reset on every render of DiskUsage(); see DiskUsageSyncSelection.
let gDiskUsageSelected = new Set();

// Raw entries from the last DiskUsage API response, keyed by filename.
// Used by DiskUsagePermDelete to look up sizes for the confirmation table.
let gDiskUsageEntries = {};

// Abort handle for the in-flight disk-usage walk, so closing the overlay
// or drilling elsewhere actually stops the server walking the tree.
let gDiskUsageController = null;

// `refresh` measures again instead of using the totals the server
// remembers from earlier visits.
export async function DiskUsage(path, refresh)
{
  // currentpath tracks the active pane's folder in dual-pane mode, so
  // the menu acts on whichever pane the user last focused.
  if (path === undefined || path === null)
  {
    path = state.currentpath;
  }

  // Close any existing Disk Usage overlay before opening a new one
  // (drill-in / up reuse this path).
  CloseDiskUsage();

  gDiskUsagePath = path;

  // Every (re)render starts with an empty selection: drill-in, go-up, and
  // the post-delete recompute all reset it. The set holds filenames
  // relative to gDiskUsagePath; absolute paths are derived on demand.
  gDiskUsageSelected = new Set();

  let overlay = HTMLToDOM(
    `<div class="DiskUsageScreen">
      <div class="DiskUsageHeader">
        <input type="checkbox" class="DiskUsageCheckAll" title="Select all">
        <a class="DiskUsageUp" title="Up one level">⬆️</a>
        <span class="DiskUsagePath"></span>
        <span class="DiskUsageTotal"></span>
        <a class="DiskUsageRescan" title="Measure again">🔄</a>
        <a class="DiskUsageExit" title="Exit (Esc)">🔚</a>
      </div>
      <div class="DiskUsageToolbar" hidden>
        <span class="DiskUsageSelCount">0 selected</span>
        <a class="DiskUsageTrash">🗑️ Move to Trash</a>
        <a class="DiskUsagePermDelete">💀 Delete Permanently</a>
      </div>
      <div class="DiskUsageProgress"></div>
      <div class="DiskUsageBody">
        <div class="DiskUsageSpinner">⏳ Calculating disk usage…</div>
      </div>
    </div>`
  ).firstElementChild;   // HTMLToDOM returns a DocumentFragment; appendChild
                         // would empty it, leaving the retained reference
                         // childless. Keep the actual element node instead so
                         // later querySelector / contains() calls work.

  document.body.appendChild(overlay);

  // Register on the modal stack: Escape -> CloseTopModal closes us, and
  // the slideshow keybindings (gated on ".FullScreen") never fire.
  OpenModal(overlay, null);

  overlay.querySelector('.DiskUsageExit').onclick = function()
  {
    CloseDiskUsage();
  };

  overlay.querySelector('.DiskUsageUp').onclick = function()
  {
    let parent = DiskUsageParentPath(gDiskUsagePath);

    if (parent !== null)
    {
      DiskUsage(parent);
    }
  };

  overlay.querySelector('.DiskUsageRescan').onclick = function()
  {
    DiskUsage(gDiskUsagePath, 1);
  };

  // Header select-all toggles every row's checkbox, then re-syncs. Reads
  // checkboxes at click time, so it is a no-op while the spinner shows.
  overlay.querySelector('.DiskUsageCheckAll').addEventListener('change', function()
  {
    let checked = this.checked;

    for (let box of overlay.querySelectorAll('.DiskUsageCheck'))
    {
      box.checked = checked;
    }

    DiskUsageSyncSelection(overlay);
  });

  // Toolbar actions read gDiskUsageSelected at click time, so they can be
  // wired here against the initial (hidden) toolbar markup.
  overlay.querySelector('.DiskUsageTrash').onclick = function()
  {
    DiskUsageTrash();
  };

  overlay.querySelector('.DiskUsagePermDelete').onclick = function()
  {
    DiskUsagePermDelete();
  };

  overlay.querySelector('.DiskUsagePath').innerText = path;

  // Cancelling. `du` over a home directory can run for a long time, and
  // the only way to stop it used to be closing the tab: the request had
  // no abort signal, so exiting the overlay left the server walking a
  // tree nobody was waiting on. Aborting the fetch closes the response
  // channel, which is what the walk watches to stop.
  gDiskUsageController = new AbortController();
  let mycontroller     = gDiskUsageController;

  let entries   = [];
  let total     = 0;
  let age       = 0;
  let painted   = 0;
  let lastpaint = 0;

  // Repaint from what has arrived. Directories are measured one at a
  // time and each can be slow, so the partial answer is genuinely
  // useful — and because the view is sorted largest-first, the entries
  // worth seeing tend to appear early.
  function Repaint(force)
  {
    let now = Date.now();

    if (!force && (entries.length === painted || now - lastpaint < 300))
    {
      return;
    }

    painted   = entries.length;
    lastpaint = now;

    // Sorted here rather than on the server: the server cannot know an
    // entry is the largest until it has measured every sibling, which
    // is exactly the wait this is removing.
    let sorted = entries.slice().sort((a, b) => b.size - a.size);

    RenderDiskUsageInto(overlay, sorted, total);
  }

  let progress = ProgressPanel();

  overlay.querySelector('.DiskUsageProgress').appendChild(progress.el);

  let exitcode = await StreamAPI(
    '/_fileapi/diskusage',
    { path: path, stream: 1, refresh: refresh ? 1 : 0 },
    {
      onInfo: function(text)
      {
        let spinner = overlay.querySelector('.DiskUsageSpinner');

        if (spinner)
        {
          spinner.innerText = '⏳ ' + text;
        }
      },

      onProgress: progress.update,

      onResults: function(rows)
      {
        for (let e of rows)
        {
          entries.push(e);
          total += e.size || 0;
        }

        overlay.querySelector('.DiskUsageTotal').innerText =
          'Total so far: ' + HumanBytes(total);

        Repaint(false);
      },

      onSummary: function(fields)
      {
        if (typeof fields.total === 'number')
        {
          total = fields.total;
        }

        age = fields.age || 0;
      },
    },
    mycontroller.signal
  );

  if (mycontroller === gDiskUsageController)
  {
    gDiskUsageController = null;
  }

  // The user may have closed the overlay or drilled elsewhere while we
  // awaited the response; bail if our overlay is gone or superseded.
  if (!document.body.contains(overlay))
  {
    return;
  }

  progress.hide();

  if (exitcode !== 0 && !entries.length)
  {
    overlay.querySelector('.DiskUsageBody').innerHTML =
      '<div class="DiskUsageEmpty">Could not read this folder.</div>';
    return;
  }

  overlay.querySelector('.DiskUsageTotal').innerText = 'Total: ' + HumanBytes(total)
    + (age >= 60 ? ' · measured ' + Math.floor(age / 60) + ' min ago' : '');

  Repaint(true);
}

// --------------------------------------------------------------------
// Paints the sorted entries into the overlay and wires the row
// handlers.
//
// Called repeatedly as results stream in, so everything it touches is
// rebuilt from `entries` rather than accumulated — a half-updated
// gDiskUsageEntries would let the delete confirmation quote a size for
// a row that is no longer on screen.
function RenderDiskUsageInto(overlay, entries, total)
{
  let body = overlay.querySelector('.DiskUsageBody');

  // Ticked rows must survive a repaint: the walk continues while the
  // user is picking things to delete.
  let checked = new Set(gDiskUsageSelected);

  gDiskUsageEntries = {};

  for (let e of entries)
  {
    gDiskUsageEntries[e.filename] = e;
  }

  body.innerHTML = RenderDiskUsage(entries, total);

  // Wire directory rows for drill-in. Using data-name + a handler (vs
  // inline onclick) avoids quoting/injection issues with odd filenames.
  for (let row of overlay.querySelectorAll('.DiskUsageRow.DiskUsageDir'))
  {
    row.onclick = function()
    {
      DiskUsageDrill(this.getAttribute('data-name'));
    };
  }

  // Wire row checkboxes. The click handler stops propagation so ticking a
  // box on a directory row never also drills in; the change handler
  // re-syncs selection (fires for both mouse and keyboard toggles).
  for (let box of overlay.querySelectorAll('.DiskUsageCheck'))
  {
    if (checked.has(box.getAttribute('data-name')))
    {
      box.checked = true;
    }

    box.addEventListener('click', function(ev)
    {
      ev.stopPropagation();
    });

    box.addEventListener('change', function()
    {
      DiskUsageSyncSelection(overlay);
    });
  }

  DiskUsageSyncSelection(overlay);
}

// --------------------------------------------------------------------
function RenderDiskUsage(entries, total)
{
  if (!entries || !entries.length)
  {
    return '<div class="DiskUsageEmpty">This folder is empty.</div>';
  }

  // Entries arrive sorted largest-first, so entries[0] is the longest
  // bar. Guard against an all-zero folder.
  let max  = entries[0].size || 1;
  let rows = [];

  for (let e of entries)
  {
    let isdir  = (e.flags & 0x01) !== 0;   // FileEntry::IS_DIR
    let issym  = (e.flags & 0x04) !== 0;   // FileEntry::IS_SYMLINK
    let icon   = issym ? '🔗' : (isdir ? '📁' : '📄');
    let pct    = total > 0 ? Math.round((e.size / total) * 100) : 0;
    let barpct = Math.max(1, Math.round((e.size / max) * 100));
    let name   = EncodeEntities(e.filename);

    rows.push(
      `<div class="DiskUsageRow${isdir ? ' DiskUsageDir' : ''}" data-name="${name}">
        <input type="checkbox" class="DiskUsageCheck" data-name="${name}">
        <span class="DiskUsageName">${icon} ${name}</span>
        <span class="DiskUsageBarTrack"><span class="DiskUsageBar" style="width: ${barpct}%"></span></span>
        <span class="DiskUsageSize">${HumanBytes(e.size)}</span>
        <span class="DiskUsagePct">${pct}%</span>
      </div>`
    );
  }

  return rows.join('');
}

// --------------------------------------------------------------------
function DiskUsageDrill(filename)
{
  if (!filename)
  {
    return;
  }

  let base = gDiskUsagePath.endsWith('/') ? gDiskUsagePath : gDiskUsagePath + '/';
  DiskUsage(base + filename);
}

// --------------------------------------------------------------------
// Returns the parent of a "/a/b/c" style path, or null at the root.
function DiskUsageParentPath(path)
{
  if (!path || path === '/' || path === '')
  {
    return null;
  }

  let trimmed = path.replace(/\/+$/, '');         // drop trailing slashes
  let idx     = trimmed.lastIndexOf('/');

  if (idx <= 0)
  {
    return '/';
  }

  return trimmed.substring(0, idx);
}

// --------------------------------------------------------------------
function CloseDiskUsage()
{
  // Closing the view is the cancel affordance. Without this the fetch
  // stayed open and the server kept walking a subtree whose result had
  // nowhere left to go.
  if (gDiskUsageController)
  {
    gDiskUsageController.abort();
    gDiskUsageController = null;
  }

  let el = E('.DiskUsageScreen');

  if (el)
  {
    // CloseModal pops the stack entry AND removes the element.
    CloseModal(el);
  }
}

// --------------------------------------------------------------------
// Rebuild gDiskUsageSelected from the checked row boxes, then update the
// toolbar (count + visibility) and the header select-all tri-state.
function DiskUsageSyncSelection(overlay)
{
  if (!overlay)
  {
    overlay = E('.DiskUsageScreen');
  }

  if (!overlay)
  {
    return;
  }

  let boxes        = overlay.querySelectorAll('.DiskUsageCheck');
  let checkedcount = 0;

  gDiskUsageSelected = new Set();

  for (let box of boxes)
  {
    if (box.checked)
    {
      gDiskUsageSelected.add(box.getAttribute('data-name'));
      checkedcount++;
    }
  }

  let toolbar = overlay.querySelector('.DiskUsageToolbar');
  let count   = overlay.querySelector('.DiskUsageSelCount');
  let all     = overlay.querySelector('.DiskUsageCheckAll');

  if (checkedcount > 0)
  {
    toolbar.removeAttribute('hidden');
    count.innerText = checkedcount + ' selected';
  }
  else
  {
    toolbar.setAttribute('hidden', '');
  }

  all.checked       = (boxes.length > 0 && checkedcount === boxes.length);
  all.indeterminate = (checkedcount > 0 && checkedcount < boxes.length);
}

// --------------------------------------------------------------------
// Absolute paths for the current selection, in the same form
// GetSelectedFilePaths() produces and /_fileapi/delete expects.
function DiskUsageSelectedPaths()
{
  let base  = (gDiskUsagePath === '/' || gDiskUsagePath.endsWith('/'))
            ? gDiskUsagePath
            : gDiskUsagePath + '/';
  let files = [];

  for (let name of gDiskUsageSelected)
  {
    files.push((base + name).normalize('NFC'));
  }

  return files;
}

// --------------------------------------------------------------------
// After a successful delete: refresh the underlying browser (so it is not
// stale on exit) and recompute the scan (bars/total update, selection
// resets on render).
async function DiskUsageAfterDelete()
{
  await RefreshCurrentFolder();
  DiskUsage(gDiskUsagePath);
}

// --------------------------------------------------------------------
// Move to Trash: soft-delete (reversible). Acts immediately, mirroring
// the main toolbar's delete. WRITE-gated via RequireAuth.
async function DiskUsageTrash(files)
{
  if (!files)
  {
    files = DiskUsageSelectedPaths().filter(x => !alreadydeleted.has(x));
  }

  if (!files.length)
  {
    return;
  }

  if (!state.canwrite)
  {
    RequireAuth(function() { DiskUsageTrash(); });
    return;
  }

  let task = OpenStreamingTask(
    `Moving ${files.length} file(s) to trash`,
    '#3d0000',
    {}
  );

  let anyerror = false;

  let exitcode = await StreamAPI(
    '/_fileapi/delete',
    { files: files, background: BatchBackground(files.length) },
    {
      onJob:    function(id) { task.jobid = id; },
      onInfo:  function(t) { task.info(t); },
      onProgress: function(v) { task.progress(v); },
      onError: function(t) { anyerror = true; task.error(t); },
    },
    task.signal
  );

  if (exitcode === -2 || task.signal.aborted) {
    task.finish(false, '⛔ Cancelled');
  } else if (exitcode === 0 && !anyerror) {
    alreadydeleted.extend(files);
    task.finish(true, '✅ Moved to trash');
    await DiskUsageAfterDelete();
  } else {
    OfferBatchRetry(task, DiskUsageTrash);
    task.finish(false, '⚠️ Finished with errors');
  }
}

// --------------------------------------------------------------------
// Delete Permanently: irreversible. Shows the same ⚠️ confirmation as
// DeleteFile()'s permanent branch before acting. WRITE-gated.
async function DiskUsagePermDelete()
{
  let files = DiskUsageSelectedPaths();

  if (!files.length)
  {
    return;
  }

  if (!state.canwrite)
  {
    RequireAuth(function() { DiskUsagePermDelete(); });
    return;
  }

  let stripdir = gDiskUsagePath === '/' ? '/' : gDiskUsagePath.replace(/\/+$/, '') + '/';

  // Build size lookup from gDiskUsageEntries
  let sizeMap = {};
  let dirSet  = new Set();
  for (let name of gDiskUsageSelected)
  {
    let entry = gDiskUsageEntries[name];
    if (entry)
    {
      sizeMap[name] = entry.size;

      // FileEntry::IS_DIR, the same bit the rows above are drawn from.
      if ((entry.flags & 0x01) !== 0) { dirSet.add(name); }
    }
  }

  let popupclass = Popup(
    `<div class="Pad50 Raised" style="border: 0.1em outset #aaa; width: max-content; min-width: 20em;">
      <div>
        <div class="Center Size300">
          ⚠️
        </div>
        <p>
          Are you sure that you want to permanently delete?
        </p>
        <p>
          Once this is done, your files will be gone forever.
        </p>
      </div>
        <div class="PermanentDeleteFileList" style="max-height:400px; overflow-y:auto; overflow-x:auto; border:1px solid var(--border, #888); margin:0.5em 0; padding:0.3em 0.5em; font-size:100%; background:var(--surface, #f5f5f5); border-radius:4px;">
          ${BuildDeletePreviewHTML(files, stripdir, sizeMap, dirSet)}
        </div>
      <div class="Pad50">
        <div class="ButtonBar">
          <a class="Color1 PermanentDeleteButton" style="width: 16em;">
            Yes, permanently delete
          </a>
          <button type="button" data-action="popup.close" style="width: 16em;">
            Back
          </button>
        </div>
      </div>
    </div>`,
    { closeonmouseout: 0, width: 'auto' }
  );

  AddHandler(
    '.PermanentDeleteButton',
    'click',
    async function()
    {
      // Close confirmation BEFORE showing streaming overlay
      CloseThisPopup(popupclass);

      let task = OpenStreamingTask(
        `Permanently deleting ${files.length} file(s)`,
        '#3d0000',
        {}
      );

      let anyerror = false;

      let exitcode = await StreamAPI(
        '/_fileapi/delete',
        { files: files, permanentdelete: 1, background: TreeBackground(files) },
        {
          onJob:    function(id) { task.jobid = id; },
          onInfo:  function(t) { task.info(t); },
          onProgress: function(v) { task.progress(v); },
          onError: function(t) { anyerror = true; task.error(t); },
        },
        task.signal
      );

      if (exitcode === -2 || task.signal.aborted) {
        task.finish(false, '⛔ Cancelled');
      } else if (exitcode === 0 && !anyerror) {
        alreadydeleted.extend(files);
        task.finish(true, '✅ Permanently deleted');
        await DiskUsageAfterDelete();
      } else {
        // No second confirmation on retry: the user confirmed these
        // exact paths in the popup moments ago, and PermanentDeleteFiles'
        // own retry path skips it for the same reason.
        OfferBatchRetry(task, PermanentDeleteFiles);
        task.finish(false, '⚠️ Finished with errors');
      }
    }
  );
}
