// ====================================================================
// The settings dialog's shell: what a setting IS, how the panel is
// DRAWN, and how the three panes stay in step.
//
// This replaces the single scrolling form. That form was one flat list —
// nineteen text boxes, twenty bare `disable…` checkboxes, one index
// switch — with no search, no statement of what a setting costs, and
// about twenty real keys that were not on it at all. Three things came
// out of the redesign:
//
//   * a CATALOGUE: one row per key with the words a person needs — a
//     group to file it under, a sentence saying what turning it on does,
//     a risk level, and whether changing it needs a restart;
//   * a RAIL of categories: First Setup, a checklist for a new server,
//     then Health, so a misconfiguration is stated before anyone has to
//     know which key controls it;
//   * a DIFF pane one click from Save, so Save is never a leap of faith —
//     every pending key, old → new, revertible one at a time.
//
// Every row is rendered ONCE and hidden with `hidden`, never removed.
// That is what keeps the diff honest: `SettingsToSave` reads every
// `[data-key]` in the document, so a field on another category still
// contributes its value. Removing rows would silently revert them.
// ====================================================================

import { AddHandler, EncodeEntities } from '../04_dom.js';
import { Q } from '../03_utils.js';
import { T } from '../00b_i18n.js';
import
{
  NextSetupStep, OpenSetupStep, RefreshSettingsSetup, SettingsIcon, SettingsSecretHTML, SettingsSetupHTML
} from './12w_settings_setup.js';
import { ChooseServerFolder, FolderFieldHTML } from './12x_folder_picker.js';

// ====================================================================
// Reading a default-on switch the way the server does: absent is on; false, 0, "false", "off" and
// "no" are off.
export function SettingIsOn(raw)
{
  if (raw === undefined || raw === null) { return true; }
  if (typeof raw === 'boolean') { return raw; }
  if (typeof raw === 'number')  { return raw !== 0; }

  let text = String(raw).trim().toLowerCase();

  if (['false', 'off', 'no'].indexOf(text) !== -1) { return false; }
  if (['true', 'on', 'yes'].indexOf(text) !== -1)  { return true; }

  let n = Number(text);

  return isNaN(n) || text === '' ? true : n !== 0;
}

// ====================================================================
// The document Save sends: the one `getconfig` returned, with each
// rendered field (`inputs`, the [data-key] elements) written over it.
//
// It used to be built the other way round — from the rendered fields
// plus a hand-kept list of keys to preserve — so every key in neither
// was deleted from the file by pressing Save: `webhooks`,
// `trustedproxies`, `allowed_commands`, `trashretentiondays`,
// `keepversions` and some twenty more, each one a setting the operator
// had made and nothing on screen said had gone. On an ADMIN save, which
// the server rebuilds from disk, the same omissions came back as a
// warning that those keys "were not applied".
//
// Redacted secrets need nothing here: `getconfig` blanks them (and drops
// `sessionkey`), and `saveconfig` reads a blank or missing secret as
// "keep what is on disk".
export function SettingsToSave(config, inputs)
{
  let new_config = Object.assign({}, config);

  for (let el of inputs)
  {
    let k = el.getAttribute('data-key');

    if (el.type === 'checkbox')
    {
      // A default-on switch is a Number key (`searchindex`); a boolean
      // there is a wrong-typed key, which stops the server binding.
      new_config[k] = el.getAttribute('data-number') ? (el.checked ? 1 : 0) : el.checked;
    }
    else if (el.type === 'number')
    {
      new_config[k] = el.value === '' ? null : Number(el.value);
    }
    else
    {
      new_config[k] = el.value;
    }
  }

  return new_config;
}

// ====================================================================
// The categories, in the order the rail shows them. After the checklist
// comes `health` on purpose: what the configuration DOES is the first
// question, and the controls that change it are the answer to the second.
export const SETTINGS_GROUPS = [
  { id: 'setup',        label: 'First Setup' },
  { id: 'health',       label: 'Health' },
  { id: 'all',          label: 'All settings' },
  { id: 'server',       label: 'Server' },
  { id: 'passwords',    label: 'Passwords' },
  { id: 'capabilities', label: 'Capabilities' },
  { id: 'search',       label: 'Search' },
  { id: 'accounts',     label: 'Accounts' },
  { id: 'tokens',       label: 'Tokens' },
  { id: 'fileonly',     label: 'File only' },
];

// Categories that are not a list of catalogue rows.
const SPECIAL_GROUPS = ['setup', 'health', 'accounts', 'tokens'];

