import { RegisterActions } from '../00a_actions.js';
import { E, SplitFileName, TimeDiffString, UTCToLocal } from '../03_utils.js';
import { html, HTMLString, raw } from '../04_dom.js';
import { API } from '../05_api.js';
import { FormatTableSize } from '../15_render.js';
import {
  EntryDisplayName, EntryHref, FileEntryVisual, FileListEmptyStateHTML,
  GetVisibleEntries, GRID_VIRTUALIZE_MIN, GridViewport, RenderFiles, SemanticTitleAttr,
  VisibleEntryCount,
} from '../16_panes.js';
import { SlideshowOpensInCurrentTab } from '../09_slideshow.js';
import { IsAlternateViewMode, ViewModeById, ViewRowHeight } from '../16a_viewmodes.js';
import { state } from '../state.js';

// ====================================================================
// The renderers for the twelve alternate view modes (16a_viewmodes.js
// owns the table and the picker). On demand: PaintFileList loads this
// bundle before the first paint in one of these modes.
// ====================================================================

// Which bands are collapsed, by kind slug. Deliberately NOT persisted:
// it describes the folder you are looking at, and restoring it days
// later in a different folder would hide files with no visible cause.
var gCollapsedBands = {};

// ====================================================================
// Shared row material
// ====================================================================

// The order bands appear in, and the label each one carries. Folders
// first for the same reason the ordinary listing puts them first.
var VIEW_KIND_ORDER = [
  ['dir',          'Folders'],
  ['image',        'Images'],
  ['video',        'Videos'],
  ['audio',        'Audio'],
  ['document',     'Documents'],
  ['spreadsheet',  'Spreadsheets'],
  ['presentation', 'Presentations'],
  ['book',         'Books'],
  ['archive',      'Archives'],
  ['source',       'Source code'],
  ['text',         'Text'],
  ['webpage',      'Web pages'],
  ['executable',   'Programs'],
  ['unknown',      'Other']
];

// --------------------------------------------------------------------
// Flatten the two arrays into the per-row facts every mode needs, in the
// listing's own order, skipping hidden entries exactly as the ordinary
// renderer does.
//
// This is where the alternate modes and the ordinary one agree about
// what a row IS — same display name, same href, same classification —
// so a file cannot appear under one name in one view and another name in
// another.
function AlternateViewEntries(dirs, files, basepath)
{
  let out = [];

  // Shared with the ordinary listing's filtering (see GetVisibleEntries
  // in 16_panes.js): the hidden-file test and the instant-search filter
  // — the latter lowercasing a string per entry — used to be re-run
  // here on every repaint on top of whatever the ordinary path had
  // already paid for the same listing.
  let vis = GetVisibleEntries(dirs, files);

  for (let r of vis.dirs)
  {
    let name = EntryDisplayName(r);

    out.push({
      entry:      r,
      basepath:   basepath,
      name:       name,
      href:       EntryHref(basepath, name),
      isdir:      true,
      kind:       'dir',
      fileclass:  'Directory',
      icon:       r.filename.endsWith('.deleted') ? '⛔' : '📂',
      size:       0,
      modified:   r.modified
    });
  }

  for (let r of vis.files)
  {
    let name   = EntryDisplayName(r);
    let visual = FileEntryVisual(r, basepath, name);
    let href   = EntryHref(basepath, name);

    if (state.oneclickdownload)
    {
      href += '?isattachment=1';
    }

    out.push({
      entry:      r,
      basepath:   basepath,
      name:       name,
      href:       href,
      isdir:      false,
      kind:       visual.kind,
      fileclass:  visual.fileclass,
      icon:       visual.icon,
      ismedia:    visual.ismedia,
      size:       r.size || 0,
      modified:   r.modified
    });
  }

  return out;
}

// --------------------------------------------------------------------
// The date cell, honouring the relative-time sort modes the ordinary
// listing already supports.
function AlternateDateText(row)
{
  return state.currentsort.includes('diff')
    ? TimeDiffString(row.modified)
    : UTCToLocal(row.modified);
}

// --------------------------------------------------------------------
// The three row controls. Emitted by every mode, because they are how a
// row is selected, range-selected and acted on — a mode that dropped
// them would be a view you cannot do anything from.
function AlternateRowMenuHTML()
{
  return html`<div class="FileMenu">
  <div class="MenuElement" role="button" tabindex="0" title="File actions menu" data-action="row.menu">☰</div>
  <div class="SelectBox" role="button" tabindex="0" title="Toggle selection" data-action="row.select">☐</div>
  <div class="SelectToHereBox" role="button" tabindex="0" title="Select all from previous selection to here" data-action="row.selecttohere">📍</div>
</div>`;
}

