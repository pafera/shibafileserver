import { DISCOVERED_MEDIA } from './00_globals.js';
import { FileDisplayName, SplitFileName } from './03_utils.js';
import { StreamAPI } from './05_api.js';
import { Toast } from './07_search.js';
import { GetSelectedFilePaths } from './10_fileops.js';
import { MakeTranscodeProgressTracker, OpenStreamingTask } from './11_streamtask.js';
import { AttachToFileListJob, AttachToJob } from './12m_jobs.js';
import { OfferRetry } from './16_panes.js';
import { IMAGES, VIDEOS } from './generated/formats.js';

// ====================================================================
// Combine — one file built out of several selected ones.
//
// The sibling of Convert, and deliberately its mirror image. Convert
// takes a selection and produces one output PER input; Combine takes a
// selection and produces one output FROM them, in the order they are
// shown on screen.
//
// The split is by kind, because the tool that can do the work is:
//
//   images → one animated WebP, via ImageMagick
//   videos → one video, via ffmpeg (stream-copied when they agree)
//   PDFs   → one PDF, via pdfunite
//
// The server decides all of that from the extensions — this side only
// decides whether to OFFER the action, which is the same question asked
// a moment earlier. Keeping the two in step is why the kind test lives
// in one function here and one function there rather than being spread
// across the menu and the runner.
// ====================================================================

// The extensions the server's `is_pdf_extension` accepts. Deliberately
// NOT `IMAGES`, which contains `pdf` as well: that entry is about
// ImageMagick reaching the Ghostscript delegate, and reading the tables
// in the wrong order would offer to combine a PDF as an image. The
// server checks PDF first for exactly the same reason.
const COMBINE_PDF_EXTENSIONS = new Set(['pdf', 'pdfa']);

// The tool whose stderr carries the progress for each kind. Named once,
// because both the fresh run and the reattach need it and an error line
// that blames ffmpeg for an ImageMagick failure sends the reader looking
// in the wrong place.
const COMBINE_PROGRAMS = { image: 'magick', video: 'ffmpeg', pdf: 'pdfunite' };

// ====================================================================
// The one kind every selected file shares, or null when the selection
// is not something Combine can do — fewer than two files, a file of
// another type, or a mix of kinds.
//
// A mix is refused rather than silently narrowed to the largest group:
// the user picked those files, and quietly combining three of them is
// not what they asked for.
function CombineKindOf(files)
{
  if (!files || files.length < 2)
  {
    return null;
  }

  let kind = null;

  for (let file of files)
  {
    let extension = SplitFileName(file)[1].toLowerCase();

    let thiskind = null;

    if (COMBINE_PDF_EXTENSIONS.has(extension))
    {
      thiskind = 'pdf';
    }
    else if (DISCOVERED_MEDIA.has(extension))
    {
      return null;
    }
    else if (IMAGES.has(extension))
    {
      thiskind = 'image';
    }
    else if (VIDEOS.has(extension))
    {
      thiskind = 'video';
    }

    if (thiskind === null)
    {
      return null;
    }

    if (kind === null)
    {
      kind = thiskind;
    }
    else if (kind !== thiskind)
    {
      return null;
    }
  }

  return kind;
}

// ====================================================================
// True when the current selection can be combined — two or more files
// of one kind. Gates the context-menu entry and the selection-bar
// button, the way `SelectionHasMedia` gates Convert.
export function SelectionCanCombine()
{
  return CombineKindOf(GetSelectedFilePaths()) !== null;
}

// ====================================================================
// The label for the overlay's last row — the step that does the
// combining, as opposed to the row per input above it.
//
// Named for the step rather than for the output file: the server picks
// the container (an MP4 unless the codecs force Matroska), and a label
// here claiming `.mp4` would be a guess presented as a fact. The log
// line the server emits names the file it actually wrote.
function CombineStepLabel(kind)
{
  if (kind === 'image')
  {
    return '→ Combine into animated WebP';
  }

  if (kind === 'pdf')
  {
    return '→ Combine into one PDF';
  }

  return '→ Combine into one video';
}

// ====================================================================
// The "Combine" action.
export async function CombineFiles()
{
  let files = GetSelectedFilePaths();
  let kind  = CombineKindOf(files);

  if (kind === null)
  {
    Toast('Select two or more images, videos, or PDFs of one kind to combine.', 5000);
    return;
  }

  await RunCombineStream(files, kind);
}

// ====================================================================
async function RunCombineStream(files, kind)
{
  // The server drops empty entries, and its `f` lines index into what
  // it kept — so drop them here too or every checklist row after an
  // empty one would be the wrong file. See RunTranscodeStream.
  files = files.filter(Boolean);

  // One row per input plus one for the combining step itself, which is
  // where the server's `f` line at index `files.length` lands. Without
  // it the step that actually builds the output — a concat of several
  // large videos, say — would have no bar and no ETA.
  let labels = files.map(FileDisplayName).concat([CombineStepLabel(kind)]);

  let task = OpenStreamingTask(
    `Combining ${files.length} file${files.length > 1 ? 's' : ''}`,
    '#0a3d0a',
    { refreshOnClose: true, files: labels, progress: true }
  );

  // Which program's progress is being read, so a failure names the tool
  // that failed rather than always saying "ffmpeg".
  async function run()
  {
    let anyerror = false;
    let track    = MakeTranscodeProgressTracker(task, COMBINE_PROGRAMS[kind] || 'ffmpeg');

    let exitcode = await StreamAPI(
      '/_fileapi/combine',
      {
        // Runs detached: locking the phone screen, switching apps or
        // walking out of Wi-Fi range no longer throws the work away.
        // The response is the same NDJSON stream; it just outlives this
        // connection, and Cancel now asks the server to stop the job
        // rather than merely hanging up on it.
        background: 1,

        // The whole selection in ONE request, in display order — the
        // queue belongs to the job rather than to this page. See
        // RunTranscodeStream for the bug that arrangement fixed.
        filepaths: files
      },
      {
        onJob:    function(id) { task.jobid = id; },
        onInfo:   function(t) { task.info(t); },
        onProgress: function(v) { task.progress(v); },
        onStdout: function(t) { task.stdout(t); },
        onStderr: function(t) { track.onStderr(t); },
        onError:  function(t) { anyerror = true; task.error(t); },

        onFile:   function(index, path, code)
        {
          if (track.onFile(index, path, code))
          {
            anyerror = true;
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
      anyerror ? '⚠️ Finished with errors' : '✅✅✅ Combined successfully'
    );

    if (anyerror)
    {
      OfferRetry(task, run);
    }
  }

  await run();
}

// ====================================================================
// Reattaches to a combine job as the same screen a fresh Combine shows.
//
// The checklist is rebuilt here rather than read off the job: the job
// records the INPUTS, while the screen has one extra row for the
// combining step, so the labels have to come from the same derivation
// RunCombineStream uses.
export async function AttachToCombineJob(job)
{
  let files = (job.filepaths || []).filter(Boolean);
  let kind  = CombineKindOf(files);

  if (kind === null)
  {
    // Not reachable through this server — it validated the same
    // selection before starting the job — but a client is free to be
    // wrong, and guessing a kind would show a screen for the wrong
    // work. The generic log view is the honest fallback.
    await AttachToJob(job.id, job.title, '');
    return;
  }

  await AttachToFileListJob(
    job,
    files.map(FileDisplayName).concat([CombineStepLabel(kind)]),
    COMBINE_PROGRAMS[kind],
    '✅✅✅ Combined successfully'
  );
}
