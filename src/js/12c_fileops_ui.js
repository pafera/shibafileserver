import { AppURL } from './00_globals.js';
import { PluralWord, T } from './00b_i18n.js';
import { E, GetExtension, Q, StrCmp } from './03_utils.js';
import { AddHandler, EncodeEntities, HTMLToDOM } from './04_dom.js';
import { API, BatchBackground, StreamAPI, TreeBackground } from './05_api.js';
import { CloseThisPopup, ExitFullScreen, InputPopup, Last, Popup } from './06_popup.js';
import { Toast, ToastHtml } from './07_search.js';
import { RequireAuth } from './08_sort_view.js';
import { GetSelectedFilePaths } from './10_fileops.js';
import { DismissBackgroundTask, OpenStreamingTask } from './11_streamtask.js';
import { GetFolders, NewFolder, RecordLastUsedFolder } from './12f_newitems.js';
import { RunMoveOperation } from './14_drag_menus.js';
import { OfferBatchRetry, OfferOpenDestination, RefreshCurrentFolder } from './16_panes.js';
import { ShowConflictDialog } from './18_conflicts.js';
import { IMAGES, VIDEOS } from './generated/formats.js';
import { state } from './state.js';

// ====================================================================
// File operations — the dialogs in front of the batch endpoints.
//
// Rename, move, copy, duplicate, download, the shell-command prompt,
// and the folder picker (`ChooseFolder`) they all share. The picker is
// here rather than in its own module because move and copy are its
// only callers and its favourites shortcut is a navigation aid, not
// part of the favourites feature in `12d_favorites.js`.
//
// Everything here funnels into `GetSelectedFilePaths()`, which reads
// `gSelection` — the model — and never the DOM.
// ====================================================================
// ====================================================================
export async function RunShellCommand()
{
  InputPopup(
    `Please type the command that you want to run in this folder. Use Ctrl+Enter for multiline commands.`,
    async function(command)
    {
      let task = OpenStreamingTask(
        `Shell: ${command.length > 60 ? command.substring(0, 57) + '…' : command}`,
        '#3a0a3a'
      );

      let anyerror = false;

      let exitcode = await StreamAPI(
        '/_fileapi/runshellcommand',
        {
          folder:   state.currentpath,
          command:  command
        },
        {
          onJob:    function(id) { task.jobid = id; },
          onInfo:   function(t) { task.info(t); },
          onProgress: function(v) { task.progress(v); },
          onStdout: function(t) { task.stdout(t); },
          onStderr: function(t) { task.stderr(t); },
          onError:  function(t) { anyerror = true; task.error(t); },
        },
        task.signal
      );

      if (exitcode === 0 && !anyerror)
      {
        task.finish(true, '✅ Command finished');
      }
      else if (exitcode === -2)
      {
        task.finish(false, '⛔ Cancelled');
      }
      else
      {
        task.finish(false, `⚠️ Command exited with code ${exitcode}`);
      }
    },
    {
      multiline:  1
    }
  );
}
  
// ====================================================================
export async function DownloadAsAttachment()
{
  let files = GetSelectedFilePaths();
  
  if (files.length)
  {
    for (let f of files)
    {
      window.open(AppURL(f) + '?isattachment=1', '_blank');
    }
    
    ToastHtml(`<div style="color: #f00;">
      <p>
        Be sure to choose &quot;Let this website open multiple windows&quot; on your browser if you are downloading multiple files.
      </p>
      <p>
        Downloading multiple files does not work on mobile browsers. Turn on One Click Download from the page menu instead.
      </p>
    </div>`);
  }
}

// ====================================================================
export async function DownloadImage()
{
  let href  = decodeURIComponent(state.slideshowhrefs[state.slideshowposition]);

  window.open(AppURL(href) + '?isattachment=1', '_blank');

  ToastHtml(`<div style="color: #f00;">
    <p>
      Downloading image...
    </p>
  </div>`);
}

// ====================================================================
// Why `name` cannot be a single file name, or '' when it can.
export function RenameNameProblem(name)
{
  if (!name.trim())
  {
    return T('A name cannot be empty');
  }

  if (/[\/\\]/.test(name))
  {
    return T('A name cannot contain / or \\');
  }

  if (/[\x00-\x1f\x7f]/.test(name))
  {
    return T('A name cannot contain control characters');
  }

  return '';
}

