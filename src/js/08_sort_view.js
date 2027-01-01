import { RegisterActions } from './00a_actions.js';
import { T } from './00b_i18n.js';
import { EditSettings } from './00c_lazy.js';
import { SaveUIState } from './01_state.js';
import { E } from './03_utils.js';
import { AddHandler, EncodeEntities } from './04_dom.js';
import { API, ClearETagCache } from './05_api.js';
import { CloseThisPopup, ErrorPopup, OnEnter, Popup } from './06_popup.js';
import { Toast } from './07_search.js';
import { PasskeyLoginOffered, PasskeySignIn } from './12t_passkeys.js';
import {
  RefreshTrashCount, RenderActionToolbar, RenderSelectionBottomBar,
  SortFiles,
} from './15_render.js';
import { RefreshCurrentFolder, RenderFiles, RenderUploadForm } from './16_panes.js';
import { SetViewMode } from './16a_viewmodes.js';
import { StartFolderWatch } from './17a_livewatch.js';
import { ShowFirstRunSetup } from './99_main.js';
import { state } from './state.js';

// ====================================================================
// Actions for this file's markup, replacing inline onclick attributes.
//
// `UpdateSort` previously appeared eleven times as
// `onclick="UpdateSort('x'); CloseThisPopup(this);"`. The argument is
// the only thing that varied, so it moves to a data attribute and the
// eleven handlers become one — which is both CSP-compatible and less
// to keep consistent.
RegisterActions({
  'sort.apply': function(e, el)
  {
    UpdateSort(el.dataset.sort);
    CloseThisPopup(el);
  },

  'popup.close': function(e, el)
  {
    CloseThisPopup(el);
  },
});


// ====================================================================
export async function ChooseSort()
{
  Popup(
    `<div class="Pad50 whiteb">
      <div class="ContextMenu Flex FlexVertical">
        <a class="ThemedMenuItem" data-action="sort.apply" data-sort="filename">${T('Name')} ⬆️</a>
        <a class="ThemedMenuItem" data-action="sort.apply" data-sort="filenamedesc">${T('Name')} ⬇️</a>
        <a class="ThemedMenuItem" data-action="sort.apply" data-sort="size">${T('Size')} ⬆️</a>
        <a class="ThemedMenuItem" data-action="sort.apply" data-sort="sizedesc">${T('Size')} ⬇️</a>
        <a class="ThemedMenuItem" data-action="sort.apply" data-sort="modified">${T('Date')} ⬆️</a>
        <a class="ThemedMenuItem" data-action="sort.apply" data-sort="modifieddesc">${T('Date')} ⬇️</a>
        <a class="ThemedMenuItem" data-action="sort.apply" data-sort="modifieddiff">${T('Time Difference')} ⬆️</a>
        <a class="ThemedMenuItem" data-action="sort.apply" data-sort="modifieddiffdesc">${T('Time Difference')} ⬇️</a>
        <a class="ThemedMenuItem" data-action="sort.apply" data-sort="extension">${T('Type')} ⬆️</a>
        <a class="ThemedMenuItem" data-action="sort.apply" data-sort="extensiondesc">${T('Type')} ⬇️</a>
        <a class="ThemedMenuItem" data-action="sort.apply" data-sort="random">${T('Random')}</a>
      </div>
      <div class="ButtonBar">
        <button type="button" data-action="popup.close">${T('Back')}</button>
      </div>
    </div>
    `
  );    
}

// ====================================================================
async function UpdateSort(newsort)
{
  SortFiles(newsort);

  SaveUIState('sortOrder', newsort);
}

// ====================================================================
export async function ChangeFontSize(diff)
{
  if (diff > 0)
  {
    state.currentfontsize += 0.1;
  } else if (diff < 0)
  {
    state.currentfontsize -= 0.1;
  }

  E('body').style.fontSize  = state.currentfontsize + 'em';

  SaveUIState('fontZoom', state.currentfontsize);

  // The toolbar and the sidebar refit on a resize.
  if (diff) { window.dispatchEvent(new Event('resize')); }
}

