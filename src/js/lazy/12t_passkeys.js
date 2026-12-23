import { RegisterAction } from '../00a_actions.js';
import { T } from '../00b_i18n.js';
import { E, TimeDiffString } from '../03_utils.js';
import { AddHandler, EncodeEntities } from '../04_dom.js';
import { API } from '../05_api.js';
import { CloseThisPopup, OnEnter, Popup } from '../06_popup.js';
import { Toast } from '../07_search.js';
import { RequireAuth } from '../08_sort_view.js';
import {
  B64urlToBytes, BytesToB64url, PasskeyBrowserError, PasskeySupported,
} from '../12t_passkeys.js';
import { state } from '../state.js';

// ====================================================================
// Passkeys: the list, delete, and registration. The sign-in half and
// the base64url helpers are in the core bundle (12t_passkeys.js).
//
// A passkey stands in for one password: registering asks for that
// password again (and the authenticator code for a shell-tier one), and
// the key stops working the day the password changes.

export async function ShowPasskeys()
{
  if (!state.loggedin)
  {
    RequireAuth(function() { ShowPasskeys(); });
    return;
  }

  let response = await API('/_fileapi/passkeys', { action: 'list' });

  if (!response)
  {
    return;
  }

  let rows = (response.passkeys || []).map(function(p)
  {
    let who = p.name ? p.name : T('shared') + ' ' + p.level;
    let used = p.lastused ? TimeDiffString(p.lastused) : T('never');
    let state = p.stale
      ? `<span class="Color4">${T('password changed — re-register')}</span>`
      : (p.synced ? T('synced') : '');

    return `<tr>
      <td>${EncodeEntities(p.label)}</td>
      <td>${EncodeEntities(who)} <span class="Dim">${EncodeEntities(p.level)} ${EncodeEntities(p.root)}</span></td>
      <td class="Dim">${EncodeEntities(used)}</td>
      <td>${state}</td>
      <td><a class="Color4" data-action="passkeys.delete" data-id="${EncodeEntities(p.id)}">${T('Delete')}</a></td>
    </tr>`;
  });

  let supported = PasskeySupported();

  Popup(
    `<div class="Pad50 whiteb Bordered Raised PasskeysPanel">
      <h2>🔐 ${T('Passkeys')}</h2>
      ${rows.length
        ? `<table class="Pad50">${rows.join('')}</table>`
        : `<p>${T('No passkeys registered yet.')}</p>`}
      <p class="Dim">${T('A passkey signs in exactly as the password it was registered with, until that password changes.')}</p>
      ${supported ? '' : `<p class="Color4">${T('This browser cannot use passkeys here (they need HTTPS or localhost).')}</p>`}
      <div class="ButtonBar">
        ${supported ? `<a class="Color3" data-action="passkeys.register">${T('Register a passkey')}</a>` : ''}
        <button type="button" data-action="popup.close">${T('Back')}</button>
      </div>
    </div>`
  );
}

RegisterAction('passkeys.delete', async function(e, el)
{
  if (!confirm(T('Delete this passkey? It will stop signing in immediately.')))
  {
    return;
  }

  let response = await API('/_fileapi/passkeys', { action: 'delete', id: el.dataset.id });

  if (response)
  {
    Toast(T('Passkey deleted'));
    CloseThisPopup(el);
    ShowPasskeys();
  }
});

RegisterAction('passkeys.register', function(e, el)
{
  CloseThisPopup(el);
  RegisterPasskey();
});

// Asks for the password (and code, when the server prompts for one),
// then runs navigator.credentials.create().
function RegisterPasskey()
{
  let popupclass = Popup(
    `<div class="Pad50 Raised" style="border: 0.1em outset #aaa;">
      <div class="TitleBar">${T('Register a passkey')}</div>
      <div class="Pad50">
        <label>${T('Name for this passkey')}:
          <input type="text" class="PasskeyLabelInput" maxlength="64" style="width: 100%; margin-bottom: 0.8em;"></label>
        <label>${T('Password it will stand in for')}:
          <input type="password" class="PasskeyPasswordInput" autocomplete="current-password" style="width: 100%; margin-bottom: 0.8em;"></label>
        <label class="PasskeyTotpRow" hidden>${T('Authenticator code')}:
          <input type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="6"
            class="PasskeyTotpInput" style="width: 100%; margin-bottom: 0.8em;"></label>
        <div class="PasskeyHint" style="display:none; color:#f00; margin-top:0.4em;"></div>
        <div class="ButtonBar">
          <a class="Color3 PasskeyRegisterSubmit">${T('Continue')}</a>
          <button type="button" data-action="popup.close">${T('Back')}</button>
        </div>
      </div>
    </div>`
  );

  let hint = function(text)
  {
    let el = E('.PasskeyHint');
    if (el) { el.textContent = text; el.style.display = ''; }
  };

  async function Submit()
  {
    let password = (E('.PasskeyPasswordInput') || {}).value || '';
    let totpel   = E('.PasskeyTotpInput');

    if (!password)
    {
      hint(T('Enter a password.'));
      return;
    }

    let begin = await API('/_fileapi/passkey/registerbegin', {
      password: password,
      totp:     totpel ? totpel.value : '',
      label:    (E('.PasskeyLabelInput') || {}).value || '',
    });

    if (begin && begin.totprequired)
    {
      let row = E('.PasskeyTotpRow');
      if (row) { row.hidden = false; }
      hint(begin.message || T('Enter your authenticator code.'));
      if (totpel) { totpel.value = ''; totpel.focus(); }
      return;
    }

    if (!begin || !begin.publicKey)
    {
      hint(T('That did not work — check the password and try again.'));
      return;
    }

    let options       = begin.publicKey;
    options.challenge = B64urlToBytes(options.challenge);
    options.user.id   = B64urlToBytes(options.user.id);
    options.excludeCredentials = (options.excludeCredentials || []).map(function(c)
    {
      return { type: c.type, id: B64urlToBytes(c.id) };
    });

    let credential;

    try
    {
      credential = await navigator.credentials.create({ publicKey: options });
    } catch (err)
    {
      PasskeyBrowserError(err);
      return;
    }

    if (!credential)
    {
      return;
    }

    let done = await API('/_fileapi/passkey/registerfinish', {
      clientdata:  BytesToB64url(credential.response.clientDataJSON),
      attestation: BytesToB64url(credential.response.attestationObject),
    });

    if (done && done.registered)
    {
      CloseThisPopup(popupclass);
      Toast(T('Passkey registered'));
      state.passkeys = Object.assign({}, state.passkeys, { offered: true });
      ShowPasskeys();
    }
  }

  let labelel = E('.PasskeyLabelInput');
  if (labelel) { labelel.focus(); }

  OnEnter('.PasskeyPasswordInput', Submit);
  AddHandler('.PasskeyRegisterSubmit', 'click', Submit);
}
