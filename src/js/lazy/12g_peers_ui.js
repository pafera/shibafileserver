import { nearbyservers } from '../00_globals.js';
import { T } from '../00b_i18n.js';
import { E, IsEmpty, Q, StrCmp, TimeDiffString } from '../03_utils.js';
import { EncodeEntities, HTMLToDOM } from '../04_dom.js';
import { API } from '../05_api.js';
import { ErrorPopup, Parent } from '../06_popup.js';
import { BuildServerTaskRowHTML } from '../15_render.js';
import {
  ForgetServerPassword, PeerDiscoveryAllowed, PeerLoginPromptHTML,
  PromptServerPassword, SaveServerPassword, SendFilesWithUpdate,
  StartRsync,
} from './11_peers.js';
import { state } from '../state.js';

let _serverHistoryByHost;

// ====================================================================
// Peers — discovery, send, rsync tasks, and transfer history.
//
// The client half of the peer-to-peer feature: scanning the LAN,
// rendering each server's task panel, and replaying history entries.
//
// Note `RescanNearbyServers({deep: true})` escalates to a full /24
// sweep server-side; the button dims through the shared
// `.DeepScanButton.Disabled` rule so it matches the Send Files view.
// ====================================================================
// ====================================================================
// `opts.deep` flips to a full /24 sweep on the server side. The trigger
// button is dimmed via the shared `.DeepScanButton.Disabled` rule so it
// matches the Send Files view's visual feedback while a sweep is running.
export async function RescanNearbyServers(opts)
{
  opts          = opts || {};
  let deep      = !!opts.deep;
  let el        = E('.ServerList');
  let btn       = deep ? E('.NearbyDeepScanButton') : null;

  // A secured server discloses no peers to a caller who has not logged
  // in, so say that rather than firing the request and rendering its
  // empty answer as "No nearby devices found!". See PeerDiscoveryAllowed
  // in 11_peers.js.
  if (!PeerDiscoveryAllowed())
  {
    el.innerHTML  = PeerLoginPromptHTML();
    return;
  }

  if (btn)
  {
    btn.classList.add('Disabled');
  }

  el.innerText  = deep
    ? 'Deep scanning every IP on the local network… (~5s)'
    : 'Looking for other devices...';

  let jsondata  = await API(
    '/_fileapi/nearbyservers',
    deep ? { deep: true } : {},
    deep ? { timeout: 30 } : undefined
  );

  if (btn)
  {
    btn.classList.remove('Disabled');
  }

  if (jsondata && !IsEmpty(jsondata.servers))
  {
    let ls  = [];

    jsondata.servers.sort((a, b) => StrCmp(a.hostname, b.hostname, 1));

    for (let r of jsondata.servers)
    {
      let safehost  = EncodeEntities(r.hostname);
      let safeip    = EncodeEntities(String(r.ip));
      let safeport  = EncodeEntities(String(r.port));

      ls.push(`
        <div class="PeerCard" data-hostname="${safehost}">
          <div class="PeerCardHead">
            <a class="PeerOpen Color4" title="Open this server in a new tab"
               data-ip="${safeip}" data-port="${safeport}"
               data-action="peers.openbrowser">
              <div class="ServerName">${safehost}</div>
              <div class="PeerAddress">
                <span class="ServerIP">${safeip}</span>:<span class="ServerPort">${safeport}</span>
              </div>
            </a>
            <a class="PeerToggle Color5" title="Show auto-sync, recent, and frequent operations for this peer"
               data-host="${safehost}"
               data-action="peers.toggletasks">
              <span class="PeerToggleLabel">🔁 Tasks</span>
              <span class="PeerToggleCaret">▾</span>
            </a>
          </div>
          <div class="PeerCardBody" data-hostname="${safehost}" hidden></div>
        </div>
      `);

      nearbyservers[r.hostname] = {
        ip:     r.ip,
        port:   r.port,
        // The peer's own scheme, when its version response carried one.
        // Older peers answer plain http.
        scheme: r.scheme || 'http'
      };
    }

    el.innerHTML  = ls.join('\n');
  } else
  {
    el.innerHTML  = `
      <h3>No nearby devices found!</h3>
      <p>
        Please make sure that you're on the same network and
        that the Shiba File Server has been started on all devices!
      </p>
      <p>
        If multicast (mDNS) is blocked on this network, try
        <a class="Color4" data-action="peers.deeprescan">Deep Scan</a>
        to probe every IP on the local /24.
      </p>
    `;
  }
}

