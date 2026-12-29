import { AppURL } from '../00_globals.js';
import { RegisterActions } from '../00a_actions.js';
import { T } from '../00b_i18n.js';
import { GetExtension } from '../03_utils.js';
import { EncodeEntities } from '../04_dom.js';
import { BatchBackground, StreamAPI } from '../05_api.js';
import { CloseModal, CloseThisPopup, OpenModal } from '../06_popup.js';
import { Toast } from '../07_search.js';
import { RequireAuth } from '../08_sort_view.js';
import { GetSelectedFilePaths } from '../10_fileops.js';
import { OpenStreamingTask } from '../11_streamtask.js';
import { OfferBatchRetry } from '../16_panes.js';
import { IMAGES, VIDEOS } from '../generated/formats.js';
import { state } from '../state.js';

// ====================================================================
// Batch rename — one pattern across a selection, with a live preview.
//
// The interesting property of this dialog is what it does NOT do: it
// does not compute the new names. Every keystroke asks the server for a
// plan (`preview: 1`) and renders what comes back, and pressing Rename
// sends the same request without `preview`.
//
// That is a round trip per keystroke, which is more traffic than
// computing the names locally would cost. It buys the one thing worth
// paying for: the preview the user approves and the names actually
// written come from the same code. A locally-computed preview is a
// second implementation of the rule, and the moment the two disagree —
// a different regex flavour, a different idea of where the extension
// starts — the user has approved one thing and received another, across
// a hundred files at once.
//
// The request is debounced and the previous one aborted, so typing does
// not queue a plan per character.
// ====================================================================

// How long typing settles before a preview is requested.
const BATCH_RENAME_PREVIEW_DELAY = 250;

// The in-flight preview, so a newer keystroke can abandon an older
// answer. Without this a slow request can land after a fast one and
// paint a preview of a pattern the user has already changed.
let gBatchRenamePreview = null;
let gBatchRenameTimer   = null;

// --------------------------------------------------------------------
// The batch-rename dialog's markup.
//
// Fifty lines of string concatenation, lifted out of
// `BatchRenameFiles` so that what remains there is the behaviour: the
// live preview request, the mode-dependent field visibility, and the
// apply path. Nothing here varies except the file count in the title.
function BatchRenameDialogHTML(count)
{
  return (
    '<h2>↪ Batch Rename ' + count + ' file(s)</h2>' +
    '<div class="BatchRenameControls">' +
      '<label>Mode' +
        '<select class="BatchRenameMode">' +
          '<option value="replace">Find and replace</option>' +
          '<option value="regex">Regular expression</option>' +
          '<option value="template">Numbered template</option>' +
        '</select>' +
      '</label>' +
      '<label>Applies to' +
        '<select class="BatchRenameScope">' +
          '<option value="stem">Name (keep extension)</option>' +
          '<option value="extension">Extension only</option>' +
          '<option value="whole">Whole file name</option>' +
        '</select>' +
      '</label>' +
      '<label class="BatchRenameFindLabel">Find' +
        '<input type="text" class="BatchRenameFind" placeholder="IMG_">' +
      '</label>' +
      '<label>Replace with' +
        '<input type="text" class="BatchRenameReplace" placeholder="Holiday-">' +
      '</label>' +
      '<label class="BatchRenameNumberLabel">Start at' +
        '<input type="number" class="BatchRenameStart" value="1" min="0">' +
      '</label>' +
      '<label class="BatchRenameNumberLabel">Digits' +
        '<input type="number" class="BatchRenamePadding" value="3" min="1" max="12">' +
      '</label>' +
      '<label>Case' +
        '<select class="BatchRenameCasing">' +
          '<option value="none">Leave alone</option>' +
          '<option value="lower">lowercase</option>' +
          '<option value="upper">UPPERCASE</option>' +
          '<option value="title">Title Case</option>' +
        '</select>' +
      '</label>' +
    '</div>' +
    '<p class="BatchRenameHint"></p>' +
    '<div class="BatchRenameTableWrap">' +
      '<table class="BatchRenameTable">' +
        '<thead><tr><th>Preview</th><th>Now</th><th></th><th>After</th></tr></thead>' +
        '<tbody class="BatchRenameRows"></tbody>' +
      '</table>' +
    '</div>' +
    '<p class="BatchRenameSummary"></p>' +
    '<div class="BatchRenameActions">' +
      '<button class="BtnBatchRenameApply" disabled>Rename</button>' +
      '<button class="BtnBatchRenameCancel">' + T('Cancel') + '</button>' +
    '</div>'
  );
}

