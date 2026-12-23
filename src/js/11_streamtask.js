import { gBackgroundTasks } from './00_globals.js';
import { T } from './00b_i18n.js';
import { E, ETAText, Q } from './03_utils.js';
import { EncodeEntities, HTMLToDOM } from './04_dom.js';
import { API } from './05_api.js';
import { CloseThisPopup } from './06_popup.js';
import { Toast } from './07_search.js';
import { RenderBackgroundTasksList } from './15_render.js';
import { RefreshCurrentFolder } from './16_panes.js';
import { state } from './state.js';

// ====================================================================
// The streaming-task overlay and the background-task tray: every
// long-running operation (delete, move, convert, archive, rsync, send…)
// streams its NDJSON progress into the overlay built here.
//
// Split out of 11_peers.js, which owned it for historical reasons, when
// the peer code moved to the on-demand bundle (src/js/lazy/): this half is reached from nearly every module and must be
// in index.js; the peer half is reached from two menu items.
// Hard cap on the number of <div> rows retained in a .StreamLog. Without
// this, an rsync of 100k+ files (one stdout line per file) would grow the
// DOM unbounded and freeze the page. 2000 lines is enough scrollback to
// diagnose errors at the end of a transfer; older lines are dropped.
const MAX_STREAM_LOG_ROWS = 2000;

// Matches an rsync progress sample. Two shapes are common:
//   -P:                "       524,288  50%  100.00kB/s    0:00:01"
//   --info=progress2:  "         1.23M  10%   89.27kB/s    0:00:02"
// Leading whitespace, byte count (comma-grouped int or decimal with
// optional SI suffix K/M/G/T/P), 0-100%, then more text. ndjson.shiba
// splits these on \r so they arrive as a dense stream of stdout lines
// on big transfers — many per file. They are transient overwrites of
// the same logical line, so we surface only the most recent one in the
// status banner and skip the persistent log entirely.
const RSYNC_PROGRESS_RE = /^\s*[\d,]+(?:\.\d+)?[KMGTP]?\s+\d{1,3}%\s+/;

// Minimum wall-clock gap between two ETA samples. The bar and the
// percentage still repaint on every update; only the sliding window the
// remaining-time estimate is derived from is throttled.
//
// The estimate is (100 - p) / rate, and rate comes from how far apart in
// TIME two samples are — so it is only meaningful when the samples are
// spaced by the work, not by the transport. Reattaching to a background
// job replays its retained log at once, which without this would feed
// hundreds of samples spanning milliseconds into that window and report
// "~0s" for a transcode with ten minutes left. ffmpeg emits a couple of
// progress lines a second, so this drops nothing in the live case.
const ETA_SAMPLE_MIN_MS = 400;

//=====================================================================
// One per-file row of the streaming overlay's checklist.
//
// Returns the entry record `OpenStreamingTask` keeps: the row element
// plus the pieces `StreamApplyProgress` and `setFileState` write into,
// sliding sample window the ETA is derived from. `withBar` is opt-in —
// only a task that can compute a percentage (transcode parses ffmpeg's
// frame count) asks for one, so log-only overlays like rsync and
// compress get the mark and the name alone.
function StreamFileRow(label, withBar)
{
  let row       = document.createElement('div');
  row.className = 'StreamFileRow';

  let mark         = document.createElement('span');
  mark.className   = 'StreamFileMark';
  mark.textContent = '⏳';

  let name         = document.createElement('span');
  name.className   = 'StreamFileName';
  name.textContent = label;

  row.appendChild(mark);
  row.appendChild(name);

  let fill = null;
  let pct  = null;
  let eta  = null;

  if (withBar)
  {
    let bar       = document.createElement('span');
    bar.className = 'StreamFileBar';

    fill           = document.createElement('span');
    fill.className = 'StreamFileBarFill';
    bar.appendChild(fill);

    pct             = document.createElement('span');
    pct.className   = 'StreamFilePct';
    pct.textContent = '';

    eta             = document.createElement('span');
    eta.className   = 'StreamFileETA';
    eta.textContent = '';

    row.appendChild(bar);
    row.appendChild(pct);
    row.appendChild(eta);
  }

  return { row: row, mark: mark, fill: fill, pct: pct, eta: eta, samples: [], percent: 0 };
}

