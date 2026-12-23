import { AppURL } from './00_globals.js';
import { Toast } from './07_search.js';
import { ProcessUploadFiles } from './13_hotkeys_upload.js';
import { state } from './state.js';

// ====================================================================
// Installed-app support: the service worker, and the Web Share Target.
//
// Android/Termux is this project's primary target, and two things a
// browser tab cannot do were the ones that mattered most there:
// "install to home screen", so the server is an icon in the launcher
// rather than a URL somebody has to remember, and "share a photo
// straight into it" from any other app's share sheet.
//
// The worker itself lives in `src/sw.js`, deliberately outside this
// directory: everything in `src/js/` is concatenated into one script
// that runs in the PAGE, and a worker runs in its own global with no
// DOM. See that file for what it does and, more importantly, what it
// refuses to cache.
//
// This module owns:  RegisterServiceWorker, CollectSharedFiles,
//                      SHARE_TARGET_CACHE, SHARE_TARGET_PREFIX,
//                      SHARE_TARGET_NAME_HEADER
// ====================================================================

// Must match the constants in src/sw.js — the two contexts communicate
// only through this cache, so the names are the protocol.
const SHARE_TARGET_CACHE = 'shiba-share-v1';
const SHARE_TARGET_PREFIX = '/_share-target/file/';
const SHARE_TARGET_NAME_HEADER = 'X-Shiba-Share-Name';

// ====================================================================
// Registers the service worker.
//
// Failure is non-fatal and deliberately quiet: the app works fully
// without a worker, and a server reached over plain HTTP from another
// machine — which is the ordinary way this one is used — cannot register
// one at all, because service workers require a secure context. Toasting
// that on every load would be nagging about a limitation the user cannot
// act on.
//
// `localhost` counts as secure, so the Termux case this exists for works
// over HTTP; a LAN visitor needs the optional TLS build.
export function RegisterServiceWorker()
{
  if (!('serviceWorker' in navigator) || !window.isSecureContext)
  {
    return;
  }

  // Scope `/` even though the script is served from `/_static/`. The
  // server sends `Service-Worker-Allowed: /` to permit it; without that
  // header this call is what would fail, so the two go together.
  navigator.serviceWorker.register(AppURL('/_static/sw.js'), { scope: AppURL('/') })
    .catch(function(e) {
      // A self-signed certificate is a SEPARATE failure from an insecure
      // context, and the isSecureContext guard above cannot see it:
      // clicking through the interstitial makes the origin secure enough
      // to run the page and still not trusted enough to register a
      // worker. The bare SecurityError reads like a bug in this code, so
      // say what it actually is and what the operator can do about it.
      if (e && e.name === 'SecurityError')
      {
        console.warn(
          'Service worker not registered: this server\'s TLS certificate is '
          + 'not trusted by the browser. Offline caching and the Android share '
          + 'sheet are unavailable until the certificate is trusted; nothing '
          + 'else is affected.'
        );

        return;
      }

      console.warn('Service worker registration failed:', e);
    });
}

// ====================================================================
// Picks up files handed over by Android's share sheet.
//
// The worker parked them in a cache and redirected here with
// `?sharetarget=<count>`; this reads them back out and hands them to the
// ordinary upload pipeline. Doing the upload HERE rather than in the
// worker is the whole reason for the hand-off: an upload needs a CSRF
// token and the folder the user is looking at, and both live in the
// page.
//
// The files land in whatever folder the app opened at. That is stated in
// the toast rather than guessed at — the share sheet gives no
// destination, and silently choosing one the user cannot see would make
// "where did my photo go" the first thing they have to work out.
export async function CollectSharedFiles()
{
  let params = new URLSearchParams(window.location.search);

  if (!params.has('sharetarget'))
  {
    return;
  }

  // Drop the parameter before anything can await, so a reload — or the
  // history entry a later navigation pushes — cannot re-run this against
  // a cache that is about to be emptied.
  let clean = window.location.pathname + window.location.hash;
  window.history.replaceState(window.history.state, '', clean);

  if (!('caches' in window))
  {
    return;
  }

  let files = [];

  try
  {
    let cache = await caches.open(SHARE_TARGET_CACHE);
    let keys = await cache.keys();

    // Numeric order, not the cache's own. `keys()` gives insertion
    // order today, but nothing specifies that, and a share of ten
    // photos arriving shuffled is a silent wrong answer.
    keys.sort(function(a, b) {
      let an = parseInt(new URL(a.url).pathname.slice(SHARE_TARGET_PREFIX.length), 10);
      let bn = parseInt(new URL(b.url).pathname.slice(SHARE_TARGET_PREFIX.length), 10);
      return an - bn;
    });

    for (let key of keys)
    {
      let response = await cache.match(key);

      if (!response)
      {
        continue;
      }

      let raw = response.headers.get(SHARE_TARGET_NAME_HEADER) || '';
      let name = 'shared-file';

      try { name = decodeURIComponent(raw) || name; } catch (e) { name = raw || name; }

      let blob = await response.blob();

      files.push(new File([blob], name, { type: blob.type }));
    }

    // Emptied whether or not the upload succeeds. A failed upload is
    // visible in the upload panel and retryable from there; leaving the
    // files in the cache would instead re-deliver them on the next
    // unrelated share, which is the confusing failure.
    for (let key of keys)
    {
      await cache.delete(key);
    }
  }
  catch (e)
  {
    console.error('Could not read shared files:', e);
  }

  if (!files.length)
  {
    Toast('Nothing was shared to this server', 4000, 'error');
    return;
  }

  // A cross-site page can POST files to the share target (the worker
  // cannot always see `Sec-Fetch-Site`), so nothing shared is uploaded
  // until the user has seen what it is and agreed.
  let names = files.slice(0, 10).map(function(f) { return '\u2022 ' + f.name; }).join('\n');

  if (files.length > 10)
  {
    names += `\n\u2026 and ${files.length - 10} more`;
  }

  if (!confirm(`Upload ${files.length} shared ${files.length === 1 ? 'file' : 'files'} to ${state.currentpath}?\n\n${names}`))
  {
    Toast('Shared files discarded', 4000, 'info');
    return;
  }

  Toast(
    files.length === 1
      ? `Uploading the shared file to ${state.currentpath}`
      : `Uploading ${files.length} shared files to ${state.currentpath}`,
    5000,
    'info'
  );

  ProcessUploadFiles(files, {});
}
