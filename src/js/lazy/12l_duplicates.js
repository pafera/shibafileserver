import { nearbyservers } from '../00_globals.js';
import { RegisterActions } from '../00a_actions.js';
import { T } from '../00b_i18n.js';
import { E, HumanBytes, Keys } from '../03_utils.js';
import { EncodeEntities, HTMLToDOM } from '../04_dom.js';
import { BatchBackground, StreamAPI } from '../05_api.js';
import { CloseModal, CloseThisPopup, OpenModal, Parent } from '../06_popup.js';
import { Toast } from '../07_search.js';
import { RequireAuth } from '../08_sort_view.js';
import { OpenStreamingTask } from '../11_streamtask.js';
import { ProgressPanel } from '../11a_progress.js';
import { OfferBatchRetry } from '../16_panes.js';
import { PromptServerPassword, SaveServerPassword, ScanForDevices } from './11_peers.js';
import { state } from '../state.js';

// ====================================================================
// Duplicate finder — the sequel to Disk Usage.
//
// Disk Usage tells you where the space went; this tells you which of it
// you can get back for free. A READ operation: the scan never deletes,
// and removing what it finds goes through the ordinary delete endpoint
// with the ordinary confirmation, because "find duplicates and clean
// them up" as one unattended button is how people lose the only copy of
// something.
//
// `gDuplicatesSelected` is a Set for the same reason `gSelection` is:
// groups arrive progressively and the list repaints, so a DOM-backed
// selection would silently lose whatever had scrolled away.
// ====================================================================

// Folder the current scan covers.
let gDuplicatesPath       = '/';

// Root-relative paths currently ticked. Held in a Set rather than read
// out of the DOM for the same reason gSelection is: groups arrive
// progressively and the list repaints, so a DOM-backed selection would
// silently lose whatever had scrolled or been re-rendered.
let gDuplicatesSelected   = new Set();

// Abort handle for the in-flight scan. Hashing a tree is genuinely
// expensive, so closing the overlay has to stop it — the walk notices
// when the response channel closes.
let gDuplicatesController = null;

// How many groups RenderDuplicatesInto actually paints. This is a
// whole-tree operation with no cap of its own — unlike the main
// listing's 400-entry virtualization threshold — so a duplicate scan
// over a large photo library could inject tens of thousands of rows
// into one innerHTML assignment. Raised by the "show more" control;
// reset per scan.
let gDuplicatesRenderCap  = 200;
const DUPLICATES_RENDER_STEP = 200;

// The groups/total currently on screen, so the "show more" action (a
// delegated data-action, with no closure over FindDuplicates' locals)
// can re-render after raising the cap.
let gDuplicatesGroups      = [];
let gDuplicatesReclaimable = 0;

// The peer the current scan compares against — {servername, ip, port,
// scheme, password} — or null for an ordinary one-tree scan. Kept so a
// rescan after trashing asks the same peer again.
let gDuplicatesPeer        = null;

