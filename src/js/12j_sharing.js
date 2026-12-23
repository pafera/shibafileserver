import { AppURL } from './00_globals.js';
import { PluralWord, T } from './00b_i18n.js';
import { E, IsEmpty } from './03_utils.js';
import { EncodeEntities } from './04_dom.js';
import { API } from './05_api.js';
import { CloseThisPopup, Parent, Popup } from './06_popup.js';
import { Toast } from './07_search.js';
import { state } from './state.js';

// ====================================================================
// Sharing a path — clipboard copies and public share links.
//
// Copy path, copy download URL, and the `/s/{token}` share-link dialog.
//
// The UI never sets `writable` directly. The one way it mints an
// uploadable link is the drop-box checkbox, and the server derives
// `writable` from `uploadonly` at create time rather than trusting two
// fields to agree. In the other direction nothing is inferred: reading a
// record, `share_allows_upload` consults `writable` alone, through
// `CheckForFlag`, so an absent or malformed value is read as read-only
// and a display field can never grant a permission.
// ====================================================================
// ====================================================================
export function CopyFilePath() {
  let row = Parent(state.currentelement, '.FileEntry');
  let nameEl = row ? row.querySelector('.FileName') : null;
  if (!nameEl) { Toast(T('No file selected'), 2000, 'error'); return; }
  let filename = nameEl.textContent;
  let path = state.currentpath === '/' ? '/' + filename : state.currentpath + '/' + filename;
  copyToClipboard(path);
}

// ====================================================================
// "Copy download link".
//
// This used to build `origin + /path/to/file` in the browser and copy
// that. The URL works in the tab that made it — that tab holds the
// session cookie — and answers HTTP 403 everywhere else, so the one
// thing the menu item is for (paste it into a shell, hand it to curl or
// a download manager, use it from another machine) was the one thing it
// could not do on any server with a password set.
//
// The server mints the URL now, with a signed `?dl=` token bound to the
// path and valid for three hours. It builds the whole URL rather than
// returning a bare token to append, because the signature covers the
// path: joining and percent-encoding it in two places is how the path
// that was signed and the path in the URL would come to differ.
//
// The old client-side URL stays as the fallback. On an unsecured server
// it is exactly right, and if the request fails for any reason a link
// that might work beats a toast that says nothing was copied.
export async function CopyDownloadURL() {
  let row = Parent(state.currentelement, '.FileEntry');
  let nameEl = row ? row.querySelector('.FileName') : null;
  if (!nameEl) { Toast(T('No file selected'), 2000, 'error'); return; }

  let filename = nameEl.textContent;
  let path     = state.currentpath === '/' ? '/' + filename : state.currentpath + '/' + filename;
  let relPath  = path.slice(1);
  let plainurl = window.location.origin + AppURL('/') + relPath.split('/').map(encodeURIComponent).join('/');

  let jsondata = await API('/_fileapi/downloadlink', { filepath: path });

  if (!jsondata || IsEmpty(jsondata.url)) {
    copyToClipboard(plainurl);
    return;
  }

  let copied = await copyToClipboard(jsondata.url);

  if (copied) {
    Toast(T('This link works without logging in for 3 hours'), 4000, 'success');
    return;
  }

  // The clipboard refused — most often because the await above spent
  // the click's transient activation. The link is still perfectly good,
  // so show it with a Copy button, which is a fresh gesture.
  ShowDownloadLink(jsondata.url);
}

// ====================================================================
// Last resort for `CopyDownloadURL`: the minted link, selectable, with
// a Copy button of its own.
function ShowDownloadLink(url) {
  Popup(
`<div class="Center">
  <div class="TitleBar Pad50">${EncodeEntities(T('Download link'))}</div>
  <div class="Pad50" style="word-break: break-all; font-weight: bold;">${EncodeEntities(url)}</div>
  <div class="Pad50 Dim">${EncodeEntities(T('This link works without logging in for 3 hours'))}</div>
  <div class="ButtonBar">
    <a class="DownloadLinkCopy">📋 ${EncodeEntities(T('Copy'))}</a>
    <button type="button" data-action="popup.close">${EncodeEntities(T('Close'))}</button>
  </div>
</div>`,
    {
      parent:           document.body,
      closeonmouseout:  0,
      width:            288
    }
  );

  // Bound as a closure rather than interpolated into markup, for the
  // same reason `CreateShareLink` does it: the URL never becomes part
  // of a string that is parsed as code.
  let copybtn = E('.DownloadLinkCopy');

  if (copybtn) {
    copybtn.addEventListener('click', function() { copyToClipboard(url); });
  }
}