// --------------------------------------------------------------------
// The table. `key, group, label, sentence, opts`, where opts may carry:
//
//   type      'text' (default) | 'number' | 'password' | 'switch'
//   numeric   1 for a switch the server stores as 1 / 0
//   defaulton 1 when an absent key means ON
//   restart   1 when the server reads this value only at startup
//   risk      'careful' | 'danger' — drawn as a badge
//   ro        1 for a key the form cannot write (file only)
//   ph, def   placeholder and documented default, both shown
//
// The `restart` flags are not guesses: a value read inside a service's
// loop is hot, one read before the loop or passed at spawn is not.
// `searchindexrewalkminutes` is read once by `spawn_refresher` before
// its select loop. Everything else here is re-read on use.
const ROWS = [
  // ---- server -------------------------------------------------------
  ['serverroot', 'server', 'Server Root',
    'The folder this server serves. Everything outside it is invisible.', { restart: 1, risk: 'careful', ph: '/path/to/files', folder: 1 }],
  ['hostname', 'server', 'Hostname', 'The name this server calls itself in titles and share links.', { ph: 'My Server' }],
  ['ip', 'server', 'IP Address', 'Address to listen on. 0.0.0.0 is every interface.', { restart: 1, ph: '0.0.0.0' }],
  ['port', 'server', 'Port', 'TCP port to listen on.', { type: 'number', restart: 1, ph: '9999' }],
  ['thumbdir', 'server', 'Thumbnail Dir', 'Where generated thumbnails are cached.', { ph: 'thumbnails' }],
  ['rsyncport', 'server', 'Rsync Port', 'Port rsync and scp connect to on a peer.', { type: 'number', ph: '22' }],
  ['rsyncuser', 'server', 'Rsync Username', 'Account name used for rsync over ssh.', { ph: 'user' }],
  ['maxuploadbytes', 'server', 'Max Upload Bytes', 'Largest single upload accepted, in bytes.', { type: 'number', ph: '10737418240', def: '10 GiB' }],
  ['sharemaxuploadbytes', 'server', 'Share Upload Max Bytes', 'Per request, on a share link.', { type: 'number', ph: '1073741824', def: '1 GiB' }],
  ['shareuploadquotabytes', 'server', 'Share Upload Quota', 'Total per share, across every visitor.', { type: 'number', ph: '10737418240', def: '10 GiB' }],
  ['sharemaxdownloadbytes', 'server', 'Share Download Bytes / min / visitor', '0 = none.', { type: 'number', ph: '21474836480' }],
  ['sharemaxconcurrentdownloads', 'server', 'Share Simultaneous Downloads', 'Per visitor.', { type: 'number', ph: '6' }],
  ['thumbnailformat', 'server', 'Thumbnail Format', 'webp or jpg.', { ph: 'webp' }],
  ['logformat', 'server', 'Log Format', 'text or json.', { ph: 'text' }],
  ['maxdownloadrate', 'server', 'Download Limit, all clients', 'Bytes/s, 0 = none.', { type: 'number', ph: '0' }],
  ['maxdownloadrateperconn', 'server', 'Download Limit per transfer', 'Bytes/s, 0 = none.', { type: 'number', ph: '0' }],
  ['maxuploadrate', 'server', 'Upload Limit, all clients', 'Bytes/s, 0 = none.', { type: 'number', ph: '0' }],
  ['shapeloopback', 'server', 'Limit loopback clients too', '1 = yes.', { type: 'number', ph: '0' }],
  ['updatecheck', 'server', 'Daily Update Check', '1 = on. Asks the project site once a day whether a newer build exists.', { type: 'number', ph: '0' }],

  // ---- passwords ----------------------------------------------------
  ['writepassword', 'passwords', 'Write Password',
    'See, upload, rename and delete files.', { type: 'password' }],
  ['shellpassword', 'passwords', 'Shell Password',
    'Open these settings and use shell features.', { type: 'password' }],
  ['readpassword', 'passwords', 'Read Password',
    'See and download files, but not change them.', { type: 'password' }],
  ['totpsecret', 'passwords', 'Shell 2FA Secret',
    'Optional second step for the shell password: the Base32 secret an authenticator app holds a copy of.', { type: 'password', ph: 'run: shibafileserver newtotp' }],

  // ---- capabilities -------------------------------------------------
  ['disabledelete', 'capabilities', 'Delete disabled', 'Nobody can delete a file or folder; files stay where they are.'],
  ['disablerename', 'capabilities', 'Rename disabled', 'Nobody can rename an entry.'],
  ['disablemove', 'capabilities', 'Move disabled', 'Nobody can move an entry to another folder.'],
  ['disablecopy', 'capabilities', 'Copy disabled', 'Nobody can copy an entry.'],
  ['disablenewfolder', 'capabilities', 'New folder disabled', 'Nobody can create a folder.'],
  ['disablepermanentdelete', 'capabilities', 'Permanent delete disabled', 'Delete moves to the trash only; nothing is unlinked for good.'],
  ['disableupload', 'capabilities', 'Upload disabled', 'Nobody can upload a new file.'],
  ['disableshutdown', 'capabilities', 'Shutdown disabled', 'The server cannot be stopped from the browser.'],
  ['disabletranscode', 'capabilities', 'Transcode disabled', 'Media is served as it is on disk; no re-encoding on the fly.'],
  ['disablecompress', 'capabilities', 'Compress disabled', 'Nobody can create an archive.'],
  ['disabledecompress', 'capabilities', 'Decompress disabled', 'Nobody can extract an archive.'],
  ['enableshellcommand', 'capabilities', 'Enable Shell Command',
    'NOT a sandbox: only rsync/ssh/scp are option-filtered; any other allowed tool can run any program as this server.', { risk: 'danger' }],
  ['enableffmpegthumbnailer', 'capabilities', 'ffmpeg thumbnails', 'Use ffmpeg to make thumbnails for video.'],
  ['enableprivatefiles', 'capabilities', 'Private files', 'Files named .private stay hidden from the listing.'],
  ['disablesshkeycheck', 'capabilities', 'SSH key check disabled', 'Accept a peer key without checking it first.', { risk: 'careful' }],
  ['disablemdns', 'capabilities', 'mDNS disabled', 'Stop advertising this server on the LAN.'],
  ['disableduplicate', 'capabilities', 'Duplicate disabled', 'Nobody can duplicate an entry.'],
  ['allowsymlinktargetsoutsideroot', 'capabilities', 'Symlinks outside root',
    'Follow a symlink to anywhere on the disk. Off is the secure default.', { risk: 'careful' }],
  ['enableurldownload', 'capabilities', 'Download from URL',
    'WRITE users can make this server fetch public http/https addresses.', { risk: 'careful' }],

  // ---- search -------------------------------------------------------
  ['searchindex', 'search', 'Search index',
    'Keeps a list of every file name so searches and the Recycle Bin answer at once. Off, they walk the whole tree each time.',
    { type: 'switch', numeric: 1, defaulton: 1 }],
  ['contentindex', 'search', 'Content index',
    'Finds text inside files. Off, a content search reads each file when it is asked instead of once up front.',
    { type: 'switch', numeric: 1, defaulton: 1 }],
  ['fswatch', 'search', 'Filesystem watcher',
    'Tells the indexes the moment a file changes. Off, folders are re-checked on a timer instead.',
    { type: 'switch', numeric: 1, defaulton: 1, restart: 1 }],
  ['searchindexrewalkminutes', 'search', 'Search index: full re-walk',
    'Minutes between full re-walks. 0 = never.', { type: 'number', ph: '5', def: '5', restart: 1 }],
  ['searchindexmaxentries', 'search', 'Search index: maximum entries',
    'Above this the index is dropped and re-tested hourly — the walk that pegs a CPU on a large tree.',
    { type: 'number', ph: '400000', def: '400000' }],

  // ---- file only ----------------------------------------------------
  ['keepversions', 'fileonly', 'Keep old versions', 'How many overwritten copies are kept beside a file.', { ro: 1 }],
  ['trashretentiondays', 'fileonly', 'Trash retention (days)', 'How long the trash keeps a deleted file.', { ro: 1 }],
  ['allowed_commands', 'fileonly', 'Allowed commands', 'The tools shell-capable routes may run.', { ro: 1 }],
  ['disallowuploadtypes', 'fileonly', 'Disallowed upload types', 'Extensions this server refuses to create.', { ro: 1 }],
  ['cors_origin', 'fileonly', 'CORS origin', 'Origin allowed to call this server cross-site.', { ro: 1 }],
  ['sessionmaxagehours', 'fileonly', 'Session lifetime (hours)', 'How long a login lasts before it must be repeated.', { ro: 1 }],
  ['nearbyservers', 'fileonly', 'Nearby servers', 'LAN peers found by mDNS.', { ro: 1 }],
  ['tasks', 'fileonly', 'Auto-sync tasks', 'Scheduled sync jobs.', { ro: 1 }],
];

