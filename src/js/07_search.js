import { RegisterAction } from './00a_actions.js';
import { T } from './00b_i18n.js';
import { Debounce, E, StrCmp } from './03_utils.js';
import { AddHandler, CancelBubble, EncodeEntities } from './04_dom.js';
import { API, StreamAPI } from './05_api.js';
import { CloseThisPopup, ErrorPopup, InputPopup, Popup } from './06_popup.js';
import { ProgressPanel } from './11a_progress.js';
import { RenderActionToolbar, SortFiles } from './15_render.js';
import {
  ClearSelectionModel, EntryDisplayName, EntryPath, LoadActivePane, RenderFiles,
  RenderInactivePane, VisibleEntryCount,
} from './16_panes.js';
import { state } from './state.js';


// ====================================================================
// Narrow the listing to the names containing `searchterm`.
//
// A MODEL-level filter: it sets gNameFilter and repaints. The previous
// implementation walked the rendered rows and set display:none on the
// non-matches, which is only the virtualized window — in a folder past
// GRID_VIRTUALIZE_MIN that is ~40-120 of however many entries there
// are, so matches off-screen never appeared, "No files match" showed
// while hundreds matched, the hidden rows desynchronised the spacer
// arithmetic into blank scroll regions, and the next scroll repaint
// rebuilt from the model and silently dropped the filter. Filtering the
// model instead is correct in all thirteen view modes, and the
// selection model — which indexes off the same IsHiddenEntry predicate
// — stays consistent with what is on screen.
export function ApplySearchFilter(searchterm)
{
  // Remove any prior instant-search empty-state card.
  let prior = E('.SearchEmptyState');
  if (prior) { prior.remove(); }

  state.gNameFilter = (searchterm || '').toLowerCase();

  // A row that has just been filtered away must not stay selected: the
  // next operation would run on entries the user can no longer see.
  ClearSelectionModel();

  RenderFiles();

  if (state.gDualPane)
  {
    RenderInactivePane();
  }

  // The toolbar names the filter, and is where it is taken off again.
  RenderActionToolbar();

  if (!state.gNameFilter)
  {
    return;
  }

  if (!VisibleEntryCount(state.currentdirs, state.currentfiles) && !E('.SearchEmptyState'))
  {
    let card       = document.createElement('div');
    card.className = 'SearchEmptyState EmptyState Pad50 Center';
    card.innerHTML = '<p>🔍 No files match your search.</p>';
    let filelist   = E('.FileList');
    if (filelist) { filelist.appendChild(card); }
  }
}

RegisterAction('search.clearfilter', () => ApplySearchFilter(''));

// ====================================================================
// Drop the instant-search filter without repainting — for callers that
// are about to repaint anyway because they just replaced the listing
// (see LoadActivePane).
export function ClearNameFilter()
{
  state.gNameFilter = '';

  let prior = E('.SearchEmptyState');
  if (prior) { prior.remove(); }
}

// ====================================================================
export function Search()
{
  InputPopup(
    T(`Please type a couple of letters that you want to search for, and I'll show you all of the files in this folder that contain those letters.`),
    function(searchterm)
    {
      // Enter / Finished — apply immediately and cancel any pending debounced call
      debouncedfilter.cancel();
      ApplySearchFilter(searchterm);
    }
  );

  let inputel        = E('.InputPopupInput');
  let debouncedfilter = Debounce(ApplySearchFilter, 150);

  if (!inputel)
  {
    return;
  }

  AddHandler(
    inputel,
    'input',
    function(e)
    {
      let val = e.target.value;

      // Clearing the box should restore the unfiltered list immediately.
      if (!val)
      {
        debouncedfilter.cancel();
        ApplySearchFilter('');
        return;
      }

      debouncedfilter(val);
    }
  );
}

// ====================================================================
// The shared progress popup for a whole-tree operation.
//
// Three calls ask the server to traverse the entire tree — deep search,
// Deep Slide Show and Recent Files — and only the first ever told the
// user anything. The other two showed a spinner (Recent Files literally
// replaced its own button with an hourglass) with no count, no way to
// cancel, and a five-minute client timeout behind it, which is exactly
// how "the app is stuck on Loading" gets reported.
//
// So the treatment deep search already had is the one all three get.
// --------------------------------------------------------------------