// ====================================================================
// F2-style rename of one entry. A floating input over the row's
// name (not inside the row's <a>, so no row click handler sees it) with
// the stem preselected. Enter submits, Esc or blur cancels. Returns
// false when the row is not rendered, so the caller can fall back.
function StartInlineRename(path)
{
  let parts    = path.split('/');
  let filename = Last(parts);
  let dirname  = parts.slice(0, parts.length - 1).join('/');
  let list     = E('.FileList');
  let row      = list && Array.from(list.querySelectorAll('.FileEntry'))
    .find(r => r.dataset.name === filename);
  let cell     = row && row.querySelector('.FileName');

  if (!cell)
  {
    return false;
  }

  let old = Q('.InlineRename');
  for (let el of old) { el.remove(); }

  let box  = cell.getBoundingClientRect();
  let wrap = document.createElement('div');
  let inp  = document.createElement('input');
  let msg  = document.createElement('div');

  wrap.className   = 'InlineRename';
  wrap.style.left  = box.left + 'px';
  wrap.style.top   = box.top + 'px';
  wrap.style.width = Math.max(box.width, 240) + 'px';
  inp.type         = 'text';
  inp.value        = filename;
  inp.spellcheck   = false;
  inp.setAttribute('aria-label', T('Rename'));
  msg.className    = 'InlineRenameError';
  msg.setAttribute('role', 'alert');
  wrap.append(inp, msg);
  document.body.appendChild(wrap);

  let done = false;

  function Close()
  {
    done = true;
    wrap.remove();
  }

  async function Submit()
  {
    let name    = inp.value;
    let problem = RenameNameProblem(name);

    if (problem)
    {
      msg.textContent = problem;
      return;
    }

    if (name === filename)
    {
      Close();
      return;
    }

    Close();

    let anyerror = false;
    let errormsg = '';
    let exitcode = await StreamAPI(
      '/_fileapi/rename',
      { filemap: { [path]: dirname + '/' + name } },
      { onError: function(t) { anyerror = true; errormsg = t; } }
    );

    if (exitcode === 0 && !anyerror)
    {
      await RefreshCurrentFolder();
      Toast(T('Renamed') + ': ' + name, 3000, 'success');
    } else
    {
      Toast(T('Rename failed') + (errormsg ? ': ' + errormsg : ''), 6000, 'error');
    }
  }

  inp.addEventListener('keydown', function(e)
  {
    e.stopPropagation();

    if (e.key === 'Enter')
    {
      e.preventDefault();
      Submit();
    } else if (e.key === 'Escape')
    {
      e.preventDefault();
      Close();
    }
  });
  inp.addEventListener('input', function() { msg.textContent = ''; });
  inp.addEventListener('blur', function() { if (!done) { Close(); } });

  inp.focus();

  let dot = row.classList.contains('Directory') ? -1 : filename.lastIndexOf('.');
  inp.setSelectionRange(0, dot > 0 ? dot : filename.length);

  return true;
}