// --------------------------------------------------------------------
/// The catalogue, one object per row.
export function SettingsCatalogue()
{
  return ROWS.map(function(entry)
  {
    let row = { key: entry[0], group: entry[1], label: entry[2], desc: entry[3] || '' };

    for (let k in entry[4] || {}) { row[k] = entry[4][k]; }

    // A capability IS a boolean, and the server stores it as JSON true /
    // false rather than 1 / 0. Defaulting these to `text` rendered every
    // `disable…` key as a text box reading "true", and the diff then
    // reported `on → true` on a dialog nobody had touched.
    row.type = row.type || (row.group === 'capabilities' ? 'switch' : 'text');

    return row;
  });
}

// --------------------------------------------------------------------
/// What a search looks through: the key, the label, the sentence and a
/// few synonyms nobody types as a key name.
export function SettingsSearchText(row)
{
  let aliases = {
    'serverroot': 'folder root directory path',
    'maxuploadbytes': 'upload size limit maximum',
    'searchindexmaxentries': 'cap limit maximum entries files',
    'searchindexrewalkminutes': 'interval period backstop rescan',
    'fswatch': 'watcher notify changes live',
    'enableprivatefiles': 'hidden dotfile',
    'allowsymlinktargetsoutsideroot': 'link symlink escape',
    'enableshellcommand': 'shell exec command run',
    'thumbdir': 'thumbnail cache directory',
  };

  return [row.key, row.label, row.desc, aliases[row.key] || '', row.group].join(' ').toLowerCase();
}

