import { gSelection } from './00_globals.js';
import { RegisterActions } from './00a_actions.js';
import { PluralWord, T } from './00b_i18n.js';
import { LoadUIState, SaveUIState } from './01_state.js';
import { E, HumanBytes, SplitFileName, UTCToLocal } from './03_utils.js';
import { EncodeEntities } from './04_dom.js';
import { PreviewFile } from './09_slideshow.js';
import { FocusRowByName } from './13_hotkeys_upload.js';
import { FileActionEntries, OpenFilePalette } from './14_drag_menus.js';
import { Icon } from './14a_icons.js';
import { MenuRowAttributes, MenuRowHTML } from './14b_sidebar.js';
import { RenderActionToolbar, UpdateSelectionCount } from './15_render.js';
import { FileEntryVisual, SelectedEntryNames } from './16_panes.js';
import { IMAGES } from './generated/formats.js';
import { state } from './state.js';

// ====================================================================
// The file panel: what is selected, and what can be done with it.
//
// It always shows exactly the selection, the set every file action works
// on, so what the panel names is what will be deleted or moved. The ☐
// and 📍 on a card fill it, and so does a card's ☰.
//
// It needs a wide window and one pane. Without either, or when the user
// has closed it, the bar at the bottom of the screen and the file menu
// do the same job.
const PANEL_CLOSED_KEY = 'filepanel.closed';
const PANEL_WIDTH      = window.matchMedia('(min-width: 1100px)');

export function FilePanelFits()
{
  return PANEL_WIDTH.matches && !state.gDualPane;
}

export function FilePanelShown()
{
  return FilePanelFits() && !LoadUIState(PANEL_CLOSED_KEY, false);
}

// ====================================================================
// The rows the panel shows itself, in this order; every other action is
// behind "More actions".
const PANEL_ROWS = [
  'menu.previewfile', 'menu.readbook', 'menu.browsearchive', 'viewer.open', 'menu.editfile', null,
  'menu.renamefile', 'menu.copyfile', 'menu.movefile', 'menu.duplicatefile', 'menu.compressfile',
  'menu.convertfile', 'menu.combinefiles', 'menu.sendfilestodevices', null,
  'menu.batchrename', 'menu.tagphotos', 'menu.showversions',
];

// What only makes sense for one entry, and what only for several.
const SINGLE_ONLY = new Set(['menu.renamefile', 'menu.showversions']);
const SEVERAL_ONLY = new Set(['menu.batchrename']);

function PanelRowsHTML(names, isdir)
{
  let entries = FileActionEntries(names);
  let row     = entry => `<button type="button" class="SidebarRow" ${MenuRowAttributes(entry)}>${MenuRowHTML(entry)}</button>`;
  let photos  = names.some(name => IMAGES.has(SplitFileName(name)[1].toLowerCase()));
  let html    = '';

  for (let action of PANEL_ROWS)
  {
    if (action === null) { html += '<hr>'; continue; }

    let entry = entries.find(e => e.action === action);

    if (!entry
      || (names.length > 1 && SINGLE_ONLY.has(action))
      || (names.length === 1 && SEVERAL_ONLY.has(action))
      || (isdir && action === 'menu.showversions')
      || (action === 'menu.tagphotos' && !photos))
    {
      continue;
    }

    html += row(entry);
  }

  return html
    + row({ action: 'panel.more', icon: 'more', label: T('More actions') })
    + '<hr>'
    + row(entries.find(e => e.action === 'menu.deletefile'));
}

// ====================================================================
function PanelButton(action, label, primary)
{
  return `<button type="button" class="PanelButton${primary ? ' Primary' : ''}" data-action="${action}">${EncodeEntities(label)}</button>`;
}

function PanelHead(title)
{
  return `<div class="PanelHead"><h2 tabindex="-1">${EncodeEntities(title)}</h2>`
    + `<button type="button" class="PanelClose" data-action="panel.close" title="${EncodeEntities(T('Close'))}" aria-label="${EncodeEntities(T('Close'))}">${Icon('x')}</button></div>`;
}

function FolderPanelHTML()
{
  let name  = state.currentpath.split('/').pop() || T('Home');
  let dirs  = state.currentdirs.length;
  let files = state.currentfiles.length;
  let bytes = state.currentfiles.reduce((sum, f) => sum + (f.size || 0), 0);

  return PanelHead(name)
    + `<div class="PanelPicture">${Icon('folder')}</div>`
    + `<p>${dirs} ${EncodeEntities(PluralWord(dirs, 'folder', 'folders'))}, ${files} ${EncodeEntities(PluralWord(files, 'file', 'files'))}<br>${HumanBytes(bytes)}</p>`
    + `<p class="PanelHint">${EncodeEntities(T('Tick ☐ on a file or folder to see what you can do with it.'))}</p>`;
}