// ====================================================================
export async function RenameFile()
{
  let files = GetSelectedFilePaths();

  if (!files.length)
  {
    return;
  }

  // Gate behind login. The closure recurses with the same
  // selection — GetSelectedFilePaths reads live DOM, so as long as the
  // user's selection survives the modal (it does), this Just Works.
  if (!state.canwrite)
  {
    RequireAuth(function() { RenameFile(); });
    return;
  }

  if (files.length === 1 && StartInlineRename(files[0]))
  {
    return;
  }

  {
    let ls  = [`<div class="FullScreen">
      <h2>Rename Files</h2>
      <div class="RenameGrid">
        <div class="RenameHeader">Preview</div>
        <div class="RenameHeader">Current name</div>
        <div class="RenameHeader">New name</div>
    `];

    for (let f of files)
    {
      let parts           = f.split('/');
      let dirname         = parts.slice(0, parts.length - 1).join('/');
      let filename        = Last(parts);
      let ext             = GetExtension(filename).toLowerCase();
      let isImage         = IMAGES.has(ext);
      let isVideo         = VIDEOS.has(ext);
      let thumbHtml;
      if (isImage || isVideo)
      {
        let thumbUrl = AppURL('/_thumbnailer') + encodeURIComponent(f);
        thumbHtml = '<img alt="" draggable="false" loading="lazy" src="' + thumbUrl + '" data-error-action="thumb.fallbackbig" data-fallback="' + (isImage ? '\uD83D\uDDBC\uFE0F' : '\uD83C\uDFAC') + '">';
      }
      else
      {
        thumbHtml = '<span>\uD83D\uDCC4</span>';
      }
      let encodedfilename = EncodeEntities(filename);

      ls.push(`
        <div class="FileToRename" data-dirname="${EncodeEntities(dirname)}">
          <div class="RenameThumb">${thumbHtml}</div>
          <div class="OriginalName">${encodedfilename}</div>
          <div class="NewName">
            <textarea rows="2" wrap="soft" spellcheck="false" aria-label="${EncodeEntities('New name for ' + filename)}">${encodedfilename}</textarea>
          </div>
        </div>
      `);
    }
    
    ls.push(`
        </div>
        <div class="ButtonBar RenameButtons">
          <a class="Color3 RenameFileButton">${T('OK')}</a>
          <button type="button" data-action="fullscreen.exit">${T('Cancel')}</button>
        </div>
      </div>
    `);
    
    document.body.appendChild(
      HTMLToDOM(ls.join('\n'))
    );
    
    for (let ta of Q('.FileToRename textarea'))
    {
      ta.addEventListener('keydown', function(e)
      {
        if (e.key === 'Enter' && !e.shiftKey)
        {
          e.preventDefault();
          E('.RenameFileButton').click();
        }
      });
    }

    let firstta = E('.FileToRename textarea');
    if (firstta) { firstta.focus(); firstta.select(); }

    AddHandler(
      '.RenameFileButton',
      'click',
      async function()
      {
        let filestorename = {};
        
        let elements  = Q('.FileToRename');
        
        for (let i = 0, l = elements.length; i < l; i++)
        {
          let el  = elements[i];
          
          let dirname   = el.dataset.dirname;
          let origpath  = dirname + '/' + el.querySelector('.OriginalName').textContent;
          // Textarea allows newlines via Enter, but filenames cannot
          // contain them — collapse any line breaks before submitting.
          let newpath   = dirname + '/' + el.querySelector('.NewName textarea').value.replace(/[\r\n]+/g, '').trim();
          
          let problem = RenameNameProblem(newpath.slice(dirname.length + 1));
          if (problem)
          {
            Toast(problem, 5000, 'error');
            return;
          }

          filestorename[origpath] = newpath;
        }
        
        // Close the rename form overlay before showing progress
        ExitFullScreen();

        await RunRename(filestorename);
      }
    );
    
  }
}

// ====================================================================
// Streams one rename batch. Extracted from RenameFile's dialog handler
// so the retry affordance can re-run the operation on just the failed
// source paths, mapped back to their requested new names.
async function RunRename(filestorename)
{
  let task = OpenStreamingTask(
    `Renaming ${Object.keys(filestorename).length} ${PluralWord(Object.keys(filestorename).length, 'file', 'files')}`,
    '#2d003d',
    { refreshOnClose: true }
  );

  let anyerror = false;

  let exitcode = await StreamAPI(
    '/_fileapi/rename',
    {
      filemap:    filestorename,
      background: BatchBackground(Object.keys(filestorename).length)
    },
    {
      onJob:    function(id) { task.jobid = id; },
      onInfo:  function(t) { task.info(t); },
      onProgress: function(v) { task.progress(v); },
      onError: function(t) { anyerror = true; task.error(t); },
    },
    task.signal
  );

  if (exitcode === -2 || task.signal.aborted) {
    task.finish(false, '⛔ Cancelled');
  } else if (exitcode === 0 && !anyerror) {
    task.finish(true, '✅ Renamed successfully');
  } else {
    OfferBatchRetry(task, function(paths)
    {
      // The server echoes the ORIGINAL path for each failed rename, so
      // map those back to their requested new names and re-run just
      // them — an already-renamed file must not be renamed again.
      let retrymap = {};

      for (let p of paths)
      {
        if (filestorename[p] !== undefined)
        {
          retrymap[p] = filestorename[p];
        }
      }

      RunRename(retrymap);
    });
    task.finish(false, '⚠️ Finished with errors');
  }
}