//=====================================================================
// The set-wide "Total" row at the bottom of the checklist.
//
// Same shape as a file row minus the per-file bookkeeping: it always
// has a bar, its mark is Σ rather than a state, and its percent starts
// at 0% rather than blank because it is meaningful from the first
// sample.
function StreamTotalRow()
{
  let row       = document.createElement('div');
  row.className = 'StreamFileRow StreamTotalRow';

  let mark         = document.createElement('span');
  mark.className   = 'StreamFileMark';
  mark.textContent = 'Σ';

  let name         = document.createElement('span');
  name.className   = 'StreamFileName';
  name.textContent = 'Total';

  let bar       = document.createElement('span');
  bar.className = 'StreamFileBar';

  let fill       = document.createElement('span');
  fill.className = 'StreamFileBarFill';
  bar.appendChild(fill);

  let pct         = document.createElement('span');
  pct.className   = 'StreamFilePct';
  pct.textContent = '0%';

  let eta         = document.createElement('span');
  eta.className   = 'StreamFileETA';
  eta.textContent = '';

  row.appendChild(mark);
  row.appendChild(name);
  row.appendChild(bar);
  row.appendChild(pct);
  row.appendChild(eta);

  return { row: row, fill: fill, pct: pct, eta: eta, samples: [] };
}

//=====================================================================
// Paints a progress entry — a file row or the Total row — to `percent`.
//
// Sets the bar width and the percent text, then derives an ETA from a
// sliding window of the last ten (timestamp, percent) samples:
// remaining = (100 − p) / rate, averaged over the window to smooth the
// per-flush jitter. Blank until two samples span real time with a
// positive rate, and cleared at 100%.
//
// Top-level rather than a closure inside `OpenStreamingTask` for the
// reason `ETAText` (03_utils.js) is: this is arithmetic over an entry
// record, and it does not need the overlay to exist.
function StreamApplyProgress(entry, percent)
{
  if (!entry || !entry.fill)
  {
    return;
  }

  let p = Math.max(0, Math.min(100, percent));

  entry.fill.style.width = p.toFixed(1) + '%';

  if (entry.pct)
  {
    entry.pct.textContent = Math.round(p) + '%';
  }

  if (!entry.eta)
  {
    return;
  }

  let now      = Date.now();
  let previous = entry.samples[entry.samples.length - 1];

  // Throttled: the bar and the percentage still repaint on every
  // update, and only the window the estimate is derived from is
  // sampled at a floor. Reattaching to a background job replays its
  // retained log at once, which would otherwise feed hundreds of
  // samples spanning milliseconds into that window and report "~0s"
  // for a transcode with ten minutes left.
  if (!previous || now - previous.t >= ETA_SAMPLE_MIN_MS)
  {
    entry.samples.push({ t: now, p: p });

    if (entry.samples.length > 10)
    {
      entry.samples.shift();
    }
  }

  let first = entry.samples[0];
  let last  = entry.samples[entry.samples.length - 1];
  let dp    = last.p - first.p;
  let dt    = last.t - first.t;

  if (p >= 100)
  {
    entry.eta.textContent = '';
  } else if (entry.samples.length >= 2 && dt > 0 && dp > 0)
  {
    let ratePerMs = dp / dt;                 // percent per millisecond
    entry.eta.textContent = ETAText((100 - p) / ratePerMs / 1000);
  }
}

//=====================================================================
// Recomputes the set-wide Total row.
//
// Total percent is the mean of every file's current percent — each file
// equal-weighted, with completed and errored files counting as 100 so
// the bar can reach the end once all are processed. The aggregate ETA
// reuses the same windowed-rate estimate, so as later files start it
// naturally covers everything still to go rather than only the file in
// flight.
function StreamUpdateTotal(totalRow, fileRows)
{
  if (!totalRow || !fileRows.length)
  {
    return;
  }

  let sum = 0;

  for (let entry of fileRows)
  {
    sum += entry.percent;
  }

  StreamApplyProgress(totalRow, sum / fileRows.length);
}

//=====================================================================
// Coalesces a streamed line into status-banner text: one line,
// whitespace collapsed, capped so a single enormous stdout line cannot
// push the rest of the overlay off screen.
function StreamStatusText(text)
{
  let one = String(text || '').replace(/\s+/g, ' ').trim();

  if (one.length > 200)
  {
    one = one.substring(0, 200) + '…';
  }

  return one;
}

