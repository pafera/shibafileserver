import { PluralWord, T } from './00b_i18n.js';
import { ShowRecycleBin } from './00c_lazy.js';
import { HumanBytes } from './03_utils.js';
import { EncodeEntities } from './04_dom.js';
import { BatchBackground, StreamAPI } from './05_api.js';
import { CloseModal, OpenModal } from './06_popup.js';
import { OpenStreamingTask } from './11_streamtask.js';
import { OfferBatchRetry, RefreshCurrentFolder } from './16_panes.js';

// Conflict resolution dialog for move / copy / **restore** operations.
// Shows when the server reports destination-exists conflicts (exit -3
// with a "C" line). Lets the user choose per file, or in bulk.
//
// Three actions, matching the server's `ConflictAction`:
//
//   overwrite — clear the destination, then place the source
//   keepboth  — place the source beside it under a free adjacent name
//   skip      — leave both files exactly as they are
//
// `keepboth` is why undelete was routed through here at all. A restore
// onto an occupied name used to be refused outright, which is safe and
// leaves the user with nothing to do except go and rename the live file
// by hand; and the obvious alternative — letting the restore overwrite —
// reintroduces the data loss the refusal existed to prevent. Keeping
// both is the answer people actually want from a restore, so it is the
// default action here and the primary button for that operation.

let _gConflictResolveActive = false;

// ====================================================================
// Per-operation wording. The dialog is the same table either way, but a
// restore is not a move: calling the trashed copy "Source" and telling
// the user their files "already exist at the destination" describes
// something that is not happening, and the whole point of showing this
// dialog is that the user understands what they are choosing between.
export function ConflictWording(operation)
{
  if (operation === 'undelete')
  {
    return {
      title:    '♻️ Restore Conflicts',
      subtitle: 'These files were deleted, but something has since taken their name. Choose what to do with each:',
      leftcol:  'In the trash',
      rightcol: 'Currently there',
      keepboth: 'Restore alongside (keep both)',
      overwrite:'Replace — the current file goes to the trash',
      primary:  'keepboth',
    };
  }

  return {
    title:    '⚠️ Conflicts Detected',
    subtitle: 'The following files already exist at the destination. Choose what to do with each:',
    leftcol:  'Source',
    rightcol: 'Destination',
    keepboth: 'Keep both',
    overwrite:'Overwrite',
    primary:  'overwrite',
  };
}