// --------------------------------------------------------------------
// Opens the batch rename dialog for the current selection.
async function BatchRenameFiles()
{
  let files = GetSelectedFilePaths();

  if (!files.length)
  {
    Toast('Select some files to rename first.');
    return;
  }

  if (!state.canwrite)
  {
    RequireAuth(BatchRenameFiles);
    return;
  }

  // The server takes entry NAMES plus the folder they live in, not full
  // paths: a batch rename happens inside one directory by definition,
  // and taking paths would make "rename into another folder" expressible
  // in a request that has none of move's checks.
  let basedir = state.currentpath.replace(/\/+$/, '') || '/';
  let names   = files.map(function(p) { return p.split('/').pop(); });

  let div = document.createElement('div');
  div.className = 'BatchRenameDialog';

  div.innerHTML = BatchRenameDialogHTML(names.length);

  document.body.appendChild(div);

  let modeEl    = div.querySelector('.BatchRenameMode');
  let scopeEl   = div.querySelector('.BatchRenameScope');
  let findEl    = div.querySelector('.BatchRenameFind');
  let replaceEl = div.querySelector('.BatchRenameReplace');
  let startEl   = div.querySelector('.BatchRenameStart');
  let padEl     = div.querySelector('.BatchRenamePadding');
  let casingEl  = div.querySelector('.BatchRenameCasing');
  let rowsEl    = div.querySelector('.BatchRenameRows');
  let summaryEl = div.querySelector('.BatchRenameSummary');
  let hintEl    = div.querySelector('.BatchRenameHint');
  let applyEl   = div.querySelector('.BtnBatchRenameApply');

  // Fields that mean nothing in the current mode are hidden rather than
  // disabled: a greyed-out "Find" box next to a numbering template is
  // still a box the user reads and wonders about.
  function SyncModeFields()
  {
    let mode = modeEl.value;

    div.querySelector('.BatchRenameFindLabel').style.display =
      mode === 'template' ? 'none' : '';

    for (let el of div.querySelectorAll('.BatchRenameNumberLabel'))
    {
      el.style.display = mode === 'template' ? '' : 'none';
    }

    hintEl.textContent =
      mode === 'regex'
        ? 'Captures are available in the replacement as $1, $2, …'
        : mode === 'template'
          ? 'Placeholders: {name} {ext} {n} {index}'
          : '';
  }

  function CurrentRequest(preview)
  {
    return {
      folder:  basedir,
      files:   names,
      mode:    modeEl.value,
      scope:   scopeEl.value,
      find:    findEl.value,
      replace: replaceEl.value,
      casing:  casingEl.value,
      start:   parseInt(startEl.value, 10) || 0,
      padding: parseInt(padEl.value, 10) || 1,
      preview: preview ? 1 : 0
    };
  }

  // ------------------------------------------------------------------
  // Ask for a plan and paint it.
  async function Refresh()
  {
    if (gBatchRenamePreview)
    {
      gBatchRenamePreview.abort();
    }

    gBatchRenamePreview = new AbortController();

    let rows = [];
    let summary = null;
    let errors = [];

    let exitcode = await StreamAPI(
      '/_fileapi/batchrename',
      CurrentRequest(true),
      {
        onResults: function(list) { rows = rows.concat(list); },
        onSummary: function(v) { summary = v; },
        onError:   function(t) { errors.push(t); },
      },
      gBatchRenamePreview.signal
    );

    if (gBatchRenamePreview.signal.aborted)
    {
      return;
    }

    if (exitcode !== 0)
    {
      rowsEl.innerHTML = '';
      summaryEl.textContent = errors.join(' ') || 'Could not build a preview.';
      summaryEl.className = 'BatchRenameSummary HasProblems';
      applyEl.disabled = true;
      return;
    }

    let html = '';

    for (let row of rows)
    {
      let unchanged = row.from === row.to && !row.problem;

      let ext       = GetExtension(row.from).toLowerCase();
      let isImage   = IMAGES.has(ext);
      let isVideo   = VIDEOS.has(ext);
      let thumbPath = basedir + (basedir === '/' ? '' : '/') + row.from;

      let thumbCell;
      if (isImage || isVideo)
      {
        thumbCell = '<td class="BatchRenamePreview"><img alt="" draggable="false" loading="lazy" src="' + AppURL('/_thumbnailer') + encodeURIComponent(thumbPath) + '" data-error-action="thumb.fallbackbig" data-fallback="' + (isImage ? '\uD83D\uDDBC\uFE0F' : '\uD83C\uDFAC') + '"></td>';
      }
      else
      {
        thumbCell = '<td class="BatchRenamePreview">\uD83D\uDCC4</td>';
      }

      html +=
        '<tr class="' + (row.problem ? 'BatchRenameBad' : unchanged ? 'BatchRenameSame' : '') + '">' +
          thumbCell +
          '<td class="BatchRenameFrom">' + EncodeEntities(row.from) + '</td>' +
          '<td class="BatchRenameArrow">' + (unchanged ? '=' : '→') + '</td>' +
          '<td class="BatchRenameTo">' +
            EncodeEntities(row.to) +
            (row.problem
              ? '<span class="BatchRenameProblem"> — ' + EncodeEntities(row.problem) + '</span>'
              : '') +
          '</td>' +
        '</tr>';
    }

    rowsEl.innerHTML = html;

    let planned  = summary ? (summary.planned || 0) : 0;
    let problems = summary ? (summary.problems || 0) : 0;

    if (problems > 0)
    {
      // The server refuses a plan with any problem as a whole, so the
      // button says so rather than letting the user press it and find
      // out. A half-renamed selection is much harder to reason about
      // than one that did not run.
      summaryEl.textContent =
        problems + ' name(s) cannot be used — nothing will be renamed until the pattern changes.';
      summaryEl.className = 'BatchRenameSummary HasProblems';
      applyEl.disabled = true;
    }
    else
    {
      summaryEl.textContent = planned + ' of ' + rows.length + ' file(s) would be renamed.';
      summaryEl.className = 'BatchRenameSummary';
      applyEl.disabled = planned === 0;
    }
  }

  function ScheduleRefresh()
  {
    clearTimeout(gBatchRenameTimer);
    gBatchRenameTimer = setTimeout(Refresh, BATCH_RENAME_PREVIEW_DELAY);
  }

  for (let el of [findEl, replaceEl, startEl, padEl])
  {
    el.addEventListener('input', ScheduleRefresh);
  }

  for (let el of [modeEl, scopeEl, casingEl])
  {
    el.addEventListener('change', function()
    {
      SyncModeFields();
      ScheduleRefresh();
    });
  }

  applyEl.addEventListener('click', async function()
  {
    CloseModal(div);
    await ApplyBatchRename(CurrentRequest(false));
  });

  div.querySelector('.BtnBatchRenameCancel').addEventListener('click', function()
  {
    CloseModal(div);
  });

  SyncModeFields();
  OpenModal(div, function()
  {
    clearTimeout(gBatchRenameTimer);

    if (gBatchRenamePreview)
    {
      gBatchRenamePreview.abort();
      gBatchRenamePreview = null;
    }
  });

  findEl.focus();
  await Refresh();
}

// --------------------------------------------------------------------
// Carries out the plan the user just approved.
async function ApplyBatchRename(request)
{
  let task = OpenStreamingTask('Renaming files', '#003d3d', { refreshOnClose: true });

  let anyerror = false;

  let exitcode = await StreamAPI(
    '/_fileapi/batchrename',
    // The approved plan, plus the detach flag. `preview` requests never
    // reach here, which is what keeps a job out of the live preview.
    { ...request, background: BatchBackground((request.files || []).length) },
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
    task.finish(true, '✅ Renamed');
  }
  else
  {
    OfferBatchRetry(task, function(paths)
    {
      // Re-plan and re-run the rename for just the failed names. The
      // server echoes the ORIGINAL name for each failed step, which is
      // exactly what request.files holds, so the subset is a valid
      // request with the same mode/pattern the user approved.
      ApplyBatchRename({ ...request, files: paths });
    });
    task.finish(false, '⚠️ Some files could not be renamed');
  }
}

RegisterActions({
  'menu.batchrename': function(e, el) { BatchRenameFiles(); CloseThisPopup(el); },
});
