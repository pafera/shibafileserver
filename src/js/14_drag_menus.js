import { DISCOVERED_MEDIA, gSelection, SOURCECODE, TEXTFILES } from './00_globals.js';
import { RegisterAction } from './00a_actions.js';
import { PluralWord, T } from './00b_i18n.js';
import {
  CompressFile, ConvertFile, DeCompressFile, DiskUsage, EditSettings,
  SendFilesToDevices, ShowAuditLog, ShowFileVersions, ShowNearbyServers,
  ShowRecycleBin,
} from './00c_lazy.js';
import { LoadUIState, SaveUIState } from './01_state.js';
import { ShowThemePicker } from './02_theme.js';
import {
  E, Q, RememberMenuAction, SortMenuRows, SplitFileName, SplitRecentMenu, StrCmp,
} from './03_utils.js';
import { AddHandler, CancelBubble, EncodeEntities } from './04_dom.js';
import { BatchBackground, StreamAPI } from './05_api.js';
import { CloseThisPopup, Parent, Popup } from './06_popup.js';
import { DeepSearch, Search, Toast } from './07_search.js';
import {
  ChangeFontSize, ChooseSort, Login, RequireAuth, ToggleHiddenFiles,
  ToggleOneClickDownload, ToggleOneClickOpen,
} from './08_sort_view.js';
import {
  DeepSlideShow, NormalSlideShow, PreviewFile, SLIDESHOW_TEXT_EXTENSIONS,
  SlideshowCanShow,
} from './09_slideshow.js';
import { IsBookName, IsBrowsableArchiveName } from './09b_bookreader.js';
import { DeleteFile, GetSelectedFilePaths, UnDeleteFile } from './10_fileops.js';
import { DismissBackgroundTask, OpenStreamingTask } from './11_streamtask.js';
import {
  CopyFile, DownloadAsAttachment, DuplicateFile, MoveFile, RenameFile,
  RunShellCommand,
} from './12c_fileops_ui.js';
import { ShowFavoriteFoldersMenu } from './12d_favorites.js';
import { OpenFile } from './12e_openwith.js';
import {
  DownloadFromURL, NewFile, NewFolder, RecordLastUsedFolder, ShowQRCode,
  ShowRecentFiles,
} from './12f_newitems.js';
import { CopyDownloadURL, CopyFilePath, ShareLink } from './12j_sharing.js';
import { CombineFiles, SelectionCanCombine } from './12s_combine.js';
import { HandleUploadDrop } from './13_hotkeys_upload.js';
import { EditFile } from './15_editfile.js';
import {
  SelectAll, SelectByPattern, SelectFile, SelectToHere, ShowTasksPanel, ShutdownServer,
} from './15_render.js';
import {
  OfferBatchRetry, OfferOpenDestination, RowName, SelectedEntryNames,
  ToggleDualPane,
} from './16_panes.js';
import { NewestUndoId, ShowUndoHistory, ToastWithUndo } from './17_undo.js';
import { ShowConflictDialog } from './18_conflicts.js';
import { AUDIOS, IMAGES, VIDEOS } from './generated/formats.js';
import { ShowFirstRunSetup } from './99_main.js';
import { state } from './state.js';


// ====================================================================
// Wire drag-and-drop on the page. We listen on document.body (the most
// stable parent — .FileList gets innerHTML'd by RenderFiles, but body
// itself is constant) and apply the visual cue there too. A counter
// guards against the spurious dragleave events that fire whenever the
// pointer crosses a child boundary.
// Idempotency flag — drag-and-drop listeners attach to `window`, so a
// second call after login (without a page reload) would double-bind.
var gUploadDragWired  = false;

export function WireUploadDragAndDrop()
{
  if (!state.canwrite || gUploadDragWired)
  {
    return;
  }

  gUploadDragWired  = true;

  let dragdepth  = 0;

  AddHandler(window, 'dragenter', function(e)
  {
    if (!e.dataTransfer || !Array.from(e.dataTransfer.types || []).includes('Files'))
    {
      return;
    }
    e.preventDefault();
    dragdepth++;
    document.body.classList.add('DropTarget');
  });

  AddHandler(window, 'dragover', function(e)
  {
    if (!e.dataTransfer || !Array.from(e.dataTransfer.types || []).includes('Files'))
    {
      return;
    }
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  });

  AddHandler(window, 'dragleave', function()
  {
    dragdepth--;
    if (dragdepth <= 0)
    {
      dragdepth  = 0;
      document.body.classList.remove('DropTarget');
    }
  });

  AddHandler(window, 'drop', function(e)
  {
    dragdepth  = 0;
    HandleUploadDrop(e);
  });
}

// ====================================================================
// Internal drag-and-drop: drag a file row onto a folder row to move it.
// We tag the dataTransfer with a custom MIME type so the upload handler
// (which keys on the OS-only 'Files' type) ignores us, and so folder
// drop targets can ignore non-shiba drags.
//
// In dual-pane mode the wiring is replicated on .FileListInactive so a
// row from either pane can be dragged onto a folder in either pane,
// and a cross-pane drop on the opposite pane's empty area moves the
// items into that pane's current directory.
const SHIBA_DRAG_TYPE  = 'application/x-shiba-files';

// Side ('left' | 'right') the current drag started from, set at
// dragstart. Used to detect cross-pane drops in dragenter/over/drop
// without having to read dataTransfer payload (which is forbidden
// outside of drop for security reasons).
let gDragSourcePane = null;

function HasInternalDragPayload(e)
{
  if (!e.dataTransfer)
  {
    return false;
  }
  let types = Array.from(e.dataTransfer.types || []);
  return types.includes(SHIBA_DRAG_TYPE);
}

// Which side of the dual-pane container does this DOM element live in?
// Returns null in single-pane mode.
function PaneSideForElement(el)
{
  if (!el || !el.closest) return null;
  let pane = el.closest('.Pane');
  if (!pane) return null;
  return pane.classList.contains('PaneLeft') ? 'left' : 'right';
}

// True when `side` names the pane that owns the selection model. A null
// side means single-pane mode, where the one listing IS the active pane
// — the same reading PanePathForSide gives it.
function IsActivePaneSide(side)
{
  return !side || side == state.gActiveSide;
}

// Current path of the named pane. In single-pane mode (side=null),
// or when the side matches the active pane, returns the active path.
function PanePathForSide(side)
{
  return IsActivePaneSide(side) ? state.currentpath : state.gOtherPath;
}

