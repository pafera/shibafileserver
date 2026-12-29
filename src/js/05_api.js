import { AppURL, gLastBatchFailures } from './00_globals.js';
import { T } from './00b_i18n.js';
import { IsEmpty, Merge } from './03_utils.js';
import { EncodeEntities, ToParams } from './04_dom.js';
import { Toast } from './07_search.js';
import { ERROR_CODES, RETRYABLE_ERROR_CODES } from './generated/errorcodes.js';
import { state } from './state.js';


// ====================================================================
// Returns the session's CSRF token, or '' if the page did not render one.
//
// The token is minted once per session, so it stays valid across every
// open tab. It is sent as the X-CSRF-Token request header rather than a
// body field: a custom header cannot be set by a cross-origin form post
// or an <img>/<script> tag, which is exactly the property a CSRF token
// needs — and unlike a body field it also covers raw-body uploads and
// body-less POSTs, and cannot be silently dropped by injecting it after
// JSON.stringify() has already frozen the body.
export function CSRFToken()
{
  var csrfMeta = document.querySelector('meta[name="csrf-token"]');
  return csrfMeta ? (csrfMeta.getAttribute('content') || '') : '';
}

// ====================================================================
// The error vocabulary: scripts/build-js.mjs generates ERROR_CODES and
// RETRYABLE_ERROR_CODES from src/util/error.shiba, so the client cannot
// disagree with the server about a code.


// The slug the server sent, or UNSPECIFIED for a line that carried none
// or one this build does not know. Never `io-failed`: that is the one
// code the UI offers a retry for, so guessing it is the dangerous
// direction.
export function ErrorCode(slug)
{
  return (slug && ERROR_CODES.includes(slug)) ? slug : 'unspecified';
}

// Whether retrying the identical request could plausibly succeed.
// Read from the generated table.
export function IsRetryableErrorCode(slug)
{
  return RETRYABLE_ERROR_CODES.includes(ErrorCode(slug));
}


// ====================================================================
// Adds the X-CSRF-Token header to a headers object for state-changing
// requests. Returns the same object for convenient chaining.
export function AddCSRFHeader(headers)
{
  headers  =  headers || {};

  var token  =  CSRFToken();

  if (token)
  {
    headers['X-CSRF-Token']  =  token;
  }

  return headers;
}

// ====================================================================
// Records a new CSRF token where CSRFToken() will find it.
//
// The meta tag is the single place the token lives, so writing it here
// means every later request — including ones already in flight behind a
// different code path — picks the new value up automatically.
function SetCSRFToken(token)
{
  var csrfMeta = document.querySelector('meta[name="csrf-token"]');

  if (!csrfMeta)
  {
    csrfMeta = document.createElement('meta');
    csrfMeta.setAttribute('name', 'csrf-token');
    document.head.appendChild(csrfMeta);
  }

  csrfMeta.setAttribute('content', token || '');
  state.csrf_token = token || '';
}

// ====================================================================
// In-flight token refresh, shared by every caller that hits a stale
// token at once. Without this, a gallery whose thumbnails all fail
// together would fire one refresh per request.
var gCSRFRefresh = null;

// ====================================================================
// Fetches the session's current CSRF token and records it. Returns the
// token, or '' if the refresh itself failed.
//
// Uses raw fetch rather than API(): API() is the thing that calls this,
// and routing the refresh back through it would recurse.
export function RefreshCSRFToken()
{
  if (gCSRFRefresh)
  {
    return gCSRFRefresh;
  }

  gCSRFRefresh = (async function()
  {
    try
    {
      let response = await fetch(AppURL('/_fileapi/csrftoken'), {
        method:       'POST',
        cache:        'no-store',
        credentials:  'same-origin',
      });

      if (!response.ok)
      {
        return '';
      }

      let json  = await response.json();
      let token = json && json.csrf_token ? json.csrf_token : '';

      if (token)
      {
        SetCSRFToken(token);
      }

      return token;
    } catch (err)
    {
      console.error('Could not refresh the CSRF token:', err);
      return '';
    } finally
    {
      // Cleared in a microtask rather than immediately so the callers
      // that awaited THIS refresh all see the same result before a new
      // one can start.
      setTimeout(function() { gCSRFRefresh = null; }, 0);
    }
  })();

  return gCSRFRefresh;
}

