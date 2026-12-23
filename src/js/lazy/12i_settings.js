import { AppURL } from '../00_globals.js';
import { RegisterActions } from '../00a_actions.js';
import { T } from '../00b_i18n.js';
import { Q } from '../03_utils.js';
import { AddHandler, EncodeEntities, PromoteAnchorButtons } from '../04_dom.js';
import { API, ClearETagCache } from '../05_api.js';
import { CloseThisPopup, ErrorPopup, Parent, Popup } from '../06_popup.js';
import { Toast } from '../07_search.js';
import { RequireAuth } from '../08_sort_view.js';
import { RenderActionToolbar, RenderSelectionBottomBar } from '../15_render.js';
import { RefreshCurrentFolder, RenderUploadForm } from '../16_panes.js';
import { state } from '../state.js';
import { SettingsCatalogue, SettingsShellHTML, SettingsToSave, SettingsWireShell } from './12j_settings_ui.js';

// The shell module owns these now (it needs them to draw and diff the
// rows, and importing them back from here would close a module cycle).
// Re-exported so the unit tests keep one import site.
export { SettingIsOn, SettingsToSave } from './12j_settings_ui.js';

// ====================================================================
// Settings editor — `shibafileserver.cfg` as a form.
//
// Fetches the config, renders one field per setting, saves back as
// JSON. Two rules the server end depends on: an EMPTY password field
// means "keep the current value" (`getconfig` blanks the hashes before
// sending, so a plain round-trip must not wipe them), and JSON `null`
// is the explicit clear-it sentinel.
//
// Every key the form does not render — auto-managed ones (openwith,
// nearbyservers, servertasks, passwordepoch), config-file-only tuning,
// anything a newer build added — is preserved as-is (SettingsToSave).
// ====================================================================
// ====================================================================
// --------------------------------------------------------------------
// Optional external tools this server cannot find, and what each one
// turns off.
//
// `window.missingtools` is bootstrapped by the browse page and is empty
// for anyone below WRITE — the person who can install ImageMagick is
// the operator, and an anonymous visitor learns nothing useful from a
// software inventory of the box.
//
// This is a settings SECTION rather than only a toast because a toast
// is gone by the time the user wonders why the gallery has no
// thumbnails. It is the standing answer; ReportMissingTools() below is
// the one that finds them.
function MissingToolsSectionHTML()
{
  let tools = state.missingtools || [];

  if (!tools.length) { return ''; }

  let rows = tools.map(function(t)
  {
    return '<div class="SettingsHint">'
      + '<b>' + EncodeEntities(t.label) + '</b> (<code>'
      + EncodeEntities(t.program) + '</code>) — without it, '
      + EncodeEntities(t.powers) + ' will not work.'
      + '</div>';
  }).join('');

  return '<div class="SettingsSection MissingToolsSection">'
    + '<div class="SettingsSectionTitle">⚠️ Missing optional tools</div>'
    + rows
    + '<div class="SettingsHint">These are optional — the server runs '
    + 'without them. Install one and restart to turn its feature back on.'
    + '</div>'
    + '</div>';
}

// ====================================================================
// Named accounts and API tokens, as rows in the settings editor.
//
// Both tables were config-file-only until now. That is the most
// error-prone hand edit this server asks for: the entry is JSON, `root`
// is relative to the *served* root while every instinct says to write an
// absolute path, and the two failure modes are silent in opposite
// directions — a malformed entry is dropped at load with one log line,
// and a well-formed entry naming a scope that does not exist
// authenticates and is then refused by every route.
//
// Worse, the settings editor actively destroyed them. It rebuilds the
// config document from the fields it renders plus a short list of keys
// it preserves untouched; `users` and `tokens` were in neither, so
// opening ⚙ Settings and pressing Save deleted every named account and
// every API token on the server. These sections are what makes that
// round trip whole.
//
// Secrets are never shown. `getconfig` blanks `users[].password` and
// `tokens[].token`, and `restore_blanked_entry_secrets` puts each back
// from disk BY NAME when the submitted value is empty — so an empty box
// means "keep", a typed value means "rotate", and renaming an entry is
// deliberately a credential reset rather than a silent carry-over.

// The three tiers, in the one order they are ever presented.
var ACCOUNT_LEVELS = ['read', 'write', 'admin', 'shell'];

function AccountLevelOptions(selected)
{
  return ACCOUNT_LEVELS.map(function(level)
  {
    let sel = (String(selected || 'read').toLowerCase() === level) ? ' selected' : '';

    return '<option value="' + level + '"' + sel + '>' + level + '</option>';
  }).join('');
}

