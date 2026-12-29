import { alreadydeleted, AppURL } from './00_globals.js';
import { RegisterAction } from './00a_actions.js';
import { PluralWord, T } from './00b_i18n.js';
import { GetExtension } from './03_utils.js';
import { AddHandler, EncodeEntities } from './04_dom.js';
import { BatchBackground, StreamAPI, TreeBackground } from './05_api.js';
import { CloseThisPopup, ExitFullScreen, Parent, Popup } from './06_popup.js';
import { Toast } from './07_search.js';
import { RequireAuth } from './08_sort_view.js';
import { ChangeImage } from './09_slideshow.js';
import { OpenStreamingTask } from './11_streamtask.js';
import { FormatTableSize, SelectNone } from './15_render.js';
import {
  EntryDisplayName, OfferBatchRetry, RefreshCurrentFolder, RowName,
  SelectedEntryNames,
} from './16_panes.js';
import { NewestUndoId, ToastWithUndo } from './17_undo.js';
import { IMAGES, VIDEOS } from './generated/formats.js';
import { state } from './state.js';


// ====================================================================
var gDeleting  = 0;   // guards double-trigger on silent single-file deletes
var gDeletingSlideshow  = 0;   // guards double-trigger on slideshow deletes

export function GetSelectedFilePaths()
{
  let files   = [];
  // Strip any trailing slash so that basedir + "/" + filename never
  // produces "//". window.location.pathname can carry a trailing slash
  // on initial load, and the server-side substring calculation expects
  // no double separator.
  let basedir = state.currentpath.replace(/\/+$/, '');
  
  if (basedir != "/")
  {
    basedir += "/";
  }
  
  // Read the selection MODEL, not the DOM.
  //
  // This used to be `Q('.FileList .Selected')`, which returns only the
  // rows that are currently rendered. That was correct while every entry
  // had a row, but it is the reason row virtualization was unsafe: the
  // moment off-screen rows stop being emitted, a "select all → delete"
  // quietly becomes a partial delete, with the UI still reporting the
  // full count. gSelection is unaffected by what is on screen.
  //
  // SelectedEntryNames walks the listing in render order, so the paths
  // come back in the same order the DOM used to yield them (rather than
  // in Set insertion order), and it applies the same hidden-file filter
  // the renderer does — which is what the old `style.display == 'none'`
  // skip was standing in for.
  for (let name of SelectedEntryNames())
  {
    files.push((basedir + name).normalize('NFC'));
  }

  // currentelement is the row whose context menu was last opened. It is
  // folded into the selection so single-file menu actions work without
  // ticking the checkbox first. It must be re-validated on every read:
  // a detached node (list re-rendered, or scrolled out of a virtualized
  // window) or a node in the inactive pane still answers Parent(), so an
  // unguarded read would attach the active pane's basedir to a filename
  // the user never selected — carrying a file from one operation into
  // the next.
  let currentrow  = state.currentelement ? Parent(state.currentelement, '.FileEntry') : null;

  if (currentrow && Parent(currentrow, '.FileList')
    && document.body.contains(currentrow))
  {
    let name  = RowName(currentrow);

    if (name !== null)
    {
      let currentfilename = (basedir + name).normalize('NFC');

      if (files.indexOf(currentfilename) == -1)
      {
        files.push(currentfilename);
      }
    }
  }

  return files;
}

// ====================================================================
// Is this path an item already in the trash?
//
// A SUFFIX test, matching is_soft_deleted() on the server. It used to be
// `name.has('.deleted')`, i.e. indexOf != -1, so a perfectly ordinary
// file called `release.deleted.txt` counted as trash — and because a
// single trash-looking entry escalated the whole selection to a
// permanent delete, one such file in a folder turned every subsequent
// Delete into an irreversible one for everything selected with it.
export function IsTrashedPath(path)
{
  return typeof path === 'string' && path.endsWith('.deleted');
}

// ====================================================================
// Splits a delete selection into the subset that can only be removed
// permanently and the subset that goes to the trash.
//
// Kept as a pure function because it is the rule that decides which
// files are destroyed: it used to be an "if any item looks trashed,
// escalate everything" loop, and the difference between that and this
// is whole files. It mirrors delete_mode() in mutate.shiba — the server
// makes the same call per item, and the two must agree, or the UI
// confirms one set of files and the server acts on another.
export function SplitDeleteTargets(files, permanentdelete)
{
  if (permanentdelete)
  {
    return { permanent: files.slice(), trash: [] };
  }

  return {
    permanent:  files.filter(IsTrashedPath),
    trash:      files.filter(f => !IsTrashedPath(f)),
  };
}