export function WireFileRowDragAndDrop(filelist)
{
  if (filelist === undefined)
  {
    filelist  = E('.FileList');
  }

  if (!filelist)
  {
    return;
  }

  AddHandler(filelist, 'dragstart', function(e)
  {
    if (!state.canwrite)
    {
      return;
    }

    let row = e.target.closest ? e.target.closest('.FileEntry') : null;

    if (!row)
    {
      return;
    }

    // The dragged row may live in either pane; resolve its base path
    // from the pane that contains it rather than assuming `currentpath`.
    let sourceside = PaneSideForElement(row);
    let basedir    = PanePathForSide(sourceside);
    if (basedir != "/")
    {
      basedir += "/";
    }

    let paths   = [];

    let rowname = RowName(row);

    // Dragging a selected row carries the whole selection; dragging an
    // unselected one carries just that row.
    //
    // The selection comes from the model rather than from
    // `filelist.querySelectorAll('.Selected')`, so a drag started after
    // scrolling still carries the rows that are no longer rendered.
    // Only the active pane has a selection at all — SwapPanes clears the
    // other side — so a drag originating in the inactive pane always
    // takes the single-row branch, which is the scoping the old
    // per-pane query was there to enforce.
    //
    // Single-pane mode has no `.Pane` wrapper, so `sourceside` is null
    // there and the one listing is the active pane. Comparing it against
    // `gActiveSide` directly made the multi-row branch unreachable in
    // that layout — every drag carried one row.
    if (IsActivePaneSide(sourceside) && rowname !== null && gSelection.has(rowname))
    {
      for (let name of SelectedEntryNames())
      {
        paths.push((basedir + name).normalize('NFC'));
      }
    } else if (rowname !== null)
    {
      paths.push((basedir + rowname).normalize('NFC'));
    }

    if (!paths.length)
    {
      return;
    }

    e.dataTransfer.setData(SHIBA_DRAG_TYPE, JSON.stringify(paths));
    e.dataTransfer.setData('text/plain', paths.join('\n'));
    e.dataTransfer.effectAllowed  = 'copyMove';

    gDragSourcePane = sourceside;
    row.classList.add('Dragging');
  });

  AddHandler(filelist, 'dragend', function(e)
  {
    let row = e.target.closest ? e.target.closest('.FileEntry') : null;
    if (row)
    {
      row.classList.remove('Dragging');
    }
    let stale = Q('.FileEntry.DragOver, .Pane.DragOverPane');
    for (let i = 0, l = stale.length; i < l; i++)
    {
      stale[i].classList.remove('DragOver');
      stale[i].classList.remove('DragOverPane');
    }
    gDragSourcePane = null;
  });

  // Returns the pane element to highlight (and drop into) when no
  // folder row is under the pointer. Only valid for cross-pane drags
  // — same-pane background drops do nothing, matching prior behavior.
  function CrossPanePaneTarget(e)
  {
    let pane = e.target.closest ? e.target.closest('.Pane') : null;
    if (!pane)            return null;
    if (!gDragSourcePane) return null;
    let side = pane.classList.contains('PaneLeft') ? 'left' : 'right';
    if (side == gDragSourcePane) return null;
    return pane;
  }

  AddHandler(filelist, 'dragenter', function(e)
  {
    if (!HasInternalDragPayload(e))
    {
      return;
    }
    let dir = e.target.closest ? e.target.closest('.FileEntry.Directory') : null;
    if (dir)
    {
      e.preventDefault();
      dir.classList.add('DragOver');
      return;
    }
    let pane = CrossPanePaneTarget(e);
    if (pane)
    {
      e.preventDefault();
      pane.classList.add('DragOverPane');
    }
  });

  AddHandler(filelist, 'dragover', function(e)
  {
    if (!HasInternalDragPayload(e))
    {
      return;
    }
    let dir = e.target.closest ? e.target.closest('.FileEntry.Directory') : null;
    if (dir)
    {
      // preventDefault is what marks the element as a valid drop target.
      e.preventDefault();
      e.dataTransfer.dropEffect = e.shiftKey ? 'copy' : 'move';
      return;
    }
    if (CrossPanePaneTarget(e))
    {
      e.preventDefault();
      e.dataTransfer.dropEffect = e.shiftKey ? 'copy' : 'move';
    }
  });

  AddHandler(filelist, 'dragleave', function(e)
  {
    let dir = e.target.closest ? e.target.closest('.FileEntry.Directory') : null;
    if (dir)
    {
      // dragleave fires when the pointer crosses any child boundary; only
      // clear the highlight when we're actually leaving the row.
      if (dir.contains(e.relatedTarget))
      {
        return;
      }
      dir.classList.remove('DragOver');
      return;
    }
    let pane = e.target.closest ? e.target.closest('.Pane') : null;
    if (pane && !pane.contains(e.relatedTarget))
    {
      pane.classList.remove('DragOverPane');
    }
  });

  // The drop itself, which is where the actual work is: read the
  // payload, work out the destination, and run the move.
  AddHandler(filelist, 'drop', function(e)
  {
    return OnFileRowDrop(e, CrossPanePaneTarget);
  });
}

// ====================================================================
// Completes a row-to-row drag.
//
// Separated from the five listener registrations that precede it in
// `WireFileRowDragAndDrop`: those are a few lines of bookkeeping each,
// and this is the hundred that decide what actually moves where.
//
// `paneTargetOf` is passed rather than closed over so this can live at
// the top level — it is the same helper the dragenter/dragover
// handlers use to decide which pane a cross-pane drag is aimed at.
async function OnFileRowDrop(e, paneTargetOf)
{
  if (!HasInternalDragPayload(e))
  {
    return;
  }

  let dir         = e.target.closest ? e.target.closest('.FileEntry.Directory') : null;
  let panetarget  = dir ? null : paneTargetOf(e);

  if (!dir && !panetarget)
  {
    return;
  }

  e.preventDefault();
  e.stopPropagation();
  if (dir)        dir.classList.remove('DragOver');
  if (panetarget) panetarget.classList.remove('DragOverPane');

  let raw   = e.dataTransfer.getData(SHIBA_DRAG_TYPE);
  if (!raw)
  {
    return;
  }

  let files;
  try
  {
    files = JSON.parse(raw);
  } catch(_)
  {
    return;
  }
  if (!Array.isArray(files) || !files.length)
  {
    return;
  }

  // Source dir comes from the pane the drag started in, not from
  // `currentpath` (which always tracks the active pane and would be
  // wrong for an inactive-pane → active-pane drop).
  let fromdir   = PanePathForSide(gDragSourcePane);

  // Destination: a folder row drop appends the folder name to that
  // pane's path; an empty-area cross-pane drop uses the target
  // pane's path directly.
  let todir;
  let dirname;
  if (dir)
  {
    let targetside = PaneSideForElement(dir);
    let basedir    = PanePathForSide(targetside);
    if (basedir != "/")
    {
      basedir += "/";
    }
    dirname = dir.querySelector('.FileName').textContent;
    todir   = (basedir + dirname).normalize('NFC');
  } else
  {
    let targetside = panetarget.classList.contains('PaneLeft') ? 'left' : 'right';
    todir   = PanePathForSide(targetside);
    dirname = todir;
  }

  // Reject moving a folder into itself or into one of its own
  // descendants — the server would error out, but a clear local
  // message is much friendlier than a stack of rename failures.
  for (let i = 0, l = files.length; i < l; i++)
  {
    let f = files[i];

    if (f == todir || todir.startsWith(f + '/'))
    {
      let verb = e.shiftKey ? 'copy' : 'move';
      Toast(`Can't ${verb} a folder into itself.`, 3000, 'error');
      return;
    }
  }

  // No-op when the destination equals the source directory.
  if (todir == fromdir)
  {
    return;
  }

  if (!state.canwrite)
  {
    RequireAuth(function() {});
    return;
  }

  // Read the modifier NOW rather than inside the async continuations
  // below: `e` is the drop event and the retry path re-runs this work
  // long after it, with no event in hand at all.
  await RunMoveOperation(fromdir, todir, files, e.shiftKey ? 1 : 0);
}