// ====================================================================
// Gate an action behind write-auth. If the user is already
// logged in, run it immediately. Otherwise stash the closure in
// gPendingAction and open the login modal — Login()'s success path
// will replay it. Callers pass a zero-arg function that captures
// whatever state the action needs (selected files, target folder, etc.).
export function RequireAuth(action)
{
  if (state.canwrite)
  {
    action();
    return;
  }

  state.gPendingAction  = action;
  Login();
}

// ====================================================================
// Takes what the server said about the session it just wrote.
//
// `canread`, `canwrite` and `canshell` come from the response rather
// than being assumed: the server computes them from that session with
// the same gates it will apply to the next request. The client has no
// rule it could apply for `canread` on its own — whether reads survive
// a logout depends on whether the server is secured, which the page is
// never told — and `canshell` was for a long time set once from the
// bootstrap island and never again, so a shell-tier login produced no
// ⚙ Settings item until the page was reloaded.
//
// Its own function because `Login` had grown past the 250-line ceiling
// `scripts/check-bundle.sh` enforces, and this is the natural seam.
function AdoptLoginState(response)
{
  state.loggedin         = true;
  state.canwrite         = response.canwrite !== false;
  state.canread   = response.canread !== false;
  state.canshell  = response.canshell === true;
  state.canadmin  = response.canadmin === true;
  state.canmanage = response.canmanage === true;

  // Every remembered listing was fetched as somebody else. A named
  // account carries its own root, so the same path resolves to
  // different bytes after a login — revalidating against a tag minted
  // for the previous identity would serve the old scope's folder out of
  // this tab's own cache.
  ClearETagCache();
  RefreshTrashCount();
}

// ====================================================================
// A login succeeded (password or passkey): close the dialog, adopt the
// new access state, repaint, and resume whatever action asked for it.
async function FinishLogin(response, popupclass)
{
  // Close the modal only on success.
  CloseThisPopup(popupclass);

  Toast(T('Login successful!'));

  AdoptLoginState(response);

  // Repaint the access-gated UI in place. Toolbar + selection bar
  // re-evaluate `canwrite` and `canread` when re-rendered, and
  // RenderUploadForm re-binds the upload inputs.
  //
  // Outside the branch below on purpose: these used to run only
  // when there was no pending action, so logging in *through* a
  // gated control — the common case, since that is what puts an
  // action there — left the toolbar drawn for the tier the user
  // had a moment ago until something else happened to repaint it.
  RenderActionToolbar();
  RenderSelectionBottomBar();
  RenderUploadForm();

  // Also unconditional, for the same reason. The listing on screen
  // was fetched as whoever the caller was a moment ago, and on a
  // secured server that fetch was refused outright — so skipping
  // this left the user looking at an empty folder, and its "this
  // folder is empty" message, immediately after a login that had
  // just granted them read access.
  await RefreshCurrentFolder();

  // The watch that ran before this login was refused. On a secured
  // server the anonymous GET /_fileapi/watch answers 403, which
  // closes the EventSource permanently — the spec retries only on
  // network errors — so the just-logged-in user saw no live
  // updates for the folder in front of them until they navigated
  // somewhere else and back.
  if (typeof StartFolderWatch === 'function')
  {
    StartFolderWatch(state.currentpath);
  }

  if (state.gPendingAction)
  {
    let pending     = state.gPendingAction;
    state.gPendingAction  = null;

    // Let the toast paint before the action's own UI (popup,
    // fullscreen picker, reload) takes over.
    setTimeout(
      function()
      {
        try
        {
          pending();
        } catch (e)
        {
          ErrorPopup('Could not resume action: ' + EncodeEntities('' + e));
        }
      },
      250
    );
  }
}