// ====================================================================
// MC-style default: in dual-pane mode the target is the *other* pane,
// so move/copy across panes is one click. `startpath` overrides this
// — falls back to currentpath when omitted (single-pane and legacy
// callers). The user can still navigate anywhere with the picker.
async function ChooseFolder(title, onfinished, startpath)
{
  if (!startpath) { startpath = state.currentpath; }

  let ls  = [`
  <div class="FullScreen FolderPicker">
    <h2>${title}</h2>
    <div class="Pad50 FolderPickerCurrent">Current Folder: <span class="CurrentFolder">${EncodeEntities(startpath)}</span></div>
    <div class="FolderPickerBody">
      <div class="FolderPickerColumn FolderPickerCurrentList">
        <div class="FolderSelect"></div>
      </div>
      <div class="FolderPickerColumn FolderPickerRecentList">
        <h2>Recent Folders</h2>
        <div class="RecentFolders"></div>
      </div>
      <div class="ButtonBar FolderPickerButtons">
        <a class="Color4 NewFolderButton">New Folder</a>
        <a class="Color3 ChooseFolderButton">Use This Folder</a>
        <button type="button" class="Color2" data-action="picker.root">⬆️ Go to Root</button>
        <button type="button" class="Color2" data-action="picker.favorites">⭐ Favorites</button>
        <button type="button" data-action="fullscreen.exit">${T('Back')}</button>
      </div>
    </div>
  </div>      
  `];
  
  document.body.appendChild(
    HTMLToDOM(ls.join('\n'))
  );
    
  AddHandler(
    '.NewFolderButton',
    'click',
    async function()
    {
      NewFolder(
        E('.CurrentFolder').innerText.trim(),
        async function(newfolderpath)
        {
          await DisplayFolders(newfolderpath);
          E('.FullScreen').scrollTo(0, 0);
        }
      );
    }
  );

  AddHandler(
    '.ChooseFolderButton',
    'click',
    async function()
    {
      await onfinished(E('.CurrentFolder').innerText.trim().normalize('NFC'));
    }
  );

  await DisplayFolders(startpath);

  RenderLastFolders();

  AddHandler(
    '.RecentFolder',
    'click',
    async function(e)
    {
      await onfinished(e.target.innerText.trim().normalize('NFC'));
    }
  );
}

// ====================================================================
export async function DisplayFolders(dirname, el)
{
  // Workaround to avoid complicated characters in paths by storing 
  // them in a dataset attribute
  if (el)
  { 
    let dirpath   = el.dataset.path;

    if (dirpath)
    {
      dirname   = dirpath;
    }
  }

  E('.CurrentFolder').innerText = dirname;
  
  let folders = await GetFolders(dirname);

  let ls  = [];
  
  if (dirname != "/")
  {
    let parts   = dirname.split('/');
    
    if (parts.length == 2)
    {
      ls.push(`<div data-action="picker.root">⬆️ Parent</div>`);
    } else
    {
      ls.push(`<div data-action="picker.navigate" data-path="${EncodeEntities(parts.slice(0, parts.length - 1).join('/'))}">⬆️ Parent</div>`);
    }
  }
  
  for (let r of folders)
  {
    let subdirname  = "/" + r;
    
    if (dirname != "/")
    {
      subdirname  = dirname + subdirname;
    }
    
    ls.push(`<div data-action="picker.navigate" data-path="${EncodeEntities(subdirname)}">${EncodeEntities(r)}</div>`);
  }
  
  E('.FolderSelect').innerHTML  = ls.join('\n');
}