//=====================================================================
// The streaming overlay's log sink.
//
// Owns the pending-row queue, the pending status line and the
// animation-frame flush that drains both. Lifted out of
// `OpenStreamingTask` because it is a self-contained buffer over two
// elements: nothing in here knows about files, progress bars or the
// job the overlay is watching.
//
// Coalescing is load-bearing, not an optimisation. `rsync -P` emits a
// dense stream of progress samples — many per file — and each is a
// transient overwrite rather than a real log line. Written straight
// through, a large transfer would be tens of thousands of DOM
// insertions a second.
//
// `isFinished` is a callback rather than a value because the caller
// flips that flag after this is constructed, and a finished overlay
// must stop accepting lines.
function StreamLogSink(logel, statusel, isFinished)
{
  let pendingRows   = [];      // [{ text, cssclass }] queued log lines
  let pendingStatus = null;    // { text, cssclass } — most recent status to show
  let rafScheduled  = false;

  function scheduleFlush()
  {
    if (rafScheduled || isFinished())
    {
      return;
    }
    rafScheduled = true;
    requestAnimationFrame(flush);
  }

  function flush()
  {
    rafScheduled = false;

    if (!pendingRows.length && !pendingStatus)
    {
      return;
    }

    if (pendingRows.length)
    {
      let nearbottom = logel.scrollHeight - logel.scrollTop - logel.clientHeight < 80;
      let frag = document.createDocumentFragment();

      for (let item of pendingRows)
      {
        let row = document.createElement('div');
        row.className = 'StreamRow' + (item.cssclass ? ' ' + item.cssclass : '');
        row.textContent = item.text;
        frag.appendChild(row);
      }

      logel.appendChild(frag);
      pendingRows.length = 0;

      while (logel.childElementCount > MAX_STREAM_LOG_ROWS)
      {
        logel.removeChild(logel.firstChild);
      }

      if (nearbottom)
      {
        logel.scrollTop = logel.scrollHeight;
      }
    }

    if (pendingStatus)
    {
      statusel.textContent = '⏳ ' + pendingStatus.text;
      statusel.className   = 'StreamStatus' + (pendingStatus.cssclass ? ' ' + pendingStatus.cssclass : '');
      pendingStatus = null;
    }
  }

  function enqueue(text, cssclass, pulseText)
  {
    if (isFinished())
    {
      return;
    }

    // rsync -P emits a dense stream of progress samples per file; each is
    // a transient overwrite, not a real log line. Route them to the
    // status banner only so .StreamLog stays bounded on big transfers.
    if (cssclass === 'StreamStdout' && RSYNC_PROGRESS_RE.test(text))
    {
      let s = StreamStatusText(text);
      if (s)
      {
        pendingStatus = { text: s, cssclass: cssclass };
        scheduleFlush();
      }
      return;
    }

    pendingRows.push({ text: text, cssclass: cssclass });

    let s = StreamStatusText(pulseText !== undefined ? pulseText : text);
    if (s)
    {
      pendingStatus = { text: s, cssclass: cssclass };
    }

    scheduleFlush();
  }

  return { enqueue: enqueue, flush: flush };
}

//=====================================================================
// Moves one checklist row to `state` — 'pending' | 'active' | 'done' |
// 'error' — and folds the change into the Total row.
//
// A finished OR errored file is "processed": both count as 100% toward
// the aggregate, so the Total bar can reach the end once every file is
// handled. A finished file's own bar snaps to 100% because ffmpeg's
// final frame line can lag completion; an errored row keeps its red
// partial bar, which is the more honest picture of it, while still
// contributing 100% to the total because no work is left on it.
function StreamSetFileState(fileRows, totalRow, index, state)
{
  let entry = fileRows[index];
  if (!entry)
  {
    return;
  }

  let marks = { pending: '⏳', active: '🔄', done: '✅', error: '❌' };
  entry.mark.textContent = marks[state] || '⏳';
  entry.row.className     = 'StreamFileRow StreamFile-' + state;

  // A finished OR errored file is "processed" — count it as 100% for the
  // Total row so the aggregate bar can reach the end once every file is
  // handled. The finished file's own bar snaps to 100% (ffmpeg's final
  // frame line can lag completion); an errored row keeps its red partial
  // bar but still contributes 100% to the total (no work left on it).
  if (state === 'done' && entry.fill)
  {
    entry.fill.style.width = '100%';
    if (entry.pct) { entry.pct.textContent = '100%'; }
    if (entry.eta) { entry.eta.textContent = ''; }
  }

  if ((state === 'done' || state === 'error') && entry.fill)
  {
    entry.percent = 100;
    StreamUpdateTotal(totalRow, fileRows);
  }

  if (state === 'active')
  {
    entry.row.scrollIntoView({ block: 'nearest' });
  }
}

