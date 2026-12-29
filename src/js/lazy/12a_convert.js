import { T } from '../00b_i18n.js';
import { E, FileDisplayName, SplitFileName } from '../03_utils.js';
import { DISCOVERED_MEDIA } from '../00_globals.js';
import { AddHandler, EncodeEntities } from '../04_dom.js';
import { StreamAPI } from '../05_api.js';
import { CloseThisPopup, Popup } from '../06_popup.js';
import { GetSelectedFilePaths } from '../10_fileops.js';
import { MakeTranscodeProgressTracker, OpenStreamingTask } from '../11_streamtask.js';
import { OfferRetry } from '../16_panes.js';
import { AUDIOS, IMAGES, VIDEOS } from '../generated/formats.js';
import { state } from '../state.js';

// ====================================================================
// Convert — the media conversion dialogs and their streams.
//
// The `b` hotkey / "Convert" action. Three file classes share one
// `.MediaConvert*` grid (Format / Resolution / Quality) and two
// streaming backends: `/_fileapi/transcode` for audio and video,
// `/_fileapi/convertimage` for stills.
//
// On-demand (src/js/lazy/). `SelectionHasMedia`, which gates the
// menu item, is in 14_drag_menus.js, and the ffmpeg progress tracker the
// jobs panel reattaches with is in 11_streamtask.js: both are needed
// before anything here is.
// ====================================================================

// ====================================================================
// Extra targets the server's magick/ffmpeg can write (src/media/discover.shiba),
// as `<optgroup>` markup; '' when there are none.
function OutputOptions(label, outputs)
{
  if (!outputs || !outputs.length)
  {
    return '';
  }

  let options = outputs.map(
    (o) => typeof o == 'string'
      ? `<option value="${EncodeEntities(o)}">${EncodeEntities(o.toUpperCase())}</option>`
      : `<option value="${EncodeEntities(o.key)}">${EncodeEntities(o.label)}</option>`
  );

  return `<optgroup label="${EncodeEntities(label)}">${options.join('')}</optgroup>`;
}

// True for an audio-only target: curated, or a discovered audio muxer.
function IsAudioTarget(format)
{
  let outputs = (state.mediaformats.outputs || {}).audios || [];
  return ['mp3', 'aac', 'opus'].includes(format) || outputs.some((o) => o.key == format);
}

// True for a discovered video muxer, which takes no CRF quality.
function IsDiscoveredVideoTarget(format)
{
  let outputs = (state.mediaformats.outputs || {}).videos || [];
  return outputs.some((o) => o.key == format);
}

// ====================================================================
export async function ConvertFile()
{
  let files = GetSelectedFilePaths();
  
  if (files.length)
  {
    let imagefiles  = [];
    let audiofiles  = [];
    let videofiles  = [];

    for (let f of files)
    {
      let extension = SplitFileName(f)[1].toLowerCase();

      if (DISCOVERED_MEDIA.has(extension))
      {
        continue;
      } else if (IMAGES.has(extension))
      {
        imagefiles.push(f);
      } else if (AUDIOS.has(extension))
      {
        audiofiles.push(f);
      } else if (VIDEOS.has(extension))
      {
        videofiles.push(f);
      }
    }

    if (imagefiles.length)
    {
      PromptImageConvert(imagefiles);
    }
    
    if (audiofiles.length)
    {
      PromptAudioConvert(audiofiles);
    }

    if (videofiles.length)
    {
      PromptVideoConvert(videofiles);
    }
  }
}

// ====================================================================
// The image conversion dialog: format, resolution and quality — with
// the quality row hidden for PNG, which has none.
//
// One of the three branches `ConvertFile` used to hold inline. Each
// is a dialog and its two listeners; keeping all three in one body
// is what made that function two hundred and fifty lines of markup
// with the actual routing — which selected file is which kind — lost
// at the top of it.
function PromptImageConvert(files)
{
  Popup(
    `<div class="Pad50 Raised" style="border: 0.1em outset #aaa;">
      <h3>Convert ${files.length} image${files.length > 1 ? 's' : ''}</h3>
      <div class="MediaConvertGrid Pad50">
        <label class="MediaConvertField">
          <span>Format</span>
          <select class="ImageConvertFormat">
            <option value="jpg">JPG</option>
            <option value="png">PNG</option>
            <option value="webp" selected>WEBP</option>
            ${OutputOptions('Other formats', (state.mediaformats.outputs || {}).images)}
          </select>
        </label>
        <label class="MediaConvertField">
          <span>Resolution</span>
          <select class="ImageConvertResolution">
            <option value="original" selected>Original</option>
            <option value="3840">3840px</option>
            <option value="2560">2560px</option>
            <option value="1920">1920px</option>
            <option value="1280">1280px</option>
            <option value="800">800px</option>
          </select>
        </label>
        <label class="MediaConvertField ImageConvertQualityRow">
          <span>Quality</span>
          <select class="ImageConvertQuality">
            <option value="95">95 (Best)</option>
            <option value="85" selected>85 (High)</option>
            <option value="75">75 (Medium)</option>
            <option value="60">60 (Small)</option>
          </select>
        </label>
      </div>
      <div class="ButtonBar">
        <a class="Color3 ImageConvertButton Pad50">Convert</a>
        <button type="button" data-action="popup.close">${T('Back')}</button>
      </div>
    </div>`,
  );

  AddHandler(
    '.ImageConvertFormat',
    'change',
    function(e)
    {
      let row = E('.ImageConvertQualityRow');
      if (row)
      {
        row.style.display = (e.target.value == 'png') ? 'none' : '';
      }
    }
  );

  AddHandler(
    '.ImageConvertButton',
    'click',
    async function()
    {
      let format      = E('.ImageConvertFormat').value;
      let resolution  = E('.ImageConvertResolution').value;
      let quality     = E('.ImageConvertQuality').value;

      CloseThisPopup('.ImageConvertButton');
      await RunConvertImageStream(files, format, resolution, quality);
    }
  );
}

