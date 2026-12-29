import { alreadydeleted, AppURL, SOURCECODE, TEXTFILES } from './00_globals.js';
import { RegisterAction, RegisterActions } from './00a_actions.js';
import { PluralWord, T } from './00b_i18n.js';
import { Bound, E, HumanBytes, RandInt, SemanticFragment, SplitFileName } from './03_utils.js';
import { CancelBubble, EncodeEntities, HTMLToDOM } from './04_dom.js';
import { API, NetworkErrorMessage, StreamAPI } from './05_api.js';
import {
  CloseThisPopup, ErrorPopup, ExitFullScreen, InputPopup, Parent, Popup,
} from './06_popup.js';
import {
  CloseWholeTreeProgress, SetWholeTreeProgress, Toast, ToastHtml,
  UpdateWholeTreeProgress, WholeTreeProgress,
} from './07_search.js';
import { RequireAuth } from './08_sort_view.js';
import { UpdateImageEditControls } from './09a_imageedit.js';
import { DeleteImage } from './10_fileops.js';
import { DownloadImage } from './12c_fileops_ui.js';
import { AddFavoriteFile } from './12d_favorites.js';
import { EditImage } from './12e_openwith.js';
import { EditFile } from './15_editfile.js';
import { EntryDisplayName, EntryPath, IsHiddenEntry, RowName } from './16_panes.js';
import { AUDIOS, OFFICE_DOCUMENTS, VIDEOS } from './generated/formats.js';
import { state } from './state.js';

let changeimagebusy;
let lastDeletedSlideshowPath;
let lasttouchx;
let lasttouchy;
let slideshowidletimer;
let slideshowinfohidden;
let slideshowinterval;
let slideshowpreloadcache;
let slideshowrepeat;
let slideshowtoolbarheld;
let touchAccumX;
let touchAccumY;
let undoDeleteTimer;


// ====================================================================
// Extensions the slideshow can display, byte-for-byte the class list the
// thumbnail click delegate matches on (OnFileListImageClick) and the one
// the old DOM query used. The OTHER image formats the file list can
// thumbnail are excluded — the slideshow shows this set as a
// background-image, which only works for what the browser can decode
// natively. VIDEOS and AUDIOS are handled separately: they
// join the overlay's queue via SlideshowCanShow below, but render as a
// real <video>/<audio> element rather than a background-image.
var SLIDESHOW_EXTENSIONS = new Set(
  ['apng', 'avif', 'gif', 'jpg', 'jpeg', 'png', 'svg', 'webp']
);

// ====================================================================
// Documents the overlay can READ, as opposed to display as a picture.
//
// The overlay already had everything a document preview needs — a
// full-screen surface, next/previous, a counter, an escape route — and
// the only thing standing between a phone user and the contents of a
// README was a download round trip into whatever app the OS picked. So
// these join the slideshow rather than getting a viewer of their own.
//
// Split into two maps rather than one list because the rendering
// differs, and the split is what the renderer switches on:
//
//   * TEXT is fetched and shown as text this page controls. That is
//     also the security answer: `harden_file_response` forces every
//     unknown type to `attachment`, so a `.md` cannot become a document
//     in this origin — and it does not have to, because nothing here
//     navigates to it. It is read with `fetch` and put into the DOM as
//     TEXT, never as markup.
//   * PDF is framed, because no in-page renderer exists without
//     shipping one and the browser already has a good one.
//
// `.html` is deliberately absent from both. Previewing it would mean
// either rendering somebody's uploaded markup in this origin — the
// exact thing `harden_file_response` exists to prevent — or showing its
// source, which is what the code viewer is already for.
export var SLIDESHOW_TEXT_EXTENSIONS = new Set(
  ['txt', 'md', 'markdown', 'csv', 'tsv', 'log', 'json', 'yml', 'yaml', 'ini', 'cfg', 'conf']
);

var SLIDESHOW_PDF_EXTENSIONS = new Set(['pdf']);

// Office documents join the overlay the same way PDF does — framed,
// because the browser already renders a PDF well and none of these
// formats natively. The document itself is never handed to the browser:
// OFFICE_DOCUMENTS (generated from the same table `/_thumbnailer`
// classifies with) is rendered by pointing the frame at `/_docpreview`,
// which converts and caches a PDF server-side and re-uses the exact PDF
// path below. `kind` for these is 'office', not 'pdf', purely so the
// href can be built differently — the frame itself renders identically.

// How much of a text file the preview reads.
//
// A preview is a look, not an editor: the code viewer (15a_codeviewer.js)
// is what opens a large log properly, with ranged reads and tailing.
// Pulling an unbounded file into a string here would stall the overlay
// on exactly the multi-gigabyte log the other viewer handles well.
var SLIDESHOW_TEXT_PREVIEW_BYTES = 512 * 1024;

// Text the preview can read: the listed formats plus every extension
// the editor and code viewer treat as text.
function SlideshowIsTextExt(ext)
{
  return SLIDESHOW_TEXT_EXTENSIONS.has(ext)
    || TEXTFILES.has(ext)
    || SOURCECODE.has(ext);
}

// The kind of thing at one slideshow position: 'image', 'text', 'pdf',
// 'office'.
export function SlideshowEntryKind(nameorhref)
{
  let clean = String(nameorhref || '').split('?')[0];
  let ext   = SplitFileName(clean)[1].toLowerCase();

  if (SLIDESHOW_EXTENSIONS.has(ext))      { return 'image'; }
  if (SlideshowIsTextExt(ext))            { return 'text'; }
  if (SLIDESHOW_PDF_EXTENSIONS.has(ext))  { return 'pdf'; }
  if (OFFICE_DOCUMENTS.has(ext))          { return 'office'; }
  // Real <video>/<audio> elements, not a background-image.
  if (VIDEOS.has(ext))                    { return 'video'; }
  if (AUDIOS.has(ext))                    { return 'audio'; }

  return 'image';
}

// Whether the slideshow will show this entry at all.
export function SlideshowCanShow(filename)
{
  let ext = SplitFileName(filename)[1].toLowerCase();

  return SLIDESHOW_EXTENSIONS.has(ext)
    || SlideshowIsTextExt(ext)
    || SLIDESHOW_PDF_EXTENSIONS.has(ext)
    || OFFICE_DOCUMENTS.has(ext)
    || VIDEOS.has(ext)
    || AUDIOS.has(ext);
}

// Whether a plain click on this file opens it HERE, in the overlay, rather
// than in a tab of its own.
//
// Pictures, videos and sounds only — the three things the overlay can
// actually show, and the formats where flipping to the next one is the point
// of the gesture. Everything else (a PDF, a text file, a book, an archive, a
// document) reads better in the browser's own tab, which is also the only
// place a PDF viewer, the print dialog and a real download live.
//
// Tested against the extension sets directly rather than via
// [`SlideshowEntryKind`], whose last line is `return 'image'`: an unknown
// extension is not a picture, and treating it as one would keep a stray
// binary in the current tab.
export function SlideshowOpensInCurrentTab(filename)
{
  let clean = String(filename || '').split('?')[0];
  let ext   = SplitFileName(clean)[1].toLowerCase();

  return SLIDESHOW_EXTENSIONS.has(ext) || VIDEOS.has(ext) || AUDIOS.has(ext);
}

// ====================================================================
// The slideshow's image list, built from the LISTING MODEL rather than
// from the rendered rows.
//
// This used to be a `querySelectorAll` over the pane, which was correct
// only while every entry had a row in the DOM. Row virtualization
// (PaintFileList) emits just the visible window, so the slideshow
// collapsed to whatever happened to be on screen — the same failure
// mode that made GetSelectedFilePaths and SelectToHere read the model
// instead. `files` is walked in render order and filtered by
// IsHiddenEntry, so the list matches the rows one-for-one; directories
// are skipped because none of them are images.
//
// Returns [{name, href}] — the name is what positions the clicked image,
// since the anchor's href can carry a `?isattachment=1` suffix that the
// model-built href does not.
export function SlideshowImageList(files, basepath, imagesonly)
{
  let list  = [];

  for (let r of files || [])
  {
    if (IsHiddenEntry(r))
    {
      continue;
    }

    let name  = EntryDisplayName(r);

    if (imagesonly
      ? !SLIDESHOW_EXTENSIONS.has(SplitFileName(r.filename)[1].toLowerCase())
      : !SlideshowCanShow(r.filename))
    {
      continue;
    }

    // EntryPath: these double as API paths; AppURL is applied on display.
    list.push({ name: name, href: EntryPath(basepath, name) });
  }

  return list;
}

// ====================================================================
// Which pane's listing a row belongs to. Only the inactive pane of the
// dual-pane explorer is backed by the gOther* trio; everything else —
// single pane, search results, recent files — renders the active one.
export function SlideshowListingFor(rowelement)
{
  let inactive  = rowelement && rowelement.closest
    ? rowelement.closest('.FileListInactive')
    : null;

  return inactive
    ? { files: state.gOtherFiles,  basepath: state.gOtherPath }
    : { files: state.currentfiles, basepath: state.currentpath };
}

// ====================================================================
export async function NormalSlideShow()
{
  // Starts at the folder's first image, which is not necessarily the
  // first one rendered: a virtualized list scrolled down has dropped the
  // earlier rows entirely. The hotkey and the page menu always mean the
  // active pane, so this reads the active listing directly.
  let images  = SlideshowImageList(state.currentfiles, state.currentpath);

  if (!images.length)
  {
    return;
  }

  state.slideshowhrefs     = images.map(function(r) { return r.href; });
  state.slideshowposition  = 0;

  StartSlideShow();
}

// ====================================================================
// In-flight Deep Slide Show request, so the Cancel button in the
// progress popup can abort it.
var deepslideshowcontroller  = null;

// ====================================================================
function CancelDeepSlideShow()
{
  if (deepslideshowcontroller)
  {
    deepslideshowcontroller.abort();
    deepslideshowcontroller  = null;
  }

  CloseWholeTreeProgress('DeepSlideShowProgress');

  Toast('Cancelled');
}

// ====================================================================
// Every image at or below the current folder, as one slideshow.
//
// This buffered its answer behind a 330-second client timeout with no
// progress and no way to cancel, so on a large tree it was
// indistinguishable from a wedged UI for minutes at a time. Streamed
// now, like the deep search, with the same progress popup.
export async function DeepSlideShow(e)
{
  if (deepslideshowcontroller)
  {
    deepslideshowcontroller.abort();
  }

  deepslideshowcontroller  = new AbortController();

  let mycontroller  = deepslideshowcontroller;
  let found         = [];
  let truncated     = false;

  WholeTreeProgress('Finding photos…', 'DeepSlideShowProgress', 'act.deepslideshowcancel');

  try
  {
    await StreamAPI(
      '/_fileapi/search',
      {
        foldername:       state.currentpath,
        slideshow:        1,
        showhiddenfiles:  state.showhiddenfiles ? 1 : 0,
        stream:           1
      },
      {
        onInfo: function(text)
        {
          SetWholeTreeProgress('DeepSlideShowProgress', '.WholeTreeScanned', text);
        },

        onProgress: function(v)
        {
          UpdateWholeTreeProgress('DeepSlideShowProgress', v);
        },

        onResults: function(rows)
        {
          for (let r of rows)
          {
            found.push(encodeURI(r.filename));
          }

          SetWholeTreeProgress(
            'DeepSlideShowProgress',
            '.WholeTreeCount',
            `${found.length} ${PluralWord(found.length, 'photo', 'photos')} so far…`
          );
        },

        onSummary: function(fields)
        {
          truncated = !!fields.truncated;
        },

        onError: function(text)
        {
          ErrorPopup('Could not build the slideshow: ' + EncodeEntities(String(text)));
        },
      },
      mycontroller.signal
    );
  } finally
  {
    CloseWholeTreeProgress('DeepSlideShowProgress');

    if (mycontroller === deepslideshowcontroller)
    {
      deepslideshowcontroller  = null;
    }
  }

  if (mycontroller.signal.aborted)
  {
    return;
  }

  // A slideshow of nothing opens an empty overlay with no way to tell
  // why. Say it instead.
  if (!found.length)
  {
    Toast('No photos found in this folder or below it', 3000);

    return;
  }

  state.slideshowhrefs     = found.sort();
  state.slideshowposition  = 0;

  // The server no longer caps this list at maxsearchresults — a
  // slideshow is consumed whole, not paged. The wall-clock deadline
  // (maxsearchseconds) still bounds the walk, though, so a very large
  // or very slow tree can still come back short. Say so: silently
  // opening a slideshow that stops partway through the folder is the
  // one outcome the caller cannot detect from the inside.
  if (truncated)
  {
    Toast(
      'Showing ' + found.length
        + ' photos — the search ran out of time before reaching the end '
        + 'of the folder. Raise maxsearchseconds to include the rest.',
      6000
    );
  }

  StartSlideShow(e);
}