// ====================================================================
// A one-line note on whether this is about to be answered from the
// search index or from a fresh walk of the filesystem.
//
// window.indexstatus is a snapshot from page render, so it is used only
// to set expectations before the work starts — never to decide
// anything. What a request actually used comes back on its summary.
function IndexStatusNote()
{
  let status  = state.indexstatus || {};

  if (status.state === 'ready')
  {
    return 'Using the search index — this should be quick.';
  }

  if (status.state === 'building')
  {
    return status.refreshing
      ? 'The search index is still being built, so this walks the whole folder tree.'
      : 'There is no search index yet, so this walks the whole folder tree.';
  }

  if (status.state === 'stale')
  {
    return 'The search index is catching up after a recent change, so this walks the whole folder tree.';
  }

  if (status.state === 'oversized')
  {
    return 'This tree is too large to index, so this walks the whole folder tree.';
  }

  if (status.state === 'disabled')
  {
    return 'Search indexing is switched off in Settings, so this walks the whole folder tree.';
  }

  return 'This walks the whole folder tree and may take a while.';
}

// ====================================================================
// Opens the progress popup. `extraclass` distinguishes concurrent
// operations so each closes its own.
export function WholeTreeProgress(title, extraclass, cancelaction)
{
  Popup(
    `<div class="Pad50 Raised ${extraclass}" style="border: 0.1em outset #aaa;">
      <div class="TitleBar">${EncodeEntities(title)}</div>
      <div class="Pad50 WholeTreeCount">Starting…</div>
      <div class="Pad50 WholeTreeScanned Dim"></div>
      <div class="WholeTreeProgressBar"></div>
      <div class="Pad50 Dim">${EncodeEntities(IndexStatusNote())}</div>
      <div class="ButtonBar">
        <button type="button" data-action="${cancelaction}">${T('Cancel')}</button>
      </div>
    </div>`,
    {
      extraclasses: extraclass
    }
  );
}

// ====================================================================
// Updates one line of whichever progress popup is open.
export function SetWholeTreeProgress(extraclass, selector, text)
{
  let el = E('.' + extraclass + ' ' + selector);

  if (el)
  {
    el.innerText = text;
  }
}

// ====================================================================
// Shows a progress event in that popup.
export function UpdateWholeTreeProgress(extraclass, v)
{
  let slot = E('.' + extraclass + ' .WholeTreeProgressBar');

  if (!slot)
  {
    return;
  }

  if (!slot.panel)
  {
    slot.panel = ProgressPanel();
    slot.appendChild(slot.panel.el);
  }

  slot.panel.update(v);
}

// ====================================================================
// Closes it, if it is still open.
export function CloseWholeTreeProgress(extraclass)
{
  let progress  = E('.' + extraclass);

  if (progress)
  {
    CloseThisPopup(progress);
  }
}

// ====================================================================
// Module-level handle for the in-flight deep search so the Cancel
// button (rendered inside the progress popup) can abort it.
// --------------------------------------------------------------------
var deepsearchcontroller  = null;

// ====================================================================
function CancelDeepSearch()
{
  if (deepsearchcontroller)
  {
    deepsearchcontroller.abort();
    deepsearchcontroller  = null;
  }

  CloseWholeTreeProgress('DeepSearchProgress');

  Toast('Search cancelled');
}

// ====================================================================
// `searchcontents` also looks INSIDE files, not only at their names.
//
// A separate entry point rather than a checkbox on the prompt because
// `InputPopup` is a single text field, and the two searches genuinely
// differ in cost: a name search reads directory entries, and a content
// search opens every candidate. Making that a mode the user picks
// deliberately is more honest than a toggle that quietly turns one into
// the other — especially on the Android FUSE mount this project targets.
export async function DeepSearch(searchcontents, semantic)
{
  if (semantic)
  {
    InputPopup(
      T(`Describe what you are looking for, in your own words. I'll rank the files in this folder and any folders inside it by meaning, not just by matching words.`),
      function(searchterm)
      {
        // Read before InputPopup closes the popup holding the fields.
        RunDeepSearch(searchterm, false, ReadSearchFilters(), { kinds: ReadSemanticKinds() });
      },
      { extrahtml: SemanticKindsHtml() + SearchFiltersHtml() }
    );

    WireSemanticKinds();
    return;
  }

  InputPopup(
    searchcontents
      ? T(`Please type what you want to find. I'll look inside the text files in this folder and any folders inside this one, as well as at their names. This is slower than an ordinary search, because every file has to be read.`)
      : T(`Please type a couple of letters that you want to search for, and I'll show you all of the files in this folder and any folders inside this one that contain those letters.`),
    function(searchterm)
    {
      // Read before InputPopup closes the popup holding the fields.
      RunDeepSearch(searchterm, searchcontents, ReadSearchFilters());
    },
    { extrahtml: SearchFiltersHtml() + SavedSearchesBarHtml(searchcontents) }
  );
}