// --------------------------------------------------------------------
/// Whether a row's search text satisfies a query. Every word has to
/// appear, in any order, so "upload size" finds maxuploadbytes and
/// "size upload" finds it too.
export function SettingsRowMatches(searchtext, query)
{
  let words = String(query || '').trim().toLowerCase().split(/\s+/).filter(Boolean);

  if (!words.length) { return true; }

  let hay = String(searchtext || '').toLowerCase();

  return words.every(function(w) { return hay.indexOf(w) !== -1; });
}

// --------------------------------------------------------------------
/// Two config values that mean the same thing. `null` and `undefined`
/// are both "unset": blanking a number box writes `null`, and calling
/// that a change would put a permanent phantom row in the diff.
function SettingsSameValue(a, b)
{
  // `''` counts as unset. An empty text box writes `''`, so a key that
  // was never in the file would otherwise appear as a change the moment
  // the dialog opened — and a diff that is never empty is a diff nobody
  // reads.
  let a_unset = (a === null || a === undefined || a === '');
  let b_unset = (b === null || b === undefined || b === '');

  if (a_unset || b_unset) { return a_unset && b_unset; }

  if (typeof a === 'boolean' || typeof b === 'boolean')
  {
    return Boolean(a) === Boolean(b) && typeof a === typeof b;
  }

  return String(a) === String(b);
}

// --------------------------------------------------------------------
/// How a value reads in the diff pane.
export function SettingsFormatValue(value)
{
  if (value === null || value === undefined || value === '') { return '—'; }
  if (value === true)  { return 'on'; }
  if (value === false) { return 'off'; }

  let text = String(value);

  return text.length > 28 ? text.slice(0, 27) + '…' : text;
}

// --------------------------------------------------------------------
/// Every rendered field whose value differs from the document that was
/// loaded. `rows` supplies the restart flag and the label for the diff.
export function SettingsDiffRows(saved, config, rows)
{
  let bykey = {};
  let out   = [];

  for (let row of rows) { bykey[row.key] = row; }

  for (let row of rows)
  {
    if (row.ro) { continue; }

    let from = config[row.key];
    let to   = saved[row.key];

    // A switch is compared by what it MEANS, not by what is stored. An
    // absent `searchindex` is on, and a form that writes the default
    // back as `1` has changed nothing anyone can see.
    if (row.type === 'switch')
    {
      let from_on = row.defaulton ? SettingIsOn(from) : !!from;
      let to_on   = row.defaulton ? SettingIsOn(to)   : !!to;

      if (from_on === to_on) { continue; }

      out.push({
        key: row.key,
        label: row.label,
        restart: !!row.restart,
        from: from_on ? 'on' : 'off',
        to: to_on ? 'on' : 'off'
      });

      continue;
    }

    if (SettingsSameValue(from, to)) { continue; }

    // A new password is named, never shown.
    if (row.type === 'password')
    {
      out.push({ key: row.key, label: row.label, restart: !!row.restart, from: '', to: 'new value' });
      continue;
    }

    out.push({
      key: row.key,
      label: row.label,
      restart: !!row.restart,
      from: SettingsFormatValue(from),
      to: SettingsFormatValue(to)
    });
  }

  return out;
}

// ====================================================================
// Markup.

// The shell's live state. Module-level because the delegated handlers
// below run outside any closure that could carry it.
let SHELL = null;

function SettingsChip(row)
{
  if (row.risk === 'danger')  { return '<span class="SettingsRisk danger">dangerous</span>'; }
  if (row.risk === 'careful') { return '<span class="SettingsRisk careful">careful</span>'; }

  return '';
}

function SettingsControlHTML(row, value)
{
  let key = EncodeEntities(row.key);

  if (row.ro)
  {
    return '<span class="SettingsRowReadOnly">' + EncodeEntities(SettingsFormatValue(value)) + '</span>';
  }

  if (row.type === 'switch')
  {
    let on = row.defaulton ? SettingIsOn(value) : !!value;

    return '<label class="SettingsSwitch"><input type="checkbox" data-key="' + key + '" aria-label="' + EncodeEntities(row.label) + '"'
      + (row.numeric ? ' data-number="1"' : '') + (on ? ' checked' : '') + '></label>';
  }

  let type = (row.type === 'number') ? 'number' : (row.type === 'password' ? 'password' : 'text');
  let name = ' aria-label="' + EncodeEntities(row.label) + '"';
  let shown = (row.type === 'password') ? '' : String(value === undefined || value === null ? '' : value);
  let ph    = row.ph ? ' placeholder="' + EncodeEntities(row.ph) + '"' : '';

  let input = '<input type="' + type + '" data-key="' + key + '" value="'
    + EncodeEntities(shown) + '"' + ph + name
    + (type === 'password' ? ' autocomplete="new-password"' : '') + '>';

  if (row.folder) { return FolderFieldHTML(input, row.key); }

  return type === 'password' ? SettingsSecretHTML(input) : input;
}

