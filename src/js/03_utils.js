
// ====================================================================
export function IsString(v)
{
  return (typeof v == 'string' || v instanceof String);
}

// ====================================================================
export function IsNum(v)
{
  return typeof v == 'number';
}

// ====================================================================
export function IsArray(v)
{
  return (v instanceof Array)
  || (Object.prototype.toString.apply(v) === '[object Array]');
};

// ====================================================================
export function IsEmpty(v)
{
  if (!v || typeof v === 'undefined')
  {
    return true;
  }

  if (Array.isArray(v))
  {
    if (v.length == 0)
    {
      return true;
    }
  } else
  {
    for (let k in v)
    {
      if (v.hasOwnProperty(k))
      {
        return false;
      }
    }
    return true;
  }

  return false;
}

// ====================================================================
// One Collator per `ignorecase` setting, built once and reused. Every
// file-list sort goes through this, and a fresh Intl.Collator per
// comparison measured 613ms/31ms (Node/browser) sorting 20 000 names
// versus 24ms/3.6ms cached — collator construction, not comparison, was
// the cost. Semantics are unchanged: `numeric: true` so 'file2' sorts
// before 'file10', and `ignorecase` still maps to sensitivity
// 'base'/'variant'.
export var gStrCmpCollators = {};

export function StrCmpCollator(ignorecase)
{
  let key = ignorecase ? 'base' : 'variant';
  let collator = gStrCmpCollators[key];

  if (!collator)
  {
    collator = gStrCmpCollators[key] = new Intl.Collator(undefined,
      { numeric: true, sensitivity: key });
  }

  return collator;
}

// ====================================================================
export function StrCmp(a, b, ignorecase = 0)
{
  return StrCmpCollator(ignorecase).compare(a, b);
}

// ====================================================================
// Menu rows are HTML strings — `<a data-action="menu.search">🔎 Search
// <span class="FloatRight">t</span></a>` — and every menu sorts them by
// their VISIBLE label at render time, so a new entry can be written
// anywhere in a menu's source list and still land in the right place.
//
// The label is not the row's text: rows carry a leading emoji, a
// trailing hotkey hint in a FloatRight span, and sometimes a '✅' state
// marker. Comparing the rendered text would order the menu by emoji
// codepoint — all emoji first, then digits, then letters — so the key
// keeps only the words. `\p{L}` and not `[A-Za-z]` because the labels
// are translated: '简体中文' and 'Español' start with a letter too, and
// stripping them would sort whole languages under 'undefined'.
const MENU_HINT_RE = /<span class="FloatRight"[^>]*>[\s\S]*?<\/span>/g;
const MENU_TAG_RE  = /<[^>]*>/g;
const MENU_EDGE_RE = /^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu;

export function MenuRowLabel(row)
{
  return String(row)
    .replace(MENU_HINT_RE, '')
    .replace(MENU_TAG_RE, '')
    .replace(/\s+/g, ' ')
    .replace(MENU_EDGE_RE, '');
}

// ====================================================================
// Sorts rows by MenuRowLabel in the runtime locale. `numeric` (inherited
// from StrCmpCollator) so 'Photo 2' precedes 'Photo 10', and
// case-insensitive so a row that starts with a lowercase word is not
// exiled to the end.
export function SortMenuRows(rows)
{
  return rows
    .map(row => [MenuRowLabel(row), row])
    .sort((a, b) => StrCmp(a[0], b[0], 1))
    .map(pair => pair[1]);
}

// ====================================================================
// The file menu's palette: a filter box, the actions this browser ran
// last, and every remaining action alphabetically as ONE list.
//
// The split lives here rather than in the menu because this is the part
// with an invariant. An action must appear exactly once — the recent
// block is a shortcut, not a second copy — and a remembered id that no
// longer exists (a feature the server turned off, an action renamed)
// must drop out silently rather than leave a hole.
export const MENU_RECENT_MAX = 5;

// Moves `action` to the front of `list`, dropping duplicates and keeping
// at most `max` entries. Returns a new array; never mutates the input.
export function RememberMenuAction(list, action, max)
{
  let keep = Number.isFinite(max) ? max : MENU_RECENT_MAX;
  let out  = [action];

  for (let name of (Array.isArray(list) ? list : []))
  {
    if (name !== action && out.indexOf(name) === -1)
    {
      out.push(name);
    }
  }

  return out.slice(0, keep);
}

// Entries are `{ action, html }`; the sort key is the row's visible
// label, so the emoji prefix and the FloatRight hotkey hint never take
// part in the comparison.
export function SortMenuEntries(entries)
{
  return entries
    .map(entry => [MenuRowLabel(entry.html), entry])
    .sort((a, b) => StrCmp(a[0], b[0], 1))
    .map(pair => pair[1]);
}