// ====================================================================
async function FindDuplicates(path, peer)
{
  if (path === undefined || path === null)
  {
    path = state.currentpath;
  }

  CloseDuplicates();

  gDuplicatesPeer     = peer || null;
  gDuplicatesPath     = path;
  gDuplicatesSelected = new Set();
  gDuplicatesRenderCap = 200;

  let overlay = HTMLToDOM(
    `<div class="DuplicatesScreen">
      <div class="DuplicatesHeader">
        <span class="DuplicatesPath"></span>
        <span class="DuplicatesTotal">⏳ Scanning…</span>
        <a data-action="duplicates.choosepeer">🖧 ${T('Compare with nearby server…')}</a>
        <a class="DuplicatesExit" title="Exit (Esc)">🔚</a>
      </div>
      <div class="DuplicatesToolbar" hidden>
        <span class="DuplicatesSelCount">0 selected</span>
        <a class="DuplicatesKeepFirst" title="${peer
          ? T('Tick every local copy: each group also exists on the other server')
          : T('Tick every copy except the first in each group')}">
          ✅ ${peer ? T('Select every local copy') : T('Select all but the first')}
        </a>
        <a class="DuplicatesTrash">🗑️ Move selected to Trash</a>
      </div>
      <div class="DuplicatesProgress"></div>
      <div class="DuplicatesBody">
        <div class="DuplicatesSpinner">⏳ Comparing files…</div>
      </div>
    </div>`
  ).firstElementChild;

  document.body.appendChild(overlay);

  // Registering on the modal stack is what makes Escape close this and
  // keeps the slideshow keybindings (gated on ".FullScreen") from firing
  // underneath it.
  OpenModal(overlay, null);

  overlay.querySelector('.DuplicatesExit').onclick     = function() { CloseDuplicates(); };
  overlay.querySelector('.DuplicatesKeepFirst').onclick = function() { DuplicatesSelectAllButFirst(overlay); };
  overlay.querySelector('.DuplicatesTrash').onclick    = function() { DuplicatesTrash(); };
  overlay.querySelector('.DuplicatesPath').innerText   = peer
    ? path + '  ⇄  ' + peer.servername
    : path;

  gDuplicatesController = new AbortController();
  let mycontroller      = gDuplicatesController;

  let groups      = [];
  let reclaimable = 0;
  let painted     = 0;
  let lastpaint   = 0;

  gDuplicatesGroups = groups;

  function Repaint(force)
  {
    let now = Date.now();

    if (!force && (groups.length === painted || now - lastpaint < 300))
    {
      return;
    }

    painted   = groups.length;
    lastpaint = now;

    gDuplicatesReclaimable = reclaimable;
    RenderDuplicatesInto(overlay, groups, reclaimable);
  }

  let lasterror = '';

  // A peer comparison asks the other server for a hash summary of its
  // whole tree; rows then carry `remote` beside the local `files`.
  let url  = peer ? '/_fileapi/peerduplicates' : '/_fileapi/duplicates';
  let body = peer
    ? {
        path:            path,
        remotepath:      '/',
        ip:              peer.ip,
        port:            String(peer.port),
        scheme:          peer.scheme || '',
        password:        peer.password,
        showhiddenfiles: state.showhiddenfiles ? 1 : 0,
      }
    : { path: path, stream: 1, showhiddenfiles: state.showhiddenfiles ? 1 : 0 };

  let progress = ProgressPanel();

  overlay.querySelector('.DuplicatesProgress').appendChild(progress.el);

  let exitcode = await StreamAPI(
    url,
    body,
    {
      onError: function(text)
      {
        lasterror = text;
      },

      onInfo: function(text)
      {
        let spinner = overlay.querySelector('.DuplicatesSpinner');

        if (spinner)
        {
          spinner.innerText = '⏳ ' + text;
        }
      },

      onProgress: progress.update,

      onResults: function(rows)
      {
        for (let row of rows)
        {
          groups.push(row);
        }

        Repaint(false);
      },

      onSummary: function(fields)
      {
        reclaimable = fields.reclaimable || 0;

        if (fields.truncated)
        {
          Toast(
            'Scan stopped early — showing the first ' + groups.length + ' groups',
            6000,
            'error'
          );
        }
      },
    },
    mycontroller.signal
  );

  // A scan the user closed is not a scan that failed.
  if (gDuplicatesController !== mycontroller || mycontroller.signal.aborted)
  {
    return;
  }

  progress.hide();
  Repaint(true);

  if (exitcode !== 0 && exitcode !== -2)
  {
    Toast(lasterror || 'Duplicate scan failed', 5000, 'error');

    let bodyel = overlay.querySelector('.DuplicatesBody');

    if (bodyel && lasterror && !groups.length)
    {
      bodyel.innerHTML = `<div class="DuplicatesSpinner">⚠️ ${EncodeEntities(lasterror)}</div>`;
    }
    return;
  }

  if (!groups.length)
  {
    let bodyel = overlay.querySelector('.DuplicatesBody');

    if (bodyel)
    {
      bodyel.innerHTML = '<div class="DuplicatesSpinner">✅ ' + EncodeEntities(peer
        ? T('No file here also exists on') + ' ' + peer.servername
        : T('No duplicates found')) + '</div>';
    }

    overlay.querySelector('.DuplicatesTotal').innerText = '';
  }
}

