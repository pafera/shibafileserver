import { RegisterActions } from './00a_actions.js';
import { T } from './00b_i18n.js';
import { ApplyPaneStateToURL, LoadUIState, SaveUIState } from './01_state.js';
import { html, HTMLString, raw } from './04_dom.js';
import { CloseThisPopup, Popup } from './06_popup.js';
import { RenderActionToolbar } from './15_render.js';
import { RenderFiles } from './16_panes.js';
import { state } from './state.js';

// ====================================================================
// Alternate file-list view modes, and the picker that chooses between
// them.
//
// Owns: VIEW_MODES, the picker popup and SetViewMode. The builder for
// every mode other than `list` is in lazy/16b_viewmodes_render.js (the
// on-demand bundle, see 00c_lazy.js); `list`, the card / dual-pane
// table, stays in 16_panes.js because the geometry in the rest of that
// file is written around it.
//
// Thirteen modes: `list`, six listings (Ledger, Weight Map, Kind Bands,
// Contact Sheet, Chronicle, Signal) and six picture views (Crop Grid,
// Justified Rows, Captioned Cards, Adaptive, Filmstrip, Mosaic).
//
// Everything here emits the SAME row contract as 16_panes.js:
//
//   <a class="FileEntry …" draggable="true" href data-name>
//
// with `.Directory` or `.File`, the file-type class, and `.Selected`
// stamped from the selection model. That contract is not decoration —
// ApplySelectionToDOM, RowName, the drag handlers, the row menu and
// GetSelectedFilePaths all find rows by `a.FileEntry` and identify them
// by `data-name`. A mode that emitted its own markup instead would look
// right and then quietly fail to be selectable, draggable or deletable.
//
// Windowing here uses the SPACER-PAD scheme (two `.VirtualPad` divs)
// rather than the dual-pane table's absolute positioning, so rows stay
// in normal flow and `position: sticky` keeps working for the band and
// bucket headers. Absolute positioning would have made those headers
// impossible, which is most of the point of those two modes.
//
// Row heights are declared HERE and pushed into CSS as custom
// properties, never restated in index.css. The pad arithmetic is only
// correct if the height JS assumes is the height CSS applies, and two
// copies of a number is exactly how that stops being true.

// --------------------------------------------------------------------
// Every selectable view, in the order the picker shows them.
//
// `rowheight` / `headheight` are pixels, and are the single statement of
// each mode's geometry. `family` says which builder runs: 'legacy' is
// handled by 16_panes.js, 'rows' by the windowed row builder here, and
// 'grid' / 'tiles' by the tile builders below, which lay out their own
// cells and are not row-windowed.
//
// `group` only sorts the picker into sections. Thirteen unlabelled
// choices is a wall; three labelled groups of one, six and six is a
// menu.
//
// `icon` is Crop Grid. It kept the id deliberately rather than becoming
// a fourteenth mode beside the old thumbnail view: every saved
// preference, every `?view=icon` URL and the `v` hotkey continue to
// mean "show me the pictures", and no migration code exists to get
// wrong. What changed is what that draws — the old view letterboxed
// each thumbnail into a 12em cell with `object-fit: contain`, hid the
// filename outright and, in dual-pane, hid every non-media entry, so a
// folder of raw files showed its photos and silently omitted the
// sidecars beside them.
var VIEW_MODES = [
  {
    id:         'list',
    name:       'List',
    blurb:      'The standard listing — icon, name, size and date.',
    family:     'legacy',
    group:      'classic',

    // The mode a fresh install starts in, and the one every other mode
    // is an alternative TO. Marked in the picker so the way back is
    // named rather than something the reader has to remember.
    isdefault:  1
  },
  {
    id:         'ledger',
    name:       'Ledger',
    blurb:      'Compact rows with a colour rail. Fits over twice as many files on screen.',
    family:     'rows',
    group:      'list',
    rowheight:  26
  },
  {
    id:         'weight',
    name:       'Weight Map',
    blurb:      'Draws each file’s size as a bar, so the big ones stand out.',
    family:     'rows',
    group:      'list',
    rowheight:  28
  },
  {
    id:         'bands',
    name:       'Kind Bands',
    blurb:      'Groups files by type into sections you can collapse.',
    family:     'rows',
    group:      'list',
    rowheight:  25,
    headheight: 30
  },
  {
    id:         'sheet',
    name:       'Contact Sheet',
    blurb:      'A dense photo grid, with everything else listed underneath.',
    family:     'grid',
    group:      'list'
  },
  {
    id:         'chron',
    name:       'Chronicle',
    blurb:      'Groups by when things changed — today, this week, earlier.',
    family:     'rows',
    group:      'list',
    rowheight:  26,
    headheight: 26
  },
  {
    id:         'signal',
    name:       'Signal',
    blurb:      'Names get the room. Age shows as a colour edge; badges mark only what is unusual.',
    family:     'rows',
    group:      'list',
    rowheight:  30
  },
  {
    id:         'icon',
    name:       'Crop Grid',
    blurb:      'Square tiles filled edge to edge. The densest way to see the pictures.',
    family:     'tiles',
    group:      'icon'
  },
  {
    id:         'justified',
    name:       'Justified Rows',
    blurb:      'Every photo at its true shape — nothing cropped, nothing letterboxed.',
    family:     'tiles',
    group:      'icon',
    needs:      'aspect'
  },
  {
    id:         'cards',
    name:       'Captioned Cards',
    blurb:      'A preview with the name, size and date always readable underneath.',
    family:     'tiles',
    group:      'icon'
  },
  {
    id:         'adaptive',
    name:       'Adaptive',
    blurb:      'Photos and video large; everything else a compact chip beside them.',
    family:     'tiles',
    group:      'icon'
  },
  {
    id:         'filmstrip',
    name:       'Filmstrip',
    blurb:      'A strip of thumbnails beside one big preview, for picking between similar shots.',
    family:     'tiles',
    group:      'icon'
  },
  {
    id:         'mosaic',
    name:       'Mosaic',
    blurb:      'Your highest-rated photos take the biggest tiles.',
    family:     'tiles',
    group:      'icon',
    needs:      'rating'
  }
];

