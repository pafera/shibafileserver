import { nearbyservers } from '../00_globals.js';
import { RegisterAction } from '../00a_actions.js';
import { T } from '../00b_i18n.js';
import { LoadUIState, SaveUIState } from '../01_state.js';
import { E, IsEmpty, Keys, StrCmp } from '../03_utils.js';
import { AddHandler, EncodeEntities, HTMLToDOM } from '../04_dom.js';
import { API, StreamAPI } from '../05_api.js';
import { CloseThisPopup, ErrorPopup, OnEnter, Parent, Popup } from '../06_popup.js';
import { Login } from '../08_sort_view.js';
import { GetSelectedFilePaths } from '../10_fileops.js';
import { OpenStreamingTask } from '../11_streamtask.js';
import { OfferRetry } from '../16_panes.js';
import { RescanNearbyServers } from './12g_peers_ui.js';
import { state } from '../state.js';

// ====================================================================
// Peers: device discovery, Send Files, rsync and saved peer passwords.
// On demand (src/js/lazy/); the streaming overlay these drive is in
// 11_streamtask.js.
// ====================================================================
// Peer discovery is READ-tier on the server (`may_read`), so on a
// secured server an anonymous visitor gets nothing back. `canread` is
// bootstrapped from that same gate, so the client can tell the
// difference up front rather than firing a request it knows will be
// refused — the same reasoning as LoadInitialListing in 16_panes.js.
//
// This matters beyond saving a round trip: without it the refusal came
// back as an empty list, and every scan path here renders an empty list
// as "No nearby devices found!" — telling a logged-out user that their
// LAN is empty, which is both wrong and unactionable.
//
// Owned here rather than in 12g_peers_ui.js because both peer panels
// need it and 11_peers.js is the earlier module. The whole bundle
// shares one top-level scope (see the header of 12g_peers_ui.js), so
// 12g can call it directly.
export function PeerDiscoveryAllowed()
{
  return state.canread !== false;
}

// ====================================================================
// What a peer panel shows instead of a device list when the caller has
// not logged in. Deliberately says nothing about the LAN — whether any
// peers exist is exactly what the server declined to disclose.
//
// The button is `peers.login`, not the generic `act.login`, so the scan
// re-runs once the password lands. With the generic one the panel kept
// showing this same prompt after a successful login, which reads as a
// login that did not work.
export function PeerLoginPromptHTML()
{
  return `
    <div class="EmptyState Pad50 Center">
      <p class="Bold">This server requires login.</p>
      <p>Log in to look for other Shiba servers on this network.</p>
      <div class="ButtonBar">
        <button type="button" class="Color3" data-action="peers.login">Login</button>
      </div>
    </div>
  `;
}

// ====================================================================
export async function ScanForDevices()
{
  let el = E('.ServerList');

  if (!PeerDiscoveryAllowed())
  {
    el.replaceChildren();
    el.appendChild(HTMLToDOM(PeerLoginPromptHTML()));
    return;
  }

  el.innerText = 'Looking for other devices...';

  let jsondata = await API('/_fileapi/nearbyservers', {});

  RenderServers(jsondata);
}

// ====================================================================
async function DeepScan()
{
  let btn = E('.DeepScanButton');
  let el  = E('.ServerList');

  if (!PeerDiscoveryAllowed())
  {
    el.replaceChildren();
    el.appendChild(HTMLToDOM(PeerLoginPromptHTML()));
    return;
  }

  if (btn)
  {
    btn.classList.add('Disabled');
  }

  el.innerText = 'Deep scanning every IP on the local network… (~5s)';

  let jsondata = await API(
    '/_fileapi/nearbyservers',
    { deep: true },
    { timeout: 30 }
  );

  RenderServers(jsondata);

  if (btn)
  {
    btn.classList.remove('Disabled');
  }
}

