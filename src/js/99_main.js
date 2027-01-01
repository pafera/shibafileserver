import { gModalStack, StripURLBase } from './00_globals.js';
import { BindActionDispatcher, RegisterAction } from './00a_actions.js';
import { EditSettings } from './00c_lazy.js';
import { T } from './00b_i18n.js';
import { ApplyPaneStateToURL, LoadUIState, ReadPaneStateFromURL } from './01_state.js';
import { ApplyTheme, OSThemeId } from './02_theme.js';
import { Debounce, E, IsNum, IsString, Q } from './03_utils.js';
import { AddHandler, EncodeEntities } from './04_dom.js';
import { API, ClearETagCache } from './05_api.js';
import { CloseThisPopup, CloseTopModal, ExitFullScreen, Popup } from './06_popup.js';
import { Toast } from './07_search.js';
import { ChangeFontSize } from './08_sort_view.js';
import { ViewerHandlePopState } from './09_slideshow.js';
import {
  DismissBackgroundTask, RefreshTasksPanelIfOpen, UpdateTasksToolbarBadge,
} from './11_streamtask.js';
import { FetchDetachedJobs } from './12m_jobs.js';
import { CollectSharedFiles, RegisterServiceWorker } from './12q_pwa.js';
import {
  CheckInterruptedUploads, OnHotkey, ProcessUploadFiles, UploadFile,
} from './13_hotkeys_upload.js';
import { WireFileRowDragAndDrop, WireUploadDragAndDrop } from './14_drag_menus.js';
import { FitSidebarTools, WireSidebar } from './14b_sidebar.js';
import { WireFilePanel } from './14d_filepanel.js';
import {
  ApplyToolbarOverflow, IsNarrowScreen, RefreshTrashCount,
  RenderActionToolbar, RenderSelectionBottomBar,
} from './15_render.js';
import {
  DisableDualPane, EnableDualPane, LoadActivePane, LoadInactivePane,
  LoadInitialListing, RenderUploadForm, SwapPanes,
} from './16_panes.js';
import { ViewModeById, WatchViewRowHeight } from './16a_viewmodes.js';
import { InitFolderWatch } from './17a_livewatch.js';
import { state } from './state.js';


// ********************************************************************
// ====================================================================
// Global error handlers: surface uncaught exceptions and unhandled
// promise rejections as Toast messages so the user knows something
// went wrong, even when the developer console is closed.
window.onerror = function(msg, url, line, col, err) {
  console.error('Uncaught error:', msg, 'at', url, ':', line, ':', col, err);
  // Suppress noise from browser extensions and ResizeObserver loops
  if (msg && typeof msg === 'string' && !msg.includes('ResizeObserver')) {
    Toast('Script error — see console for details', 8000, 'error');
  }
  return true; // prevent default browser console message
};

window.addEventListener('unhandledrejection', function(e) {
  console.error('Unhandled rejection:', e.reason);
  // AbortError is intentional (cancelled requests); no toast needed
  if (e.reason && e.reason.name === 'AbortError') {
    e.preventDefault();
    return;
  }
  Toast('Request failed — see console for details', 8000, 'error');
});

