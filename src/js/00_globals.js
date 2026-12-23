import { AUDIOS, IMAGES, VIDEOS } from './generated/formats.js';
import { state } from './state.js';


export var nearbyservers   = {};

// --------------------------------------------------------------------
// Selection model for the active pane.
//
// Selection used to live purely in DOM class names: a row carried
// `.Selected`, and SelectAll, the selection counter, the drag payload
// and — critically — GetSelectedFilePaths all read it back out of the
// document. That made selection and row virtualization mutually
// exclusive: any windowed repaint drops the off-screen rows, so the
// selection silently shrank to whatever happened to be on screen, and
// "select all → delete" would have deleted a subset with no indication.
// It also meant an ordinary re-sort threw the selection away.
//
// The set below is the single source of truth. The DOM is a projection
// of it: BuildFileListHTML stamps `.Selected` on the rows it emits, so a
// row scrolling back into view comes back already selected.
//
// Keys are the entry's *displayed* name — `filename` with any leading
// '/' stripped, i.e. exactly what lands in `.FileName` and in the row's
// `data-name`. Keying on the displayed form matters for search results,
// whose entries carry a full '/sub/dir/file' path that the renderer
// strips before display and that GetSelectedFilePaths re-joins to the
// base directory.
//
// Only the ACTIVE pane has a selection. SwapPanes has always cleared the
// other side (it used to strip the classes; it now clears this set), and
// clicking a row in the inactive pane activates that pane first.
export var gSelection = new Set();



// --------------------------------------------------------------------
// Modal stack for global ESC handling and focus management.
// Each entry: { element: HTMLElement, onClose: function | null }
// Transient popups (Toast / closeonmouseout menus) intentionally do
// not register here so ESC doesn't dismiss them.
// --------------------------------------------------------------------
export var gModalStack = [];

// --------------------------------------------------------------------
// IMAGES, AUDIOS and VIDEOS are deliberately NOT declared here.
//
// scripts/build-js.mjs generates them from the tables in
// src/util/formats.shiba, so the server and the client cannot disagree
// about which extensions are media. Edit the tables there.
// --------------------------------------------------------------------

// Extensions this server's magick/ffmpeg read beyond those tables
// (src/media/discover.shiba), appended before anything calls `.has`.
// Classification only: Convert and Combine skip them.
export const DISCOVERED_MEDIA = new Set();

for (let [list, found] of [
  [IMAGES, state.mediaformats.images],
  [AUDIOS, state.mediaformats.audios],
  [VIDEOS, state.mediaformats.videos],
])
{
  for (let ext of found || [])
  {
    list.push(ext);
    DISCOVERED_MEDIA.add(ext);
  }
}

/// File extensions for document files
export const DOCUMENTS = [
  "doc",
  "docx",
  "odt",
  "rtf",
  "pub",
  "wpd",
  "qxd",
  "cdl",
  "eml",
  "xml"
];

/// File extensions for book files
export const BOOKS = [
  "chm",
  "pdf",
  "epub",
  "mobi",
  "cbr",
  "cbz",
  "cb7",
  "cbt",
  "cba",
  "ibooks",
  "kf8",
  "pdg",
  "azw",
  "prc"
];



/// File extensions for archive files
export const ARCHIVES = [
  "zip",
  "gz",
  "bz2",
  "rar",
  "tar",
  "lz",
  "lzma",
  "lzo",
  "rz",
  "sfark",
  "xz",
  "z",
  "7z",
  "s7z",
  "ace",
  "cab",
  "pak",
  "rk",
  "sfx",
  "sit",
  "sitx",
  "qbb",
  "jar",
  "pst",
  "hqx",
  "sea"
];

/// File extensions for executable files
export const EXECUTABLES = [
  "exe",
  "msi",
  "bat",
  "cmd",
  "apk",
  "dmg",
  "pkg"
];

/// File extensions for spreadsheet files
export const SPREADSHEETS  = [
  "xls",
  "xlsx",
  "ods",
  "qbw",
  "wps",
  "csv"
];

/// File extensions for presentation files
export const PRESENTATIONS = [
  "ppt",
  "pptx",
  "odp"
];

/// File extensions for text files
export const TEXTFILES = [
  "txt",
  "ini",
  "cfg",
  "log",
  "conf",
  "env",
  "editorconfig",
  "gitignore",
  "gitattributes",
  "npmrc",
  "babelrc",
  "prettierrc",
  "lock"
];

/// File extensions for webpage files
export const WEBPAGES  = [
  "htm",
  "html",
  "mhtml"
];