// ====================================================================
function CloseDuplicates()
{
  if (gDuplicatesController)
  {
    gDuplicatesController.abort();
    gDuplicatesController = null;
  }

  let overlay = E('.DuplicatesScreen');

  if (overlay)
  {
    CloseModal(overlay);

    if (overlay.parentNode)
    {
      overlay.parentNode.removeChild(overlay);
    }
  }
}

// ====================================================================
// Paints the group list.
//
// The FIRST file in each group is styled as the keeper and its checkbox
// starts unticked, so the obvious action ("select all but the first")
// leaves exactly one copy of everything. Nothing enforces that — a user
// may untick the first and tick the rest — but the default arrangement
// should be the safe one.
function RenderDuplicatesInto(overlay, groups, reclaimable)
{
  let body = overlay.querySelector('.DuplicatesBody');

  if (!body)
  {
    return;
  }

  let ls        = [];
  let rendercount = Math.min(groups.length, gDuplicatesRenderCap);

  for (let g = 0; g < rendercount; g++)
  {
    let group  = groups[g];
    let files  = group.files || [];
    // Peer mode: the kept copy is the one on the other server, so every
    // local copy is deletable and the remote ones get no checkbox —
    // deletion never reaches the peer.
    let remote = Array.isArray(group.remote) ? group.remote : null;
    let peername = gDuplicatesPeer ? gDuplicatesPeer.servername : '';
    let saving = remote ? files.length : files.length - 1;

    ls.push(`<div class="DuplicateGroup"${remote ? ' data-remote="1"' : ''}>
      <div class="DuplicateGroupHeader">
        ${remote
          ? `${files.length} ${T('here')} · ${remote.length} ${T('on')} ${EncodeEntities(peername)}`
          : `${files.length} copies`}
        · ${HumanBytes(group.size)} each ·
        <span class="DuplicateGroupSaving">${HumanBytes(group.size * saving)} recoverable</span>
      </div>`);

    for (let i = 0; i < files.length; i++)
    {
      let path   = files[i];
      let keeper = !remote && i === 0;

      ls.push(`<label class="DuplicateRow${keeper ? ' DuplicateKeeper' : ''}">
        <input type="checkbox" class="DuplicateCheck" data-path="${EncodeEntities(path)}"
          ${gDuplicatesSelected.has(path) ? 'checked' : ''}>
        <span class="DuplicatePath">${EncodeEntities(path)}</span>
        ${keeper ? '<span class="DuplicateKeepTag">keep</span>' : ''}
      </label>`);
    }

    for (let path of (remote || []))
    {
      ls.push(`<div class="DuplicateRow DuplicateKeeper DuplicateRemote">
        <span class="DuplicatePath">${EncodeEntities(String(path))}</span>
        <span class="DuplicateKeepTag">${T('on')} ${EncodeEntities(peername)}</span>
      </div>`);
    }

    ls.push('</div>');
  }

  if (groups.length > rendercount)
  {
    ls.push(`<div class="DuplicatesShowMore">
      <a class="DuplicatesShowMoreBtn" data-action="duplicates.showmore">
        ${T('Show')} ${Math.min(DUPLICATES_RENDER_STEP, groups.length - rendercount)} ${T('more')}
        (${groups.length - rendercount} ${T('remaining')})
      </a>
    </div>`);
  }

  body.innerHTML = ls.join('\n');

  for (let box of body.querySelectorAll('.DuplicateCheck'))
  {
    box.addEventListener('change', function()
    {
      if (this.checked)
      {
        gDuplicatesSelected.add(this.dataset.path);
      }
      else
      {
        gDuplicatesSelected.delete(this.dataset.path);
      }

      DuplicatesSyncSelection(overlay);
    });
  }

  overlay.querySelector('.DuplicatesTotal').innerText =
    groups.length + ' groups · ' + HumanBytes(reclaimable) + ' recoverable';

  DuplicatesSyncSelection(overlay);
}

