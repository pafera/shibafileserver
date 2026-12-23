import { AppURL } from './00_globals.js';
import { pf } from './pf.js';
import { state } from './state.js';

// ====================================================================
// The on-demand bundle: `/_static/lazy.js`, built by
// scripts/build-js.mjs from src/js/lazy/index.js. Features reachable from
// one control (peers, settings, convert, archives, disk usage,
// duplicates, batch rename, photo tags, the audit log, the alternate
// view renderers) live there instead of in index.js, and are fetched the
// first time one is asked for — the same trick LoadCodeMirror
// (15_editfile.js) plays for the editor.
//
// How the core reaches into it without knowing it exists:
//
// - A FUNCTION the core calls is imported from the facade at the bottom
//   of this file, never from src/js/lazy/ directly (the build fails if
//   index.js would contain a lazy module). A facade function loads the
//   bundle and calls the real one by name, so it is async whatever the
//   real function is: anything whose RETURN value the core uses
//   synchronously belongs in the core.
// - An ACTION (`data-action` et al.) the core's markup names is found
//   by DispatchActionFor, which loads this bundle when it meets a name
//   nothing has registered yet, then resumes the walk.
// - The lazy bundle reaches the core through `pf` (pf.js): its imports
//   of core modules are compiled to reads of that object.
//
// The promise is cached so racing callers share one request; a failure
// clears it so a later click retries.
var gLazyLoad = null;
var gLazyLoaded = false;

export function LazyBundleLoaded()
{
  return gLazyLoaded;
}

export function LoadLazyBundle()
{
  if (gLazyLoaded)
  {
    return Promise.resolve(true);
  }

  if (gLazyLoad)
  {
    return gLazyLoad;
  }

  gLazyLoad = new Promise(function(resolve, reject)
  {
    let el = document.createElement('script');

    // Content-hashed like index.js, so it is cached for the week
    // `_static` allows and refetched exactly when its bytes change.
    el.src = AppURL('/_static/lazy.js')
      + (state.lazyversion ? '?v=' + encodeURIComponent(state.lazyversion) : '');

    el.onload = function()
    {
      gLazyLoaded = true;
      resolve(true);
    };

    el.onerror = function()
    {
      el.remove();
      reject(new Error('could not load this feature — check the connection and try again'));
    };

    document.head.appendChild(el);
  }).catch(function(err)
  {
    gLazyLoad = null;
    // Through `pf`, not an import: this is a foundation module (main.js).
    pf.Toast(err.message, 5000, 'error');
    throw err;
  });

  return gLazyLoad;
}

// What every facade function calls. Resolves by NAME after the load, so
// a reference the core captured before it (a function value passed to
// RegisterAction, say) still reaches the real function. Once the bundle
// is loaded the call is synchronous and returns what the real function
// returns, as a call by name did when the real declaration replaced
// the stub: `BuildAlternateViewHTML` is used for its return value.
function CallLazy(name, self, args)
{
  let real = gLazyLoaded ? pf[name] : null;

  if (typeof real === 'function' && !real.pfLazyStub)
  {
    return real.apply(self, args);
  }

  return LoadLazyBundle().then(function()
  {
    let fn = pf[name];

    if (typeof fn !== 'function' || fn.pfLazyStub)
    {
      throw new Error(name + ' is not defined by the on-demand bundle');
    }

    return fn.apply(self, args);
  }, function()
  {
    // LoadLazyBundle has already said why, in a toast.
    return undefined;
  });
}

// ====================================================================
// The facade: every lazy function the core calls. A plain function of the
// same name, marked so CallLazy can tell it from the real one, which
// replaces it on `pf` when the bundle registers (lazy/index.js).
export function BuildAlternateViewHTML() { return CallLazy('BuildAlternateViewHTML', this, arguments); }
export function CompressFile() { return CallLazy('CompressFile', this, arguments); }
export function ConvertFile() { return CallLazy('ConvertFile', this, arguments); }
export function DeCompressFile() { return CallLazy('DeCompressFile', this, arguments); }
export function DiskUsage() { return CallLazy('DiskUsage', this, arguments); }
export function DownloadSelectionAsZip() { return CallLazy('DownloadSelectionAsZip', this, arguments); }
export function EditSettings() { return CallLazy('EditSettings', this, arguments); }
export function OpenArchiveBrowser() { return CallLazy('OpenArchiveBrowser', this, arguments); }
export function RefreshOpenPeerTaskPanels() { return CallLazy('RefreshOpenPeerTaskPanels', this, arguments); }
export function RescanNearbyServers() { return CallLazy('RescanNearbyServers', this, arguments); }
export function RunHistoryEntry() { return CallLazy('RunHistoryEntry', this, arguments); }
export function SendFilesToDevices() { return CallLazy('SendFilesToDevices', this, arguments); }
export function ShowAuditLog() { return CallLazy('ShowAuditLog', this, arguments); }
export function ShowFileVersions() { return CallLazy('ShowFileVersions', this, arguments); }
export function ShowNearbyServers() { return CallLazy('ShowNearbyServers', this, arguments); }
export function ShowPasskeys() { return CallLazy('ShowPasskeys', this, arguments); }
export function ShowRecycleBin() { return CallLazy('ShowRecycleBin', this, arguments); }
export function SizeFilmstrip() { return CallLazy('SizeFilmstrip', this, arguments); }
export function ToggleAllHistoryEntries() { return CallLazy('ToggleAllHistoryEntries', this, arguments); }
export function TogglePeerTasks() { return CallLazy('TogglePeerTasks', this, arguments); }

for (let fn of [
  BuildAlternateViewHTML,
  CompressFile,
  ConvertFile,
  DeCompressFile,
  DiskUsage,
  DownloadSelectionAsZip,
  EditSettings,
  OpenArchiveBrowser,
  RefreshOpenPeerTaskPanels,
  RescanNearbyServers,
  RunHistoryEntry,
  SendFilesToDevices,
  ShowAuditLog,
  ShowFileVersions,
  ShowNearbyServers,
  ShowPasskeys,
  ShowRecycleBin,
  SizeFilmstrip,
  ToggleAllHistoryEntries,
  TogglePeerTasks,
])
{
  fn.pfLazyStub = 1;
}