// ====================================================================
// The audio conversion dialog: format and bitrate.
//
// One of the three branches `ConvertFile` used to hold inline. Each
// is a dialog and its two listeners; keeping all three in one body
// is what made that function two hundred and fifty lines of markup
// with the actual routing — which selected file is which kind — lost
// at the top of it.
function PromptAudioConvert(files)
{
  Popup(
    `<div class="Pad50 Raised" style="border: 0.1em outset #aaa;">
      <h3>Convert ${files.length} audio file${files.length > 1 ? 's' : ''}</h3>
      <div class="MediaConvertGrid Pad50">
        <label class="MediaConvertField">
          <span>Format</span>
          <select class="AudioConvertFormat">
            <option value="mp3">MP3</option>
            <option value="aac">M4A (AAC)</option>
            <option value="opus" selected>Opus</option>
            ${OutputOptions('Other formats', (state.mediaformats.outputs || {}).audios)}
          </select>
        </label>
        <label class="MediaConvertField">
          <span>Quality</span>
          <select class="AudioConvertBitrate">
            <option value="320k">320k (Best)</option>
            <option value="256k">256k (High)</option>
            <option value="192k" selected>192k (Good)</option>
            <option value="128k">128k (Medium)</option>
            <option value="96k">96k (Small)</option>
            <option value="64k">64k (Tiny)</option>
          </select>
        </label>
      </div>
      <div class="ButtonBar">
        <a class="Color3 AudioConvertButton Pad50">Convert</a>
        <button type="button" data-action="popup.close">${T('Back')}</button>
      </div>
    </div>`,
  );

  AddHandler(
    '.AudioConvertButton',
    'click',
    async function()
    {
      let format  = E('.AudioConvertFormat').value;
      let bitrate = E('.AudioConvertBitrate').value;

      CloseThisPopup('.AudioConvertButton');
      // Audio output has no resolution; quality carries the bitrate.
      await RunTranscodeStream(files, format, '', bitrate);
    }
  );
}

// ====================================================================
// The video conversion dialog: container, resolution and quality,
// plus the per-file progress the transcode stream drives.
//
// One of the three branches `ConvertFile` used to hold inline. Each
// is a dialog and its two listeners; keeping all three in one body
// is what made that function two hundred and fifty lines of markup
// with the actual routing — which selected file is which kind — lost
// at the top of it.
function PromptVideoConvert(files)
{
  Popup(
    `<div class="Pad50 Raised" style="border: 0.1em outset #aaa;">
      <h3>Convert ${files.length} video file${files.length > 1 ? 's' : ''}</h3>
      <p>Embedded subtitle tracks and any matching .srt / .ass sidecar files are carried into the converted file.</p>
      <p>Please note that subtitles do not display inside browsers. You must copy the URL and paste it into a player such as VLC in order to view subtitles.</p>
      <div class="MediaConvertGrid Pad50">
        <label class="MediaConvertField">
          <span>Format</span>
          <select class="VideoConvertFormat">
            <optgroup label="Video">
              <option value="h264" selected>H.264 (MP4)</option>
              <option value="hevc">HEVC (MP4)</option>
              <option value="hevcmkv">HEVC (MKV)</option>
            </optgroup>
            ${OutputOptions('Other video formats', (state.mediaformats.outputs || {}).videos)}
            <optgroup label="Extract audio">
              <option value="mp3">MP3</option>
              <option value="aac">M4A (AAC)</option>
              <option value="opus">Opus</option>
            </optgroup>
            ${OutputOptions('Extract audio: other formats', (state.mediaformats.outputs || {}).audios)}
          </select>
        </label>
        <label class="MediaConvertField VideoResolutionRow">
          <span>Resolution</span>
          <select class="VideoConvertResolution">
            <option value="original">Original</option>
            <option value="1080">1080p</option>
            <option value="720" selected>720p</option>
            <option value="480">480p</option>
            <option value="360">360p</option>
          </select>
        </label>
        <label class="MediaConvertField VideoQualityRow">
          <span>Quality</span>
          <select class="VideoConvertQuality">
            <option value="18">Best (largest)</option>
            <option value="23" selected>High</option>
            <option value="28">Medium</option>
            <option value="33">Small</option>
          </select>
        </label>
        <label class="MediaConvertField VideoBitrateRow" style="display: none;">
          <span>Quality</span>
          <select class="VideoConvertBitrate">
            <option value="320k">320k (Best)</option>
            <option value="256k">256k (High)</option>
            <option value="192k" selected>192k (Good)</option>
            <option value="128k">128k (Medium)</option>
            <option value="96k">96k (Small)</option>
            <option value="64k">64k (Tiny)</option>
          </select>
        </label>
      </div>
      <div class="ButtonBar">
        <a class="Color3 VideoConvertButton Pad50">Convert</a>
        <button type="button" data-action="popup.close">${T('Back')}</button>
      </div>
    </div>`,
  );

  // Audio-only formats have no resolution and use a bitrate quality
  // selector, so swap which rows are visible when the format changes.
  AddHandler(
    '.VideoConvertFormat',
    'change',
    function(e)
    {
      let isaudio = IsAudioTarget(e.target.value);

      E('.VideoResolutionRow').style.display = isaudio ? 'none' : '';
      E('.VideoQualityRow').style.display    =
        isaudio || IsDiscoveredVideoTarget(e.target.value) ? 'none' : '';
      E('.VideoBitrateRow').style.display    = isaudio ? '' : 'none';
    }
  );

  AddHandler(
    '.VideoConvertButton',
    'click',
    async function()
    {
      let format = E('.VideoConvertFormat').value;
      let isaudio = IsAudioTarget(format);

      let resolution;
      let quality;

      if (isaudio)
      {
        // Extract audio: no resolution, quality carries the bitrate.
        resolution = '';
        quality    = E('.VideoConvertBitrate').value;
      }
      else
      {
        resolution = E('.VideoConvertResolution').value;
        quality    = E('.VideoConvertQuality').value;
      }

      CloseThisPopup('.VideoConvertButton');
      await RunTranscodeStream(files, format, resolution, quality);
    }
  );
}