RegisterAction('act.deepslideshowcancel', () => CancelDeepSlideShow());

// ====================================================================
// Click handler is bound to the thumbnail <img> (see RenderFiles).
// The <img> sits inside the <a href="..."> file entry, so without
// cancelling the event the browser follows the link to the raw file
// after the slideshow opens. Cancel before doing any work so the
// navigation never races the overlay.
export function OnImageClick(e)
{
  if (e && e.preventDefault)
  {
    e.preventDefault();
    e.stopPropagation();
  }

  let searchelement = e.target;

  // Walk up to the enclosing <a>. Guard on searchelement so a click on
  // something not inside an <a> (e.g. the document root) stops at null
  // instead of dereferencing parentNode forever.
  while (searchelement && searchelement.tagName != 'A')
  {
    searchelement = searchelement.parentNode;
  }

  if (!searchelement)
  {
    return;
  }

  // In dual-pane mode both .FileList and .FileListInactive live in the
  // document at the same time, so the listing has to be picked by which
  // pane owns the clicked thumbnail — otherwise a click in one pane
  // would open the other pane's folder (usually a different directory).
  let listing = SlideshowListingFor(searchelement);
  // A clicked image starts an images-only slideshow.
  let images  = SlideshowImageList(listing.files, listing.basepath,
    SlideshowEntryKind(RowName(searchelement)) === 'image');

  if (!images.length)
  {
    return;
  }

  state.slideshowhrefs = images.map(function(r) { return r.href; });

  // Positioned by NAME, not by href: with one-click-download enabled the
  // anchor's href carries a `?isattachment=1` suffix that the model-built
  // href does not, so comparing the two would never match. A name that
  // isn't in the list means the row and the listing have diverged —
  // opening at the first image beats not opening at all.
  let thisname  = RowName(searchelement);
  let position  = images.findIndex(function(r) { return r.name === thisname; });

  state.slideshowposition  = position < 0 ? 0 : position;

  StartSlideShow();
}

// ====================================================================
// Opens the overlay on the file the row menu was raised over.
//
// The slideshow's own entry point is a click on a THUMBNAIL, which is
// exactly what the formats this previews do not have — nothing renders a
// tile for a `.md`, so there was no gesture that could reach the
// overlay for one. This is that gesture, and it deliberately builds the
// list the same way `OnImageClick` does, so a preview opened from a row
// can still be arrowed through like any other.
export function PreviewFile()
{
  let row = Parent(state.currentelement, '.FileEntry');

  if (!row)
  {
    Toast('No file selected', 2000, 'error');
    return;
  }

  let listing = SlideshowListingFor(row);
  let entries = SlideshowImageList(listing.files, listing.basepath);

  if (!entries.length)
  {
    Toast('Nothing here can be previewed', 3000, 'info');
    return;
  }

  state.slideshowhrefs = entries.map(function(r) { return r.href; });

  // By name, for the reason `OnImageClick` gives: with one-click
  // download on, the row's own href carries `?isattachment=1` and would
  // never match the model-built one.
  let thisname = RowName(row);
  let position = entries.findIndex(function(r) { return r.name === thisname; });

  state.slideshowposition = position < 0 ? 0 : position;

  StartSlideShow();
}

// ====================================================================
// The slideshow toolbar.
//
// Three things about it are deliberate.
//
// **Icons are inline SVG, not emoji.** Emoji are rendered by the
// platform's own colour font, so the bar looked different on every OS
// and two of its controls were actively misleading: 🔄 and 🔁 were
// rotate-left and rotate-right, and on macOS both draw as the same pair
// of clockwise arrows in the same colour. The stroke geometry here is
// Feather's, drawn in `currentColor` at one weight, so the whole bar
// reads as one set and inherits the theme.
//
// **The bar is centred by CSS, not by JavaScript.** It used to carry an
// inline `left: ${(innerWidth / 2) - 300}px` computed once at open time,
// which assumed the bar was exactly 600px wide — it never was — and was
// never recomputed, so rotating a phone left it wherever it had been.
//
// **Every control is described once, in SLIDESHOW_CONTROLS.** That one
// table renders the buttons, writes their tooltips AND builds the help
// popup, so a keystroke cannot be documented in the tooltip and missing
// from help, which is exactly how the old bar came to advertise "(d)"
// for a delete that is bound to ArrowUp.
// ====================================================================

// Feather-style 24×24 stroke geometry. Bodies only — SlideshowIcon
// supplies the wrapper, so weight and colour are stated in one place.
var SLIDESHOW_ICONS = {
  prev:        '<polyline points="15 18 9 12 15 6"/>',
  next:        '<polyline points="9 18 15 12 9 6"/>',
  shuffle:     '<polyline points="16 3 21 3 21 8"/><line x1="4" y1="20" x2="21" y2="3"/><polyline points="21 16 21 21 16 21"/><line x1="15" y1="15" x2="21" y2="21"/><line x1="4" y1="4" x2="9" y2="9"/>',
  play:        '<polygon points="6 4 20 12 6 20" fill="currentColor" stroke="none"/>',
  pause:       '<rect x="6" y="4" width="4" height="16" fill="currentColor" stroke="none"/><rect x="14" y="4" width="4" height="16" fill="currentColor" stroke="none"/>',
  zoomin:      '<circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.7" y2="16.7"/><line x1="11" y1="8" x2="11" y2="14"/><line x1="8" y1="11" x2="14" y2="11"/>',
  zoomout:     '<circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.7" y2="16.7"/><line x1="8" y1="11" x2="14" y2="11"/>',
  rotateleft:  '<polyline points="1 4 1 10 7 10"/><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"/>',
  rotateright: '<polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/>',
  heart:       '<path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 1 0-7.78 7.78L12 21.23l8.84-8.84a5.5 5.5 0 0 0 0-7.78z"/>',
  download:    '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>',
  copy:        '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  edit:        '<path d="M17 3a2.83 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5z"/>',
  trash:       '<polyline points="3 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
  info:        '<circle cx="12" cy="12" r="10"/><line x1="12" y1="11" x2="12" y2="16"/><line x1="12" y1="7.5" x2="12.01" y2="7.5"/>',
  calendar:    '<rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>',
  help:        '<circle cx="12" cy="12" r="10"/><path d="M9.1 9a3 3 0 1 1 4.2 3.2c-.8.4-1.3 1-1.3 1.9v.4"/><line x1="12" y1="17.5" x2="12.01" y2="17.5"/>',
  close:       '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>',
  save:        '<path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/>',
  crop:        '<path d="M6.13 1L6 16a2 2 0 0 0 2 2h15"/><path d="M1 6.13L16 6a2 2 0 0 1 2 2v15"/>',
  repeat:      '<polyline points="17 1 21 5 17 9"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><polyline points="7 23 3 19 7 15"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/>',
};

function SlideshowIcon(name)
{
  return `<svg class="SlideshowIcon" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" stroke-width="2" stroke-linecap="round"
    stroke-linejoin="round" aria-hidden="true"
    focusable="false">${SLIDESHOW_ICONS[name] || ''}</svg>`;
}

// How long autoplay waits between images, in seconds. 5 is the default
// because it is long enough to actually look at a photo and short
// enough that a 40-shot folder is under four minutes.
var SLIDESHOW_INTERVALS = [2, 3, 5, 10, 15, 30];

// ====================================================================
// The controls, grouped. A group becomes one visually separated cluster
// in the bar and one section in the help popup, so "what does this
// button do" and "what does this key do" are answered from one list.
//
// `keys` is display text for the hotkey, and must match what OnHotkey
// actually binds — the help popup is generated from this field.
// `render` overrides the default icon-button markup for the few
// controls that are a readout, a select, or a star strip.
export var SLIDESHOW_CONTROLS = [
  {
    label: 'Navigate',
    items: [
      { action: 'slide.prev',   icon: 'prev',    label: 'Previous image', keys: '←', cls: 'SlideshowPrev' },
      { action: 'slide.goto',   label: 'Jump to image by number', keys: 'g', render: SlideshowPositionHTML },
      { action: 'slide.next',   icon: 'next',    label: 'Next image',     keys: '→', cls: 'SlideshowNext' },
      { action: 'slide.random', icon: 'shuffle', label: 'Show a random image', keys: 'r' },
    ],
  },
  {
    label: 'Playback',
    cls: 'SlideshowGroupPlay',
    items: [
      { action: 'slide.playpause', icon: 'play', label: 'Start slideshow', keys: 'Space', cls: 'SlideshowPlay' },
      { action: 'slide.interval',  label: 'Seconds between images', render: SlideshowIntervalHTML },
      // Repeats the current audio/video track instead of advancing
      // on `ended`. Shown for every kind — like the interval select, it
      // only does something while the relevant kind is on screen.
      { action: 'slide.repeat', icon: 'repeat', label: 'Repeat this track', keys: 'l', cls: 'SlideshowRepeatToggle' },
    ],
  },
  {
    label: 'View',
    cls: 'SlideshowGroupView',
    items: [
      { action: 'slide.zoomout',     icon: 'zoomout',     label: 'Zoom out',   keys: '−' },
      { action: 'slide.zoomreset',   label: 'Reset zoom and rotation',         keys: '0', render: SlideshowZoomHTML },
      { action: 'slide.zoomin',      icon: 'zoomin',      label: 'Zoom in',    keys: '+' },
      { action: 'slide.rotateleft',  icon: 'rotateleft',  label: 'Rotate left',  keys: 'q' },
      { action: 'slide.rotateright', icon: 'rotateright', label: 'Rotate right', keys: 'w' },
    ],
  },
  {
    label: 'Rate',
    cls: 'SlideshowGroupRate',
    items: [
      { action: 'slide.rate', label: 'Rate this photo', keys: '1–5', render: SlideshowRatingHTML },
    ],
  },
  {
    label: 'This photo',
    cls: 'SlideshowGroupPhoto',
    items: [
      { action: 'slide.favorite', icon: 'heart',    label: 'Copy to /Favorites',   keys: 'f' },
      { action: 'slide.copy',     icon: 'copy',     label: 'Copy image to the clipboard', keys: 'c' },
      { action: 'slide.download', icon: 'download', label: 'Download this image' },
      { action: 'slide.edit',     icon: 'edit',     label: 'Open in image editor', keys: 'e' },
      // 09a_imageedit.js: bake the rotation / a crop into the file.
      { action: 'slide.saverotation', icon: 'save', label: T('Save rotation'), cls: 'SlideshowSaveRotation' },
      { action: 'slide.crop',     icon: 'crop',     label: T('Crop'), cls: 'SlideshowCrop' },
      { action: 'slide.delete',   icon: 'trash',    label: 'Delete this image',    keys: '↑', cls: 'SlideshowDanger' },
    ],
  },
  {
    label: 'Overlays',
    cls: 'SlideshowGroupMeta',
    items: [
      { action: 'slide.info',     icon: 'info',     label: 'Show or hide the photo details overlay', keys: 'i', cls: 'SlideshowInfoToggle' },
      { action: 'slideshow.days', icon: 'calendar', label: 'Group these photos by capture day' },
      { action: 'slide.help',     icon: 'help',     label: 'Keyboard shortcuts',   keys: '?' },
      { action: 'fullscreen.exit', icon: 'close',   label: 'Close slideshow',      keys: 'Esc', cls: 'SlideshowClose' },
    ],
  },
];