function SettingsRowHTML(row, config)
{
  let hint = row.restart ? '<div class="SettingsHint">Requires server restart</div>' : '';
  let meta = row.key;

  if (row.def) { meta += ' · default ' + row.def; }
  if (row.ro)  { meta += ' · file only'; }

  return '<div class="SettingsRow" data-group="' + EncodeEntities(row.group) + '"'
    + ' data-row-key="' + EncodeEntities(row.key) + '"'
    + ' data-search="' + EncodeEntities(SettingsSearchText(row)) + '">'
    + '<div class="SettingsRowText">'
    + '<span class="SettingsRowName">' + EncodeEntities(row.label) + '</span>'
    + SettingsChip(row)
    + '<span class="SettingsRowKey">' + EncodeEntities(meta) + '</span>'
    + (row.desc ? '<span class="SettingsRowDesc">' + EncodeEntities(row.desc) + '</span>' : '')
    + '</div>'
    + '<span class="SettingsTag" data-tag-key="' + EncodeEntities(row.key) + '"></span>'
    + '<div class="SettingsRowControl">' + SettingsControlHTML(row, config[row.key]) + hint + '</div>'
    + '</div>';
}

// --------------------------------------------------------------------
/// The Health category: the server's own reading of this configuration,
/// each row naming the key that would fix it.
function SettingsHealthHTML(health)
{
  if (!health || !health.length)
  {
    return '<div class="SettingsHealthRow" data-group="health">'
      + '<span class="SettingsHealthLevel ok">ok</span>'
      + '<div class="SettingsHealthText">This server reported no configuration problems.'
      + '</div></div>';
  }

  return health.map(function(item)
  {
    let level = item.level || 'check';
    let key   = item.key || '';
    let fix   = item.fix
      ? '<a class="SettingsHealthFix" data-fix-key="' + EncodeEntities(key) + '">'
        + EncodeEntities(item.fix) + ' →</a>'
      : '';

    return '<div class="SettingsHealthRow ' + EncodeEntities(level) + '" data-group="health">'
      + '<span class="SettingsHealthLevel ' + EncodeEntities(level) + '">'
      + EncodeEntities(level === 'problem' ? 'problem' : (level === 'ok' ? 'ok' : 'check'))
      + '</span>'
      + '<div class="SettingsHealthText">' + EncodeEntities(item.text || '')
      + (key ? '<span class="SettingsRowKey">' + EncodeEntities(key) + '</span>' : '')
      + '</div>'
      + fix
      + '</div>';
  }).join('');
}

// --------------------------------------------------------------------
function SettingsRailHTML(rows, health, users, tokens)
{
  let counts = { all: rows.length, accounts: (users || []).length, tokens: (tokens || []).length, setup: '' };

  for (let row of rows) { counts[row.group] = (counts[row.group] || 0) + 1; }

  // Health counts what needs attention, so a clean server shows no number.
  if (health && health.length) { counts.health = health.length; }

  return SETTINGS_GROUPS.map(function(group)
  {
    let n = counts[group.id];

    return '<a data-group="' + EncodeEntities(group.id) + '">'
      + SettingsIcon(group.id)
      + '<b>' + EncodeEntities(T(group.label)) + '</b>'
      + (n === undefined ? '' : '<span>' + n + '</span>')
      + '</a>';
  }).join('');
}

// --------------------------------------------------------------------
function SettingsDiffHTML(changes)
{
  if (!changes.length)
  {
    return '<div class="SettingsDiffEmpty">Nothing changed yet.</div>';
  }

  return changes.map(function(change)
  {
    // Two rows, not a grid: the key and its revert on one line, the old
    // and new value on the next. A grid has to fit four cells into a
    // 300px pane, and a long key or a `restart` chip then pushes the
    // revert onto a line of its own.
    return '<div class="SettingsDiffRow" data-diff-key="' + EncodeEntities(change.key) + '">'
      + '<div class="SettingsDiffHead">'
      + '<span class="SettingsDiffKey">' + EncodeEntities(change.label) + '</span>'
      + '<button type="button" class="SettingsDiffRevert" data-revert-key="'
      + EncodeEntities(change.key) + '">Revert</button>'
      + '</div>'
      + '<div class="SettingsDiffValues">'
      + (change.from ? '<span class="SettingsDiffFrom">' + EncodeEntities(change.from) + '</span>' : '')
      + '<span class="SettingsDiffTo">' + EncodeEntities(change.to) + '</span>'
      + (change.restart ? '<span class="SettingsDiffRestart">restart</span>' : '')
      + '</div>'
      + '</div>';
  }).join('');
}