//=====================================================================
// Paints one checklist row's percentage bar, and refreshes the Total.
function StreamSetFileProgress(fileRows, totalRow, index, percent)
{
  let entry = fileRows[index];
  if (!entry || !entry.fill)
  {
    return;
  }

  entry.percent = Math.max(0, Math.min(100, percent));
  StreamApplyProgress(entry, entry.percent);
  StreamUpdateTotal(totalRow, fileRows);
}

//=====================================================================
// The streaming overlay's own markup.
//
// Three controls, and which of them is visible is the overlay's whole
// state machine: Cancel and Minimize while it runs, Back once it has
// finished.
function StreamOverlayHTML(title, bgcolor)
{
  return `<div class="FullScreen StreamingTask" style="background-color: ${bgcolor || '#222'};">
      <h2>${EncodeEntities(title)}</h2>
      <div class="StreamStatus">⏳ Starting…</div>
      <div class="StreamFileList" style="display: none;"></div>
      <div class="StreamLog" tabindex="0"></div>
      <div class="ButtonBar">
        <a class="Color5 StreamCancel">⛔ ${T('Cancel')}</a>
        <a class="Color2 StreamMinimize" title="Run in background — view it later under ⚙ Tasks">🗕 Minimize</a>
        <a class="StreamClose" style="display: none;">${T('Back')}</a>
      </div>
    </div>`;
}

//=====================================================================
// Builds the optional per-file checklist shown above the log.
//
// When the caller passes `files` (an array of display labels), each
// gets a row with a status mark (⏳ pending → 🔄 active → ✅ done /
// ❌ error) that `setFileState` updates as the task walks the list, so
// the user can see which files are finished at a glance without
// reading the log.
//
// `withBars` is opt-in: only a task that can compute a percentage
// (transcode parses ffmpeg's frame count) asks for one, so log-only
// overlays like rsync and compress are unchanged.
function StreamBuildChecklist(filelistel, files, withBars)
{
  let fileRows = [];
  let totalRow = null;

  if (!files || !files.length)
  {
    return { fileRows: fileRows, totalRow: totalRow };
  }

  let frag = document.createDocumentFragment();

  for (let i = 0; i < files.length; i++)
  {
    let entry = StreamFileRow(files[i], withBars);

    frag.appendChild(entry.row);
    fileRows.push(entry);
  }

  // Set-wide "Total" row at the bottom: one bar + ETA covering every
  // file. Only meaningful with 2+ files — a single file's own bar
  // already IS the total — and only when per-file bars are shown at
  // all.
  if (withBars && files.length > 1)
  {
    totalRow = StreamTotalRow();
    frag.appendChild(totalRow.row);
  }

  filelistel.appendChild(frag);
  filelistel.style.display = '';

  return { fileRows: fileRows, totalRow: totalRow };
}

//=====================================================================
// Binds the overlay's three buttons.
//
// Its own function because `OpenStreamingTask` had crossed the 250-line
// ceiling `scripts/check-bundle.sh` enforces, and because all three
// handlers need the finished `task` record — Cancel reads `task.jobid`,
// which is set from the stream's own `{"t":"j"}` line and is null for an
// ordinary streaming task.
function StreamWireOverlayButtons(task, controller, refreshOnClose)
{
  task.cancelel.addEventListener('click', function()
  {
    // A background job does NOT stop when the response stream ends —
    // that is the whole point of it — so aborting the fetch would leave
    // the transcode running while the UI claimed it was cancelled.
    // Tell the server instead, and let the job's own completion line
    // close the overlay.
    if (task.jobid)
    {
      API('/_fileapi/jobs', { action: 'cancel', id: task.jobid });
    }

    controller.abort();
    task.statusel.textContent      = '⛔ Cancelled';
    task.cancelel.style.display    = 'none';
    task.minimizeel.style.display  = 'none';
    task.closeel.style.display     = '';
  });

  task.minimizeel.addEventListener('click', function()
  {
    MinimizeBackgroundTask(task.id);
  });

  task.closeel.addEventListener('click', function()
  {
    DismissBackgroundTask(task.id, refreshOnClose);
  });
}

