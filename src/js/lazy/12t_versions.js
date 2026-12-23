import { AppURL } from '../00_globals.js';
import { T } from '../00b_i18n.js';
import { HumanBytes } from '../03_utils.js';
import { EncodeEntities } from '../04_dom.js';
import { API } from '../05_api.js';
import { CloseModal, OpenModal, Parent } from '../06_popup.js';
import { Toast } from '../07_search.js';
import { RefreshCurrentFolder } from '../16_panes.js';
import { state } from '../state.js';

// ====================================================================
// Previous versions of one file — `/_fileapi/versions`.
//
// Every overwrite already trashes what it replaced; this is the first
// UI that lets anybody SEE that history instead of only stumbling on the
// `.deleted` names in the Recycle Bin. One plain JSON dialog rather than
// a streaming overlay: the list is at most a handful of rows for one
// file, not a whole-tree walk.
// ====================================================================

// --------------------------------------------------------------------
// "Versions…" in the file context menu. Refuses on a directory row —
// version history is a per-FILE thing, and `currentelement`/`currentpath`
// is the same pair `CopyFilePath` reads for the same reason.
export async function ShowFileVersions()
{
  let row = Parent(state.currentelement, '.FileEntry');

  if (!row || row.classList.contains('Directory'))
  {
    Toast(T('Select a file first.'), 2000, 'error');
    return;
  }

  let nameEl = row.querySelector('.FileName');

  if (!nameEl)
  {
    Toast(T('Select a file first.'), 2000, 'error');
    return;
  }

  let filename = nameEl.textContent;
  let path     = state.currentpath === '/' ? '/' + filename : state.currentpath + '/' + filename;

  let response = await API('/_fileapi/versions', {
    action: 'list',
    path:   encodeURIComponent(path)
  });

  // API() already toasted the reason on failure.
  if (!response) { return; }

  RenderFileVersions(filename, response.versions || []);
}

// --------------------------------------------------------------------
function RenderFileVersions(filename, versions)
{
  let div = document.createElement('div');
  div.className = 'FileVersionsDialog';

  let html =
    '<h2>🕓 ' + T('Versions') + ' — ' + EncodeEntities(filename) + '</h2>';

  if (!versions.length)
  {
    html +=
      '<p class="FileVersionsEmpty">' +
        T('No earlier versions of this file are recorded.') +
      '</p>';
  }
  else
  {
    html +=
      '<div class="FileVersionsTableWrap">' +
        '<table class="FileVersionsTable">' +
          '<thead><tr>' +
            '<th>' + T('Replaced') + '</th>' +
            '<th>' + T('Size') + '</th>' +
            '<th>' + T('By') + '</th>' +
            '<th></th>' +
          '</tr></thead>' +
          '<tbody>';

    for (let v of versions)
    {
      let when = v.replaced ? new Date(v.replaced * 1000).toLocaleString() : '—';
      let by   = v.by ? EncodeEntities(v.by) : '—';

      html +=
        '<tr>' +
          '<td>' + EncodeEntities(when) + '</td>' +
          '<td>' + HumanBytes(v.size || 0) + '</td>' +
          '<td>' + by + '</td>' +
          '<td class="FileVersionsRowActions">' +
            '<a href="' + EncodeEntities(AppURL('/_fileapi/versiondownload?id=' + encodeURIComponent(v.id))) + '" download>' +
              '⬇ ' + T('Download') +
            '</a>' +
            '<button class="BtnFileVersionRestore" data-id="' + EncodeEntities(v.id) + '">' +
              '↩ ' + T('Restore') +
            '</button>' +
          '</td>' +
        '</tr>';
    }

    html += '</tbody></table></div>';
  }

  html +=
    '<div class="FileVersionsActions">' +
      '<button class="BtnFileVersionsClose">' + T('Close') + '</button>' +
    '</div>';

  div.innerHTML = html;
  document.body.appendChild(div);

  div.querySelector('.BtnFileVersionsClose').addEventListener('click', function()
  {
    CloseModal(div);
  });

  for (let btn of div.querySelectorAll('.BtnFileVersionRestore'))
  {
    btn.addEventListener('click', function()
    {
      RestoreFileVersion(div, btn.dataset.id);
    });
  }

  OpenModal(div);
}

// --------------------------------------------------------------------
// The current file is trashed as its own new version before the chosen
// one is put back — the server does that, this just tells the user so
// the confirmation is not a surprise.
async function RestoreFileVersion(dialog, id)
{
  if (!confirm(T('Restore this version? The current contents will be kept as a version of their own.')))
  {
    return;
  }

  let response = await API('/_fileapi/versions', { action: 'restore', version: id });

  if (!response) { return; }

  CloseModal(dialog);
  Toast(T('Version restored.'), 3000);
  RefreshCurrentFolder();
}