// ====================================================================
export async function ShowNearbyServers()
{
  document.body.appendChild(
    HTMLToDOM(
      `<div class="FullScreen">
        <h2>Nearby Servers</h2>
        <div class="ServerList"></div>
        <div class="ButtonBar">
          <button type="button" class="Color4" data-action="peers.rescanservers">Rescan</button>
          <button type="button" class="Color4 DeepScanButton NearbyDeepScanButton" data-action="peers.deeprescan">Deep Scan</button>
          <button type="button" data-action="fullscreen.exit">${T('Back')}</button>
        </div>
      </div>`
    )
  );

  await RescanNearbyServers();
}

// ====================================================================
// Toggles the per-peer Tasks panel below a peer card. First click
// fetches and renders; subsequent clicks collapse / re-expand the
// already-rendered content without refetching. RefreshPeerTasksPanel()
// is what re-fetches after a Run/Edit/Delete from inside the panel.
export async function TogglePeerTasks(servername, btn)
{
  let card = Parent(btn, '.PeerCard');
  if (!card) { return; }

  let body = card.querySelector('.PeerCardBody');
  if (!body) { return; }

  let willexpand    = !card.classList.contains('Expanded');
  card.classList.toggle('Expanded', willexpand);
  body.hidden       = !willexpand;

  let caret = btn.querySelector('.PeerToggleCaret');
  if (caret) { caret.textContent = willexpand ? '▴' : '▾'; }

  if (willexpand && !body.dataset.loaded)
  {
    await ShowServerTasks(servername);
    body.dataset.loaded = '1';
  }
}

// ====================================================================
// Re-fetches and re-renders any open peer-task panels. Called after
// auto-sync mutations (RunServerTask / DeleteServerTask / SaveServerTask)
// so changes show up in the Nearby Servers view as well as in the
// unified Tasks panel.
export async function RefreshOpenPeerTaskPanels()
{
  for (let body of Q('.PeerCardBody'))
  {
    if (body.dataset.loaded && body.dataset.hostname)
    {
      await ShowServerTasks(body.dataset.hostname);
    }
  }
}

// ====================================================================
// Renders the three-section tasks panel for a peer:
//   - Auto-sync (recurring tasks targeting this peer)
//   - Recent    (top 5 one-shot send/rsync history by last run time)
//   - Frequent  (top 5 one-shot send/rsync history by run count)
// All three sections share consistent ServerTaskRow markup so this
// view matches the unified Tasks panel.
async function ShowServerTasks(servername)
{
  let server  = nearbyservers[servername];

  if (!server)
  {
    ErrorPopup(`No server with the name ${EncodeEntities(servername)} was found.`);
    return;
  }

  let displayel   = 0;

  for (let r of Q('.PeerCardBody'))
  {
    if (r.dataset.hostname == servername)
    {
      displayel = r;
      break;
    }
  }

  if (!displayel)
  {
    ErrorPopup(`No panel for ${EncodeEntities(servername)} was found.`);
    return;
  }

  displayel.innerHTML = '<div class="PeerSectionEmpty Pad50 Center Color2">Loading…</div>';

  let returned  = await API(
    '/_fileapi/servertasks',
    {
      command:  'list'
    }
  );

  let servertasks   = [];
  let history       = [];
  let nameneedle    = (servername || '').toLowerCase();
  let safeserver    = EncodeEntities(servername);

  if (returned && !IsEmpty(returned.tasks))
  {
    for (let task of returned.tasks)
    {
      if ((task.hostname || '').toLowerCase() == nameneedle)
      {
        servertasks.push(task);
      }
    }
  }

  if (returned && Array.isArray(returned.history))
  {
    for (let entry of returned.history)
    {
      if ((entry.hostname || '').toLowerCase() == nameneedle)
      {
        history.push(entry);
      }
    }
  }

  // Stash filtered history in a per-host map so onclick handlers can
  // look up the entry by index without escaping arbitrary filepaths
  // through HTML attributes.
  _serverHistoryByHost = _serverHistoryByHost || {};
  _serverHistoryByHost[servername] = history;

  let recent = history
    .map((e, i) => ({ entry: e, index: i }))
    .sort((a, b) => (b.entry.lastruntime || 0) - (a.entry.lastruntime || 0))
    .slice(0, 5);

  let frequent = history
    .map((e, i) => ({ entry: e, index: i }))
    .sort((a, b) =>
    {
      let d = (b.entry.runcount || 0) - (a.entry.runcount || 0);
      return d !== 0 ? d : (b.entry.lastruntime || 0) - (a.entry.lastruntime || 0);
    })
    .slice(0, 5);

  let autoSyncSection = RenderPeerSection({
    title:    '🔁 Auto-sync',
    count:    servertasks.length,
    body:     servertasks.length
      ? servertasks.map(BuildServerTaskRowHTML).join('\n')
      : `<div class="PeerSectionEmpty">No auto-sync to this peer yet. Use <span class="Bold">Send to → Sync every…</span> to schedule one.</div>`
  });

  let recentSection = RenderPeerSection({
    title:    '🕘 Recent',
    count:    recent.length,
    body:     recent.length
      ? recent.map(row => BuildHistoryRowHTML(row, servername)).join('\n')
      : (history.length
          ? '' // suppressed when frequent will render the same rows
          : `<div class="PeerSectionEmpty">No one-shot operations yet. <span class="Bold">Send</span> or <span class="Bold">Rsync</span> to this peer to populate.</div>`)
  });

  let frequentSection = RenderPeerSection({
    title:    '⭐ Frequent',
    count:    frequent.length,
    body:     frequent.length
      ? frequent.map(row => BuildHistoryRowHTML(row, servername)).join('\n')
      : '' // empty hint already shown under Recent when there is no history at all
  });

  let allActivityFooter = history.length > Math.max(recent.length, frequent.length)
    ? `<div class="PeerSection">
        <button type="button" class="PeerShowAll Color3 LinkButton" data-server="${safeserver}" data-action="peers.togglehistory">
          ▾ Show all activity (${history.length})
        </button>
        <div class="AllHistoryContainer"></div>
       </div>`
    : '';

  // Hide the Frequent section when it would be visually identical to
  // Recent (≤5 history entries → both lists hold the same rows in the
  // same order).  This keeps short histories from looking padded.
  let suppressFrequent = history.length <= 5;

  let parts = [autoSyncSection];

  if (history.length || !servertasks.length)
  {
    parts.push(recentSection);
    if (!suppressFrequent)
    {
      parts.push(frequentSection);
    }
  }

  parts.push(allActivityFooter);

  displayel.innerHTML = parts.filter(Boolean).join('\n');
}