// ====================================================================
// Semantic search: the kind chips under the prompt. "All" means every
// kind but code (the server's empty list); Code is opt-in.
export const SEMANTIC_KINDS = ['image', 'screenshot', 'pdf', 'document', 'audio', 'video', 'code'];

function SemanticKindsHtml()
{
  let chips = [
    ['image', T('Photos')], ['screenshot', T('Screenshots')], ['pdf', T('PDFs')],
    ['document', T('Documents')], ['audio', T('Audio')], ['video', T('Video')], ['code', T('Code')],
  ].map(([v, label]) => `<label class="SemanticKindChip"><input type="checkbox" class="SemanticKind" value="${v}"> ${EncodeEntities(label)}</label>`);

  return `<div class="SemanticKinds">`
    + `<label class="SemanticKindChip"><input type="checkbox" class="SemanticKindAll" checked> ${EncodeEntities(T('All'))}</label> `
    + chips.join(' ')
    + `</div>`;
}

// "All" and the specific non-code kinds exclude each other.
function WireSemanticKinds()
{
  let box = E('.SemanticKinds');

  if (!box) { return; }

  box.addEventListener('change', function(e)
  {
    let t = e.target;

    if (t.classList.contains('SemanticKindAll'))
    {
      if (t.checked)
      {
        box.querySelectorAll('.SemanticKind').forEach(c => { if (c.value !== 'code') { c.checked = false; } });
      }
    } else if (t.checked && t.value !== 'code')
    {
      box.querySelector('.SemanticKindAll').checked = false;
    }
  });
}

function ReadSemanticKinds()
{
  let all = E('.SemanticKindAll');

  return SemanticKinds(
    !all || all.checked,
    Array.from(document.querySelectorAll('.SemanticKind')).filter(c => c.checked).map(c => c.value)
  );
}

// ====================================================================
// Checked chips -> the server's `kinds`. [] = everything but code.
export function SemanticKinds(all, picked)
{
  let list = SEMANTIC_KINDS.filter(k => (picked || []).includes(k));

  if (all) { return list.includes('code') ? SEMANTIC_KINDS.slice() : []; }

  return list;
}

// The extra request fields for a semantic search, or {}.
export function SemanticRequestFields(semantic)
{
  return semantic ? { semantic: 1, kinds: semantic.kinds || [] } : {};
}

// ====================================================================
// A row's tooltip for a semantic hit: kind, where in the file, excerpt.
export function SemanticTitle(hit)
{
  let parts = [];

  if (hit.kind) { parts.push(hit.kind); }

  let loc = Number(hit.loc);

  if (hit.loc !== null && hit.loc !== undefined && isFinite(loc))
  {
    if (hit.segment === 'frame' || hit.segment === 'audio')
    {
      parts.push(Math.floor(loc / 60) + ':' + String(Math.floor(loc % 60)).padStart(2, '0'));
    } else if (hit.segment === 'page' || hit.segment === 'pageimage')
    {
      parts.push(T('page') + ' ' + loc);
    } else if (hit.segment === 'text' || hit.segment === 'code')
    {
      parts.push(T('line') + ' ' + loc);
    }
  }

  if (hit.excerpt) { parts.push(String(hit.excerpt).slice(0, 300)); }

  return parts.join(' · ');
}

