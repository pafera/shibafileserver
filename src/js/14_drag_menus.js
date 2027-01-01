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
  E, Q, RememberMenuAction, SplitFileName, SplitRecentMenu,
} from './03_utils.js';
import { AddHandler, CancelBubble, EncodeEntities } from './04_dom.js';
import { StreamAPI, TreeBackground } from './05_api.js';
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
import { Icon } from './14a_icons.js';
import { FilePanelShown, ShowInFilePanel } from './14d_filepanel.js';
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
      background: TreeBackground(files),
      ...(iscopy ? { copy: 1 } : {})
    },
    {
      onJob:   function(id) { task.jobid = id; },
      onInfo:  function(t) { task.info(t); },
      onProgress: function(v) { task.progress(v); },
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
// The entries that only work with a write password. A read-only session
// sees them dimmed, with the reason in the tooltip.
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

export function IsWriteAction(action)
{
  return MENU_WRITE_ACTIONS.has(action);
}

// Marks one row of the file palette unavailable in a read-only session.
function GateWriteAction(html, action)
{
  if (state.canwrite || !MENU_WRITE_ACTIONS.has(action))
  {
    return html;
  }

  return String(html).replace(/<a\b[^>]*>/,
    `<a class="MenuRow Disabled" aria-disabled="true" title="${EncodeEntities(T('Needs write password'))}">`);
}

// ====================================================================
// A card's ☰. With the file panel on screen the card joins the
// selection and the panel shows its actions; otherwise the file palette
// opens over the page.
export function OnFileMenu(e, el)
{
  CancelBubble(e);

  let row  = Parent(el, '.FileEntry');
  let name = RowName(row);

  if (FilePanelShown() && name !== null && Parent(row, '.FileList'))
  {
    ShowInFilePanel(row, name);
    return;
  }

  state.currentelement  = el;

  OpenFilePalette(name === null ? [] : [name]);
}

// ====================================================================
// Every action the menus offer for `names`, in no particular order: the
// palette sorts them and the file panel picks the ones it shows.
//
// Preview / Read / Browse, View and Edit depend on what the file is, so
// they are only offered for a single one.
export function FileActionEntries(names)
{
  let item = (action, icon, label, hint) => ({ action: action, icon: icon, label: label, hint: hint || '' });

  let entries = [
    item('menu.openfile',             'send',       T('Open with an app'), 'o'),
    item('menu.copyfile',             'copy',       T('Copy'), 'c'),
    item('menu.duplicatefile',        'copy',       T('Duplicate'), 'D'),
    item('menu.movefile',             'move',       T('Move'), 'm'),
    item('menu.renamefile',           'pencil',     T('Rename'), 'r'),
    item('menu.deletefile',           'trash',      T('Delete'), 'd'),
    item('menu.undeletefile',         'undo',       T('Undelete'), 'u'),
    item('menu.permanentdelete',      'x',          T('Permanent Delete'), 'p'),
    item('menu.downloadasattachment', 'download',   T('Download'), 'l'),
    item('zip.download.menu',         'archive',    T('Download ZIP'), 'Z'),
    item('menu.sendfilestodevices',   'send',       T('Send'), 'g'),
    item('menu.sharelink',            'link',       T('Share link')),
    item('menu.copyfilepath',         'copy',       T('Copy path')),
    item('menu.copydownloadurl',      'link',       T('Copy download link')),
    item('menu.compressfile',         'archive',    T('Compress'), 'j'),
    item('menu.decompressfile',       'folder',     T('Decompress'), 'q'),
    item('menu.batchrename',          'pencil',     T('Batch rename…')),
    item('menu.tagphotos',            'tag',        T('Tags & rating…')),
    item('menu.filtertags',           'search',     T('Filter by tag…')),
    item('menu.verifychecksums',      'lock',       T('Verify checksums')),
    item('menu.recordchecksums',      'lock',       T('Record checksums')),
    item('menu.showversions',         'clock',      T('Versions…')),
    item('menu.runshellcommand',      'keyboard',   T('Run command'), 'y'),
    item('menu.selectfile',           'cursor',     T('Select')),
    item('menu.selectall',            'check',      T('Select All'), 'a'),
    item('menu.selectnone',           'x',          T('Select None'), 'n'),
    item('menu.selecttohere',         'cursor',     T('Select to Here')),
  ];

  if (names.length === 1)
  {
    let name = names[0];
    let ext  = SplitFileName(name)[1].toLowerCase();

    // The read-only viewer is offered for any text file, to any reader:
    // it cannot write, so holding it back the way the editor is would
    // withhold the safe option from the people who should have it.
    if (TEXTFILES.has(ext)) { entries.push(item('viewer.open', 'eye', T('View file'), 'V')); }

    // Preview opens the file in the slideshow overlay instead of
    // downloading it, for whatever that overlay can draw. It matters
    // most for a PDF on a phone, which the text viewer does not cover.
    if (SlideshowCanShow(name))             { entries.push(item('menu.previewfile', 'image', T('Preview'))); }
    else if (IsBookName(name))              { entries.push(item('menu.readbook', 'file', T('Read'))); }
    else if (IsBrowsableArchiveName(name))  { entries.push(item('menu.browsearchive', 'archive', T('Browse'))); }

    if (state.canwrite && (TEXTFILES.has(ext) || SOURCECODE.has(ext) || SLIDESHOW_TEXT_EXTENSIONS.has(ext)))
    {
      entries.push(item('menu.editfile', 'pencil', T('Edit')));
    }
  }

  if (SelectionHasMedia())   { entries.push(item('menu.convertfile', 'image', T('Convert'), 'b')); }
  if (SelectionCanCombine()) { entries.push(item('menu.combinefiles', 'link', T('Combine'))); }

  return entries;
}

// ====================================================================
// The file palette: every file action, with a filter box.
export function OpenFilePalette(names)
{
  let entries = FileActionEntries(names).map(entry => ({
    action: entry.action,
    html:   GateWriteAction(
      `<a class="MenuRow" data-action="${entry.action}">${Icon(entry.icon)}`
        + `<span class="MenuRowName">${EncodeEntities(entry.label)}</span>`
        + (entry.hint ? `<span class="FloatRight">${entry.hint}</span>` : '') + '</a>',
      entry.action),
  }));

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
    title: 'Menus',
    keys: [
      ['Ctrl+K / ⌘K', 'Search the menus'],
      ['🗕 Minimize', 'Run a long task in the background (view/restore under Tasks)'],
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
RegisterAction('menu.showqrcode',             (e, el) => { ShowQRCode(el.closest('.ActionToolbar') && el); CloseThisPopup(el); });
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