// ====================================================================
export async function Login()
{
  if (!state.canwrite)
  {
    // Nothing can log in yet; the setup form is the way forward.
    if (state.firstrun && state.localsetup)
    {
      EditSettings();
      return;
    }

    if (state.firstrun && typeof ShowFirstRunSetup === 'function')
    {
      ShowFirstRunSetup();
      return;
    }

    // The dead end this dialog cannot escape.
    //
    // With no write credential configured there is no password that
    // resolves to a level, so every input this box accepts is refused —
    // it is a login prompt that can never succeed. Saying so is the
    // whole fix: the operator is looking for a wrong password, and the
    // answer is a server that has none.
    if (state.writepossible === false)
    {
      Popup(
        `<div class="Pad50 Raised" style="border: 0.1em outset #aaa;">
          <div class="TitleBar">This server is read-only</div>
          <div class="Pad50">
            <p>No write password is configured, so there is no password that
              would grant upload, delete or rename — this dialog would reject
              anything you typed.</p>
            <p>Whoever runs the server can enable writing by restarting it with
              <code>writepassword=&lt;secret&gt;</code>, or by adding a
              <code>users</code> entry at <code>"level": "write"</code>.</p>
            <div class="ButtonBar">
              <button type="button" data-action="popup.close">${T('Back')}</button>
            </div>
          </div>
        </div>`,
      );

      return;
    }

    // Use a custom popup (not InputPopup) so we can close it only on
    // confirmed success — InputPopup auto-closes after onfinished()
    // fires, which races the async API call and leaves the user with
    // no modal when the password is wrong (Issue 12).
    let popupclass = Popup(
      `<div class="Pad50 Raised" style="border: 0.1em outset #aaa;">
        <div class="TitleBar">${EncodeEntities(state.gPendingAction
          ? T('This action needs the write password.')
          : T('Please type your password to continue.'))}</div>
        <div class="Pad50">
          <label>Password: <input type="password" class="InputPopupInput LoginPasswordInput" autocomplete="current-password" style="width: 100%; margin-bottom: 0.8em;"></label>
          <label class="LoginTotpRow" hidden>Authenticator code:
            <input type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="6"
              class="InputPopupInput LoginTotpInput" style="width: 100%; margin-bottom: 0.8em;">
          </label>
          <div class="LoginErrorHint" style="display:none; color:#f00; margin-top:0.4em;"></div>
          <div class="ButtonBar">
            <a class="Color3 LoginSubmitButton">${T('OK')}</a>
            ${PasskeyLoginOffered() ? `<a class="Color1 LoginPasskeyButton">🔐 ${T('Sign in with a passkey')}</a>` : ''}
            <button type="button" data-action="popup.close">${T('Cancel')}</button>
          </div>
        </div>
      </div>`,
    );

    let inputel = E('.LoginPasswordInput');
    if (inputel) { inputel.focus(); }

    async function DoLogin()
    {
      let inputnow  = E('.LoginPasswordInput');
      let password  = inputnow ? inputnow.value : '';

      if (!password)
      {
        let hint = E('.LoginErrorHint');
        if (hint)
        {
          hint.textContent   = 'Enter a password.';
          hint.style.display = '';
        }
        if (inputnow) { inputnow.focus(); }
        return;
      }

      let totpel  = E('.LoginTotpInput');

      let response  = await API(
        '/_fileapi/login',
        {
          password: password,
          // Empty on the first attempt, always. The page cannot know
          // whether this server has a second factor until it asks, and
          // asking is what the `totprequired` reply below answers.
          totp:     totpel ? totpel.value : ''
        }
      );

      // The tier this server guards is the operator's choice — SHELL,
      // which is remote code execution behind a single password, or
      // WRITE, which is every file in the tree. Either way it may ask
      // for a code from an authenticator app. Revealing the field rather
      // than opening a second dialog: the password the user just typed
      // is correct, and making them retype it would be the wrong lesson
      // about what went wrong.
      if (response && response.totprequired)
      {
        let row = E('.LoginTotpRow');

        if (row) { row.hidden = false; }

        let hint = E('.LoginErrorHint');

        if (hint)
        {
          hint.textContent   = response.message || 'Enter your authenticator code.';
          hint.style.display = '';
        }

        if (totpel)
        {
          totpel.value = '';
          totpel.focus();
        }

        return;
      }

      if (response)
      {
        await FinishLogin(response, popupclass);
      } else
      {
        // Login failed — keep the modal open, show an inline hint,
        // clear the password field so the user can retry immediately.
        // gPendingAction is intentionally NOT cleared here.
        let hint = E('.LoginErrorHint');
        if (hint)
        {
          // A 429 is not a wrong password; the toast carries its wait.
          hint.textContent  = state.gLastErrorCode === 'rate-limited'
            ? 'Too many attempts — wait, then try again.'
            : 'Incorrect password — please try again.';
          hint.style.display = '';
        }
        let inp = E('.LoginPasswordInput');
        if (inp)
        {
          inp.value = '';
          inp.focus();
        }
      }
    }

    if (inputel)
    {
      OnEnter(inputel, DoLogin);
    }

    AddHandler('.LoginSubmitButton', 'click', DoLogin);

    AddHandler('.LoginPasskeyButton', 'click', async function()
    {
      let response = await PasskeySignIn();

      if (response)
      {
        await FinishLogin(response, popupclass);
      }
    });
  } else
  {
    let response = await API(
      '/_fileapi/login',
      {
        logout:   1
      }
    );

    state.gPendingAction  = null;

    // Peer server passwords are the one `shiba.ui.*` key holding a real
    // secret rather than a preference (see `SaveServerPassword` in
    // `lazy/11_peers.js`). Nothing ever cleared it, so it outlived the
    // logout that was supposed to end the session — and it is readable by
    // any script on this origin. The saved SERVER LIST stays, so the user
    // does not have to find their peers again; only the secrets go.
    SaveUIState('savedServerPasswords', {});

    // Mirror the server-side state so the next RequireAuth() call
    // prompts for login again.
    //
    // `canread` is the one the client cannot derive: logging out of an
    // unsecured server leaves reads open, logging out of a secured one
    // closes them. The response says which, so take it from there and
    // fall back to closed if the request itself failed.
    state.loggedin  = false;
    state.canwrite  = false;
    state.canread  = response ? response.canread !== false : false;
    state.canshell  = false;
    state.canadmin  = false;
    state.canmanage = false;

    // Same reason as the login branch: the identity behind every
    // cached listing just changed.
    ClearETagCache();

    RenderActionToolbar();
    RenderSelectionBottomBar();
    RenderUploadForm();
    await RefreshCurrentFolder();
  }
}