// ====================================================================
// Is this response the server refusing us for a stale CSRF token?
//
// Checked on the body rather than on the 403 alone, because a 403 is
// also how an ordinary permission refusal arrives, and silently
// re-issuing THAT would turn one denial into two.
//
// The page's token goes stale on its own — the 24-hour session cookie
// expires, the operator saves new settings, the browser drops the
// cookie — and the tag carrying it was stamped at render time. Before
// this, every action in a long-lived tab then failed with a red
// "Invalid or missing CSRF token" toast, and the only cure was a reload
// the user had no reason to attempt.
async function IsStaleCSRFResponse(response)
{
  if (response.status !== 403)
  {
    return false;
  }

  try
  {
    // The body is read from a clone so the caller's error path can
    // still read the original if it wants to.
    let text = await response.clone().text();
    return text.indexOf('CSRF') !== -1;
  } catch (err)
  {
    return false;
  }
}

// ====================================================================
// Conditional-request cache for the listing endpoint.
//
// A 20 000-file folder is ~1.5 MB of JSON, and the live watcher plus
// every post-mutation refresh re-lists the folder already on screen —
// so that body crossed the wire again and again for a directory that
// had not moved. The server now stamps each listing with an ETag; a
// request carrying `If-None-Match` for the tag we already hold is
// answered `304` with no body at all.
//
// Bounded rather than unbounded: two panes, the folder either side of a
// navigation and a couple of recents is all that is ever revalidated,
// and an unbounded map keyed by path would grow for the life of the tab
// on a server whose whole job is having a great many directories.
var ETAG_CACHE_MAX = 8;
var gETagCache = new Map();

function ETagCacheKey(url, body)
{
  return url + '|' + (body || '');
}

// The stored copy is handed out cloned, because every caller of this
// treats the response as its own: LoadActivePane assigns `resp.files`
// straight into `currentfiles` and SortFiles then sorts it IN PLACE.
// Returning the cached object itself would let the first sort reorder
// the cache, and the next 304 would replay that order as if it were the
// server's.
function ETagCacheGet(key)
{
  let hit = gETagCache.get(key);

  if (!hit)
  {
    return null;
  }

  // Refresh recency: Map preserves insertion order, so re-inserting is
  // the whole LRU.
  gETagCache.delete(key);
  gETagCache.set(key, hit);

  return hit;
}

function ETagCacheSet(key, etag, json)
{
  if (!etag)
  {
    gETagCache.delete(key);
    return;
  }

  gETagCache.delete(key);
  gETagCache.set(key, { etag: etag, json: CloneJSONValue(json) });

  while (gETagCache.size > ETAG_CACHE_MAX)
  {
    gETagCache.delete(gETagCache.keys().next().value);
  }
}

// structuredClone where the browser has it, a JSON round-trip where it
// does not. Everything cached here came out of `response.json()`, so the
// fallback is lossless for it.
function CloneJSONValue(value)
{
  if (typeof structuredClone === 'function')
  {
    return structuredClone(value);
  }

  return JSON.parse(JSON.stringify(value));
}

// Drops every remembered listing. Called when the session changes
// identity — a login or logout changes which root a path resolves
// against, and an ETag minted for one scope must not answer for another.
export function ClearETagCache()
{
  gETagCache.clear();
}

// ====================================================================
// A server route ('/_fileapi/…', '/_static/…') under the app's mount
// point. Anything else — an already-mounted URL, a peer's '//host/…' —
// passes through, so a retry cannot prefix twice.
function APIURL(url)
{
  return url.startsWith('/_') ? AppURL(url) : url;
}