// ====================================================================
// Renders the server list element from a /_fileapi/nearbyservers JSON
// response. Shared by ScanForDevices and DeepScan. Uses HTMLToDOM
// (the codebase's existing helper for replacing element contents) to
// stay consistent with the rest of the file.
function RenderServers(jsondata)
{
  let el = E('.ServerList');

  el.replaceChildren();

  if (jsondata && !IsEmpty(jsondata.servers))
  {
    jsondata.servers.sort((a, b) => StrCmp(a.hostname, b.hostname, 1));

    let html = jsondata.servers.map(function(r)
    {
      return `
      <div class="Server">
        <div class="ServerName">${EncodeEntities(r.hostname)}</div>
        <div>
        <span class="ServerIP">${EncodeEntities(String(r.ip))}</span>:<span class="ServerPort">${EncodeEntities(String(r.port))}</span>
        </div>
      </div>`;
    }).join('\n');

    el.appendChild(HTMLToDOM(html));

    for (let r of jsondata.servers)
    {
      // The peer's own scheme, when its version response carried one.
      // Older peers — and entries cached before the field existed —
      // answer plain http.
      nearbyservers[r.hostname] = { ip: r.ip, port: r.port, scheme: r.scheme || 'http' };
    }
  } else
  {
    let html = `
      <h3>No nearby devices found!</h3>
      <p>
        Please make sure that you're on the same network and
        that the Shiba File Server has been started on all devices!
      </p>
      <p>
        If multicast (mDNS) is blocked on this network, try
        <a class="Color4" data-action="peers.deepscan">Deep Scan</a> to
        probe every IP on the local /24.
      </p>`;

    el.appendChild(HTMLToDOM(html));
  }
}

// ====================================================================
export async function SendFilesWithUpdate(servername, ip, port, password, files)
{
  let el  = E('.SendResults');
  let allok = true;

  files = (files || []).filter(Boolean);

  // Every file in ONE request, over one connection pool. The loop used to
  // be here, so closing the panel or navigating away part-way through
  // sent the first file and silently abandoned the rest.
  let code = await StreamAPI(
    '/_fileapi/send',
    {
      filepaths: files,
      ip:        ip,
      port:      port,
      password:  password,
      scheme:    nearbyservers[servername] ? nearbyservers[servername].scheme : 'http'
    },
    {
      onInfo: function(msg) {
        el.insertAdjacentHTML('beforeend', EncodeEntities(msg) + '\n');
      },
      onError: function(msg) {
        el.insertAdjacentHTML('beforeend', `🚨 ${EncodeEntities(msg)}\n`);
      },
      onFile: function(index, path, filecode) {
        if (filecode === null)
        {
          el.insertAdjacentHTML('beforeend', `⏩ Sending ${EncodeEntities(path)} to ${EncodeEntities(servername)}\n`);
          return;
        }

        if (filecode === 0)
        {
          el.insertAdjacentHTML('beforeend', `✅ Finished sending ${EncodeEntities(path)} to ${EncodeEntities(servername)}\n`);
        } else
        {
          el.insertAdjacentHTML('beforeend', `🚨 Error sending ${EncodeEntities(path)} to ${EncodeEntities(servername)}\n`);
          allok = false;
        }
      }
    }
  );

  if (code !== 0)
  {
    allok = false;
  }

  el.insertAdjacentHTML('beforeend', `✅✅✅ Finished sending all files\n`);

  if (allok && files && files.length)
  {
    RecordHistoryBatch('send', servername, files);
  }
}

// ====================================================================
// Records a one-time send/rsync batch in the server-side history so the
// nearby-server "Tasks" panel can resurface it as a Recent / Most-used
// shortcut. Failures are swallowed — the user already saw the operation
// succeed; a logging glitch shouldn't surface as a popup.
async function RecordHistoryBatch(operation, peerhostname, filepaths)
{
  if (!operation || !peerhostname || !filepaths || !filepaths.length)
  {
    return;
  }

  try
  {
    await API(
      '/_fileapi/servertasks',
      {
        command:  'record',
        entry:    {
          operation:  operation,
          hostname:   peerhostname,
          filepaths:  filepaths
        }
      }
    );
  } catch (e)
  {
    console.warn('[RecordHistoryBatch] failed', e);
  }
}