// --------------------------------------------------------------------
// Reads `disabled` exactly as the server does (users::is_disabled): the
// JSON boolean plus the string spellings a hand-edited file contains. A
// panel that disagreed with the loader about what "disabled" means would
// show a suspended account as live — or, far worse, a live one as
// suspended.
export function AccountIsDisabled(entry)
{
  let raw = entry ? entry.disabled : null;

  if (raw === true)  { return true; }
  if (raw === false || raw === null || raw === undefined) { return false; }
  if (typeof raw === 'number') { return raw !== 0; }

  return ['1', 'true', 'yes', 'on'].indexOf(String(raw).trim().toLowerCase()) !== -1;
}

// --------------------------------------------------------------------
// `quotabytes` as the box shows it: a whole G/M/K when exact,
// else bytes; '' for none.
export function QuotaInputText(bytes)
{
  bytes = Number(bytes) || 0;

  if (bytes <= 0) { return ''; }

  let units = [['T', 1099511627776], ['G', 1073741824], ['M', 1048576], ['K', 1024]];

  for (let [suffix, size] of units)
  {
    if (bytes % size === 0) { return (bytes / size) + suffix; }
  }

  return String(bytes);
}

// The box back to bytes: '' → 0, '10G' / '500 MB' / '1048576'. An
// unreadable value is sent as typed, so saveconfig names the problem.
export function ParseQuotaInput(text)
{
  text = String(text || '').trim();

  if (!text) { return 0; }

  let match = /^(\d+(?:\.\d+)?)\s*([KMGT]?)i?B?$/i.exec(text);

  if (!match) { return text; }

  let scale = { '': 1, K: 1024, M: 1048576, G: 1073741824, T: 1099511627776 };

  return Math.round(parseFloat(match[1]) * scale[match[2].toUpperCase()]);
}

// --------------------------------------------------------------------
// One row. `kind` is 'user' or 'token'; the two differ only in the
// secret's label, the 🎲 generator and the token's expiry column, so
// they share one builder rather than two that drift.
function CredentialRowHTML(kind, entry)
{
  entry = entry || {};

  let secretlabel = (kind === 'token') ? 'Token' : 'Password';
  let disabled    = AccountIsDisabled(entry) ? ' checked' : '';
  let expirycell  = '';

  if (kind === 'token')
  {
    // Shown as a date, stored as the Unix seconds the server reads.
    // `0` (never) shows as an empty box, which is what "no expiry"
    // looks like to anyone who has not read tokens.shiba.
    let expires = Number(entry.expires || 0);
    let asdate  = '';

    if (expires > 0)
    {
      try
      {
        asdate = new Date(expires * 1000).toISOString().slice(0, 10);
      }
      catch (e)
      {
        asdate = '';
      }
    }

    expirycell =
      '<label class="CredentialFieldLabel">Expires'
      + '<input type="date" class="CredentialExpires" value="' + EncodeEntities(asdate) + '">'
      + '</label>';
  }

  // Users only: a quota caps the account's root.
  let quotacell = (kind === 'user')
    ? '<label class="CredentialFieldLabel">Quota'
      + '<input type="text" class="CredentialQuota" value="'
      + EncodeEntities(QuotaInputText(entry.quotabytes)) + '" placeholder="none, or 10G">'
      + '</label>'
    : '';

  let generate = (kind === 'token')
    ? '<a class="Color3 CredentialGenerateButton" data-action="settings.credential.generate">🎲 Generate</a>'
    : '';

  return '<div class="CredentialRow" data-kind="' + EncodeEntities(kind) + '">'
    + '<label class="CredentialFieldLabel">Name'
    + '<input type="text" class="CredentialName" value="'
    + EncodeEntities(String(entry.name || '')) + '" placeholder="sam">'
    + '</label>'
    + '<label class="CredentialFieldLabel">' + secretlabel
    + '<input type="text" class="CredentialSecret" value="" placeholder="unchanged" autocomplete="off">'
    + '</label>'
    + '<label class="CredentialFieldLabel">Level'
    + '<select class="CredentialLevel">' + AccountLevelOptions(entry.level) + '</select>'
    + '</label>'
    + '<label class="CredentialFieldLabel">Root'
    + '<input type="text" class="CredentialRoot" value="'
    + EncodeEntities(String(entry.root || '/')) + '" placeholder="/">'
    + '</label>'
    + expirycell
    + quotacell
    + '<label class="CredentialFieldLabel CredentialToggle">'
    + '<input type="checkbox" class="CredentialDisabled"' + disabled + '> Disabled'
    + '</label>'
    + generate
    + '<a class="Color1 CredentialRemoveButton" data-action="settings.credential.remove">🗑</a>'
    + '</div>';
}