// ====================================================================
/// The whole dialog: header with the search, rail, pane, pending changes
/// and the save bar. Only the pane scrolls, so Save is always in view.
///
/// `extra.top` and `extra.health` are pre-rendered HTML the caller owns
/// (the command-line note, the missing tools); `extra.credentials` is the
/// two account/token sections. None is imported here, which is what
/// keeps this module from importing the one that imports it.
/// `extra.closeaction` is what both ways out of the dialog run.
export function SettingsShellHTML(config, rows, health, extra)
{
  extra = extra || {};

  let body  = rows.map(function(row) { return SettingsRowHTML(row, config); }).join('');
  let close = EncodeEntities(extra.closeaction || 'popup.close');

  return '<div class="SettingsShell">'
    + '<header class="SettingsHeader">'
    + '<h2>' + EncodeEntities(T('Settings')) + '</h2>'
    + '<label class="SettingsSearchBar">' + SettingsIcon('search')
    + '<input type="search" class="SettingsSearchInput" autocomplete="off"'
    + ' aria-label="Search settings" placeholder="' + EncodeEntities('Search ' + rows.length + ' settings') + '">'
    + '</label>'
    + '<button type="button" class="SettingsClose" data-action="' + close + '" aria-label="'
    + EncodeEntities(T('Close')) + '">' + SettingsIcon('close') + '</button>'
    + '</header>'
    + '<div class="SettingsShellBody">'
    + '<nav class="SettingsRail" aria-label="Setting categories">'
    + SettingsRailHTML(rows, health, config.users, config.tokens) + '</nav>'
    + '<div class="SettingsPane">'
    + SettingsSetupHTML(extra)
    + '<button type="button" class="SettingsSetupBanner" hidden><b>'
    + EncodeEntities(T('Finish setting up this server')) + '</b><span>'
    + EncodeEntities(T('Save a write password so you can upload and change files.')) + '</span></button>'
    + '<h3 class="SettingsPaneTitle"></h3>'
    + (extra.top || '')
    + '<div class="SettingsRows">' + body + '</div>'
    + '<div class="SettingsHealthList">' + SettingsHealthHTML(health) + (extra.health || '') + '</div>'
    + '<div class="SettingsCredentialPane">' + (extra.credentials || '') + '</div>'
    + '<div class="SettingsEmptyNotice" hidden>Nothing matches that search.</div>'
    + '</div>'
    + '</div>'
    + '<aside class="SettingsDiffPane" id="SettingsDiffPane" aria-label="Unsaved changes" hidden>'
    + '<div class="SettingsDiffList"></div>'
    + '<div class="SettingsDiffNote">The rest of the configuration file is kept as is.</div>'
    + '</aside>'
    + '<div class="SettingsEditorError" role="alert" style="display:none;"></div>'
    + '<footer class="SettingsSaveBar">'
    + '<span class="SettingsSaveCount" aria-live="polite">No changes</span>'
    + '<button type="button" class="SettingsReview" aria-expanded="false" aria-controls="SettingsDiffPane" hidden>'
    + EncodeEntities(T('Review')) + '</button>'
    + '<span class="SettingsSaveRestart"></span>'
    + '<button type="button" class="SettingsButton" data-action="' + close + '">'
    + EncodeEntities(extra.closelabel || T('Cancel')) + '</button>'
    + '<button type="button" class="SettingsButton primary SettingsEditorSaveButton">'
    + EncodeEntities(T('Save changes')) + '</button>'
    + '</footer>'
    + '</div>';
}

// ====================================================================
// Behaviour.