//=====================================================================
async function StartSend(e)
{
  let serverinfo  = e.target;
  
  if (!serverinfo.classList.contains('Server'))
  {
    serverinfo  = Parent(serverinfo, '.Server');
    
    if (!serverinfo)
    {
      return;
    }
  }
  
  let servername  = serverinfo.querySelector('.ServerName').innerText;
  let ip          = serverinfo.querySelector('.ServerIP').innerText;
  let port        = serverinfo.querySelector('.ServerPort').innerText;
  let password    = state.lastusedservers[servername] ? state.lastusedservers[servername].password : '';
  
  let thisserver  = window.location.hostname;
  let otherserver = servername;
  
  Popup(
    `<div class="Pad50 Raised SendOptionsMenu" style="border: 0.1em outset #aaa;">
      <div class="Pad50 SendOptionsAutoSync">Auto-sync interval (applies to rsync actions below):</div>
      <div class="ButtonBar SendOptionsIntervals">
        <a class="ThemedMenuItem IntervalChip Selected" data-autosyncminutes=0>Manual</a>
        <a class="ThemedMenuItem IntervalChip" data-autosyncminutes=1>1 min</a>
        <a class="ThemedMenuItem IntervalChip" data-autosyncminutes=5>5 min</a>
        <a class="ThemedMenuItem IntervalChip" data-autosyncminutes=15>15 min</a>
        <a class="ThemedMenuItem IntervalChip" data-autosyncminutes=30>30 min</a>
        <a class="ThemedMenuItem IntervalChip" data-autosyncminutes=60>60 min</a>
      </div>
      <div class="Flex FlexVertical">
        <a class="ThemedMenuItem SendFileButton Pad50">Send File</a>
        <a class="ThemedMenuItem RsyncToButton Pad50">Rsync To This Server</a>
        <a class="Color2 RsyncToWithDeleteButton Pad50">Rsync To This Server With Delete</a>
        <a class="ThemedMenuItem RsyncSourceToButton Pad50">Rsync Source Only To This Server</a>
        <a class="Color2 RsyncSourceToWithDeleteButton Pad50">Rsync Source Only To This Server With Delete</a>
        <a class="ThemedMenuItem RsyncFromButton Pad50">Rsync From This Server</a>
        <a class="Color2 RsyncFromWithDeleteButton Pad50">Rsync From This Server With Delete</a>
      </div>
      <div class="ButtonBar">
        <button type="button" data-action="popup.close">${T('Back')}</button>
      </div>
    </div>`,
    { width: 'auto' }
  );

  // Interval chips behave as a radio: clicking only toggles selection,
  // it does not start a sync. The chosen value is read by the rsync
  // action handlers below before the popup is closed.
  AddHandler(
    '.IntervalChip',
    'click',
    function(e)
    {
      let chip = e.currentTarget || e.target;
      let row  = chip.parentElement;

      if (!row)
      {
        return;
      }

      for (let c of row.querySelectorAll('.IntervalChip'))
      {
        c.classList.remove('Selected');
      }

      chip.classList.add('Selected');
    }
  );
  
  AddHandler(
    '.SendFileButton, .RsyncToButton, .RsyncToWithDeleteButton, .RsyncSourceToButton, .RsyncSourceToWithDeleteButton, .RsyncFromButton, .RsyncFromWithDeleteButton',
    'click',
    async function(e)
    {
      // Capture target eagerly — `e.target` survives the popup close,
      // but using `currentTarget` is safer since clicks on a child
      // element of the <a> would otherwise miss our class match.
      let target = e.currentTarget || e.target;
      let cls    = target ? target.className : '(no target)';

      // Read the selected interval chip BEFORE we tear down the popup.
      // SendFile ignores it (one-way file send, not a sync); every
      // rsync variant honours it so the interval selector applies
      // uniformly across To/From/With-Delete/Source-Only.
      let intervalrow = target ? Parent(target, '.SendOptionsMenu') : null;
      let chip        = intervalrow
        ? intervalrow.querySelector('.IntervalChip.Selected')
        : null;
      let mins        = chip ? parseInt(chip.dataset.autosyncminutes) || 0 : 0;


      CloseThisPopup(".SendFileButton");

      async function dispatch()
      {
        if (!target)
        {
          ErrorPopup("Missing click target");
          return;
        }

        if (target.classList.contains('SendFileButton'))
        {
          SendFilesWithUpdate(servername, ip, port, password, state.filestosend);
        }
        else if (target.classList.contains('RsyncToWithDeleteButton'))
        {
          await StartRsync(thisserver, otherserver, password, state.filestosend, 1, mins, 0, ip, port, 'rsync-to-delete', otherserver);
        }
        else if (target.classList.contains('RsyncSourceToButton'))
        {
          await StartRsync(thisserver, otherserver, password, state.filestosend, 0, mins, 1, ip, port, 'rsync-source-only', otherserver);
        }
        else if (target.classList.contains('RsyncSourceToWithDeleteButton'))
        {
          await StartRsync(thisserver, otherserver, password, state.filestosend, 1, mins, 1, ip, port, 'rsync-source-only-delete', otherserver);
        }
        else if (target.classList.contains('RsyncFromWithDeleteButton'))
        {
          await StartRsync(otherserver, thisserver, password, state.filestosend, 1, mins, 0, window.location.hostname, window.location.port, 'rsync-from-delete', otherserver);
        }
        else if (target.classList.contains('RsyncFromButton'))
        {
          await StartRsync(otherserver, thisserver, password, state.filestosend, 0, mins, 0, window.location.hostname, window.location.port, 'rsync-from', otherserver);
        }
        else if (target.classList.contains('RsyncToButton'))
        {
          await StartRsync(thisserver, otherserver, password, state.filestosend, 0, mins, 0, ip, port, 'rsync-to', otherserver);
        }
        else
        {
          console.warn(`[Send] no class match on target classes=${target.className}`);
          ErrorPopup("Unknown command");
        }
      }

      if (!password)
      {
        PromptServerPassword(
          servername,
          async function(enteredpassword, remember)
          {
            let response = await API(
              `//${ip}:${port}/_fileapi/login`,
              { password: enteredpassword }
            );

            if (response)
            {
              password = enteredpassword;
              state.lastusedservers[servername] = {
                servername, ip, port, password,
              };

              if (remember)
              {
                SaveServerPassword(servername, ip, port, password);
              }

              await dispatch();
              return true;
            }
            else
            {
              // Forget any previously-saved password for this server —
              // it's clearly stale or wrong.
              ForgetServerPassword(servername);

              let el = E('.SendResults');
              if (el)
              {
                el.insertAdjacentHTML('beforeend', `🚨 Password for ${EncodeEntities(servername)} was wrong\n`);
              }
              return false;
            }
          }
        );
      }
      else
      {
        await dispatch();
      }
    }
  );
}

