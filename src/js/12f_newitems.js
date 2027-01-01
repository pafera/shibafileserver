import { RegisterAction } from './00a_actions.js';
import { PluralWord, T } from './00b_i18n.js';
import { LoadUIState, SaveUIState } from './01_state.js';
import { E, IsEmpty, StrCmp } from './03_utils.js';
import { EncodeEntities } from './04_dom.js';
import { API, StreamAPI } from './05_api.js';
import { ErrorPopup, InputPopup, Popup } from './06_popup.js';
import {
  ClearNameFilter, CloseWholeTreeProgress, SetWholeTreeProgress, Toast,
  UpdateWholeTreeProgress, WholeTreeProgress,
} from './07_search.js';
import { OpenStreamingTask } from './11_streamtask.js';
import { SortFiles } from './15_render.js';
import { ClearSelectionModel, RefreshCurrentFolder } from './16_panes.js';
import { state } from './state.js';

// ====================================================================
// Creating and finding things — new folder/file, recents, QR.
//
// New folder, new file, the folder listing helper they validate
// against, the recently-used destination folders kept in
// `localStorage`, the recent-files panel, and the QR code for the
// server's own URL.
//
// Grouped by what the user is doing (getting to a place, or making one)
// rather than by which endpoint it happens to call.
// ====================================================================
// ====================================================================
export function NewFolder(currentfolder, onfinished)
{
  InputPopup(
    `Please type the name of the new folder.`,
    async function(foldername)
    {
      let currentdir  = currentfolder || state.currentpath;
      
      if (currentdir != "/")
      {
        currentdir  += "/";
      }
      
      let results = await API(
        '/_fileapi/newfolder',
        {
          foldername: currentdir + foldername
        }
      );
      
      if (results)
      {
        if (currentfolder)
        {
          if (onfinished)
          {
            await onfinished(currentdir + foldername);
          }
        } else
        {
          await RefreshCurrentFolder();
        }
      }
    }
  );  
}

// ====================================================================
export function NewFile()
{
  InputPopup(
    `Please type the name of the new file.`,
    async function(filename)
    {
      let currentdir  = state.currentpath;
      
      if (currentdir != "/")
      {
        currentdir  += "/";
      }
      
      let results = await API(
        '/_fileapi/newfile',
        {
          filename:   currentdir + filename
        }
      );
      
      if (results)
      {
        await RefreshCurrentFolder();
      }
    }
  );  
}

// ====================================================================
// The server fetches a URL into this folder as a background job.
// Refusals (address, size, quota) answer before the job starts.
export function DownloadFromURL()
{
  InputPopup(
    T('Paste the address (http or https) of the file to download into this folder.'),
    async function(url)
    {
      url = (url || '').trim();

      if (!url)
      {
        return;
      }

      let task = OpenStreamingTask(
        '🌐 ' + T('Download from URL'),
        '#1f2f3d',
        { refreshOnClose: true }
      );

      let anyerror = false;

      let exitcode = await StreamAPI(
        '/_fileapi/urldownload',
        {
          url:    url,
          folder: state.currentpath
        },
        {
          onJob:    function(id) { task.jobid = id; },
          onInfo:   function(t) { task.info(t); },
          onProgress: function(v) { task.progress(v); },
          onError:  function(t) { anyerror = true; task.error(t); },
        },
        task.signal
      );

      if (exitcode === 0 && !anyerror)
      {
        task.finish(true, '✅ ' + T('Download from URL'));
      }
      else if (exitcode === -2)
      {
        task.finish(false, '⛔ Cancelled');
      }
      else
      {
        task.finish(false, '⚠️ Failed');
      }
    }
  );
}

// ====================================================================
export async function GetFolders(dirname)
{
  let results = await API(
    '/_fileapi/getfolders',
    {
      dirname:  dirname
    }
  );
  
  if (results)
  {
    results.dirs.sort((a, b) => StrCmp(a, b, 1));

    // The recently-used destination list is client-side now: it used to
    // live in the session cookie, which is retransmitted on every single
    // request (thumbnails included) for what is purely a convenience
    // list. The server still returns an empty `lastuseddirs` so a stale
    // cached script does not break.
    state.lastusedfolders = LoadUIState('lastUsedFolders', []);
    state.lastusedfolders.sort((a, b) => StrCmp(a, b, 1));

    return results.dirs;
  }

  return [];
}

// ====================================================================
// Maximum recently-used destination folders remembered for the move /
// copy dialog.
const MAX_LAST_USED_FOLDERS = 20;

// ====================================================================
// Records `dir` as a recently-used move/copy destination, most recent
// last, capped at MAX_LAST_USED_FOLDERS. Persisted to localStorage.
export function RecordLastUsedFolder(dir)
{
  if (!dir)
  {
    return;
  }

  let folders  =  LoadUIState('lastUsedFolders', []);

  if (!Array.isArray(folders))
  {
    folders  =  [];
  }

  // Re-adding an existing entry moves it to the front of the recency
  // order rather than duplicating it.
  folders  =  folders.filter((f) => f !== dir);

  folders.push(dir);

  while (folders.length > MAX_LAST_USED_FOLDERS)
  {
    folders.shift();
  }

  SaveUIState('lastUsedFolders', folders);

  state.lastusedfolders  =  folders;
}

// ====================================================================
// In-flight Recent Files request, so the Cancel button in the progress
// popup can abort it.
var recentfilescontroller  = null;

// ====================================================================
function CancelRecentFiles()
{
  if (recentfilescontroller)
  {
    recentfilescontroller.abort();
    recentfilescontroller  = null;
  }

  CloseWholeTreeProgress('RecentFilesProgress');

  Toast('Cancelled');
}