// --------------------------------------------------------------------
// The whole section for one of the two tables.
function CredentialSectionHTML(kind, entries, title, hint)
{
  let rows = (entries || []).map(function(entry)
  {
    return CredentialRowHTML(kind, entry);
  }).join('');

  return '<div class="SettingsSection CredentialSection">'
    + '<div class="SettingsSectionTitle">' + EncodeEntities(title) + '</div>'
    + '<div class="CredentialRows" data-kind="' + EncodeEntities(kind) + '">' + rows + '</div>'
    + '<div class="ButtonBar" style="justify-content:flex-start;">'
    + '<a class="Color3 CredentialAddButton" data-action="settings.credential.add" data-kind="'
    + EncodeEntities(kind) + '">➕ Add</a>'
    + '</div>'
    + '<div class="SettingsHint">' + EncodeEntities(hint) + '</div>'
    + '</div>';
}

// --------------------------------------------------------------------
// Serializes one section back into the array the config file holds.
//
// Three rules the server end depends on:
//   * an empty secret means "keep what is on disk", matched BY NAME in
//     `restore_blanked_entry_secrets`;
//   * a row with no name is dropped — that is what a half-finished
//     ➕ Add looks like, and `load_users` would drop it anyway with a
//     log line nobody reads;
//   * `root` is sent exactly as typed, because
//     `users::resolve_configured_root` is what interprets it. A second
//     interpretation here is a second thing to keep in step.
function CollectCredentialRows(kind)
{
  let out = [];

  let container = Q('.CredentialRows[data-kind="' + kind + '"]')[0];

  if (!container) { return out; }

  for (let row of container.querySelectorAll('.CredentialRow'))
  {
    let nameinput = row.querySelector('.CredentialName');
    let name      = (nameinput ? nameinput.value : '').trim();

    if (!name) { continue; }

    let levelinput = row.querySelector('.CredentialLevel');
    let rootinput  = row.querySelector('.CredentialRoot');

    let entry = {
      name:   name,
      level:  levelinput ? levelinput.value : 'read',
      root:   ((rootinput ? rootinput.value : '/').trim()) || '/'
    };

    let secretinput = row.querySelector('.CredentialSecret');

    entry[kind === 'token' ? 'token' : 'password'] =
      (secretinput ? secretinput.value : '').trim();

    let disabledinput = row.querySelector('.CredentialDisabled');

    if (disabledinput && disabledinput.checked)
    {
      entry.disabled = true;
    }

    let quotainput = row.querySelector('.CredentialQuota');
    let quota      = quotainput ? ParseQuotaInput(quotainput.value) : 0;

    if (quota)
    {
      entry.quotabytes = quota;
    }

    if (kind === 'token')
    {
      let expiryinput = row.querySelector('.CredentialExpires');
      let raw         = (expiryinput ? expiryinput.value : '').trim();

      // Midnight UTC on the chosen day. The server's test is
      // `now > expires`, so a token expires at the start of the day
      // named — which is what a box labelled "Expires" means to
      // everyone who is not reading the comparison.
      let stamp = raw ? Math.floor(Date.parse(raw + 'T00:00:00Z') / 1000) : 0;

      entry.expires = (isFinite(stamp) && stamp > 0) ? stamp : 0;
    }

    out.push(entry);
  }

  return out;
}

// --------------------------------------------------------------------
// A fresh token value: 32 bytes from `crypto.getRandomValues`, hex.
//
// The same size and shape as the one `shibafileserver newtoken` mints,
// because it is the same kind of thing — a bearer credential with
// nothing behind it. Generated in the browser so the operator can copy
// it before it leaves: the next startup replaces it with its Argon2
// hash, after which nobody can read it back out of the config file.
//
// Returns '' when there is no secure RNG. Refusing is the only honest
// outcome — a Math.random() credential looks exactly like a real one
// and is guessable.
function GenerateTokenValue()
{
  if (!window.crypto || !window.crypto.getRandomValues)
  {
    return '';
  }

  let bytes = new Uint8Array(32);

  window.crypto.getRandomValues(bytes);

  return Array.prototype.map.call(bytes, function(b)
  {
    return ('0' + b.toString(16)).slice(-2);
  }).join('');
}

