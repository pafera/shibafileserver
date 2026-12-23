import { AppURL } from './00_globals.js';
import { T } from './00b_i18n.js';
import { E, StrCmp } from './03_utils.js';
import { CancelBubble, EncodeEntities } from './04_dom.js';
import { API } from './05_api.js';
import { CloseThisPopup, Popup } from './06_popup.js';
import { Toast } from './07_search.js';
import { GetSelectedFilePaths } from './10_fileops.js';
import { state } from './state.js';

// ====================================================================
// Open With — launching a file in a native application.
//
// `OpenFile` makes ONE `/_fileapi/openwith` call and receives two
// disjoint lists (`matched`, `others`), both rendered into the same
// popup — the round trip is the expensive part (a per-bundle `plutil`
// scan on macOS), so there is deliberately no second one.
//
// `EditImage` sits here as the other "hand this file to an external
// program" action.
// ====================================================================
// ====================================================================
export async function EditImage()
{
  if (state.slideshowbook)
  {
    return;
  }

  let results = await API(
    '/_fileapi/editimage',
    {
      files:    [state.slideshowhrefs[state.slideshowposition]]
    }
  );
  
  if (results.errors)
  {
    Toast('Problem editing image: ' + results.errors.toString());
  } else
  {
    Toast("Starting image editor...");
  }
}

// ====================================================================
// Files captured at the start of an Open With flow so menu callbacks
// resolve against the same selection regardless of how long the menu
// has been open.
var openwithcurrentfiles  = [];

// ====================================================================
export async function OpenFile()
{
  let files = GetSelectedFilePaths();

  if (!files.length) { return; }

  openwithcurrentfiles  = files;

  let resp    = await API(
    '/_fileapi/openwith',
    { files }
  );

  // Sorted by app name in the runtime locale: the server returns both
  // lists in its own discovery order, which reads as random in the
  // picker. Copied rather than sorted in place so the response is left
  // as the server sent it.
  let bytitle = (a, b) => StrCmp(a.title || '', b.title || '', 1);
  let matched = ((resp && resp.matched) || []).slice().sort(bytitle);
  let others  = ((resp && resp.others)  || []).slice().sort(bytitle);

  // Auto-launch when nothing else is offered (e.g. Termux, where
  // the picker is the OS intent dialog itself).
  if (matched.length <= 1 && others.length == 0)
  {
    let app = matched[0] || { id: 'default' };

    await OpenFileAction(app.id, app.title || '', app.icon || '');
    return;
  }

  ShowOpenWithMenu(matched, others);
}

// ====================================================================
// The picker. A search field filters the list as you type, Up/Down move
// the highlight through what survived the filter, and Enter launches
// it — on a Mac "All other apps" is several hundred entries, which is
// unusable as a scroll-and-aim list.
//
// `closeonmouseout` is turned OFF here for that reason: the default
// dismisses the popup as soon as the pointer leaves it, and a keyboard
// user typing with the mouse parked elsewhere would lose the menu
// mid-search. ESC and the Back button close it instead.
function ShowOpenWithMenu(matched, others)
{
  let ls  = [
    `<div class="Raised">
    <div class="whiteb Pad50 Flex FlexVertical FlexWrap">
      <input type="text" class="OpenWithSearch" placeholder="Search apps..." aria-label="Search apps" autocomplete="off" autocorrect="off" spellcheck="false">
      ${state.canadmin ? `<label class="Pad50" style="display:flex; align-items:center; gap:0.5em; cursor:pointer; user-select:none;">
        <input type="checkbox" id="openwith-setdefault">
        <span>Always open with this app</span>
      </label>` : ''}`
  ];

  if (matched.length)
  {
    ls.push(
      `<div class="Pad50 Bold OpenWithGroup" data-group="matched" style="opacity:0.7;">For this file type</div>`
    );

    for (let app of matched)
    {
      ls.push(OpenWithMenuItem(app, 'matched'));
    }
  }

  if (others.length)
  {
    ls.push(
      `<div class="Pad50 Bold OpenWithGroup" data-group="others" style="opacity:0.7; margin-top: 0.5em; border-top: 1px solid #ccc; padding-top: 0.5em;">All other apps</div>`
    );

    for (let app of others)
    {
      ls.push(OpenWithMenuItem(app, 'others'));
    }
  }

  ls.push(`
        <div class="Pad50 OpenWithEmpty" style="display:none;">No apps match.</div>
      </div>
      <div class='ButtonBar'>
        <button type="button" data-action="popup.close">${T('Back')}</button>
      </div>
    </div>
  `);

  // `title` for the same reason the favorites menu carries one — there
  // is no heading here for Popup's aria-label fallback to read.
  let popup  = E(Popup(ls.join('\n'), { closeonmouseout: 0, title: T('Open with') }));

  if (!popup)
  {
    return;
  }

  let search  = popup.querySelector('.OpenWithSearch');

  if (search)
  {
    search.addEventListener(
      'input',
      function()
      {
        FilterOpenWithMenu(popup, search.value);
      }
    );
  }

  popup.addEventListener(
    'keydown',
    function(e)
    {
      OnOpenWithKeydown(e, popup);
    }
  );

  // Highlight the first row up front, so Enter on an untouched menu
  // launches something rather than nothing.
  FilterOpenWithMenu(popup, '');
}

