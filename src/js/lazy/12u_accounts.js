import { RegisterActions } from '../00a_actions.js';
import { T } from '../00b_i18n.js';
import { Q } from '../03_utils.js';
import { EncodeEntities, PromoteAnchorButtons } from '../04_dom.js';
import { API } from '../05_api.js';
import { CloseThisPopup, ErrorPopup, Parent, Popup } from '../06_popup.js';
import { Toast } from '../07_search.js';
import { AccountIsDisabled } from './12i_settings.js';

// ====================================================================
// 👥 Accounts & Shares, for the ADMIN tier.
//
// No route of its own. Accounts round-trip through `getconfig` /
// `saveconfig`: the document `getconfig` returned is sent back whole
// with only `users` replaced, so every other key is unchanged and an
// ADMIN save is confined server-side to `ADMIN_EDITABLE_KEYS` anyway.
// Entries above `admin` are shown locked and sent back verbatim — the
// server keeps them from disk whatever is sent. Shares are listed and
// revoked through `/_fileapi/shares`. Offered only on `canmanage`
// (ADMIN, not folder-scoped); a scoped admin is refused both routes.

// { config, shares, popup }
var gAccountsPanel = null;

var MANAGED_LEVELS = ['read', 'write', 'admin'];

function AccountIsManaged(entry)
{
  return MANAGED_LEVELS.indexOf(String(entry.level || 'read').toLowerCase()) !== -1;
}

function ManagedAccountRowHTML(entry, index)
{
  let level = String(entry.level || 'read').toLowerCase();

  if (!AccountIsManaged(entry))
  {
    return '<div class="ManagedAccountRow Locked Pad50" data-index="' + index + '">🔒 <b>'
      + EncodeEntities(String(entry.name || '')) + '</b> — ' + EncodeEntities(level)
      + ' <span class="Dim">(' + EncodeEntities(T('only the shell tier can change this account')) + ')</span></div>';
  }

  let options = MANAGED_LEVELS.map(function(l)
  {
    return '<option value="' + l + '"' + (l === level ? ' selected' : '') + '>' + l + '</option>';
  }).join('');

  return '<div class="ManagedAccountRow" data-index="' + index + '" style="display:flex; flex-wrap:wrap; gap:0.4em; align-items:end;">'
    + '<label>' + EncodeEntities(T('Name')) + '<br><input type="text" class="MAName" value="' + EncodeEntities(String(entry.name || '')) + '"></label>'
    + '<label>' + EncodeEntities(T('Password')) + '<br><input type="password" class="MAPassword" autocomplete="new-password" placeholder="'
    + EncodeEntities(index < 0 ? T('required') : T('unchanged')) + '"></label>'
    + '<label>' + EncodeEntities(T('Level')) + '<br><select class="MALevel">' + options + '</select></label>'
    + '<label>' + EncodeEntities(T('Root')) + '<br><input type="text" class="MARoot" value="' + EncodeEntities(String(entry.root || '/')) + '" placeholder="/"></label>'
    + '<label><input type="checkbox" class="MADisabled"' + (AccountIsDisabled(entry) ? ' checked' : '') + '> ' + EncodeEntities(T('Disabled')) + '</label>'
    + '<a class="Color1" data-action="accounts.remove">🗑</a>'
    + '</div>';
}

function ShareRowHTML(s)
{
  let when  = s.expires ? new Date(s.expires * 1000).toISOString().slice(0, 10) : T('never');
  let flags = (s.haspassword ? '🔒' : '') + (s.uploadonly ? '📥' : (s.writable ? '✏️' : ''));
  let count = s.maxdownloads ? s.downloads + '/' + s.maxdownloads : String(s.downloads || 0);

  return '<tr class="ManagedShareRow">'
    + '<td>' + EncodeEntities(s.path) + '</td>'
    + '<td><a href="' + EncodeEntities(s.url) + '" target="_blank" rel="noopener noreferrer">🔗</a></td>'
    + '<td>' + EncodeEntities(when) + '</td>'
    + '<td>' + EncodeEntities(count) + '</td>'
    + '<td>' + flags + '</td>'
    + '<td><a class="Color1" data-action="accounts.revokeshare" data-token="' + EncodeEntities(s.token) + '">'
    + EncodeEntities(T('Revoke')) + '</a></td>'
    + '</tr>';
}

function SharesTableHTML(shares)
{
  if (!shares.length)
  {
    return '<div class="Pad50 Dim">' + EncodeEntities(T('No share links.')) + '</div>';
  }

  return '<table class="ManagedShares" style="width:100%;"><tr><th>' + EncodeEntities(T('Path'))
    + '</th><th></th><th>' + EncodeEntities(T('Expires')) + '</th><th>' + EncodeEntities(T('Downloads'))
    + '</th><th></th><th></th></tr>' + shares.map(ShareRowHTML).join('') + '</table>';
}

