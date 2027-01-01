import { RegisterActions } from './00a_actions.js';
import { T } from './00b_i18n.js';
import { LoadUIState, SaveUIState } from './01_state.js';
import { E } from './03_utils.js';
import { EncodeEntities } from './04_dom.js';
import { CloseThisPopup, Popup } from './06_popup.js';
import { ShowFavoriteFoldersMenu } from './12d_favorites.js';
import { IsWriteAction } from './14_drag_menus.js';
import { Icon } from './14a_icons.js';
import { MenuEntries, MenuGroupName } from './14b_sidebar.js';
import { ScoreMenuEntry } from './14c_menusearch.js';
import { FilePanelFits, FilePanelShown } from './14d_filepanel.js';
import { RenderActionToolbar } from './15_render.js';
import { ViewModeById } from './16a_viewmodes.js';
import { state } from './state.js';

// ====================================================================
// The buttons of the main toolbar, and the dialog that customizes them.
//
// The standard buttons are there until hidden, so one added in a later
// version shows up. Any other menu entry is a button once it is added.
const TOOLBAR_HIDDEN_KEY = 'toolbar.hidden';
const TOOLBAR_ADDED_KEY  = 'toolbar.added';
const TOOLBAR_STYLE_KEY  = 'toolbar.style';

const TOOLBAR_STYLES = {
  both:  'Icons and text',
  icons: 'Icons only',
  text:  'Text only',
};

// The menu entries that a standard button already stands for.
const TOOLBAR_STANDARD_ENTRIES = [
  'menu.upload', 'menu.search', 'menu.deepsearch', 'menu.choosesort', 'menu.favorites',
  'menu.customizetoolbar',
];

export function ToolbarStyle()
{
  let style = LoadUIState(TOOLBAR_STYLE_KEY, 'both');

  return Object.hasOwn(TOOLBAR_STYLES, style) ? style : 'both';
}

function SavedToolbarList(key)
{
  let list = LoadUIState(key, []);

  return Array.isArray(list) ? list : [];
}

// ====================================================================
// The menu entries without a standard button, as buttons. `menugroup` is
// what tells them apart from the standard ones.
function MenuEntryButtons()
{
  let added = SavedToolbarList(TOOLBAR_ADDED_KEY);

  return MenuEntries()
    .filter(e => !TOOLBAR_STANDARD_ENTRIES.includes(e.action) && (state.canwrite || e.action !== 'menu.login'))
    .map(function(e)
    {
      let locked = !state.canwrite && IsWriteAction(e.action);

      return {
        key: e.action, action: e.action, icon: e.icon, label: e.label, words: e.words, menugroup: e.group, locked,
        title: locked ? T('Needs write password') : e.label + (e.hint ? ` (${e.hint})` : ''),
        mark:  e.on ? 'Active' : '',
        shown: added.includes(e.action),
      };
    });
}

// ====================================================================
// Every button this page can show, in toolbar order. `title` is the tooltip and `mark` the
// classes other code finds it by.
export function ToolbarButtons()
{
  // The ring marks any view other than the default, and the tooltip
  // names it: the names differ too much in length for the label.
  let viewmode = ViewModeById(state.filedisplaymode) || ViewModeById('list');
  let hidden   = SavedToolbarList(TOOLBAR_HIDDEN_KEY);
  let standard = list => list.filter(Boolean).map(b => Object.assign(b, { shown: !hidden.includes(b.key) }));

  return standard([
    state.canwrite
      ? { key: 'upload', action: 'upload.choose', icon: 'upload', label: T('Upload'), title: T('Upload files'), mark: 'ToolbarPrimary' }
      : { key: 'login', action: 'act.login', icon: 'key', label: T('Login'), title: T('Log in with the write password') + ' (w)', mark: 'ToolbarPrimary ToolbarLoginButton' },
    { key: 'search', action: 'act.search', icon: 'search', label: T('Search'), title: T('Search this folder') + ' (t)' },
    { key: 'deepsearch', action: 'act.deepsearch', icon: 'folder', label: T('Deep search'), title: T('Search recursively') + ' (f)' },
    { key: 'sort', action: 'act.choosesort', icon: 'sort', label: T('Sort'), title: T('Sort') + ': ' + state.currentsort + ' (s)', mark: 'SortButton' },
    { key: 'view', action: 'toolbar.view', icon: 'grid', label: T('View'), title: T('View') + ': ' + (viewmode ? viewmode.name : 'List'),
      mark: 'ViewModeButton' + (state.filedisplaymode === 'list' ? '' : ' Active') },
    { key: 'favorites', action: 'toolbar.favorites', icon: 'star', label: T('Favorites'), title: T('Favorite folders') },
  ]).concat(MenuEntryButtons(), standard([
    FilePanelFits()
      && { key: 'details', action: 'panel.toggle', icon: 'info', label: T('Details'), title: T('Show or hide the file panel'), mark: FilePanelShown() ? 'Active' : '' },
    { key: 'customize', action: 'menu.customizetoolbar', icon: 'toolbar', label: T('Customize'), title: T('Customize toolbar') },
  ]));
}

