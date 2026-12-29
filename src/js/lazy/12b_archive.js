import { AppURL } from '../00_globals.js';
import { RegisterActions } from '../00a_actions.js';
import { FileDisplayName, SplitDirPath, SplitFileName } from '../03_utils.js';
import { CSRFToken, StreamAPI } from '../05_api.js';
import { CloseThisPopup, InputPopup } from '../06_popup.js';
import { Toast } from '../07_search.js';
import { GetSelectedFilePaths } from '../10_fileops.js';
import { OpenStreamingTask } from '../11_streamtask.js';
import { OfferRetry } from '../16_panes.js';
import { state } from '../state.js';

// ====================================================================
// Archives — compress, decompress, and streaming ZIP download.
//
// `DownloadSelectionAsZip` is deliberately NOT `CompressFile`, and the
// distinction is the reason they sit together: one streams a ZIP into
// the response body (a READ, no disk, no `DISABLE_COMPRESS` gate), the
// other asks the server to WRITE an archive into the served tree.
// Keeping them adjacent is what stops the two being conflated again.
// ====================================================================
// ====================================================================
// Download the selection as a ZIP, streamed straight from the server.
//
// Deliberately NOT the same thing as CompressFile(). That one asks the
// server to WRITE an archive into the folder you are looking at, which
// needs write access, consumes disk, and leaves a file behind. This one
// asks for the same bytes as a response body, so it is available to any
// reader, needs no space, and starts immediately.
//
// A hidden form rather than fetch(): the browser has to own the
// response to stream it to disk with its own progress and resume UI.
// Reading it through fetch would buffer the whole archive in the tab,
// which is the exact failure this endpoint exists to avoid on a 4 GB
// selection.
export function DownloadSelectionAsZip()
{
  let files = GetSelectedFilePaths();

  if (!files.length)
  {
    Toast('Nothing selected', 3000, 'error');
    return;
  }

  // Name the archive after the folder, or after the single item when
  // that is what was picked — "files.zip" in a Downloads folder tells
  // the user nothing a month later.
  let basename = SplitDirPath(state.currentpath.replace(/\/+$/, ''))[1] || 'files';

  if (files.length === 1)
  {
    basename = SplitFileName(SplitDirPath(files[0])[1])[0] || basename;
  }

  let form     = document.createElement('form');
  form.method  = 'POST';
  form.action  = AppURL('/_fileapi/zip');
  form.style.display = 'none';

  let payload  = document.createElement('input');
  payload.type  = 'hidden';
  payload.name  = 'request';
  payload.value = JSON.stringify({
    folder: state.currentpath.replace(/\/+$/, ''),
    files:  files,
    name:   basename + '.zip',
  });

  // A form POST cannot set a header, so the token rides as the body
  // field require_csrf accepts as its fallback.
  let token     = document.createElement('input');
  token.type    = 'hidden';
  token.name    = 'csrf_token';
  token.value   = CSRFToken();

  form.appendChild(payload);
  form.appendChild(token);
  document.body.appendChild(form);
  form.submit();

  // The navigation is a download, so the page stays put and the form
  // has done its job. Removing it keeps repeated downloads from
  // accumulating dead nodes.
  setTimeout(function() { form.remove(); }, 1000);

  Toast('Preparing download\u2026', 2500, 'success');
}

// ====================================================================
// Registered rather than written as onclick="" — new markup takes the
// delegated-dispatch path so the inline-handler count can only fall.
// See 00a_actions.js.
RegisterActions({
  'zip.download':       function()        { DownloadSelectionAsZip(); },
  'zip.download.menu':  function(e, el)   { DownloadSelectionAsZip(); CloseThisPopup(el); },
});

