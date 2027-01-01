import { AppURL } from './00_globals.js';
import { RegisterActions } from './00a_actions.js';
import { T } from './00b_i18n.js';
import { BuildPaneQueryString, SaveUIState } from './01_state.js';
import { E } from './03_utils.js';
import { EncodeEntities } from './04_dom.js';
import { CloseThisPopup, Popup } from './06_popup.js';
import { UpdateTasksToolbarBadge } from './11_streamtask.js';
import { IsWriteAction } from './14_drag_menus.js';
import { Icon } from './14a_icons.js';
import { RenderActionToolbar } from './15_render.js';
import { state } from './state.js';

// ====================================================================
// The main menu.
//
// `MenuEntries` is the one list of everything that is not about a
// particular file. The sidebar shows the most used entries directly and
// the rest in small side menus, and the search bar (14c_menusearch.js)
// finds any of them. An entry added here is therefore reachable without
// touching the sidebar: it lands in its group's side menu.
//
//   group   which side menu it belongs to (MENU_GROUPS)
//   words   other names people look for it under, English only
//   on      a switch: shown with a tick while true
//   hint    its hotkey
const SIDEBAR_FITS = window.matchMedia('(min-width: 900px)');

const MENU_GROUPS = {
  add:    'New',
  go:     'Go to',
  find:   'Find',
  view:   'View',
  tools:  'Tools',
  prefs:  'Preferences',
  server: 'Server',
};

function FileMenuEntries()
{
  return [
    { group: 'add', action: 'menu.upload', icon: 'upload', label: T('Upload'), words: 'add send files' },
    { group: 'add', action: 'menu.newfolder', icon: 'folderplus', label: T('New Folder'), hint: 'k', words: 'create directory mkdir' },
    { group: 'add', action: 'menu.newfile', icon: 'file', label: T('New File'), words: 'create text document' },
    state.urldownload
      && { group: 'add', action: 'menu.urldownload', icon: 'globe', label: T('Download from URL'), words: 'web link fetch' },

    { group: 'go', action: 'sidebar.home', icon: 'home', label: T('Home'), words: 'root top folder start' },
    { group: 'go', action: 'menu.favorites', icon: 'star', label: T('Favorites'), words: 'bookmarks starred folders' },
    { group: 'go', action: 'menu.showrecentfiles', icon: 'clock', label: T('Recent'), hint: 'e', words: 'new latest changed files' },
    // Peer discovery needs the read tier, so it would only answer a
    // signed-out visitor with a login prompt.
    state.canread !== false
      && { group: 'go', action: 'menu.shownearbyservers', icon: 'globe', label: T('Nearby Servers'), words: 'peers devices network lan' },
    { group: 'go', action: 'menu.showrecyclebin', icon: 'trash', label: T('Recycle Bin'), words: 'trash deleted restore undelete' },

    { group: 'find', action: 'menu.search', icon: 'search', label: T('Search'), hint: 't', words: 'filter files this folder' },
    { group: 'find', action: 'menu.deepsearch', icon: 'search', label: T('Deep Search'), hint: 'f', words: 'find files subfolders recursive' },
    { group: 'find', action: 'menu.contentsearch', icon: 'search', label: T('Content Search'), words: 'find text inside files grep' },
    state.semanticsearch
      && { group: 'find', action: 'menu.semanticsearch', icon: 'search', label: T('Search by Meaning'), words: 'semantic ai' },
    { group: 'find', action: 'menu.selectbypattern', icon: 'cursor', label: T('Select by Pattern'), words: 'wildcard regex glob' },
  ];
}

function ViewMenuEntries()
{
  return [
    { group: 'view', action: 'menu.chooseview', icon: 'grid', label: T('View Style'), hint: 'v', words: 'layout list grid thumbnails cards' },
    { group: 'view', action: 'menu.choosesort', icon: 'sort', label: T('Sort'), hint: 's', words: 'order name size date' },
    { group: 'view', action: 'menu.zoomin', icon: 'plus', label: T('Zoom In'), hint: '.', words: 'bigger text font size larger' },
    { group: 'view', action: 'menu.zoomout', icon: 'minus', label: T('Zoom Out'), hint: ',', words: 'smaller text font size' },
    { group: 'view', action: 'menu.toggledualpane', icon: 'columns', label: T('Dual Pane'), hint: '\\', on: !!state.gDualPane, words: 'split two side by side' },
    { group: 'view', action: 'menu.togglehiddenfiles', icon: 'eye', label: T('Show Hidden Files'), hint: 'i', on: !!state.showhiddenfiles, words: 'dotfiles invisible' },
    // On a narrow window the sidebar is always a drawer.
    SIDEBAR_FITS.matches
      && { group: 'view', action: 'sidebar.pin', icon: 'sidebar', label: T('Sidebar'), on: !SidebarHidden(), words: 'show hide menu collapse full width' },
    { group: 'view', action: 'menu.normalslideshow', icon: 'play', label: T('Slide Show'), hint: 'z', words: 'photos pictures play' },
    { group: 'view', action: 'menu.deepslideshow', icon: 'play', label: T('Deep Slide Show'), hint: 'x', words: 'photos pictures subfolders play' },
  ];
}

