import { AppURL, gBackgroundTasks } from './00_globals.js';
import { RegisterAction, RegisterActions } from './00a_actions.js';
import {
  RescanNearbyServers, RunHistoryEntry, ToggleAllHistoryEntries,
  TogglePeerTasks,
} from './00c_lazy.js';
import { FileDisplayName, TimeDiffString } from './03_utils.js';
import { EncodeEntities } from './04_dom.js';
import { AddCSRFHeader, API, StreamAPI } from './05_api.js';
import { CloseThisPopup, Popup } from './06_popup.js';
import { Toast } from './07_search.js';
import { RequireAuth } from './08_sort_view.js';
import {
  MakeTranscodeProgressTracker, OpenStreamingTask, RefreshTasksPanelIfOpen,
  UpdateTasksToolbarBadge,
} from './11_streamtask.js';
import {
  DisplayFolders, PickerNavigateToFavoriteFolder,
  ShowFolderPickerFavorites,
} from './12c_fileops_ui.js';
import {
  AddCurrentFolderToFavorites, NavigateToFavoriteFolder,
  RemoveFavoriteFolder,
} from './12d_favorites.js';
import { OpenFileActionFromMenu } from './12e_openwith.js';
import { AttachToCombineJob } from './12s_combine.js';
import { state } from './state.js';

// ====================================================================
// Background jobs panel.
//
// Long operations outlive the connection that started them, which
// creates a question the UI did not previously have to answer: where
// did my transcode go?
//
// Reattaching drives the ordinary streaming-task overlay from
// `/_fileapi/jobwatch`, so a reattached job looks and behaves exactly
// like one you never left. A second, read-only log viewer would have
// been a parallel UI for the same thing, differing only in ways the
// user would have to learn.
// ====================================================================

async function ShowJobs()
{
  if (!state.canwrite)
  {
    RequireAuth(function() { ShowJobs(); });
    return;
  }

  let response = await API('/_fileapi/jobs', { action: 'list' });

  if (!response)
  {
    return;
  }

  let jobs = response.jobs || [];

  if (!jobs.length)
  {
    Popup(
      `<div class="Pad50 whiteb Bordered Raised">
        <h2>Background jobs</h2>
        <p>Nothing has run yet.</p>
      </div>`
    );
    return;
  }

  let marks = {
    running:    '🔄',
    finished:   '✅',
    cancelled:  '⛔',
  };

  let rows = jobs.map(function(job)
  {
    // A nonzero exit code on a FINISHED job is a failure; on a
    // cancelled one it is just the code cancellation happens to use.
    // Showing ⚠️ for a job the user themselves stopped would report
    // their own decision back to them as an error.
    let mark = marks[job.state] || '❓';

    if (job.state === 'finished' && job.exitcode)
    {
      mark = '⚠️';
    }

    let jobtitle = EncodeEntities(job.title || job.kind || '');

    let actions = (job.state === 'running')
      ? `<button type="button" class="Color3 LinkButton" data-action="jobs.attach" data-job="${EncodeEntities(job.id)}" data-jobtitle="${jobtitle}" data-jobkind="${EncodeEntities(job.kind)}">👁 Watch</button>
         <button type="button" class="Color5 LinkButton" data-action="jobs.cancel" data-job="${EncodeEntities(job.id)}">⛔ Cancel</button>`
      : `<button type="button" class="Color3 LinkButton" data-action="jobs.attach" data-job="${EncodeEntities(job.id)}" data-jobtitle="${jobtitle}" data-jobkind="${EncodeEntities(job.kind)}">📜 Log</button>`;

    return `<tr>
      <td>${mark}</td>
      <td>${jobtitle}</td>
      <td class="JobsWhen">${TimeDiffString(job.updated || job.created)}</td>
      <td class="JobsActions">${actions}</td>
    </tr>`;
  });

  Popup(
    `<div class="Pad50 whiteb Bordered Raised JobsPanel">
      <h2>Background jobs</h2>
      <table class="Pad50 JobsTable">${rows.join('')}</table>
      <div class="Right Pad50">
        <button type="button" class="Color2 LinkButton" data-action="jobs.clear">🧹 Clear finished</button>
      </div>
    </div>`
  );
}

