import { RegisterAction } from './00a_actions.js';
import { T } from './00b_i18n.js';
import { ShowPasskeys } from './00c_lazy.js';
import { API } from './05_api.js';
import { CloseThisPopup } from './06_popup.js';
import { Toast } from './07_search.js';
import { state } from './state.js';

// ====================================================================
// Passkeys (WebAuthn): the sign-in half, which the login dialog needs.
// Registration and the list live in lazy/12t_passkeys.js.
//
// Offered only when the server was built with `--features passkeys`,
// at least one passkey is registered (the bootstrap island's
// `passkeys.offered`), and this browser can do WebAuthn at all — it
// cannot outside a secure context.

export function PasskeySupported()
{
  return !!(window.PublicKeyCredential && navigator.credentials && window.isSecureContext);
}

export function PasskeyLoginOffered()
{
  return !!(state.passkeys && state.passkeys.offered && PasskeySupported());
}

// base64url <-> bytes: every binary WebAuthn field travels as base64url.
export function B64urlToBytes(text)
{
  let b64 = text.replace(/-/g, '+').replace(/_/g, '/');
  while (b64.length % 4) { b64 += '='; }
  let raw = atob(b64);
  let out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) { out[i] = raw.charCodeAt(i); }
  return out.buffer;
}

export function BytesToB64url(buffer)
{
  let bytes = new Uint8Array(buffer);
  let raw = '';
  for (let i = 0; i < bytes.length; i++) { raw += String.fromCharCode(bytes[i]); }
  return btoa(raw).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// The browser refusing (the user cancelled, no matching key, a timeout)
// is not an error worth a popup; say it in a toast.
export function PasskeyBrowserError(err)
{
  let name = err && err.name ? err.name : '';
  let text = name === 'NotAllowedError'
    ? T('The passkey request was cancelled or timed out.')
    : T('The browser could not use a passkey') + ': ' + (err && err.message ? err.message : name);
  Toast(text, 6000, 'error');
}

// Runs the sign-in ceremony. Resolves to the login response (the same
// {canread, canwrite, canadmin, canshell} body `/login` answers), or 0.
export async function PasskeySignIn()
{
  let begin = await API('/_fileapi/passkey/loginbegin', {});

  if (!begin || !begin.publicKey)
  {
    return 0;
  }

  let options       = begin.publicKey;
  options.challenge = B64urlToBytes(options.challenge);
  options.allowCredentials = [];

  let credential;

  try
  {
    credential = await navigator.credentials.get({ publicKey: options });
  } catch (err)
  {
    PasskeyBrowserError(err);
    return 0;
  }

  if (!credential)
  {
    return 0;
  }

  let r = credential.response;

  return await API('/_fileapi/passkey/loginfinish', {
    id:         credential.id,
    clientdata: BytesToB64url(r.clientDataJSON),
    authdata:   BytesToB64url(r.authenticatorData),
    signature:  BytesToB64url(r.signature),
    userhandle: r.userHandle ? BytesToB64url(r.userHandle) : '',
  });
}

RegisterAction('menu.passkeys', (e, el) => { ShowPasskeys(); CloseThisPopup(el); });