// Sections the picker groups the thirteen modes into, in order.
var VIEW_MODE_GROUPS = [
  ['classic', ''],
  ['list',    'Listings'],
  ['icon',    'Pictures']
];


// --------------------------------------------------------------------
export function ViewModeById(id)
{
  for (let m of VIEW_MODES)
  {
    if (m.id === id)
    {
      return m;
    }
  }

  return null;
}

// --------------------------------------------------------------------
// The height of one row of `def`, in pixels.
//
// index.css gives the row controls a 44px floor under this same media
// query. A row of 25-30px would clip them and stack each row's controls
// over the next one's, so there every mode gets a row that holds them.
var TOUCH_ROWS_QUERY = '(pointer: coarse), (max-width: 480px)';
var TOUCH_ROW_HEIGHT = 46;

export function ViewRowHeight(def)
{
  let touch = window.matchMedia && window.matchMedia(TOUCH_ROWS_QUERY).matches;

  return touch ? TOUCH_ROW_HEIGHT : (def.rowheight || 26);
}

// The height is written into the markup, so a window that crosses the
// query needs a new paint.
export function WatchViewRowHeight()
{
  let mq = window.matchMedia && window.matchMedia(TOUCH_ROWS_QUERY);

  if (mq && mq.addEventListener)
  {
    mq.addEventListener('change', function()
    {
      if (IsAlternateViewMode(state.filedisplaymode)) { RenderFiles(); }
    });
  }
}

// --------------------------------------------------------------------
// True for a mode this file renders, i.e. anything but `list`.
// An unknown id answers false so a stale URL or localStorage value falls
// back to the original renderer rather than to a blank pane.
export function IsAlternateViewMode(mode)
{
  let found = ViewModeById(mode);

  return !!found && found.family !== 'legacy';
}

// --------------------------------------------------------------------
// Put the container into exactly one mode.
//
// Every mode class is removed before the current one is added, because a
// container that kept `.ViewBands` while rendering Ledger rows would lay
// the new rows out under the old mode's rules — and the mode classes are
// what carry the grid/block display switch.
export function ApplyViewModeClasses(container, mode)
{
  if (!container)
  {
    return;
  }

  for (let m of VIEW_MODES)
  {
    if (m.family !== 'legacy')
    {
      container.classList.remove('View' + m.id);
    }
  }

  // `.IconView` is deliberately not applied any more. It carried the old
  // letterboxed thumbnail grid's rules, which Crop Grid replaced — the
  // class now selects nothing, and stamping it would suggest otherwise.
  container.classList.toggle('AlternateView', IsAlternateViewMode(mode));

  if (IsAlternateViewMode(mode))
  {
    container.classList.add('View' + mode);
  }
}