function ServerMenuEntries()
{
  return [
    { group: 'tools', action: 'menu.diskusage', icon: 'chart', label: T('Disk Usage'), words: 'space size storage big folders' },
    { group: 'tools', action: 'duplicates.find', icon: 'copy', label: T('Find Duplicates'), words: 'same identical copies' },
    { group: 'tools', action: 'menu.showtaskspanel', icon: 'tasks', label: T('Tasks'), words: 'sync background running progress' },
    // Both need the write tier on the server, so a reader is not offered
    // an entry that can only answer "please log in first".
    state.canwrite
      && { group: 'tools', action: 'menu.showauditlog', icon: 'log', label: T('Activity Log'), words: 'audit history who changed' },
    { group: 'tools', action: 'jobs.show', icon: 'gear', label: T('Background Jobs'), words: 'running conversions queue' },
    { group: 'tools', action: 'menu.showqrcode', icon: 'qr', label: T('QR Code'), words: 'phone address url share server' },
    { group: 'tools', action: 'menu.showundohistory', icon: 'undo', label: T('Undo'), words: 'history revert take back' },

    { group: 'prefs', action: 'menu.showthemepicker', icon: 'palette', label: T('Theme'), words: 'colour color dark mode light appearance' },
    { group: 'prefs', action: 'menu.customizetoolbar', icon: 'toolbar', label: T('Customize toolbar'), words: 'buttons icons text labels configure' },
    { group: 'prefs', action: 'menu.language', icon: 'globe', label: T('Language'), words: 'translation english' },
    { group: 'prefs', action: 'menu.showhotkeys', icon: 'keyboard', label: T('Hotkeys'), hint: 'h', words: 'help keyboard shortcuts' },
    { group: 'prefs', action: 'menu.toggleoneclickopen', icon: 'cursor', label: T('One Click Open'), on: !!state.oneclickopen, words: 'click behaviour' },
    { group: 'prefs', action: 'menu.toggleoneclickdownload', icon: 'download', label: T('One Click Download'), hint: ';', on: !!state.oneclickdownload, words: 'click behaviour' },

    // First run: the local operator opens the full settings, and anyone
    // else gets the setup form, the only thing that can configure it.
    (state.canmanage || state.firstrun)
      && { group: 'server', action: 'menu.editsettings', icon: 'gear', label: T('Settings'), words: 'configuration options password port shared folder setup' },
    state.canmanage
      && { group: 'server', action: 'menu.manageaccounts', icon: 'users', label: T('Accounts & Shares'), words: 'users people permissions links tokens' },
    // A passkey is registered for the password you are signed in with.
    state.passkeys && state.passkeys.built && state.loggedin
      && { group: 'server', action: 'menu.passkeys', icon: 'key', label: T('Passkeys'), words: 'fingerprint face login security' },
    { group: 'server', action: 'menu.login', icon: state.canwrite ? 'logout' : 'key', label: state.canwrite ? T('Logout') : T('Login'), hint: 'w', words: 'sign in out password account' },
    state.canshell
      && { group: 'server', action: 'menu.shutdownserver', icon: 'power', label: T('Shutdown Server'), words: 'stop quit exit turn off' },
  ];
}

export function MenuEntries()
{
  return FileMenuEntries().concat(ViewMenuEntries(), ServerMenuEntries()).filter(Boolean);
}

export function MenuGroupName(group)
{
  return T(MENU_GROUPS[group] || group);
}

// ====================================================================
// The inside of one menu row: icon, name, tick, hotkey.
export function MenuRowHTML(entry)
{
  return `${Icon(entry.icon)}<span class="MenuRowName">${EncodeEntities(entry.label)}</span>`
    + (entry.on ? `<span class="MenuRowOn" role="img" aria-label="${EncodeEntities(T('On'))}">${Icon('check')}</span>` : '')
    + (entry.count ? `<span class="MenuRowHint">${entry.count}</span>` : '')
    + (entry.hint ? `<span class="MenuRowHint" aria-hidden="true">${EncodeEntities(entry.hint)}</span>` : '');
}