// ====================================================================
// Reopens a job's output in the ordinary streaming-task overlay.
//
// `offset: 0` replays the retained tail before following. The server
// says how many earlier lines it no longer holds, so a long-running
// job's log is honest about being a tail rather than pretending to be
// the whole history.
export async function AttachToJob(id, title, kind)
{
  // This page now holds an overlay for it, so it is no longer detached —
  // otherwise the ⚙ Tasks panel would list it twice and count it twice
  // in the badge.
  state.gDetachedJobs = state.gDetachedJobs.filter(j => String(j.id) !== String(id));
  UpdateTasksToolbarBadge();
  RefreshTasksPanelIfOpen();

  // A video conversion or a combine reattaches to the progress screen
  // it had (per-file checklist, bars and ETA), not to a bare log. That
  // screen needs the FULL file list, which the job stores but the
  // retained log only hints at (it names files the job has already
  // reached). Fetch the job record to get it; a failed fetch falls
  // through to the generic log view.
  if (kind === 'transcode' || kind === 'combine')
  {
    let info = await API('/_fileapi/jobs', { action: 'get', id: id });

    if (info && info.job && Array.isArray(info.job.filepaths)
      && info.job.filepaths.length)
    {
      if (kind === 'combine')
      {
        await AttachToCombineJob(info.job);
      }
      else
      {
        await AttachToTranscodeJob(info.job);
      }

      return;
    }
  }

  // The job's own title when the caller has it: "Background job" tells a
  // user reattaching to one of three conversions nothing about which.
  let task = OpenStreamingTask(title || 'Background job', '#12233d', {});

  task.jobid = id;

  let anyerror = false;

  let exitcode = await StreamAPI(
    '/_fileapi/jobwatch',
    { id: id, offset: 0 },
    {
      onJob:    function(jid) { task.jobid = jid; },
      onInfo:   function(t) { task.info(t); },
      onProgress: function(v) { task.progress(v); },
      onStdout: function(t) { task.stdout(t); },
      onStderr: function(t) { task.stderr(t); },
      onError:  function(t) { anyerror = true; task.error(t); },
    },
    task.signal
  );

  if (exitcode === -2 || task.signal.aborted)
  {
    // Detaching from a job is not stopping it. Saying "cancelled" here
    // would be a lie the user would only discover when the file
    // appeared later anyway.
    task.finish(true, '👋 Detached — the job is still running');
  }
  else if (exitcode === 0 && !anyerror)
  {
    task.finish(true, '✅ Finished');
  }
  else
  {
    task.finish(false, `⚠️ Job ended with code ${exitcode}`);
  }
}

// ====================================================================
// Reattaches to a video conversion as the same conversion screen a fresh
// Convert shows. The only difference from RunTranscodeStream is the
// stream source — `/_fileapi/jobwatch` replays the job's retained log
// and follows it live instead of starting a new transcode.
async function AttachToTranscodeJob(job)
{
  let files = (job.filepaths || []).filter(Boolean);

  await AttachToFileListJob(
    job,
    files.map(FileDisplayName),
    'ffmpeg',
    '✅✅✅ All files transcoded'
  );
}

// ====================================================================
// The body the two reattach screens share.
//
// `labels` is the checklist the ORIGINAL run showed — one row per input
// plus, for Combine, a row for the combining step — and `program` is the
// tool whose stderr the progress parser is reading, so a per-file
// failure names the tool that failed. Extracted rather than duplicated
// because the two screens differ in exactly those two arguments and in
// nothing else, and a second copy is a second place for the
// jobwatch/ETA wiring to drift.
export async function AttachToFileListJob(job, labels, program, successMessage)
{
  let task = OpenStreamingTask(
    job.title || 'Working',
    '#0a3d0a',
    { refreshOnClose: true, files: labels, progress: true }
  );

  task.jobid = job.id;

  let track    = MakeTranscodeProgressTracker(task, program);
  let anyerror = false;

  let exitcode = await StreamAPI(
    '/_fileapi/jobwatch',
    { id: job.id, offset: 0 },
    {
      onJob:    function(jid) { task.jobid = jid; },
      onInfo:   function(t) { task.info(t); },
      onProgress: function(v) { task.progress(v); },
      onStdout: function(t) { task.stdout(t); },
      onStderr: function(t) { track.onStderr(t); },
      onError:  function(t) { anyerror = true; task.error(t); },

      onFile:   function(index, path, code)
      {
        if (track.onFile(index, path, code))
        {
          anyerror = true;
        }
      },
    },
    task.signal
  );

  if (exitcode === -2 || task.signal.aborted)
  {
    // Detaching from a job is not stopping it — see AttachToJob.
    task.finish(true, '👋 Detached — the job is still running');
  }
  else if (exitcode === 0 && !anyerror)
  {
    task.finish(true, successMessage);
  }
  else
  {
    task.finish(false, anyerror ? '⚠️ Finished with errors' : `⚠️ Job ended with code ${exitcode}`);
  }
}

// ====================================================================
// Refreshes gDetachedJobs — the running server-side jobs this page is
// not already showing an overlay for.
//
// Deliberately tolerant, like the servertasks fetch in
// ShowTasksPanel(): `/_fileapi/jobs` is WRITE-gated, and a read-only
// visitor opening ⚙ Tasks must see their in-page tasks rather than an
// error popup about a panel section they cannot use.
export async function FetchDetachedJobs()
{
  state.gDetachedJobs = [];

  if (state.canwrite === false)
  {
    return state.gDetachedJobs;
  }

  try
  {
    let response = await fetch(AppURL('/_fileapi/jobs'), {
      method:   'POST',
      cache:    'no-cache',
      headers:  AddCSRFHeader({ 'Content-Type': 'application/json' }),
      body:     JSON.stringify({ action: 'list' })
    });

    if (!response.ok)
    {
      return state.gDetachedJobs;
    }

    let json = await response.json();

    if (json.errors || !json.jobs)
    {
      return state.gDetachedJobs;
    }

    let held = new Set(
      gBackgroundTasks.filter(t => t.jobid).map(t => String(t.jobid))
    );

    state.gDetachedJobs = json.jobs.filter(
      j => j.state === 'running' && !held.has(String(j.id))
    );
  }
  catch (err)
  {
    // Offline or shutting down. An empty list is the honest answer and
    // leaves the in-page half of the panel working.
  }

  return state.gDetachedJobs;
}

