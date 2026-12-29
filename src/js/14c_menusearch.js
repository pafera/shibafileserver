import { gModalStack } from './00_globals.js';
import { RegisterActions } from './00a_actions.js';
import { T } from './00b_i18n.js';
import { LoadUIState, SaveUIState } from './01_state.js';
import { E, RememberMenuAction, StrCmp } from './03_utils.js';
import { EncodeEntities } from './04_dom.js';
import { ApplySearchFilter, RunDeepSearch } from './07_search.js';
import { FileActionEntries } from './14_drag_menus.js';
import { Icon } from './14a_icons.js';
import { MenuEntries, MenuGroupName, MenuRowAttributes, MenuRowHTML } from './14b_sidebar.js';
import { AimAtSelection } from './14d_filepanel.js';
import { SelectedEntryNames } from './16_panes.js';

// ====================================================================
// The search bar at the top of the page: type a few letters of any menu
// entry, press Enter, and it runs. With files selected it finds their
// actions too, and it ends with a way to look for files of that name,
// for the person who took it for a file search.
const MENU_SEARCH_RECENT_KEY = 'menusearch.recent';

// The rows on screen, and which of them Enter runs.
let gRows   = [];
let gActive = 0;

// What had been typed when a row was chosen, for the two file searches.
let gQuery  = '';

// ====================================================================
// How well `entry` answers `query`; 0 is not at all. Every word typed
// has to match. A name beats the other words an entry is known by, and
// the start of a word beats its middle.
export function ScoreMenuEntry(entry, query)
{
  let label = entry.label.toLowerCase();
  let words = (label + ' ' + (entry.words || '')).split(/\s+/);
  let score = label === query ? 100 : (label.startsWith(query) ? 50 : 0);

  for (let part of query.split(/\s+/))
  {
    if (label.split(/\s+/).some(w => w.startsWith(part)))  { score += 10; }
    else if (label.indexOf(part) !== -1)                   { score += 6; }
    else if (words.some(w => w.startsWith(part)))          { score += 3; }
    else                                                   { return 0; }
  }

  return score;
}

// ====================================================================
function SearchableEntries()
{
  let names = SelectedEntryNames();
  let what  = names.length === 1 ? names[0] : names.length + ' ' + T('selected');
  let files = names.length
    ? FileActionEntries(names).map(e => Object.assign({ section: what, forfiles: true }, e))
    : [];

  return MenuEntries().map(e => Object.assign({ section: MenuGroupName(e.group) }, e)).concat(files);
}

function MatchingRows(query)
{
  let entries = SearchableEntries();

  if (query)
  {
    let rows = entries
      .map(e => [ScoreMenuEntry(e, query), e])
      .filter(pair => pair[0] > 0)
      .sort((a, b) => b[0] - a[0] || StrCmp(a[1].label, b[1].label, 1))
      .map(pair => pair[1]);

    return rows.concat([
      { action: 'menusearch.files', icon: 'search', label: T('Find files here named') + ' “' + query + '”', section: T('Files') },
      { action: 'menusearch.allfiles', icon: 'search', label: T('Find files in subfolders named') + ' “' + query + '”', section: T('Files') },
    ]);
  }

  // Nothing typed yet: what was used last, then everything in its group.
  let recent = LoadUIState(MENU_SEARCH_RECENT_KEY, [])
    .map(action => entries.find(e => e.action === action && !e.forfiles))
    .filter(Boolean)
    .map(e => Object.assign({}, e, { section: T('Recent') }));

  return recent.concat(entries);
}

// ====================================================================
function RenderResults()
{
  let input = E('.MenuSearchInput');
  let list  = E('.MenuSearchResults');
  let query = input.value.trim().toLowerCase();
  let last  = '';

  gRows = MatchingRows(query);

  list.innerHTML = gRows.map(function(entry, i)
  {
    // Grouped under headings when browsing. Ranked when searching, where
    // the group is only a note at the end of the row.
    let heading = !query && entry.section !== last
      ? `<div class="MenuSearchHeading" role="presentation">${EncodeEntities(entry.section)}</div>`
      : '';

    last = entry.section;

    return `${heading}<div class="MenuRow" role="option" id="MenuSearchRow${i}" data-row="${i}" ${MenuRowAttributes(entry)}>`
      + MenuRowHTML(entry)
      + (query ? `<span class="MenuRowSection">${EncodeEntities(entry.section)}</span>` : '')
      + '</div>';
  }).join('');

  list.hidden = false;
  list.scrollTop = 0;
  input.setAttribute('aria-expanded', 'true');
  // With nothing typed there is no best match, so Enter does nothing
  // until an arrow key has picked a row.
  SetActive(query ? 0 : -1);
}