// --------------------------------------------------------------------
// The opening tag shared by every alternate row: the classes other code
// finds rows by, the drag flag, the href and the name.
// `action` overrides the row's default click behaviour. Only Filmstrip
// uses it: its cells are real links to the file, and clicking one must
// move the preview rather than navigate away from the folder.
function AlternateRowOpenHTML(row, extraclass, selection, action)
{
  let classes = 'FileEntry AltRow '
    + (row.isdir ? 'Directory' : 'File ' + row.fileclass)
    + (row.isdir ? '' : ' ' + row.entryextension)
    + (selection && selection.has(row.name) ? ' Selected' : '')
    + (extraclass ? ' ' + extraclass : '');

  let openaction = '';

  if (action)
  {
    openaction = raw(' data-action="' + action + '"');
  } else if (!row.isdir && state.oneclickopen)
  {
    openaction = raw(' data-action="file.openthis"');
  }

  // Same rule as the list and grid rows: a picture, a video or a sound plays
  // here in the overlay, and every other file opens in a tab of its own.
  let targetattr = (!row.isdir && !SlideshowOpensInCurrentTab(row.name))
    ? ' target="_blank" rel="noopener"' : '';

  return html`<a class="${raw(classes)}" draggable="true" href="${raw(row.href)}"${raw(targetattr)} data-name="${row.name}"${raw(SemanticTitleAttr(row.basepath, row.name))}${openaction}>`;
}

// ====================================================================
// The windowed row builder — Ledger, Weight Map, Kind Bands, Chronicle
// and Signal all render through this.
// ====================================================================

// How much extra to render beyond the viewport so a fast scroll does not
// expose blank space before the next repaint lands. Pixels rather than
// rows, because the modes differ in row height.
var ALT_OVERSCAN_PX = 400;

// --------------------------------------------------------------------
// Build the item list for a mode: a flat sequence of rows, with section
// headers interleaved for the two grouping modes. Each item carries its
// own height so the spacer pads can be computed exactly.
function AlternateViewItems(rows, mode, def)
{
  let items = [];

  if (mode === 'bands')
  {
    let groups = {};

    for (let r of rows)
    {
      (groups[r.kind] = groups[r.kind] || []).push(r);
    }

    for (let pair of VIEW_KIND_ORDER)
    {
      let kind  = pair[0];
      let group = groups[kind];

      if (!group)
      {
        continue;
      }

      let bytes = 0;

      for (let r of group)
      {
        bytes += r.size;
      }

      items.push({
        type:       'band',
        kind:       kind,
        label:      pair[1],
        count:      group.length,
        bytes:      bytes,
        collapsed:  !!gCollapsedBands[kind],
        h:          def.headheight
      });

      if (gCollapsedBands[kind])
      {
        continue;
      }

      for (let r of group)
      {
        items.push({ type: 'row', row: r, h: ViewRowHeight(def) });
      }
    }

    return items;
  }

  if (mode === 'chron')
  {
    // Sorted by time regardless of the active sort: a chronicle in name
    // order would show bucket headings that do not describe the rows
    // under them.
    let sorted = rows.slice().sort((a, b) => b.modified - a.modified);
    let now    = Date.now() / 1000;
    let last   = null;

    let buckets = [
      ['Today',      1],
      ['Yesterday',  2],
      ['This week',  8],
      ['This month', 32],
      ['Older',      Infinity]
    ];

    for (let r of sorted)
    {
      let days  = (now - r.modified) / 86400;
      let label = 'Older';

      for (let b of buckets)
      {
        if (days < b[1])
        {
          label = b[0];
          break;
        }
      }

      if (label !== last)
      {
        items.push({ type: 'bucket', label: label, h: def.headheight });
        last = label;
      }

      items.push({ type: 'row', row: r, h: ViewRowHeight(def) });
    }

    return items;
  }

  for (let r of rows)
  {
    items.push({ type: 'row', row: r, h: ViewRowHeight(def) });
  }

  return items;
}

// --------------------------------------------------------------------
// The sticky column header, for the modes that have columns.
function AlternateHeaderHTML(mode)
{
  function arrow(asc, desc)
  {
    if (state.currentsort === asc)  { return html`<span class="SortArrow">↑</span>`; }
    if (state.currentsort === desc) { return html`<span class="SortArrow">↓</span>`; }

    return html`<span class="SortArrow SortArrowInactive">↕</span>`;
  }

  if (mode === 'ledger' || mode === 'weight')
  {
    return html`
<div class="AltHeader">
  <div></div>
  <div></div>
  <button type="button" data-action="sort.togglefilename">Name ${arrow('filename', 'filenamedesc')}</button>
  <button type="button" data-action="sort.togglesize">Size ${arrow('size', 'sizedesc')}</button>
  <button type="button" data-action="sort.togglemodified">Modified ${arrow('modified', 'modifieddesc')}</button>
  <div></div>
</div>`;
  }

  return html``;
}