// `{ recent, rest }` — `recent` in the order the actions were used,
// `rest` alphabetical and never containing anything from `recent`.
export function SplitRecentMenu(entries, recentActions, max)
{
  let keep   = Number.isFinite(max) ? max : MENU_RECENT_MAX;
  let byname = new Map();

  for (let entry of entries)
  {
    byname.set(entry.action, entry);
  }

  let recent = [];

  for (let name of (Array.isArray(recentActions) ? recentActions : []))
  {
    let entry = byname.get(name);

    if (entry && recent.indexOf(entry) === -1)
    {
      recent.push(entry);

      if (recent.length >= keep)
      {
        break;
      }
    }
  }

  return {
    recent: recent,
    rest:   SortMenuEntries(entries.filter(entry => recent.indexOf(entry) === -1))
  };
}

// ====================================================================
export function Keys(obj)
{
  let keys = [];
  
  for (let k in obj)
  {
    if (obj.hasOwnProperty(k))
    {
      keys.push(k);
    }
  }
  
  return keys;
}

// ====================================================================
Object.defineProperty(String.prototype, 'has', {
  value: function(value)
  {
    return this.indexOf(value) != -1;
  },
  enumerable: false,
  writable: true,
  configurable: true
});

// ====================================================================
Object.defineProperty(Array.prototype, 'remove', {
  value: function()
  {
    let what, a = arguments, L = a.length, ax;

    while (L && this.length)
    {
      what = a[--L];

      while ((ax = this.indexOf(what)) !== -1)
      {
        this.splice(ax, 1);
      }
    }
    return this;
  },
  enumerable: false,
  writable: true,
  configurable: true
});

// WeakMap used by Array.prototype.has to cache Sets for O(1) lookups.
// Each array builds its Set once on first .has() call. Mutating methods
// (extend, remove) delete the entry so the cache is rebuilt as needed.
const _arrayHasCache = new WeakMap();

// ====================================================================
Object.defineProperty(Array.prototype, 'has', {
  value: function(value)
  {
    let s = _arrayHasCache.get(this);
    if (!s) {
      s = new Set(this);
      _arrayHasCache.set(this, s);
    }
    return s.has(value);
  },
  enumerable: false,
  writable: true,
  configurable: true
});

// ====================================================================
Object.defineProperty(Array.prototype, 'extend', {
  value: function (a)
  {
    _arrayHasCache.delete(this);
    for (let i = 0, l = a.length; i < l; i++)
    {
      this.push(a[i]);
    }

    return this;
  },
  enumerable: false,
  writable: true,
  configurable: true
});

// ====================================================================
export function GetExtension(filename)
{
  let tokens  = filename.split('.');

  return tokens[tokens.length - 1];
}

// ====================================================================
// Wildcard match for an entry name, as the "Select by Pattern" menu
// entry means it: `*` stands for any run of characters, `?` for exactly
// one, everything else is literal, and case does not matter (the
// instant-search name filter is case-insensitive too).
//
// A pattern with no wildcard in it at all is a SUBSTRING test rather
// than an exact name — typing `100` should select `photo100.png` the
// way a search box would, not nothing.
//
// Anchored otherwise: `*100*png` has to match the WHOLE name, so it
// does not also select `100.png.bak`.
export function WildcardMatches(pattern, name)
{
  let p = String(pattern === null || pattern === undefined ? '' : pattern).trim();
  let n = String(name === null || name === undefined ? '' : name);

  if (!p)
  {
    return false;
  }

  if (p.indexOf('*') == -1 && p.indexOf('?') == -1)
  {
    return n.toLowerCase().includes(p.toLowerCase());
  }

  let source = '^' + p.replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.') + '$';

  return new RegExp(source, 'i').test(n);
}

// ====================================================================
// A predicate over an entry name for the pattern the user typed.
//
// `isregex` picks the reading: wildcards (WildcardMatches above), or a
// JavaScript regular expression tested ANYWHERE in the name — so `^`
// and `$` are how you anchor, and a bare `100` behaves the same in both
// modes. Case-insensitive either way, matching the instant-search
// filter.
//
// An invalid regex THROWS instead of returning a predicate that matches
// nothing: the caller has to be able to tell "bad pattern" from "no
// files match", or a typo reports itself as an empty folder.
export function NamePatternMatcher(pattern, isregex)
{
  let p = String(pattern === null || pattern === undefined ? '' : pattern).trim();

  if (!isregex)
  {
    return function(name) { return WildcardMatches(p, name); };
  }

  let re = new RegExp(p, 'i');

  return function(name)
  {
    return re.test(String(name === null || name === undefined ? '' : name));
  };
}