// ====================================================================
// Public share link (feature 5.1). Creates an unauthenticated capability
// URL (/s/<token>) for the selected file/folder.
//
// The server is the authority on every one of these options — expiry,
// password, download budget, drop-box mode — and each fails closed when
// absent. This form only asks for them. Every interpolated value is
// escaped with EncodeEntities to avoid reintroducing an XSS hole.
//
// Four controls rather than the four expiry links this used to be,
// because a bare token is a bearer credential that travels through chat
// apps, browser history and referrer headers:
//
//   * a password, so a leaked URL alone is not access;
//   * a download budget, so a link that escapes cannot be used forever;
//   * "drop box", which serves nothing and accepts uploads — the "send
//     me your files" flow, and the one thing a writable share could not
//     express, since a writable share was still a readable one.
export function ShareLink() {
  let row = Parent(state.currentelement, '.FileEntry');
  let nameEl = row ? row.querySelector('.FileName') : null;
  if (!nameEl) { Toast(T('No file selected'), 2000, 'error'); return; }

  let filename = nameEl.textContent;
  let path = state.currentpath === '/' ? '/' + filename : state.currentpath + '/' + filename;
  let isdir = row.classList.contains('Directory');

  // Only the filename is interpolated, and only through EncodeEntities.
  // The path itself is never put into markup: the submit handler below
  // captures it in a closure, so it stays in a pure-JS context. HTML
  // entity escaping is the wrong escaper for a JS string sink — the
  // entities are decoded back before the JS parser runs.
  Popup(
`<div class="Flex FlexVertical Pad50 SharePanel">
  <div class="TitleBar Pad50">Share "${EncodeEntities(filename)}"</div>

  <label for="ShareExpires">Link expires after</label>
  <select id="ShareExpires">
    <option value="1">1 day</option>
    <option value="7" selected>7 days</option>
    <option value="30">30 days</option>
    <option value="0">Never</option>
  </select>

  <label for="SharePassword">Password (optional)</label>
  <input id="SharePassword" type="password" autocomplete="new-password" placeholder="No password">

  <label for="ShareMaxDownloads">Download limit (0 = unlimited)</label>
  <input id="ShareMaxDownloads" type="number" min="0" step="1" value="0">

  <label><input id="ShareOneTime" type="checkbox"> ${EncodeEntities(T('One-time link — expires after the first download'))}</label>

  <label for="ShareRateMB">Speed limit, MB per minute per visitor (0 = server default)</label>
  <input id="ShareRateMB" type="number" min="0" step="1" value="0">

  <label for="ShareConcurrent">Simultaneous downloads (0 = server default)</label>
  <input id="ShareConcurrent" type="number" min="0" step="1" value="0">

  ${isdir ? `<label><input id="ShareUploadOnly" type="checkbox"> Drop box — accept uploads, show nothing</label>` : ''}

  <div class="ButtonBar">
    <a class="ShareCreate Color3">Create link</a>
    <button type="button" data-action="popup.close">${T('Cancel')}</button>
  </div>
</div>`,
    {
      parent:           document.body,
      closeonmouseout:  0,
      width:            '22em'
    }
  );

  let create      = E('.ShareCreate');
  let onetimeEl   = E('#ShareOneTime');
  let maxdlEl     = E('#ShareMaxDownloads');

  // One-time is just `maxdownloads: 1` — the server already spends that
  // budget check-and-increment under one lock, so there is no new
  // request field. The numeric field is disabled while checked so the
  // two controls cannot disagree about what was asked for.
  if (onetimeEl)
  {
    onetimeEl.addEventListener('change', function() {
      if (maxdlEl) { maxdlEl.disabled = onetimeEl.checked; }
    });
  }

  if (create)
  {
    create.addEventListener('click', function() {
      let uploadonlyEl = E('#ShareUploadOnly');
      let onetime      = !!(onetimeEl && onetimeEl.checked);

      CreateShareLink(path, {
        expiresdays:  parseInt(E('#ShareExpires').value, 10) || 0,
        password:     E('#SharePassword').value || '',
        // `|| 0` covers an empty field and a non-numeric one alike; the
        // server clamps a negative value to the unlimited sentinel.
        maxdownloads: onetime ? 1 : (parseInt(E('#ShareMaxDownloads').value, 10) || 0),
        onetime:      onetime,
        // Asked for in MB because nobody thinks in bytes about a
        // transfer rate; sent in bytes because that is what the server
        // meters. `0` means "whatever the server is configured for",
        // which is what an untouched field should mean.
        ratemb:       parseInt(E('#ShareRateMB').value, 10) || 0,
        concurrent:   parseInt(E('#ShareConcurrent').value, 10) || 0,
        uploadonly:   !!(uploadonlyEl && uploadonlyEl.checked)
      });

      CloseThisPopup(create);
    });
  }
}