// ====================================================================
export async function API(url, data = {}, options = {})
{
  url  =  APIURL(url);
  let method  =  (options.method || 'POST').toUpperCase();

  let defaults  =  {
    method:       'POST',
    timeout:      30,
    cache:        'no-cache',
    headers:      {
      'Content-Type': 'application/json'
    },
    body:         JSON.stringify(data)
  };

  options    =  Merge(defaults, options);

  // Applied AFTER the merge: Merge() is shallow, so a caller supplying
  // its own `headers` object replaces ours wholesale. Stamping the token
  // on the merged result is the only way it always survives.
  if (method !== 'GET' && method !== 'HEAD')
  {
    options.headers  =  AddCSRFHeader(options.headers);
  }

  if (options.method == 'GET' || options.method == 'HEAD')
  {
    delete options.body;

    if (!IsEmpty(data))
    {
      if (url.includes('?'))
      {
        url  +=  '&' + ToParams(data);
      } else
      {
        url  +=  '?' + ToParams(data);
      }
    }
  }
  
  // Conditional revalidation, opt-in per call site (`etag: true`).
  // Only the listing endpoint uses it today; the mechanism is generic
  // because the next large repeated GET should not have to reinvent it.
  let etagkey = null;

  if (options.etag)
  {
    etagkey = ETagCacheKey(url, options.body);

    let cached = ETagCacheGet(etagkey);

    if (cached)
    {
      options.headers  =  options.headers || {};
      options.headers['If-None-Match']  =  cached.etag;
    }
  }

  const controller  = new AbortController();
  
  const timeoutid   = setTimeout(
    function()
    {
      controller.abort();
    }, 
    options.timeout * 1000
  );
  
  options.signal  = controller.signal;

  let response;

  try
  {
    response  = await fetch(url, options);

    // A stale token is recoverable, so recover from it rather than
    // making the user reload. One retry only: if the refreshed token is
    // refused too, the problem is not staleness and looping would just
    // hide it.
    if (!options.csrfretried && await IsStaleCSRFResponse(response))
    {
      let token = await RefreshCSRFToken();

      if (token)
      {
        options.csrfretried       = true;
        options.headers           = options.headers || {};
        options.headers['X-CSRF-Token'] = token;

        response = await fetch(url, options);
      }
    }
  } catch (err)
  {
    // Network failure / abort throws. Callers use the `if (!r) return;`
    // idiom and expect the `0` failure sentinel, so return that here
    // rather than letting the exception propagate past them.
    console.error('Network error for ' + url + ':', err);
    Toast(T('Network error'), 8000, 'error');
    return 0;
  } finally
  {
    // Always clear the abort timer — previously this ran after the
    // `.ok` early-return, leaking the timer on every non-OK response.
    clearTimeout(timeoutid);
  }

  // 304: the server says the body we already hold is still current.
  // Checked before `response.ok`, which is false for a 304 — treating
  // it as a failure would turn the optimization into a broken listing.
  if (response.status === 304 && etagkey)
  {
    let cached = ETagCacheGet(etagkey);

    if (cached)
    {
      state.gLastErrorCode = '';
      return CloneJSONValue(cached.json);
    }

    // A 304 with nothing cached is unusable — the entry was evicted
    // between the request and the reply. Drop the tag and refetch.
    gETagCache.delete(etagkey);

    delete options.headers['If-None-Match'];

    return await API(url, data, options);
  }

  let json;

  try
  {
    json  = await response.json();
  } catch (err)
  {
    var label = options.operationLabel ? (options.operationLabel + ' ') : '';

    // A non-2xx with a body we cannot read is all we have to go on.
    if (!response.ok)
    {
      Toast(label + 'failed: HTTP ' + response.status, 8000, 'error');
      return 0;
    }

    console.error('Server returned invalid JSON for ' + url + ':', err);
    Toast(label + 'failed: Server returned invalid JSON', 8000, 'error');
    return 0;
  }

  // The body is read BEFORE the status is judged, because a refusal now
  // arrives as a real 4xx/5xx carrying exactly the same
  // `{errors, code}` object it used to send under a 200. Checking
  // `response.ok` first threw that body away and replaced every
  // message the server took care to write with "HTTP 403".
  if (!response.ok && !(json && json.errors))
  {
    var label = options.operationLabel ? (options.operationLabel + ' ') : '';
    Toast(label + 'failed: HTTP ' + response.status, 8000, 'error');

    state.gLastErrorCode = ErrorCode(json && json.code);
    state.gLastErrorMessage = '';

    return 0;
  }

  if (json.errors)
  {
    var label = options.operationLabel ? (options.operationLabel + ' ') : '';
    state.gLastErrorMessage = json.errors.join(' · ');

    if (!options.quiet)
    {
      Toast(label + 'failed: ' + EncodeEntities(state.gLastErrorMessage), 8000, 'error');
    }

    // A buffered route answers 200 with a prose array; since the server
    // started sending `code` beside it, a caller can act on WHY it
    // failed without matching English. Recorded rather than acted on
    // here — this helper's own job is the toast — and the two most
    // useful cases are a session that lapsed (permission-denied, worth
    // re-prompting for) and a flag that is off (feature-disabled, which
    // logging in cannot fix).
    state.gLastErrorCode = ErrorCode(json.code);

    return 0;
  }

  state.gLastErrorCode = '';
  state.gLastErrorMessage = '';

  if (etagkey)
  {
    ETagCacheSet(etagkey, response.headers.get('ETag'), json);
  }

  return json;
}