// ====================================================================
// The parts of the page that must exist before anything renders: the
// delegated action dispatcher, the screen-reader announcement region,
// the first-visit hint and the saved theme.
function InitPageChrome()
{
  // Bind the delegated action dispatcher before anything renders, so
  // markup using data-action works from the first paint. See
  // 19_actions.js for why inline onclick= is being retired.
  BindActionDispatcher();

  // Create a hidden aria-live region for screen reader announcements
  if (!document.getElementById('AriaLive'))
  {
    let el = document.createElement('div');
    el.id = 'AriaLive';
    el.setAttribute('aria-live', 'polite');
    el.setAttribute('aria-atomic', 'true');
    el.className = 'sr-only';
    document.body.appendChild(el);
  }

  // First visit hint: "Press h for keyboard shortcuts"
  if (!window.localStorage.getItem('shiba.ui.hotkeyHintShown'))
  {
    setTimeout(function() {
      // Not while a dialog is open; retried on the next visit.
      if (gModalStack.length) { return; }

      window.localStorage.setItem('shiba.ui.hotkeyHintShown', '1');
      Toast(T('Press `h` for keyboard shortcuts'), 4000, 'info');
    }, 1000);
  }

  // Fill the Recycle bin chip once the first listing is up.
  setTimeout(RefreshTrashCount, 800);

  // Re-apply the saved theme. The inline pre-paint script in <head>
  // already set data-theme before the body rendered (so there is no
  // flash); this call exists so a freshly-cleared localStorage falls
  // back to the documented default and the picker's "active" ring is
  // accurate on first visit.
  ApplyTheme(LoadUIState('theme', null) || OSThemeId(), false);

  WatchViewRowHeight();

  // No chosen theme: keep following the OS light/dark setting.
  if (window.matchMedia && LoadUIState('theme', null) === null)
  {
    let mq = window.matchMedia('(prefers-color-scheme: dark)');
    let follow = function()
    {
      if (LoadUIState('theme', null) === null) { ApplyTheme(OSThemeId(), false); }
    };

    if (mq.addEventListener) { mq.addEventListener('change', follow); }
  }
}

// ====================================================================
// Restores the preferences kept in localStorage (feature F2).
//
// localStorage is the ONLY home for these. They used to be mirrored
// into the session as well, but `CookieSessionStore` serializes the
// whole session into the cookie and that cookie is retransmitted on
// every request — including each of the hundreds of thumbnail fetches
// in a gallery — with a silent drop (looking like a random logout)
// once it crosses the ~4 KB browser limit. None of these is an
// authorization input, so none belongs there. The values bootstrapped
// by the server are now plain defaults.
function RestorePersistedUIState()
{
  // Restore persisted UI state (feature F2).
  //
  // localStorage is now the ONLY home for these preferences. They used
  // to be mirrored into the session as well, but `CookieSessionStore`
  // serializes the whole session into the cookie and that cookie is
  // retransmitted on every request — including each of the hundreds of
  // thumbnail fetches in a gallery — with a silent drop (looking like a
  // random logout) once it crosses the ~4 KB browser limit. None of
  // these is an authorization input, so none belongs there. The values
  // bootstrapped by the server are now plain defaults.
  let savedsort       = LoadUIState('sortOrder', state.currentsort);
  if (IsString(savedsort) && savedsort.length)
  {
    state.currentsort = savedsort;
  }

  let savedfontzoom   = LoadUIState('fontZoom', state.currentfontsize);
  if (IsNum(savedfontzoom) && savedfontzoom >= 0.2 && savedfontzoom <= 5)
  {
    state.currentfontsize = savedfontzoom;
  }

  // Validated against the mode table rather than trusted: a value left
  // by a newer build, or edited by hand, would otherwise select a
  // renderer that no longer exists and paint an empty pane with no
  // visible cause.
  // With no saved choice a phone starts in compact rows, not cards.
  let savedview       = LoadUIState('viewMode', (state.filedisplaymode === 'list' && !state.gDualPane && IsNarrowScreen()) ? 'ledger' : state.filedisplaymode);
  if (IsString(savedview) && ViewModeById(savedview))
  {
    state.filedisplaymode = savedview;

    if (savedview !== 'icon')
    {
      state.gLastListMode = savedview;
    }
  }

  let savedhidden     = LoadUIState('showHiddenFiles', !!state.showhiddenfiles);
  state.showhiddenfiles     = savedhidden ? 1 : 0;

  state.oneclickdownload    = LoadUIState('oneClickDownload', !!state.oneclickdownload) ? 1 : 0;
  state.oneclickopen        = LoadUIState('oneClickOpen', !!state.oneclickopen) ? 1 : 0;

  // Recently-used move/copy destinations, previously carried in the
  // session cookie as up to eleven full paths.
  let savedfolders    = LoadUIState('lastUsedFolders', []);
  if (Array.isArray(savedfolders))
  {
    state.lastusedfolders = savedfolders;
  }
}