// ====================================================================
// Wraps a section header (title + count chip) and body in a
// .PeerSection card. body is already-rendered HTML.
function RenderPeerSection({ title, count, body })
{
  if (!body)
  {
    return '';
  }

  return `<div class="PeerSection">
    <div class="PeerSectionHeader">
      <span class="PeerSectionTitle">${title}</span>
      <span class="PeerSectionCount">${count}</span>
    </div>
    <div class="PeerSectionBody">${body}</div>
  </div>`;
}

// ====================================================================
// Renders one history entry as a ServerTaskRow card. `row` is
// `{entry, index}` where `index` points back into
// window._serverHistoryByHost[servername] so RunHistoryEntry can
// look the entry up without HTML-escaping filepaths into onclick.
function BuildHistoryRowHTML(row, servername)
{
  let e           = row.entry;
  let oplabel     = HistoryOperationLabel(e.operation);
  let pathcount   = (e.filepaths || []).length;
  let pathsbrief  = (e.filepaths || []).join(', ');
  let count       = e.runcount || 0;
  let last        = e.lastruntime
    ? TimeDiffString(parseInt(e.lastruntime))
    : '';
  let safeserver  = EncodeEntities(servername);
  let pathsuffix  = pathcount > 1
    ? ` <span class="Color2">(${pathcount} items)</span>`
    : '';

  return `
    <div class="ServerTaskRow Bordered Pad50 HistoryRow">
      <div class="Flex Width100P">
        <div class="Pad50 Width100P">
          <div class="Bold">${EncodeEntities(oplabel)}</div>
          <div class="ServerTaskTarget">${EncodeEntities(pathsbrief)}${pathsuffix}</div>
          <div class="HistoryMeta">×${count}${last ? ' · last ' + EncodeEntities(last) : ''}</div>
        </div>
      </div>
      <div class="ButtonBar">
        <button type="button" class="Color3" data-server="${safeserver}" data-index="${row.index}" data-action="peers.runhistory">▶ Run again</button>
      </div>
    </div>
  `;
}

// ====================================================================
// Expands the peer panel's full history list (sorted most-recent
// first). Toggles on repeat clicks.
export function ToggleAllHistoryEntries(servername, btn)
{
  let container = btn.parentElement.querySelector('.AllHistoryContainer');

  if (!container) { return; }

  if (container.innerHTML)
  {
    container.innerHTML = '';
    btn.textContent     = btn.textContent.replace('▴ Hide', '▾ Show');
    return;
  }

  let history = (_serverHistoryByHost || {})[servername] || [];
  let rows    = history
    .map((e, i) => ({ entry: e, index: i }))
    .sort((a, b) => (b.entry.lastruntime || 0) - (a.entry.lastruntime || 0));

  container.innerHTML = rows.map(row => BuildHistoryRowHTML(row, servername)).join('\n');
  btn.textContent     = btn.textContent.replace('▾ Show', '▴ Hide');
}