// ====================================================================
// Favorites popup for the ChooseFolder picker — identical to
// ShowFavoriteFoldersMenu() except clicking a row navigates the
// folder picker (DisplayFolders) instead of the active pane.
export async function ShowFolderPickerFavorites(anchor)
{
  let resp = await API('/_fileapi/favoritefolders', { command: 'list' });

  let folders = (resp && Array.isArray(resp.favorites)) ? resp.favorites.slice() : [];
  folders.sort((a, b) => StrCmp(a, b, 1));

  // Read the picker's current displayed folder from the DOM.
  let current  = E('.CurrentFolder') ? E('.CurrentFolder').innerText.trim() : state.currentpath;
  if (!current) current = '/';

  let alreadyfav = folders.indexOf(current) >= 0;

  let ls = ['<div class="ContextMenu FavoriteFoldersMenu">'];

  if (state.canwrite)
  {
    if (alreadyfav)
    {
      ls.push(`<a class="FavoriteFoldersAddRow Disabled">⭐ Current folder is already favorited</a>`);
    } else
    {
      // Store the picker's current path in data-path so the onclick
      // handler can pass it to AddCurrentFolderToFavorites.
      ls.push(`<a class="FavoriteFoldersAddRow" data-path="${EncodeEntities(current)}" data-action="picker.addfavorite">➕ Add <span class="FavoriteFoldersAddPath">${EncodeEntities(current)}</span></a>`);
    }
  }

  if (folders.length == 0)
  {
    ls.push(`<a class="FavoriteFoldersEmpty Disabled">No favorite folders yet${state.canwrite ? '' : ' — login to add'}</a>`);
  } else
  {
    for (let p of folders)
    {
      let safe = EncodeEntities(p);
      let label = (p == '/') ? '🏠 /' : '📁 ' + safe;
      ls.push(
        `<a class="FavoriteFoldersRow" data-path="${safe}" data-action="picker.gofavorite">`
          + `<span class="FavoriteFoldersRowLabel">${label}</span>`
          + (state.canwrite
              ? `<span class="FavoriteFoldersDelete" aria-label="Remove from favorites" title="Remove from favorites" data-action="favorites.remove" role="button">🗑</span>`
              : '')
        + `</a>`
      );
    }
  }

  ls.push('</div>');

  Popup(
    ls.join('\n'),
    {
      parent:           anchor,
      closeonmouseout:  1,
      // Content-sized and clamped to the viewport — see
      // ShowFavoriteFoldersMenu() for the same treatment.
      width:            "max-content",
      maxWidth:         "calc(100vw - 24px)"
    }
  );
}

// ====================================================================
// Click handler for a favorite folder row inside the folder picker.
// Navigates the picker's folder display to the saved path instead of
// the main pane, then closes the popup.
export function PickerNavigateToFavoriteFolder(row, e)
{
  let path = row.dataset.path;
  if (!path) return;

  CloseThisPopup(row);

  // Navigate the folder picker to the saved path.
  DisplayFolders(path);

  if (e)
  {
    e.preventDefault();
    e.stopPropagation();
  }
}

// ====================================================================
export async function MoveFile()
{
  let files = GetSelectedFilePaths();

  if (!files.length)
  {
    return;
  }

  // Gate behind login.
  if (!state.canwrite)
  {
    RequireAuth(function() { MoveFile(); });
    return;
  }

  {
    await ChooseFolder(
      "Move Files",
      async function(foldername)
      {
        ExitFullScreen();  // close folder picker before showing progress

        RecordLastUsedFolder(foldername);

        // Capture the source folder now: the retry re-runs this
        // operation later, when the user may have switched panes.
        let fromdir = state.currentpath;

        let task = OpenStreamingTask(
          `Moving ${files.length} ${PluralWord(files.length, 'file', 'files')} to ${foldername}`,
          '#2d003d',
          { refreshOnClose: true }
        );

        let anyerror = false;
        let conflicts = null;

        let exitcode = await StreamAPI(
          '/_fileapi/move',
          {
            fromdir:    fromdir,
            todir:      foldername,
            files:      files,
            background: TreeBackground(files)
          },
          {
            onJob:    function(id) { task.jobid = id; },
            onInfo:  function(t) { task.info(t); },
            onProgress: function(v) { task.progress(v); },
            onError: function(t) { anyerror = true; task.error(t); },
            onConflict: function(obj) { conflicts = obj; },
          },
          task.signal
        );

        if (exitcode === -3 && conflicts && conflicts.c && conflicts.c.length > 0) {
          // Mark the streaming overlay as finished and dismiss it
          task.finish(false, `⚠️ ${conflicts.c.length} ${PluralWord(conflicts.c.length, 'conflict', 'conflicts')} — resolving…`);
          DismissBackgroundTask(task.id, false);

          await ShowConflictDialog(
            conflicts.c,
            conflicts.op,
            foldername,
            files
          );
        } else if (exitcode === -2 || task.signal.aborted) {
          task.finish(false, '⛔ Cancelled');
        } else if (exitcode === 0 && !anyerror) {
          OfferOpenDestination(task, foldername);
          task.finish(true, '✅ Moved successfully');
        } else {
          OfferBatchRetry(task, function(paths)
          {
            // Re-run the same move on just the failed paths, through
            // the shared helper the drag-drop flow uses.
            RunMoveOperation(fromdir, foldername, paths, 0);
          });
          task.finish(false, '⚠️ Finished with errors');
        }
      },
      state.gDualPane ? state.gOtherPath : state.currentpath
    );
  }
}

