import { AppURL, gModalStack, gSelection } from './00_globals.js';
import { RegisterActions } from './00a_actions.js';
import { T } from './00b_i18n.js';
import { E } from './03_utils.js';
import { ClearSelectionModel, RefreshCurrentFolder } from './16_panes.js';
import { state } from './state.js';


// ====================================================================
// Live folder updates over SSE.
//
// Two tabs on the same folder, or a phone and a laptop both browsing
// it, used to disagree the moment either changed anything — and so did
// a single tab after an upload finished in another. The only cure was a
// manual refresh the user had to know to perform.
//
// This subscribes to /_fileapi/watch for whatever folder is on screen
// and re-lists when the server says it changed. Three properties are
// deliberate:
//
//   * EventSource, not fetch. It reconnects on its own, with backoff,
//     and survives a phone waking from sleep — which is the failure
//     this exists to cover. Reimplementing that over the NDJSON reader
//     would have been the larger part of the work.
//   * Changes are DEBOUNCED. A burst of real changes — an extracted
//     archive, a folder full of files landing at once — collapses into
//     one repaint, so a refresh never fights the user's scroll position
//     mid-burst. Uploads are quieter than they look: the server's watch
//     fingerprint ignores `<name>.shiba-part` staging files, so a
//     transfer that runs for minutes fires exactly one event, when the
//     rename publishes the finished file.
//   * Refreshing is SUPPRESSED while a selection exists. A repaint that
//     silently dropped what someone had ticked, moments before they
//     pressed Delete, would be worse than the staleness — so the
//     refresh waits, and the badge says an update is pending.

// The live connection, and which path it is watching.
var gWatchSource  = null;
var gWatchPath    = null;

// Debounce handle for a pending refresh.
var gWatchTimer   = null;

// Set when a change arrived but the refresh was held back because the
// user had a selection. Applied the moment the selection clears.
var gWatchPending = false;

// Whether the "folder changed" banner should be showing. Distinct from
// gWatchPending: that also covers the modal/fullscreen case, where the
// banner deliberately stays hidden because the folder underneath isn't
// what is on screen at all.
var gWatchPendingHintWanted = false;

// Consecutive SSE 'error' events since the last successful connection,
// and whether the disconnected banner is currently shown. A single
// error is routine — EventSource retries on its own and a blip costs a
// stale listing, not data — but a sustained outage (a restarted server,
// a proxy idle timeout) otherwise looks exactly like a quiet folder.
var gWatchErrorCount    = 0;
var gWatchDisconnected  = false;
var WATCH_ERROR_THRESHOLD = 3;

// How long to wait after a change before re-listing. Long enough that a
// burst of uploads collapses into one repaint.
var WATCH_DEBOUNCE_MS = 1200;

// ====================================================================
// Points the live watch at `path`, replacing any existing subscription.
//
// Called on every navigation. Reconnecting rather than re-targeting
// because the path is in the URL and EventSource has no way to change
// it — and a stale subscription would keep reporting changes to a
// folder nobody is looking at.
export function StartFolderWatch(path)
{
  StopFolderWatch();

  if (typeof EventSource === 'undefined')
  {
    return;
  }

  // Logged out of a private server the watch can only answer 403, and
  // the browser logs each one; FinishLogin starts it after login.
  if (state.canread === false)
  {
    return;
  }

  if (path === undefined || path === null)
  {
    path = state.currentpath;
  }

  gWatchPath = path;

  try
  {
    gWatchSource = new EventSource(
      AppURL('/_fileapi/watch') + '?path=' + encodeURIComponent(path)
    );
  } catch (err)
  {
    gWatchSource = null;
    return;
  }

  gWatchSource.addEventListener('changed', function(e)
  {
    // Ignore an event for a folder we have since navigated away from.
    // EventSource delivers from a connection that may be one navigation
    // behind, and re-listing the previous folder into the current view
    // is the one outcome worse than not updating at all.
    let data = null;

    try
    {
      data = JSON.parse(e.data);
    } catch (err)
    {
      data = null;
    }

    if (data && data.path && data.path !== gWatchPath)
    {
      return;
    }

    ScheduleWatchRefresh();
  });

  // Fires on the initial connect and on every successful reconnect —
  // the signal that the outage, if there was one, is over.
  gWatchSource.addEventListener('open', function()
  {
    gWatchErrorCount = 0;

    if (gWatchDisconnected)
    {
      gWatchDisconnected = false;
      UpdateWatchHint();
    }
  });

  gWatchSource.addEventListener('error', function()
  {
    // EventSource retries on its own, and a single blip costs a stale
    // listing, not data — worth nothing here. A SUSTAINED outage is
    // different: nothing then tells the user the folder has simply
    // stopped updating, indistinguishable from a quiet one. Surface the
    // same banner the suppressed-refresh case uses once a few retries
    // in a row have failed.
    gWatchErrorCount++;

    if (gWatchErrorCount >= WATCH_ERROR_THRESHOLD && !gWatchDisconnected)
    {
      gWatchDisconnected = true;
      UpdateWatchHint();
    }
  });
}