// ====================================================================
// The picker
// ====================================================================

// --------------------------------------------------------------------
// A miniature of each layout, built from divs rather than an image or an
// SVG so it inherits the live theme: the preview of a mode is drawn with
// the same tokens the mode itself will use, and cannot go stale against
// a theme added later.
function ViewModePreviewHTML(id)
{
  // Empty spans for tiles, which are solid blocks.
  function bars(n, cls)
  {
    let out = [];

    for (let i = 0; i < n; i++)
    {
      out.push(raw('<span class="' + cls + '"></span>'));
    }

    return out;
  }

  // Rows carry a name bar, so a row reads as a row rather than as an
  // empty rectangle the same shade as the header above it.
  function lines(n, cls)
  {
    let out = [];

    for (let i = 0; i < n; i++)
    {
      out.push(raw('<span class="' + cls + '"><b></b></span>'));
    }

    return out;
  }

  if (id === 'list')
  {
    return html`<div class="VPRows">${
      [0, 1, 2, 3].map(() => html`<span class="VPCard"><i></i><b></b></span>`)
    }</div>`;
  }

  if (id === 'icon')
  {
    return html`<div class="VPGrid VPGridTight">${bars(9, 'VPTile')}</div>`;
  }

  if (id === 'justified')
  {
    // Uneven widths within each row is the whole point of this one.
    let plan = [[38, 24, 34], [22, 46, 28], [30, 30, 36]];

    return html`<div class="VPJust">${
      plan.map(r => html`<span class="VPJustRow">${
        r.map(w => html`<span class="VPTile" style="width:${w}%"></span>`)
      }</span>`)
    }</div>`;
  }

  if (id === 'cards')
  {
    return html`<div class="VPCardGrid">${
      [0, 1, 2, 3].map(() => html`<span class="VPMiniCard"><i></i><b></b></span>`)
    }</div>`;
  }

  if (id === 'adaptive')
  {
    return html`<div class="VPAdapt">
      <span class="VPTile VPBig"></span>
      <span class="VPTile VPBig"></span>
      ${bars(4, 'VPMiniChip')}
    </div>`;
  }

  if (id === 'filmstrip')
  {
    return html`<div class="VPFilm">
      <span class="VPFilmStrip">${bars(4, 'VPTile')}</span>
      <span class="VPTile VPFilmBig"></span>
    </div>`;
  }

  if (id === 'mosaic')
  {
    return html`<div class="VPMosaic">
      <span class="VPTile VPM2"></span>
      ${bars(6, 'VPTile')}
    </div>`;
  }

  if (id === 'ledger')
  {
    return html`<div class="VPRows VPTight">${
      [0, 1, 2, 3, 4, 5].map(i => html`<span class="VPLine VPK${i % 4}"><i></i><b></b><u></u></span>`)
    }</div>`;
  }

  if (id === 'weight')
  {
    let widths = [90, 55, 34, 70, 20, 44];

    return html`<div class="VPRows VPTight">${
      widths.map((w, i) => html`<span class="VPLine VPK${i % 4}"><i></i><b></b><u style="width:${w}%"></u></span>`)
    }</div>`;
  }

  if (id === 'bands')
  {
    return html`<div class="VPRows VPTight">
      <span class="VPBand VPK0"><b></b></span>
      ${lines(2, 'VPLine VPIndent')}
      <span class="VPBand VPK1"><b></b></span>
      ${lines(2, 'VPLine VPIndent')}
      <span class="VPBand VPK2"><b></b></span>
    </div>`;
  }

  if (id === 'sheet')
  {
    return html`<div class="VPSheet">
      <div class="VPGrid VPGridDense">${bars(8, 'VPTile')}</div>
      ${bars(2, 'VPLine')}
    </div>`;
  }

  if (id === 'chron')
  {
    return html`<div class="VPRows VPTight">
      <span class="VPBucket"></span>
      ${lines(2, 'VPLine VPTimed')}
      <span class="VPBucket"></span>
      ${lines(3, 'VPLine VPTimed')}
    </div>`;
  }

  if (id === 'signal')
  {
    let heats = [1, 0.7, 0.45, 0.28, 0.14];

    return html`<div class="VPRows">${
      heats.map((o, i) => html`<span class="VPLine VPSignal"><i style="opacity:${o}"></i><b></b>${
        i % 2 ? raw('<em></em>') : ''
      }</span>`)
    }</div>`;
  }

  return html``;
}