// ====================================================================
// The four controls that are not a plain icon button.

function SlideshowPositionHTML()
{
  return `<button type="button" class="SlideshowBtn SlideshowReadout PositionDisplay"
    data-action="slide.goto" aria-label="Jump to image by number"
    title="Jump to image by number (g)">1 / 1</button>`;
}

function SlideshowZoomHTML()
{
  return `<button type="button" class="SlideshowBtn SlideshowReadout SlideshowZoomLevel"
    data-action="slide.zoomreset" aria-label="Reset zoom and rotation"
    title="Reset zoom and rotation (0)">100%</button>`;
}

function SlideshowIntervalHTML()
{
  let options = SLIDESHOW_INTERVALS.map(
    function(s)
    {
      let selected = s === slideshowinterval ? ' selected' : '';
      return `<option value="${s}"${selected}>${s}s</option>`;
    }
  );

  return `<select class="SlideshowInterval" data-change-action="slide.interval"
    aria-label="Seconds between images"
    title="Seconds between images">${options.join('')}</select>`;
}

function SlideshowRatingHTML()
{
  let stars = [];

  for (let n = 1; n <= 5; n++)
  {
    stars.push(
      `<button type="button" class="SlideshowStar" data-action="slide.rate"
        data-rating="${n}" aria-label="Rate ${n} of 5"
        title="Rate ${n} of 5 (press ${n}; press again to clear)">★</button>`
    );
  }

  return `<div class="SlideshowRating" role="group" aria-label="Rating">${stars.join('')}</div>`;
}

// ====================================================================
function SlideshowToolbarHTML()
{
  let groups = [];

  for (let group of SLIDESHOW_CONTROLS)
  {
    let items = group.items.map(SlideshowControlHTML);

    groups.push(
      `<div class="SlideshowGroup ${group.cls || ''}" role="group"
        aria-label="${EncodeEntities(group.label)}">${items.join('')}</div>`
    );
  }

  return `<div class="SlideshowBar" role="toolbar" aria-label="Slideshow controls">
    <div class="SlideshowProgress" aria-hidden="true"><div class="SlideshowProgressFill"></div></div>
    <div class="SlideshowGroups">${groups.join('')}</div>
  </div>`;
}

function SlideshowControlHTML(control)
{
  if (control.render)
  {
    return control.render();
  }

  let title = control.label + (control.keys ? ` (${control.keys})` : '');

  return `<button type="button" class="SlideshowBtn ${control.cls || ''}"
    data-action="${control.action}"
    aria-label="${EncodeEntities(control.label)}"
    title="${EncodeEntities(title)}">${SlideshowIcon(control.icon)}</button>`;
}

// The controls are real <button>s, so `disabled` is enforced by the
// platform — a disabled button dispatches no click at all, which means
// the delegated dispatcher never sees it and no handler needs its own
// guard. The class is only there for the dimming.
export function SetSlideshowDisabled(selector, disabled)
{
  let el  = E(selector);

  if (!el)
  {
    return;
  }

  el.disabled = !!disabled;
  el.classList.toggle('Disabled', !!disabled);
}

// ====================================================================
// Back navigation: opening the viewer pushes one history entry,
// so Back closes it; closing it any other way pops that entry again.
// `gViewerPopExpected` marks the popstate our own history.back() causes.
var gViewerHistory     = 0;
var gViewerPopExpected = 0;

export function ViewerHistoryPush()
{
  if (gViewerHistory) { return; }

  try
  {
    window.history.pushState({ pfsviewer: 1 }, '', window.location.href);
    gViewerHistory = 1;
  } catch (err) { /* sandboxed frame */ }
}

export function ViewerHistoryPop()
{
  if (!gViewerHistory) { return; }

  gViewerHistory = 0;

  try
  {
    gViewerPopExpected = 1;
    window.history.back();
  } catch (err) { gViewerPopExpected = 0; }
}

// Returns true when a popstate was consumed by the viewer.
export function ViewerHandlePopState()
{
  if (gViewerPopExpected)
  {
    gViewerPopExpected = 0;
    return true;
  }

  let fs = gViewerHistory ? E('.FullScreenImage') : null;

  if (!fs) { return false; }

  gViewerHistory = 0;
  ExitFullScreen(fs);

  return true;
}

// ====================================================================
export function StartSlideShow(e)
{
  ViewerHistoryPush();

  document.body.appendChild(
    HTMLToDOM(
      `<div class="FullScreen">
        <div class="FullScreenImage" role="img" aria-label=""></div>
        <div class="FullScreenDocument" role="document" hidden></div>
        <div class="SlideshowCounter" id="SlideshowCounter"></div>
        <div class="SlideshowExif" hidden></div>
        ${SlideshowToolbarHTML()}
      </div>`
    )
  );

  ChangeImage(0);

  // Fire-and-forget: the slideshow is fully usable before these land,
  // and the caption and stars simply appear when they do. Awaiting them
  // would make opening a gallery wait on a batch of file opens for a
  // line of text.
  // A comic page is not a file — no EXIF, tags or ratings.
  if (state.slideshowbook)
  {
    E('.FullScreenImage').parentNode.classList.add('SlideshowBook');
  }
  else
  {
    LoadSlideshowPhotoMeta();
    LoadSlideshowRatings();
  }

  CancelBubble(e);

  let fs  = E('.FullScreen');

  fs.addEventListener('touchstart', OnTouchStart);
  fs.addEventListener('touchmove', OnTouchMove);
  // Needed so pinch state resets cleanly between gestures, and to
  // give desktop users wheel-zoom + double-click reset parity with the
  // touch double-tap.
  fs.addEventListener('touchend', OnTouchEnd);
  fs.addEventListener('wheel', OnSlideshowWheel, { passive: false });
  fs.addEventListener('dblclick', OnSlideshowDblClick);
  fs.addEventListener('mousemove', OnSlideshowActivity);
  fs.addEventListener('touchstart', OnSlideshowActivity);

  // Reaching for a control must not make it disappear. Every real
  // media player suspends its idle-hide while the pointer is over the
  // chrome; without this the 2-second timer fires mid-reach and the
  // user chases a fading bar.
  let bar = E('.SlideshowBar');

  bar.addEventListener('mouseenter', SuspendSlideshowToolbarHide);
  bar.addEventListener('mouseleave', ScheduleSlideshowToolbarHide);

  ScheduleSlideshowToolbarHide();
}

// ====================================================================
// Auto-hide the slideshow toolbar after a few seconds of
// inactivity. The bar is visible on launch and on any mouse-move /
// touch-start; each activity resets the timer. SlideshowTeardown clears
// the timer so a pending fade can't fire after the overlay is gone.
slideshowidletimer = slideshowidletimer || 0;

// Whether the pointer is currently resting on the toolbar. Kept as
// state rather than checked with :hover at fire time, because the
// timeout can outlive the element it would query.
slideshowtoolbarheld = 0;

function ScheduleSlideshowToolbarHide()
{
  let fs  = E('.FullScreen');

  if (!fs)
  {
    return;
  }

  slideshowtoolbarheld = 0;

  if (slideshowidletimer)
  {
    clearTimeout(slideshowidletimer);
  }

  slideshowidletimer = setTimeout(
    function()
    {
      let cur = E('.FullScreen');

      if (cur && !slideshowtoolbarheld)
      {
        cur.classList.add('ToolbarHidden');
      }
    },
    2600
  );
}

function SuspendSlideshowToolbarHide()
{
  slideshowtoolbarheld = 1;

  if (slideshowidletimer)
  {
    clearTimeout(slideshowidletimer);
    slideshowidletimer = 0;
  }

  let fs  = E('.FullScreen');

  if (fs)
  {
    fs.classList.remove('ToolbarHidden');
  }
}

function OnSlideshowActivity()
{
  let fs  = E('.FullScreen');

  if (!fs)
  {
    return;
  }

  fs.classList.remove('ToolbarHidden');

  if (!slideshowtoolbarheld)
  {
    ScheduleSlideshowToolbarHide();
  }
}

// ====================================================================
// Everything the slideshow leaves running. Called by ExitFullScreen
// (06_popup.js) — a timer that outlives the overlay it drives is how an
// autoplay tick comes back to life over the file list.
export function SlideshowTeardown()
{
  if (slideshowidletimer)
  {
    clearTimeout(slideshowidletimer);
    slideshowidletimer = 0;
  }

  StopSlideshowPlay();

  // Stop whatever is playing and give up the lock-screen
  // controls, or a closed overlay keeps answering hardware next/
  // previous presses for a track nobody can see any more.
  if (state.gSlideshowMediaElement)
  {
    state.gSlideshowMediaElement.pause();
    state.gSlideshowMediaElement = null;
  }

  ClearSlideshowMediaSession();

  slideshowtoolbarheld = 0;
  state.slideshowbook = 0;

  ViewerHistoryPop();
}

// ====================================================================
// Autoplay.
//
// A viewer called "slideshow" that could only be advanced by hand was
// the largest single gap in this toolbar. The interval is remembered
// across openings on `window` rather than persisted — it is a viewing
// preference for a sitting, not a setting.
state.slideshowplaytimer    = state.slideshowplaytimer || 0;
slideshowinterval     = slideshowinterval || 5;

function StartSlideshowPlay()
{
  StopSlideshowPlay();

  // One image is not a slideshow, and a timer over it would flash the
  // wrap toast forever.
  if ((state.slideshowhrefs || []).length < 2)
  {
    return;
  }

  state.slideshowplaytimer = setInterval(
    function()
    {
      // The overlay can go away underneath us — a delete that empties
      // the folder calls ExitFullScreen on a timeout of its own.
      if (!E('.FullScreen'))
      {
        StopSlideshowPlay();
        return;
      }

      ChangeImage(1);
    },
    slideshowinterval * 1000
  );

  UpdateSlideshowPlayButton();
}

function StopSlideshowPlay()
{
  if (state.slideshowplaytimer)
  {
    clearInterval(state.slideshowplaytimer);
    state.slideshowplaytimer = 0;
  }

  UpdateSlideshowPlayButton();
}

export function ToggleSlideshowPlay()
{
  if (state.slideshowplaytimer)
  {
    StopSlideshowPlay();
    Toast('Paused', 900);
  }
  else
  {
    StartSlideshowPlay();

    if (state.slideshowplaytimer)
    {
      Toast(`Playing every ${slideshowinterval}s`, 1200);
    }
  }
}

function UpdateSlideshowPlayButton()
{
  let button  = E('.SlideshowPlay');

  if (!button)
  {
    return;
  }

  let playing = !!state.slideshowplaytimer;

  button.innerHTML = SlideshowIcon(playing ? 'pause' : 'play');
  button.setAttribute('aria-pressed', playing ? 'true' : 'false');

  let label = playing ? 'Pause slideshow' : 'Start slideshow';

  button.setAttribute('aria-label', label);
  button.setAttribute('title', label + ' (Space)');
  button.classList.toggle('Active', playing);
}

// The interval select. Restarting the timer only while playing is what
// makes changing speed mid-run feel immediate instead of taking effect
// one image later.
export function SetSlideshowInterval(seconds)
{
  slideshowinterval = Bound(seconds, 1, 3600, 5);

  if (state.slideshowplaytimer)
  {
    StartSlideshowPlay();
  }
}

// ====================================================================
// Zoom.
//
// Pinch-to-zoom and Ctrl+wheel work, but neither is
// discoverable and neither exists on a trackpad-only desktop without
// the Ctrl+wheel habit. These buttons drive the same state, and the
// clamp lives here now rather than being spelled out a third time.
var SLIDESHOW_ZOOM_MIN = 1;
var SLIDESHOW_ZOOM_MAX = 8;

function SetSlideshowZoom(scale)
{
  state.zoomscale = Math.max(SLIDESHOW_ZOOM_MIN, Math.min(SLIDESHOW_ZOOM_MAX, scale));

  // Snap the pan back to centre once fully zoomed out, or the image
  // stays nudged off-centre with no visible way to recover it.
  if (state.zoomscale <= 1.01)
  {
    state.zoomtx = 0;
    state.zoomty = 0;
  }

  ApplyImageTransform();
}