// ====================================================================
export async function CopyFile()
{
  let files = GetSelectedFilePaths();

  if (!files.length)
  {
    return;
  }

  // Gate behind login.
  if (!state.canwrite)
  {
    RequireAuth(function() { CopyFile(); });
    return;
  }

  {
    await ChooseFolder(
      "Copy Files",
      async function(foldername)
      {
        ExitFullScreen();  // close folder picker before showing progress

        RecordLastUsedFolder(foldername);

        // Capture the source folder now: the retry re-runs this
        // operation later, when the user may have switched panes.
        let fromdir = state.currentpath;

        // A copy only writes into `foldername`, so the visible list
        // needs a refresh just when that target is one of the two panes
        // (the other pane in dual-pane mode; in-place copies always hit
        // the conflict path, which refreshes on its own).
        let task = OpenStreamingTask(
          `Copying ${files.length} ${PluralWord(files.length, 'file', 'files')} to ${foldername}`,
          '#002d3d',
          {
            refreshOnClose:
              foldername === state.currentpath ||
              (state.gDualPane && foldername === state.gOtherPath)
          }
        );

        let anyerror = false;
        let conflicts = null;

        let exitcode = await StreamAPI(
          '/_fileapi/move',
          {
            fromdir:    fromdir,
            todir:      foldername,
            files:      files,
            copy:       1,
            background: TreeBackground(files)
          },
          {
            onJob:    function(id) { task.jobid = id; },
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
            foldername,
            files
          );
        } else if (exitcode === -2 || task.signal.aborted) {
          task.finish(false, '⛔ Cancelled');
        } else if (exitcode === 0 && !anyerror) {
          OfferOpenDestination(task, foldername);
          task.finish(true, '✅ Copied successfully');
        } else {
          OfferBatchRetry(task, function(paths)
          {
            // Re-run the same copy on just the failed paths, through
            // the shared helper the drag-drop flow uses.
            RunMoveOperation(fromdir, foldername, paths, 1);
          });
          task.finish(false, '⚠️ Finished with errors');
        }
      },
      state.gDualPane ? state.gOtherPath : state.currentpath
    );
  }
}

// ====================================================================
export async function DuplicateFile()
{
  let files = GetSelectedFilePaths();

  if (!files.length)
  {
    return;
  }

  // Gate behind login.
  if (!state.canwrite)
  {
    RequireAuth(function() { DuplicateFile(); });
    return;
  }

  await RunDuplicate(files);
}

// ====================================================================
// Streams one duplicate batch. Extracted from DuplicateFile so the
// retry affordance can re-run the operation on just the failed paths.
export async function RunDuplicate(files)
{
  let task = OpenStreamingTask(
    `Duplicating ${files.length} ${PluralWord(files.length, 'file', 'files')}`,
    '#2d2d00',
    { refreshOnClose: true }
  );

  let anyerror = false;

  let exitcode = await StreamAPI(
    '/_fileapi/duplicate',
    { files: files, background: TreeBackground(files) },
    {
      onJob:    function(id) { task.jobid = id; },
      onInfo:  function(t) { task.info(t); },
      onProgress: function(v) { task.progress(v); },
      onError: function(t) { anyerror = true; task.error(t); },
    },
    task.signal
  );

  if (exitcode === -2 || task.signal.aborted) {
    task.finish(false, '⛔ Cancelled');
  } else if (exitcode === 0 && !anyerror) {
    task.finish(true, '✅ Duplicated successfully');
  } else {
    OfferBatchRetry(task, RunDuplicate);
    task.finish(false, '⚠️ Finished with errors');
  }
}

// ====================================================================
function RenderLastFolders()
{
  let el  = E('.RecentFolders');
  
  if (!el)
  {
    return;
  }
  
  let ls  = [];
  
  for (let r of state.lastusedfolders)
  {
    ls.push(`<div class="RecentFolder">${EncodeEntities(r)}</div>`);
  }
  
  el.innerHTML = ls.join('\n');
}
