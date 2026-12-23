import { LazyBundleLoaded, LoadLazyBundle } from './00c_lazy.js';

// Loads immediately after 00_globals.js: every other module may call
// RegisterAction() at load time, so the registry has to exist first.
//
// ====================================================================
// Delegated action dispatch — the replacement for inline onclick=""
// attributes, and the prerequisite for a strict script-src CSP.
//
// Inline handlers are why the security-header work could ship
// frame-ancestors, nosniff and Referrer-Policy but had to leave
// script-src as a follow-up: `script-src 'self'` blocks event-handler
// attributes outright, so every `onclick="Foo()"` in an innerHTML
// template is a veto on the strongest XSS mitigation the platform
// offers.
//
// The replacement is a registry plus one delegated listener:
//
//   RegisterAction('sort.filename', (e, el) => {
//     UpdateSort('filename');
//     CloseThisPopup(el);
//   });
//
//   `<a data-action="sort.filename">Name</a>`
//
// `e` is the click event and `el` is the element carrying the
// attribute — exactly what `event` and `this` meant inside the old
// attribute, so a converted handler body reads the same.
//
// ---------------------------------------------------------------
// Why the dispatcher walks the ancestor chain itself
//
// The obvious implementation is `e.target.closest('[data-action]')`,
// which fires only the innermost action. That is NOT what inline
// handlers did: an inline `onclick` fires on every ancestor the event
// bubbles through, so a `.MenuElement` inside a `.FileEntry` ran both
// handlers unless one called stopPropagation. Using `closest()` would
// silently drop the outer one.
//
// So this walks up from the target, invoking each action in turn, and
// stops when a handler calls stopPropagation — reproducing bubbling
// semantics rather than approximating them.
//
// ---------------------------------------------------------------
// There are no inline `on*=` attributes in src/js. That is what allows
// the page CSP in src/features/page.shiba to carry a real `script-src`
// instead of `unsafe-inline`.
//
// Do not add `onclick="…"` to an innerHTML template: the CSP blocks it.
//
// ---------------------------------------------------------------
// The one site that needed care
//
// The file-list anchors participate in a tuned interaction with a
// capture-phase listener: OnFileListImageClick in 16_panes.js is bound
// on the list container in the CAPTURE phase and calls stopPropagation
// specifically to suppress the anchor's own handler and the default
// navigation.
//
// That still works, and for a stronger reason than `cancelBubble`:
// stopPropagation during capture prevents the event from reaching the
// bubble phase at all, so this document-level bubble listener never runs
// for those clicks. The delegated action is suppressed exactly as the
// inline `onclick` was.
//
// What genuinely changed: an inline `onclick` on the anchor ran during
// bubble *at the anchor*, whereas the delegated handler runs during
// bubble *at document*. Any listener between the two that calls
// stopPropagation would now suppress it where it previously did not.
// `OnFileListImageClick` is the only container-level listener on the
// file list and it is capture-phase, so nothing is affected today — but
// that is the invariant to re-check before adding another one.

// ====================================================================
// name -> handler(event, element)
export var gActions = Object.create(null);

// ====================================================================
// Registers a named action. Re-registering a name replaces it, which
// keeps hot-reloading and testing simple.
export function RegisterAction(name, handler)
{
  if (typeof name !== 'string' || !name)
  {
    console.warn('RegisterAction: a non-empty name is required');
    return;
  }

  if (typeof handler !== 'function')
  {
    console.warn(`RegisterAction: handler for "${name}" is not a function`);
    return;
  }

  gActions[name] = handler;
}

// ====================================================================
// Registers several actions at once from a plain object.
export function RegisterActions(map)
{
  for (let name of Object.keys(map || {}))
  {
    RegisterAction(name, map[name]);
  }
}

// ====================================================================
// The delegated listeners. `data-action` is click; the other two exist
// because a handful of inline attributes were not clicks, and a CSP
// blocks every `on*=` attribute, not just `onclick`.
//
//   data-action        → click   (`onclick="…"`)
//   data-change-action → change  (`onchange="…"`)
//   data-error-action  → error   (`onerror="…"`, image fallbacks)
//
// `error` does not bubble, so its listener is registered in the CAPTURE
// phase — bubble-phase delegation would simply never fire for a broken
// <img>, and a thumbnail fallback that silently stops working is the
// kind of regression nobody reports.
function DispatchAction(e)
{
  DispatchActionFor(e, 'action');
}

function DispatchChangeAction(e)
{
  DispatchActionFor(e, 'changeAction');
}

function DispatchErrorAction(e)
{
  DispatchActionFor(e, 'errorAction');
}