// ====================================================================
// Recently-modified files across the whole subtree.
//
// This used to stamp an hourglass onto its own toolbar button and never
// take it off: nothing restored the glyph on success, on failure, or on
// the 330-second client timeout, so the only thing that ever cleared it
// was an unrelated toolbar re-render. A search that came back empty —
// or one the server answered late — left a button that looked
// permanently busy, which is the "stuck on Loading" this whole path is
// answerable for.
//
// It is now streamed like the deep search: a progress popup with a live
// count and a working Cancel, and the button is restored in a `finally`
// so no exit path can leave it spinning.
export async function ShowRecentFiles()
{
  let button  = E('.RecentFilesButton');

  if (button)
  {
    button.classList.add('Busy');
  }

  if (recentfilescontroller)
  {
    recentfilescontroller.abort();
  }

  recentfilescontroller  = new AbortController();

  let mycontroller  = recentfilescontroller;
  let dirname       = state.currentpath;
  let found         = [];

  WholeTreeProgress('Finding recent files…', 'RecentFilesProgress', 'act.recentfilescancel');

  try
  {
    await StreamAPI(
      '/_fileapi/search',
      {
        foldername:       dirname,
        recent:           1,
        showhiddenfiles:  state.showhiddenfiles ? 1 : 0,
        stream:           1
      },
      {
        onInfo: function(text)
        {
          SetWholeTreeProgress('RecentFilesProgress', '.WholeTreeScanned', text);
        },

        onProgress: function(v)
        {
          UpdateWholeTreeProgress('RecentFilesProgress', v);
        },

        onResults: function(rows)
        {
          for (let r of rows)
          {
            found.push(r);
          }

          SetWholeTreeProgress(
            'RecentFilesProgress',
            '.WholeTreeCount',
            `${found.length} ${PluralWord(found.length, 'file', 'files')} so far…`
          );
        },

        onError: function(text)
        {
          ErrorPopup('Could not list recent files: ' + EncodeEntities(String(text)));
        },
      },
      mycontroller.signal
    );

    // `recent` reports one batch at the end rather than progressively —
    // it cannot name the newest N until it has seen every candidate —
    // so an aborted run has nothing partial worth keeping.
    if (!mycontroller.signal.aborted)
    {
      if (found.length)
      {
        state.currentdirs   = [];
        state.currentfiles  = found;
        // Recent-files replaces the listing; drop the previous
        // selection and the instant-search filter with it.
        ClearSelectionModel();
        ClearNameFilter();

        // SortFiles repaints, which is also what clears the popup's
        // spinner — there is no separate render call here.
        SortFiles('modifieddiffdesc');
      } else
      {
        // Say so rather than leaving the folder on screen unchanged,
        // which is indistinguishable from the button not having worked.
        // The listing is deliberately NOT replaced with an empty one:
        // throwing away what the user was looking at to show them
        // nothing is the worse of the two.
        Toast('No recent files found', 3000);
      }
    }
  } finally
  {
    // Whatever happened — success, network error, timeout, cancel — the
    // button goes back. That is the bug this function existed to have.
    if (button)
    {
      button.classList.remove('Busy');
    }

    CloseWholeTreeProgress('RecentFilesProgress');

    if (mycontroller === recentfilescontroller)
    {
      recentfilescontroller  = null;
    }
  }

  return [];
}

RegisterAction('act.recentfilescancel', () => CancelRecentFiles());

// ====================================================================
export async function ShowQRCode(anchor)
{
  Popup(
`<div class="Center">
  <div class="LocalIP" style="margin: 0.5em; font-weight: bold; font-size: 1.3em; word-wrap: break-word;"></div>
  <div id="QRCodeDiv" style="margin: 0.5em;">
  </div>
  <div class="QRFingerprint" hidden></div>
</div>
<div class="ButtonBar">
  <button type="button" data-action="popup.close">${T('Back')}</button>
</div>
    `,
    {
      parent:           anchor || E('.QRCodeButton'),
      // Wider than the 256px code itself: the certificate fingerprint
      // below it is 95 characters, and wrapping it into eight lines
      // makes it unreadable for the one job it has, which is being
      // compared character by character against what the browser shows.
      width:            340,
      closeonmouseout:  1
    }
  );

  let jsondata  = await API('/_fileapi/publicurl');
  
  if (jsondata && !IsEmpty(jsondata.url))
  {
    E('.LocalIP').innerText  = jsondata.url;

    new QRCode(
      "QRCodeDiv", 
      {
        text:     jsondata.url,
        width:    256,
        height:   256,
      }
    );

    // Under HTTPS with a self-signed certificate the recipient gets a
    // browser interstitial, and clicking through one is exactly the
    // habit that makes interception work: the warning says "this could
    // be an attacker" and gives them no way to tell. The fingerprint is
    // that way — what their browser shows has to match what this server,
    // in front of them, says.
    //
    // Only shown when there is one. Beside an `http://` link it would
    // be noise, and beside a certificate issued by a real CA the browser
    // is already doing this check properly.
    let fingerprint = E('.QRFingerprint');

    if (fingerprint && jsondata.fingerprint)
    {
      fingerprint.hidden = false;

      // Built as nodes rather than markup: the fingerprint is server
      // data and the whole point of showing it is that it is exact.
      let label = document.createElement('div');

      label.className   = 'QRFingerprintLabel';
      label.textContent = 'Certificate fingerprint (SHA-256) — your browser should show this:';

      let value = document.createElement('code');

      value.className   = 'QRFingerprintValue';
      value.textContent = jsondata.fingerprint;

      fingerprint.appendChild(label);
      fingerprint.appendChild(value);
    }
  }
}