// ====================================================================
// Streams a move (or copy, when `iscopy`) of `files` from `fromdir` to
// `todir`, driving a task overlay and the conflict dialog.
//
// Extracted from the drop handler so the retry affordance can re-run
// exactly the same operation on just the failed paths — it needs the
// three inputs, not the drop event they were originally read from.
export async function RunMoveOperation(fromdir, todir, files, iscopy)
{
  if (!files.length)
  {
    return;
  }

  let verb    = iscopy ? 'Copying' : 'Moving';

  RecordLastUsedFolder(todir);

  // A move always changes a folder on screen (the source loses the
  // files), so it always refreshes. A copy only writes into `todir`,
  // so it refreshes just when that destination is one of the two panes.
  // A single file gets an overlay that closes itself and a toast with
  // the reversal, rather than a full-screen panel over the folder that
  // has to be dismissed by hand. Dragging one file somewhere is the
  // most common thing anybody does here.
  let single = files.length === 1;

  let task = OpenStreamingTask(
    `${verb} ${files.length} ${PluralWord(files.length, 'file', 'files')}`,
    '#2d003d',
    iscopy
      ? {
          refreshOnClose: todir === state.currentpath || (state.gDualPane && todir === state.gOtherPath),
          autoclose:      single
        }
      : { refreshOnClose: true, autoclose: single }
  );

  let anyerror = false;
  let conflicts = null;

  let exitcode = await StreamAPI(
    '/_fileapi/move',
    {
      fromdir:    fromdir,
      todir:      todir,
      files:      files,
      background: BatchBackground(files.length),
      ...(iscopy ? { copy: 1 } : {})
    },
    {
      onJob:   function(id) { task.jobid = id; },
      onInfo:  function(t) { task.info(t); },
      onError: function(t) { anyerror = true; task.error(t); },
      onConflict: function(obj) { conflicts = obj; },
    },
    task.signal
  );

  if (exitcode === -3 && conflicts && conflicts.c && conflicts.c.length > 0) {
    task.finish(false, `⚠️ ${conflicts.c.length} ${PluralWord(conflicts.c.length, 'conflict', 'conflicts')} — resolving…`);
    DismissBackgroundTask(task.id, false);

    await ShowConflictDialog(
      conflicts.c,
      conflicts.op,
      todir,
      files
    );
  } else if (exitcode === -2 || task.signal.aborted) {
    task.finish(false, '⛔ Cancelled');
  } else if (exitcode === 0 && !anyerror) {
    OfferOpenDestination(task, todir);
    task.finish(true, iscopy ? '✅ Copied successfully' : '✅ Moved successfully');

    // The undo log already recorded it; this is the only place that
    // ever said so. Offered for a single item only, because that is the
    // case whose overlay is about to vanish — a batch keeps its panel,
    // which has the ↩️ entry of its own.
    if (single)
    {
      ToastWithUndo(
        (iscopy ? T('Copied ') : T('Moved ')) + files[0].split('/').pop(),
        await NewestUndoId()
      );
    }
  } else {
    OfferBatchRetry(task, function(paths)
    {
      RunMoveOperation(fromdir, todir, paths, iscopy);
    });
    task.finish(false, '⚠️ Finished with errors');
  }
}

// ====================================================================
// Menu sections. Menus are written flat; OrganizeMenuHTML() files each
// entry under File / View / Tools / Admin by its data-action, and
// disables write actions (with a tooltip) when the session cannot write.
export const MENU_ACTION_GROUPS = {
  File: ['menu.newfolder', 'menu.newfile', 'menu.upload', 'menu.urldownload',
    'menu.showrecentfiles', 'menu.showrecyclebin', 'menu.showundohistory', 'menu.favorites',
    'menu.openfile', 'menu.previewfile', 'menu.readbook', 'menu.browsearchive', 'viewer.open', 'menu.editfile',
    'menu.downloadasattachment', 'zip.download.menu', 'menu.copyfile', 'menu.movefile',
    'menu.duplicatefile', 'menu.renamefile', 'menu.deletefile', 'menu.undeletefile',
    'menu.sendfilestodevices'],
  View: ['menu.toggledualpane', 'menu.choosesort', 'menu.chooseview', 'menu.togglehiddenfiles',
    'menu.toggleoneclickdownload', 'menu.toggleoneclickopen', 'menu.zoomin', 'menu.zoomout',
    'menu.showthemepicker', 'menu.language', 'menu.normalslideshow', 'menu.deepslideshow',
    'menu.showhotkeys', 'menu.selectfile', 'menu.selectall', 'menu.selectbypattern',
    'menu.selectnone', 'menu.selecttohere'],
  Admin: ['menu.login', 'menu.passkeys', 'menu.editsettings', 'menu.manageaccounts', 'menu.shutdownserver',
    'menu.permanentdelete', 'menu.runshellcommand'],
};

const MENU_WRITE_ACTIONS = new Set([
  'menu.newfolder', 'menu.newfile', 'menu.upload', 'menu.urldownload', 'menu.showundohistory',
  'menu.copyfile', 'menu.movefile', 'menu.duplicatefile', 'menu.renamefile', 'menu.deletefile',
  'menu.permanentdelete', 'menu.undeletefile', 'menu.compressfile', 'menu.decompressfile',
  'menu.convertfile', 'menu.combinefiles', 'menu.batchrename', 'menu.tagphotos',
  'menu.recordchecksums',
]);

// Where the file palette remembers the five actions this browser ran
// last. Under the shiba.ui.* namespace, so it is per-browser and never
// leaves the machine.
const FILE_MENU_RECENT_KEY = 'filemenu.recent';

// Marks one action's markup unavailable in a read-only session: the row
// stays in the menu, dimmed, with the reason in its tooltip. Shared by
// OrganizeMenuHTML (the page menu) and the file palette, so the two
// cannot disagree about which actions need a write password.
export function GateWriteAction(html, action)
{
  if (state.canwrite || !MENU_WRITE_ACTIONS.has(action))
  {
    return html;
  }

  return String(html).replace(/<a\b[^>]*>/,
    `<a class="Disabled" aria-disabled="true" title="${EncodeEntities(T('Needs write password'))}">`);
}

function MenuGroupOf(action)
{
  for (let name of Object.keys(MENU_ACTION_GROUPS))
  {
    if (MENU_ACTION_GROUPS[name].indexOf(action) !== -1) { return name; }
  }

  return 'Tools';
}