// --------------------------------------------------------------------
/// Shows one category. `all` shows every catalogue row and hides the
/// categories that are not rows.
function ShowSettingsGroup(group)
{
  if (!SHELL) { return; }

  SHELL.group = group;

  for (let a of Q('.SettingsRail a'))
  {
    let sel = a.getAttribute('data-group') === group;

    a.classList.toggle('sel', sel);
    // The rail is a sideways strip on a phone.
    if (sel) { a.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
    if (sel) { a.setAttribute('aria-current', 'true'); } else { a.removeAttribute('aria-current'); }
  }

  for (let el of Q('.SettingsPane [data-group]'))
  {
    let g = el.getAttribute('data-group');

    el.hidden = (group === 'all') ? (SPECIAL_GROUPS.indexOf(g) !== -1) : (g !== group);
  }

  let input = Q('.SettingsSearchInput')[0];

  if (input && input.value) { input.value = ''; }

  let label = '';

  for (let g of SETTINGS_GROUPS) { if (g.id === group) { label = g.label; } }

  ShowSettingsPaneHead(group === 'setup' ? '' : T(label), group !== 'setup');
  Q('.SettingsPane')[0].scrollTop = 0;

  SettingsEmptyNotice();
}

// --------------------------------------------------------------------
// The pane's heading, and the pointer back to an unfinished setup.
function ShowSettingsPaneHead(title, banner)
{
  let head = Q('.SettingsPaneTitle')[0];

  head.textContent = title;
  head.hidden      = !title;

  // Any of these three can change files, and so may a named account.
  let canchange = ['writepassword', 'adminpassword', 'shellpassword'].some(function(key)
  {
    return SHELL.secretsset.indexOf(key) !== -1;
  }) || (SHELL.config.users || []).length > 0;

  Q('.SettingsSetupBanner')[0].hidden = !banner || canchange;

  for (let note of Q('.SettingsCommandLine')) { note.hidden = !title; }
}

// --------------------------------------------------------------------
/// Filters across every category at once. A search ignores the rail —
/// the point of it is to reach a row you would not have thought to look
/// under.
function ApplySettingsSearch(query)
{
  if (!SHELL) { return; }

  let words = String(query || '').trim().toLowerCase().split(/\s+/).filter(Boolean);

  if (!words.length) { ShowSettingsGroup(SHELL.group); return; }

  for (let a of Q('.SettingsRail a')) { a.classList.remove('sel'); a.removeAttribute('aria-current'); }

  ShowSettingsPaneHead(T('Search results'), false);

  for (let el of Q('.SettingsPane [data-group]'))
  {
    if (el.classList.contains('SettingsRow'))
    {
      el.hidden = !SettingsRowMatches(el.getAttribute('data-search'), query);
    }
    else
    {
      // Health, accounts and tokens are not rows; a text search is not
      // a way to find them, so they step aside.
      el.hidden = true;
    }
  }

  SettingsEmptyNotice();
}

// --------------------------------------------------------------------
function SettingsEmptyNotice()
{
  let notice = Q('.SettingsEmptyNotice')[0];

  if (!notice) { return; }

  // Only a search can come up empty. A category with no rows of its own
  // (Health, Accounts, Tokens) is a category, not a miss.
  let input = Q('.SettingsSearchInput')[0];

  if (!input || !input.value.trim()) { notice.hidden = true; return; }

  let shown = 0;

  for (let row of Q('.SettingsRow[data-group]'))
  {
    if (!row.hidden) { shown++; }
  }

  notice.hidden = (shown > 0);
}

// --------------------------------------------------------------------
/// Recomputes the diff from the live DOM. Called on every input, which
/// is cheap: it is a read of each rendered field plus a string compare.
function RefreshSettingsDiff()
{
  if (!SHELL) { return; }

  let saved   = SettingsToSave(SHELL.config, Q('[data-key]'));
  let changes = SettingsDiffRows(saved, SHELL.config, SHELL.rows).concat(SHELL.otherchanges());
  let list    = Q('.SettingsDiffList')[0];

  if (list) { list.innerHTML = SettingsDiffHTML(changes); }

  let restarts = changes.filter(function(c) { return c.restart; }).length;
  let count    = Q('.SettingsSaveCount')[0];
  let warn     = Q('.SettingsSaveRestart')[0];
  let review   = Q('.SettingsReview')[0];

  count.textContent = !changes.length ? 'No changes'
    : (changes.length === 1 ? '1 unsaved change' : changes.length + ' unsaved changes');
  count.classList.toggle('changed', changes.length > 0);

  warn.textContent = restarts ? (restarts === 1 ? '1 needs a restart' : restarts + ' need a restart') : '';

  review.hidden = !changes.length;
  if (!changes.length) { ShowSettingsReview(false); }

  let changed = {};

  for (let change of changes) { changed[change.key] = true; }

  for (let tag of Q('.SettingsTag'))
  {
    let key    = tag.getAttribute('data-tag-key');
    let secret = Q('[data-key="' + key + '"]')[0];

    secret = secret && secret.getAttribute('autocomplete') === 'new-password';

    tag.classList.toggle('changed', !!changed[key]);
    tag.textContent = changed[key] ? T('Changed')
      : (secret ? (SHELL.secretsset.indexOf(key) !== -1 ? T('Set') : T('Not set')) : '');
  }

  RefreshSettingsSetup(saved, SHELL.secretsset, SHELL.config);

  // What the last Save complained about is being edited.
  Q('.SettingsEditorError')[0].style.display = 'none';
}

// --------------------------------------------------------------------
/// Opens or closes the list of pending changes above the save bar.
function ShowSettingsReview(open)
{
  Q('.SettingsDiffPane')[0].hidden = !open;
  Q('.SettingsReview')[0].setAttribute('aria-expanded', String(open));
}

// --------------------------------------------------------------------
/// Puts one field back to the value the file had, and refreshes.
function RevertSettingsKey(key)
{
  if (!SHELL) { return; }

  let row = null;

  for (let r of SHELL.rows) { if (r.key === key) { row = r; } }

  // Not a catalogue row: an account or a token.
  if (!row) { SHELL.revertother(key); RefreshSettingsDiff(); return; }

  let input = Q('[data-key="' + key.replace(/"/g, '\\"') + '"]')[0];

  if (!input) { return; }

  let value = SHELL.config[key];

  if (input.type === 'checkbox')
  {
    input.checked = row.defaulton ? SettingIsOn(value) : !!value;
  }
  else
  {
    input.value = (value === undefined || value === null) ? '' : String(value);
  }

  RefreshSettingsDiff();
}

// --------------------------------------------------------------------
/// A Health row's fix link: select that key's category, scroll its row
/// into view and mark it, so the warning and the control are one click
/// apart rather than two screens.
export function ShowSettingsKey(key)
{
  if (!SHELL) { return; }

  let row = null;

  for (let r of SHELL.rows) { if (r.key === key) { row = r; } }

  if (!row) { return; }

  ShowSettingsGroup(row.group);

  let el = Q('.SettingsRow[data-row-key="' + key.replace(/"/g, '\\"') + '"]')[0];

  if (!el) { return; }

  el.scrollIntoView({ block: 'center' });
  el.classList.add('flash');

  setTimeout(function() { el.classList.remove('flash'); }, 1600);

  let input = el.querySelector('[data-key]');

  if (input) { input.focus(); }
}

// ====================================================================
/// Binds the shell to the document. Called once, right after the popup
/// is mounted, with the document the fields were drawn from.
/// `extra.secretsset` lists the secrets the server holds, and
/// `extra.group` is the category to open on. `extra.otherchanges` lists
/// pending changes that are not catalogue rows (accounts and tokens), in
/// the shape `SettingsDiffRows` returns, and `extra.revertother` undoes
/// one of them by key.
export function SettingsWireShell(config, rows, extra)
{
  SHELL = { config: config, rows: rows, group: 'all', secretsset: extra.secretsset || [],
    otherchanges: extra.otherchanges, revertother: extra.revertother };

  // Delegated from stable containers: the diff list is re-rendered on
  // every keystroke, so a handler bound to its rows would not survive.
  AddHandler('.SettingsRail', 'click', function(e)
  {
    let link = e.target.closest ? e.target.closest('a[data-group]') : null;

    if (link) { e.preventDefault(); ShowSettingsGroup(link.getAttribute('data-group')); }
  });

  AddHandler('.SettingsSearchInput', 'input', function(e)
  {
    ApplySettingsSearch(e.target.value);
  });

  AddHandler('.SettingsPane', 'input', RefreshSettingsDiff);
  AddHandler('.SettingsPane', 'change', RefreshSettingsDiff);

  AddHandler('.SettingsDiffList', 'click', function(e)
  {
    let button = e.target.closest ? e.target.closest('[data-revert-key]') : null;

    if (button) { e.preventDefault(); RevertSettingsKey(button.getAttribute('data-revert-key')); }
  });

  AddHandler('.SettingsHealthList', 'click', function(e)
  {
    let link = e.target.closest ? e.target.closest('[data-fix-key]') : null;

    if (link) { e.preventDefault(); ShowSettingsKey(link.getAttribute('data-fix-key')); }
  });

  AddHandler('.SettingsReview', 'click', function()
  {
    ShowSettingsReview(Q('.SettingsDiffPane')[0].hidden);
  });

  AddHandler('.SettingsSetupBanner', 'click', function() { ShowSettingsGroup('setup'); });

  AddHandler('.SettingsPane', 'click', function(e)
  {
    let browse = e.target.closest ? e.target.closest('[data-browse-key]') : null;

    if (browse)
    {
      let field = Q('[data-key="' + browse.getAttribute('data-browse-key') + '"]')[0];

      ChooseServerFolder(field.value, function(path)
      {
        field.value = path;
        RefreshSettingsDiff();
      });
      return;
    }

    let button = e.target.closest ? e.target.closest('.SettingsReveal') : null;

    if (!button) { return; }

    let input = button.parentNode.querySelector('input');
    let show  = input.type === 'password';

    input.type = show ? 'text' : 'password';
    button.setAttribute('aria-pressed', String(show));
  });

  WireSettingsSetup();
  ShowSettingsGroup(extra.group || 'health');
  RefreshSettingsDiff();

  // An untouched server starts at the top. After that the first gap is
  // open, not counting the optional steps, and nothing on a finished setup.
  let step = !SHELL.secretsset.length ? 'readpassword'
    : ['writepassword', 'shellpassword'].filter(function(key)
    {
      return SHELL.secretsset.indexOf(key) === -1;
    })[0];

  OpenSetupStep(step || '', false);

  // After OpenModal's own deferred focus, which picks the search box.
  if (extra.group === 'setup' && step) { setTimeout(function() { OpenSetupStep(step, true); }, 30); }
}

// --------------------------------------------------------------------
/// The checklist's own controls: its mirror fields write to the rows'
/// real ones, and the diff refresh copies them back.
function WireSettingsSetup()
{
  AddHandler('.SettingsSetup', 'input', function(e)
  {
    let key = e.target.getAttribute('data-setup-key');

    // Registered before the event reaches .SettingsPane, whose refresh
    // then reads the real field with the new value in it.
    if (key) { Q('[data-key="' + key + '"]')[0].value = e.target.value; }
  });

  AddHandler('.SettingsSetup', 'keydown', function(e)
  {
    if (e.key !== 'Enter' || !e.target.getAttribute('data-setup-key')) { return; }

    e.preventDefault();
    AdvanceSettingsSetup(e.target.getAttribute('data-setup-key'));
  });

  AddHandler('.SettingsSetup', 'click', function(e)
  {
    let next = e.target.closest('[data-setup-next]');
    let head = e.target.closest('button.SettingsStepHead');

    if (next) { AdvanceSettingsSetup(next.getAttribute('data-setup-next')); return; }

    if (head)
    {
      let open = head.getAttribute('aria-expanded') === 'true';

      OpenSetupStep(open ? '' : head.parentNode.getAttribute('data-step'), !open);
    }
  });
}

function AdvanceSettingsSetup(key)
{
  let next = NextSetupStep(key);

  OpenSetupStep(next, true);

  if (!next && !Q('.SettingsReview')[0].hidden) { ShowSettingsReview(true); Q('.SettingsEditorSaveButton')[0].focus(); }
}