// ====================================================================
async function CreateShareLink(path, options) {
  options = options || {};

  let jsondata = await API('/_fileapi/shares', {
    command:      'create',
    path:         path,
    expiresdays:  options.expiresdays || 0,
    // Uploads through a share are opt-in server-side, and a drop box is
    // the only thing this UI opts in to. A plain share stays read-only.
    writable:     false,
    // Real booleans and a real number: the server's request struct is
    // typed, so a string here is a 400 naming the field rather than a
    // silently unprotected link.
    uploadonly:   !!options.uploadonly,
    password:     options.password || '',
    maxdownloads: options.maxdownloads || 0,
    maxdownloadbytesperminute: (options.ratemb || 0) * 1024 * 1024,
    maxconcurrentdownloads:    options.concurrent || 0
  });

  if (!jsondata || IsEmpty(jsondata.url)) {
    return;
  }

  let url = jsondata.url;

  // Restate the constraints the link was created with. A share link is
  // handed to someone else, usually immediately, and "did I put a
  // password on that one" is not a question the sender can answer later
  // from the URL — the token looks identical either way.
  let notes = [];

  if (options.password)     { notes.push('password required'); }
  if (options.onetime)      { notes.push(T('one-time link')); }
  else if (options.maxdownloads) { notes.push(`${options.maxdownloads} ${PluralWord(options.maxdownloads, 'download', 'downloads')}`); }
  if (options.ratemb)       { notes.push(`${options.ratemb} MB/min per visitor`); }
  if (options.concurrent)   { notes.push(`${options.concurrent} at a time`); }
  if (options.uploadonly)   { notes.push('drop box — uploads only'); }
  if (options.expiresdays)  { notes.push(`expires in ${options.expiresdays} ${PluralWord(options.expiresdays, 'day', 'days')}`); }

  let notehtml = notes.length
    ? `<div class="Pad50 Dim">${EncodeEntities(notes.join(' · '))}</div>`
    : '';

  Popup(
`<div class="Center">
  <div class="TitleBar Pad50">Share link</div>
  <div class="ShareLinkURL Pad50" style="word-break: break-all; font-weight: bold;">${EncodeEntities(url)}</div>
  ${notehtml}
  <div id="ShareQRDiv" style="margin: 0.5em; display: flex; justify-content: center;"></div>
  <div class="ButtonBar">
    <a class="ShareLinkCopy">📋 Copy</a>
    <button type="button" data-action="popup.close">${T('Close')}</button>
  </div>
</div>`,
    {
      parent:           document.body,
      closeonmouseout:  0,
      width:            288
    }
  );

  // Wire the Copy button via a closure so the URL is never interpolated
  // into an inline onclick string (avoids any escaping pitfalls).
  let copybtn = E('.ShareLinkCopy');
  if (copybtn) {
    copybtn.addEventListener('click', function() { copyToClipboard(url); });
  }

  // Best-effort QR code (bundled qrcode lib). Failure is non-fatal — the
  // copyable text URL above is the primary output.
  try {
    if (typeof QRCode !== 'undefined') {
      new QRCode('ShareQRDiv', { text: url, width: 240, height: 240 });
    }
  } catch (e) {
    console.error('Could not render share QR code:', e);
  }
}

// ====================================================================
// Returns a promise resolving to whether the text reached the
// clipboard, so a caller that cannot simply say "copied" has something
// to branch on.
//
// It can genuinely fail. `navigator.clipboard.writeText` needs a secure
// context and, in Firefox and Safari, transient user activation — which
// a caller that awaited a network round trip before reaching here may
// no longer hold. The `execCommand` fallback covers plain-HTTP pages
// and older Safari, and it too can refuse. Every call site before this
// reported success unconditionally; the one that now asks is
// `CopyDownloadURL`, which shows the link rather than lying about
// having copied it.
function copyToClipboard(text) {
  function fallback() {
    // Fallback for HTTP pages / older Safari
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();

    var copied = false;

    try {
      copied = document.execCommand('copy');
    } catch (e) {
      copied = false;
    }

    ta.remove();

    if (copied) { Toast('Copied to clipboard', 2000, 'success'); }

    return copied;
  }

  if (!navigator.clipboard || !navigator.clipboard.writeText) {
    return Promise.resolve(fallback());
  }

  return navigator.clipboard.writeText(text).then(function() {
    Toast('Copied to clipboard', 2000, 'success');
    return true;
  }).catch(function() {
    return fallback();
  });
}