// ====================================================================
// POSTs to a streaming NDJSON endpoint and dispatches each parsed line
// to the corresponding callback. Each line is one JSON object with a
// `t` field:
//   "i" – informational status (msg in `l`)
//   "o" – child stdout line (msg in `l`)
//   "e" – child stderr line (msg in `l`)
//   "x" – error (msg in `m` or `l`). Batch operations additionally set
//         `p` (the item's path, exactly as this client named it) and
//         `k` (a stable machine-readable code — see
//         src/util/error.shiba). Those two fields are what let the UI map a
//         failure back onto a row and offer to retry just the failures;
//         before they existed a 3-of-10000 partial failure arrived as
//         three prose sentences with no way to tell which items broke.
//   "r" – a batch of result rows from a progressive read
//         ({"t":"r","e":[...]}). Reads used to return nothing at all
//         until their whole walk finished, while the delete/move/compress
//         buttons right beside them narrated themselves line by line.
//   "s" – trailing summary of a progressive read ({"t":"s","v":{…}}),
//         carrying totals and whether the walk hit its cap or deadline.
//   "C" – conflict list ({"t":"C","c":[...],"op":"move|copy"})
//   "f" – one item of a multi-file operation: {"t":"f","n":<index>,
//         "p":<path>} on start, plus "c":<exit_code> when that item
//         finishes. `n` indexes the list this client sent, which is what
//         lets the per-file checklist and the ffmpeg progress parser
//         follow a queue the SERVER walks. They exist because the queue
//         used to be a loop in the page, so navigating away silently
//         dropped every file that had not been requested yet.
//   "d" – completion ({"t":"d","c":<exit_code>})
//
// `callbacks` may include onLine(kind, text), onInfo(text),
// onStdout(text), onStderr(text), onError(text, detail), onDone(code),
// onResults(rows), onSummary(fields), onFile(index, path, code), onAny(obj). `detail` is
// `{path, code, retryable}` for per-item batch failures and `null` for
// whole-operation errors.
// `signal` is an optional AbortSignal for cancel.
// Returns a Promise that resolves with the final exit code (or -1 on
// network failure / abort).
// ====================================================================
// Whether a batch of `count` items should run detached, as a background
// job (`background: 1`).
//
// Every batch mutation accepts it, because an operation that walks a
// selection must outlive the page that started it: single-pane folder
// navigation is a real browser navigation, and a ten-thousand-file move
// used to stop wherever the client happened to disconnect, leaving the
// tree half moved with no record of where it got to.
//
// More than one item detaches; a single item does not. The finished-job
// history is 50 entries deep, and a job record per one-file delete would
// evict the transcodes people actually go looking for — and a one-item
// operation is the case where the old behaviour was never a problem.
export function BatchBackground(count)
{
  return count > 1 ? 1 : 0;
}

// What TreeBackground calls a small file: copied in a moment on any disk.
const SMALL_FILE_BYTES = 64 * 1024 * 1024;