// --------------------------------------------------------------------
// One rendered item.
function AlternateItemHTML(item, mode, selection, scale)
{
  if (item.type === 'band')
  {
    return html`
<div class="AltBand Kind-${raw(item.kind)}${item.collapsed ? ' AltBandClosed' : ''}" role="button" tabindex="0" data-action="view.band" data-band="${item.kind}" aria-expanded="${item.collapsed ? 'false' : 'true'}">
  <span class="AltCaret">▼</span>
  <span class="AltBandLabel">${item.label}</span>
  <span class="AltBandCount">${item.count}</span>
  <span class="AltBandTotal">${item.kind === 'dir' ? '' : FormatTableSize(item.bytes)}</span>
</div>`;
  }

  if (item.type === 'bucket')
  {
    return html`<div class="AltBucket">${item.label}</div>`;
  }

  let row = item.row;

  if (mode === 'ledger')
  {
    return html`${AlternateRowOpenHTML(row, '', selection)}
  <div class="AltRail Kind-${raw(row.kind)}"></div>
  <div class="AltGlyph Kind-${raw(row.kind)}">${raw(row.icon)}</div>
  <div class="FileName">${row.name}</div>
  <div class="FileSize">${row.isdir ? '' : FormatTableSize(row.size)}</div>
  <div class="Modified">${AlternateDateText(row)}</div>
  ${AlternateRowMenuHTML()}
</a>`;
  }

  if (mode === 'weight')
  {
    // Linear, as a share of the largest file in the folder.
    //
    // A log scale was tried first and is wrong for the question this
    // mode answers. Log compares ORDERS OF MAGNITUDE, so a 1 KB file
    // beside a 39 KB one drew a 62% bar — two thirds of the width for
    // 2.5% of the bytes. Someone looking for what to delete would read
    // that as "these are comparable", which is the opposite of true.
    //
    // Linear's supposed flaw — one huge file flattening every other bar
    // — is the correct signal: if one file is most of the folder, the
    // rest genuinely are not worth reclaiming. ncdu and WinDirStat both
    // draw it this way.
    let pct = 0;

    if (!row.isdir && row.size > 0 && scale > 0)
    {
      // A floor of 1%, so the smallest file still shows a sliver rather
      // than an empty cell that reads as "unknown".
      pct = Math.max(1, Math.min(100, (row.size / scale) * 100));
    }

    let cell = row.isdir
      ? html`<div class="AltBar AltBarGhost"><i></i><span>—</span></div>`
      : html`<div class="AltBar"><i style="width:${raw(pct.toFixed(1))}%"></i><span>${FormatTableSize(row.size)}</span></div>`;

    return html`${AlternateRowOpenHTML(row, '', selection)}
  <div class="AltRail Kind-${raw(row.kind)}"></div>
  <div class="AltGlyph Kind-${raw(row.kind)}">${raw(row.icon)}</div>
  <div class="FileName">${row.name}</div>
  ${cell}
  <div class="Modified">${AlternateDateText(row)}</div>
  ${AlternateRowMenuHTML()}
</a>`;
  }

  if (mode === 'bands')
  {
    return html`${AlternateRowOpenHTML(row, 'AltBandRow', selection)}
  <div class="AltRail Kind-${raw(row.kind)}"></div>
  <div class="FileName">${row.name}</div>
  <div class="FileSize">${row.isdir ? '' : FormatTableSize(row.size)}</div>
  <div class="Modified">${AlternateDateText(row)}</div>
  ${AlternateRowMenuHTML()}
</a>`;
  }

  if (mode === 'chron')
  {
    return html`${AlternateRowOpenHTML(row, '', selection)}
  <div class="AltTime">${raw(AlternateClockText(row.modified))}</div>
  <div class="AltRail Kind-${raw(row.kind)}"></div>
  <div class="AltGlyph Kind-${raw(row.kind)}">${raw(row.icon)}</div>
  <div class="FileName">${row.name}</div>
  <div class="FileSize">${row.isdir ? '' : FormatTableSize(row.size)}</div>
  ${AlternateRowMenuHTML()}
</a>`;
  }

  // signal
  return html`${AlternateRowOpenHTML(row, '', selection)}
  <div class="AltHeat" style="opacity:${raw(AlternateAgeOpacity(row.modified))}"></div>
  <div class="AltGlyph Kind-${raw(row.kind)}">${raw(row.icon)}</div>
  <div class="FileName">${row.name}</div>
  <div class="AltLate">${row.isdir ? '' : FormatTableSize(row.size) + '  ·  '}${AlternateDateText(row)}</div>
  ${AlternateRowMenuHTML()}
</a>`;
}

// --------------------------------------------------------------------
// Clock text for the Chronicle spine. Local time, matching UTCToLocal's
// convention so the two never disagree by a timezone.
function AlternateClockText(timestamp)
{
  let d = new Date(timestamp * 1000);

  return String(d.getHours()).padStart(2, '0')
    + ':'
    + String(d.getMinutes()).padStart(2, '0');
}

// --------------------------------------------------------------------
// Recency as a single-hue ramp: one ordered dimension, so "older" reads
// as "fainter" rather than as a different colour the reader has to
// decode against a key.
function AlternateAgeOpacity(timestamp)
{
  let days = (Date.now() / 1000 - timestamp) / 86400;

  if (days < 1)   { return '1'; }
  if (days < 3)   { return '0.72'; }
  if (days < 8)   { return '0.48'; }
  if (days < 32)  { return '0.28'; }
  if (days < 200) { return '0.14'; }

  return '0.06';
}

// --------------------------------------------------------------------
// Which list element this render is for. The inactive pane is identified
// by its path, exactly as the card/grid path does it.
function AlternateViewContainer(basepath)
{
  return (state.gDualPane && basepath === state.gOtherPath)
    ? E('.FileListInactive')
    : E('.FileList');
}