// ====================================================================
// Opens a conflict resolution dialog with side-by-side metadata
// comparison.
export async function ShowConflictDialog(conflicts, operation, todir, files)
{
  if (_gConflictResolveActive)
  {
    return;
  }
  _gConflictResolveActive = true;

  let words = ConflictWording(operation);

  let div = document.createElement('div');
  div.className = 'ConflictDialogGrid';

  let html =
    '<h2>' + words.title + '</h2>' +
    '<p class="ConflictSubtitle">' + words.subtitle + '</p>' +
    '<div class="ConflictTableWrap">' +
    '<table class="ConflictTable">' +
      '<thead>' +
        '<tr>' +
          '<th class="CbCol"></th>' +
          '<th class="FilenameCol">Name</th>' +
          '<th class="SizeCol" colspan="2">' +
            '<span class="SideLabel">' + EncodeEntities(words.leftcol) + '</span>' +
          '</th>' +
          '<th class="SizeCol" colspan="2">' +
            '<span class="SideLabel">' + EncodeEntities(words.rightcol) + '</span>' +
          '</th>' +
        '</tr>' +
        '<tr class="SubHeader">' +
          '<th></th><th></th>' +
          '<th class="SizeCol">Size</th><th class="TimeCol">Modified</th>' +
          '<th class="SizeCol">Size</th><th class="TimeCol">Modified</th>' +
        '</tr>' +
      '</thead>' +
      '<tbody>';

  for (let i = 0; i < conflicts.length; i++)
  {
    let c = conflicts[i];
    let filename = (c.source || '').split('/').pop() || c.source;
    let srcSize = c.srcSize != null ? HumanBytes(c.srcSize) : '—';
    let dstSize = c.dstSize != null ? HumanBytes(c.dstSize) : '—';
    let srcMtime = c.srcMtime != null ? new Date(c.srcMtime * 1000).toLocaleString() : '—';
    let dstMtime = c.dstMtime != null ? new Date(c.dstMtime * 1000).toLocaleString() : '—';

    // Determine which values are larger/newer for green/red highlighting
    let srcSizeCls = '';
    let dstSizeCls = '';
    if (c.srcSize != null && c.dstSize != null && c.srcSize !== c.dstSize)
    {
      srcSizeCls = c.srcSize > c.dstSize ? ' val-green' : ' val-red';
      dstSizeCls = c.dstSize > c.srcSize ? ' val-green' : ' val-red';
    }
    let srcTimeCls = '';
    let dstTimeCls = '';
    if (c.srcMtime != null && c.dstMtime != null && c.srcMtime !== c.dstMtime)
    {
      srcTimeCls = c.srcMtime > c.dstMtime ? ' val-green' : ' val-red';
      dstTimeCls = c.dstMtime > c.srcMtime ? ' val-green' : ' val-red';
    }

    html +=
      '<tr class="ConflictRow" data-index="' + i + '">' +
        '<td class="CbCol"><input type="checkbox" class="ConflictCheckbox" checked></td>' +
        '<td class="FilenameCol" title="' + EncodeEntities(c.dest || '') + '">' + EncodeEntities(filename) + '</td>' +
        '<td class="SizeCol' + srcSizeCls + '">' + srcSize + '</td>' +
        '<td class="TimeCol' + srcTimeCls + '">' + srcMtime + '</td>' +
        '<td class="SizeCol' + dstSizeCls + '">' + dstSize + '</td>' +
        '<td class="TimeCol' + dstTimeCls + '">' + dstMtime + '</td>' +
      '</tr>';
  }

  // The buttons carry BOTH which files they apply to (`data-conflict-
  // action`) and what to do with them (`data-conflict-choice`). Splitting
  // the two is what let keep-both and skip be added without a second row
  // of four buttons each: the selection filters are unchanged and the
  // choice rides alongside.
  let keepboth  = EncodeEntities(words.keepboth);
  let overwrite = EncodeEntities(words.overwrite);

  html +=
      '</tbody>' +
    '</table>' +
    '</div>' +
    '<div class="ConflictActions">' +
      '<button class="BtnConflictAction' + (words.primary === 'keepboth' ? ' Primary' : '') + '"' +
        ' data-conflict-action="checked" data-conflict-choice="keepboth">' + keepboth + ' (checked)</button>' +
      '<button class="BtnConflictAction' + (words.primary === 'overwrite' ? ' Primary' : '') + '"' +
        ' data-conflict-action="checked" data-conflict-choice="overwrite">' + overwrite + ' (checked)</button>' +
      '<button class="BtnConflictAction" data-conflict-action="newer" data-conflict-choice="overwrite">Overwrite all newer</button>' +
      '<button class="BtnConflictAction" data-conflict-action="differentsize" data-conflict-choice="overwrite">Overwrite all with different file sizes</button>' +
      '<button class="BtnConflictAction" data-conflict-action="all" data-conflict-choice="keepboth">' + keepboth + ' — all</button>' +
      '<button class="BtnConflictAction" data-conflict-action="all" data-conflict-choice="overwrite">' + overwrite + ' — all</button>' +
      '<button class="BtnConflictCancel">' + T('Cancel') + '</button>' +
    '</div>';

  div.innerHTML = html;

  // Wire up action buttons.
  //
  // `data-conflict-action`, not `data-action`: this dialog binds its own
  // listener and reads the attribute as a plain value, but `data-action`
  // is the delegated dispatcher's registry key (00a_actions.js). Sharing
  // the name meant every click here also walked the registry, found no
  // handler named "all"/"checked"/"newer"/"differentsize", and logged a
  // warning — and left the reader unable to tell which mechanism owned
  // the attribute.
  let buttons = div.querySelectorAll('.BtnConflictAction');
  for (let btn of buttons)
  {
    btn.addEventListener('click', function()
    {
      let action = this.dataset.conflictAction;
      let choice = this.dataset.conflictChoice || 'overwrite';
      let filtered = [];
      let rows = div.querySelectorAll('.ConflictRow');

      if (action === 'all')
      {
        filtered = conflicts.slice();
      }
      else if (action === 'checked')
      {
        for (let i = 0; i < rows.length && i < conflicts.length; i++)
        {
          let cb = rows[i].querySelector('.ConflictCheckbox');
          if (cb && cb.checked)
          {
            filtered.push(conflicts[i]);
          }
        }
      }
      else if (action === 'newer')
      {
        for (let i = 0; i < conflicts.length; i++)
        {
          let c = conflicts[i];
          if (c.srcMtime != null && c.dstMtime != null && c.srcMtime > c.dstMtime)
          {
            filtered.push(c);
          }
        }
      }
      else if (action === 'differentsize')
      {
        for (let i = 0; i < conflicts.length; i++)
        {
          let c = conflicts[i];
          if (c.srcSize != null && c.dstSize != null && c.srcSize !== c.dstSize)
          {
            filtered.push(c);
          }
        }
      }

      CloseModal(div);
      if (filtered.length > 0)
      {
        resolveConflicts(filtered, operation, todir, choice);
      }
      else
      {
        _gConflictResolveActive = false;
        RefreshCurrentFolder();
      }
    });
  }

  // Wire up Cancel button
  let cancelBtn = div.querySelector('.BtnConflictCancel');
  if (cancelBtn)
  {
    cancelBtn.addEventListener('click', function()
    {
      CloseModal(div);
      _gConflictResolveActive = false;
      RefreshCurrentFolder();
    });
  }

  document.body.appendChild(div);
  OpenModal(div, function()
  {
    _gConflictResolveActive = false;
    RefreshCurrentFolder();
  });
}