export function OrganizeMenuHTML(html)
{
  let groups = { File: [], View: [], Tools: [], Admin: [] };

  String(html).replace(/<a\b[^>]*>[\s\S]*?<\/a>/g, function(item)
  {
    let m   = /data-action="([^"]+)"/.exec(item);
    let act = m ? m[1] : '';

    item = GateWriteAction(item, act);

    groups[MenuGroupOf(act)].push(item);

    return item;
  });

  // Each group is sorted by its rows' visible labels HERE, at render
  // time, rather than by hand in the menu's source list — so the page
  // menu and the file menu both stay alphabetical however their entries
  // are written or translated. Per group, not per menu: File / View /
  // Tools / Admin is the outer order and must not be shuffled.
  return Object.keys(groups).map(function(name)
  {
    return groups[name].length
      ? '<div class="MenuGroupLabel" role="presentation">' + EncodeEntities(T(name)) + '</div>'
        + SortMenuRows(groups[name]).join('')
      : '';
  }).join('');
}

// ====================================================================
export function ShowPageMenu(el)
{
  // Each entry carries a `label` used purely for sorting (the visible text,
  // sans emoji prefix) and the `html` that gets rendered. Sorting by `label`
  // at render time keeps the menu alphabetical automatically, so new items
  // can be added in any position below without hand-placing them.
  let entries =
  [
    { label: T('Deep Search'), html: `<a data-action="menu.deepsearch">
        🍳 ${T('Deep Search')}
        <span class="FloatRight">f</span>
      </a>` },
    { label: T('Content Search'), html: `<a data-action="menu.contentsearch">
        🔎 ${T('Content Search')}
      </a>` },
    ...(state.semanticsearch ? [{ label: T('Search by Meaning'), html: `<a data-action="menu.semanticsearch">
        ✨ ${T('Search by Meaning')}
      </a>` }] : []),
    { label: T('Deep Slide Show'), html: `<a data-action="menu.deepslideshow">
        🖼️ ${T('Deep Slide Show')}
        <span class="FloatRight">x</span>
      </a>` },
    { label: T('Disk Usage'), html: `<a data-action="menu.diskusage">
        📊 ${T('Disk Usage')}
      </a>` },
    { label: T('Find Duplicates'), html: `<a data-action="duplicates.find">
        👯 ${T('Find Duplicates')}
      </a>` },
    { label: T('Background Jobs'), html: `<a data-action="jobs.show">
        🧰 ${T('Background Jobs')}
      </a>` },
    // WRITE-gated server-side; hidden here so the menu does not offer a
    // reader an entry that can only ever answer "please log in first".
    ...(state.canwrite ? [{ label: T('Activity Log'), html: `<a data-action="menu.showauditlog">
        🧾 ${T('Activity Log')}
      </a>` }] : []),
    { label: T('Dual Pane'), html: `<a data-action="menu.toggledualpane">
        🗂️ ${T('Dual Pane')} ${state.gDualPane ? '✅' : ''}
        <span class="FloatRight">\\</span>
      </a>` },
    { label: T('Favorites'), html: `<a data-action="menu.favorites">
        ⭐ ${T('Favorites')}
      </a>` },
    { label: T('Language'), html: `<a data-action="menu.language">
        🌐 ${T('Language')}
      </a>` },
    { label: T('Hotkeys'), html: `<a data-action="menu.showhotkeys">
        ⌨️ ${T('Hotkeys')}
        <span class="FloatRight">h</span>
      </a>` },
    { label: state.canwrite ? T('Logout') : T('Login'), html: `<a data-action="menu.login">
        ${state.canwrite ? '🔚 ' + T('Logout') : '🔑 ' + T('Login')}
        <span class="FloatRight">w</span>
      </a>` },
    // Only in a `--features passkeys` build, and only signed in: a
    // passkey is registered for the password you are signed in with.
    ...(state.passkeys && state.passkeys.built && state.loggedin
      ? [{ label: T('Passkeys'), html: `<a data-action="menu.passkeys">
        🔐 ${T('Passkeys')}
      </a>` }] : []),
    { label: T('Nearby Servers'), html: `<a data-action="menu.shownearbyservers">
        🌐 ${T('Nearby Servers')}
      </a>` },
    { label: T('New Folder'), html: `<a data-action="menu.newfolder">
        ➕ ${T('New Folder')}
        <span class="FloatRight">k</span>
      </a>` },
    { label: T('One Click Download'), html: `<a data-action="menu.toggleoneclickdownload">
        ⬇️ ${T('One Click Download')} ${state.oneclickdownload ? '✅' : ''}
        <span class="FloatRight">;</span>
      </a>` },
    { label: T('One Click Open'), html: `<a data-action="menu.toggleoneclickopen">
        📂 ${T('One Click Open')} ${state.oneclickopen ? '✅' : ''}
      </a>` },
    { label: T('QR Code'), html: `<a data-action="menu.showqrcode">
        📱 ${T('QR Code')}
      </a>` },
    { label: T('Recent'), html: `<a data-action="menu.showrecentfiles">
        🔎 ${T('Recent')}
        <span class="FloatRight">e</span>
      </a>` },
    { label: T('Recycle Bin'), html: `<a data-action="menu.showrecyclebin">
        🗑 ${T('Recycle Bin')}
      </a>` },
    { label: T('Search'), html: `<a data-action="menu.search">
        🔎 ${T('Search')}
        <span class="FloatRight">t</span>
      </a>` },
    { label: T('Select by Pattern'), html: `<a data-action="menu.selectbypattern">
        🎯 ${T('Select by Pattern')}
      </a>` },
    // ADMIN-gated server-side (`getconfig`/`saveconfig`); hidden here
    // for the same reason Activity Log is, since a WRITE-tier user
    // clicking it got a bare HTTP 403 in the settings panel.
    // `canmanage` is ADMIN and not folder-scoped; the routes
    // refuse a scoped admin, so it sees neither item.
    // First run: the local operator opens the full settings (the server
    // admits them until a credential exists); anyone else gets the
    // setup form, which is the only thing that can configure it then.
    ...(state.canmanage || state.firstrun ? [{ label: T('Settings'), html: `<a data-action="menu.editsettings">
        ⚙ ${T('Settings')}
      </a>` }] : []),
    ...(state.canmanage ? [{ label: T('Accounts & Shares'), html: `<a data-action="menu.manageaccounts">
        👥 ${T('Accounts & Shares')}
      </a>` }] : []),
    { label: T('Show Hidden Files'), html: `<a data-action="menu.togglehiddenfiles">
        🕵🏻 ${T('Show Hidden Files')}
        <span class="FloatRight">i</span>
      </a>` },
    ...(state.canshell
      ? [{ label: T('Shutdown Server'), html: `<a data-action="menu.shutdownserver">﻿⏻ ${T('Shutdown Server')}</a>` }]
      : []),
    { label: T('Slide Show'), html: `<a data-action="menu.normalslideshow">
        🎦 ${T('Slide Show')}
        <span class="FloatRight">z</span>
      </a>` },
    { label: T('Sort'), html: `<a data-action="menu.choosesort">
        🔀 ${T('Sort')}
        <span class="FloatRight">s</span>
      </a>` },
    { label: T('Tasks'), html: `<a data-action="menu.showtaskspanel">
        ⚙ ${T('Tasks')}
      </a>` },
    { label: T('Theme'), html: `<a data-action="menu.showthemepicker">
        🎨 ${T('Theme')}
      </a>` },
    { label: T('Undo'), html: `<a data-action="menu.showundohistory">
        ↩️ ${T('Undo')}
      </a>` },
    { label: T('View Style'), html: `<a data-action="menu.chooseview">
        🎴 ${T('View Style')}
        <span class="FloatRight">v</span>
      </a>` },
    { label: T('Zoom In'), html: `<a data-action="menu.zoomin">
        + ${T('Zoom In')}
        <span class="FloatRight">.</span>
      </a>` },
    { label: T('Zoom Out'), html: `<a data-action="menu.zoomout">
        - ${T('Zoom Out')}
        <span class="FloatRight">,</span>
      </a>` },
  ];

  {
    entries.push(
      { label: T('New File'), html: `<a data-action="menu.newfile">
        📄 ${T('New File')}
      </a>` },
      { label: T('Upload'), html: `<a data-action="menu.upload">
        📤 ${T('Upload')}
      </a>` });

    // Only when the server enabled it.
    if (state.urldownload)
    {
      entries.push(
        { label: T('Download from URL'), html: `<a data-action="menu.urldownload">
          🌐 ${T('Download from URL')}
        </a>` });
    }
  }

  entries.sort((a, b) => StrCmp(a.label, b.label, 1));

  Popup(
    `<div class="ContextMenu">
      ${OrganizeMenuHTML(entries.map(entry => entry.html).join(''))}
    </div>`,
    {
      parent:           el,
      closeonmouseout:  1,
      width:            "14em"
    }    
  );
}