// ====================================================================
// Every change applies at once.
function ShowToolbarCustomizer()
{
  let style  = ToolbarStyle();
  let styles = Object.keys(TOOLBAR_STYLES).map(key =>
    `<label><input type="radio" name="toolbarstyle" value="${key}" data-change-action="toolbar.setstyle"${key === style ? ' checked' : ''}>`
      + `${EncodeEntities(T(TOOLBAR_STYLES[key]))}</label>`);
  let buttons = ToolbarButtons();
  let groups  = [...new Set(buttons.map(b => b.menugroup))].map(group =>
    `<div class="ToolbarCustomizerGroup">${group ? `<h3>${EncodeEntities(MenuGroupName(group))}</h3>` : ''}`
      + buttons.filter(b => b.menugroup === group).map(b =>
        `<label><input type="checkbox" value="${b.key}" data-change-action="${group ? 'toolbar.addbutton' : 'toolbar.setbutton'}"${b.shown ? ' checked' : ''}>`
          + `${Icon(b.icon)}${EncodeEntities(b.label)}</label>`).join('')
      + '</div>');

  let popup = E(Popup(
    `<div class="ToolbarCustomizer Pad50">
      <h2>${EncodeEntities(T('Customize toolbar'))}</h2>
      <fieldset><legend>${EncodeEntities(T('Style'))}</legend>${styles.join('')}</fieldset>
      <fieldset><legend>${EncodeEntities(T('Buttons'))}</legend>
        <input type="search" class="ToolbarCustomizerFilter" autocomplete="off" spellcheck="false"
          placeholder="${EncodeEntities(T('Filter buttons'))}" aria-label="${EncodeEntities(T('Filter buttons'))}">
        <div class="ToolbarCustomizerList">${groups.join('')}</div>
        <p class="ToolbarCustomizerNone" role="status" hidden>${EncodeEntities(T('No matching buttons'))}</p>
      </fieldset>
      <div class="ButtonBar">
        <button type="button" data-action="popup.close">${EncodeEntities(T('Done'))}</button>
      </div>
    </div>`,
    { width: '22em', maxHeight: '90vh' }
  ));

  popup.querySelector('.ToolbarCustomizerFilter').addEventListener('input',
    e => FilterCustomizer(popup, buttons, e.target.value.trim().toLowerCase()));
}

// Matches as the menu search does, so "trash" finds the Recycle Bin.
function FilterCustomizer(popup, buttons, query)
{
  for (let box of popup.querySelectorAll('.ToolbarCustomizerList input'))
  {
    box.parentElement.hidden = !!query && !ScoreMenuEntry(buttons.find(b => b.key === box.value), query);
  }

  let groups = [...popup.querySelectorAll('.ToolbarCustomizerGroup')];

  for (let group of groups) { group.hidden = !group.querySelector('label:not([hidden])'); }

  popup.querySelector('.ToolbarCustomizerNone').hidden = groups.some(group => !group.hidden);
}

function SaveToolbarList(key, name, listed)
{
  let others = SavedToolbarList(key).filter(other => other !== name);

  SaveUIState(key, listed ? others.concat(name) : others);
  RenderActionToolbar();
}

RegisterActions({
  'menu.customizetoolbar': (e, el) => { ShowToolbarCustomizer(); CloseThisPopup(el); },
  // Pressed in the » menu, the button is gone before the list arrives.
  'toolbar.favorites': (e, el) =>
    ShowFavoriteFoldersMenu(null, el.closest('.Popup') ? E('.ActionToolbarOverflow') : el, 'bottom'),
  'toolbar.setstyle': (e, el) =>
  {
    SaveUIState(TOOLBAR_STYLE_KEY, el.value);
    RenderActionToolbar();
  },
  'toolbar.setbutton': (e, el) => SaveToolbarList(TOOLBAR_HIDDEN_KEY, el.value, !el.checked),
  'toolbar.addbutton': (e, el) => SaveToolbarList(TOOLBAR_ADDED_KEY, el.value, el.checked),
});