//=====================================================================
// Runs one rsync transfer — every file in `transfer.files` against the
// same target — streaming output into `task`. Returns true if any file
// errored or the run was cancelled. Kept separate from StartRsync so a
// Retry can re-run the exact same transfer with the exact same
// parameters: the user's file/peer/password choices are captured in the
// transfer object, not re-derived from dialogs.
async function RsyncTransfer(task, transfer)
{
  let anyerror = false;
  let files    = (transfer.files || []).filter(Boolean);

  let url = `//${transfer.fromhost}:${window.location.port}/_fileapi/rsync`;

  // Every path in ONE request. The loop used to be here, so a page
  // navigation part-way through synchronizing five folders left the
  // first one running and silently abandoned the rest — and the peer's
  // rsync details were probed once per path instead of once.
  let exitcode = await StreamAPI(
    url,
    {
      filepaths:        files,
      tohost:           transfer.tohost,
      toip:             transfer.toip || '',
      toport:           transfer.toport ? String(transfer.toport) : '',
      password:         transfer.password,
      deletefiles:      transfer.deletefiles ? 1 : 0,
      sourceonly:       transfer.sourceonly ? 1 : 0,
      autosyncminutes:  transfer.autosyncminutes ? transfer.autosyncminutes : 0
    },
    {
      onInfo:   function(t) { task.info(t); },
      onProgress: function(v) { task.progress(v); },
      onStdout: function(t) { task.stdout(t); },
      onStderr: function(t) { task.stderr(t); },
      onError:  function(t) { anyerror = true; task.error(t); },

      onFile:   function(index, path, code)
      {
        if (code === null)
        {
          task.info(`Starting rsync of ${path}`);
          return;
        }

        if (code === 0)
        {
          task.info(`✅ Finished rsync of ${path}`);
        }
        else
        {
          anyerror = true;
          task.error(`rsync exited with code ${code} for ${path}`);
        }
      },
    },
    task.signal
  );

  if (exitcode === -2)
  {
    task.info('Cancelled by user');
    anyerror = true;
  }
  else if (exitcode !== 0)
  {
    anyerror = true;
  }

  return anyerror;
}