// ====================================================================
// Binds the listeners that belong to the page rather than to any one
// control: the global ESC, the row-level drag and drop, the toolbar
// overflow recalculation, and the rest.
//
// These are bound once and never rebound, which is why they can be
// lifted wholesale out of `OnPageLoad` — nothing here depends on the
// state restored above it or feeds the listing below it.
export function WireGlobalHandlers()
{
  // Global ESC handler: close the topmost open dialog/modal so the
  // user always has a way back to the previous screen. Popups
  // (registered with the modal stack) take priority; otherwise we
  // dismiss the topmost .FullScreen overlay (slideshow, rename,
  // choose-folder, server tasks, etc.). Lives outside OnHotkey so it
  // also fires when an <input>/<textarea> inside the overlay has focus.
  AddHandler(
    document,
    'keydown',
    function(e)
    {
      if (e.key !== 'Escape')
      {
        return;
      }

      if (gModalStack.length > 0)
      {
        e.preventDefault();
        CloseTopModal();
        return;
      }

      let fs = E('.FullScreen.StreamingTask');

      if (fs && fs.streamTask)
      {
        e.preventDefault();
        DismissBackgroundTask(fs.streamTask.id, fs.streamTask.refreshOnClose);

        // Safety fallback: if DismissBackgroundTask didn't remove the wrapper
        // (e.g., the task was already spliced from gBackgroundTasks by other
        // code), force-remove it so the overlay doesn't stay visible.
        if (E('.FullScreen.StreamingTask'))
        {
          E('.FullScreen.StreamingTask').remove();
        }
      }
      else if (E('.FullScreen'))
      {
        e.preventDefault();

        // The editor's own overlay must go through its dirty-check
        // close (window.EditFileClose), not the unconditional
        // ExitFullScreen — else Escape silently discards unsaved
        // edits. Topmost is the LAST .FullScreen in document order
        // (see ExitFullScreen's own comment). stopImmediatePropagation
        // suppresses 15_editfile.js's own document-level Escape
        // listener so the close does not run twice.
        let all  = Q('.FullScreen');
        let top  = all.length ? all[all.length - 1] : null;

        if (top && top.querySelector('#EditFileTextarea') && typeof state.EditFileClose === 'function')
        {
          e.stopImmediatePropagation();
          state.EditFileClose(top);
        } else
        {
          ExitFullScreen();
        }
      }
    }
  );

  AddHandler(
    document,
    'keydown',
    OnHotkey
  );

  AddHandler(
    '.filetoupload',
    'change',
    function()
    {
      UploadFile();
    }
  );

  // Folder upload via webkitdirectory + drag-and-drop wiring.
  AddHandler(
    '.filetouploadfolder',
    'change',
    function()
    {
      let el     = E('.filetouploadfolder');
      let files  = el ? Array.from(el.files || []) : [];
      if (!files.length)
      {
        return;
      }
      ProcessUploadFiles(files, {});
      try { el.value = ''; } catch(_) {}
    }
  );

  WireUploadDragAndDrop();
  WireFileRowDragAndDrop();

  AddHandler(
    window,
    'mousemove touchmove', 
    function(e)
    {
      state.pointerx = e.changedTouches ? e.changedTouches[0].pageX : e.pageX;
      state.pointery = e.changedTouches ? e.changedTouches[0].pageY : e.pageY;
    }
  );

  ChangeFontSize(0);
  RenderActionToolbar();
  WireSidebar();
  WireFilePanel();
  RenderSelectionBottomBar();

  // The upload form's heading is drawn server-side in English (see
  // page.shiba) and RenderUploadForm — which wraps it in T() — was
  // never called on first paint (OnPageLoad -> WireGlobalHandlers),
  // only after a later sort/view change happened to trigger it. So a
  // fresh load in any other language showed the English heading until
  // then.
  RenderUploadForm();

  AddHandler(
    window,
    'resize',
    Debounce(
      function()
      {
        ApplyToolbarOverflow('.ActionToolbar');
        FitSidebarTools();
        ApplyToolbarOverflow('.SelectionBottomBar');
      },
      100
    )
  );
}