// ====================================================================
// The "Filters" disclosure under the deep-search prompt. Every
// field is optional; BuildSearchFilters drops the empty ones.
export function SearchFiltersHtml()
{
  let units = `<option value="1024">KB</option>`
    + `<option value="1048576" selected>MB</option>`
    + `<option value="1073741824">GB</option>`;

  let types = [
    ['', T('Any')],
    ['image', T('Images')],
    ['video', T('Videos')],
    ['audio', T('Audio')],
    ['document', T('Documents')],
    ['archive', T('Archives')],
  ].map(([v, label]) => `<option value="${v}">${EncodeEntities(label)}</option>`).join('');

  return `<details class="SearchFilters">
    <summary>${EncodeEntities(T('Filters'))}</summary>
    <div class="SearchFiltersGrid">
      <label>${EncodeEntities(T('Min size'))}</label>
      <span><input type="number" min="0" step="any" class="SearchFilterMinSize"><select class="SearchFilterMinUnit">${units}</select></span>
      <label>${EncodeEntities(T('Max size'))}</label>
      <span><input type="number" min="0" step="any" class="SearchFilterMaxSize"><select class="SearchFilterMaxUnit">${units}</select></span>
      <label>${EncodeEntities(T('Modified after'))}</label>
      <input type="date" class="SearchFilterAfter">
      <label>${EncodeEntities(T('Modified before'))}</label>
      <input type="date" class="SearchFilterBefore">
      <label>${EncodeEntities(T('Type'))}</label>
      <select class="SearchFilterType">${types}</select>
      <label>${EncodeEntities(T('Extensions'))}</label>
      <input type="text" class="SearchFilterExtensions" placeholder="jpg, png">
      <label>${EncodeEntities(T('Name matches regex'))}</label>
      <input type="text" class="SearchFilterRegex" maxlength="256" placeholder="^IMG_\\d+">
    </div>
  </details>`;
}

// ====================================================================
// The raw field values of the open filters form.
function ReadSearchFilters()
{
  function V(cls)
  {
    let el = E('.' + cls);
    return el ? el.value : '';
  }

  return BuildSearchFilters({
    minsize:    V('SearchFilterMinSize'),
    minunit:    V('SearchFilterMinUnit'),
    maxsize:    V('SearchFilterMaxSize'),
    maxunit:    V('SearchFilterMaxUnit'),
    after:      V('SearchFilterAfter'),
    before:     V('SearchFilterBefore'),
    filetype:   V('SearchFilterType'),
    extensions: V('SearchFilterExtensions'),
    nameregex:  V('SearchFilterRegex'),
  });
}

// ====================================================================
// Form values -> the server's `filters` object, with only the fields
// that are set. Dates are local days: `after` from 00:00:00, `before`
// through 23:59:59.
export function BuildSearchFilters(v)
{
  let out = {};

  function Bytes(value, unit)
  {
    let n = parseFloat(value);
    return (isFinite(n) && n >= 0) ? Math.round(n * (parseInt(unit, 10) || 1)) : null;
  }

  function Secs(day, time)
  {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day || '')) { return null; }
    let ms = new Date(day + 'T' + time).getTime();
    return isFinite(ms) ? Math.floor(ms / 1000) : null;
  }

  let minsize = Bytes(v.minsize, v.minunit);
  let maxsize = Bytes(v.maxsize, v.maxunit);
  let after   = Secs(v.after, '00:00:00');
  let before  = Secs(v.before, '23:59:59');

  if (minsize !== null) { out.minsize = minsize; }
  if (maxsize !== null) { out.maxsize = maxsize; }
  if (after !== null)   { out.modifiedafter = after; }
  if (before !== null)  { out.modifiedbefore = before; }
  if (v.filetype)       { out.filetype = v.filetype; }

  let extensions = String(v.extensions || '')
    .split(/[\s,;]+/)
    .map(e => e.replace(/^\./, '').toLowerCase())
    .filter(e => e);

  if (extensions.length) { out.extensions = extensions; }
  if (v.nameregex)       { out.nameregex = v.nameregex; }

  return out;
}

// ====================================================================

export function SavedSearchesBarHtml(searchcontents)
{
  let writable = (typeof state.canwrite !== 'undefined') && state.canwrite;

  let save = writable
    ? `<input type="text" class="SavedSearchName" maxlength="100" aria-label="${EncodeEntities(T('Name for this search'))}" placeholder="${EncodeEntities(T('Name for this search'))}">`
      + `<button type="button" data-action="savedsearch.save" data-content="${searchcontents ? 1 : 0}">${EncodeEntities(T('Save search'))}</button>`
    : '';

  return `<div class="SavedSearchesBar">`
    + `<button type="button" data-action="savedsearch.menu">⭐ ${EncodeEntities(T('Saved searches'))}</button>`
    + save
    + `</div>`;
}