//=====================================================================
export async function StartRsync(fromhost, tohost, password, files, deletefiles, autosyncminutes, sourceonly, toip, toport, operation, peerhostname)
{

  let task = OpenStreamingTask(
    `Rsync ${fromhost} → ${tohost}`,
    '#003a59'
  );

  if (!files || !files.length)
  {
    console.warn('[StartRsync] no files selected — finishing immediately');
    task.error('No files selected');
    task.finish(false, '⚠️ No files selected');
    return;
  }

  // Snapshot the transfer parameters once, so a Retry re-runs the same
  // operation without the user re-picking files, peer and password.
  let transfer = {
    fromhost:         fromhost,
    tohost:           tohost,
    password:         password,
    files:            files,
    deletefiles:      deletefiles,
    autosyncminutes:  autosyncminutes,
    sourceonly:       sourceonly,
    toip:             toip,
    toport:           toport,
  };

  async function run()
  {
    let anyerror = await RsyncTransfer(task, transfer);

    task.finish(!anyerror,
      anyerror ? '⚠️ Finished with errors' : '✅✅✅ All files finished'
    );

    // A failed (or user-cancelled) transfer offers an in-place retry so
    // the user doesn't have to repeat the whole flow. OfferRetry resets
    // this overlay to its running state and re-runs the same loop.
    if (anyerror)
    {
      OfferRetry(task, run);
    }

    // Record only one-time invocations. Anything with autosyncminutes > 0
    // creates a recurring auto-sync ServerTask, which already has its own
    // row in the Tasks panel — duplicating it as history would be noise.
    if (!anyerror && !autosyncminutes && operation && peerhostname && files && files.length)
    {
      RecordHistoryBatch(operation, peerhostname, files);
    }
  }

  await run();
}

// ====================================================================
// Saved server passwords for the "Send Files" flow. The user opts in
// per server via a checkbox on the password prompt; entries are
// dropped automatically the next time that server rejects the saved
// value (server password changed, or it was wrong to begin with).
// --------------------------------------------------------------------
function LoadSavedServerPasswords()
{
  let saved = LoadUIState('savedServerPasswords', {});
  return (saved && typeof saved === 'object') ? saved : {};
}

export function SaveServerPassword(servername, ip, port, password)
{
  let saved = LoadSavedServerPasswords();
  saved[servername] = { servername, ip, port, password };
  SaveUIState('savedServerPasswords', saved);
}

export function ForgetServerPassword(servername)
{
  let saved = LoadSavedServerPasswords();

  if (saved[servername])
  {
    delete saved[servername];
    SaveUIState('savedServerPasswords', saved);
  }

  // Also drop the in-memory copy so the next send re-prompts.
  if (state.lastusedservers[servername])
  {
    delete state.lastusedservers[servername];
  }
}

// Hydrate `lastusedservers` (server-rendered as `{}` via the session)
// from any passwords the user previously chose to remember. Called
// once on page load so the password popup is skipped for known peers.
function HydrateLastUsedServers()
{
  let saved = LoadSavedServerPasswords();

  for (let key of Keys(saved))
  {
    if (!state.lastusedservers[key])
    {
      state.lastusedservers[key] = saved[key];
    }
  }
}

// Password prompt with a "Remember on this device" checkbox. The
// caller's onsubmit is awaited and returns true on success / false on
// auth failure — the popup stays open on failure so the user can
// retry without losing their place.
export function PromptServerPassword(servername, onsubmit)
{
  // closeonmouseout: 0 — this is a modal dialog with Finished/Back
  // buttons, not a hover menu. The default behaviour would dismiss the
  // popup whenever the cursor moved off its bounding rect (e.g. while
  // travelling toward the "Remember password" checkbox label, which can
  // overflow the default 16em width), making the checkbox unclickable.
  // width: auto so the label can size naturally.
  let popupclass = Popup(
    `<div class="Pad50 Raised" style="border: 0.1em outset #aaa;">
      <div class="TitleBar">Please enter the password for ${EncodeEntities(servername)}</div>
      <div class="Pad50">
        <input type="password" class="InputPopupInput SendPasswordInput" style="width: 100%; margin-bottom: 0.6em;">
        <label class="Flex SendPasswordRememberLabel" style="align-items: center; gap: 0.4em; margin-bottom: 0.6em; cursor: pointer;">
          <input type="checkbox" class="SendPasswordRemember">
          <span>Remember password on this device</span>
        </label>
        <div class="SendPasswordError" style="display:none; color:#f00; margin-bottom:0.4em;"></div>
        <div class="ButtonBar">
          <a class="Color3 SendPasswordSubmit">${T('OK')}</a>
          <button type="button" data-action="popup.close">${T('Cancel')}</button>
        </div>
      </div>
    </div>`,
    { closeonmouseout: 0, width: 'auto' }
  );

  let inputel = E('.SendPasswordInput');

  if (inputel)
  {
    inputel.focus();
  }

  async function submit()
  {
    let pwel       = E('.SendPasswordInput');
    let rememberel = E('.SendPasswordRemember');
    let errorel    = E('.SendPasswordError');
    let pw         = pwel ? pwel.value : '';

    if (!pw)
    {
      return;
    }

    let ok = await onsubmit(pw, rememberel ? !!rememberel.checked : false);

    if (ok)
    {
      CloseThisPopup(popupclass);
    }
    else if (errorel)
    {
      errorel.innerText = `Password for ${servername} was wrong`;
      errorel.style.display = '';

      if (pwel)
      {
        pwel.value = '';
        pwel.focus();
      }
    }
  }

  if (inputel)
  {
    OnEnter(inputel, submit);
  }

  AddHandler('.SendPasswordSubmit', 'click', submit);
}