// ====================================================================
// Entry point, called by BuildFileListHTML.
// ====================================================================
export function BuildAlternateViewHTML(dirs, files, basepath, mode, scrollTop, selection)
{
  let def = ViewModeById(mode);

  if (!def)
  {
    return '';
  }

  if (!VisibleEntryCount(dirs, files))
  {
    return FileListEmptyStateHTML();
  }

  let rows = AlternateViewEntries(dirs, files, basepath);

  // The extension is used as a row class by the ordinary listing, so
  // carry it here too rather than letting the two disagree about which
  // classes a row has.
  for (let r of rows)
  {
    r.entryextension = r.isdir ? '' : SplitFileName(r.entry.filename)[1].toLowerCase();
  }

  // The picture modes lay out their own cells rather than uniform rows,
  // so they are dispatched before the row-windowing arithmetic below.
  if (def.family === 'grid' || def.family === 'tiles')
  {
    EnsureModeData(mode, rows, basepath);

    if (mode === 'sheet')
    {
      return HTMLString(BuildContactSheetHTML(rows, selection));
    }

    if (mode === 'icon')
    {
      return HTMLString(BuildCropGridHTML(rows, selection));
    }

    if (mode === 'cards')
    {
      return HTMLString(BuildCardsHTML(rows, selection));
    }

    if (mode === 'adaptive')
    {
      return HTMLString(BuildAdaptiveHTML(rows, selection));
    }

    if (mode === 'mosaic')
    {
      return HTMLString(BuildMosaicHTML(rows, selection));
    }

    if (mode === 'filmstrip')
    {
      return HTMLString(BuildFilmstripHTML(rows, basepath, selection));
    }

    // Justified packs rows to the container's measured width, so it is
    // the one mode that must be told how wide it is.
    let container = AlternateViewContainer(basepath);
    let width     = container ? container.clientWidth : 0;

    return HTMLString(BuildJustifiedHTML(rows, basepath, selection, width));
  }

  let items = AlternateViewItems(rows, mode, def);

  // Weight Map normalises against the largest file in THIS folder, so
  // the bars answer "big compared to what is here" — the question being
  // asked while looking at one folder.
  let scale = 0;

  if (mode === 'weight')
  {
    for (let r of rows)
    {
      if (!r.isdir && r.size > scale)
      {
        scale = r.size;
      }
    }
  }

  // ------------------------------------------------------------------
  // Window the item list.
  //
  // Below the threshold every item is rendered and `content-visibility`
  // in index.css carries the cost, exactly as the card grid does — the
  // pads only earn their complexity on folders that are slow today.
  // ------------------------------------------------------------------
  let total   = items.length;
  let offsets = new Array(total);
  let height  = 0;

  for (let i = 0; i < total; i++)
  {
    offsets[i] = height;
    height    += items[i].h;
  }

  let start = 0;
  let end   = total;

  if (total >= GRID_VIRTUALIZE_MIN)
  {
    let container = AlternateViewContainer(basepath);

    if (container)
    {
      let viewport = GridViewport(container);
      let top      = (scrollTop === undefined || scrollTop === null)
        ? viewport.top
        : scrollTop;

      let first = top - ALT_OVERSCAN_PX;
      let last  = top + viewport.height + ALT_OVERSCAN_PX;

      while (start < total && offsets[start] + items[start].h < first)
      {
        start++;
      }

      end = start;

      while (end < total && offsets[end] < last)
      {
        end++;
      }
    }
  }

  let visible = [];

  for (let i = start; i < end; i++)
  {
    visible.push(AlternateItemHTML(items[i], mode, selection, scale));
  }

  let toppad = offsets[start] || 0;
  let botpad = height - (end < total ? offsets[end] : height);

  // The row and header heights reach CSS as custom properties so index.css
  // never restates a number this file already owns.
  let vars = '--vm-row:' + ViewRowHeight(def) + 'px;'
    + '--vm-head:' + (def.headheight || 28) + 'px';

  return HTMLString(html`${AlternateHeaderHTML(mode)}
<div class="AltBody" style="${raw(vars)}">
  <div class="VirtualPad" style="height:${raw(String(toppad))}px"></div>
  ${visible}
  <div class="VirtualPad" style="height:${raw(String(Math.max(0, botpad)))}px"></div>
</div>`);
}

// ====================================================================
// Data two picture modes need and the listing does not carry
// ====================================================================
//
// Justified Rows needs each photo's true proportions, and Mosaic needs
// its star rating. Neither is in `getfolders`, and neither can be
// recovered from the tile: thumbnails are generated `256x256^` with
// `-extent`, a hard square crop, so `naturalWidth` is always 256 and
// says nothing about the source.
//
// Both are therefore fetched once per folder, cached, and the listing
// repainted when they land. The mode renders immediately with whatever
// is known — a default shape, an unrated tile — because a gallery that
// shows nothing until a second request completes is worse than one that
// settles a moment later.
//
// The repaint is the part that has to be careful: it is triggered from a
// response, and it re-renders the mode that issued the request. A fetch
// that ran on every paint would therefore never stop. `gModeDataDone`
// records the (kind, folder) pairs already asked for, so each is asked
// exactly once and a repaint only happens when something new arrived.

// Aspect ratio (width / height) by root-relative path.
var gModeAspects = {};

// Star rating 0–5 by root-relative path.
var gModeRatings = {};

// "kind\0folder" for every request already issued.
var gModeDataDone = {};

// Shape assumed for a photo whose real proportions are not known yet, or
// could not be read. 3:2 is the most common camera frame.
var DEFAULT_ASPECT = 1.5;

// Video has no entry in the dimension store at all — `photometa` reads
// image headers, and a container format states its frame size somewhere
// a header read will not find. 16:9 is the overwhelmingly common shape
// and a far better guess for a clip than the stills default.
var DEFAULT_VIDEO_ASPECT = 16 / 9;