// ====================================================================
function HistoryOperationLabel(op)
{
  switch (op)
  {
    case 'send':              return '📤 Send';
    case 'rsync-to':          return '⇒ Rsync to';
    case 'rsync-to-delete':   return '⇒ Rsync to (with delete)';
    case 'rsync-source-only': return '⇒ Rsync source only';
    case 'rsync-source-only-delete': return '⇒ Rsync source only (with delete)';
    case 'rsync-from':        return '⇐ Rsync from';
    case 'rsync-from-delete': return '⇐ Rsync from (with delete)';
    default:                  return op || '(unknown)';
  }
}

// ====================================================================
// Re-runs a previously-recorded one-time send/rsync batch. The peer
// must currently be visible in `nearbyservers` (its IP may have
// changed since the original run, so we always re-resolve). Password
// is taken from `lastusedservers`; if missing we prompt for it the
// same way the initial Send flow does.
export async function RunHistoryEntry(servername, index)
{
  let bucket = (_serverHistoryByHost || {})[servername];
  let entry  = bucket && bucket[index];

  if (!entry)
  {
    ErrorPopup('History entry no longer available — try opening the panel again.');
    return;
  }

  let server = nearbyservers[servername];

  if (!server || !server.ip || !server.port)
  {
    ErrorPopup(`Server ${EncodeEntities(servername)} is not currently reachable. Run Rescan and try again.`);
    return;
  }

  let password = state.lastusedservers[servername] ? state.lastusedservers[servername].password : '';

  async function dispatch(pw)
  {
    let files       = entry.filepaths || [];
    let thisserver  = window.location.hostname;

    switch (entry.operation)
    {
      case 'send':
        OpenSendResultsPanel(servername);
        await SendFilesWithUpdate(servername, server.ip, server.port, pw, files);
        break;
      case 'rsync-to':
        await StartRsync(thisserver, servername, pw, files, 0, 0, 0, server.ip, server.port, 'rsync-to', servername);
        break;
      case 'rsync-to-delete':
        await StartRsync(thisserver, servername, pw, files, 1, 0, 0, server.ip, server.port, 'rsync-to-delete', servername);
        break;
      case 'rsync-source-only':
        await StartRsync(thisserver, servername, pw, files, 0, 0, 1, server.ip, server.port, 'rsync-source-only', servername);
        break;
      case 'rsync-source-only-delete':
        await StartRsync(thisserver, servername, pw, files, 1, 0, 1, server.ip, server.port, 'rsync-source-only-delete', servername);
        break;
      case 'rsync-from':
        await StartRsync(servername, thisserver, pw, files, 0, 0, 0, window.location.hostname, window.location.port, 'rsync-from', servername);
        break;
      case 'rsync-from-delete':
        await StartRsync(servername, thisserver, pw, files, 1, 0, 0, window.location.hostname, window.location.port, 'rsync-from-delete', servername);
        break;
      default:
        ErrorPopup(`Unknown operation: ${EncodeEntities(entry.operation)}`);
    }
  }

  if (password)
  {
    await dispatch(password);
    return;
  }

  PromptServerPassword(
    servername,
    async function(enteredpassword, remember)
    {
      // Verify against the peer before we kick off the (potentially
      // long-running) rsync. Mirrors the StartSend login pre-check.
      let response = await API(
        `//${server.ip}:${server.port}/_fileapi/login`,
        { password: enteredpassword }
      );

      if (response && response.success)
      {
        state.lastusedservers[servername] = {
          servername: servername,
          ip:         server.ip,
          port:       server.port,
          password:   enteredpassword
        };

        if (remember)
        {
          SaveServerPassword(servername, server.ip, server.port, enteredpassword);
        }

        await dispatch(enteredpassword);
        return true;
      }

      ForgetServerPassword(servername);
      return false;
    }
  );
}

// ====================================================================
// Used by RunHistoryEntry for 'send' replay — SendFilesWithUpdate
// writes its progress into a `.SendResults` element that only exists
// inside the SendFilesToDevices full-screen panel. When replaying from
// the nearby-server Tasks panel that element doesn't exist yet, so we
// open a minimal full-screen results view first.
function OpenSendResultsPanel(servername)
{
  document.body.appendChild(
    HTMLToDOM(`
      <div class="FullScreen" style="background-image: linear-gradient(#006, #00a, #006);">
        <h2>Sending to ${EncodeEntities(servername)}</h2>
        <pre class="SendResults Pad50"></pre>
        <div class="ButtonBar">
          <button type="button" data-action="fullscreen.exit">${T('Close')}</button>
        </div>
      </div>
    `)
  );
}