// ====================================================================
// Saves the open prompt's term and filters under the typed name, for
// the current folder. Same name and folder replaces.
async function SaveCurrentSearch(el)
{
  let nameel      = E('.SavedSearchName');
  let name        = nameel ? nameel.value.trim() : '';
  let input       = E('.InputPopupInput');
  let searchterm  = input ? input.value : '';
  let filters     = ReadSearchFilters();

  if (!name)
  {
    Toast(T('Give this search a name first'));
    if (nameel) { nameel.focus(); }
    return;
  }

  if (!searchterm && !Object.keys(filters).length)
  {
    Toast(T('Type a search or set a filter first'));
    return;
  }

  let resp = await API(
    '/_fileapi/savedsearches',
    {
      command:    'save',
      name:       name,
      folder:     state.currentpath || '/',
      searchterm: searchterm,
      content:    el.dataset.content === '1' ? 1 : 0,
      filters:    filters
    },
    { operationLabel: T('Save search') }
  );

  if (!resp) { return; }

  state.gSavedSearches = resp.savedsearches || [];
  Toast(T('Saved search') + ': ' + name, 2000, 'success');
}

// ====================================================================
async function ShowSavedSearchesMenu(e, anchor)
{
  let resp = await API('/_fileapi/savedsearches', { command: 'list' });

  if (!resp) { return; }

  state.gSavedSearches = (resp.savedsearches || []).slice();
  state.gSavedSearches.sort((a, b) => StrCmp(a.name, b.name, 1));

  let writable = (typeof state.canwrite !== 'undefined') && state.canwrite;
  let ls       = ['<div class="ContextMenu SavedSearchesMenu">'];

  if (!state.gSavedSearches.length)
  {
    ls.push(`<a class="Disabled">${EncodeEntities(T('No saved searches yet'))}</a>`);
  }

  for (let s of state.gSavedSearches)
  {
    ls.push(
      `<a class="SavedSearchRow" data-id="${EncodeEntities(s.id)}" data-action="savedsearch.run">`
        + `<span class="SavedSearchLabel">${s.content ? '🔎' : '🔍'} ${EncodeEntities(s.name)}`
        + ` <span class="Dim">${EncodeEntities(s.folder)}</span></span>`
        + (writable
            ? `<span class="SavedSearchDelete" role="button" aria-label="${EncodeEntities(T('Delete saved search'))}" title="${EncodeEntities(T('Delete saved search'))}" data-action="savedsearch.delete">🗑</span>`
            : '')
      + `</a>`
    );
  }

  ls.push('</div>');

  Popup(
    ls.join('\n'),
    {
      title:           T('Saved searches'),
      parent:          anchor,
      closeonmouseout: 1,
      width:           'max-content',
      maxWidth:        'calc(100vw - 24px)'
    }
  );

  CancelBubble(e);
}

// ====================================================================
// Opens the saved folder in the active pane, then searches it.
export async function RunSavedSearch(row)
{
  let entry = state.gSavedSearches.find(s => s.id === row.dataset.id);

  CloseThisPopup(row);
  CloseThisPopup('.InputPopupInput');

  if (!entry) { return; }

  if (entry.folder !== state.currentpath)
  {
    await LoadActivePane(entry.folder);

    if (state.currentpath !== entry.folder) { return; }
  }

  RunDeepSearch(entry.searchterm, entry.content, entry.filters);
}

// ====================================================================
async function DeleteSavedSearch(chip, e)
{
  // The chip sits inside the row whose action runs the search.
  if (e)
  {
    e.stopPropagation();
    e.preventDefault();
  }

  let row = chip.closest('.SavedSearchRow');
  if (!row) { return; }

  let resp = await API(
    '/_fileapi/savedsearches',
    { command: 'delete', id: row.dataset.id },
    { operationLabel: T('Delete saved search') }
  );

  if (!resp) { return; }

  state.gSavedSearches = resp.savedsearches || [];
  row.remove();
}