// A row that needs a write password stays visible without one, dimmed
// and with the reason in its tooltip.
export function MenuRowAttributes(entry)
{
  return (!state.canwrite && IsWriteAction(entry.action))
    ? `aria-disabled="true" title="${EncodeEntities(T('Needs write password'))}"`
    : `data-action="${entry.action}"`;
}

// ====================================================================
// A side menu: every entry of `groups` that `skip` does not name.
function OpenSideMenu(anchor, groups, skip, position)
{
  let html = groups.map(function(group)
  {
    let rows = MenuEntries().filter(e => e.group === group && skip.indexOf(e.action) === -1);

    return rows.map(e =>
      `<a class="MenuRow${!state.canwrite && IsWriteAction(e.action) ? ' Disabled' : ''}" ${MenuRowAttributes(e)}>${MenuRowHTML(e)}</a>`
    ).join('');
  }).join('');

  Popup(
    `<div class="ContextMenu SideMenu">${html}</div>`,
    { parent: anchor, position: position || 'right', closeonmouseout: 1, width: '17em' }
  );
}

// ====================================================================
// The sidebar.
//
// Rows that some other module looks up by class keep that class: the
// favourites list and the QR code open beside their row, and the tasks
// badge is drawn onto its row.
const SIDEBAR_PLACES = [
  ['sidebar.home'],
  ['menu.favorites', 'FavoriteFoldersButton'],
  ['menu.showrecentfiles', 'RecentFilesButton'],
  ['menu.shownearbyservers'],
  ['menu.showrecyclebin'],
];

const SIDEBAR_TOOLS = [
  ['menu.diskusage'],
  ['duplicates.find'],
  ['menu.showtaskspanel', 'TasksToolbarButton'],
  ['menu.showauditlog'],
];

const SIDEBAR_ACTIONS = SIDEBAR_PLACES.concat(SIDEBAR_TOOLS).map(pair => pair[0]);

// The groups whose other entries follow the tools.
const SIDEBAR_MORE_GROUPS = ['tools', 'find'];

let gSidebarTrashCount = 0;

export function SetSidebarTrashCount(count)
{
  gSidebarTrashCount = count;
}

function SidebarGroupButton(action, icon, label, extraclass)
{
  return `<button type="button" class="SidebarRow ${extraclass || ''}" aria-haspopup="menu" data-action="${action}">`
    + `${Icon(icon)}<span class="MenuRowName">${EncodeEntities(label)}</span>${Icon('right')}</button>`;
}

export function RenderSidebar()
{
  let bar = E('.Sidebar');

  if (!bar) { return; }

  let entries = MenuEntries();
  let row     = function(pair)
  {
    let entry = entries.find(e => e.action === pair[0]);

    if (!entry) { return ''; }

    if (entry.action === 'menu.showrecyclebin') { entry.count = gSidebarTrashCount; }

    // The hotkeys stay in the menus and the search results: down a
    // permanent column of the page they are noise.
    entry.hint = '';

    let here = entry.action === 'sidebar.home' && state.currentpath === '/';

    return `<button type="button" class="SidebarRow ${pair[1] || ''}${here ? ' Current' : ''}"`
      + `${here ? ' aria-current="page"' : ''} ${MenuRowAttributes(entry)}>${MenuRowHTML(entry)}</button>`;
  };

  bar.innerHTML = `
    <div class="SidebarBrand">
      <img src="${AppURL('/_static/icon.svg')}" alt="" width="32" height="32">
      <span class="MenuRowName">ShibaFileServer</span>
      <button type="button" class="PanelClose SidebarHide" title="${EncodeEntities(T('Hide the sidebar'))}"
        aria-label="${EncodeEntities(T('Hide the sidebar'))}" data-action="sidebar.pin">${Icon('sidebar')}</button>
    </div>
    <button type="button" class="SidebarNew" aria-haspopup="menu" data-action="sidebar.new">
      ${Icon('plus')}<span class="MenuRowName">${EncodeEntities(T('New'))}</span>${Icon('down')}
    </button>
    <div class="SidebarScroll">
      ${SIDEBAR_PLACES.map(row).join('')}
      ${SidebarGroupButton('sidebar.view', 'grid', T('View'), 'SidebarNarrowOnly')}
      <div class="SidebarHeading">${EncodeEntities(T('Tools'))}</div>
      ${SIDEBAR_TOOLS.map(row).join('')}
      <div class="SidebarMoreTools">
        ${entries.filter(e => SIDEBAR_MORE_GROUPS.includes(e.group) && !SIDEBAR_ACTIONS.includes(e.action)).map(e => row([e.action])).join('')}
      </div>
      ${SidebarGroupButton('sidebar.tools', 'more', T('More tools'))}
    </div>
    <div class="SidebarFoot">
      ${SidebarGroupButton('sidebar.prefs', 'sliders', T('Preferences'))}
      ${row(['menu.customizetoolbar'])}
      ${row(['menu.editsettings'])}
      ${state.canwrite
        ? SidebarGroupButton('sidebar.account', 'user', T('Signed in'))
        : row(['menu.login'])}
    </div>`;

  UpdateTasksToolbarBadge();
  FitSidebarTools();
}