// ====================================================================
function OpenWithMenuItem(app, group)
{
  let icon = app.icon
    ? `<img alt="" class="OpenWithIcon" src="${AppURL('/_fileapi/appicon')}?ref=${encodeURIComponent(app.icon)}" data-error-action="icon.hide">`
    : `<span class="OpenWithIcon"></span>`;

  return `<a class="Pad50 Bold ThemedMenuItem OpenWithItem" data-group="${EncodeEntities(group)}" data-appid="${EncodeEntities(app.id)}" data-title="${EncodeEntities(app.title)}" data-icon="${EncodeEntities(app.icon || '')}" data-action="openwith.pick">${icon}<span>${EncodeEntities(app.title)}</span></a>`;
}

// ====================================================================
// Rows are hidden with an inline `display:none` rather than removed, so
// the popup keeps its identity across keystrokes and the registered
// `openwith.pick` action keeps working on whatever survives.
function FilterOpenWithMenu(popup, term)
{
  term  = (term || '').trim().toLowerCase();

  let visible = {};

  for (let el of popup.querySelectorAll('.OpenWithItem'))
  {
    let show  = !term
      || (el.dataset.title || '').toLowerCase().indexOf(term) >= 0;

    el.style.display  = show ? '' : 'none';

    if (show)
    {
      visible[el.dataset.group]  = 1;
    }
  }

  // A section heading with nothing left under it is noise.
  for (let el of popup.querySelectorAll('.OpenWithGroup'))
  {
    el.style.display  = visible[el.dataset.group] ? '' : 'none';
  }

  let empty = popup.querySelector('.OpenWithEmpty');

  if (empty)
  {
    empty.style.display  = Object.keys(visible).length ? 'none' : '';
  }

  // The previous highlight may have just been filtered away, and even
  // when it survives the list under it has changed — put the highlight
  // back on the top match either way.
  SetOpenWithActive(popup, OpenWithVisibleItems(popup)[0]);
}

// ====================================================================
function OpenWithVisibleItems(popup)
{
  return Array.prototype.slice.call(popup.querySelectorAll('.OpenWithItem'))
    .filter(function(el) { return el.style.display !== 'none'; });
}

// ====================================================================
function SetOpenWithActive(popup, el)
{
  for (let other of popup.querySelectorAll('.OpenWithActive'))
  {
    other.classList.remove('OpenWithActive');
  }

  if (el)
  {
    el.classList.add('OpenWithActive');

    // `nearest` so a highlight already on screen does not yank the list.
    // Focus stays in the search field throughout — moving it to the row
    // would take the keyboard away from typing.
    if (el.scrollIntoView)
    {
      el.scrollIntoView({ block: 'nearest' });
    }
  }
}

// ====================================================================
function MoveOpenWithActive(popup, delta)
{
  let items  = OpenWithVisibleItems(popup);

  if (!items.length)
  {
    return;
  }

  let current  = items.indexOf(popup.querySelector('.OpenWithItem.OpenWithActive'));
  let next     = current < 0
    ? (delta > 0 ? 0 : items.length - 1)
    : current + delta;

  if (next < 0)              { next = items.length - 1; }
  if (next >= items.length)  { next = 0; }

  SetOpenWithActive(popup, items[next]);
}

// ====================================================================
// Bound on the popup, not on the search field, so the arrows and Enter
// keep working after a Tab moves focus to the checkbox or the Back
// button. ESC is left alone — the modal stack already owns it.
function OnOpenWithKeydown(e, popup)
{
  if (e.key === 'ArrowDown')
  {
    e.preventDefault();
    MoveOpenWithActive(popup, 1);
  } else if (e.key === 'ArrowUp')
  {
    e.preventDefault();
    MoveOpenWithActive(popup, -1);
  } else if (e.key === 'Enter')
  {
    // Enter on the Back button must still be Back, and on the checkbox
    // must still toggle it; the delegated Enter/Space bridge in
    // 00a_actions.js handles those.
    if (e.target && (e.target.tagName === 'BUTTON'
      || (e.target.tagName === 'INPUT' && e.target.type === 'checkbox')))
    {
      return;
    }

    let active  = popup.querySelector('.OpenWithItem.OpenWithActive')
      || OpenWithVisibleItems(popup)[0];

    if (active)
    {
      e.preventDefault();
      OpenFileActionFromMenu(active);
      CloseThisPopup(active);
    }
  }
}

// ====================================================================
export function OpenFileActionFromMenu(el)
{
  let cb = document.getElementById('openwith-setdefault');
  let setDefault = cb ? cb.checked : false;
  OpenFileAction(el.dataset.appid, el.dataset.title || '', el.dataset.icon || '', setDefault);
}

// ====================================================================
async function OpenFileAction(id, title = '', icon = '', setDefault = false)
{
  let payload = { id, files: openwithcurrentfiles };

  if (title)  { payload.title = title; }
  if (icon)   { payload.icon = icon; }
  // A real JSON boolean, not the string 'true'. The server used to
  // compare this against the literal string, so every other spelling —
  // including an actual boolean — silently meant "no".
  if (setDefault) { payload.setdefault = true; }

  await API(
    '/_fileapi/open',
    payload
  );
}

// ====================================================================
export async function OpenThisFile(el)
{
  CancelBubble();

  state.currentelement  = el;

  OpenFile();
}