/// File extensions for sour cecode files
export const SOURCECODE = [
  "asm",
  "as",
  "asp",
  "aspx",
  "astro",
  "c",
  "cjs",
  "clj",
  "cljs",
  "cmake",
  "cpp",
  "cs",
  "css",
  "dart",
  "dockerfile",
  "elm",
  "erl",
  "ex",
  "exs",
  "f",
  "f90",
  "go",
  "gradle",
  "graphml",
  "graphql",
  "groovy",
  "h",
  "hcl",
  "hpp",
  "hs",
  "inc",
  "java",
  "jl",
  "js",
  "json",
  "jsp",
  "jsx",
  "kt",
  "ktm",
  "lua",
  "m",
  "md",
  "mjs",
  "mk",
  "nasm",
  "nim",
  "pas",
  "php",
  "pl",
  "properties",
  "proto",
  "ps1",
  "purs",
  "py",
  "r",
  "sql",
  "rb",
  "rc",
  "rs",
  "scala",
  "sh",
  "sol",
  "svelte",
  "swift",
  "tf",
  "toml",
  "ts",
  "tsx",
  "vb",
  "vbs",
  "vbscript",
  "vue",
  "yaml",
  "yml",
  "zig"
];

// ********************************************************************
var FILE_CLASSES  = {
  'images':         IMAGES,
  'documents':      DOCUMENTS,
  'books':          BOOKS,
  'audios':         AUDIOS,
  'videos':         VIDEOS,
  'archives':       ARCHIVES,
  'executables':    EXECUTABLES,
  'spreadsheets':   SPREADSHEETS,
  'presentations':  PRESENTATIONS,
  'textfiles':      TEXTFILES,
  'webpages':       WEBPAGES,
  'sourcecode':     SOURCECODE  
};

export var alreadydeleted  = [];
// The app's mount point behind a proxy: '' at the origin root, '/files'
// under `basepath` (bootstrap island). Every root-relative URL the page
// builds goes through AppURL; StripURLBase turns a URL back into a path.
export var gURLBase        = typeof state.urlbase === 'string' ? state.urlbase : '';

export function AppURL(path)
{
  return gURLBase + path;
}

export function StripURLBase(pathname)
{
  if (gURLBase && (pathname === gURLBase || pathname.startsWith(gURLBase + '/')))
  {
    return pathname.slice(gURLBase.length) || '/';
  }
  return pathname;
}

// One spelling of a directory path: runs of '/' collapsed to one, and no
// trailing slash — so the root is '/' and nothing else ends in one.
//
// Nearly every path-building site in the frontend appends '/name' to a
// base directory, and most of them guard against a base that already
// ends in a slash. Those guards are the symptom. `currentpath` is seeded
// from `window.location.pathname`, which carries a trailing slash
// whenever the page was opened at `/folder/` — the server serves that
// path verbatim rather than redirecting it away — so the base could end
// in one, and every site that forgot to guard produced '//'.
//
// Normalizing where the value ENTERS (here and the two Load*Pane
// functions) is what lets the sites stop thinking about it. The guards
// that remain are harmless; the ones that were missing are no longer
// reachable.
export function NormalizeDirPath(path)
{
  if (!path) { return '/'; }

  return path.replace(/\/+/g, '/').replace(/\/+$/, '') || '/';
}

state.currentpath     = NormalizeDirPath(decodeURIComponent(StripURLBase(window.location.pathname)));



// ====================================================================
// Background long-running tasks.
//
// Each call to OpenStreamingTask() pushes a task descriptor here. The
// Minimize button on the streaming overlay detaches the wrapper from
// the DOM and leaves the task running in the background; the user can
// reopen it later from the ⚙ Tasks panel. Finished tasks remain in the
// list (with their final status) until the user explicitly dismisses
// them. The wrapper is detached on minimize (rather than just hidden)
// because ExitFullScreen() removes the TOPMOST .FullScreen — a
// hidden-but-attached streaming overlay would be the last one in
// document order and would be clobbered when the slideshow or another
// overlay is dismissed.
export var gBackgroundTasks = [];


// ====================================================================

// ====================================================================
// Per-item failures from the most recent StreamAPI() call.
//
// Each entry is `{path, code, retryable}`, where `path` is the item
// exactly as this client named it and `code` is a stable slug from
// src/util/error.shiba. StreamAPI clears this at the start
// of every stream, so a caller can read it immediately after awaiting.
//
// This exists because a batch that failed on 3 of 10 000 files used to
// report exit code 1 plus three prose sentences — the UI could not tell
// which items failed, could not reselect them, and could not offer to
// retry. `code` also distinguishes the retryable failures (an I/O error)
// from the ones that will fail again identically (permission denied, a
// disabled feature, a destination that already exists).
export var gLastBatchFailures = [];

// Cached folder tag records, keyed by entry name, for the folder the tag
// filter (lazy/12o_phototags.js) was built against. Declared here because
// the slideshow resets it, and that module is in index.js.
state.gFolderTags = { folder: null, photos: {} };