// ====================================================================
// Dedupe by ip:port — the object is keyed by servername, but stale
// entries from prior renames (or any legacy data shape) can leave
// multiple keys pointing at the same physical server. Object keys
// already prevent same-name dupes; this guards against same-host dupes.
function RenderLastServers()
{
  let ls   = [];
  let seen = new Set();

  for (let key of Keys(state.lastusedservers))
  {
    let r  = state.lastusedservers[key];

    if (!r || !r.ip || !r.port)
    {
      continue;
    }

    let id = `${r.ip}:${r.port}`;

    if (seen.has(id))
    {
      continue;
    }
    seen.add(id);

    ls.push(`
    <div class="Server" data-action="peers.startsend">
      <div class="ServerName">${EncodeEntities(r.servername || key)}</div>
      <div>
        <span class="ServerIP">${EncodeEntities(String(r.ip))}</span>:<span class="ServerPort">${EncodeEntities(String(r.port))}</span>
      </div>
    </div>
    `);
  }

  E('.RecentServers').innerHTML = ls.join('\n');
}

// ====================================================================
export async function SendFilesToDevices()
{
  state.filestosend  = GetSelectedFilePaths();
  
  if (state.filestosend.length)
  {
    let ls  = [`
      <div class="FullScreen" style="background-image: linear-gradient(#006, #00a, #006);">
        <h2>Send Files</h2>
        <div class="ServerList Flex FlexWrap"></div>
        <h2>Recent Servers</h2>
        <div class="RecentServers Flex FlexWrap"></div>
        <div class="SendResults"></div>
        <div class="ButtonBar">
        <button type="button" class="Color4" data-action="peers.rescan">Rescan</button>
        <button type="button" class="Color4 DeepScanButton" data-action="peers.deepscan">Deep Scan</button>
        <button type="button" data-action="fullscreen.exit">${T('Back')}</button>
        </div>
      </div>      
    `];
    
    document.body.appendChild(
      HTMLToDOM(ls.join('\n'))
    );
    
    RenderLastServers();
    
    AddHandler(
      '.ServerList',
      'click',
      StartSend
    );    
    
    await ScanForDevices();
  }
}

// ====================================================================
// Delegated actions for the send / device-scan panels (see 00a_actions.js).
RegisterAction('peers.deepscan',  () => DeepScan());
RegisterAction('peers.rescan',    () => ScanForDevices());
RegisterAction('peers.startsend', (e) => StartSend(e));

// Login from inside a peer panel, then re-run whichever scan the open
// panel belongs to. Both panels render into `.ServerList`; only the
// Nearby Servers view carries `.NearbyDeepScanButton`, which is what
// tells them apart. `gPendingAction` is the existing replay hook — see
// DoLogin in 08_sort_view.js.
RegisterAction('peers.login', function()
{
  state.gPendingAction  = function()
  {
    if (E('.NearbyDeepScanButton'))
    {
      RescanNearbyServers();
    } else
    {
      ScanForDevices();
    }
  };

  Login();
});

// Restore "remembered" passwords for the Send Files flow so the password
// popup is skipped for previously-authorised peers. Run when this bundle
// loads: nothing before that reads `lastusedservers`.
HydrateLastUsedServers();