// --------------------------------------------------------------------
// The proportions to lay a tile out at: measured where known, and the
// best available guess where not.
function ModeAspectOrDefault(basepath, row)
{
  return ModeAspect(basepath, row.name)
    || (row.kind === 'video' ? DEFAULT_VIDEO_ASPECT : DEFAULT_ASPECT);
}

// One request may ask about at most this many files, matching the
// server's own MAX_EXIF_BATCH. A folder larger than this gets its first
// slice measured and the rest laid out at the default shape.
var MODE_META_BATCH = 512;

// --------------------------------------------------------------------
function ModeDataKey(basepath, name)
{
  return (basepath === '/' ? '' : basepath) + '/' + name;
}

// --------------------------------------------------------------------
// Ask for whatever the active mode needs and has not got. Returns
// nothing; the repaint happens when the answer arrives.
function EnsureModeData(mode, rows, basepath)
{
  let def = ViewModeById(mode);

  if (!def || !def.needs)
  {
    return;
  }

  let token = def.needs + '\0' + basepath;

  if (gModeDataDone[token])
  {
    return;
  }

  gModeDataDone[token] = 1;

  if (def.needs === 'aspect')
  {
    FetchModeAspects(rows, basepath);
  } else if (def.needs === 'rating')
  {
    FetchModeRatings(basepath);
  }
}

// --------------------------------------------------------------------
async function FetchModeAspects(rows, basepath)
{
  let wanted = [];

  for (let r of rows)
  {
    if (r.kind === 'image' && wanted.length < MODE_META_BATCH)
    {
      wanted.push(r.name);
    }
  }

  if (!wanted.length)
  {
    return;
  }

  let response = await API('/_fileapi/photometa', {
    folder: basepath,
    files:  wanted
  });

  let photos = (response && response.photos) ? response.photos : {};
  let learned = 0;

  for (let name of Object.keys(photos))
  {
    let meta = photos[name];

    if (meta && meta.w > 0 && meta.h > 0)
    {
      gModeAspects[ModeDataKey(basepath, name)] = meta.w / meta.h;
      learned++;
    }
  }

  // Repaint only on new information. Without this a folder of formats
  // whose dimensions cannot be read would repaint once for nothing on
  // every visit, and the guard above is the only thing preventing that
  // from being every paint.
  if (learned && IsAlternateViewMode(state.filedisplaymode))
  {
    RenderFiles();
  }
}

// --------------------------------------------------------------------
async function FetchModeRatings(basepath)
{
  let response = await API('/_fileapi/phototags', {
    action: 'folder',
    folder: basepath
  });

  let photos = (response && response.photos) ? response.photos : {};
  let learned = 0;

  for (let name of Object.keys(photos))
  {
    let rating = photos[name] ? photos[name].rating : 0;

    if (rating > 0)
    {
      gModeRatings[ModeDataKey(basepath, name)] = rating;
      learned++;
    }
  }

  if (learned && IsAlternateViewMode(state.filedisplaymode))
  {
    RenderFiles();
  }
}

// --------------------------------------------------------------------
function ModeAspect(basepath, name)
{
  return gModeAspects[ModeDataKey(basepath, name)] || 0;
}

// --------------------------------------------------------------------
function ModeRating(basepath, name)
{
  return gModeRatings[ModeDataKey(basepath, name)] || 0;
}

// ====================================================================
// The picture modes
// ====================================================================

// --------------------------------------------------------------------
// A star strip, shown only when there is a rating to show — an empty
// row of outlines on every tile would be noise on the majority that
// carry no opinion at all.
function ModeStarsHTML(rating)
{
  if (!(rating > 0))
  {
    return '';
  }

  return html`<div class="AltStars">${'★'.repeat(Math.min(5, rating))}</div>`;
}

// --------------------------------------------------------------------
// The tile body shared by every picture mode: the thumbnail for media,
// a large glyph for everything else.
function ModeTileArtHTML(row)
{
  return row.ismedia
    ? html`<div class="AltTileArt">${raw(row.icon)}</div>`
    : html`<div class="AltTileArt AltTileGlyph Kind-${raw(row.kind)}">${raw(row.icon)}</div>`;
}

// --------------------------------------------------------------------
// Crop Grid — square cells, `object-fit: cover`, name on hover.
function BuildCropGridHTML(rows, selection)
{
  let cells = rows.map(r => html`${AlternateRowOpenHTML(r, 'AltTile AltCropTile', selection)}
  ${ModeTileArtHTML(r)}
  ${ModeStarsHTML(ModeRating(r.basepath, r.name))}
  <div class="AltTileCap">${r.name}</div>
  ${AlternateRowMenuHTML()}
</a>`);

  return html`<div class="AltSheetGrid AltCropGrid">${cells}</div>`;
}

// --------------------------------------------------------------------
// Captioned Cards — a 16:10 preview with the name, size and date always
// legible beneath it. The direct answer to the old thumbnail view's
// worst property: a gallery in which nothing is labelled cannot be used
// the moment two shots look alike.
function BuildCardsHTML(rows, selection)
{
  let cells = rows.map(r => html`${AlternateRowOpenHTML(r, 'AltCard', selection)}
  <div class="AltCardShot">
    ${ModeTileArtHTML(r)}
    ${ModeStarsHTML(ModeRating(r.basepath, r.name))}
  </div>
  <div class="AltCardMeta">
    <div class="FileName">${r.name}</div>
    <div class="AltCardSub">${r.isdir ? '' : FormatTableSize(r.size) + '  ·  '}${AlternateDateText(r)}</div>
  </div>
  ${AlternateRowMenuHTML()}
</a>`);

  return html`<div class="AltCardGrid">${cells}</div>`;
}