export function SlideshowZoomBy(factor)
{
  SetSlideshowZoom(state.zoomscale * factor);
}

// The readout doubles as the reset button, so it also has to show when
// there is something to reset that is NOT zoom — a rotated image at 1×
// would otherwise read "100%" and look inert.
function UpdateSlideshowZoomReadout()
{
  let readout = E('.SlideshowZoomLevel');

  if (!readout)
  {
    return;
  }

  let rotated = (state.imageangle % 360) !== 0;

  readout.textContent = Math.round(state.zoomscale * 100) + '%';
  readout.classList.toggle('Active', state.zoomscale > 1.01 || rotated);
}

// ====================================================================
// Star ratings and saved rotation, in the viewer rather than only in the
// bulk tag dialog.
//
// Rating is a judgement you make while looking at the photo, which is
// the one moment the bulk dialog cannot reach. The records come from
// the same `/_fileapi/phototags` store the tag dialog writes, in ONE
// batched request when the slideshow opens — the same reason
// LoadSlideshowPhotoMeta batches, and the same 512 bound the server
// enforces.
//
// Keyed by the encoded href ChangeImage holds, so the render-time
// lookup needs no normalization step to get subtly wrong.
var gSlideshowRatings = {};


async function LoadSlideshowRatings()
{
  gSlideshowRatings = {};
  state.gSlideshowRotations = {};

  let hrefs = state.slideshowhrefs || [];

  if (!hrefs.length)
  {
    return;
  }

  let files = hrefs.slice(0, 512).map(h => decodeURIComponent(h));

  let response = await API('/_fileapi/phototags', { action: 'get', files: files });

  if (!response || !response.photos)
  {
    return;
  }

  for (let i = 0; i < files.length; i++)
  {
    let record = response.photos[files[i]];

    if (record && record.rating)
    {
      gSlideshowRatings[hrefs[i]] = record.rating;
    }

    if (record && record.rotation)
    {
      state.gSlideshowRotations[hrefs[i]] = record.rotation;
    }
  }

  UpdateSlideshowRating();

  // The image on screen may have painted un-rotated before this fetch
  // landed. Apply the saved rotation now — unless the user has already
  // rotated it themselves this session, which must win over a slower
  // server round trip.
  let href = (state.slideshowhrefs || [])[state.slideshowposition];

  if (href && !gUserRotatedHrefs.has(href) && state.gSlideshowRotations[href])
  {
    state.imageangle = state.gSlideshowRotations[href];
    ApplyImageTransform();
  }
}

function UpdateSlideshowRating()
{
  let strip = E('.SlideshowRating');

  if (!strip)
  {
    return;
  }

  let href    = (state.slideshowhrefs || [])[state.slideshowposition];
  let rating  = (href && gSlideshowRatings[href]) || 0;

  strip.setAttribute('data-rating', rating);

  for (let star of strip.querySelectorAll('.SlideshowStar'))
  {
    let n = parseInt(star.getAttribute('data-rating'), 10);

    star.classList.toggle('On', n <= rating);
  }
}

// Clicking the star a photo already carries clears the rating. That is
// the idiom every photo manager uses, and it saves a sixth control
// whose only job would be "zero".
export async function SetSlideshowRating(rating)
{
  if (state.slideshowbook)
  {
    return;
  }

  let href = (state.slideshowhrefs || [])[state.slideshowposition];

  if (!href)
  {
    return;
  }

  if (!state.canwrite)
  {
    RequireAuth(function() { SetSlideshowRating(rating); });
    return;
  }

  let target = (gSlideshowRatings[href] === rating) ? 0 : rating;

  // Paint first: the store is the server's, but the star strip is a
  // direct response to a click and must not wait a round trip. A failed
  // write puts the old value back below.
  let previous = gSlideshowRatings[href] || 0;

  gSlideshowRatings[href] = target;
  UpdateSlideshowRating();

  let response = await API(
    '/_fileapi/settags',
    {
      action: 'set',
      files:  [decodeURIComponent(href)],
      rating: target
    }
  );

  if (!response)
  {
    gSlideshowRatings[href] = previous;
    UpdateSlideshowRating();
    return;
  }

  // The folder tag cache the filter bar reads is now stale.
  state.gFolderTags = { folder: null, photos: {} };
}

// ====================================================================
// The details overlay (capture date, camera, GPS, and the counter).
//
// It is genuinely wanted most of the time and genuinely in the way when
// you are looking at the photo itself, which is what a toggle is for.
// It hides both overlays together because hiding the caption while a
// black box still sits in the corner does not read as "hidden".
slideshowinfohidden = slideshowinfohidden || 0;

export function ToggleSlideshowInfo()
{
  let fs  = E('.FullScreen');

  if (!fs)
  {
    return;
  }

  slideshowinfohidden = slideshowinfohidden ? 0 : 1;

  fs.classList.toggle('InfoHidden', !!slideshowinfohidden);

  let button = E('.SlideshowInfoToggle');

  if (button)
  {
    button.setAttribute('aria-pressed', slideshowinfohidden ? 'false' : 'true');
    button.classList.toggle('Active', !slideshowinfohidden);
  }
}

// ====================================================================

// Persisted on `window` for the sitting, like the autoplay interval —
// a viewing preference, not a setting.
slideshowrepeat = slideshowrepeat || 0;

export function ToggleSlideshowRepeat()
{
  slideshowrepeat = slideshowrepeat ? 0 : 1;

  if (state.gSlideshowMediaElement)
  {
    state.gSlideshowMediaElement.loop = !!slideshowrepeat;
  }

  let button = E('.SlideshowRepeatToggle');

  if (button)
  {
    button.setAttribute('aria-pressed', slideshowrepeat ? 'true' : 'false');
    button.classList.toggle('Active', !!slideshowrepeat);
  }
}

// Advance the slideshow queue when a track finishes on its own.
// Never fires while `loop` is set — the browser restarts the same
// track instead of emitting `ended` — so this needs no repeat check.
function OnSlideshowMediaEnded()
{
  ChangeImage(1);
}

// Lock-screen / hardware-key metadata and controls, kept in sync
// with whichever item is on screen. `nexttrack`/`previoustrack` reuse
// the same queue navigation as the toolbar buttons and the arrow keys,
// so "next" means the same thing everywhere.
function UpdateSlideshowMediaSession(displayname)
{
  if (typeof navigator === 'undefined' || !('mediaSession' in navigator))
  {
    return;
  }

  try
  {
    navigator.mediaSession.metadata = new MediaMetadata({ title: displayname });
  }
  catch (err)
  {
    // MediaMetadata is unavailable in some embedded WebViews; the
    // controls below still work without it.
  }

  navigator.mediaSession.setActionHandler('nexttrack', () => ChangeImage(1));
  navigator.mediaSession.setActionHandler('previoustrack', () => ChangeImage(-1));
  navigator.mediaSession.setActionHandler('play', () => state.gSlideshowMediaElement && state.gSlideshowMediaElement.play());
  navigator.mediaSession.setActionHandler('pause', () => state.gSlideshowMediaElement && state.gSlideshowMediaElement.pause());
}

// Clears the lock-screen surface on exit, or a closed slideshow
// keeps answering hardware next/previous presses.
function ClearSlideshowMediaSession()
{
  if (typeof navigator === 'undefined' || !('mediaSession' in navigator))
  {
    return;
  }

  navigator.mediaSession.metadata = null;

  for (let action of ['nexttrack', 'previoustrack', 'play', 'pause'])
  {
    navigator.mediaSession.setActionHandler(action, null);
  }
}

// ====================================================================
// Subtitle <track> candidates for a video.
//
// A sibling `name.vtt` (or `name.<lang>.vtt`) is attached directly —
// `sysindex` already serves it `text/vtt`, so it needs no route. A
// `.srt` sibling has no native browser support, so its `src` points at
// `/_subtitle`, which converts it to WebVTT on the fly
// (src/features/preview.shiba).
//
// Read from the listing already in memory (the active pane, or the
// inactive one for dual-pane) rather than a directory scan per video:
// a sibling not in either listing is not found, which is the tradeoff
// for not issuing a fetch for every video the queue passes over.
//
// `currenthref` is the RAW (unprefixed) href the slideshow keeps, in
// the same `EntryPath` shape `SlideshowImageList` builds — a directory
// prefix followed by one `encodeURIComponent`-ed filename, so the last
// '/' is always the boundary between the two.
export function SlideshowSubtitleCandidates(currenthref)
{
  let slash    = currenthref.lastIndexOf('/');
  let dir      = slash >= 0 ? currenthref.slice(0, slash + 1) : '';
  let filename = decodeURIComponent(slash >= 0 ? currenthref.slice(slash + 1) : currenthref);
  let basename = SplitFileName(filename)[0];

  let listings = [
    (typeof state.currentfiles !== 'undefined' && state.currentfiles) || [],
    (typeof state.gOtherFiles  !== 'undefined' && state.gOtherFiles)  || []
  ];

  let seen   = new Set();
  let tracks = [];

  for (let files of listings)
  {
    for (let entry of files)
    {
      let name = EntryDisplayName(entry);

      if (seen.has(name) || !name.startsWith(basename + '.'))
      {
        continue;
      }

      let ext = SplitFileName(name)[1].toLowerCase();

      if (ext !== 'vtt' && ext !== 'srt')
      {
        continue;
      }

      seen.add(name);

      // "movie.en.vtt" -> "en"; "movie.vtt" -> no language tag. A
      // middle segment containing a dot is not a bare language code
      // (e.g. "movie.backup.vtt"), so it is left unlabeled rather than
      // guessed at.
      let middle = name.slice(basename.length + 1, name.length - ext.length - 1);
      let lang   = middle && !middle.includes('.') ? middle : '';

      // `dir` is either '' (the video is at the served root, and
      // `currenthref` itself carries no leading slash — the browser
      // resolves it relative to the current page) or a string that
      // already starts with '/'. `/_subtitle` needs an ABSOLUTE path,
      // so the root case gets one slash inserted; the direct `.vtt`
      // link reuses `dir` exactly as `currenthref` spelled it, since
      // that is the address the same file is already reachable at.
      let encodedname = encodeURIComponent(name);

      tracks.push({
        src: ext === 'srt'
          ? AppURL('/_subtitle' + (dir || '/') + encodedname)
          : AppURL(dir + encodedname),
        lang:  lang,
        label: lang ? lang.toUpperCase() : 'Subtitles'
      });
    }
  }

  return tracks;
}