// ====================================================================
// Cancels a detached job from the ⚙ Tasks panel.
//
// Separate from CancelJob() because that one re-renders the Background
// Jobs panel it belongs to, which would stack a second panel on top of
// the Tasks panel the user is actually looking at.
async function CancelDetachedJob(id)
{
  let response = await API('/_fileapi/jobs', { action: 'cancel', id: id });

  if (response && response.cancelled)
  {
    Toast('Cancelling…', 3000, 'success');
  }
  else
  {
    Toast('That job had already finished', 3000);
  }

  await FetchDetachedJobs();
  UpdateTasksToolbarBadge();
  RefreshTasksPanelIfOpen();
}

// ====================================================================
async function CancelJob(id)
{
  let response = await API('/_fileapi/jobs', { action: 'cancel', id: id });

  if (response && response.cancelled)
  {
    Toast('Cancelling…', 3000, 'success');
  }
  else
  {
    // The usual reason is that it finished between the render and the
    // click — a race the user cannot avoid and does not need reported
    // as a failure.
    Toast('That job had already finished', 3000);
  }

  ShowJobs();
}

// ====================================================================
async function ClearFinishedJobs()
{
  await API('/_fileapi/jobs', { action: 'clear' });
  ShowJobs();
}

RegisterActions({
  'jobs.show':   function(e, el) { ShowJobs(); CloseThisPopup(el); },
  'jobs.attach': function(e, el) { CloseThisPopup(el); AttachToJob(el.dataset.job, el.dataset.jobtitle, el.dataset.jobkind); },
  'jobs.cancel': function(e, el) { CancelJob(el.dataset.job); },
  'jobs.cancelfrompanel': function(e, el) { CancelDetachedJob(el.dataset.job); },
  'jobs.clear':  function(e, el) { ClearFinishedJobs(); },
});

// ====================================================================
// Delegated actions for the folder picker, the favorites menus, the
// open-with menu and the nearby-servers / peer-history panels
// (see 00a_actions.js).
RegisterAction('picker.root',        () => DisplayFolders('/'));
RegisterAction('picker.favorites',   (e, el) => ShowFolderPickerFavorites(el));
RegisterAction('picker.navigate',    (e, el) => DisplayFolders('', el));
RegisterAction('picker.gofavorite',  (e, el) => PickerNavigateToFavoriteFolder(el, e));

RegisterAction('picker.addfavorite', (e, el) =>
{
  AddCurrentFolderToFavorites(el.dataset.path);
  CloseThisPopup(el);
});

// The toolbar-menu variant passed the *element*, which
// AddCurrentFolderToFavorites treats as "no explicit path" (it only uses
// the argument when it is a non-empty string) and so falls back to the
// active pane's currentpath. `null` says that outright.
RegisterAction('favorites.addcurrent', (e, el) =>
{
  AddCurrentFolderToFavorites(null);
  CloseThisPopup(el);
});

RegisterAction('favorites.go',     (e, el) => NavigateToFavoriteFolder(el, e));
RegisterAction('favorites.remove', (e, el) => RemoveFavoriteFolder(el, e));

RegisterAction('openwith.pick', (e, el) =>
{
  OpenFileActionFromMenu(el);
  CloseThisPopup(el);
});

RegisterAction('peers.openbrowser', (e, el) =>
{
  // Protocol-relative: the peer is reached on the same scheme this page
  // was served with. The openbrowser link is only offered for Shiba
  // peers this server has talked to, so if the page itself is https the
  // peer very likely answers https too; the browser's error page says
  // so plainly if it does not.
  window.open('//' + el.dataset.ip + ':' + el.dataset.port, '_blank');
});

RegisterAction('peers.toggletasks',   (e, el) => TogglePeerTasks(el.dataset.host, el));
RegisterAction('peers.rescanservers', () => RescanNearbyServers());
RegisterAction('peers.deeprescan',    () => RescanNearbyServers({deep: true}));
RegisterAction('peers.togglehistory', (e, el) => ToggleAllHistoryEntries(el.dataset.server, el));

// `RunHistoryEntry` compares ids loosely, so the raw dataset string is
// passed through rather than coerced — the index arrives as a string and
// used to be coerced with a unary `+` inside the attribute.
RegisterAction('peers.runhistory', (e, el) =>
{
  RunHistoryEntry(el.dataset.server, +el.dataset.index);
});

// An app icon the server could not produce: hide the <img> rather than
// showing a broken-image glyph. Capture-phase; `error` does not bubble.
RegisterAction('icon.hide', (e, el) =>
{
  el.style.visibility = 'hidden';
});