// --------------------------------------------------------------------
// The row controls. Delegated rather than bound, because ➕ Add creates
// rows after the popup was built and `AddHandler` only ever sees the
// elements that existed when it ran.
RegisterActions({
  'settings.credential.add': function(e, el)
  {
    let kind      = el.getAttribute('data-kind');
    let container = Q('.CredentialRows[data-kind="' + kind + '"]')[0];

    if (!container) { return; }

    let holder = document.createElement('div');

    holder.innerHTML = CredentialRowHTML(kind, {});

    let row = holder.firstElementChild;

    container.appendChild(row);

    // An href-less <a> is neither focusable nor operable by Enter until
    // it is promoted, and the one pass OpenModal runs happened before
    // this row existed.
    PromoteAnchorButtons(row);

    let nameinput = row.querySelector('.CredentialName');

    if (nameinput) { nameinput.focus(); }
  },

  'settings.credential.remove': function(e, el)
  {
    let row = Parent(el, '.CredentialRow');

    if (row && row.parentNode)
    {
      row.parentNode.removeChild(row);
    }
  },

  'settings.credential.generate': function(e, el)
  {
    let row = Parent(el, '.CredentialRow');

    if (!row) { return; }

    let value = GenerateTokenValue();

    if (!value)
    {
      Toast('This browser has no secure random source, so no token was generated.', 8000, 'error');
      return;
    }

    let input = row.querySelector('.CredentialSecret');

    if (input)
    {
      input.value = value;
      input.select();
    }

    Toast('Copy this token now — after the next server start only its hash is kept.', 9000);
  },

  // ------------------------------------------------------------------
  // Sign everybody out, this browser included.
  //
  // The session cookie carries the whole session and is merely signed by
  // the server, so there is no session table to clear: a forgotten or
  // stolen cookie stayed valid for the rest of its 24 h life. Bumping
  // the password epoch is what revokes them, and until now the only way
  // to bump it was to change a password.
  //
  // Confirmed rather than immediate, because every other open tab —
  // including anyone else's — has to log in again.
  'settings.revokesessions': function()
  {
    let popupclass = Popup(
      '<div class="Pad50 Raised" style="border:0.1em outset #aaa; max-width:32em;">'
      + '<div class="TitleBar">🚪 Sign out everywhere</div>'
      + '<div class="Pad50">'
      + '<p>Every signed-in session on this server stops working immediately, '
      + 'including this one. Nobody is locked out — everyone simply logs in again '
      + 'with the same password.</p>'
      + '<p>Passwords are not changed.</p>'
      + '<div class="ButtonBar">'
      + '<a class="Color1 RevokeSessionsConfirmButton">Yes, sign everyone out</a>'
      + '<button type="button" data-action="popup.close">' + T('Cancel') + '</button>'
      + '</div></div></div>',
      { closeonmouseout: 0, width: 'auto' }
    );

    AddHandler('.RevokeSessionsConfirmButton', 'click', async function()
    {
      let result = await API('/_fileapi/revokesessions', {});

      CloseThisPopup(popupclass);

      if (!result) { return; }

      Toast('🚪 All sessions revoked. Log in again to continue.', 6000);

      // This browser's cookie is among the revoked ones, so mirror what
      // the server just did rather than leaving the page drawn for a
      // tier it no longer holds.
      state.loggedin        = false;
      state.canwrite        = false;
      state.canread  = false;

      ClearETagCache();

      RenderActionToolbar();
      RenderSelectionBottomBar();
      RenderUploadForm();

      await RefreshCurrentFolder();
    });
  }
});