// ====================================================================
export function OnFileMenu(e, el)
{
  CancelBubble(e);
  
  state.currentelement  = el;

  // One menu row. The emoji, the translated label and the hotkey hint
  // are the only things that vary between the actions, so they are
  // arguments rather than thirty hand-written anchor strings.
  //
  // Not named `row`: each block below already binds `let row` to the
  // listing row the menu was opened on, and a shadowed helper fails at
  // the call site with "row is not a function".
  let menuitem = function(action, icon, label, hint)
  {
    return {
      action: action,
      html: `<a data-action="${action}">${icon} ${label}`
        + (hint ? `<span class="FloatRight">${hint}</span>` : '')
        + '</a>'
    };
  };

  // The read-only viewer is offered for any text file, to any reader —
  // it cannot write, so gating it behind `canwrite` the way the editor
  // is would withhold the safe option from exactly the people who
  // should be given it rather than the editor.
  let viewEntry = 0;
  {
    let row = Parent(state.currentelement, '.FileEntry');
    let nameEl = row ? row.querySelector('.FileName') : null;
    if (nameEl)
    {
      let filename = nameEl.textContent;
      let parts = filename.split('.');
      let ext = parts.length > 1 ? parts[parts.length - 1].toLowerCase() : '';
      if (TEXTFILES.has(ext))
      {
        viewEntry = menuitem('viewer.open', '👁', T('View file'), 'V');
      }
    }
  }

  // Preview opens the file in the slideshow overlay rather than
  // downloading it. Offered for what that overlay can actually render —
  // the text-ish formats and PDF — which is a wider set than the code
  // viewer's TEXTFILES and a different question from "can this be
  // edited".
  //
  // It matters most for the case the code viewer does not cover at all:
  // a PDF on a phone, where the alternative is a download and whatever
  // app the OS decides owns the extension.
  let previewEntry = 0;
  {
    let row = Parent(state.currentelement, '.FileEntry');
    let nameEl = row ? row.querySelector('.FileName') : null;

    if (nameEl && SlideshowCanShow(nameEl.textContent))
    {
      previewEntry = menuitem('menu.previewfile', '🔍', T('Preview'));
    }
    else if (nameEl && IsBookName(nameEl.textContent))
    {
      previewEntry = menuitem('menu.readbook', '📖', T('Read'));
    }
    else if (nameEl && IsBrowsableArchiveName(nameEl.textContent))
    {
      previewEntry = menuitem('menu.browsearchive', '🗂', T('Browse'));
    }
  }

  // Determine whether the current file is a text file accessible for editing
  let editEntry = 0;
  if (state.canwrite)
  {
    let row = Parent(state.currentelement, '.FileEntry');
    let nameEl = row ? row.querySelector('.FileName') : null;
    if (nameEl)
    {
      let filename = nameEl.textContent;
      let parts = filename.split('.');
      let ext = parts.length > 1 ? parts[parts.length - 1].toLowerCase() : '';
      if (TEXTFILES.has(ext) || SOURCECODE.has(ext) || SLIDESHOW_TEXT_EXTENSIONS.has(ext))
      {
        editEntry = menuitem('menu.editfile', '✏️', T('Edit'));
      }
    }
  }

  // One entry per action. The order below is deliberately arbitrary:
  // the palette floats the actions this browser ran last on top and
  // sorts everything else alphabetically, so a new entry can go anywhere
  // in this list without hand-placing it.
  let entries = [
    menuitem('menu.openfile',             '📂', T('Open'), 'o'),
    menuitem('menu.copyfile',             '📋', T('Copy'), 'c'),
    menuitem('menu.duplicatefile',        '📋', T('Duplicate'), 'D'),
    menuitem('menu.movefile',             '✂️', T('Move'), 'm'),
    menuitem('menu.renamefile',           '↪', T('Rename'), 'r'),
    menuitem('menu.deletefile',           '❌', T('Delete'), 'd'),
    menuitem('menu.undeletefile',         '🔄', T('Undelete'), 'u'),
    menuitem('menu.permanentdelete',      '💀', T('Permanent Delete'), 'p'),
    menuitem('menu.downloadasattachment', '📥', T('Download'), 'l'),
    menuitem('zip.download.menu',         '⬇', T('Download ZIP'), 'Z'),
    menuitem('menu.sendfilestodevices',   '➡️', T('Send'), 'g'),
    menuitem('menu.sharelink',            '🔗', T('Share link')),
    menuitem('menu.copyfilepath',         '📋', T('Copy path')),
    menuitem('menu.copydownloadurl',      '🔗', T('Copy download link')),
    menuitem('menu.compressfile',         '📦', T('Compress'), 'j'),
    menuitem('menu.decompressfile',       '🎆', T('Decompress'), 'q'),
    menuitem('menu.batchrename',          '🔤', T('Batch rename…')),
    menuitem('menu.tagphotos',            '🏷', EncodeEntities(T('Tags & rating…'))),
    menuitem('menu.filtertags',           '🔎', T('Filter by tag…')),
    menuitem('menu.verifychecksums',      '🔒', T('Verify checksums')),
    menuitem('menu.recordchecksums',      '🔐', T('Record checksums')),
    menuitem('menu.showversions',         '🕓', T('Versions…')),
    menuitem('menu.runshellcommand',      '🤖', T('Run command'), 'y'),
    menuitem('menu.selectfile',           '↪', T('Select')),
    menuitem('menu.selectall',            '🔢', T('Select All'), 'a'),
    menuitem('menu.selectnone',           '🛇', T('Select None'), 'n'),
    menuitem('menu.selecttohere',         '👇', T('Select to Here')),
  ];

  // Rows whose existence depends on the selection or on the file itself:
  // a reader is offered Preview / Read / Browse for what the overlay can
  // actually render, and Edit only for what it can actually edit.
  for (let entry of [viewEntry, editEntry, previewEntry])
  {
    if (entry)
    {
      entries.push(entry);
    }
  }

  if (SelectionHasMedia())
  {
    entries.push(menuitem('menu.convertfile', '🔄', T('Convert'), 'b'));
  }

  if (SelectionCanCombine())
  {
    entries.push(menuitem('menu.combinefiles', '🔗', T('Combine')));
  }

  // A read-only session still SEES what it cannot run — dimmed, with the
  // reason in the tooltip — instead of the action vanishing and leaving
  // the user to guess whether the feature exists at all.
  for (let entry of entries)
  {
    entry.html = GateWriteAction(entry.html, entry.action);
  }

  let split = SplitRecentMenu(entries, LoadUIState(FILE_MENU_RECENT_KEY, []));

  let selector = Popup(
    `<div class="FilePalette">
      <div class="PaletteSearch">
        <span class="PaletteSearchIcon" aria-hidden="true">🔍</span>
        <input type="text" class="PaletteInput" autocomplete="off" spellcheck="false"
          placeholder="${EncodeEntities(T('Type an action…'))}"
          aria-label="${EncodeEntities(T('Filter file actions'))}">
      </div>
      <div class="PaletteBody">
        <div class="ContextMenu">
          ${split.recent.length ? `<div class="PaletteRecent">
            <div class="MenuGroupLabel" role="presentation">${T('Recent')}</div>
            ${split.recent.map(entry => entry.html).join('')}
          </div>` : ''}
          ${split.rest.map(entry => entry.html).join('')}
        </div>
        <div class="PaletteEmpty" hidden>${T('No action matches.')}</div>
      </div>
      <div class="PaletteFoot">
        <span class="PaletteCount"></span>
        <span class="PaletteHint">${T('↑↓ move · Enter run · Esc close')}</span>
      </div>
    </div>`,
    {
      modal:     true,
      title:     T('File actions'),
      width:     '28em',
      maxHeight: '80vh',
      overflowY: 'hidden'
    }
  );

  WireFilePalette(selector, FILE_MENU_RECENT_KEY);
}