// ====================================================================
// Runs a deep search. `filters` may stand alone: an empty term
// with filters lists every matching file.
// `semantic` ({kinds}) ranks by meaning and keeps the server's order.
export async function RunDeepSearch(searchterm, searchcontents, filters, semantic)
{
  filters = filters || {};

  let hasfilters = Object.keys(filters).length > 0;

  if (!searchterm && (!hasfilters || semantic))
  {
    return;
  }

  // Tear down any prior in-flight search before starting a new one.
  if (deepsearchcontroller)
  {
    deepsearchcontroller.abort();
  }

  deepsearchcontroller  = new AbortController();
  let mycontroller      = deepsearchcontroller;

  // A progress popup with a visible Cancel button and a live count.
  // The count is the point: a deep search over a large tree used to
  // show this same box, unchanged, for however long the walk took —
  // no indication of progress, no partial results, and no way to
  // tell "still working" from "wedged".
  WholeTreeProgress(
    semantic
      ? T('Searching by meaning…')
      : !searchterm
      ? T('Searching with filters…')
      : searchcontents
      ? `Searching names and contents for "${searchterm}"...`
      : `Searching for "${searchterm}"...`,
    'DeepSearchProgress',
    'search.deepcancel'
  );

  // Results replace the listing, so the old selection is meaningless.
  state.currentdirs       = [];
  state.currentfiles      = [];
  state.gFileListContext  = 'deepsearch';
  state.gSemanticHits     = new Map();
  ClearSelectionModel();
  // Deep-search results are a new listing; a leftover instant-search
  // filter would silently hide some of them.
  ClearNameFilter();

  let found     = [];
  let truncated = false;
  let keywordsonly = false;
  let painted   = 0;

  function SetProgressText(selector, text)
  {
    SetWholeTreeProgress('DeepSearchProgress', selector, text);
  }

  // Repaint the list from what has arrived so far. Throttled by
  // count rather than by time: a full sort + render of the results
  // so far is O(n log n), so doing it per 128-row batch would make
  // a 10 000-match search quadratic in the thing it is trying to
  // make feel fast.
  function PaintFound(force)
  {
    if (!force && found.length - painted < 200)
    {
      return;
    }

    painted       = found.length;
    state.currentfiles  = found.slice();

    if (semantic)
    {
      // Ranked best-first by the server; a sort would scramble it.
      RenderFiles();
      return;
    }

    SortFiles(state.currentsort);
    RenderFiles();
  }

  let exitcode = await StreamAPI(
    '/_fileapi/search',
    {
      foldername:      state.currentpath,
      searchterm:      searchterm,
      // Sent explicitly now that the server no longer keeps this
      // display preference in the session cookie. Note the key:
      // it was `showhidden` here but `showhiddenfiles` on the
      // server, so the flag never actually reached it.
      showhiddenfiles: state.showhiddenfiles ? 1 : 0,
      // Opt-in per request. The server treats it as meaningless
      // without a term, so an empty search is never turned into a
      // read of the whole tree.
      content:         searchcontents ? 1 : 0,
      filters:         filters,
      ...SemanticRequestFields(semantic),
      stream:          1
    },
    {
      onInfo: function(text)
      {
        SetProgressText('.WholeTreeScanned', text);
      },
      onProgress: function(v)
      {
        UpdateWholeTreeProgress('DeepSearchProgress', v);
      },

      onResults: function(rows)
      {
        for (let r of rows)
        {
          // The server names matches relative to the search root;
          // the list renders them relative to the current folder.
          if (r.filename && r.filename.startsWith('/'))
          {
            r.filename = r.filename.substring(state.currentpath.length);
          }

          found.push(r);

          if (semantic)
          {
            let key = EntryPath(state.currentpath, EntryDisplayName(r));

            if (!state.gSemanticHits.has(key))
            {
              state.gSemanticHits.set(key, r);
            }
          }
        }

        SetProgressText('.WholeTreeCount', `${found.length} match(es) so far…`);
        PaintFound(false);
      },

      onSummary: function(fields)
      {
        truncated = !!fields.truncated;
        keywordsonly = fields.semantic === 'keywords-only';
      },

      onError: function(text)
      {
        ErrorPopup('Search failed: ' + EncodeEntities(String(text)));
      },
    },
    mycontroller.signal
  );

  if (mycontroller === deepsearchcontroller)
  {
    deepsearchcontroller  = null;
  }

  CloseWholeTreeProgress('DeepSearchProgress');

  // -2 is a clean cancel: keep whatever was found rather than
  // throwing away a partial answer the user can already use.
  PaintFound(true);

  if (exitcode === -2 || mycontroller.signal.aborted)
  {
    return;
  }

  if (keywordsonly)
  {
    Toast(T('The embedding server is unreachable, so these are keyword matches only.'), 8000, 'error');
  }

  if (truncated)
  {
    Toast(
      `Showing the first ${found.length} matches — the search hit its limit.`,
      6000
    );
  } else if (!found.length)
  {
    Toast('No matches found', 3000);
  }
}