// ====================================================================
export async function CompressFile()
{
  let files = GetSelectedFilePaths();

  if (!files.length)
  {
    return;
  }

  // Derive default archive name from the first selected file:
  // strip the directory and extension, append ".zip".
  let first = files[0];
  let basename = SplitDirPath(first)[1];          // "report.pdf"
  let namebody = SplitFileName(basename)[0];      // "report"
  let defaultname = namebody + '.zip';

  InputPopup(
    `Please type the name of your compressed file. Supported extensions are .zip, .tar.gz, .7z, and .rar. (Termux does not support compressing to RAR)`,
    async function(archivefile)
    {
      let task = OpenStreamingTask(
        `Compressing → ${archivefile}`,
        '#3d2a00',
        { refreshOnClose: true }
      );

      async function run()
      {
        let anyerror = false;

        let exitcode = await StreamAPI(
          '/_fileapi/compress',
          {
            // Runs detached: locking the phone screen or losing Wi-Fi
            // mid-archive no longer throws the work away. The response is
            // the same NDJSON stream; it just outlives this connection.
            background:   1,
            // currentpath, not window.location.pathname: in dual-pane mode
            // the URL stays at whatever folder the page first loaded; only
            // currentpath tracks the active pane's folder after Tab swaps
            // and PaneNavigate calls.
            folder:       state.currentpath,
            archivefile:  archivefile,
            files:        files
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
          task.finish(true, `✅ Created ${archivefile}`);
        }
        else if (exitcode === -2)
        {
          task.finish(false, '⛔ Cancelled');
        }
        else
        {
          task.finish(false, `⚠️ Compress exited with code ${exitcode}`);
          OfferRetry(task, run);
        }
      }

      await run();
    },
    { defaulttext: defaultname }
  );
}

// ====================================================================
// `paths`: explicit archives (Extract in the archive view), else the selection.
export async function DeCompressFile(paths)
{
  let files = Array.isArray(paths) ? paths : GetSelectedFilePaths();

  if (!files.length)
  {
    return;
  }

  // The server drops empty entries and the `f` lines index what it kept.
  files = files.filter(Boolean);

  let task = OpenStreamingTask(
    `Extracting ${files.length} archive${files.length > 1 ? 's' : ''}`,
    '#3d1f3d',
    { refreshOnClose: true, files: files.map(FileDisplayName) }
  );

  async function run()
  {
    let anyerror = false;

    let exitcode = await StreamAPI(
      '/_fileapi/decompress',
      {
        // Runs detached: locking the phone screen, switching apps or
        // walking out of Wi-Fi range no longer throws the work away.
        // The response is the same NDJSON stream; it just outlives this
        // connection, and Cancel now asks the server to stop the job
        // rather than merely hanging up on it.
        background:    1,

        // Every selected archive in ONE request, so the queue belongs to
        // the job rather than to this page. It used to be a loop here
        // issuing a request per archive, which meant a navigation
        // part-way through extracted the first and silently abandoned
        // the rest.
        folder:        state.currentpath,
        archivefiles:  files
      },
      {
        onJob:    function(id) { task.jobid = id; },
        onInfo:   function(t) { task.info(t); },
        onProgress: function(v) { task.progress(v); },
        onStdout: function(t) { task.stdout(t); },
        onStderr: function(t) { task.stderr(t); },
        onError:  function(t) { anyerror = true; task.error(t); },

        onFile:   function(index, path, code)
        {
          if (code === null)
          {
            task.setFileState(index, 'active');
            return;
          }

          if (code === 0)
          {
            task.setFileState(index, 'done');
            task.info(`✅ Finished ${path}`);
          }
          else
          {
            anyerror = true;
            task.setFileState(index, 'error');
            task.error(`Decompress exited with code ${code} for ${path}`);
          }
        },
      },
      task.signal
    );

    if (exitcode === -2)
    {
      task.info('Cancelled by user');
      anyerror = true;
    }
    else if (exitcode !== 0)
    {
      anyerror = true;
    }

    task.finish(!anyerror,
      anyerror ? '⚠️ Finished with errors' : '✅✅✅ All archives extracted'
    );

    if (anyerror)
    {
      OfferRetry(task, run);
    }
  }

  await run();
}