// ====================================================================
// The keyboard reference, generated from SLIDESHOW_CONTROLS.
//
// Written by hand this would be a second list of keystrokes to keep in
// step with OnHotkey, and the old toolbar shows what happens when one
// exists: its delete button advertised "(d)" for a key the slideshow
// never bound. Deriving it from the same table that writes the tooltips
// means help and tooltip cannot disagree; the remaining seam is between
// the table's `keys` and OnHotkey, which is one file to check.
export function ShowSlideshowHelp()
{
  let sections = [];

  for (let group of SLIDESHOW_CONTROLS)
  {
    let rows = group.items
      .filter(function(c) { return c.keys; })
      .map(function(c)
      {
        return `<tr><th class="SlideshowHelpKey">${EncodeEntities(c.keys)}</th>
          <td>${EncodeEntities(c.label)}</td></tr>`;
      });

    if (rows.length)
    {
      sections.push(
        `<div class="SlideshowHelpSection"><h3>${EncodeEntities(group.label)}</h3>
          <table>${rows.join('')}</table></div>`
      );
    }
  }

  // The gestures have no toolbar control to hang off, so they are the
  // one hand-written part.
  sections.push(
    `<div class="SlideshowHelpSection"><h3>Mouse and touch</h3><table>
      <tr><th class="SlideshowHelpKey">Swipe ←→</th><td>Previous / next image</td></tr>
      <tr><th class="SlideshowHelpKey">Swipe ↓</th><td>Close the slideshow</td></tr>
      <tr><th class="SlideshowHelpKey">Swipe ↑</th><td>Delete, with an undo toast</td></tr>
      <tr><th class="SlideshowHelpKey">Pinch</th><td>Zoom, then drag to pan</td></tr>
      <tr><th class="SlideshowHelpKey">Double-tap</th><td>Reset zoom</td></tr>
      <tr><th class="SlideshowHelpKey">Ctrl+wheel</th><td>Zoom on desktop</td></tr>
    </table></div>`
  );

  // The width goes on the POPUP, not on the panel inside it. Popup()
  // positions its container absolutely with `width: auto`, so the
  // container is shrink-to-fit; sizing the inner panel instead leaves
  // the container narrower than its own content, and Popup's
  // `overflowX: hidden` then silently clips the second column. Its
  // default is a 16em strip, which is narrower still.
  //
  // `closeonmouseout: 0` because a reference panel that vanishes when
  // you look away from it is not a reference panel — the same choice
  // every other dialog-shaped popup here makes.
  Popup(
    `<div class="Pad50 Bordered Raised SlideshowHelp">
      <h2>Slideshow shortcuts</h2>
      <div class="SlideshowHelpBody">${sections.join('')}</div>
      <div class="SlideshowHelpFoot">
        <button type="button" class="Color2 Pad50 LinkButton" data-action="popup.close">${T('Close')}</button>
      </div>
    </div>`,
    { closeonmouseout: 0, width: 'min(46em, 92vw)' }
  );
}

// ====================================================================
export function RandomImage()
{
  let numimages = state.slideshowhrefs.length;
  
  if (numimages)
  {
    state.slideshowposition  = RandInt(0, numimages);
    
    ChangeImage(0);
  }
}

// ====================================================================
export function GoToImage()
{
  let l = state.slideshowhrefs.length;
  
  if (l > 1)
  {
    // This timeout is to prevent the input popup from immediately swallowing
    // the hotkey
    setTimeout(
      function()
      {
        InputPopup(
          `Please type the number of the image that you want to see (1 - ${l})`,
          function(num)
          {
            state.slideshowposition  = Bound(num, 1, l, 1) - 1;
            
            ChangeImage(0);
          },
          {
            defaulttext:  (state.slideshowposition + 1).toString()
          }
        )
      },
      500
    );
  }
}

// ====================================================================
// Applies the rotation, scale, and pan translation in one
// place. translate() comes first so it operates in the un-rotated
// coordinate space (intuitive for the user dragging a zoomed image).
export function ApplyImageTransform()
{
  let el  = E('.FullScreenImage');

  if (!el)
  {
    return;
  }

  el.style.transform  = `translate(${state.zoomtx}px, ${state.zoomty}px) scale(${state.zoomscale}) rotate(${state.imageangle}deg)`;

  // Every path that moves the image ends here, so this is the one place
  // the readout has to be refreshed — pinch, wheel, buttons and the
  // per-image reset all arrive through it.
  UpdateSlideshowZoomReadout();
}

// Hrefs whose rotation the user has changed this session — a saved
// value arriving late from LoadSlideshowRatings must not overwrite what
// they just dialled in.
var gUserRotatedHrefs = new Set();

// Shown once per session: a rotation applied without write access is
// real for this viewing and is never saved, and repeating the toast on
// every press would be noise.
var gRotationViewOnlyWarned = false;

// ====================================================================
// Persists the current image's rotation. WRITE-only — a caller who
// cannot write still sees the rotation locally (view state is harmless)
// but is told once that it will not survive closing the viewer, rather
// than the previous silent CSS-only behaviour nobody could tell apart
// from a save.
export function RotateImage(rotation)
{
  if (rotation > 0)
  {
    state.imageangle  += 90;
  } else
  {
    state.imageangle  -= 90;
  }

  ApplyImageTransform();

  let href = (state.slideshowhrefs || [])[state.slideshowposition];

  if (!href)
  {
    return;
  }

  gUserRotatedHrefs.add(href);

  // A comic page has no tag store to save into.
  if (state.slideshowbook)
  {
    return;
  }

  let normalized = ((state.imageangle % 360) + 360) % 360;

  if (!state.canwrite)
  {
    // Only worth saying where logging in could help: a server with no
    // write credential has nobody who could save it.
    if (!gRotationViewOnlyWarned && state.writepossible !== false)
    {
      gRotationViewOnlyWarned = true;
      Toast('Rotation is view-only here — log in with write access to save it.');
    }
    return;
  }

  let previous = state.gSlideshowRotations[href] || 0;

  state.gSlideshowRotations[href] = normalized;

  SaveSlideshowRotation(href, normalized, previous);
}

// ====================================================================
export async function SaveSlideshowRotation(href, rotation, previous)
{
  let response = await API(
    '/_fileapi/settags',
    {
      action:   'set',
      files:    [decodeURIComponent(href)],
      rotation: rotation
    }
  );

  if (!response)
  {
    // Roll back the record only, not the on-screen transform — the
    // user is still looking at the rotation they chose, and the failed
    // save is reported by API() itself. The next fetch of this photo's
    // tags should not claim a rotation that was never saved.
    state.gSlideshowRotations[href] = previous;
  }
}

// ====================================================================
// Snap zoom + pan back to the rest state. Called by
// ChangeImage (so the next image starts un-zoomed) and by double-tap.
function ResetZoom()
{
  state.zoomscale = 1;
  state.zoomtx    = 0;
  state.zoomty    = 0;
  ApplyImageTransform();
}

// ====================================================================
// What the readout button resets. Deliberately wider than ResetZoom:
// the button is the only visible "put it back" affordance, and leaving
// a 90°-rotated image rotated after pressing it would read as a broken
// control. ResetZoom itself stays zoom-only because double-tap and the
// per-image reset in ChangeImage must not discard a rotation the user
// has just dialled in.
export function ResetSlideshowView()
{
  state.imageangle = 0;
  ResetZoom();
}

// ====================================================================
// Small LRU-ish image preload cache. Keyed by image URL.
// Holding the Image() reference keeps the bytes in the browser's
// memory cache so a later <div style="background-image"> swap renders
// instantly. We trim to ~5 entries so a long slideshow doesn't bloat.
slideshowpreloadcache = slideshowpreloadcache || {};

function PreloadSlideshowImage(url)
{
  if (!url || slideshowpreloadcache[url])
  {
    return;
  }

  let img = new Image();
  img.src = url;
  slideshowpreloadcache[url] = img;

  let keys = Object.keys(slideshowpreloadcache);
  while (keys.length > 5)
  {
    delete slideshowpreloadcache[keys.shift()];
  }
}

// ====================================================================
export function ChangeImage(diff)
{
  // Synchronous re-entry guard — protects against rapid keyboard repeats
  // while the row mutation is in flight. The 150ms swipelock below covers
  // the longer touch-debounce window separately.
  if (changeimagebusy) { return; }
  changeimagebusy = true;

  try
  {

  // Reset pinch-zoom/pan whenever the displayed image changes so
  // the user always starts from a clean view.
  state.zoomscale = 1;
  state.zoomtx    = 0;
  state.zoomty    = 0;

  let total = state.slideshowhrefs.length;
  let wrapped = 0;

  state.slideshowposition += diff;

  // Wrap-around at boundaries so the user can keep pressing the
  // arrow without getting stuck. Only trigger the toast hint when the
  // user actually moved (diff != 0); ChangeImage(0) is also called for
  // initial render and explicit jumps.
  if (state.slideshowposition < 0)
  {
    state.slideshowposition = total - 1;
    if (diff < 0) wrapped = -1;
  }
  else if (state.slideshowposition > total - 1)
  {
    state.slideshowposition = 0;
    if (diff > 0) wrapped = 1;
  }

  let currenthref = state.slideshowhrefs[state.slideshowposition];

  // The saved display rotation for this photo, not always 0 — it may
  // not have arrived yet (LoadSlideshowRatings is fire-and-forget), in
  // which case it is applied when that fetch lands, same as a star
  // rating appearing late.
  state.imageangle  = (currenthref && state.gSlideshowRotations[currenthref]) || 0;
  let kind        = SlideshowEntryKind(currenthref);

  let fsimage = E('.FullScreenImage');
  let fsdoc   = E('.FullScreenDocument');

  // Accessible name for the role="img" surface: the current filename.
  // setAttribute takes the raw string, so no HTML escaping is needed.
  let fsname = decodeURIComponent(currenthref || '');

  if (kind === 'image')
  {
    // The document surface is emptied, not merely hidden. A framed PDF
    // left in the DOM keeps loading and keeps its plugin alive behind
    // the photo the user moved on to.
    if (fsdoc)
    {
      fsdoc.hidden    = true;
      fsdoc.innerHTML = '';
    }

    fsimage.hidden = false;
    fsimage.style.backgroundImage  = "url(\"" + AppURL(currenthref) + "\")";
    fsimage.setAttribute('aria-label', fsname.slice(fsname.lastIndexOf('/') + 1));
    ApplyImageTransform();
  }
  else
  {
    fsimage.hidden = true;
    fsimage.style.backgroundImage = '';
    fsimage.setAttribute('aria-label', '');

    // An office document's "Open in a new tab" link still points
    // at the ORIGINAL file (so downloading the real .docx/.xlsx/… stays
    // one click away) while the frame itself is pointed at the
    // converted-PDF endpoint, which is the only thing that can render.
    let previewhref = kind === 'office'
      ? AppURL('/_docpreview') + currenthref
      : AppURL(currenthref);

    RenderSlideshowDocument(
      kind === 'office' ? 'pdf' : kind,
      AppURL(currenthref),
      fsname.slice(fsname.lastIndexOf('/') + 1),
      previewhref,
      currenthref
    );
  }

  // A one-image slideshow has nothing to navigate to. These are marked
  // disabled rather than hidden: the bar is a grid of fixed clusters,
  // and removing two of them mid-run would shuffle every control the
  // user's pointer was already heading for.
  //
  // This used to be `ShowElement('.PreviousImageButton', total > 1)`,
  // which assigns a BOOLEAN to style.display — an invalid CSS value, so
  // the assignment was discarded and the buttons were never hidden at
  // all. The behaviour is being implemented here for the first time.
  SetSlideshowDisabled('.SlideshowPrev', total < 2);
  SetSlideshowDisabled('.SlideshowNext', total < 2);
  SetSlideshowDisabled('.SlideshowPlay', total < 2);

  if (typeof UpdateImageEditControls === 'function')
  {
    UpdateImageEditControls(currenthref, kind);
  }

  let position  = E('.PositionDisplay');

  if (position)
  {
    position.textContent = (state.slideshowposition + 1) + ' / ' + total;
  }

  let fill  = E('.SlideshowProgressFill');

  if (fill)
  {
    fill.style.width = (((state.slideshowposition + 1) / total) * 100) + '%';
  }

  UpdateSlideshowRating();

  let href      = decodeURIComponent(state.slideshowhrefs[state.slideshowposition]);
  let filename  = href.slice(href.lastIndexOf('/') + 1)

  // A comic page is named by its entry, not by the route.
  if (state.slideshowbook)
  {
    filename = href.slice(href.lastIndexOf('&entry=') + 7);
  }

  // Prominent counter + filename overlay in the top-right corner.
  let counter = document.getElementById('SlideshowCounter');
  if (counter)
  {
    counter.textContent = (state.slideshowposition + 1) + ' / ' + total + '  ' + filename;
    if (wrapped)
    {
      counter.classList.remove('SlideshowCounterFlash');
      // Force reflow so the animation restarts on consecutive wraps.
      void counter.offsetWidth;
      counter.classList.add('SlideshowCounterFlash');
    }
  }

  // Preload neighbours so → / ← feels instant on slow links.
  if (total > 1)
  {
    let prev1 = (state.slideshowposition - 1 + total) % total;
    let next1 = (state.slideshowposition + 1) % total;
    let prev2 = (state.slideshowposition - 2 + total) % total;
    let next2 = (state.slideshowposition + 2) % total;
    // Only images are worth preloading — an `Image()` pointed at a PDF
    // or a log file downloads it and then throws it away.
    for (let neighbour of [next1, prev1, next2, prev2])
    {
      if (SlideshowEntryKind(state.slideshowhrefs[neighbour]) === 'image')
      {
        PreloadSlideshowImage(AppURL(state.slideshowhrefs[neighbour]));
      }
    }
  }

  UpdatePhotoCaption();

  // Subtle wrap notification via the existing Toast helper.
  if (wrapped > 0)
  {
    Toast('↩ wrapped to start', 1200);
  }
  else if (wrapped < 0)
  {
    Toast('↪ wrapped to end', 1200);
  }

  state.swipelock  = 1;

  setTimeout(
    function()
    {
      state.swipelock  = 0;
    },
    150
  );

  } finally
  {
    changeimagebusy = false;
  }
}