// --------------------------------------------------------------------
// Adaptive — media takes a 2×2 tile, everything else a single-height
// chip, in one grid. The folder stays whole: the sidecar, the contract
// and the encode log are all still present, just not pretending to be
// pictures.
function BuildAdaptiveHTML(rows, selection)
{
  // Tiles first, chips after.
  //
  // `grid-auto-flow: dense` backfills the single cells a row of 2×2
  // tiles leaves at its edge, which is the whole idea — but only if the
  // chips come after something to backfill. Left in listing order the
  // folders and text files came FIRST, every 2×2 tile then jumped to
  // the next row that could hold it, and the result was a page of
  // holes that read as a broken layout rather than a deliberate one.
  let ordered = rows.filter(r => r.ismedia).concat(rows.filter(r => !r.ismedia));

  let cells = ordered.map(r => r.ismedia
    ? html`${AlternateRowOpenHTML(r, 'AltTile AltBigTile', selection)}
  ${ModeTileArtHTML(r)}
  ${ModeStarsHTML(ModeRating(r.basepath, r.name))}
  <div class="AltTileCap">${r.name}</div>
  ${AlternateRowMenuHTML()}
</a>`
    : html`${AlternateRowOpenHTML(r, 'AltChip', selection)}
  <span class="AltChipGlyph Kind-${raw(r.kind)}">${raw(r.icon)}</span>
  <span class="FileName">${r.name}</span>
  ${AlternateRowMenuHTML()}
</a>`);

  return html`<div class="AltAdaptiveGrid">${cells}</div>`;
}

// --------------------------------------------------------------------
// Mosaic — tile area from the star rating the tags sidecar already
// holds. Your own judgement, made spatial.
//
// Degrades to a plain grid in an unrated folder rather than inventing an
// ordering: with no ratings every tile is 1×1, which is Crop Grid.
function BuildMosaicHTML(rows, selection)
{
  let cells = rows.map(r =>
  {
    let rating = ModeRating(r.basepath, r.name);
    let span   = '';

    if (r.ismedia && rating >= 5)
    {
      span = ' AltSpan3';
    } else if (r.ismedia && rating === 4)
    {
      span = ' AltSpan2';
    }

    return html`${AlternateRowOpenHTML(r, 'AltTile AltMosaicTile' + span, selection)}
  ${ModeTileArtHTML(r)}
  ${ModeStarsHTML(rating)}
  <div class="AltTileCap">${r.name}</div>
  ${AlternateRowMenuHTML()}
</a>`;
  });

  return html`<div class="AltMosaicGrid">${cells}</div>`;
}

// --------------------------------------------------------------------
// Justified Rows — classic linear partition. Tiles keep their true
// aspect ratio and are scaled to a shared row height, then the row is
// stretched to the container width exactly. Nothing cropped, nothing
// letterboxed.
//
// The trailing partial row keeps the target height instead of
// justifying: three photos stretched across a full width read as
// "these are the important ones", which is a claim the layout has no
// business making.
var JUSTIFIED_TARGET_HEIGHT = 170;
var JUSTIFIED_GAP = 3;

function BuildJustifiedHTML(rows, basepath, selection, width)
{
  let media = rows.filter(r => r.ismedia);
  let other = rows.filter(r => !r.ismedia);

  let avail = (width > 120 ? width : 900) - 8;
  let out   = [];
  let row   = [];
  let sum   = 0;

  function flush(height)
  {
    if (!row.length)
    {
      return;
    }

    let cells = row.map(r =>
    {
      let ratio = ModeAspectOrDefault(basepath, r);
      let w     = height * ratio;

      return html`${AlternateRowOpenHTML(r, 'AltTile AltJustTile', selection)}
  <div class="AltJustBox" style="width:${raw(w.toFixed(1))}px;height:${raw(height.toFixed(1))}px">
    ${ModeTileArtHTML(r)}
    ${ModeStarsHTML(ModeRating(basepath, r.name))}
    <div class="AltTileCap">${r.name}</div>
  </div>
  ${AlternateRowMenuHTML()}
</a>`;
    });

    out.push(html`<div class="AltJustRow">${cells}</div>`);

    row = [];
    sum = 0;
  }

  for (let r of media)
  {
    row.push(r);
    sum += ModeAspectOrDefault(basepath, r);

    let usable = avail - JUSTIFIED_GAP * (row.length - 1);

    if (usable / sum < JUSTIFIED_TARGET_HEIGHT)
    {
      flush(usable / sum);
    }
  }

  flush(JUSTIFIED_TARGET_HEIGHT);

  return html`<div class="AltJustified">${out}</div>${ModeStripHTML(other, selection)}`;
}

// --------------------------------------------------------------------
// Filmstrip — a scrolling strip of thumbnails beside one large preview.
//
// The focused entry is remembered by NAME rather than by index: the
// listing is re-sorted, filtered and repainted underneath this, and an
// index would silently come to mean a different photo.
var gFilmstripFocus = '';