// ====================================================================
// The two credential tables and the session button, as pane content.
//
// They are not catalogue rows: an account is a whole record rather than
// a scalar, and a token has an expiry column a row cannot express. The
// shell mounts them once and shows them only under their own category —
// which is also what keeps `CollectCredentialRows` able to read every
// row back on Save.
function SettingsCredentialPaneHTML(config)
{
  let sessions =
    '<div class="SettingsSection">'
    + '<div class="SettingsSectionTitle">🚪 Sessions</div>'
    + '<div class="ButtonBar" style="justify-content:flex-start;">'
    + '<a class="Color1" data-action="settings.revokesessions">Sign out everywhere</a>'
    + '</div>'
    + '<div class="SettingsHint">Invalidates every signed-in session on this server, this '
    + 'one included, without changing any password.</div>'
    + '</div>';

  return '<div data-group="accounts">'
    + CredentialSectionHTML(
      'user',
      config.users,
      '👤 Named accounts',
      'Each account has its own password and its own root, which is relative to the '
        + 'server root — write /Shared, not /home/me/Shared. Leave the password blank to '
        + 'keep the current one. Disabled accounts keep their password and cannot log in. '
        + 'Quota caps everything under a scoped root, trash included (e.g. 10G).'
    )
    + sessions
    + '</div>'
    + '<div data-group="tokens">'
    + CredentialSectionHTML(
      'token',
      config.tokens,
      '🔑 API tokens',
      'For scripts rather than people. Press Generate, copy the value immediately — the '
        + 'next server start replaces it with a hash and it can never be read back. '
        + 'An empty expiry means the token never expires.'
    )
    + '</div>';
}