function SetActive(index)
{
  let list = E('.MenuSearchResults');

  gActive = index;

  for (let row of list.querySelectorAll('[role="option"]'))
  {
    let on = Number(row.dataset.row) === index;

    row.classList.toggle('Active', on);
    row.setAttribute('aria-selected', on ? 'true' : 'false');

    if (on) { row.scrollIntoView({ block: 'nearest' }); }
  }

  if (index >= 0)
  {
    E('.MenuSearchInput').setAttribute('aria-activedescendant', 'MenuSearchRow' + index);
  }
}

function CloseResults()
{
  let input = E('.MenuSearchInput');

  E('.MenuSearchResults').hidden = true;
  input.setAttribute('aria-expanded', 'false');
  input.removeAttribute('aria-activedescendant');
}

// ====================================================================
function OnSearchKey(e)
{
  let list = E('.MenuSearchResults');

  if (e.key === 'ArrowDown' || e.key === 'ArrowUp')
  {
    e.preventDefault();

    if (list.hidden) { RenderResults(); return; }

    let next = e.key === 'ArrowDown' ? gActive + 1 : (gActive < 0 ? gRows.length : gActive) - 1;

    SetActive((next + gRows.length) % gRows.length);
  } else if (e.key === 'Enter' && !list.hidden && gActive >= 0)
  {
    e.preventDefault();

    let row = E('#MenuSearchRow' + gActive);

    if (row) { row.click(); }
  } else if (e.key === 'Escape')
  {
    // First clears what was typed, then leaves.
    e.stopPropagation();

    if (e.target.value) { e.target.value = ''; RenderResults(); return; }

    CloseResults();
    e.target.blur();
  }
}

// ====================================================================
// Draws the bar once: re-drawing it would take the focus, and whatever
// has been typed, away from the person typing.
export function RenderMenuSearch()
{
  let bar = E('.TopBar');

  if (!bar) { return; }

  if (!E('.MenuSearch'))
  {
    // Ahead of the toolbar, which shares the bar.
    bar.insertAdjacentHTML('afterbegin', `
      <button type="button" class="DrawerButton" aria-expanded="false" data-action="sidebar.toggle">${Icon('all')}</button>
      <div class="MenuSearch" role="search">
        ${Icon('search')}
        <input type="text" class="MenuSearchInput" role="combobox" aria-expanded="false" aria-autocomplete="list"
          aria-controls="MenuSearchResults" autocomplete="off" autocapitalize="off" spellcheck="false">
        <div class="MenuSearchResults" id="MenuSearchResults" role="listbox" hidden></div>
      </div>`);

    WireMenuSearch();
  }

  let input  = E('.MenuSearchInput');
  let button = E('.DrawerButton');

  // The box is only as wide as this one word. The tooltip says the rest.
  input.placeholder = T('Menus');
  input.title = T('Search the menus') + (/Mac|iPhone|iPad/.test(navigator.platform) ? ' (⌘K)' : ' (Ctrl K)');
  input.setAttribute('aria-label', T('Search the menus'));
  E('.MenuSearchResults').setAttribute('aria-label', T('Menu entries'));
  button.setAttribute('aria-label', T('Page menu'));
  button.title = T('Page menu');
}

function WireMenuSearch()
{
  let input = E('.MenuSearchInput');
  let list  = E('.MenuSearchResults');

  input.addEventListener('focus', RenderResults);
  input.addEventListener('input', RenderResults);
  input.addEventListener('keydown', OnSearchKey);

  // Keep the focus in the box while a row is pressed, so the list is
  // still there when the press becomes a click.
  list.addEventListener('mousedown', e => e.preventDefault());

  // Capture: this has to run before the entry's own action does.
  list.addEventListener('click', function(e)
  {
    let row   = e.target.closest('[data-action]');
    let entry = row ? gRows[Number(row.dataset.row)] : null;

    if (!entry) { return; }

    if (entry.forfiles)
    {
      AimAtSelection();
    } else if (entry.group)
    {
      SaveUIState(MENU_SEARCH_RECENT_KEY,
        RememberMenuAction(LoadUIState(MENU_SEARCH_RECENT_KEY, []), entry.action));
    }

    gQuery          = input.value.trim();
    input.value     = '';
    CloseResults();
    input.blur();
  }, true);

  input.addEventListener('blur', CloseResults);

  document.addEventListener('keydown', function(e)
  {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k'
      && !gModalStack.length && !E('.FullScreen') && !document.body.classList.contains('EditFileOpen'))
    {
      e.preventDefault();
      input.focus();
      input.select();
    }
  });
}

RegisterActions({
  'menusearch.files':    () => ApplySearchFilter(gQuery),
  'menusearch.allfiles': () => RunDeepSearch(gQuery, false, {}),
});