// --------------------------------------------------------------------
// The big preview.
//
// This is the one place the browse page shows a picture large, and it
// must NOT reuse the row's tile. A thumbnail is generated `256x256^`
// with `-extent` — a hard square crop at a fixed 256 px — so it is both
// cropped and soft at any size above a stamp, and `max-width: 100%` on a
// 256 px image never grows it at all: the preview rendered at 256 px
// however tall its box was. Choosing between two similar frames, which
// is the entire point of this mode, cannot be done from that.
//
// So an image loads the image. Video keeps the thumbnail — there is no
// still to load, and the file itself is not something <img> can draw.
function FilmPreviewHTML(row)
{
  if (row.kind !== 'image')
  {
    return html`${raw(row.icon)}`;
  }

  // EntryHref rather than row.href: under one-click-download the row's
  // href carries `?isattachment=1`, which would make the server send
  // the preview as a download instead of a picture.
  let full = EntryHref(row.basepath, row.name);

  // Two fallbacks deep. `thumb.fallback` replaces the element with its
  // `data-fallback` markup, so handing it the tile means a format the
  // browser cannot decode but ImageMagick could thumbnail (HEIC, some
  // TIFFs) still shows something — and the tile carries its own
  // fallback to the 🖼️ glyph after that.
  return html`<img alt="" draggable="false" decoding="async" src="${full}"
    data-error-action="thumb.fallback" data-fallback="${row.icon}">`;
}

function BuildFilmstripHTML(rows, basepath, selection)
{
  let media = rows.filter(r => r.ismedia);
  let other = rows.filter(r => !r.ismedia);

  if (!media.length)
  {
    return ModeStripHTML(rows, selection);
  }

  let focused = media.find(r => r.name === gFilmstripFocus) || media[0];

  // The cell's own action focuses the preview, and the row controls sit
  // inside it. That nesting is safe because OnSelect/OnFileMenu cancel
  // the bubble, and the delegated dispatcher stops walking once they do
  // — so reaching for the menu does not also move the preview.
  let cells = media.map(r => html`${AlternateRowOpenHTML(r, 'AltFilmCell' + (r === focused ? ' AltFilmFocus' : ''), selection, 'view.film')}
  ${ModeTileArtHTML(r)}
  <div class="AltFilmName">${r.name}</div>
  ${AlternateRowMenuHTML()}
</a>`);

  let rating = ModeRating(basepath, focused.name);

  return html`<div class="AltFilm">
  <div class="AltFilmStrip">${cells}</div>
  <div class="AltFilmPreview">
    <div class="AltFilmBig">${FilmPreviewHTML(focused)}</div>
    <div class="AltFilmInfo">
      <span class="AltFilmTitle">${focused.name}</span>
      <span class="AltFilmMeta">${FormatTableSize(focused.size)}</span>
      <span class="AltFilmMeta">${AlternateDateText(focused)}</span>
      ${rating ? html`<span class="AltFilmMeta AltFilmStars">${'★'.repeat(Math.min(5, rating))}</span>` : ''}
      <span class="AltFilmMeta">${media.indexOf(focused) + 1} / ${media.length}</span>
    </div>
  </div>
</div>${other.length ? ModeStripHTML(other, selection) : ''}`;
}

// --------------------------------------------------------------------
// Filmstrip is the one mode whose height is not a function of its
// content: it draws ONE picture, and a picture drawn small is exactly
// what this mode exists to avoid. So the box takes whatever is left
// below it, measured after paint rather than written down in CSS — the
// toolbar above it wraps at narrow widths and the pane layout moves it
// again, so its top edge is not a constant anyone could state. The
// `height` in index.css stays as the value before this has run.
var FILM_GAP_PX    = 10;
var FILM_MIN_PX    = 260;

export function SizeFilmstrip(root)
{
  let scope = root && root.querySelectorAll ? root : document;

  for (let film of scope.querySelectorAll('.AltFilm'))
  {
    let list = film.closest('.FileList, .FileListInactive');

    // Which box the strip may fill depends on who scrolls. In
    // single-pane mode the DOCUMENT scrolls past .FileList, so the limit
    // is the window; in dual-pane each list is its own scroll container
    // under a max-height, so the limit is that box. Asking for the
    // computed overflow is what tells the two apart without this
    // function having to know that gDualPane exists.
    let usable;
    let style = list ? getComputedStyle(list) : null;

    if (style && style.overflowY === 'auto')
    {
      // Its declared max-height, NOT its current clientHeight. A pane's
      // list is `flex: 1` inside a pane whose own height comes from its
      // content, so the height measured now is partly a function of the
      // film already in it — sizing from that lets every repaint drift
      // off the last one, and it did: two panes of identical geometry
      // settled at 446px and 508px. The cap does not move when the film
      // does, which is the whole property needed here.
      let cap = parseFloat(style.maxHeight);

      usable = (isFinite(cap) ? cap : list.clientHeight)
        - parseFloat(style.paddingTop)
        - parseFloat(style.paddingBottom)
        - FILM_GAP_PX;
    }
    else
    {
      // Distance from the top of the DOCUMENT, not of the viewport.
      // That is what makes the measurement stable: it does not move when
      // the page is scrolled, so the height we assign can never feed
      // back into the number it was computed from.
      let top = film.getBoundingClientRect().top + (window.scrollY || 0);
      let bar = document.body.classList.contains('HasSelectionBar')
        ? SelectionBarHeight()
        : 0;

      usable = window.innerHeight - top - bar - FILM_GAP_PX;
    }

    film.style.height = Math.max(FILM_MIN_PX, Math.round(usable)) + 'px';

    ScrollFilmFocusIntoView(film);
  }
}