// ====================================================================
function DuplicatesSyncSelection(overlay)
{
  let toolbar = overlay.querySelector('.DuplicatesToolbar');
  let count   = gDuplicatesSelected.size;

  overlay.querySelector('.DuplicatesSelCount').innerText = count + ' selected';

  if (toolbar)
  {
    toolbar.hidden = false;
  }
}

// ====================================================================
// Ticks every copy except the first in each group.
//
// Reads the rendered rows rather than the model because "first in its
// group" is a property of the layout, and the layout is the only place
// grouping is represented on the client.
function DuplicatesSelectAllButFirst(overlay)
{
  // This reads the RENDERED rows (see the comment above), so a "show
  // more" cap in effect would silently apply the tick to only the
  // groups currently on screen while the button's own label says
  // "every group but the first". Render everything first.
  if (gDuplicatesGroups.length > gDuplicatesRenderCap)
  {
    gDuplicatesRenderCap = gDuplicatesGroups.length;
    RenderDuplicatesInto(overlay, gDuplicatesGroups, gDuplicatesReclaimable);
  }

  for (let group of overlay.querySelectorAll('.DuplicateGroup'))
  {
    let boxes  = group.querySelectorAll('.DuplicateCheck');
    // A peer group keeps its copy on the other server: tick them all.
    let first  = group.dataset.remote ? 0 : 1;

    for (let i = 0; i < boxes.length; i++)
    {
      boxes[i].checked = (i >= first);

      if (i >= first)
      {
        gDuplicatesSelected.add(boxes[i].dataset.path);
      }
      else
      {
        gDuplicatesSelected.delete(boxes[i].dataset.path);
      }
    }
  }

  DuplicatesSyncSelection(overlay);
}

// ====================================================================
// Moves the ticked copies to the trash.
//
// Soft delete, never permanent: the whole feature rests on a hash
// comparison the user has not personally verified, so the recoverable
// option is the only defensible default here.
async function DuplicatesTrash(files)
{
  if (!files)
  {
    files = Array.from(gDuplicatesSelected);
  }

  if (!files.length)
  {
    Toast('Nothing selected', 3000, 'error');
    return;
  }

  if (!state.canwrite)
  {
    RequireAuth(function() { DuplicatesTrash(); });
    return;
  }

  let task = OpenStreamingTask(
    `Moving ${files.length} duplicate(s) to trash`,
    '#3d0000',
    {}
  );

  let anyerror = false;

  let exitcode = await StreamAPI(
    '/_fileapi/delete',
    { files: files, background: BatchBackground(files.length) },
    {
      onJob:    function(id) { task.jobid = id; },
      onInfo:  function(t) { task.info(t); },
      onProgress: function(v) { task.progress(v); },
      onError: function(t) { anyerror = true; task.error(t); },
    },
    task.signal
  );

  if (exitcode === -2 || task.signal.aborted)
  {
    task.finish(false, '⛔ Cancelled');
    return;
  }

  if (exitcode === 0 && !anyerror)
  {
    task.finish(true, '✅ Moved to trash');
    // Rescan rather than patching the list: the groups that just lost a
    // member may no longer be duplicates at all, and showing a stale
    // "3 copies" beside two files is how a second pass deletes the last
    // one.
    await FindDuplicates(gDuplicatesPath, gDuplicatesPeer);
  }
  else
  {
    OfferBatchRetry(task, DuplicatesTrash);
    task.finish(false, '⚠️ Finished with errors');
  }
}