// ====================================================================
// The file palette's behaviour: filtering, the recently-used list, and
// the keyboard model.
//
// The rows are ordinary `data-action` anchors, so activating one still
// goes through the single delegated dispatcher in `00a_actions.js`;
// nothing here dispatches an action of its own. The one click listener
// only RECORDS which action ran, in the capture phase, because the
// action's own handler is what closes the popup and takes the row out of
// the document.
function WireFilePalette(selector, recentkey)
{
  let popup = E(selector);
  let input = popup ? popup.querySelector('.PaletteInput') : null;
  let menu  = popup ? popup.querySelector('.ContextMenu') : null;

  if (!input || !menu)
  {
    return;
  }

  let rows = Array.prototype.slice.call(menu.querySelectorAll('a'));

  // The search key is the row's visible words with the hotkey hint
  // removed: typing "c" must not match every row whose shortcut happens
  // to be "c". Taken from the rendered row, so it filters whatever
  // language the menu is drawn in rather than an English keyword list.
  //
  // Read child by child rather than by `textContent.replace(hint, '')`:
  // the hint is the last thing in the anchor, so "Download ZIP" plus a
  // "Z" shortcut reads as "Download ZIPZ", and replacing the first "Z"
  // eats the one in ZIP — the row then cannot be found by its own name.
  for (let row of rows)
  {
    let text = '';

    for (let node of row.childNodes)
    {
      if (node.nodeType === 1 && node.classList.contains('FloatRight'))
      {
        continue;
      }

      text += node.textContent;
    }

    row.dataset.search = text.trim().toLowerCase();
  }

  let shownrows = function()
  {
    return rows.filter(row => row.style.display !== 'none');
  };

  let applyfilter = function()
  {
    let q      = input.value.trim().toLowerCase();
    let shown  = 0;

    for (let row of rows)
    {
      let hit = !q || row.dataset.search.indexOf(q) !== -1;

      row.style.display = hit ? '' : 'none';
      shown += hit ? 1 : 0;
    }

    // While a query is active the recent block is a second copy of rows
    // the query already matches further down, so show one flat list.
    let recent = popup.querySelector('.PaletteRecent');

    if (recent)
    {
      recent.hidden = !!q;
    }

    let empty = popup.querySelector('.PaletteEmpty');

    if (empty)
    {
      empty.hidden = shown !== 0;
    }

    let count = popup.querySelector('.PaletteCount');

    if (count)
    {
      count.textContent = q ? shown + ' / ' + rows.length : '';
    }
  };

  input.addEventListener('input', applyfilter);

  input.addEventListener('keydown', function(e)
  {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp')
    {
      let shown = shownrows();

      if (!shown.length)
      {
        return;
      }

      // Arrow keys scroll the document by default; hand focus to the list
      // instead and let `OnMenuKeydown` — wired by `WireMenuSemantics` —
      // take over from there.
      e.preventDefault();
      shown[e.key === 'ArrowDown' ? 0 : shown.length - 1].focus();

      return;
    }

    if (e.key !== 'Enter')
    {
      return;
    }

    // Enter runs the first action the query leaves visible. Dimmed rows
    // are skipped: the whole point of dimming them is that they are not
    // what you meant.
    let runnable = shownrows().filter(row => !row.classList.contains('Disabled'));

    if (runnable.length)
    {
      e.preventDefault();
      runnable[0].click();
    }
  });

  // Typing while a row has focus must reach the filter, or the palette is
  // searchable only until the first arrow key.
  popup.addEventListener('keydown', function(e)
  {
    if (e.target === input || e.ctrlKey || e.metaKey || e.altKey || e.key.length !== 1)
    {
      return;
    }

    e.preventDefault();
    input.focus();
    input.value += e.key;
    applyfilter();
  });

  popup.addEventListener('click', function(e)
  {
    let row = e.target && e.target.closest ? e.target.closest('a[data-action]') : null;

    if (!row || !menu.contains(row))
    {
      return;
    }

    SaveUIState(recentkey,
      RememberMenuAction(LoadUIState(recentkey, []), row.dataset.action));
  }, true);

  input.focus();
  applyfilter();
}

