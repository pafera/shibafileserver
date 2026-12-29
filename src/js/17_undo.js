import { RegisterAction } from './00a_actions.js';
import { PluralWord, T } from './00b_i18n.js';
import { TimeDiffString } from './03_utils.js';
import { AddHandler, EncodeEntities } from './04_dom.js';
import { API, StreamAPI } from './05_api.js';
import { CloseThisPopup, Parent, Popup } from './06_popup.js';
import { Toast, ToastHtml } from './07_search.js';
import { OpenStreamingTask } from './11_streamtask.js';
import { OfferRetry, RefreshCurrentFolder } from './16_panes.js';

// ====================================================================
// Undo history modal — shows the last 20 file operations and allows
// undoing any of them. The undo log is stored server-side in an
// in-memory ring buffer.

export async function ShowUndoHistory()
{
  let resp = await API('/_fileapi/undolog');

  if (!resp || !resp.entries)
  {
    Toast('Failed to load undo history', 4000, 'error');
    return;
  }

  let entries = resp.entries;

  if (entries.length === 0)
  {
    Popup(
      `<div class="Raised Pad50 Center">
        <p>No operations to undo.</p>
        <div class="ButtonBar">
          <button type="button" data-action="popup.close">${T('Back')}</button>
        </div>
      </div>`
    );
    return;
  }

  let rows = entries.map((e, i) =>
    `<div class="Row FileEntry UndoEntry" data-id="${EncodeEntities(e.id)}" style="display:flex; align-items:center; gap:0.5em; padding:0.3em 0.5em; border-bottom:1px solid var(--border,#333);">
      <span style="min-width:2em; text-align:center;">${OpIcon(e.op)}</span>
      <span style="flex:1; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${EncodeEntities(e.label)}</span>
      <span style="color:var(--text-muted,#888); font-size:0.85em; white-space:nowrap;">${TimeDiffString(e.timestamp)}</span>
      <a class="Color1 UndoButton" style="padding:0.3em 0.8em; border-radius:0.3em; cursor:pointer;">Undo</a>
    </div>`
  ).join('');

  Popup(
    `<div class="whiteb Pad50" style="max-height:70vh; overflow-y:auto;">
      <h3>↩️ Undo Operations</h3>
      <div style="margin:0.5em 0; font-size:0.9em; color:var(--text-muted,#888);">
        Showing the last ${entries.length} file ${PluralWord(entries.length, 'operation', 'operations')}.
      </div>
      <div class="UndoList">
        ${rows}
      </div>
      <div class="ButtonBar">
        <button type="button" data-action="popup.close">${T('Close')}</button>
      </div>
    </div>`,
    {
      width: "42em"
    }
  );

  AddHandler('.UndoButton', 'click', async function()
  {
    let row  = Parent(this, '.UndoEntry');
    let id   = row.getAttribute('data-id');

    this.innerText  = '⏳';

    let task = OpenStreamingTask('↩️ Undoing operation…', '#333', { refreshOnClose: true });

    async function run()
    {
      let exitcode = await StreamAPI(
        '/_fileapi/undo',
        // Always detached: an undo replays the original batch, so
        // reversing a ten-thousand-file move takes exactly as long as the
        // move did, and the client cannot see the size from here.
        { id: id, background: 1 },
        {
          // Named `jobid`, not `id`: `id` is the undo entry in this scope.
          onJob:   function(jobid) { task.jobid = jobid; },
          onInfo:  function(t) { task.info(t); },
          onProgress: function(v) { task.progress(v); },
          onError: function(t) { task.error(t); },
        },
        task.signal
      );

      if (exitcode === 0)
      {
        task.finish(true, '✅ Undo successful');
        // Re-open the modal to reflect updated log
        CloseThisPopup(row);
        ShowUndoHistory();
      }
      else if (exitcode === -2 || task.signal.aborted)
      {
        task.finish(false, '⛔ Cancelled');
      }
      else
      {
        task.finish(false, '⚠️ Undo failed');
        // The server re-pushes the undo entry when an undo fails
        // (undo.shiba), so retrying the same id is meaningful.
        OfferRetry(task, run);
      }
    }

    await run();
  });
}

// ====================================================================
function OpIcon(op)
{
  switch (op)
  {
    case 'move':      return '↗️';
    case 'copy':      return '📋';
    case 'rename':    return '✏️';
    case 'delete':    return '🗑️';
    case 'duplicate': return '📑';
    default:          return '❓';
  }
}

// ====================================================================
// Undoes ONE named entry, by the id the caller already holds.
//
// The toast that offers this is shown immediately after the mutation
// that created the entry, so it carries that entry's own id rather than
// asking for "the newest" a second time — between the toast appearing
// and the click, the live watcher, a second tab or a scheduled task can
// each have pushed a newer entry, and undoing the wrong operation is
// the one outcome an undo affordance must not have.
async function UndoOperationById(id)
{
  if (!id)
  {
    return;
  }

  let task = OpenStreamingTask('↩️ Undoing operation…', '#333', { refreshOnClose: true });

  let exitcode = await StreamAPI(
    '/_fileapi/undo',
    { id: id, background: 1 },
    {
      onJob:   function(jobid) { task.jobid = jobid; },
      onInfo:  function(t) { task.info(t); },
      onProgress: function(v) { task.progress(v); },
      onError: function(t) { task.error(t); },
    },
    task.signal
  );

  if (exitcode === 0)
  {
    // Refresh immediately, as SoftDeleteFiles's single-file path does —
    // don't rely on the overlay being dismissed (autoclose isn't set here).
    await RefreshCurrentFolder();
    task.finish(true, '✅ Undo successful');
  } else if (exitcode === -2 || task.signal.aborted)
  {
    task.finish(false, '⛔ Cancelled');
  } else
  {
    task.finish(false, '⚠️ Undo failed');
  }
}

// --------------------------------------------------------------------
// The id of the newest undo entry, or '' if there is none.
//
// Used to stamp an "Undo" affordance onto the toast for a mutation that
// has just succeeded.
export async function NewestUndoId()
{
  let resp = await API('/_fileapi/undolog');

  if (!resp || !resp.entries || !resp.entries.length)
  {
    return '';
  }

  return resp.entries[0].id || '';
}

// --------------------------------------------------------------------
// Toasts `message` with an Undo link bound to `id`. Falls back to a
// plain toast when there is no entry to undo — an operation reporting
// success is worth saying either way.
export function ToastWithUndo(message, id)
{
  if (!id)
  {
    Toast(message, 4000, 'success');
    return;
  }

  ToastHtml(
    EncodeEntities(String(message))
      + ' <a class="ToastUndoButton" role="button" tabindex="0"'
      + ' data-action="undo.byid" data-id="' + EncodeEntities(id) + '">Undo</a>',
    6000,
    'success'
  );
}

RegisterAction('undo.byid', (e, el) => UndoOperationById(el.getAttribute('data-id')));