// How long a self-closing overlay stays up after a clean finish.
// Long enough to read one line, short enough not to be in the way.
var STREAM_AUTOCLOSE_MS = 1500;

//=====================================================================
// Builds the fullscreen overlay used by long-running operations
// (rsync, transcode, compress, decompress, shell). Returns a small
// controller object the caller uses to append streamed lines and to
// flip from "running" (Cancel button) to "finished" (Close button).
export function OpenStreamingTask(title, bgcolor, options)
{
  options             = options || {};
  let refreshOnClose  = !!options.refreshOnClose;
  // Close by itself on a clean finish, after long enough to read the
  // result. For a ONE-item operation the full-screen overlay is all
  // cost and no information: it says "moved 1 file" over the top of the
  // folder the user is looking at, swallows every pointer event, and
  // waits to be dismissed by hand. Never set for a failure — an error
  // the user did not see is an error that did not happen, as far as
  // they know — and never for a multi-item run, where the per-file list
  // is the point.
  let autoclose       = !!options.autoclose;
  let controller      = new AbortController();

  // HTMLToDOM returns a DocumentFragment, which is emptied by
  // appendChild. Grab the actual element first so querySelector still
  // works after attach.
  let wrapper = HTMLToDOM(StreamOverlayHTML(title, bgcolor)).firstElementChild;

  document.body.appendChild(wrapper);

  let logel       = wrapper.querySelector('.StreamLog');
  let statusel    = wrapper.querySelector('.StreamStatus');
  let filelistel  = wrapper.querySelector('.StreamFileList');
  let cancelel    = wrapper.querySelector('.StreamCancel');
  let minimizeel  = wrapper.querySelector('.StreamMinimize');
  let closeel     = wrapper.querySelector('.StreamClose');

  // The optional per-file checklist — see StreamBuildChecklist.
  let checklist = StreamBuildChecklist(filelistel, options.files, !!options.progress);

  let fileRows = checklist.fileRows;
  let totalRow = checklist.totalRow;

  // Bound below, once `task` exists: the Cancel handler reads
  // `task.jobid`, which is only set when the operation turns out to be
  // a background job.
  // The log sink: a queue of pending rows plus the most recent status
  // line, drained once per animation frame.
  //
  // `finished` is read through a callback so the sink can see the flag
  // this function flips when the task ends.
  let finished = false;

  let sink    = StreamLogSink(logel, statusel, function() { return finished; });
  let enqueue = sink.enqueue;

  function updateTotal()
  {
    StreamUpdateTotal(totalRow, fileRows);
  }

  let task = {
    id:             ++state.gNextBackgroundTaskId,
    title:          title,
    bgcolor:        bgcolor,
    wrapper:        wrapper,
    cancelel:       cancelel,
    minimizeel:     minimizeel,
    closeel:        closeel,
    statusel:       statusel,
    minimized:      false,
    finished:       false,
    success:        null,
    summary:        '',
    refreshOnClose: refreshOnClose,
    startedAt:      Date.now(),

    signal:       controller.signal,
    controller:   controller,

    // Set from the `{"t":"j","id":…}` line when the operation runs as a
    // background job. Null for an ordinary streaming task, which is
    // what makes the Cancel branch above safe for both.
    jobid:        null,

    setStatus(text, cssclass)
    {
      statusel.textContent  = text;
      statusel.className    = 'StreamStatus' + (cssclass ? ' ' + cssclass : '');
    },

    // Update a file-checklist row (see options.files). state is one of
    // 'pending' | 'active' | 'done' | 'error'. No-op when no checklist was
    // built or the index is out of range.
    setFileState(index, state)
    {
      StreamSetFileState(fileRows, totalRow, index, state);
    },

    // Update a file row's percentage bar (see options.progress). Clamped
    // to 0–100; no-op when no bar was built or the index is out of range.
    // Also refreshes the set-wide Total row.
    setFileProgress(index, percent)
    {
      StreamSetFileProgress(fileRows, totalRow, index, percent);
    },

    // Add a recovery button to this task's button bar — "🔁 Retry N
    // failed" (OfferBatchRetry) and the whole-operation "🔁 Retry"
    // (OfferRetry).
    //
    // It goes before Back deliberately: Back dismisses the overlay and
    // refreshes the listing, and once that has happened the failure list
    // is gone from the screen, so the recovery action has to be reachable
    // without passing through it. One shot — the button removes itself on
    // click, so an impatient double-click cannot launch the work twice.
    addAction(label, handler)
    {
      // An action button is something to click, so the overlay must not
      // close itself out from under it (see `autoclose` above) — a
      // single-file move/copy would otherwise take its own "Open this
      // directory" button away 1.5s after it appeared.
      autoclose = false;

      let button          = document.createElement('a');
      button.className    = 'Color3 StreamAction';
      button.textContent  = label;

      button.addEventListener('click', function()
      {
        button.remove();
        handler();
      });

      closeel.parentNode.insertBefore(button, closeel);

      return button;
    },

    info(text)    { enqueue('ℹ️ '  + text, 'StreamInfo',   text); },
    stdout(text)  { enqueue(text,             'StreamStdout', text); },
    stderr(text)  { enqueue(text,             'StreamStderr', text); },
    error(text)   { enqueue('🚨 ' + text, 'StreamError',  text); },
    line(text, c) { enqueue(text, c, text); },

    finish(ok, summary)
    {
      // Drain any pending rows/status so the user doesn't lose the last
      // few lines of a transfer that completed before the next rAF.
      // Unconditional: the queue is the sink's own state now, and a
      // flush with nothing pending returns immediately.
      sink.flush();

      finished = true;
      task.finished = true;
      task.success  = !!ok;
      task.summary  = summary || (ok ? '✅ Finished' : '⚠️ Finished with errors');
      this.setStatus(task.summary,
        ok ? 'StreamOk' : 'StreamFailed');
      cancelel.style.display    = 'none';
      minimizeel.style.display  = 'none';
      closeel.style.display     = '';
      OnBackgroundTaskFinished(task);

      if (autoclose && ok)
      {
        setTimeout(function()
        {
          // Only if it is still the overlay we finished — the user may
          // have closed it, or reopened it for a retry, in the meantime.
          if (task.finished && task.wrapper && task.wrapper.parentNode)
          {
            DismissBackgroundTask(task.id, refreshOnClose);
          }
        }, STREAM_AUTOCLOSE_MS);
      }
    },

    // Re-open a finished overlay for a retry run (the rsync 🔁 Retry
    // button): swap in a fresh AbortController (a cancelled run's
    // controller is already aborted and cannot be reused), clear the log,
    // and flip the button set back from Close to Cancel/Minimize. No-op
    // unless the task actually finished.
    reset()
    {
      if (!finished)
      {
        return;
      }

      finished              = false;
      task.finished         = false;
      task.success          = null;
      task.summary          = '';
      task.startedAt        = Date.now();

      controller            = new AbortController();
      task.controller       = controller;
      task.signal           = controller.signal;
      task.jobid            = null;

      logel.innerHTML            = '';
      statusel.textContent       = '⏳ Starting…';
      statusel.className         = 'StreamStatus';
      cancelel.style.display     = '';
      minimizeel.style.display   = '';
      closeel.style.display      = 'none';

      // Reset the optional per-file checklist (transcode / convert use
      // it) so a retry starts from a clean slate: marks back to ⏳,
      // bars to 0%, ETA cleared, sample windows emptied.
      for (let entry of fileRows)
      {
        entry.mark.textContent = '⏳';
        entry.row.className    = 'StreamFileRow';
        entry.percent          = 0;
        entry.samples.length   = 0;
        if (entry.fill) { entry.fill.style.width = '0%'; }
        if (entry.pct)  { entry.pct.textContent  = ''; }
        if (entry.eta)  { entry.eta.textContent  = ''; }
      }

      if (totalRow)
      {
        totalRow.samples.length   = 0;
        totalRow.fill.style.width = '0%';
        totalRow.pct.textContent  = '0%';
        totalRow.eta.textContent  = '';
      }

      UpdateTasksToolbarBadge();
      RefreshTasksPanelIfOpen();
    },

    cancelled()
    {
      return controller.signal.aborted;
    },
  };

  wrapper.streamTask = task;

  StreamWireOverlayButtons(task, controller, refreshOnClose);

  gBackgroundTasks.push(task);
  UpdateTasksToolbarBadge();
  RefreshTasksPanelIfOpen();

  return task;
}

