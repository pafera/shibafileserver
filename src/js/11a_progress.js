import { T } from './00b_i18n.js';
import { ETAText, HumanBytes } from './03_utils.js';
import { HTMLToDOM } from './04_dom.js';

// ====================================================================
// How far a long operation is: the bar and the line of figures under it.
//
// The server sends a progress event at most five times a second
// (src/fsops/progress.shiba), and none for an operation that is over
// before the first is due. `ProgressPanel` is what every screen that waits
// for one shows it with: the streaming overlay, Disk Usage, the Recycle
// Bin, Duplicates and the whole-tree popups.
// ====================================================================

// Minimum wall-clock gap between two ETA samples. The bar and the
// percentage still repaint on every update; only the sliding window the
// remaining-time estimate is derived from is throttled.
//
// The estimate is (100 - p) / rate, and rate comes from how far apart in
// TIME two samples are — so it is only meaningful when the samples are
// spaced by the work, not by the transport. Reattaching to a background
// job replays its retained log at once, which without this would feed
// hundreds of samples spanning milliseconds into that window and report
// "~0s" for a transcode with ten minutes left. ffmpeg emits a couple of
// progress lines a second, so this drops nothing in the live case.
const ETA_SAMPLE_MIN_MS = 400;

//=====================================================================
// Paints a progress entry — a file row or the Total row — to `percent`.
//
// Sets the bar width and the percent text, then derives an ETA from a
// sliding window of the last ten (timestamp, percent) samples:
// remaining = (100 − p) / rate, averaged over the window to smooth the
// per-flush jitter. Blank until two samples span real time with a
// positive rate, and cleared at 100%.
//
// Top-level rather than a closure inside `OpenStreamingTask` for the
// reason `ETAText` (03_utils.js) is: this is arithmetic over an entry
// record, and it does not need the overlay to exist.
export function StreamApplyProgress(entry, percent)
{
  if (!entry || !entry.fill)
  {
    return;
  }

  let p = Math.max(0, Math.min(100, percent));

  entry.fill.style.width = p.toFixed(1) + '%';

  if (entry.pct)
  {
    entry.pct.textContent = Math.round(p) + '%';
  }

  if (!entry.eta)
  {
    return;
  }

  let now      = Date.now();
  let previous = entry.samples[entry.samples.length - 1];

  // Throttled: the bar and the percentage still repaint on every
  // update, and only the window the estimate is derived from is
  // sampled at a floor. Reattaching to a background job replays its
  // retained log at once, which would otherwise feed hundreds of
  // samples spanning milliseconds into that window and report "~0s"
  // for a transcode with ten minutes left.
  if (!previous || now - previous.t >= ETA_SAMPLE_MIN_MS)
  {
    entry.samples.push({ t: now, p: p });

    if (entry.samples.length > 10)
    {
      entry.samples.shift();
    }
  }

  let first = entry.samples[0];
  let last  = entry.samples[entry.samples.length - 1];
  let dp    = last.p - first.p;
  let dt    = last.t - first.t;

  if (p >= 100)
  {
    entry.eta.textContent = '';
  } else if (entry.samples.length >= 2 && dt > 0 && dp > 0)
  {
    let ratePerMs = dp / dt;                 // percent per millisecond
    entry.eta.textContent = ETAText((100 - p) / ratePerMs / 1000);
  }
}

// ====================================================================
// What each phase of the server's Meter is called.
function PhaseName(phase)
{
  switch (phase)
  {
    case 'scan':      return T('Scanning');
    case 'count':     return T('Counting');
    case 'copy':      return T('Copying');
    case 'move':      return T('Moving');
    case 'delete':    return T('Deleting');
    case 'hash':      return T('Reading contents');
    case 'compress':  return T('Compressing');
    case 'pack':      return T('Packing');
    case 'extract':   return T('Extracting');
    default:          return '';
  }
}

// ====================================================================
// One progress event as text. "Name: figure" pairs rather than a
// sentence, so that it reads the same in every language.
export function ProgressText(v)
{
  let n     = function(count) { return Number(count).toLocaleString(); };
  let of    = function(done, total)
  {
    return total === undefined ? n(done) : n(done) + ' / ' + n(total);
  };
  let parts = [];

  if (v.items)
  {
    parts.push(T('Items') + ': ' + of(v.item, v.items));
  }

  if (v.phase === 'scan')
  {
    parts.push(T('Folders scanned') + ': ' + n(v.dirs));
    parts.push(T('Files scanned') + ': ' + n(v.files));

    if (v.totaldirs !== undefined)
    {
      // More can still turn up until the count is over.
      parts.push(T('Folders left') + ': ' + n(Math.max(0, v.totaldirs - v.dirs)) + (v.counting ? '+' : ''));
    }
  }
  else
  {
    if (v.dirs || v.totaldirs)
    {
      parts.push(T('Folders') + ': ' + of(v.dirs, v.totaldirs));
    }

    if (v.files || v.totalfiles)
    {
      parts.push(T('Files') + ': ' + of(v.files, v.totalfiles));
    }

    if (v.totalbytes)
    {
      parts.push(HumanBytes(v.bytes) + ' / ' + HumanBytes(v.totalbytes));
    }
  }

  let phase = PhaseName(v.phase);

  return (phase ? phase + ' — ' : '') + parts.join(' · ');
}

// ====================================================================
// A progress bar with its figures, hidden until the first `update`.
//
// Without a percentage the bar moves without claiming anything: the server
// leaves it out until it knows how much there is.
export function ProgressPanel()
{
  let el = HTMLToDOM(
    `<div class="WorkProgress" hidden>
      <div class="WorkProgressBar" role="progressbar" aria-valuemin="0" aria-valuemax="100">
        <span class="WorkProgressFill"></span>
      </div>
      <div class="WorkProgressLine">
        <span class="WorkProgressText"></span>
        <span class="WorkProgressPct"></span>
        <span class="WorkProgressETA"></span>
      </div>
    </div>`
  ).firstElementChild;

  let bar    = el.querySelector('.WorkProgressBar');
  let text   = el.querySelector('.WorkProgressText');
  let entry  = null;
  let phase  = null;

  function restart()
  {
    entry = {
      fill:    el.querySelector('.WorkProgressFill'),
      pct:     el.querySelector('.WorkProgressPct'),
      eta:     el.querySelector('.WorkProgressETA'),
      samples: [],
      percent: 0,
    };
    entry.pct.textContent = '';
    entry.eta.textContent = '';
  }

  return {
    el: el,

    update(v)
    {
      if (v.phase !== phase)
      {
        phase = v.phase;
        restart();
      }

      let known = typeof v.pct === 'number';
      let label = ProgressText(v);

      el.hidden        = false;
      text.textContent = label;
      bar.setAttribute('aria-valuetext', label);
      bar.classList.toggle('WorkProgressUnknown', !known);

      if (known)
      {
        // A tree can grow under the walk; the bar does not go back for it.
        entry.percent = Math.max(entry.percent, v.pct);
        bar.setAttribute('aria-valuenow', Math.round(entry.percent));
        StreamApplyProgress(entry, entry.percent);
      }
      else
      {
        bar.removeAttribute('aria-valuenow');
        entry.fill.style.width = '';
      }
    },

    hide()
    {
      el.hidden = true;
      phase     = null;
    },
  };
}