async function ManageAccountsAndShares()
{
  let resp = await API('/_fileapi/getconfig', {}, { method: 'GET' });

  if (!resp || !resp.configtext) { return; }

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

  let listed = await API('/_fileapi/shares', { command: 'list' });
  let shares = (listed && listed.shares) || [];
  let users  = Array.isArray(config.users) ? config.users : [];

  let popup = Popup(
    '<div class="ManageAccounts Pad50" style="max-width:90vw;">'
    + '<div class="TitleBar">👥 ' + EncodeEntities(T('Accounts & Shares')) + '</div>'
    + '<div class="SettingsSection"><div class="SettingsSectionTitle">' + EncodeEntities(T('Accounts')) + '</div>'
    + '<div class="ManagedAccountRows">' + users.map(ManagedAccountRowHTML).join('') + '</div>'
    + '<div class="ButtonBar" style="justify-content:flex-start;">'
    + '<a class="Color3" data-action="accounts.add">➕ ' + EncodeEntities(T('Add')) + '</a>'
    + '<a class="Color3" data-action="accounts.save">💾 ' + EncodeEntities(T('Save accounts')) + '</a></div>'
    + '<div class="SettingsHint">' + EncodeEntities(T('Root is relative to the server root, e.g. /Shared. Leave the password blank to keep it.')) + '</div>'
    + '<div class="ManageAccountsError" style="display:none; color:var(--color-error,#f00);"></div></div>'
    + '<div class="SettingsSection"><div class="SettingsSectionTitle">' + EncodeEntities(T('Share links')) + '</div>'
    + '<div class="ManagedSharesBox">' + SharesTableHTML(shares) + '</div></div>'
    + '<div class="ButtonBar"><button type="button" data-action="popup.close">' + EncodeEntities(T('Close')) + '</button></div>'
    + '</div>',
    { closeonmouseout: 0, width: 'auto', extraclasses: 'ManageAccountsPopup' }
  );

  gAccountsPanel = { config: config, shares: shares, popup: popup };
}

// The `users` array to save: locked entries verbatim, edited rows over
// their original objects (so fields this panel does not show survive).
function CollectManagedAccounts()
{
  let panel = gAccountsPanel;
  let users = Array.isArray(panel.config.users) ? panel.config.users : [];
  let out   = [];
  let seen  = Object.create(null);

  for (let row of Q(panel.popup + ' .ManagedAccountRow'))
  {
    let index    = parseInt(row.getAttribute('data-index'), 10);
    let original = index >= 0 ? users[index] : null;

    if (row.classList.contains('Locked'))
    {
      out.push(original);
      continue;
    }

    let entry    = Object.assign({}, original || {});
    let name     = row.querySelector('.MAName').value.trim();
    let password = row.querySelector('.MAPassword').value;

    if (!name) { continue; }

    if (seen[name]) { throw new Error(T('Two accounts are named') + ' "' + name + '".'); }

    seen[name] = true;

    if (!original && !password) { throw new Error(T('A new account needs a password') + ': ' + name); }

    entry.name     = name;
    entry.password = password;
    entry.level    = row.querySelector('.MALevel').value;
    entry.root     = row.querySelector('.MARoot').value.trim() || '/';

    if (row.querySelector('.MADisabled').checked) { entry.disabled = true; }
    else { delete entry.disabled; }

    out.push(entry);
  }

  return out;
}

RegisterActions({
  'menu.manageaccounts': function(e, el)
  {
    CloseThisPopup(el);
    ManageAccountsAndShares();
  },

  'accounts.add': function()
  {
    let box = gAccountsPanel && Q(gAccountsPanel.popup + ' .ManagedAccountRows')[0];

    if (!box) { return; }

    let holder = document.createElement('div');

    holder.innerHTML = ManagedAccountRowHTML({ level: 'read', root: '/' }, -1);

    let row = holder.firstElementChild;

    box.appendChild(row);
    PromoteAnchorButtons(row);
    row.querySelector('.MAName').focus();
  },

  'accounts.remove': function(e, el)
  {
    let row = Parent(el, '.ManagedAccountRow');

    if (row) { row.remove(); }
  },

  'accounts.save': async function()
  {
    let panel = gAccountsPanel;

    if (!panel) { return; }

    let errorel = Q(panel.popup + ' .ManageAccountsError')[0];
    let users;

    try
    {
      users = CollectManagedAccounts();
    }
    catch (err)
    {
      errorel.style.display = 'block';
      errorel.textContent   = err.message;
      return;
    }

    errorel.style.display = 'none';

    let doc    = Object.assign({}, panel.config, { users: users });
    let result = await API('/_fileapi/saveconfig', { config: JSON.stringify(doc, null, 2) });

    if (!result) { return; }

    if (result.errors)
    {
      errorel.style.display = 'block';
      errorel.textContent   = result.errors.join('\n');
      return;
    }

    // Not reopened: a credential change revokes every session, this one included.
    Toast(T('Accounts saved.'), 4000);
    CloseThisPopup(panel.popup);
  },

  'accounts.revokeshare': async function(e, el)
  {
    let token  = el.getAttribute('data-token') || '';
    let result = await API('/_fileapi/shares', { command: 'revoke', token: token });

    if (!result || result.errors) { return; }

    let row = Parent(el, '.ManagedShareRow');

    if (row) { row.remove(); }

    Toast(T('Share link revoked.'), 4000);
  }
});