// ====================================================================
// Detach the streaming overlay from the DOM but leave the
// task running. The wrapper element is preserved in memory so the user
// can restore it later from the ⚙ Tasks panel.
// ====================================================================
export function MinimizeBackgroundTask(id)
{
  let task = gBackgroundTasks.find(function(t) { return t.id == id; });

  if (!task || task.minimized)
  {
    return;
  }

  task.minimized = true;

  if (task.wrapper.parentNode)
  {
    task.wrapper.parentNode.removeChild(task.wrapper);
  }

  Toast(
    task.finished
      ? 'Task hidden — view it under ⚙ Tasks.'
      : 'Task running in background — view it under ⚙ Tasks.',
    3000
  );

  UpdateTasksToolbarBadge();
  RefreshTasksPanelIfOpen();
}

// ====================================================================
// Re-attach a previously minimized streaming overlay so
// the user can watch it again or click Cancel/Back.
// ====================================================================
export function RestoreBackgroundTask(id)
{
  let task = gBackgroundTasks.find(function(t) { return t.id == id; });

  if (!task)
  {
    return;
  }

  // Close the Tasks panel popup so the streaming overlay is not buried
  // beneath it. The overlay's z-index already wins, but the popup's
  // backdrop captures clicks on the cancel/back buttons.
  let panel = E('.TasksPanel');

  if (panel)
  {
    CloseThisPopup(panel);
  }

  if (!task.minimized)
  {
    return;
  }

  task.minimized = false;
  document.body.appendChild(task.wrapper);
  UpdateTasksToolbarBadge();
}