// ====================================================================
// In-overlay preview of the things that are not pictures.
//
// The round trip this removes: on a phone, opening a README or a CSV
// from the file list meant downloading it and handing it to whichever
// app the OS thought owned the extension — which for `.md` is usually
// nothing, and for `.csv` is a spreadsheet that takes four seconds to
// start. The overlay is already open and already knows how to move
// between files; all it lacked was a surface that renders text.
//
// One request per view, and no caching: these are opened deliberately,
// one at a time, and a cache keyed by href would keep whole documents
// alive for the life of the tab to save a request the user is not going
// to repeat.

// Which document view is current, so a fast Next does not let a slow
// fetch paint the previous file over the new one when it lands.
var gSlideshowDocumentSeq = 0;

async function RenderSlideshowDocument(kind, href, displayname, previewhref, rawhref)
{
  let surface = E('.FullScreenDocument');

  if (!surface) { return; }

  let seq = ++gSlideshowDocumentSeq;

  // A playing audio/video element is not stopped by removing it from
  // the DOM on every browser, and a track from the file two items ago
  // still audible under the one on screen is worse than the flash of
  // silence between tracks.
  if (state.gSlideshowMediaElement)
  {
    state.gSlideshowMediaElement.pause();
    state.gSlideshowMediaElement = null;
  }

  surface.hidden    = false;
  surface.innerHTML = '';

  // Always present, whatever the kind. A browser that refuses to frame
  // the PDF, or a text file too large to preview, leaves the user one
  // click from the thing that always works.
  let header = document.createElement('div');

  header.className = 'DocumentPreviewHeader';
  header.innerHTML =
    '<span class="DocumentPreviewName">' + EncodeEntities(displayname) + '</span>'
    + '<a class="DocumentPreviewOpen" target="_blank" rel="noopener">Open in a new tab ↗</a>'
    + '<a class="DocumentPreviewDownload">' + EncodeEntities(T('Download')) + '</a>';

  let openlink = header.querySelector('.DocumentPreviewOpen');

  // setAttribute, not interpolation: the URL is already percent-encoded
  // and putting it through the HTML escaper as well would double-encode
  // it.
  if (openlink) { openlink.setAttribute('href', href); }

  // Download is its own explicit action; the row click only previews.
  let dllink = header.querySelector('.DocumentPreviewDownload');

  dllink.setAttribute('href', href + '?isattachment=1');
  dllink.setAttribute('download', displayname);

  // Edit is explicit too: the text view is read-only.
  if (kind === 'text' && state.canwrite !== false && rawhref && !state.slideshowbook)
  {
    let edit = document.createElement('button');

    edit.type        = 'button';
    edit.className   = 'LinkButton DocumentPreviewEdit';
    edit.textContent = T('Edit');
    edit.setAttribute('data-action', 'slide.editdoc');

    header.appendChild(edit);
  }

  surface.appendChild(header);

  if (kind === 'pdf')
  {
    let frame = document.createElement('iframe');

    frame.className = 'DocumentPreviewFrame';
    frame.setAttribute('title', displayname);
    frame.setAttribute('src', (previewhref || href) + SemanticFragment(state.gSemanticHits.get(rawhref), 'pdf'));

    surface.appendChild(frame);
    return;
  }

  // Video and audio, as a real element rather than a preview.
  // `controls` is native rather than built here — the platform's own
  // scrubber, volume and fullscreen button are better than anything
  // this overlay would draw, and `ended` is what drives the queue.
  if (kind === 'video' || kind === 'audio')
  {
    let media = document.createElement(kind);

    media.className = kind === 'video' ? 'DocumentPreviewVideo' : 'DocumentPreviewAudio';
    media.controls  = true;
    media.autoplay  = true;
    media.loop      = !!slideshowrepeat;
    // A semantic hit opens at its moment.
    media.src       = href + SemanticFragment(state.gSemanticHits.get(rawhref), kind);
    media.setAttribute('aria-label', displayname);
    media.addEventListener('ended', OnSlideshowMediaEnded);

    if (kind === 'video' && rawhref)
    {
      for (let candidate of SlideshowSubtitleCandidates(rawhref))
      {
        let track = document.createElement('track');

        track.kind  = 'subtitles';
        track.src   = candidate.src;
        track.label = candidate.label;

        if (candidate.lang) { track.srclang = candidate.lang; }
        if (!media.querySelector('track')) { track.default = true; }

        media.appendChild(track);
      }
    }

    surface.appendChild(media);

    state.gSlideshowMediaElement = media;

    UpdateSlideshowMediaSession(displayname);

    return;
  }

  let body = document.createElement('div');

  body.className   = 'DocumentPreviewBody';
  body.textContent = 'Loading…';

  surface.appendChild(body);

  let text      = '';
  let truncated = false;

  try
  {
    // Range rather than a whole-file GET: a preview must not pull a
    // 2 GB log into the tab to show its first screen. A server that
    // ignores the header answers 200 with everything, so the slice
    // below is what actually bounds it either way.
    let response = await fetch(href, {
      credentials: 'same-origin',
      headers:     { 'Range': 'bytes=0-' + (SLIDESHOW_TEXT_PREVIEW_BYTES - 1) }
    });

    if (!response.ok && response.status !== 206)
    {
      throw new Error('HTTP ' + response.status);
    }

    text = await response.text();

    if (text.length > SLIDESHOW_TEXT_PREVIEW_BYTES)
    {
      text      = text.slice(0, SLIDESHOW_TEXT_PREVIEW_BYTES);
      truncated = true;
    }
    else if (response.status === 206)
    {
      let range = response.headers.get('Content-Range') || '';
      let total = parseInt(range.slice(range.lastIndexOf('/') + 1), 10);

      truncated = isFinite(total) && total > text.length;
    }
  }
  catch (err)
  {
    if (seq !== gSlideshowDocumentSeq) { return; }

    body.textContent = T('Could not read this file') + ': ' + NetworkErrorMessage(err);
    return;
  }

  // A later file won the race while this one was downloading.
  if (seq !== gSlideshowDocumentSeq) { return; }

  body.innerHTML = '';
  body.appendChild(SlideshowDocumentContent(displayname, text));

  if (truncated)
  {
    let note = document.createElement('div');

    note.className   = 'DocumentPreviewTruncated';
    note.textContent =
      'Showing the first ' + HumanBytes(SLIDESHOW_TEXT_PREVIEW_BYTES)
      + ' — open the file in the code viewer or a new tab for the rest.';

    body.appendChild(note);
  }
}

// --------------------------------------------------------------------
// Builds the DOM for one previewed text file.
//
// Everything below is built with `textContent` and `createElement`. Not
// one branch turns the file's bytes into markup, which is the whole
// safety argument for previewing user content inside the app's own
// origin — and is why the Markdown rendering is a small closed set of
// transforms rather than a Markdown engine.
function SlideshowDocumentContent(displayname, text)
{
  let ext = SplitFileName(displayname)[1].toLowerCase();

  if (ext === 'csv' || ext === 'tsv')
  {
    return SlideshowDelimitedTable(text, ext === 'tsv' ? '\t' : ',');
  }

  if (ext === 'md' || ext === 'markdown')
  {
    return SlideshowMarkdown(text);
  }

  let pre = document.createElement('pre');

  pre.className   = 'DocumentPreviewText';
  pre.textContent = text;

  return pre;
}

// --------------------------------------------------------------------
// A delimited file as a table.
//
// Quote-aware, because a CSV exported from a spreadsheet routinely holds
// a comma inside a quoted cell, and a naive split() shreds exactly the
// files people most want to look at.
//
// Bounded at SLIDESHOW_TABLE_PREVIEW_ROWS: a table costs a DOM node per
// cell, and a hundred-thousand-row export would lock the tab up
// rendering a preview nobody is going to scroll to the end of.
var SLIDESHOW_TABLE_PREVIEW_ROWS = 500;

function SlideshowDelimitedTable(text, delimiter)
{
  let rows    = [];
  let row     = [];
  let field   = '';
  let inquote = false;

  for (let i = 0; i < text.length; i++)
  {
    let c = text[i];

    if (inquote)
    {
      if (c === '"')
      {
        // A doubled quote inside a quoted field is one literal quote.
        if (text[i + 1] === '"') { field += '"'; i++; }
        else                     { inquote = false; }
      }
      else
      {
        field += c;
      }

      continue;
    }

    if (c === '"')            { inquote = true; }
    else if (c === delimiter) { row.push(field); field = ''; }
    else if (c === '\n')      { row.push(field); field = ''; rows.push(row); row = []; }
    else if (c !== '\r')      { field += c; }

    if (rows.length > SLIDESHOW_TABLE_PREVIEW_ROWS) { break; }
  }

  if (field.length || row.length) { row.push(field); rows.push(row); }

  let table = document.createElement('table');

  table.className = 'DocumentPreviewTable';

  rows.slice(0, SLIDESHOW_TABLE_PREVIEW_ROWS).forEach(function(cells, index)
  {
    let tr = document.createElement('tr');

    for (let cell of cells)
    {
      // The first row is treated as a header. That is a guess, and it is
      // the same guess every spreadsheet makes; a file without one loses
      // nothing but bold text on its first line.
      let td = document.createElement(index === 0 ? 'th' : 'td');

      td.textContent = cell;

      tr.appendChild(td);
    }

    table.appendChild(tr);
  });

  if (rows.length > SLIDESHOW_TABLE_PREVIEW_ROWS)
  {
    let tr = document.createElement('tr');
    let td = document.createElement('td');

    td.className   = 'DocumentPreviewTruncated';
    td.textContent = '… ' + (rows.length - SLIDESHOW_TABLE_PREVIEW_ROWS) + ' more rows';

    tr.appendChild(td);
    table.appendChild(tr);
  }

  return table;
}