function OnePanelHTML(name)
{
  let dir    = state.currentdirs.find(d => d.filename === name);
  let entry  = dir || state.currentfiles.find(f => f.filename === name);

  if (!entry) { return FolderPanelHTML(); }

  let visual = dir ? null : FileEntryVisual(entry, state.currentpath, name);
  let facts  = [dir ? T('Folder') : HumanBytes(entry.size)];

  if (entry.modified) { facts.push(UTCToLocal(entry.modified)); }

  return PanelHead(name)
    + `<div class="PanelPicture">${visual && visual.ismedia ? visual.icon : Icon(dir ? 'folder' : 'file')}</div>`
    + `<p>${facts.map(EncodeEntities).join('<br>')}</p>`
    + '<div class="PanelButtons">'
    + PanelButton('panel.open', T('Open'), true)
    + PanelButton(dir ? 'zip.download' : 'menu.downloadasattachment', T('Download'))
    + PanelButton('menu.sharelink', T('Share'))
    + '</div>'
    + PanelRowsHTML([name], !!dir);
}

function SeveralPanelHTML(names)
{
  let chosen = new Set(names);
  let files  = state.currentfiles.filter(f => chosen.has(f.filename));
  let dirs   = names.length - files.length;
  let bytes  = files.reduce((sum, f) => sum + (f.size || 0), 0);
  let facts  = [];

  if (dirs)         { facts.push(dirs + ' ' + PluralWord(dirs, 'folder', 'folders')); }
  if (files.length) { facts.push(files.length + ' ' + PluralWord(files.length, 'file', 'files') + ', ' + HumanBytes(bytes)); }

  return PanelHead(names.length + ' ' + T('selected'))
    + `<p>${facts.map(EncodeEntities).join('<br>')}</p>`
    + '<div class="PanelButtons">'
    + PanelButton('zip.download', T('Download ZIP'), true)
    + PanelButton('act.selectnone', T('Clear selection'))
    + '</div>'
    + PanelRowsHTML(names, false);
}

// ====================================================================
let gPanelHTML = '';

export function RenderFilePanel()
{
  let panel = E('.FilePanel');

  if (!panel) { return; }

  let shown = FilePanelShown();

  panel.hidden = !shown;
  document.body.classList.toggle('HasFilePanel', shown);

  if (!shown) { gPanelHTML = ''; return; }

  let names = SelectedEntryNames();
  let html  = !names.length ? FolderPanelHTML()
    : (names.length === 1 ? OnePanelHTML(names[0]) : SeveralPanelHTML(names));

  // The listing repaints often. An unchanged panel is left alone, so its
  // picture does not blink and the focus stays where it is.
  if (html !== gPanelHTML)
  {
    gPanelHTML      = html;
    panel.innerHTML = html;
  }
}

// ====================================================================
// Points the file actions at the selection and nothing else.
//
// Actions on ONE file read `state.currentelement`, the card a menu was
// opened on. That is the selected card here, scrolled into view first
// when the list has not drawn it.
export function AimAtSelection()
{
  let names = SelectedEntryNames();

  state.currentelement = 0;

  if (names.length !== 1) { return; }

  let find = () => Array.from(document.querySelectorAll('.FileList .FileEntry'))
    .find(row => row.getAttribute('data-name') === names[0]);

  if (!find()) { FocusRowByName(names[0]); }

  state.currentelement = find() || 0;
}

// A card's ☰ while the panel is up: add the card to the selection, and
// take the keyboard to the panel.
export function ShowInFilePanel(row, name)
{
  gSelection.add(name);
  row.classList.add('Selected');
  state.gLastSelectionAnchor = name;
  UpdateSelectionCount();

  let title = E('.FilePanel h2');

  if (title) { title.focus({ preventScroll: true }); }
}

function SetPanelClosed(closed)
{
  SaveUIState(PANEL_CLOSED_KEY, closed);
  LayoutChanged();
}

// The list is a different width now: say so to everything that measured it.
function LayoutChanged()
{
  RenderFilePanel();
  RenderActionToolbar();
  window.dispatchEvent(new Event('resize'));
}

export function WireFilePanel()
{
  let panel = E('.FilePanel');

  if (!panel) { return; }

  // Capture: before the action itself reads what it is about.
  panel.addEventListener('click', AimAtSelection, true);
  PANEL_WIDTH.addEventListener('change', LayoutChanged);
}

RegisterActions({
  'panel.close':  () => SetPanelClosed(true),
  'panel.toggle': () => SetPanelClosed(FilePanelShown()),
  'panel.more':   () => OpenFilePalette(SelectedEntryNames()),

  // Exactly what a click on the card does: the viewer, a new tab, or
  // the folder, as the user's own settings say.
  'panel.open': function()
  {
    let row = state.currentelement;

    if (!row) { return; }

    // In the filmstrip a click on a card only moves the big picture.
    if (row.closest('.AltFilmStrip')) { PreviewFile(); } else { row.click(); }
  },
});