// ====================================================================
// Remove a background task from the list. If the task is
// still running, abort it first (closes the connection so the server
// kills the child process). Removes the wrapper from the DOM and, if
// the task requested refreshOnClose (transcode/compress/decompress)
// and the active streaming overlay was visible, refreshes the folder.
// ====================================================================
export function DismissBackgroundTask(id, refreshAfter)
{
  let idx = gBackgroundTasks.findIndex(function(t) { return t.id == id; });

  if (idx < 0)
  {
    return;
  }

  let task = gBackgroundTasks[idx];

  if (!task.finished)
  {
    task.controller.abort();
  }

  if (task.wrapper && task.wrapper.parentNode)
  {
    task.wrapper.parentNode.removeChild(task.wrapper);
  }

  gBackgroundTasks.splice(idx, 1);
  UpdateTasksToolbarBadge();
  RefreshTasksPanelIfOpen();

  if (refreshAfter && !task.minimized)
  {
    RefreshCurrentFolder();
  }
}

// ====================================================================
// Called by task.finish() to notify the toolbar badge and
// the (possibly open) Tasks panel. Also surfaces a Toast when the task
// finished while the user wasn't looking at it, so they don't miss
// completion of a backgrounded job.
// ====================================================================
function OnBackgroundTaskFinished(task)
{
  UpdateTasksToolbarBadge();
  RefreshTasksPanelIfOpen();

  if (task.minimized)
  {
    Toast(
      (task.success ? '✅ ' : '⚠️ ') + task.title,
      4000,
      task.success ? 'success' : 'error'
    );
  }
}

// ====================================================================
// Count active (running) background tasks and update the
// ⚙ Tasks toolbar button's badge. Called whenever the gBackgroundTasks
// list mutates or a task finishes.
// ====================================================================
export function UpdateTasksToolbarBadge()
{
  let buttons = Q('.TasksToolbarButton');

  if (!buttons.length)
  {
    return;
  }

  // Detached server jobs count as running: after a folder navigation
  // they are the ONLY record of a minimized transcode, and a badgeless
  // ⚙ Tasks button says nothing is running.
  let active    = gBackgroundTasks.filter(function(t) { return !t.finished; }).length
    + state.gDetachedJobs.length;
  let total     = gBackgroundTasks.length + state.gDetachedJobs.length;

  for (let btn of buttons)
  {
    let badge   = btn.querySelector('.TasksBadge');

    if (total > 0)
    {
      if (!badge)
      {
        badge = document.createElement('span');
        badge.className = 'TasksBadge';
        btn.appendChild(badge);
      }

      badge.textContent = String(total);
      badge.classList.toggle('TasksBadgeActive', active > 0);
      badge.title       = active + ' running, ' + (total - active) + ' finished';
    }
    else if (badge)
    {
      badge.remove();
    }

    // Re-stash the toolbar HTML so the chevron-overflow popup picks up
    // the badge if the button itself overflows.
    // Strip the overflow-injected display:none from the stash so the
    // chevron popup renders the button visible.
    if (btn.dataset.toolbarhtml !== undefined)
    {
      let savedDisplay      = btn.style.display;
      btn.style.display     = '';
      btn.dataset.toolbarhtml = btn.outerHTML;
      btn.style.display     = savedDisplay;
    }
  }
}