// ====================================================================
// BatchBackground for an operation whose cost is in what an item HOLDS:
// a copy, a permanent delete, a move that may cross to another disk.
//
// There a single folder can be the whole job, and only a background job
// can be stopped inside an item — a response that merely lost its client
// finishes the item it is on. So one item stays in the foreground only
// when it is a file on screen that is known to be small.
export function TreeBackground(files)
{
  if (files.length !== 1)
  {
    return BatchBackground(files.length);
  }

  let name = files[0].split('/').pop();
  let file = state.currentfiles.find(function(f)
  {
    return f.filename === name || encodeURIComponent(f.filename) === name || encodeURI(f.filename) === name;
  });

  return file && file.size < SMALL_FILE_BYTES ? 0 : 1;
}

// ====================================================================
// Turn a raw browser fetch/network failure into a translated,
// user-facing message, without masking a genuine first-party error.
//
// `fetch()`'s own rejection is a bare `TypeError` across Chrome, Firefox
// and Safari ("Failed to fetch" / "NetworkError when attempting to
// fetch resource." / "Load failed") — text that means nothing to a
// user and, unlike API()'s own catch (which always shows the same
// T('Network error') Toast regardless of cause), used to reach the
// screen verbatim wherever a caller built its OWN message out of
// `err.message` (StreamAPI's onError, EditFile, the code viewer, the
// slideshow's "could not read" path). A `TypeError` thrown for some
// OTHER reason (there is no shape that distinguishes them) still reads
// as a network failure here — the false-positive is a wrong "retry"
// hint, not a hidden bug, and no other TypeError reaches these catches
// in practice since they wrap nothing but fetch().
export function NetworkErrorMessage(err)
{
  if (err && err.name === 'TypeError')
  {
    return T('Server unreachable — retry');
  }

  return err && err.message ? err.message : String(err);
}