// ====================================================================
// Back / Forward.
//
// The entry we are moving TO describes a folder we do not have the
// contents of, so this re-fetches rather than re-sorting whatever is
// still in memory — which is the PREVIOUS folder's listing, and would
// have been painted under the restored path with every subsequent
// file operation then targeting the wrong directory.
//
// `LoadActivePane` is told not to push: this history entry already
// exists, and pushing would make Back walk forward.
function WireHistoryNavigation()
{
  // Back / Forward. The entry we are moving TO describes a folder we do
  // not have the contents of, so this re-fetches rather than re-sorting
  // whatever is still in memory — which is the PREVIOUS folder's
  // listing, and would have been painted under the restored path with
  // every subsequent file operation then targeting the wrong directory.
  //
  // LoadActivePane is told not to push: this history entry already
  // exists, and pushing would make Back walk forward.
  window.addEventListener('popstate', async function(e) {
    // Back from the in-app viewer only closes it.
    if (ViewerHandlePopState())
    {
      return;
    }

    let newPath = decodeURIComponent(StripURLBase(window.location.pathname));
    let urlstate = ReadPaneStateFromURL();

    if (urlstate.dual && !state.gDualPane)
    {
      EnableDualPane();
    } else if (!urlstate.dual && state.gDualPane)
    {
      DisableDualPane();
    }

    if (state.gDualPane)
    {
      // SwapPanes exchanges the two in-memory listings, so it is the
      // right move even when both paths also changed — the loads below
      // then correct whichever side is actually wrong.
      let wantside = (urlstate.active === 'right') ? 'right' : 'left';

      if (state.gActiveSide !== wantside)
      {
        SwapPanes();
      }
    }

    if (newPath !== state.currentpath)
    {
      await LoadActivePane(newPath, false);
    }

    if (state.gDualPane && urlstate.other !== state.gOtherPath)
    {
      await LoadInactivePane(urlstate.other, false);
    }

    // EnableDualPane / DisableDualPane / SwapPanes each replaceState
    // from whatever was in memory at the moment they ran, which is the
    // state we are navigating AWAY from. Restate the entry we actually
    // landed on once everything has settled. replaceState, never push:
    // this history entry already exists.
    ApplyPaneStateToURL(false);
  });
}

// ====================================================================
// Paints the simple-mode landing page: a QR code the visitor can
// scan, the URL under it, and — for a writer — a single Upload
// button.
//
// Lifted out of `OnPageLoad`, which had grown to three hundred and
// sixty lines by accumulating one more setup step at a time. This is
// forty-six of them, it runs for one display mode, and it is markup
// rather than sequencing.
function RenderSimpleShareMode()
{
  if (state.displaymode == 'simple')
  {
    E('.SimpleModeQRCode').innerHTML = `
  <div class="Center">
    <div class="Flex FlexCenter FlexWrap">
      <div id="SimpleQRCodeDiv" style="margin: 0.5em; text-align: center;"></div>
      <div style="flex: 1; min-width: 16em">
        <p>
          Have your friends scan this to share your files
        </p>
        <p>
          Or type the URL below into their browser:
        </p>
        <div class="LocalIP" style="margin: 0.5em; font-weight: bold; font-size: 1.3em; word-wrap: break-word;">${state.serverurl.replace(/^https?:\/\//, '')}
        </div>
      </div>
    </div>
  </div>
  `;

    new QRCode(
      "SimpleQRCodeDiv", 
      {
        text:     state.serverurl,
        width:    256,
        height:   256,
      }
    );

    setTimeout(
      function()
      {

      },
      200
    );

    if (islocalclient)
    {
      E('.SimpleModeUpload').innerHTML = `
    <div class="Center" style="padding: 2em;">
     <button type="button" class="Color3 Raised Rounded Pad50 Bold LinkButton" data-action="upload.choose">Click here to choose which files to share</button>
    </div>
    `;
    }
  }
}