// ====================================================================
// Client-side toggle: RenderFiles() filters by showhiddenfiles
// locally (see RenderFiles), so no reload is needed. The server-side
// flag is still updated so that searches and other server-driven
// listings reflect the same preference.
export async function ToggleHiddenFiles()
{
  state.showhiddenfiles = !state.showhiddenfiles;

  SaveUIState('showHiddenFiles', state.showhiddenfiles);
  RenderActionToolbar();

  RenderFiles();
}

// ====================================================================
export async function ToggleOneClickDownload()
{
  state.oneclickdownload  = !state.oneclickdownload;

  SaveUIState('oneClickDownload', !!state.oneclickdownload);
  RenderActionToolbar();

  RenderFiles();
}

// ====================================================================
export async function ToggleOneClickOpen()
{
  state.oneclickopen  = !state.oneclickopen;

  SaveUIState('oneClickOpen', !!state.oneclickopen);
  RenderActionToolbar();

  RenderFiles();
}

// ====================================================================
// The `v` hotkey. In dual-pane mode each pane tracks its own mode
// (filedisplaymode for the active pane, gOtherDisplayMode for the
// inactive one), so this only affects the active side.
//
// The mode itself is applied by SetViewMode in 16a_viewmodes.js, which
// is the single place filedisplaymode changes — the repaint that a mode
// change requires lives there, so no caller can flip the variable and
// forget it.
export function ToggleView()
{
  // Still a two-way toggle even though there are now eight modes: `v`
  // flips into thumbnails and back to whatever the user was in, rather
  // than cycling through a list nobody wants to page through. The full
  // set is chosen from ChooseView().
  SetViewMode(state.filedisplaymode === 'icon' ? (state.gLastListMode || 'list') : 'icon');
}

// ====================================================================
export async function ToggleSort(col) {
  var ascKey  = col;
  var descKey = col + 'desc';
  var defaultDesc = (col === 'size' || col === 'modified');
  var isActive   = state.currentsort === ascKey || state.currentsort === descKey;
  var isCurrentlyAsc = state.currentsort === ascKey;
  var newSort;
  if (!isActive) {
    newSort = defaultDesc ? descKey : ascKey;
  } else {
    newSort = isCurrentlyAsc ? descKey : ascKey;
  }
  await UpdateSort(newSort);
}