// --------------------------------------------------------------------
// The small, deliberately incomplete Markdown renderer.
//
// It handles headings, bullet and numbered lists, block quotes, fenced
// code and paragraphs, plus inline `code`, **bold** and *italic*. It
// does NOT handle links, images, tables or embedded HTML, and that is a
// decision rather than a gap: each of those either resolves a URL out of
// the document or injects markup, and what is being rendered is a file
// somebody else uploaded, inside the app's own origin, with the
// viewer's session attached.
//
// The inline pass works on text and produces ELEMENTS — it never builds
// an HTML string — so there is no path from file bytes to markup however
// the file is written.
function SlideshowMarkdown(text)
{
  let root = document.createElement('div');

  root.className = 'DocumentPreviewMarkdown';

  let lines     = text.split('\n');
  let list      = null;
  let fence     = null;
  let paragraph = null;

  for (let raw of lines)
  {
    let line = raw.replace(/\r$/, '');

    if (fence)
    {
      if (/^\s*```/.test(line)) { fence = null; continue; }

      fence.textContent += line + '\n';
      continue;
    }

    if (/^\s*```/.test(line))
    {
      paragraph = null;
      list      = null;

      let pre  = document.createElement('pre');
      let code = document.createElement('code');

      pre.className = 'DocumentPreviewCode';
      pre.appendChild(code);
      root.appendChild(pre);

      fence = code;
      continue;
    }

    if (!line.trim())
    {
      paragraph = null;
      list      = null;
      continue;
    }

    let heading = /^(#{1,6})\s+(.*)$/.exec(line);

    if (heading)
    {
      paragraph = null;
      list      = null;

      let h = document.createElement('h' + heading[1].length);

      SlideshowMarkdownInline(h, heading[2]);
      root.appendChild(h);
      continue;
    }

    let quote = /^>\s?(.*)$/.exec(line);

    if (quote)
    {
      paragraph = null;
      list      = null;

      let bq = document.createElement('blockquote');

      SlideshowMarkdownInline(bq, quote[1]);
      root.appendChild(bq);
      continue;
    }

    let bullet   = /^\s*[-*+]\s+(.*)$/.exec(line);
    let numbered = /^\s*\d+[.)]\s+(.*)$/.exec(line);

    if (bullet || numbered)
    {
      paragraph = null;

      let wanted = bullet ? 'UL' : 'OL';

      if (!list || list.tagName !== wanted)
      {
        list = document.createElement(bullet ? 'ul' : 'ol');
        root.appendChild(list);
      }

      let li = document.createElement('li');

      SlideshowMarkdownInline(li, (bullet || numbered)[1]);
      list.appendChild(li);
      continue;
    }

    list = null;

    if (!paragraph)
    {
      paragraph = document.createElement('p');
      root.appendChild(paragraph);
    }
    else
    {
      paragraph.appendChild(document.createTextNode(' '));
    }

    SlideshowMarkdownInline(paragraph, line);
  }

  return root;
}

// The inline pass: `code`, **bold**, *italic*. Appends nodes to `parent`
// rather than returning a string, so nothing in the file can become
// markup.
function SlideshowMarkdownInline(parent, text)
{
  // One pass, longest marker first, so `**` is never mistaken for two
  // `*`. Anything unmatched stays literal text — which is the right
  // outcome for a file that is not actually Markdown.
  let pattern = /(`[^`]+`)|(\*\*[^*]+\*\*)|(__[^_]+__)|(\*[^*]+\*)/g;
  let last    = 0;
  let match;

  while ((match = pattern.exec(text)) !== null)
  {
    if (match.index > last)
    {
      parent.appendChild(document.createTextNode(text.slice(last, match.index)));
    }

    let token = match[0];
    let node;

    if (token[0] === '`')
    {
      node = document.createElement('code');
      node.textContent = token.slice(1, -1);
    }
    else if (token.startsWith('**') || token.startsWith('__'))
    {
      node = document.createElement('strong');
      node.textContent = token.slice(2, -2);
    }
    else
    {
      node = document.createElement('em');
      node.textContent = token.slice(1, -1);
    }

    parent.appendChild(node);

    last = match.index + token.length;
  }

  if (last < text.length)
  {
    parent.appendChild(document.createTextNode(text.slice(last)));
  }
}

// ====================================================================
// Pinch-to-zoom + pan + swipe. Behaviour table:
//   1 finger, scale==1: existing swipe (next/prev/exit/delete).
//   1 finger, scale>1:  drag to pan the zoomed image.
//   2 fingers:          pinch to zoom (scale = startScale * dist/startDist).
//   double-tap:         reset zoom + pan to defaults.
//
// We branch on targetTouches.length at touchstart/touchmove time, not
// once at touchstart, so that picking up / putting down a second finger
// mid-gesture transitions cleanly between modes.
function PinchDistance(t1, t2)
{
  let dx = t1.pageX - t2.pageX;
  let dy = t1.pageY - t2.pageY;
  return Math.sqrt(dx * dx + dy * dy);
}

// ====================================================================
// Whether a gesture started inside the document preview surface.
//
// Every touch gesture the overlay defines — swipe to change file, drag
// to pan, pinch to zoom — is written for a picture that fills the
// screen and has no scrolling of its own. A document DOES scroll, and a
// swipe handler that calls preventDefault on it makes a README
// unreadable on the device this feature exists for. So the gestures are
// simply not applied there: the surface scrolls natively, and the
// toolbar and arrow keys still move between files.
function TouchIsInDocumentPreview(e)
{
  let target = e && e.target;

  return !!(target && target.closest && target.closest('.FullScreenDocument'));
}

function OnTouchStart(e)
{
  if (TouchIsInDocumentPreview(e)) { return; }

  touchAccumX = 0;
  touchAccumY = 0;

  if (e.targetTouches.length >= 2)
  {
    state.pinchstartdist  = PinchDistance(e.targetTouches[0], e.targetTouches[1]);
    state.pinchstartscale = state.zoomscale;
    e.preventDefault();
    return;
  }

  // Double-tap detection: two single-finger touchstarts within 300ms.
  let now = Date.now();

  if (state.zoomscale > 1 && now - state.lasttaptime < 300)
  {
    ResetZoom();
    state.lasttaptime = 0;
    e.preventDefault();
    return;
  }

  state.lasttaptime       = now;
  lasttouchx = e.targetTouches[0].pageX;
  lasttouchy = e.targetTouches[0].pageY;
  state.lastdragx         = e.targetTouches[0].pageX;
  state.lastdragy         = e.targetTouches[0].pageY;
}

// ====================================================================
function OnTouchMove(e)
{
  if (TouchIsInDocumentPreview(e)) { return; }

  // Pinch zoom: two fingers active.
  if (e.targetTouches.length >= 2)
  {
    let dist  = PinchDistance(e.targetTouches[0], e.targetTouches[1]);

    if (state.pinchstartdist > 0)
    {
      // Shared clamp and centre-snap — see SetSlideshowZoom. Snapping
      // the pan back at 1× is what lets the user resume swipe gestures
      // without a leftover offset.
      SetSlideshowZoom(state.pinchstartscale * (dist / state.pinchstartdist));
    }

    e.preventDefault();
    return;
  }

  if (state.swipelock)
  {
    return;
  }

  // Single finger when zoomed: pan the image instead of swiping.
  if (state.zoomscale > 1)
  {
    let dx  = e.targetTouches[0].pageX - state.lastdragx;
    let dy  = e.targetTouches[0].pageY - state.lastdragy;

    state.lastdragx = e.targetTouches[0].pageX;
    state.lastdragy = e.targetTouches[0].pageY;

    state.zoomtx += dx;
    state.zoomty += dy;

    ApplyImageTransform();

    e.preventDefault();
    return;
  }

  // Original swipe behaviour — accumulated threshold.
  let xdiff = e.targetTouches[0].pageX - lasttouchx;
  lasttouchx = e.targetTouches[0].pageX;

  let ydiff = e.targetTouches[0].pageY - lasttouchy;
  lasttouchy = e.targetTouches[0].pageY;

  touchAccumX += Math.abs(xdiff);
  touchAccumY += Math.abs(ydiff);

  // Only fire when accumulated distance exceeds threshold.
  var SWIPE_THRESHOLD = 60;

  if (touchAccumX > touchAccumY && touchAccumX >= SWIPE_THRESHOLD)
  {
    // Horizontal swipe — use last xdiff sign
    if (xdiff > 0)
    {
      ChangeImage(1);
    } else
    {
      ChangeImage(-1);
    }
    touchAccumX = 0;
    touchAccumY = 0;
  } else if (touchAccumY >= SWIPE_THRESHOLD)
  {
    // Vertical swipe — use last ydiff sign
    if (ydiff > 0)
    {
      ExitFullScreen();
    } else
    {
      // Delete-on-swipe-up: show undo toast instead of immediate delete
      var filepath = state.slideshowhrefs[state.slideshowposition];

      // Call DeleteImage() to perform the delete
      DeleteImage();

      // Show ToastHtml with undo link
      lastDeletedSlideshowPath = filepath;

      if (undoDeleteTimer)
      {
        clearTimeout(undoDeleteTimer);
      }

      ToastHtml(
        'Image deleted. <a data-action="slide.undodelete" style="text-decoration:underline; font-weight:bold; cursor:pointer;">Undo</a>',
        5000
      );

      // After 5s, clear the undo reference (delete is final)
      undoDeleteTimer = setTimeout(function() {
        lastDeletedSlideshowPath = null;
      }, 5000);
    }
    touchAccumX = 0;
    touchAccumY = 0;
  }

  e.preventDefault();
}

// ====================================================================
// Clear pinch state when the second finger lifts so a
// subsequent two-finger pinch starts from the current scale, not the
// previous gesture's start scale.
function OnTouchEnd(e)
{
  if (TouchIsInDocumentPreview(e)) { return; }

  if (e.targetTouches.length < 2)
  {
    state.pinchstartdist = 0;
  }
}

// ====================================================================
// Mouse-wheel zoom for desktop. Ctrl+wheel zooms in/out;
// plain wheel is left alone so it can scroll long file lists elsewhere.
function OnSlideshowWheel(e)
{
  if (!e.ctrlKey)
  {
    return;
  }

  e.preventDefault();

  SlideshowZoomBy(e.deltaY < 0 ? 1.15 : 1 / 1.15);
}

// ====================================================================
// Double-click to reset zoom (mouse equivalent of double-tap).
function OnSlideshowDblClick(e)
{
  if (state.zoomscale > 1)
  {
    ResetZoom();
    e.preventDefault();
  }
}

// ====================================================================
// Undo a slideshow delete — called from the undo ToastHtml link after
// a swipe-up delete. Restores the file via StreamAPI and re-inserts it
// into the slideshow hrefs list.
function UndoSlideshowDelete()
{
  var filepath = lastDeletedSlideshowPath;
  if (!filepath) return;

  lastDeletedSlideshowPath = null;
  if (undoDeleteTimer)
  {
    clearTimeout(undoDeleteTimer);
    undoDeleteTimer = null;
  }

  StreamAPI(
    '/_fileapi/undelete',
    { files: [filepath] },
    {
      onError: function(msg) { Toast('Undo failed: ' + msg, 5000, 'error'); }
    }
  ).then(function(exitcode) {
    if (exitcode === 0)
    {
      // Re-add to slideshow hrefs (before current position so user sees it)
      var idx = state.slideshowposition;
      state.slideshowhrefs.splice(idx, 0, filepath);
      // Remove from alreadydeleted set so it's not hidden in the file list
      var setIdx = alreadydeleted.indexOf(filepath);
      if (setIdx >= 0) alreadydeleted.splice(setIdx, 1);
      ChangeImage(0);
      Toast('Image restored.', 2000, 'success');
    }
  });
}

// ====================================================================
// EXIF caption for the slideshow.
//
// A phone's camera roll is a flat list of IMG_20240714_154233.jpg
// sorted by filename. The photo already knows when and where it was
// taken; nothing was reading it. Showing that under the image is what
// turns "picture 412 of 3000" into something you can navigate by.
//
// Metadata is fetched in ONE batch when the slideshow opens rather than
// per-image on navigation: the whole point of preloading neighbours is
// that → feels instant, and a round trip per keystroke would undo it.
// ====================================================================

// href -> { taken, lat, lon, camera }. Cleared whenever a new slideshow
// starts, so a second gallery cannot show the first one's captions.
var gPhotoMeta = {};

// ====================================================================
// Loads metadata for everything in the current slideshow.
//
// Failure is silent and total: no caption is a fine outcome, and a red
// toast over a photo viewer because a screenshot had no EXIF would be
// worse than the missing line it is reporting.
async function LoadSlideshowPhotoMeta()
{
  gPhotoMeta = {};

  let hrefs = state.slideshowhrefs || [];

  if (!hrefs.length)
  {
    return;
  }

  // The server bounds a batch at 512, so ask about no more than that.
  // The first 512 are the ones the user is about to look at.
  let files = hrefs.slice(0, 512).map(h => decodeURIComponent(h));

  let response = await API(
    '/_fileapi/photometa',
    { folder: '', files: files },
    { operationLabel: 'Reading photo details' }
  );

  if (!response || !response.photos)
  {
    return;
  }

  // Keyed by the same encoded href ChangeImage holds, so the lookup at
  // render time needs no normalization step to get subtly wrong.
  for (let i = 0; i < files.length; i++)
  {
    if (response.photos[files[i]])
    {
      gPhotoMeta[hrefs[i]] = response.photos[files[i]];
    }
  }

  UpdatePhotoCaption();
}