// ====================================================================
function I(id)
{
  return document.getElementById(id);
}

// ====================================================================
export function Q(selector)
{
  if (IsString(selector))
  {
    if (selector[0] == '#')
      return [ I(selector.slice(1)) ];
    
    return document.querySelectorAll(selector);
  }
  
  if (IsArray(selector) || selector instanceof NodeList)
  {
    return selector;
  }
  
  if (selector)
  {
    return [selector];
  }
  
  return [];
}

// ====================================================================
export function E(selector)
{
  return IsString(selector) 
    ? document.querySelector(selector)
    : selector;
}

// ====================================================================
export function Bound(value, min, max, defaultvalue = 0)
{
  if (typeof value != 'number')
  {
    value  = parseFloat(value);
  }

  if (isNaN(value))
  {
    value  = defaultvalue;
  }
  
  if (value < min)
  {
    value  = min;
  }

  if (value > max)
  {
    value  = max;
  }

  return value;
}

// ====================================================================
export function RandInt(min, max)
{
  return Math.round(Math.random() * (max - min)) + min;
}

// ====================================================================
export function Merge()
{
  let newobj  =  {};

  for (let obj of arguments)
  {
    for (let k in obj)
    {
      newobj[k]  =  obj[k];
    }
  }

  return newobj;
}

// ====================================================================
// Debounce — returns a wrapped version of fn that waits until ms have
// elapsed since the last call before actually invoking fn. Each new
// call resets the timer. The wrapped function exposes a .cancel()
// method so callers can drop a pending invocation (e.g. when the
// input is cleared and we want to act immediately instead).
// --------------------------------------------------------------------
export function Debounce(fn, ms)
{
  let timerid = 0;

  let wrapped = (...args) =>
  {
    if (timerid)
    {
      clearTimeout(timerid);
    }

    timerid = setTimeout(
      () =>
      {
        timerid = 0;
        fn(...args);
      },
      ms
    );
  };

  wrapped.cancel = () =>
  {
    if (timerid)
    {
      clearTimeout(timerid);
      timerid = 0;
    }
  };

  return wrapped;
}

// ====================================================================
export function CopyValues(copyfrom, copyto)
{
  for (let k in copyfrom)
  {
    if (!k)
    {
      continue;
    }
    
    copyto[k]   = copyfrom[k];
  }
}

// ====================================================================
export function SplitDirPath(dirpath)
{
  let parts = dirpath.split('/');
  
  let dirname = parts.splice(0, parts.length - 1).join('/');
  
  if (dirname == '' && dirpath[0] == '/')
  {
    dirname = '/';
  }
  
  return [dirname, parts[parts.length - 1]];
}

// ====================================================================
// Last path component of a file path, for compact display (task
// checklists, toasts). Falls back to the whole path if it has no
// separators or ends in one.
export function FileDisplayName(filepath)
{
  return SplitDirPath(filepath)[1] || filepath;
}

// ====================================================================
export function SplitFileName(filename)
{
  let dot = filename.lastIndexOf('.');

  if (dot < 0)
  {
    return [filename, ''];
  }

  return [filename.slice(0, dot), filename.slice(dot + 1)];
}

// ====================================================================
export function time()
{
  return Date.now() / 1000;
}
  
// ====================================================================
export function UTCToLocal(isostring)
{
  if (typeof isostring == 'object')
  {
    isostring = MakeDateReadable(isostring)
  }
  
  if (typeof isostring == 'number')
  {
    let d = isNaN(isostring) ? new Date(0) : new Date(parseInt(isostring) * 1000);
    isostring = d.toISOString();
  }
  
  if (!isostring)
  {
    let d = new Date();
    d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
    return MakeDateReadable(d);
  }

  isostring  =  isostring.replace(' ', 'T');

  let d  =  new Date();
  let e  =  new Date(isostring);

  if (isNaN(e.getTime()))
  {
    throw new Error('Invalid date: ' + isostring);
  }

  e.setMinutes(e.getMinutes() - d.getTimezoneOffset());
  return MakeDateReadable(e);
}

// ====================================================================
function MakeDateReadable(timestring)
{
  if (!timestring)
  {
    timestring  = new Date().toISOString();
  }
  
  if (typeof timestring == 'number')
  {
    timestring  = new Date(timestring).toISOString();
  }
  
  if (!IsString(timestring))
  {
    timestring  = timestring.toISOString();
  }
  
  return timestring.slice(0, 19).replace('T', ' ');
}