// ====================================================================
function OnPageLoad()
{
  InitPageChrome();

  RestorePersistedUIState();

  // Restore dual-pane mode after the initial render so
  // the wrapper splices around an already-populated .FileList. State
  // (dual on/off, inactive path, active side, per-pane view modes) is
  // URL-authoritative; EnableDualPane re-reads window.location.search
  // and reapplies it. A refresh / shared link round-trips exactly.
  let urlpanestate = ReadPaneStateFromURL();
  let dualActive    = urlpanestate.dual;

  if (dualActive)
  {
    setTimeout(function() {
      EnableDualPane();
      // EnableDualPane paints the active pane from the (now empty)
      // globals and kicks off the inactive one; this fills the active
      // side from the server. See LoadInitialListing.
      LoadInitialListing();
    }, 0);
  }

  // A backgrounded transcode outlives the page that started it, but
  // gBackgroundTasks does not — single-pane folder navigation is a real
  // page load. Ask the server what is still running so the ⚙ Tasks
  // badge is right on arrival, not only after the next in-page task.
  FetchDetachedJobs().then(function()
  {
    UpdateTasksToolbarBadge();
    RefreshTasksPanelIfOpen();
  });

  WireGlobalHandlers();

  WireHistoryNavigation();

  if (state.rooterror)
  {
    // The served root did not resolve, so there is nothing to list and
    // no request that could succeed. The server used to answer this with
    // a bare 404 body — no toolbar, no Login, no Logout — and since the
    // session cookie is HttpOnly, clearing cookies in the browser's own
    // settings was the only way out. The shell renders; this states why
    // it is empty, inside it, with those controls still reachable.
    ShowRootError(state.rooterror);
  } else if (!dualActive)
  {
    // The listing is no longer bootstrapped into the page \u2014 fetch it.
    // LoadActivePane paints its own spinner, so there is no separate
    // placeholder to plant here first.
    LoadInitialListing();
  }

  // First run — nothing on this server can reach the WRITE tier.
  //
  // The settings dialog is SHELL-gated and there is no shell password
  // yet, so opening it here answered 403 for every visitor this was
  // written for. The setup form is the route that does not need a
  // credential, because it is the one that creates the first one.
  //
  // On the server's own machine (`localsetup`) the full ⚙ Settings
  // dialog opens instead: the server admits a direct loopback caller to
  // it until the first credential is saved.
  if (state.firstrun && !SetupDismissed())
  {
    setTimeout(state.localsetup ? EditSettings : ShowFirstRunSetup, 200);
  }

  // Optional tools the server could not find. Deferred so it does not
  // compete with the first-run settings dialog, and skipped entirely
  // when there is nothing to say.
  setTimeout(ReportMissingTools, 1200);

  // Uploads that were interrupted before this page loaded. Their bytes
  // are still on the server; without this the client had no memory that
  // they existed and would have started over from zero. Deferred so the
  // HEAD probes do not compete with the first listing.
  if (state.canwrite)
  {
    setTimeout(CheckInterruptedUploads, 2000);
  }

  RenderSimpleShareMode();
}