// The single delegated walk — see the note above on why it
// re-implements bubbling instead of using closest().
function DispatchActionFor(e, datasetkey, start)
{
  let el = start || e.target;

  while (el && el.nodeType === 1)
  {
    let name = el.dataset ? el.dataset[datasetkey] : null;

    if (name)
    {
      let handler = gActions[name];

      // Registered by the on-demand bundle (00c_lazy.js): load it, then
      // resume the walk from here, so this element and its ancestors run
      // in the same order they would have. The default is prevented now
      // because it cannot be later — a link would navigate away first.
      if (!handler && !LazyBundleLoaded())
      {
        if (datasetkey === 'action') { e.preventDefault(); }

        LoadLazyBundle().then(function()
        {
          DispatchActionFor(e, datasetkey, el);
        }, function() {});

        return;
      }

      if (handler)
      {
        try
        {
          handler(e, el);
        }
        catch (err)
        {
          // A throwing handler must not abort the walk for the
          // ancestors above it, and must not take down the listener
          // for every subsequent click on the page.
          console.error(`Action "${name}" threw:`, err);
        }
      }
      else
      {
        console.warn(`No handler registered for data-action="${name}"`);
      }

      // `cancelBubble` reflects stopPropagation() having been called,
      // which is how an inner handler suppressed an outer one before.
      if (e.cancelBubble)
      {
        return;
      }
    }

    el = el.parentElement;
  }
}

// ====================================================================
// Keyboard activation for role="button" controls.
//
// Many controls are `<div role="button" tabindex="0" data-action="…">`
// (the row ☰ / ☐ / 📍 controls, the view-mode swatches). tabindex makes
// them focusable, but a <div> is not a native button, so Enter and Space
// do nothing on their own — the click delegation above never fires. This
// bridges the gap: on Enter or Space over a focused role="button" it
// prevents the default (Space scrolls the page) and synthesises a
// click(), which the click dispatcher then handles exactly as a mouse
// click would.
//
// Native <button>/<input> already activate on Enter/Space, so the bridge
// is scoped to NON-native elements — bridging them too would fire the
// action twice.
//
// <a> is deliberately absent from this table and handled by
// IsNativelyActivated below instead: an anchor activates on Enter only
// when it has an href. The href-less action anchors this codebase is
// mostly built from (see PromoteAnchorButtons in 04_dom.js) activate on
// nothing at all, so they are exactly the elements that need bridging.
var NATIVE_BUTTON_TAGS = { BUTTON: 1, INPUT: 1, SELECT: 1, TEXTAREA: 1 };

function IsNativelyActivated(el)
{
  if (el.tagName === 'A')
  {
    return el.hasAttribute('href');
  }

  return !!NATIVE_BUTTON_TAGS[el.tagName];
}

function DispatchKeydownActivate(e)
{
  if (e.key !== 'Enter' && e.key !== ' ' && e.key !== 'Spacebar')
  {
    return;
  }

  // The same upward walk the click dispatcher uses, rather than
  // closest(), so behaviour stays consistent with it: find the nearest
  // activatable-role ancestor of the focused element.
  //
  // `menuitem` counts as well as `button`. A popup menu's entries are
  // promoted anchors like every other control here, and re-labelling
  // them `menuitem` — which is what a screen reader needs in order to
  // announce "menu, 15 items" rather than a run of loose buttons —
  // would otherwise have made every one of them inert to the keyboard.
  const ACTIVATABLE = ['button', 'menuitem', 'menuitemcheckbox', 'menuitemradio'];

  let el = e.target;

  while (el && el.nodeType === 1)
  {
    if (el.getAttribute && ACTIVATABLE.indexOf(el.getAttribute('role')) !== -1)
    {
      break;
    }
    el = el.parentElement;
  }

  if (!el || el.nodeType !== 1 || ACTIVATABLE.indexOf(el.getAttribute('role')) === -1)
  {
    return;
  }

  // Native controls already activate on Enter/Space; bridging them too
  // would fire the action twice.
  if (IsNativelyActivated(el))
  {
    return;
  }

  // Space scrolls the page by default; Enter can submit a form.
  e.preventDefault();
  el.click();
}

// ====================================================================
// Binds the dispatcher. Idempotent, so calling it twice (page setup
// plus a test harness) does not double-fire every action.
var gActionsBound = false;

export function BindActionDispatcher()
{
  if (gActionsBound)
  {
    return;
  }

  document.addEventListener('click', DispatchAction);
  document.addEventListener('change', DispatchChangeAction);
  // Capture: `error` does not bubble. See DispatchErrorAction.
  document.addEventListener('error', DispatchErrorAction, true);
  // Enter/Space → click() for role="button" divs (see above).
  document.addEventListener('keydown', DispatchKeydownActivate);
  gActionsBound = true;
}