// ====================================================================
// ====================================================================
// The hotkey reference, as data.
//
// It used to be 250 lines of hand-written <table> inside
// `ShowHotkeys`, which is how that function came to be one of the
// longest in the frontend while containing no logic at all. A key
// added to `OnHotkey` and not to the markup is invisible to the
// user; here the two lists at least sit side by side.
//
// The `&` in a description is escaped by `EncodeEntities` at render
// time, so these strings are written as plain text.
const HOTKEY_SECTIONS = [
  {
    title: 'Normal View',
    keys: [
      ['v', 'Change view style'],
      ['V', 'View a text file read-only, with highlighting and a follow mode'],
      ['Z', 'Download selection as a ZIP (nothing is written to the server)'],
      ['j', 'Compress selected files'],
      ['c', 'Copy selected files'],
      ['k', 'Create new subfolder'],
      ['q', 'Decompress selected files'],
      ['d', 'Delete selected files'],
      ['Delete', 'Delete selected files (same as d)'],
      ['Shift+Delete', 'Permanently delete selected files (same as p)'],
      ['l', 'Download selected files'],
      ['w', 'Login'],
      ['m', 'Move selected files'],
      ['o', 'Open selected files'],
      ['p', 'Permanently delete selected files'],
      ['r', 'Rename selected files'],
      ['y', 'Run shell command'],
      ['t', 'Search this folder'],
      ['f', 'Search this folder and any subfolders'],
      ['a', 'Select all'],
      ['g', 'Send selected files to other devices'],
      ['n', 'Select none'],
      ['i', 'Show hidden files'],
      ['e', 'Show recently changed files'],
      ['h', 'Show this hotkeys help'],
      ['?', 'Show this hotkeys help (same as h)'],
      ['/', 'Search this folder (same as t)'],
      ['Home / End', 'Jump to the top or bottom of the file list'],
      ['PgUp / PgDn', 'Scroll the file list a page at a time'],
      ['Up Arrow / Down Arrow', 'Move focus one row at a time'],
      ['s', 'Sort files'],
      ['z', 'Start slide show'],
      ['x', 'Start deep slide show'],
      [';', 'Toggle one click download'],
      ['b', 'Convert selected image/audio/video files'],
      ['u', 'Undelete selected files'],
      ['.', 'Zoom in'],
      [',', 'Zoom out'],
    ],
  },
  {
    title: 'Dual Pane',
    keys: [
      ['\\\\', 'Toggle dual-pane explorer on/off'],
      ['Tab', 'Swap active pane (when dual-pane is on)'],
    ],
  },
  {
    title: 'Toolbar Buttons',
    keys: [
      ['📤 Upload', 'Upload files to the current folder'],
      ['📁 New folder', 'Create a new subfolder'],
      ['🔍 Search', 'Filter files in the current folder'],
      ['🔎 Deep search', 'Recursively search subfolders'],
      ['⭐ Favorites', 'Jump to a bookmarked folder, or save the current one'],
      ['🗂️ Dual pane', 'Toggle side-by-side dual-pane explorer'],
      ['🌐 Nearby', 'Discover other Shiba servers on the LAN'],
      ['⚙ Tasks', 'View background tasks and auto-sync jobs; badge shows running count'],
      ['🎨 Theme', 'Choose a colour theme'],
      ['❓ Help', 'Show this keyboard shortcuts panel'],
      ['🗕 Minimize', 'Run a long task in the background (view/restore under ⚙ Tasks)'],
    ],
  },
  {
    title: 'Slide Show View',
    keys: [
      ['Left Arrow', 'Previous image'],
      ['Right Arrow', 'Next image'],
      ['Up Arrow', 'Delete image'],
      ['Down Arrow/Escape', 'Exit slide show'],
      ['r', 'Random image'],
      ['g', 'Go to image number'],
      ['q', 'Rotate 90 degrees counterclockwise'],
      ['w', 'Rotate 90 degrees clockwise'],
      ['f', 'Add to Favorites folder'],
      ['e', 'Edit image'],
    ],
  },
];

// ====================================================================
// Renders HOTKEY_SECTIONS as the body of the hotkey popup.
function HotkeyTablesHTML()
{
  return HOTKEY_SECTIONS.map(function(section)
  {
    let rows = section.keys.map(function(pair)
    {
      return `<tr><th>${EncodeEntities(pair[0])}</th><td>${EncodeEntities(pair[1])}</td></tr>`;
    }).join('');

    return `<h2>${EncodeEntities(section.title)}</h2><table class="Pad50">${rows}</table>`;
  }).join('');
}

// ====================================================================
export function ShowHotkeys()
{
  let disablebare = LoadUIState('disableSingleKeyShortcuts', false);

  Popup(
    `<div class="Pad50 whiteb Bordered Raised">
      <label class="SettingsCheckbox" style="display:block; margin-bottom:0.75em;">
        <input type="checkbox" data-change-action="hotkeys.toggledisable"${disablebare ? ' checked' : ''}>
        Disable single-key shortcuts (prevents an accidental keypress from deleting or moving files)
      </label>
      ${HotkeyTablesHTML()}
      <div class="ButtonBar">
        <button type="button" data-action="popup.close">${T('Back')}</button>
      </div>
    </div>`,
    {
      closeonmouseout:  1,
      width:            "24em"
    }
  );
}