// ====================================================================
// If the unified Tasks panel is open, re-render the
// background-tasks section so adds/removes/finishes show up live.
// ====================================================================
export function RefreshTasksPanelIfOpen()
{
  let panel = E('.TasksPanel');

  if (!panel)
  {
    return;
  }

  RenderBackgroundTasksList();
}

// ====================================================================
// The per-file ffmpeg progress parser shared by the live transcode
// overlay and the reattach path (12m_jobs.js). Both show the same
// conversion screen — per-file checklist, per-file bars and ETA — so the
// parsing lives in one place rather than drifting between the two.
//
// Per-file progress is derived from ffmpeg's own stderr as it streams:
//  - Duration:  the source length ("Duration: 00:19:34.12"), printed once.
//  - sourceFps: the source frame rate from the "Video:" stream header
//               (" 23.98 fps," / " 23.98 tbr,"). Guarded to Video lines so
//               a progress line's "frame=N fps=SPEED" can't be misread.
//  - frame=N:   the per-flush encoded frame count. It advances every stats
//               line, whereas time= only updates on a coarse wall-clock
//               cadence, so frame/(Duration*fps) gives a much smoother bar.
// Audio output has no frame= line, so it falls back to time=/Duration.
//
// The file the SERVER is currently on, and the ffmpeg progress state
// belonging to it, are reset on every `f` start line: one request walks
// the whole queue, so a stale Duration would scale the next file's bar
// against the previous file's length.
//
// `program` names the tool whose stderr is being read, so a per-file
// failure names the tool that failed. It defaults to ffmpeg because
// that is what every existing caller watches; Combine reuses this same
// parser for magick and pdfunite too, and an error line blaming ffmpeg
// for an ImageMagick failure sends the reader looking in the wrong
// place.
//
// `onFile` returns true when the file errored, so the caller can fold
// that into its own anyerror flag (a whole-operation error via `x` is
// the caller's, not the tracker's).
export function MakeTranscodeProgressTracker(task, program)
{
  program = program || 'ffmpeg';

  let active       = -1;
  let durationSecs = 0;
  let sourceFps    = 0;
  let totalFrames  = 0;

  function onStderr(t)
  {
    task.stderr(t);

    if (active < 0)
    {
      return;
    }

    let dm = t.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
    if (dm)
    {
      durationSecs = (+dm[1]) * 3600 + (+dm[2]) * 60 + parseFloat(dm[3]);
    }

    if (/Video:/.test(t))
    {
      let fm = t.match(/([\d.]+)\s+fps/) || t.match(/([\d.]+)\s+tbr/);
      if (fm)
      {
        sourceFps = parseFloat(fm[1]);
      }
    }

    if (durationSecs > 0 && sourceFps > 0)
    {
      totalFrames = durationSecs * sourceFps;
    }

    let frm = t.match(/frame=\s*(\d+)/);
    if (frm && totalFrames > 0)
    {
      task.setFileProgress(active, (+frm[1]) / totalFrames * 100);
      return;
    }

    // Audio (or unknown frame count): fall back to the time= sample.
    let tm = t.match(/time=\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
    if (tm && durationSecs > 0)
    {
      let cur = (+tm[1]) * 3600 + (+tm[2]) * 60 + parseFloat(tm[3]);
      task.setFileProgress(active, cur / durationSecs * 100);
    }
  }

  function onFile(index, path, code)
  {
    if (code === null)
    {
      active       = index;
      durationSecs = 0;
      sourceFps    = 0;
      totalFrames  = 0;
      task.setFileState(index, 'active');
      // No "starting" line of our own: the server announces each file as
      // it picks it up, and the client used to say the same thing twice.
      return false;
    }

    active = -1;

    if (code === 0)
    {
      task.setFileState(index, 'done');
      task.info(`✅ Finished ${path}`);
      return false;
    }

    task.setFileState(index, 'error');
    task.error(`${program} exited with code ${code} for ${path}`);
    return true;
  }

  return { onStderr, onFile };
}