// ====================================================================
export async function DeleteFile(permanentdelete)
{
  if (gDeleting)
  {
    return;
  }

  let files = GetSelectedFilePaths().filter(x => !alreadydeleted.has(x));

  if (!files.length)
  {
    return;
  }

  // Snapshot selection before prompting; if login intervenes
  // and the user finishes typing in another panel, the original files
  // (and the permanentdelete flag) are preserved for replay.
  if (!state.canwrite)
  {
    RequireAuth(function() { DeleteFile(permanentdelete); });
    return;
  }

  // Split the selection rather than escalating it. An item already in
  // the trash can only be removed permanently — the server refuses to
  // trash it twice — but that is a fact about THAT item, and it used
  // to be applied to the whole batch: selecting one `.deleted` entry
  // alongside five live files permanently destroyed all six. Live
  // files keep going to the trash; only the already-trashed subset
  // takes the irreversible path, and only that subset is listed in
  // the confirmation.
  let split           = SplitDeleteTargets(files, permanentdelete);
  let permanentfiles  = split.permanent;
  let trashfiles      = split.trash;

  if (!permanentfiles.length)
  {
    await SoftDeleteFiles(trashfiles);
    return;
  }

  // Confirm only the irreversible subset, then let the reversible one
  // follow once the user has said yes.
  ConfirmPermanentDelete(permanentfiles, async function()
  {
    await PermanentDeleteFiles(permanentfiles);

    if (trashfiles.length)
    {
      await SoftDeleteFiles(trashfiles);
    }
  });
}