// ====================================================================
// Delegated actions for the page menu and the file context menu.
//
// Every one of these was `onclick="Fn(); CloseThisPopup(this);"` — the
// menu-item shape. The `menu.` prefix records that the action closes the
// menu it was invoked from, which is the part a toolbar button with the
// same underlying function must NOT do (see the `act.` registrations in
// 15_render.js and 16_panes.js).
//
// `e` is the click event and `el` the element carrying the attribute —
// exactly what `event` and `this` meant inside the attribute, so each
// body below is the old one verbatim.
RegisterAction('menu.deepsearch',             (e, el) => { DeepSearch(); CloseThisPopup(el); });
RegisterAction('menu.contentsearch',          (e, el) => { DeepSearch(true); CloseThisPopup(el); });
RegisterAction('menu.semanticsearch',         (e, el) => { DeepSearch(false, true); CloseThisPopup(el); });
RegisterAction('menu.showauditlog',           (e, el) => { ShowAuditLog(); CloseThisPopup(el); });
RegisterAction('menu.deepslideshow',          (e, el) => { DeepSlideShow(); CloseThisPopup(el); });
RegisterAction('menu.diskusage',              (e, el) => { DiskUsage(); CloseThisPopup(el); });
RegisterAction('menu.toggledualpane',         (e, el) => { ToggleDualPane(); CloseThisPopup(el); });
RegisterAction('menu.showhotkeys',            (e, el) => { ShowHotkeys(); CloseThisPopup(el); });
// Client-only UI preference toggled from the hotkey help panel: when on,
// OnHotkey (13_hotkeys_upload.js) ignores bare single-character keys.
RegisterAction('hotkeys.toggledisable', (e, el) =>
{
  SaveUIState('disableSingleKeyShortcuts', !!el.checked);
  Toast(
    el.checked
      ? 'Single-key shortcuts disabled — use the toolbar or menus instead.'
      : 'Single-key shortcuts enabled.',
    2500
  );
});
RegisterAction('menu.login',                  (e, el) => { Login(); CloseThisPopup(el); });
RegisterAction('menu.shownearbyservers',      (e, el) => { ShowNearbyServers(); CloseThisPopup(el); });
RegisterAction('menu.newfolder',              (e, el) => { NewFolder(); CloseThisPopup(el); });
RegisterAction('menu.newfile',                (e, el) => { NewFile(); CloseThisPopup(el); });
RegisterAction('menu.urldownload',            (e, el) => { DownloadFromURL(); CloseThisPopup(el); });
RegisterAction('menu.toggleoneclickdownload', (e, el) => { ToggleOneClickDownload(); CloseThisPopup(el); });
RegisterAction('menu.toggleoneclickopen',     (e, el) => { ToggleOneClickOpen(); CloseThisPopup(el); });
RegisterAction('menu.showqrcode',             (e, el) => { ShowQRCode(); CloseThisPopup(el); });
RegisterAction('menu.showrecentfiles',        (e, el) => { ShowRecentFiles(); CloseThisPopup(el); });
RegisterAction('menu.showrecyclebin',         (e, el) => { ShowRecycleBin(); CloseThisPopup(el); });
RegisterAction('menu.search',                 (e, el) => { Search(); CloseThisPopup(el); });
RegisterAction('menu.editsettings',           (e, el) =>
{
  CloseThisPopup(el);

  if (state.firstrun && !state.localsetup && !state.canmanage)
  {
    ShowFirstRunSetup();
    return;
  }

  EditSettings();
});
RegisterAction('menu.togglehiddenfiles',      (e, el) => { ToggleHiddenFiles(); CloseThisPopup(el); });
RegisterAction('menu.shutdownserver',         (e, el) => { ShutdownServer(); CloseThisPopup(el); });
RegisterAction('menu.normalslideshow',        (e, el) => { NormalSlideShow(); CloseThisPopup(el); });
RegisterAction('menu.choosesort',             (e, el) => { ChooseSort(); CloseThisPopup(el); });
RegisterAction('menu.showtaskspanel',         (e, el) => { ShowTasksPanel(); CloseThisPopup(el); });
RegisterAction('menu.showthemepicker',        (e, el) => { ShowThemePicker(); CloseThisPopup(el); });
RegisterAction('menu.showundohistory',        (e, el) => { ShowUndoHistory(); CloseThisPopup(el); });
RegisterAction('menu.zoomin',                 (e, el) => { ChangeFontSize(1); CloseThisPopup(el); });
RegisterAction('menu.zoomout',                (e, el) => { ChangeFontSize(-1); CloseThisPopup(el); });
RegisterAction('menu.editfile',               (e, el) => { EditFile(); CloseThisPopup(el); });
RegisterAction('menu.previewfile',            (e, el) => { PreviewFile(); CloseThisPopup(el); });
RegisterAction('menu.copyfile',               (e, el) => { CopyFile(); CloseThisPopup(el); });
RegisterAction('menu.compressfile',           (e, el) => { CompressFile(); CloseThisPopup(el); });
RegisterAction('menu.convertfile',            (e, el) => { ConvertFile(); CloseThisPopup(el); });
RegisterAction('menu.combinefiles',           (e, el) => { CombineFiles(); CloseThisPopup(el); });
RegisterAction('menu.decompressfile',         (e, el) => { DeCompressFile(); CloseThisPopup(el); });
RegisterAction('menu.deletefile',             (e, el) => { DeleteFile(); CloseThisPopup(el); });
RegisterAction('menu.permanentdelete',        (e, el) => { DeleteFile(1); CloseThisPopup(el); });
RegisterAction('menu.duplicatefile',          (e, el) => { DuplicateFile(); CloseThisPopup(el); });
RegisterAction('menu.downloadasattachment',   (e, el) => { DownloadAsAttachment(); CloseThisPopup(el); });
RegisterAction('menu.movefile',               (e, el) => { MoveFile(); CloseThisPopup(el); });
RegisterAction('menu.openfile',               (e, el) => { OpenFile(); CloseThisPopup(el); });
RegisterAction('menu.copyfilepath',           (e, el) => { CopyFilePath(); CloseThisPopup(el); });
RegisterAction('menu.copydownloadurl',        (e, el) => { CopyDownloadURL(); CloseThisPopup(el); });
RegisterAction('menu.sharelink',              (e, el) => { ShareLink(); CloseThisPopup(el); });
RegisterAction('menu.renamefile',             (e, el) => { CloseThisPopup(el); RenameFile(); });
RegisterAction('menu.runshellcommand',        (e, el) => { RunShellCommand(); CloseThisPopup(el); });
RegisterAction('menu.selectfile',             (e, el) => { SelectFile(e); CloseThisPopup(el); });
RegisterAction('menu.selectall',              (e, el) => { SelectAll(1); CloseThisPopup(el); });
RegisterAction('menu.selectbypattern',        (e, el) => { SelectByPattern(); CloseThisPopup(el); });
RegisterAction('menu.selectnone',             (e, el) => { SelectAll(0); CloseThisPopup(el); });
RegisterAction('menu.selecttohere',           (e, el) => { SelectToHere(); CloseThisPopup(el); });
RegisterAction('menu.sendfilestodevices',     (e, el) => { SendFilesToDevices(); CloseThisPopup(el); });
RegisterAction('menu.undeletefile',           (e, el) => { UnDeleteFile(); CloseThisPopup(el); });
RegisterAction('menu.showversions',           (e, el) => { ShowFileVersions(); CloseThisPopup(el); });

// Two-statement forms: these closed the menu FIRST and then opened
// something anchored to a toolbar button, so the order is load-bearing —
// re-anchoring before the old popup is gone leaves two overlapping.
RegisterAction('menu.favorites', (e, el) =>
{
  CloseThisPopup(el);
  ShowFavoriteFoldersMenu(null, E('.FavoriteFoldersButton'));
});

RegisterAction('menu.upload', (e, el) =>
{
  CloseThisPopup(el);
  E('.filetoupload').click();
});

// ====================================================================
// True when the current selection contains at least one image, audio,
// or video file — used to gate the Convert action. Extension is
// lowercased because the IMAGES/AUDIOS/VIDEOS lists are lowercase.
export function SelectionHasMedia()
{
  for (let f of GetSelectedFilePaths())
  {
    let ext = SplitFileName(f)[1].toLowerCase();
    if (!DISCOVERED_MEDIA.has(ext) && (IMAGES.has(ext) || AUDIOS.has(ext) || VIDEOS.has(ext)))
    {
      return true;
    }
  }
  return false;
}