// ====================================================================
// Toast(message, durationMs, level)
//   level: 'info' (default), 'success', 'error'. CSS classes
//   .Toast-Info / .Toast-Success / .Toast-Error style the inner card.
//   Existing two-arg callers continue to work; durationMs defaults to
//   2000ms (matches the prior 2-second default).
//   message is HTML-escaped by default — use ToastHtml() when you
//   intentionally pass trusted markup.
export function Toast(message, durationMs, level)
{
  // Escaped text holds nothing clickable, so let clicks through to
  // whatever the toast happens to cover.
  ToastHtml(EncodeEntities(String(message)), durationMs, level, true);
}

// How many toasts may be on screen at once. The region is a flex column
// with a max-width but no max-height, so an uncapped burst grew it past
// the viewport.
const MAX_TOASTS = 3;

// ToastHtml — same as Toast() but treats message as trusted HTML.
// Only call this when the content is constructed from literals or
// already-escaped values; never pass raw user/server data here.
export function ToastHtml(message, durationMs, level, passthrough)
{
  durationMs        = durationMs || 2000;
  level             = level      || 'info';

  let levelclass    = 'Toast-Info';
  if (level === 'success')
  {
    levelclass  = 'Toast-Success';
  } else if (level === 'error')
  {
    levelclass  = 'Toast-Error';
  }

  // Fixed region, click-through, so a toast never covers a dialog's
  // controls whatever the pointer position.
  let region = document.getElementById('ToastRegion');

  if (!region)
  {
    region    = document.createElement('div');
    region.id = 'ToastRegion';
    document.body.appendChild(region);
  }

  let toast = document.createElement('div');

  toast.className = 'Toast ' + levelclass + ' Pad50 Bordered Raised';
  toast.innerHTML = message;

  // Only toasts that carry a control take clicks.
  toast.style.pointerEvents = passthrough ? 'none' : 'auto';

  // An identical live toast is REPLACED rather than stacked. One failed
  // RefreshCurrentFolder makes four or more requests, so a server
  // restart produced a column of identical "Network error" cards — each
  // living its full 8s — tall enough to cover the viewport. Re-appending
  // restarts the timer, which is the wanted behaviour for a repeat.
  let dupe = null;
  for (let child of Array.prototype.slice.call(region.children))
  {
    if (child.dataset && child.dataset.toastKey === message)
    {
      dupe = child;
      break;
    }
  }

  if (dupe) { dupe.remove(); }

  // And the region is capped, so a burst of DIFFERENT messages cannot
  // grow it without bound either. Oldest first: the newest is the one
  // describing what just happened.
  while (region.children.length >= MAX_TOASTS)
  {
    region.firstChild.remove();
  }

  toast.dataset.toastKey = message;
  region.appendChild(toast);

  setTimeout(function() { toast.remove(); }, durationMs);

  // Announce to screen readers via aria-live region.
  // Strip HTML tags for ToastHtml to get plain text.
  let arialive = document.getElementById('AriaLive');
  if (arialive)
  {
    let text;
    if (message.indexOf('<') !== -1)
    {
      let tmp = document.createElement('div');
      tmp.innerHTML = message;
      text = tmp.textContent || tmp.innerText || '';
    } else
    {
      text = message;
    }
    arialive.textContent = text;
  }
}

// ====================================================================
// Delegated actions for the markup above (see 00a_actions.js).
RegisterAction('search.deepcancel', () => CancelDeepSearch());
RegisterAction('act.contentsearch',  () => DeepSearch(true));
RegisterAction('act.semanticsearch', () => { if (state.semanticsearch) { DeepSearch(false, true); } });
RegisterAction('savedsearch.menu',   (e, el) => ShowSavedSearchesMenu(e, el));
RegisterAction('savedsearch.save',   (e, el) => SaveCurrentSearch(el));
RegisterAction('savedsearch.run',    (e, el) => RunSavedSearch(el));
RegisterAction('savedsearch.delete', (e, el) => DeleteSavedSearch(el, e));