// ====================================================================
// Calls /_fileapi/resolve with the filtered conflicts.
//
// `choice` defaults to 'overwrite' so a caller written before keep-both
// existed keeps its behaviour — but every in-tree caller passes one.
export async function resolveConflicts(conflicts, operation, todir, choice)
{
  choice = choice || 'overwrite';

  let verb = operation === 'undelete' ? 'Restoring' : 'Resolving';

  let task = OpenStreamingTask(
    verb + ' ' + conflicts.length + ' ' + PluralWord(conflicts.length, 'conflict', 'conflicts'),
    '#3d2d00',
    { refreshOnClose: true }
  );

  let anyerror = false;

  let payload = {
    operation: operation,
    todir: todir || '',
    conflicts: conflicts.map(function(c) {
      return { source: c.source, action: choice };
    }),
    background: BatchBackground(conflicts.length)
  };

  let exitcode = await StreamAPI(
    '/_fileapi/resolve',
    payload,
    {
      onJob:   function(id) { task.jobid = id; },
      onInfo:  function(t) { task.info(t); },
      onProgress: function(v) { task.progress(v); },
      onError: function(t) { anyerror = true; task.error(t); },
    },
    task.signal
  );

  if (exitcode === -2 || task.signal.aborted)
  {
    task.finish(false, '⛔ Cancelled');
  }
  else if (exitcode === 0 && !anyerror)
  {
    task.finish(true, '✅ Conflicts resolved successfully');
  }
  else
  {
    OfferBatchRetry(task, function(paths)
    {
      // Re-resolve just the conflicts that failed, with the same choice
      // the user already made — the server echoes the source path of
      // each failed item, which is what `c.source` holds.
      let remaining = conflicts.filter(function(c)
      {
        return paths.indexOf(c.source) >= 0;
      });

      if (remaining.length)
      {
        resolveConflicts(remaining, operation, todir, choice);
      }
    });
    task.finish(false, '⚠️ Some conflicts could not be resolved');
  }

  _gConflictResolveActive = false;

  // The Recycle Bin is showing a list that a restore has just changed,
  // and `refreshOnClose` refreshes the FILE list behind it, not the
  // overlay. Without this the trashed entry the user just restored is
  // still sitting there, and clicking it again reports "not found".
  if (operation === 'undelete' && typeof ShowRecycleBin === 'function')
  {
    ShowRecycleBin();
  }
}