// ====================================================================
// "Compare with nearby server…": swaps the overlay's body for the same
// peer list Send Files uses (ScanForDevices renders into .ServerList),
// plus the remembered servers. Picking one runs a peer scan.
function DuplicatesChoosePeer(overlay)
{
  if (gDuplicatesController)
  {
    gDuplicatesController.abort();
    gDuplicatesController = null;
  }

  let body = overlay.querySelector('.DuplicatesBody');

  if (!body)
  {
    return;
  }

  let recent = [];
  let seen   = new Set();

  for (let key of Keys(state.lastusedservers))
  {
    let r = state.lastusedservers[key];

    if (!r || !r.ip || !r.port || seen.has(r.ip + ':' + r.port))
    {
      continue;
    }

    seen.add(r.ip + ':' + r.port);

    recent.push(`<div class="Server" data-action="duplicates.pickpeer">
      <div class="ServerName">${EncodeEntities(r.servername || key)}</div>
      <div>
        <span class="ServerIP">${EncodeEntities(String(r.ip))}</span>:<span class="ServerPort">${EncodeEntities(String(r.port))}</span>
      </div>
    </div>`);
  }

  body.innerHTML = `
    <div class="DuplicatesSpinner">
      ${T('Find files in')} <b>${EncodeEntities(gDuplicatesPath)}</b>
      ${T('that already exist on another server. Only copies on this server can be deleted.')}
    </div>
    <div class="ServerList Flex FlexWrap"></div>
    ${recent.length ? `<h3>${T('Recent Servers')}</h3><div class="Flex FlexWrap">${recent.join('')}</div>` : ''}
    <div class="ButtonBar">
      <button type="button" class="Color4" data-action="peers.rescan">${T('Rescan')}</button>
      <button type="button" class="Color4 DeepScanButton" data-action="peers.deepscan">${T('Deep Scan')}</button>
      <button type="button" data-action="duplicates.local">${T('Back')}</button>
    </div>`;

  // RenderServers emits bare .Server rows; delegate their clicks.
  body.querySelector('.ServerList').addEventListener('click', function(e)
  {
    let server = e.target.closest('.Server');

    if (server)
    {
      DuplicatesPickPeer(server);
    }
  });

  ScanForDevices();
}

// ====================================================================
// Reads the picked row the way StartSend does, then asks for the peer's
// password unless one is remembered.
function DuplicatesPickPeer(server)
{
  let servername = server.querySelector('.ServerName').innerText;
  let ip         = server.querySelector('.ServerIP').innerText;
  let port       = server.querySelector('.ServerPort').innerText;
  let known      = nearbyservers[servername] || state.lastusedservers[servername] || {};
  let peer       = { servername: servername, ip: ip, port: port, scheme: known.scheme || '' };
  let saved      = state.lastusedservers[servername] ? state.lastusedservers[servername].password : '';

  if (saved)
  {
    peer.password = saved;
    FindDuplicates(gDuplicatesPath, peer);
    return;
  }

  PromptServerPassword(servername, async function(password, remember)
  {
    if (remember)
    {
      SaveServerPassword(servername, ip, port, password);
    }

    peer.password = password;
    FindDuplicates(gDuplicatesPath, peer);
    return true;
  });
}

RegisterActions({
  'duplicates.find': function(e, el) { FindDuplicates(); CloseThisPopup(el); },
  'duplicates.choosepeer': function(e, el)
  {
    let overlay = Parent(el, '.DuplicatesScreen');
    if (overlay)
    {
      DuplicatesChoosePeer(overlay);
    }
  },
  'duplicates.pickpeer': function(e, el) { DuplicatesPickPeer(el); },
  'duplicates.local': function() { FindDuplicates(gDuplicatesPath); },
  'duplicates.showmore': function(e, el)
  {
    gDuplicatesRenderCap += DUPLICATES_RENDER_STEP;
    let overlay = Parent(el, '.DuplicatesScreen');
    if (overlay)
    {
      RenderDuplicatesInto(overlay, gDuplicatesGroups, gDuplicatesReclaimable);
    }
  },
});