// ====================================================================
export function StopFolderWatch()
{
  if (gWatchSource)
  {
    gWatchSource.close();
    gWatchSource = null;
  }

  if (gWatchTimer)
  {
    clearTimeout(gWatchTimer);
    gWatchTimer = null;
  }

  gWatchPending           = false;
  gWatchPendingHintWanted = false;
  gWatchPath              = null;
  gWatchErrorCount        = 0;
  gWatchDisconnected      = false;
  UpdateWatchHint();
}

// ====================================================================
// Debounced re-list.
function ScheduleWatchRefresh()
{
  if (gWatchTimer)
  {
    clearTimeout(gWatchTimer);
  }

  gWatchTimer = setTimeout(ApplyWatchRefresh, WATCH_DEBOUNCE_MS);
}

// ====================================================================
async function ApplyWatchRefresh()
{
  gWatchTimer = null;

  // Never repaint out from under a selection. gSelection is the single
  // source of truth for what is ticked, and RefreshCurrentFolder calls
  // ClearSelectionModel — so an automatic refresh here would silently
  // discard a selection the user is about to act on.
  if (typeof gSelection !== 'undefined' && gSelection.size)
  {
    gWatchPending = true;
    gWatchPendingHintWanted = true;
    UpdateWatchHint();
    return;
  }

  // Likewise, do not yank the listing while a modal or the slideshow is
  // open: the folder underneath is not what the user is looking at.
  if ((typeof gModalStack !== 'undefined' && gModalStack.length) || E('.FullScreen'))
  {
    gWatchPending = true;
    return;
  }

  gWatchPending = false;
  gWatchPendingHintWanted = false;
  UpdateWatchHint();

  await RefreshCurrentFolder({ fromwatch: true });
}

// ====================================================================
// Applies a refresh that was held back, once it is safe to.
//
// Called from the selection model and from modal close, so that
// "waiting for you to finish" resolves as soon as the user does rather
// than on the next unrelated change.
export function FlushPendingWatchRefresh()
{
  if (!gWatchPending)
  {
    return;
  }

  ScheduleWatchRefresh();
}

// ====================================================================
// Shows, hides or retexts the one live-watch banner. Two independent
// conditions share it — a held-back refresh (selection open) and a
// sustained SSE outage — and the disconnected message wins if both are
// true, since it explains why nothing is updating at all.
//
// A hint rather than an automatic refresh, for the selection case:
// telling someone their view is stale lets them finish what they were
// doing, where repainting would undo it.
function UpdateWatchHint()
{
  let hint = E('.WatchPendingHint');

  let html = gWatchDisconnected
    ? `⚠️ ${T('Live updates disconnected — ')}<a data-action="watch.refresh">${T('refresh')}</a>`
    : (gWatchPendingHintWanted
      ? `🔄 ${T('This folder changed — ')}<a data-action="watch.refresh">${T('refresh')}</a>`
      : null);

  if (html === null)
  {
    if (hint) { hint.remove(); }
    return;
  }

  if (!hint)
  {
    hint = document.createElement('div');
    hint.className = 'WatchPendingHint';
    document.body.appendChild(hint);
  }

  hint.innerHTML = html;
}

RegisterActions({
  'watch.refresh': function()
  {
    gWatchPending = false;
    gWatchPendingHintWanted = false;
    UpdateWatchHint();
    ClearSelectionModel();
    RefreshCurrentFolder();
  },
});

// ====================================================================
// Keeps the subscription pointed at whatever folder is on screen, and
// releases a held-back refresh once the selection clears.
//
// A poll of two strings rather than a hook in every navigation path.
// Navigation happens from at least six places here — history
// popstate, PaneNavigate, LoadActivePane, the favourites menu, search
// result clicks, drill-in from Disk Usage — and a watch pointed at the
// previous folder is not merely stale, it re-lists the WRONG directory
// into the current view. Missing one call site is the likely mistake;
// this makes it impossible rather than unlikely.
var WATCH_SYNC_MS = 1000;

function SyncFolderWatch()
{
  if (typeof state.currentpath === 'undefined')
  {
    return;
  }

  if (state.currentpath !== gWatchPath)
  {
    StartFolderWatch(state.currentpath);
    return;
  }

  // A refresh deferred because something was selected: apply it the
  // moment that stops being true, rather than on the next change.
  if (gWatchPending
    && typeof gSelection !== 'undefined'
    && !gSelection.size
    && !(typeof gModalStack !== 'undefined' && gModalStack.length)
    && !E('.FullScreen'))
  {
    FlushPendingWatchRefresh();
  }
}

// ====================================================================
// Starts the live watch. Idempotent, so calling it twice does not
// create two subscriptions.
var gWatchSyncTimer = null;

export function InitFolderWatch()
{
  if (gWatchSyncTimer)
  {
    return;
  }

  StartFolderWatch(state.currentpath);

  gWatchSyncTimer = setInterval(SyncFolderWatch, WATCH_SYNC_MS);

  // Drop the subscription while the tab is hidden. A phone with twenty
  // background tabs would otherwise hold twenty pollers on the server,
  // and none of them are being looked at.
  document.addEventListener('visibilitychange', function()
  {
    if (document.hidden)
    {
      StopFolderWatch();
    }
    else
    {
      StartFolderWatch(state.currentpath);
      // Whatever happened while we were away is invisible to us, so
      // re-list once on return rather than waiting for the next change.
      ScheduleWatchRefresh();
    }
  });
}