// ====================================================================
// Renders the caption for whatever image is showing.
function UpdatePhotoCaption()
{
  let caption = E('.SlideshowExif');

  if (!caption)
  {
    return;
  }

  let href = (state.slideshowhrefs || [])[state.slideshowposition];
  let meta = href ? gPhotoMeta[href] : null;

  if (!meta)
  {
    caption.innerHTML = '';
    caption.hidden = true;
    return;
  }

  let parts = [];

  if (meta.taken)
  {
    // Rendered in UTC because that is how it was parsed — the EXIF
    // field carries no zone, so the server reads it as UTC to keep the
    // same photo grouping into the same day on every machine. Passing
    // it through the viewer's local zone here would undo exactly that.
    let d = new Date(meta.taken * 1000);

    parts.push('📅 ' + d.toISOString().replace('T', ' ').substring(0, 16));
  }

  if (meta.camera)
  {
    parts.push('📷 ' + EncodeEntities(meta.camera));
  }

  if (typeof meta.lat === 'number' && typeof meta.lon === 'number')
  {
    // A tappable link rather than text. The coordinates were already
    // here and the one thing anybody wants from them is to see where
    // that is, which meant copying six numbers out by hand.
    //
    // OpenStreetMap because it needs no API key and no CSP change, and
    // `rel="noopener noreferrer"` because this opens a third-party site
    // — the referrer would otherwise carry this server's URL, which on
    // a LAN address is not sensitive and on a published one is.
    let lat = meta.lat.toFixed(4);
    let lon = meta.lon.toFixed(4);

    let url = 'https://www.openstreetmap.org/?mlat=' + encodeURIComponent(lat)
      + '&mlon=' + encodeURIComponent(lon) + '#map=15/' + encodeURIComponent(lat)
      + '/' + encodeURIComponent(lon);

    parts.push(
      '📍 <a class="SlideshowMapLink" target="_blank" rel="noopener noreferrer" href="'
      + EncodeEntities(url) + '" title="' + EncodeEntities(T('Show on a map')) + '">'
      + EncodeEntities(lat + ', ' + lon) + '</a>'
    );
  }

  caption.innerHTML = parts.join('<span class="SlideshowExifSep">·</span>');
  caption.hidden = !parts.length;
}

// ====================================================================
// Groups the current slideshow by capture day and reports the spread.
//
// A full "browse by day" view would be a second navigation model to
// build and maintain. This gives the same answer — which days this
// folder covers, and how many photos on each — without one, and it is
// enough to decide what to select.
function ShowPhotoDays()
{
  let days = {};
  let undated = 0;

  for (let href of (state.slideshowhrefs || []))
  {
    let meta = gPhotoMeta[href];

    if (!meta || !meta.taken)
    {
      undated++;
      continue;
    }

    let key = new Date(meta.taken * 1000).toISOString().substring(0, 10);

    days[key] = (days[key] || 0) + 1;
  }

  let keys = Object.keys(days).sort();

  if (!keys.length)
  {
    Toast('None of these photos record a capture date', 4000, 'error');
    return;
  }

  let rows = keys.map(function(k)
  {
    return `<tr><th>${EncodeEntities(k)}</th><td>${days[k]} ${PluralWord(days[k], 'photo', 'photos')}</td></tr>`;
  });

  if (undated)
  {
    rows.push(`<tr><th>—</th><td>${undated} with no date</td></tr>`);
  }

  Popup(
    `<div class="Pad50 whiteb Bordered Raised">
      <h2>Photos by day</h2>
      <table class="Pad50">${rows.join('')}</table>
    </div>`
  );
}

RegisterActions({
  'slideshow.days': function(e, el) { ShowPhotoDays(); CloseThisPopup(el); },
});

// ====================================================================
// Copy the displayed photo to the system clipboard.
//
// Three things about this are not obvious.
//
// **It copies the file, not the view.** Zoom, pan and rotation are all
// reset by ChangeImage on every navigation — they are a way of looking
// at the photo for a moment, not an edit — so baking them into the
// clipboard bytes would hand out a picture that exists nowhere. This
// matches the neighbouring Download button, which fetches the original.
//
// **PNG is the only format worth asking for.** The clipboard's image
// flavour is `image/png` on every platform that has one; Chrome refuses
// `image/jpeg` outright. So a PNG source is copied byte-for-byte and
// everything else is re-encoded. That re-encode is also where an
// animated GIF loses its animation and a 12 MP JPEG becomes a much
// larger PNG — both are what every OS screenshot tool does, and both
// beat refusing.
//
// **`navigator.clipboard` does not exist on plain HTTP.** It is
// gated on a secure context, and an unsecured server (the one case
// still served over plain http now that TLS is default for secured
// servers) is reached at http://192.168.x.x — where a button that
// quietly did nothing would be indistinguishable from a broken one.
// The unavailable case therefore says which of the two reasons applies
// rather than failing silently.
async function SlideshowClipboardPng(href)
{
  // Same-origin and almost always a cache hit: the browser fetched
  // these bytes moments ago to paint the background-image, and
  // PreloadSlideshowImage warmed the neighbours for the same reason.
  let response = await fetch(AppURL(href), { credentials: 'same-origin' });

  if (!response.ok)
  {
    throw new Error('the server answered ' + response.status);
  }

  let blob = await response.blob();

  // A PNG source is handed over untouched — no re-encode, no colour
  // profile dropped, and none of the size a 12 MP photo gains on its
  // way through a canvas. Screenshots are the common case here and
  // they are already PNG.
  if (blob.type === 'image/png')
  {
    return blob;
  }

  return EncodeUrlAsPng(href);
}

// Re-encodes the displayed photo as PNG, the only image flavour the
// system clipboard takes on any platform.
//
// It decodes from the image's OWN url rather than from the blob above,
// and both halves of that are deliberate.
//
// **No `blob:` URL**, because the browse page ships
// `img-src 'self' data:` (src/features/page.shiba) and a blob URL is
// neither — the load is refused by the page's own policy, which
// presents as an image that never fires `load`. Pointing at the
// same-origin url the slideshow is already displaying satisfies
// `'self'` and costs nothing, since those bytes are in the cache.
//
// **An `<img>`, not `createImageBitmap`**, because an `<img>` applies
// the JPEG's EXIF orientation by default — `image-orientation:
// from-image` has been the CSS default everywhere for years — so a
// portrait phone photo reaches the clipboard upright, the same result
// ImageMagick's `-auto-orient` gets server-side. `createImageBitmap`
// ignores the tag unless passed `imageOrientation: 'from-image'`,
// which Safari did not support until 16.
function EncodeUrlAsPng(href)
{
  return new Promise(
    function(resolve, reject)
    {
      let img = new Image();

      img.onload = function()
      {
        let canvas = document.createElement('canvas');

        canvas.width  = img.naturalWidth  || img.width;
        canvas.height = img.naturalHeight || img.height;

        // An SVG with no intrinsic size decodes but measures zero, and
        // a zero-sized canvas throws rather than producing a blob.
        if (!canvas.width || !canvas.height)
        {
          reject(new Error('the image reports no pixel size'));
          return;
        }

        canvas.getContext('2d').drawImage(img, 0, 0);

        canvas.toBlob(
          function(png)
          {
            if (png)
            {
              resolve(png);
            }
            else
            {
              reject(new Error('the browser could not encode it as PNG'));
            }
          },
          'image/png'
        );
      };

      img.onerror = function()
      {
        reject(new Error('the browser could not decode this image'));
      };

      img.src = AppURL(href);
    }
  );
}

export function CopyImageToClipboard()
{
  let href = (state.slideshowhrefs || [])[state.slideshowposition];

  if (!href)
  {
    return;
  }

  if (!navigator.clipboard || !navigator.clipboard.write
    || typeof ClipboardItem === 'undefined')
  {
    Toast(
      window.isSecureContext === false
        ? 'Copying images needs a secure page. This server is being '
          + 'served over plain HTTP, and browsers only allow clipboard '
          + 'access over HTTPS or on localhost.'
        : 'This browser cannot copy images to the clipboard.',
      6000,
      'error'
    );

    return;
  }

  // The ClipboardItem is built around the PENDING promise and handed to
  // write() in the same turn as the click. Safari requires that — it
  // ties clipboard access to the user gesture, and an `await` before
  // write() drops the gesture and the copy is refused. Chrome and
  // Firefox accept a promise here too, so there is one code path.
  // A rejection inside SlideshowClipboardPng surfaces as a rejected
  // write(), which is why there is only one error handler.
  navigator.clipboard.write(
    [new ClipboardItem({ 'image/png': SlideshowClipboardPng(href) })]
  ).then(
    function()
    {
      Toast('Copied image to the clipboard', 1500, 'success');
    },
    function(error)
    {
      Toast(
        'Could not copy the image: ' + ((error && error.message) || error),
        5000,
        'error'
      );
    }
  );
}

// ====================================================================
// Delegated actions for the slideshow control bar (see 00a_actions.js).
//
// Every one is wrapped by SlideshowCommand, which drops focus from the
// pressed control before running it. The controls are real <button>s
// now, and a focused button consumes Space and Enter natively — so
// without the blur, clicking ▶ and then pressing Space would toggle
// playback TWICE: once from the button's own activation, once from
// OnHotkey. Blurring also lets the bar auto-hide again after a click.
export function SlideshowCommand(fn)
{
  return function(e, el)
  {
    if (el && el.blur)
    {
      el.blur();
    }

    return fn(e, el);
  };
}

RegisterAction('slide.random',      SlideshowCommand(() => RandomImage()));
RegisterAction('slide.rotateleft',  SlideshowCommand(() => RotateImage(-1)));
RegisterAction('slide.rotateright', SlideshowCommand(() => RotateImage(1)));
RegisterAction('slide.favorite',    SlideshowCommand(() => AddFavoriteFile()));
RegisterAction('slide.copy',        SlideshowCommand(() => CopyImageToClipboard()));
RegisterAction('slide.download',    SlideshowCommand(() => DownloadImage()));
RegisterAction('slide.editdoc',     SlideshowCommand(function()
{
  let href = state.slideshowhrefs[state.slideshowposition];

  if (!href) { return; }

  let path = decodeURIComponent(href);

  ExitFullScreen(E('.FullScreenImage'));
  EditFile(path);
}));
RegisterAction('slide.edit',        SlideshowCommand(() => EditImage()));
RegisterAction('slide.goto',        SlideshowCommand(() => GoToImage()));
RegisterAction('slide.prev',        SlideshowCommand(() => ChangeImage(-1)));
RegisterAction('slide.next',        SlideshowCommand(() => ChangeImage(1)));
RegisterAction('slide.delete',      SlideshowCommand(() => DeleteImage()));
RegisterAction('slide.playpause',   SlideshowCommand(() => ToggleSlideshowPlay()));
RegisterAction('slide.zoomin',      SlideshowCommand(() => SlideshowZoomBy(1.25)));
RegisterAction('slide.zoomout',     SlideshowCommand(() => SlideshowZoomBy(1 / 1.25)));
RegisterAction('slide.zoomreset',   SlideshowCommand(() => ResetSlideshowView()));
RegisterAction('slide.info',        SlideshowCommand(() => ToggleSlideshowInfo()));
RegisterAction('slide.repeat',      SlideshowCommand(() => ToggleSlideshowRepeat()));
RegisterAction('slide.help',        SlideshowCommand(() => ShowSlideshowHelp()));
RegisterAction('slide.undodelete',  () => UndoSlideshowDelete());

RegisterAction(
  'slide.rate',
  SlideshowCommand(function(e, el)
  {
    SetSlideshowRating(parseInt(el.getAttribute('data-rating'), 10));
  })
);

// The interval <select> is a change, not a click — see the
// data-change-action row in 00a_actions.js.
RegisterAction(
  'slide.interval',
  function(e, el)
  {
    SetSlideshowInterval(parseInt(el.value, 10));
  }
);