// ====================================================================
// The first-run setup page.
//
// A server with no write password is a dead end that no amount of
// explaining fixes: upload, delete, rename and New Folder all answer
// "requires login", the login dialog rejects every input because no
// password verifies, and ⚙ Settings is SHELL-tier — so the one screen
// that could set a password is behind a password that does not exist.
// The only way out was to stop the server and restart it with
// arguments, which is a fine answer for an operator at a terminal and no
// answer at all for the Android/Termux user this server was written for,
// whose terminal is the thing they backgrounded to open this page.
//
// This replaces the panel that explained the dead end with one that ends
// it. What it can do is bounded on the server side: `/_fileapi/setup`
// refuses outright the moment a write credential exists, and until then
// it accepts only a loopback caller or one presenting the setup code
// printed in the server's console at startup.
const SETUP_MIN_PASSWORD  = 8;
const SETUP_DISMISSED_KEY = 'shiba.ui.setupDismissed';

// "Not now" is remembered per browser and per installation; the toolbar
// Login button reopens it. A browser keeps its storage by address, and a
// new install usually has the address of the one before, so a plain flag
// hid the setup from every install after the first.
function SetupDismissed()
{
  try { return !!state.setupid && localStorage.getItem(SETUP_DISMISSED_KEY) === state.setupid; } catch (e) { return false; }
}

RegisterAction('setup.dismiss', (e, el) =>
{
  try { localStorage.setItem(SETUP_DISMISSED_KEY, state.setupid); } catch (err) { /* private mode */ }
  CloseThisPopup(el);
});

export function ShowFirstRunSetup()
{
  let popupclass = Popup(
    `<div class="Pad50 Raised FirstRunSetup" style="border: 0.1em outset #aaa;">
      <div class="TitleBar">Welcome — let's set this server up</div>
      <div class="Pad50">
        <p>Right now anyone who can reach this address can browse and
          download these files, and <b>nobody</b> can change them: with no
          write password there is no credential that grants write access.</p>

        <div class="SettingsField">
          <label for="SetupReadPassword">Read password</label>
          <input id="SetupReadPassword" type="password" autocomplete="new-password"
            placeholder="optional">
        </div>
        <div class="SettingsHint">Optional. A view-only password: see and download, but not
          change. Once any password is saved, everyone has to log in to see files.</div>

        <div class="SettingsField">
          <label for="SetupWritePassword">Write password</label>
          <input id="SetupWritePassword" type="password" autocomplete="new-password">
        </div>
        <div class="SettingsHint">Required, at least 8 characters. Lets you upload, rename and delete.</div>

        <div class="SettingsField">
          <label for="SetupShellPassword">Shell password</label>
          <input id="SetupShellPassword" type="password" autocomplete="new-password"
            placeholder="optional">
        </div>
        <div class="SettingsHint">Optional. This is what unlocks ⚙ Settings afterwards.</div>

        <div class="SettingsField">
          <label for="SetupServerRoot">Folder to serve</label>
          <input id="SetupServerRoot" type="text" placeholder="leave empty to keep the current one">
        </div>
        <div class="SettingsHint">Optional, and applied on the next restart.</div>

        <div class="SettingsField">
          <label for="SetupToken">Setup code</label>
          <input id="SetupToken" type="text" autocomplete="off"
            placeholder="only needed from another device">
        </div>
        <div class="SettingsHint">Printed in the server's console at startup. Not needed
          when you are on the same machine as the server.</div>

        <div class="SetupError" style="display:none; color:var(--color-error,#f00); margin-top:0.5em;"></div>

        <div class="ButtonBar" style="margin-top:0.7em;">
          <a class="Color3 SetupSubmitButton">Save and continue</a>
          <button type="button" data-action="setup.dismiss">Not now</button>
        </div>
      </div>
    </div>`,
    { width: "34em", closeonmouseout: 0 }
  );

  AddHandler('.SetupSubmitButton', 'click', async function()
  {
    let error = E('.SetupError');
    let write = E('#SetupWritePassword');

    error.style.display = 'block';

    if ([...write.value].length < SETUP_MIN_PASSWORD)
    {
      error.textContent = T('The write password needs at least 8 characters.');
      write.focus();
      return;
    }

    error.style.display = 'none';

    // quiet: the reason is shown inline, where it stays, not in a toast.
    let result = await API('/_fileapi/setup', {
      writepassword:  write.value || '',
      readpassword:   E('#SetupReadPassword').value  || '',
      shellpassword:  E('#SetupShellPassword').value || '',
      serverroot:     E('#SetupServerRoot').value    || '',
      token:          E('#SetupToken').value         || ''
    }, { quiet: true });

    if (!result)
    {
      error.style.display = 'block';
      error.textContent   = state.gLastErrorMessage
        || T('Setup did not complete. Check the values above and try again.');
      return;
    }

    if (result.errors)
    {
      error.style.display = 'block';
      error.textContent   = result.errors.join('\n');
      return;
    }

    CloseThisPopup(popupclass);

    Toast('✅ Saved. Log in with the write password to start using the server.', 8000);

    if (result.restartneeded)
    {
      Toast(T('Restart the server to apply the new folder and to enable HTTPS.'), 12000);
    }

    // The setup bumped the password epoch, so this page's session — a
    // session on a server that had no credentials at all — is no longer
    // valid. Mirror that rather than leaving the UI drawn for a state
    // the server has left.
    state.firstrun = false;
    state.loggedin        = false;
    state.canwrite        = false;

    ClearETagCache();

    RenderActionToolbar();
    RenderSelectionBottomBar();
    RenderUploadForm();
  });
}