// ====================================================================
// Human-readable byte size for the Disk Usage view. Unlike
// FormatTableSize (short B/K/M/G for the narrow dual-pane column),
// this uses full KB/MB/GB/TB suffixes suited to a wide bar chart.
export function HumanBytes(n)
{
  n = Number(n) || 0;

  if (n < 1024)                  return n + ' B';
  if (n < 1024 * 1024)           return (n / 1024).toFixed(1) + ' KB';
  if (n < 1024 * 1024 * 1024)    return (n / 1024 / 1024).toFixed(1) + ' MB';
  if (n < 1024 * 1024 * 1024 * 1024)
                                 return (n / 1024 / 1024 / 1024).toFixed(2) + ' GB';
  return (n / 1024 / 1024 / 1024 / 1024).toFixed(2) + ' TB';
}

// ====================================================================
// Formats a remaining-seconds estimate as a compact clock: "~9s",
// "~1:23" (m:ss), or "~1:02:03" (h:mm:ss). The leading ~ signals that
// it is an estimate rather than a countdown.
//
// Lives here rather than beside either caller because both the
// streaming overlay (11_peers.js) and the uploader (13_hotkeys_upload.js)
// render one, and two formatters would be two ways to write the same
// duration.
export function ETAText(secs)
{
  secs = Math.round(secs);

  if (secs < 60)
  {
    return '~' + secs + 's';
  }

  let h   = Math.floor(secs / 3600);
  let m   = Math.floor((secs % 3600) / 60);
  let s   = secs % 60;
  let pad = function(n) { return n < 10 ? '0' + n : '' + n; };

  if (h > 0)
  {
    return '~' + h + ':' + pad(m) + ':' + pad(s);
  }

  return '~' + m + ':' + pad(s);
}

// ====================================================================
export function TimeDiffString(timestamp)
{
  let diff  = timestamp - time();
  let s     = '';
  
  if (diff < 0)
  {
    diff  = -diff;
    
    if (diff < 60)
    {
      diff  = Math.round(diff);
      s     = diff + ' seconds ago';
    } else if (diff < 3600)
    {
      diff  = Math.round(diff / 60);
      s     = diff + ' minutes ago';
    } else if (diff < 86400)
    {
      diff  = Math.round(diff / 3600);
      s     = diff + ' hours ago';
    } else if (diff < 31536000)
    {
      diff  = Math.round(diff / 86400);
      s     = diff + ' days ago';
    } else
    {
      diff  = (diff / 31536000).toFixed(2);
      s     = diff + ' years ago';
    }
  } else
  {  
    if (diff < 60)
    {
      diff  = Math.round(diff);
      s     = diff + ' seconds from now';
    } else if (diff < 3600)
    {
      diff  = Math.round(diff / 60);
      s     = diff + ' minutes from now';
    } else if (diff < 86400)
    {
      diff  = Math.round(diff / 3600);
      s     = diff + ' hours from now';
    } else if (diff < 31536000)
    {
      diff  = Math.round(diff / 86400);
      s     = diff + ' days from now';
    } else
    {
      diff  = (diff / 31536000).toFixed(2);
      s     = diff + ' years from now';
    }
  }
  
  if (diff == 1)
  {
    s = s.replace('s ', ' ');
  }
  
  return s;
}


// ====================================================================
// True when the user has asked their OS to reduce motion.
//
// The CSS block in index.css covers everything driven by a stylesheet.
// This exists for the handful of places JavaScript decides the motion
// itself — `scrollIntoView({behavior})` overrides CSS `scroll-behavior`
// outright, so a smooth scroll spelled in JS is invisible to the media
// query and has to ask.
//
// Read per call rather than cached: the preference can change while the
// page is open (macOS "Reduce motion" is a live toggle), and this is
// never on a hot path.
export function PrefersReducedMotion()
{
  return !!(window.matchMedia
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
}

// ====================================================================
// Where to open a semantic hit: a media-fragment suffix, or ''.
// `kind` is what the viewer is showing (video/audio/pdf). Pure.
export function SemanticFragment(hit, kind)
{
  if (!hit || hit.loc === null || hit.loc === undefined) { return ''; }

  let n = Math.floor(Number(hit.loc));

  if (!isFinite(n) || n < 0) { return ''; }

  if ((hit.segment === 'frame' || hit.segment === 'audio') && (kind === 'video' || kind === 'audio'))
  {
    return '#t=' + n;
  }

  if ((hit.segment === 'page' || hit.segment === 'pageimage') && kind === 'pdf' && hit.kind === 'pdf')
  {
    return '#page=' + n;
  }

  return '';
}