// ====================================================================
// Lists the remaining tools in the sidebar itself when all of them fit
// without scrolling, and behind "More tools" when they do not. The QR
// code opens beside whichever row stands for it.
export function FitSidebarTools()
{
  let scroll = E('.SidebarScroll');

  if (!scroll) { return; }

  let tools = scroll.querySelector('.SidebarMoreTools');
  let more  = scroll.querySelector('[data-action="sidebar.tools"]');

  tools.hidden = false;
  more.hidden  = true;

  let fits = scroll.scrollHeight <= scroll.clientHeight;

  tools.hidden = !fits;
  more.hidden  = fits;

  tools.querySelector('[data-action="menu.showqrcode"]').classList.toggle('QRCodeButton', fits);
  more.classList.toggle('QRCodeButton', !fits);
}

// ====================================================================
// From 900px the sidebar stands beside the page until it is hidden. The
// class is on <html> because the script in the page's head sets it from
// the saved choice before anything is painted (src/features/page.shiba):
// set any later, the page would jump sideways on every folder opened.
function SidebarHidden()
{
  return document.documentElement.classList.contains('SidebarHidden');
}

function SetSidebarHidden(hidden)
{
  document.documentElement.classList.toggle('SidebarHidden', hidden);
  SaveUIState('sidebar.hidden', hidden);
  RenderActionToolbar();

  // The button that was pressed is gone; its opposite takes the focus.
  E(hidden ? '.DrawerButton' : '.SidebarHide').focus();

  // The list is a different width now: say so to everything that
  // measured it.
  window.dispatchEvent(new Event('resize'));
}

// The ☰ button brings back a hidden sidebar, or opens the drawer.
function OnDrawerButton()
{
  if (SIDEBAR_FITS.matches)
  {
    SetSidebarHidden(false);
  } else
  {
    ToggleDrawer(!document.body.classList.contains('DrawerOpen'));
  }
}

// ====================================================================
// Below 900px the sidebar is a drawer over the page.
export function ToggleDrawer(open)
{
  let on = document.body.classList.toggle('DrawerOpen', open);
  let button = E('.DrawerButton');

  if (button) { button.setAttribute('aria-expanded', on ? 'true' : 'false'); }

  if (on)
  {
    let first = E('.Sidebar button');

    if (first) { first.focus(); }
  }
}

export function WireSidebar()
{
  let bar = E('.Sidebar');

  if (!bar) { return; }

  // A row that opens a side menu keeps the drawer: the menu sits beside
  // the row. Every other row is the end of the visit.
  bar.addEventListener('click', function(e)
  {
    let row = e.target.closest('[data-action]');

    if (row && !row.hasAttribute('aria-haspopup')) { ToggleDrawer(false); }
  });

  E('.DrawerShade').addEventListener('click', () => ToggleDrawer(false));

  document.addEventListener('keydown', function(e)
  {
    if (e.key === 'Escape' && document.body.classList.contains('DrawerOpen') && !E('.Popup'))
    {
      ToggleDrawer(false);
      E('.DrawerButton').focus();
    }
  });

  // An entry chosen in a side menu ends the visit as well.
  document.addEventListener('click', function(e)
  {
    if (e.target.closest && e.target.closest('.SideMenu [data-action]')) { ToggleDrawer(false); }
  });
}

RegisterActions({
  'sidebar.toggle':  OnDrawerButton,
  'sidebar.pin':     (e, el) => { CloseThisPopup(el); SetSidebarHidden(!SidebarHidden()); },
  'sidebar.home':    () => { window.location.href = AppURL('/') + BuildPaneQueryString(); },
  'sidebar.new':     (e, el) => OpenSideMenu(el, ['add'], []),
  'sidebar.view':    (e, el) => OpenSideMenu(el, ['view'], []),
  'sidebar.tools':   (e, el) => OpenSideMenu(el, SIDEBAR_MORE_GROUPS, SIDEBAR_ACTIONS),
  'sidebar.prefs':   (e, el) => OpenSideMenu(el, ['prefs'], ['menu.customizetoolbar']),
  'sidebar.account': (e, el) => OpenSideMenu(el, ['server'], ['menu.editsettings']),
  'toolbar.view':    (e, el) => OpenSideMenu(el, ['view'], [], 'bottom'),
});