// ====================================================================
// Paints the "this account's root does not resolve" state into the file
// list, in place of a listing that cannot be fetched.
//
// Written into the shell rather than returned as a bare 404 body,
// because the recovery from this state — Logout, then log in as someone
// else — lives in the toolbar, and the session cookie is HttpOnly, so a
// page without the toolbar left clearing cookies in the browser's own
// settings as the only way out.
function ShowRootError(message)
{
  let target = E('.FileList');

  if (!target)
  {
    Toast(message, 12000, 'error');
    return;
  }

  target.innerHTML = `
<div class="EmptyState Pad50 Center">
  <p class="Bold">This folder could not be opened.</p>
  <p>${EncodeEntities(String(message))}</p>
  <div class="ButtonBar">
    <button type="button" class="Color3" data-action="act.login">Login / Logout</button>
  </div>
</div>`;
}

// ====================================================================
window.onload   = function()
{
  OnPageLoad();

  // Installed-app support. Registration is best-effort and silent when
  // the context is insecure — see 12q_pwa.js.
  RegisterServiceWorker();

  // Files handed over by the OS share sheet. After the first render, so
  // the upload rows have a listing to appear against.
  setTimeout(CollectSharedFiles, 300);

  // Live folder updates. Started after the first render so the
  // initial listing is never racing a change event for the same folder.
  if (typeof InitFolderWatch === 'function')
  {
    setTimeout(InitFolderWatch, 500);
  }
};

// ====================================================================
// Optional tools the server could not find (12i_settings.js lists them).
// Says so, once per browser session.
//
// Once per session and not once per load: this is a standing condition,
// not an event, so repeating it on every navigation would train the user
// to dismiss it unread — and the Settings dialog holds the same list
// permanently for whenever they come looking.
function ReportMissingTools()
{
  let tools = state.missingtools || [];

  if (!tools.length) { return; }

  try
  {
    if (sessionStorage.getItem('shiba-missing-tools-seen')) { return; }

    sessionStorage.setItem('shiba-missing-tools-seen', '1');
  }
  catch (e)
  {
    // Private-browsing modes throw on sessionStorage. Showing the
    // notice every load is the right way to fail here — the alternative
    // is never showing it at all.
  }

  let names = tools.map(function(t) { return t.label; }).join(', ');

  Toast(
    '⚠️ Not installed on the server: ' + names
    + '. Some features are unavailable — see ⚙ Settings for details.',
    9000,
    'error'
  );
}