export async function StreamAPI(url, data = {}, callbacks = {}, signal)
{
  url  =  APIURL(url);
  data  =  data || {};

  // Per-item failures from this run. Reset per call so a caller can read
  // gLastBatchFailures after `await StreamAPI(...)` to decide whether to
  // offer "retry the N that failed".
  gLastBatchFailures.length = 0;

  // StreamAPI is always a POST to a state-changing endpoint (transcode,
  // compress, rsync, shell, undo, …), so it must carry the CSRF token
  // just like API() does.
  let opts  = {
    method:   'POST',
    cache:    'no-cache',
    headers:  AddCSRFHeader({ 'Content-Type': 'application/json' }),
    body:     JSON.stringify(data),
  };

  if (signal)
  {
    opts.signal = signal;
  }

  let response;

  try
  {
    response  = await fetch(url, opts);

    // Same stale-token recovery API() does. It matters more here, if
    // anything: these are the long operations, and losing one to a
    // token that quietly expired while the tab sat open is the worst
    // moment to be told to reload.
    if (await IsStaleCSRFResponse(response))
    {
      let token = await RefreshCSRFToken();

      if (token)
      {
        opts.headers['X-CSRF-Token'] = token;
        response = await fetch(url, opts);
      }
    }
  } catch (err)
  {
    if (err && err.name === 'AbortError')
    {
      return -2;
    }
    if (callbacks.onError)
    {
      callbacks.onError(NetworkErrorMessage(err));
    }
    return -1;
  }

  if (!response.ok)
  {
    // A streaming route that refuses BEFORE it starts streaming answers
    // an ordinary buffered `{errors, code}` object, and since those
    // carry a real status the body is the only place the reason is. Try
    // for it before falling back to the bare number.
    let message = 'HTTP ' + response.status;

    try
    {
      let json = await response.json();

      if (json && json.errors && json.errors.length)
      {
        message = json.errors.join(' · ');
        state.gLastErrorCode = ErrorCode(json.code);
      }
    }
    catch (err)
    {
      // Not our JSON — the status is all there is.
    }

    if (callbacks.onError)
    {
      callbacks.onError(message);
    }
    return -1;
  }

  const reader  = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer    = '';
  let finalcode = -1;

  while (true)
  {
    let chunk;

    try
    {
      chunk = await reader.read();
    } catch (err)
    {
      if (err && err.name === 'AbortError')
      {
        return -2;
      }

      // A connection that dies mid-stream is reported, not thrown.
      //
      // Every caller awaits StreamAPI to decide what to do next —
      // task.finish(), OfferBatchRetry, releasing 18_conflicts.js's
      // _gConflictResolveActive latch — and none of them wraps the
      // await in try/catch, so a Wi-Fi blip during a transcode left the
      // progress overlay running forever and the conflict dialog
      // unable to open again for the life of the page load. This is the
      // same contract the pre-stream failures above already have:
      // callbacks.onError, then -1.
      if (callbacks.onError)
      {
        callbacks.onError(NetworkErrorMessage(err));
      }

      return -1;
    }

    if (chunk.done)
    {
      break;
    }

    buffer += decoder.decode(chunk.value, { stream: true });

    let nl;

    while ((nl = buffer.indexOf('\n')) >= 0)
    {
      let line  = buffer.substring(0, nl);
      buffer    = buffer.substring(nl + 1);

      if (!line)
      {
        continue;
      }

      let obj;

      try
      {
        obj = JSON.parse(line);
      } catch (err)
      {
        // Surface garbled lines as-is rather than dropping them
        if (callbacks.onStderr)
        {
          callbacks.onStderr(line);
        }
        continue;
      }

      if (callbacks.onAny)
      {
        callbacks.onAny(obj);
      }

      switch (obj.t)
      {
        case 'i':
          if (callbacks.onInfo) callbacks.onInfo(obj.l || '');
          if (callbacks.onLine) callbacks.onLine('i', obj.l || '');
          break;
        case 'o':
          if (callbacks.onStdout) callbacks.onStdout(obj.l || '');
          if (callbacks.onLine)   callbacks.onLine('o', obj.l || '');
          break;
        case 'e':
          if (callbacks.onStderr) callbacks.onStderr(obj.l || '');
          if (callbacks.onLine)   callbacks.onLine('e', obj.l || '');
          break;
        case 'x':
        {
          let text    = obj.m || obj.l || '';
          // Only batch per-item failures carry `p`; a whole-operation
          // error has no single item to attribute it to.
          let detail  = (typeof obj.p === 'string')
            ? {
                path:       obj.p,
                code:       ErrorCode(obj.k),
                retryable:  IsRetryableErrorCode(obj.k),
              }
            : null;

          if (detail)
          {
            gLastBatchFailures.push(detail);
          }

          if (callbacks.onError) callbacks.onError(text, detail);
          break;
        }
        case 'r':
          // A batch of rows from a progressive read (search, disk usage,
          // trash listing). Arrays, not single rows: a search matching
          // 10 000 files would otherwise pay JSON framing 10 000 times.
          if (callbacks.onResults) callbacks.onResults(obj.e || []);
          break;
        case 's':
          // Trailing totals for a progressive read — and, crucially,
          // whether the walk stopped on its cap or deadline, which is
          // not a failure but does mean these are SOME results.
          if (callbacks.onSummary) callbacks.onSummary(obj.v || {});
          break;
        case 'p':
          // Each replaces the one before; see 11a_progress.js.
          if (callbacks.onProgress) callbacks.onProgress(obj.v || {});
          break;
        case 'j':
          // Background-job id. Additive: a client that does not know
          // this kind simply ignores it and behaves exactly as before,
          // which is what let the server default `background` to off
          // and turn it on per call site.
          if (callbacks.onJob) callbacks.onJob(obj.id || '');
          break;
        case 'f':
          // One item of a multi-file operation started (no `c`) or
          // finished (`c` = its own exit code). The client used to know
          // these boundaries for free because it made one request per
          // file — which is exactly why a navigation abandoned every
          // file after the first.
          if (callbacks.onFile)
          {
            callbacks.onFile(
              obj.n | 0,
              obj.p || '',
              (typeof obj.c === 'number') ? obj.c : null
            );
          }
          break;
        case 'C':
          if (callbacks.onConflict) callbacks.onConflict(obj);
          break;
        case 'd':
          finalcode = (typeof obj.c === 'number') ? obj.c : -1;
          if (callbacks.onDone) callbacks.onDone(finalcode);
          break;
      }
    }
  }

  return finalcode;
}