// ====================================================================
// Settings editor — fetches shibafileserver.cfg, renders each setting
// as a form field, and saves back as JSON on confirmation. Keys it does
// not render are preserved as-is (SettingsToSave).
export async function EditSettings()
{
  // Use direct fetch instead of API() wrapper so we can handle
  // auth-required errors with RequireAuth retry instead of ErrorPopup.
  //
  // This is the one raw fetch in the module with no try/catch, so a
  // network failure (offline, DNS, CORS) threw past this function and
  // landed in the global unhandledrejection handler, which shows only
  // "Request failed — see console for details" — losing the real
  // reason (e.g. "Failed to fetch") that ErrorPopup could have shown.
  let _resp;
  try
  {
    _resp = await fetch(AppURL('/_fileapi/getconfig'), {
      method: 'GET',
      headers: { 'Content-Type': 'application/json' }
    });
  }
  catch (e)
  {
    ErrorPopup('Could not reach the server: ' + EncodeEntities(e.message || String(e)));
    return;
  }

  if (_resp.status === 403)
  {
    // The one status this panel can explain. `getconfig` is SHELL-tier,
    // and the raw status line sent the operator looking for a server
    // fault rather than for the shell password.
    ErrorPopup('Settings requires the shell password. Log in with it to view or change the configuration.');
    return;
  }

  let resp;

  try
  {
    resp = await _resp.json();
  }
  catch (err)
  {
    ErrorPopup('Server error: HTTP Status ' + _resp.status);
    return;
  }

  // Refusals carry a real status now, and the reason is in the body —
  // "Config file contains invalid JSON: …" is exactly what the operator
  // needs and exactly what a bare status line throws away.
  if (!_resp.ok)
  {
    ErrorPopup(
      resp && resp.errors && resp.errors.length
        ? EncodeEntities(resp.errors.join(' · '))
        : 'Server error: HTTP Status ' + _resp.status
    );
    return;
  }

  if (resp.errors)
  {
    // Shell-level required — force re-login then retry
    RequireAuth(function() { EditSettings(); });
    return;
  }

  let config;
  try
  {
    config = JSON.parse(resp.configtext);
  }
  catch (e)
  {
    ErrorPopup('Config file contains invalid JSON: ' + EncodeEntities(e.message));
    return;
  }

  // This form edits the file. A value given on the command line is by
  // definition not in the file, so the field for it renders empty —
  // which reads as "unset" for the one setting most likely to have been
  // supplied that way. Name them instead.
  let cli_keys = Object.keys(resp.commandline || {});
  let cli_note = cli_keys.length
    ? `<div class="Pad50 Small" style="opacity:0.8;">${T('From the command line')}: ` +
      cli_keys.map(function(k)
      {
        let v = resp.commandline[k];
        return `<code>${EncodeEntities(k)}${v === '' ? '' : '=' + EncodeEntities(String(v))}</code>`;
      }).join(', ') +
      `. ${T('These are not in the file and the fields below will not show them; they stay in effect unless the file sets the same key.')}</div>`
    : '';

  // First run on the server's own machine: nothing is configured yet,
  // and this dialog is how it gets configured. Say so, and say what
  // matters most — with no write password nobody can change any file.
  let firstrun      = !!(state.firstrun && state.localsetup);
  let firstrun_note = firstrun
    ? `<div class="Pad50" style="max-width:40em;">
        <p><b>${T('Welcome — this server has not been set up yet.')}</b></p>
        <p>${T('This is a new configuration file. Set at least a Write Password so you can upload, rename and delete; set a Shell Password to keep access to these settings afterwards. These settings are open without a password only from this machine, and only until the first password is saved.')}</p>
      </div>`
    : '';

  // ---- the shell -------------------------------------------------------
  //
  // One catalogue drives all three panes: the rail's counts, the rows
  // and the diff. `health` is the server's own reading of this
  // configuration, which is why the dialog can open on what the settings
  // DO rather than on what they are called.
  let rows   = SettingsCatalogue();
  let health = Array.isArray(resp.health) ? resp.health : [];
  let shell  = SettingsShellHTML(config, rows, health, {
    top: MissingToolsSectionHTML() + firstrun_note + cli_note,
    credentials: SettingsCredentialPaneHTML(config)
  });

  let popup_html =
    `<div class="Pad50 Raised" style="border:0.1em outset #aaa; max-width:90vw;">
      <div class="TitleBar">⚙ Edit the configuration file</div>
      <div class="Pad50">
        ${shell}
        <div class="SettingsEditorError" style="display:none; color:var(--color-error,#f00); margin-top:0.5em;"></div>
        <div class="ButtonBar" style="margin-top:0.5em;">
          <a class="Color3 SettingsEditorSaveButton">💾 Save</a>
          <button type="button" data-action="${firstrun ? 'setup.dismiss' : 'popup.close'}">${firstrun ? T('Not now') : T('Cancel')}</button>
        </div>
      </div>
    </div>`;

  let popupclass = Popup(popup_html, {
    extraclasses: 'SettingsEditorPopup',
    closeonmouseout: 0,
    width: 'auto'
  });

  // After the popup is mounted: the rail, the search box and the diff
  // pane all read the document rather than a returned value.
  SettingsWireShell(config, rows);

  // ---- save handler ----------------------------------------------------
  AddHandler('.SettingsEditorSaveButton', 'click', async function()
  {
    let error_el = Q('.SettingsEditorError')[0];

    let new_config = SettingsToSave(config, Q('[data-key]'));

    // The two credential tables, from their own sections. Written
    // unconditionally — including as an empty array — because removing
    // the last account has to be expressible, and a key that appears
    // only when non-empty cannot say "none".
    new_config.users  = CollectCredentialRows('user');
    new_config.tokens = CollectCredentialRows('token');

    // A duplicate name is the one input error worth catching here: the
    // server drops the second entry with a log line, so the operator
    // would see the account vanish on the next reload with no
    // explanation. `restore_blanked_entry_secrets` matches by name too,
    // so duplicates also make "keep the current password" ambiguous.
    for (let table of ['users', 'tokens'])
    {
      let seen = Object.create(null);

      for (let entry of new_config[table])
      {
        if (seen[entry.name])
        {
          error_el.style.display = 'block';
          error_el.textContent   =
            'Two entries in ' + table + ' are both named "' + entry.name + '". '
            + 'Names have to be unique — they are what identifies an account in the '
            + 'audit log and what revocation matches on.';
          return;
        }

        seen[entry.name] = true;
      }
    }

    // Serialize to pretty JSON
    let json_str;
    try
    {
      json_str = JSON.stringify(new_config, null, 2);
    }
    catch (e)
    {
      error_el.style.display = 'block';
      error_el.textContent = 'Failed to serialize: ' + e.message;
      return;
    }

    error_el.style.display = 'none';

    let result = await API('/_fileapi/saveconfig', { config: json_str });

    if (!result)
    {
      return;
    }

    if (result.errors)
    {
      error_el.style.display = 'block';
      error_el.textContent = result.errors.join('\n');
    }
    else if (result.ignoredkeys)
    {
      // An admin (not shell) save: these keys were kept from disk.
      Toast('⚠ ' + result.message + ' ' + result.ignoredkeys.join(', '), 8000);
      CloseThisPopup(popupclass);
    }
    else if (firstrun)
    {
      // A saved password bumped the epoch and closed the first-run door,
      // so everything this page was drawn for has changed. Reloading is
      // the one way to redraw it from what the server now says.
      try { localStorage.setItem('shiba.ui.setupDismissed', '1'); } catch (err) { /* private mode */ }
      Toast('✅ Settings saved. Log in with the password you just set.', 4000);
      CloseThisPopup(popupclass);
      setTimeout(function() { location.reload(); }, 1500);
    }
    else
    {
      Toast('✅ Settings saved. Some changes may require a server restart.', 4000);
      CloseThisPopup(popupclass);
    }
  });
}
