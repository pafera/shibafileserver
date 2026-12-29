import { RegisterActions } from '../00a_actions.js';
import { T } from '../00b_i18n.js';
import { EncodeEntities } from '../04_dom.js';
import { StreamAPI } from '../05_api.js';
import { CloseModal, CloseThisPopup, OpenModal } from '../06_popup.js';
import { Toast } from '../07_search.js';
import { RequireAuth } from '../08_sort_view.js';
import { GetSelectedFilePaths } from '../10_fileops.js';
import { DismissBackgroundTask, OpenStreamingTask } from '../11_streamtask.js';
import { state } from '../state.js';

// ====================================================================
// The SHA-256 manifest — recording digests, and verifying against them.
//
// Every upload is already hashed as its body streams past, because a
// peer-to-peer send verifies the transfer. Until the manifest existed
// that digest was reported once and discarded; now it is kept, and this
// is the surface for using it.
//
// The distinction the whole feature turns on, and therefore the one this
// UI must not blur:
//
//   verified   re-read and identical to the record
//   stale      contents differ AND the size or mtime moved — an edit
//   corrupt    contents differ and size AND mtime did NOT — damage
//   unrecorded no digest was ever taken; not a failure, just unknown
//
// If everything that differs were shown the same way, the report would
// be noise and nobody would read the one line that mattered. So
// `corrupt` gets its own colour, its own icon, and its own summary line.
// ====================================================================

// How each verdict is shown. Keyed by the server's slug so a verdict
// this build does not know about renders as itself rather than being
// silently dropped.
const CHECKSUM_VERDICTS = {
  verified:   { icon: '✅', label: 'Verified',   cls: 'Verified' },
  unchanged:  { icon: '✅', label: 'Unchanged',  cls: 'Verified' },
  stale:      { icon: '✏️', label: 'Changed',    cls: 'Stale' },
  corrupt:    { icon: '🛑', label: 'CORRUPT',    cls: 'Corrupt' },
  unrecorded: { icon: '❔', label: 'No record',  cls: 'Unrecorded' },
  unreadable: { icon: '⚠️', label: 'Unreadable', cls: 'Unreadable' },
};

function ChecksumVerdict(slug)
{
  return CHECKSUM_VERDICTS[slug] || { icon: '•', label: slug, cls: '' };
}

// --------------------------------------------------------------------
// Runs one checksum action over the current selection and shows the
// result.
//
// `record` and `verify` both read every byte of every selected file, so
// they stream: a folder of 4 GB videos is minutes of work, and a spinner
// with no per-file progress is indistinguishable from a hang.
async function RunChecksumAction(action, title)
{
  let files = GetSelectedFilePaths();

  if (!files.length)
  {
    Toast('Select some files first.');
    return;
  }

  if (!state.canwrite)
  {
    RequireAuth(function() { RunChecksumAction(action, title); });
    return;
  }

  let task = OpenStreamingTask(title, '#00263d', {});

  let rows = [];
  let summary = null;

  let exitcode = await StreamAPI(
    '/_fileapi/checksums',
    { action: action, files: files },
    {
      onInfo:    function(t) { task.info(t); },
      onProgress: function(v) { task.progress(v); },
      onResults: function(list) { rows = rows.concat(list); },
      onSummary: function(v) { summary = v; },
      // Per-item errors are already carried in the rows, so they are
      // shown in the table rather than duplicated into the task log.
      onError:   function(t) { task.error(t); },
    },
    task.signal
  );

  if (exitcode === -2 || task.signal.aborted)
  {
    task.finish(false, '⛔ Cancelled');
    return;
  }

  let mismatches = summary ? (summary.mismatches || 0) : 0;

  task.finish(
    mismatches === 0,
    mismatches === 0 ? '✅ Finished' : '⚠️ ' + mismatches + ' file(s) differ'
  );

  DismissBackgroundTask(task.id, false);

  ShowChecksumReport(rows, action);
}

// --------------------------------------------------------------------
// The result table.
function ShowChecksumReport(rows, action)
{
  let div = document.createElement('div');
  div.className = 'ChecksumReportDialog';

  let corrupt = rows.filter(function(r) { return r.verdict === 'corrupt'; });

  let html =
    '<h2>🔒 ' + (action === 'record' ? 'Recorded' : 'Checksum report') + '</h2>';

  // The corruption banner goes ABOVE the table, because a single
  // corrupt file inside two hundred verified ones is exactly the row a
  // scrolling table buries.
  if (corrupt.length)
  {
    html +=
      '<div class="ChecksumAlarm">' +
        '🛑 ' + corrupt.length + ' file(s) changed on disk while their size and ' +
        'modification time did not. Nothing legitimate does that — this is what ' +
        'silent corruption looks like, and these files should be restored from a backup.' +
      '</div>';
  }

  html +=
    '<div class="ChecksumTableWrap">' +
      '<table class="ChecksumTable">' +
        '<thead><tr><th></th><th>File</th><th>State</th><th>SHA-256</th></tr></thead>' +
        '<tbody>';

  for (let row of rows)
  {
    let verdict = ChecksumVerdict(row.verdict);
    let digest = row.sha256 || '';

    html +=
      '<tr class="Checksum' + verdict.cls + '">' +
        '<td class="ChecksumIcon">' + verdict.icon + '</td>' +
        '<td class="ChecksumPath">' + EncodeEntities(row.path || '') + '</td>' +
        '<td class="ChecksumVerdict">' + EncodeEntities(verdict.label) + '</td>' +
        // Truncated for width, full value in the tooltip: a digest is
        // for comparing, and the first twelve hex characters separate
        // anything a human is going to eyeball.
        '<td class="ChecksumDigest" title="' + EncodeEntities(digest) + '">' +
          EncodeEntities(digest.substring(0, 12)) +
        '</td>' +
      '</tr>';
  }

  html +=
        '</tbody>' +
      '</table>' +
    '</div>' +
    '<div class="ChecksumActions">' +
      '<button class="BtnChecksumClose">' + T('Close') + '</button>' +
    '</div>';

  div.innerHTML = html;
  document.body.appendChild(div);

  div.querySelector('.BtnChecksumClose').addEventListener('click', function()
  {
    CloseModal(div);
  });

  OpenModal(div);
}

RegisterActions({
  'menu.recordchecksums': function(e, el) {
    RunChecksumAction('record', 'Hashing files');
    CloseThisPopup(el);
  },
  'menu.verifychecksums': function(e, el) {
    RunChecksumAction('verify', 'Verifying checksums');
    CloseThisPopup(el);
  },
  'menu.listchecksums': function(e, el) {
    RunChecksumAction('list', 'Reading the manifest');
    CloseThisPopup(el);
  },
});