// ====================================================================
// Puts `files` in the trash (a reversible, undoable soft delete).
export async function SoftDeleteFiles(files)
{
  if (!files.length)
  {
    return;
  }

  // Single file: delete silently without streaming overlay
  if (files.length === 1)
  {
    if (gDeleting)
    {
      return;
    }

    gDeleting = 1;

    try
    {
      let anyerror = false;
      let errormsg = '';

      let exitcode = await StreamAPI(
        '/_fileapi/delete',
        { files: files },
        { onError: function(t) { anyerror = true; errormsg = t; } }
      );

      if (exitcode === 0 && !anyerror) {
        alreadydeleted.extend(files);
        SelectNone();
        await RefreshCurrentFolder();

        // The multi-file path ends in a streaming overlay saying what
        // happened; this one used to say nothing at all, leaving the
        // row's icon as the only signal that anything had. Since the
        // delete is soft and an undo entry was recorded for it, the
        // confirmation can carry the reversal with it.
        ToastWithUndo('Deleted ' + files[0].split('/').pop(), await NewestUndoId());
      } else {
        Toast(T('Delete failed') + (errormsg ? ': ' + errormsg : ''), 5000, 'error');
      }
    } finally {
      gDeleting = 0;
    }
    return;
  }

  let task = OpenStreamingTask(
    `Deleting ${files.length} ${PluralWord(files.length, 'file', 'files')}`,
    '#3d0000',
    { refreshOnClose: true }
  );

  let anyerror = false;

  let exitcode = await StreamAPI(
    '/_fileapi/delete',
    { files: files, background: BatchBackground(files.length) },
    {
      onJob:   function(id) { task.jobid = id; },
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
    task.finish(true, '✅ Deleted successfully');
  } else {
    OfferBatchRetry(task, SoftDeleteFiles);
    task.finish(false, '⚠️ Finished with errors');
  }
}

// ====================================================================
// Removes `files` from the filesystem for good. Callers must have
// confirmed with the user first — see ConfirmPermanentDelete.
export async function PermanentDeleteFiles(files)
{
  if (!files.length)
  {
    return;
  }

  let task = OpenStreamingTask(
    `Permanently deleting ${files.length} ${PluralWord(files.length, 'file', 'files')}`,
    '#3d0000',
    { refreshOnClose: true }
  );

  let anyerror = false;

  let exitcode = await StreamAPI(
    '/_fileapi/delete',
    { files: files, permanentdelete: 1, background: TreeBackground(files) },
    {
      onJob:   function(id) { task.jobid = id; },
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
  } else {
    // No second confirmation on retry: the user confirmed these exact
    // paths moments ago and the failures are the ones that did NOT get
    // deleted, so nothing new is being put at risk.
    OfferBatchRetry(task, PermanentDeleteFiles);
    task.finish(false, '⚠️ Finished with errors');
  }
}

// ====================================================================
// Shows the "gone forever" confirmation listing `files`, and calls
// `onconfirm` if the user goes through with it.
//
// `stripdir` and `sizes` are optional and default to the current folder,
// which is where every caller but one operates. The Recycle Bin passes
// its own: its paths are root-relative and can name any subdirectory, so
// stripping the current folder off them would leave the wrong display
// name, and the sizes it wants are the ones it just streamed in — for
// files that are, by definition, no longer in `currentfiles`.
//
// `dirs` is the same story for directories: a Set of the display names
// that are folders, so the preview can say 📁 rather than calling every
// entry a document. It defaults to the current folder's subdirectories,
// which live in `currentdirs` — a separate array from `currentfiles`,
// which is why deriving it from the size lookup alone would never see
// one.
export function ConfirmPermanentDelete(files, onconfirm, stripdir, sizes, dirs)
{
      if (stripdir === undefined || stripdir === null)
      {
        stripdir = state.currentpath === '/' ? '/' : state.currentpath.replace(/\/+$/, '') + '/';
      }

      // Size lookup, keyed by the display name the preview derives from
      // each path (filename → raw bytes).
      let sizeMap = sizes || {};

      if (!sizes)
      {
        for (let cf of state.currentfiles)
        {
          sizeMap[cf.filename] = cf.size;
        }
      }

      let dirSet = dirs;

      if (!dirSet)
      {
        dirSet = new Set();

        for (let cd of (typeof state.currentdirs !== 'undefined' ? state.currentdirs : []))
        {
          dirSet.add(EntryDisplayName(cd));
        }
      }

      let popupclass  = Popup(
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
        function()
        {
          // Close confirmation BEFORE showing streaming overlay (avoid stacking)
          CloseThisPopup(popupclass);

          onconfirm();
        }
      );
}

// ====================================================================
// Build a detailed table (thumbnail, filename, size) for the permanent
// delete confirmation popup. sizeMap is either a Map or plain object
// keyed by display-name whose values are raw byte counts; when null,
// the size column is left empty (DiskUsage fallback reads formatted
// text from the overlay instead).
//
// `dirset` is a Set (or anything with `.has`) of the display names that
// are directories. A folder used to be drawn with the document icon and
// no size, so the one row in the list that could take a whole subtree
// with it looked exactly like the smallest thing in it — on the dialog
// whose entire job is to show what is about to be destroyed.
export function BuildDeletePreviewHTML(files, stripdir, sizeMap, dirset)
{
  let rows = [];

  for (let f of files)
  {
    let dispName = f.replace(stripdir, '');
    let safeName = EncodeEntities(dispName);
    let ext = GetExtension(dispName).toLowerCase();
    let isDir = !!(dirset && dirset.has && dirset.has(dispName));
    // A directory is never thumbnailed, whatever its name ends in:
    // `My Photos.jpg` as a folder name is unusual and legal, and asking
    // /_thumbnailer for it would draw a broken tile on the confirmation.
    let isImage = !isDir && IMAGES.has(ext);
    let isVideo = !isDir && VIDEOS.has(ext);

    // Size
    let sizeStr = '';
    if (sizeMap)
    {
      let bytes = sizeMap[dispName] != null ? sizeMap[dispName] : sizeMap.get && sizeMap.get(dispName);
      if (bytes != null) { sizeStr = FormatTableSize(bytes); }
    }

    // Thumbnail / icon
    let thumbHtml;
    if (isImage || isVideo)
    {
      let thumbUrl = AppURL('/_thumbnailer') + encodeURIComponent(f);
      let fallback = isImage ? '\uD83D\uDDBC\uFE0F' : '\uD83C\uDFAC';
      thumbHtml = `<img alt="" src="${thumbUrl}" style="width:70px;height:70px;object-fit:cover;border-radius:4px;" data-error-action="thumb.fallbackbig" data-fallback="${fallback}">`;
    }
    else
    {
      let icon = isDir ? '\uD83D\uDCC1' : '\uD83D\uDCC4';
      thumbHtml = `<span style="font-size:2.5em;">${icon}</span>`;
    }

    rows.push(
      `<tr style="border-bottom:1px solid var(--color-border-dim,rgba(128,128,128,0.2));">`
        + `<td style="text-align:center;padding:4px;width:80px;">${thumbHtml}</td>`
        + `<td style="padding:4px 8px;vertical-align:middle;">${safeName}</td>`
        + `<td style="padding:4px 8px;text-align:right;vertical-align:middle;white-space:nowrap;">${sizeStr}</td>`
      + `</tr>`
    );
  }

  return `<table style="width:100%;border-collapse:collapse;">
    <thead>
      <tr style="border-bottom:2px solid var(--color-border,#888);">
        <th style="width:80px;text-align:center;padding:2px 4px;">Preview</th>
        <th style="text-align:left;padding:2px 4px;">Name</th>
        <th style="width:100px;text-align:right;padding:2px 4px;">Size</th>
      </tr>
    </thead>
    <tbody>
      ${rows.join('\n')}
    </tbody>
  </table>`;
}

// ====================================================================
export async function DeleteImage()
{
  // A comic page is inside a book, not a file to delete.
  if (state.slideshowbook)
  {
    return;
  }

  state.swipelock  = 1;
  
  setTimeout(
    function()
    {
      state.swipelock  = 0;
    },
    150
  );
  
  let filepath  = state.slideshowhrefs[state.slideshowposition];
  
  if (alreadydeleted.has(filepath))
  {
    // Already deleted in this session — advance slideshow
    state.slideshowhrefs.splice(state.slideshowposition, 1);
    if (state.slideshowhrefs.length == 0) {
      ExitFullScreen();
    } else {
      ChangeImage(0);
    }
    return;
  }

  gDeletingSlideshow = 1;

  try
  {
    let anyerror = false;
    let errormsg = '';

    let exitcode = await StreamAPI(
      '/_fileapi/delete',
      { files: [filepath] },
      { onError: function(t) { anyerror = true; errormsg = t; } }
    );

    if (exitcode === 0 && !anyerror)
    {
      // Use extend() rather than push() so Array.prototype.has cache is invalidated
      alreadydeleted.extend([filepath]);
      state.slideshowhrefs.splice(state.slideshowposition, 1);

      if (state.slideshowhrefs.length == 0) {
        setTimeout(function() { ExitFullScreen(); }, 800);
      } else {
        ChangeImage(0);
      }
    }
    else
    {
      Toast(T('Delete failed') + (errormsg ? ': ' + errormsg : ''), 5000, 'error');
    }
  } finally {
    gDeletingSlideshow = 0;
  }
}

// ====================================================================
export async function UnDeleteFile(explicitfiles)
{
  // Suffix, not substring — see IsTrashedPath. `release.deleted.txt` is
  // a live file and the server would refuse it.
  let files = explicitfiles || GetSelectedFilePaths().filter(IsTrashedPath);

  if (!files.length)
  {
    return;
  }

  let task = OpenStreamingTask(
    `Restoring ${files.length} ${PluralWord(files.length, 'file', 'files')}`,
    '#003d00',
    { refreshOnClose: true }
  );

  let anyerror = false;

  let exitcode = await StreamAPI(
    '/_fileapi/undelete',
    { files: files, background: BatchBackground(files.length) },
    {
      onJob:   function(id) { task.jobid = id; },
      onInfo:  function(t) { task.info(t); },
      onProgress: function(v) { task.progress(v); },
      onError: function(t) { anyerror = true; task.error(t); },
    },
    task.signal
  );

  if (exitcode === -2 || task.signal.aborted) {
    task.finish(false, '⛔ Cancelled');
  } else if (exitcode === 0 && !anyerror) {
    task.finish(true, '✅ Restored successfully');
  } else {
    OfferBatchRetry(task, UnDeleteFile);
    task.finish(false, '⚠️ Finished with errors');
  }
}

// ====================================================================
// Thumbnail fallback for the conflict-resolution rows: the thumbnail URL
// may 404 (cache miss, unsupported codec), and the emoji stand-in used to
// be written into an `onerror=` attribute. It travels as a data attribute
// now; the event is delegated in the CAPTURE phase because `error` does
// not bubble (see 00a_actions.js).
RegisterAction('thumb.fallbackbig', (e, el) =>
{
  el.outerHTML = `<span style="font-size:2.5em;">${el.dataset.fallback || ''}</span>`;
});