// --------------------------------------------------------------------
// The mode picker. Modelled on ShowThemePicker: a grid of previews the
// user recognises by shape, not a list of names they would have to try
// one at a time to understand.
export function ChooseView()
{
  function swatch(m)
  {
    return html`
<div class="ViewSwatch${m.id === state.filedisplaymode ? ' ViewSwatchActive' : ''}" data-viewid="${m.id}" data-action="view.swatch" role="button" tabindex="0">
  <div class="ViewSwatchPreview">${ViewModePreviewHTML(m.id)}</div>
  <div class="ViewSwatchLabel">${m.name}${m.isdefault ? html`<span class="ViewSwatchDefault">Default</span>` : ''}</div>
  <div class="ViewSwatchBlurb">${m.blurb}</div>
</div>`;
  }

  let sections = VIEW_MODE_GROUPS.map(function(group)
  {
    let members = VIEW_MODES.filter(m => (m.group || 'list') === group[0]);

    if (!members.length)
    {
      return '';
    }

    return html`<div class="ViewPickerSection">
  ${group[1] ? html`<h3>${group[1]}</h3>` : ''}
  <div class="ViewSwatchGrid">${members.map(swatch)}</div>
</div>`;
  });

  Popup(
    HTMLString(html`
<div class="ViewPicker Pad50">
  <div class="ViewPickerHeader">
    <h2>🎴 Choose a view</h2>
    <button type="button" class="LinkButton" data-action="popup.close">${T('Done')}</button>
  </div>
  ${sections}
</div>`),
    {
      width:      '52em',
      maxHeight:  '90vh'
    }
  );
}

// --------------------------------------------------------------------
// An explicit pick sticks to this folder (bounded map).
export function RememberFolderView(id)
{
  if (state.gDualPane) { return; }

  let map  = LoadUIState('folderViews', {});
  let keys = Object.keys(map);

  if (keys.length >= 200 && !(state.currentpath in map)) { delete map[keys[0]]; }

  map[state.currentpath] = id;
  SaveUIState('folderViews', map);
}

// --------------------------------------------------------------------
export function SetViewMode(id)
{
  if (!ViewModeById(id))
  {
    return;
  }

  if (id !== 'icon')
  {
    state.gLastListMode = id;
  }

  state.filedisplaymode = id;

  SaveUIState('viewMode', id);
  RememberFolderView(id);

  // A mode change always repaints, in both pane layouts.
  //
  // Toggling a class is never sufficient: the modes emit DIFFERENT
  // MARKUP (table rows, cards, tiles, banded rows) and, where they do
  // share markup, different geometry — icon mode's 12em rows against
  // card mode's auto height, and each alternate mode's own row pitch. A
  // virtualized list has to be re-measured and re-windowed for the mode
  // it is entering; leaving the previous mode's row-height pin and
  // spacer heights in place lays the list out against numbers that no
  // longer describe it.
  //
  // RenderFiles goes through PaintFileList, which does that measurement
  // and applies the mode classes itself.
  RenderFiles();

  // The toolbar's View button names the active mode and marks itself
  // when that is not the default, so it has to be re-emitted on every
  // change — not only in dual-pane, where it used to be redrawn purely
  // because the breadcrumb hrefs carry the pane query string.
  RenderActionToolbar();

  if (state.gDualPane)
  {
    ApplyPaneStateToURL();
  }
}

RegisterActions({
  'view.swatch': function(e, el)
  {
    let id = el.getAttribute('data-viewid');

    if (id)
    {
      SetViewMode(id);
      CloseThisPopup(el);
    }
  },

  'menu.chooseview': function(e, el)
  {
    ChooseView();
    CloseThisPopup(el);
  },

  'act.chooseview': function()
  {
    ChooseView();
  }
});