// --------------------------------------------------------------------
// The selection bar is `position: fixed` over the bottom of the
// viewport, so the space underneath it is not usable even though the
// document believes it is.
function SelectionBarHeight()
{
  let bar = E('.SelectionBottomBar');

  return bar ? bar.offsetHeight || 0 : 0;
}

// --------------------------------------------------------------------
// Centre the focused thumbnail in the strip. The container's scroll
// position is lost on every repaint (the mode re-emits its whole
// innerHTML), and a taller strip makes the focused cell easier to lose
// off the bottom, not harder.
//
// Deliberately not `scrollIntoView`: that walks every scrollable
// ancestor, and in single-pane mode the outermost one is the window —
// so recentring the strip would also jump the page.
function ScrollFilmFocusIntoView(film)
{
  let strip = film.querySelector('.AltFilmStrip');
  let focus = film.querySelector('.AltFilmFocus');

  if (!strip || !focus)
  {
    return;
  }

  let stripbox = strip.getBoundingClientRect();
  let focusbox = focus.getBoundingClientRect();

  // The narrow layout turns the strip on its side (see index.css), so
  // which axis to centre on is a property of the current layout rather
  // than of the mode.
  if (strip.scrollHeight > strip.clientHeight)
  {
    let at = focusbox.top - stripbox.top + strip.scrollTop;

    strip.scrollTop = Math.max(0, at - (strip.clientHeight - focusbox.height) / 2);
  }

  if (strip.scrollWidth > strip.clientWidth)
  {
    let at = focusbox.left - stripbox.left + strip.scrollLeft;

    strip.scrollLeft = Math.max(0, at - (strip.clientWidth - focusbox.width) / 2);
  }
}

// --------------------------------------------------------------------
// The compact listing the picture modes put non-media entries in, so a
// folder is never shown as fewer files than it holds.
function ModeStripHTML(rows, selection)
{
  if (!rows.length)
  {
    return html``;
  }

  let list = rows.map(r => html`${AlternateRowOpenHTML(r, 'AltStripRow', selection)}
  <div class="AltRail Kind-${raw(r.kind)}"></div>
  <div class="AltGlyph Kind-${raw(r.kind)}">${raw(r.icon)}</div>
  <div class="FileName">${r.name}</div>
  <div class="FileSize">${r.isdir ? '' : FormatTableSize(r.size)}</div>
  <div class="Modified">${AlternateDateText(r)}</div>
  ${AlternateRowMenuHTML()}
</a>`);

  return html`<div class="AltStripHead">Everything else — ${rows.length}</div>
<div class="AltStrip">${list}</div>`;
}

// ====================================================================
// Contact Sheet
// ====================================================================

// Photos and video become a dense tile grid; everything else keeps a
// compact row underneath it.
//
// This is deliberately NOT the current thumbnail view's bargain. That
// one hides non-media outright (index.css), so a folder of raw files
// shows its photos and silently omits the sidecars sitting beside them —
// a gallery that is wrong about what the folder contains.
//
// Not windowed: the tile grid's column count is a measured property of
// the container, and the pad arithmetic here is per-item. Tiles carry
// `content-visibility` instead, which is the same fallback the card grid
// relies on below its own threshold.
function BuildContactSheetHTML(rows, selection)
{
  let media = [];
  let other = [];

  for (let r of rows)
  {
    (r.ismedia ? media : other).push(r);
  }

  let tiles = media.map(r => html`${AlternateRowOpenHTML(r, 'AltTile', selection)}
  <div class="AltTileArt">${raw(r.icon)}</div>
  ${ModeStarsHTML(ModeRating(r.basepath, r.name))}
  <div class="AltTileCap">${r.name}</div>
  ${AlternateRowMenuHTML()}
</a>`);

  return html`
${media.length ? html`<div class="AltSheetGrid">${tiles}</div>` : ''}
${ModeStripHTML(other, selection)}`;
}

// Actions that exist only inside markup this module renders.
RegisterActions({
  // Focusing a filmstrip thumbnail. Registered on the CELL rather than
  // relying on the anchor's href, because the cell is a real link to the
  // file — clicking it must move the preview, not navigate away.
  'view.film': function(e, el)
  {
    let row = el.closest ? el.closest('.AltFilmCell') : null;

    if (!row)
    {
      return;
    }

    e.preventDefault();

    gFilmstripFocus = row.getAttribute('data-name') || '';

    RenderFiles();
  },

  // Bands collapse in place: the band's rows are removed from the
  // rendered window, so the pad arithmetic has to be redone. Repainting
  // through RenderFiles is what does that — toggling a class alone would
  // leave the spacers reserving height for rows that are no longer shown.
  'view.band': function(e, el)
  {
    let kind = el.getAttribute('data-band');

    if (!kind)
    {
      return;
    }

    if (gCollapsedBands[kind])
    {
      delete gCollapsedBands[kind];
    } else
    {
      gCollapsedBands[kind] = 1;
    }

    RenderFiles();
  }
});