// ====================================================================
export async function RunTranscodeStream(files, format, resolution, quality)
{
  // Resolution is empty for audio output; keep the label compact.
  let label = resolution ? `${format} ${resolution}` : format;

  // The server drops empty entries from the list, and the `f` lines
  // index into what it kept — so drop them here too or every checklist
  // row after an empty one would be the wrong file.
  files = files.filter(Boolean);

  let task = OpenStreamingTask(
    `Converting to ${label}`,
    '#0a3d0a',
    { refreshOnClose: true, files: files.map(FileDisplayName), progress: true }
  );

  async function run()
  {
    let anyerror = false;
    let track = MakeTranscodeProgressTracker(task);

    let exitcode = await StreamAPI(
      '/_fileapi/transcode',
      {
        // Runs detached: locking the phone screen, switching apps or
        // walking out of Wi-Fi range no longer throws the work away.
        // The response is the same NDJSON stream; it just outlives this
        // connection, and Cancel now asks the server to stop the job
        // rather than merely hanging up on it.
        background:   1,

        // The WHOLE selection in ONE request, so the queue belongs to
        // the job rather than to this page. It used to be a loop here
        // issuing a request per file, which meant minimizing a ten-file
        // conversion and then opening a folder left file one running and
        // silently abandoned the other nine — the loop that would have
        // asked for them had gone with the page.
        filepaths:   files,
        format:      format,
        resolution:  resolution,
        quality:     quality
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
      anyerror ? '⚠️ Finished with errors' : '✅✅✅ All files transcoded'
    );

    if (anyerror)
    {
      OfferRetry(task, run);
    }
  }

  await run();
}

// ====================================================================
export async function RunConvertImageStream(files, format, resolution, quality)
{
  // See RunTranscodeStream: the `f` line indices count the entries the
  // server kept, and it keeps no empty ones.
  files = files.filter(Boolean);

  let task = OpenStreamingTask(
    `Converting to ${format} ${resolution}`,
    '#0a3d0a',
    { refreshOnClose: true, files: files.map(FileDisplayName) }
  );

  async function run()
  {
    let anyerror = false;

    let exitcode = await StreamAPI(
      '/_fileapi/convertimage',
      {
        // Runs detached: locking the phone screen, switching apps or
        // walking out of Wi-Fi range no longer throws the work away.
        // The response is the same NDJSON stream; it just outlives this
        // connection, and Cancel now asks the server to stop the job
        // rather than merely hanging up on it.
        background:   1,

        // One request for the whole selection — the queue belongs to the
        // job, not to this page. See RunTranscodeStream.
        filepaths:   files,
        format:      format,
        resolution:  resolution,
        quality:     quality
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
            // The server's own per-file line is the announcement; ours
            // duplicated it one line above.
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
            task.error(`magick exited with code ${code} for ${path}`);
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
      anyerror ? '⚠️ Finished with errors' : '✅✅✅ All images converted'
    );

    if (anyerror)
    {
      OfferRetry(task, run);
    }
  }

  await run();
}
