// ====================================================================
// Service worker for the installed app.
//
// NOT part of the `src/js/` bundle, and deliberately so: everything in
// that directory is concatenated into one script that runs in the PAGE,
// and a service worker runs in its own global with no DOM. Keeping it
// here also keeps it out of the duplicate-top-level-name check and the
// inline-handler scan, both of which are about page script.
//
// Served from `/_static/sw.js` with `Service-Worker-Allowed: /`, which
// is what lets a worker under `/_static/` take a scope of `/`. Without
// that header the browser would clamp its scope to the directory it was
// served from, and it could neither answer the share target nor cache
// the app shell.
//
// Two jobs, and no more than two:
//
//   1. An offline fallback for the app shell. NETWORK FIRST, always —
//      the cache is consulted only when the network fails. A
//      cache-first worker would have re-created, at a layer nothing in
//      this project can see, exactly the bug the content-hashed `?v=`
//      token was introduced to fix: a rebuild that ships to a browser
//      already holding the old copy and simply does not arrive.
//
//   2. The Web Share Target. Android posts the shared files here as a
//      multipart form; this stashes them in a cache and redirects into
//      the app, which picks them up and hands them to the ordinary
//      upload pipeline. The upload itself is deliberately NOT done
//      here: it needs a CSRF token and the folder the user is looking
//      at, and both of those live in the page.
// ====================================================================

// Bumping this name is what retires an old cache: the activate handler
// deletes every cache that is not one of the current two.
const SHELL_CACHE = 'shiba-shell-v1';

// Where a share-target POST parks its files until the page collects
// them. Separate from the shell cache so a shell version bump cannot
// discard files the user has just shared and not yet seen uploaded.
const SHARE_CACHE = 'shiba-share-v1';

// The path the page reads shared files back out of. Never fetched over
// the network — these are cache keys, not URLs.
const SHARE_PREFIX = '/_share-target/file/';

// Response header carrying the original filename. A cache key cannot
// hold it safely: a shared name may contain `/`, `?` or `#`.
const SHARE_NAME_HEADER = 'X-Shiba-Share-Name';

// The app's `basepath` ('' at the origin root, '/files' behind a proxy
// sub-path), read off this worker's own URL rather than configured twice.
const BASE = self.location.pathname.replace(/\/_static\/sw\.js$/, '');

// ====================================================================
// Take over as soon as we are installed rather than waiting for every
// tab to close. There is no versioned client protocol here — the worker
// only proxies fetches — so an immediate swap cannot leave a page
// talking to a worker that disagrees with it.
self.addEventListener('install', function(event) {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', function(event) {
  event.waitUntil((async function() {
    const names = await caches.keys();

    await Promise.all(names.map(function(name) {
      if (name !== SHELL_CACHE && name !== SHARE_CACHE) {
        return caches.delete(name);
      }
      return Promise.resolve(false);
    }));

    await self.clients.claim();
  })());
});

// ====================================================================
// Stashes the shared files and redirects into the app.
//
// The redirect is 303 rather than 302: the browser must follow it with
// a GET, and a 302 after a POST is permitted to repeat the POST. That
// would re-deliver the same files on every reload of the landing page.
async function HandleShareTarget(request) {
  let stored = 0;

  try {
    const form = await request.formData();
    const files = form.getAll('files').filter(function(f) {
      return f && typeof f.name === 'string';
    });

    const cache = await caches.open(SHARE_CACHE);

    // Clear anything a previous share left behind. A share that was
    // never collected — the user dismissed the tab — must not ride
    // along with the next one.
    const stale = await cache.keys();
    await Promise.all(stale.map(function(key) { return cache.delete(key); }));

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      const headers = new Headers();

      headers.set('Content-Type', file.type || 'application/octet-stream');
      headers.set(SHARE_NAME_HEADER, encodeURIComponent(file.name));

      await cache.put(
        new Request(SHARE_PREFIX + i),
        new Response(file, { headers: headers })
      );

      stored++;
    }
  } catch (e) {
    // A share we cannot read is reported as zero files rather than as a
    // failed navigation: the user shared something and deserves to land
    // in the app with a message, not on an error page.
    stored = 0;
  }

  return Response.redirect(BASE + '/?sharetarget=' + stored, 303);
}

// ====================================================================
self.addEventListener('fetch', function(event) {
  const request = event.request;
  const url = new URL(request.url);

  if (url.origin !== self.location.origin) {
    return;
  }

  if (request.method === 'POST' && url.pathname === BASE + '/_share-target') {
    // CSRF: any page can submit a form here and plant files the app then
    // offers to upload. A share from the OS sheet is a browser-initiated
    // navigation (`Sec-Fetch-Site: none`); a form on this origin says
    // `same-origin`. Anything else that states a site (`cross-site`,
    // `same-site`) is refused. The header is absent on browsers that do
    // not send it, and may be hidden from a worker on some, so an absent
    // value must pass to keep sharing working: the real guard is the
    // confirmation `CollectSharedFiles` asks for before uploading.
    const site = request.headers.get('Sec-Fetch-Site');

    if (site !== null && site !== 'none' && site !== 'same-origin') {
      event.respondWith(new Response('Cross-site share refused', { status: 403 }));
      return;
    }

    event.respondWith(HandleShareTarget(request));
    return;
  }

  // Only the shell is cached. Directory listings, thumbnails, file
  // bodies and every `/_fileapi/` reply are live data: serving a
  // remembered listing offline would show files that are no longer
  // there and hide files that are, which is worse than showing nothing.
  if (request.method !== 'GET' || !url.pathname.startsWith(BASE + '/_static/')) {
    return;
  }

  event.respondWith((async function() {
    try {
      const response = await fetch(request);

      // Only a real success is worth remembering. Caching a 404 or a
      // 500 would pin the failure for as long as the network stays
      // down.
      if (response && response.ok) {
        const cache = await caches.open(SHELL_CACHE);
        cache.put(request, response.clone());
      }

      return response;
    } catch (e) {
      const cached = await caches.match(request);

      if (cached) {
        return cached;
      }

      throw e;
    }
  })());
});
