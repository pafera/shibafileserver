import { gModalStack } from './00_globals.js';
import { RegisterAction } from './00a_actions.js';
import { T } from './00b_i18n.js';
import { CopyValues, E, IsArray, IsString, Merge, Q, RandInt } from './03_utils.js';
import { AddHandler, EncodeEntities, HTMLString, PromoteAnchorButtons } from './04_dom.js';
import { SlideshowTeardown } from './09_slideshow.js';
import { FlushPendingWatchRefresh } from './17a_livewatch.js';
import { state } from './state.js';


// ====================================================================
export function OnEnter(selector, func)
{
  // `keydown` (not `keypress`) — mobile soft keyboards (Android/iOS) often
  // dispatch only keydown for Enter; keypress is deprecated and unreliable.
  AddHandler(
    selector,
    'keydown',
    function(e)
    {
      if (e.key != 'Enter')
      {
        return;
      }

      if (e.ctrlKey)
      {
        // Ctrl+Enter on a textarea: insert a newline rather than submit.
        // preventDefault stops the keydown from also producing one.
        e.preventDefault();
        e.target.value += '\n';
        return;
      }

      // preventDefault stops the default newline insertion in textareas
      // and any latent form-submit on inputs.
      e.preventDefault();
      func(e);
    }
  );
}

// ====================================================================
function ViewPortRect()
{
  let w = window;

  let width    =  w.innerWidth;
  let height  =  w.innerHeight;
  
  return {
    left:    w.pageXOffset,
    top:    w.pageYOffset,
    right:  w.pageXOffset + width,
    bottom:  w.pageYOffset + height,
    width:  width,
    height:  height
  };
}

// ====================================================================
function AbsoluteRect(selector)
{
  let el  =  E(selector);
  
  if (!el)
  {
    throw Error(`"${selector}" is not a valid selector`);
  }
  
  let rt  =  el.getBoundingClientRect();
  
  return {
    left:      rt.left + window.pageXOffset,
    top:      rt.top + window.pageYOffset,
    right:    rt.right + window.pageXOffset,
    bottom:    rt.bottom + window.pageYOffset,
    width:    rt.width,
    height:    rt.height
  };
}

// ====================================================================
export function Last(a)
{
  if (a.length)
  {
    return a[a.length - 1];
  }
  
  return 0;
}

// ====================================================================
function InRect(x, y, rect)
{
  if (!rect)
    return 0;
  
  return (rect.left <= x
    && x <= rect.right
    && rect.top <= y
    && y <= rect.bottom);
}

// ====================================================================
function ClosePopupOnMouseOut(elements, closefunc)
{
  let inrects  =  0;
  
  for (let element of elements)
  {
    try
    {
      let rt  =  AbsoluteRect(element);
      
      if (InRect(state.pointerx, state.pointery, rt))
      {
        inrects  =  1;
        break;
      } 
    } catch (error)
    {
      // No action for missing elements
    }
  }
  
  if (!inrects)
  {
    let selector  =  Last(elements);

    let el   = E(selector);

    if (el)
    {
      if (closefunc)
      {
        closefunc(el);
      }

      // Route through CloseModal so the modal stack stays in sync —
      // popups now register as modals even when closeonmouseout is on.
      CloseModal(el);
    }

    return;
  }
  
  setTimeout(
    function()
    {
      ClosePopupOnMouseOut(elements, closefunc);
    },
    100
  );
}

// ====================================================================
// Dialog = not anchored to an element, not a toast, not placed
// explicitly, and not an explicit mouse-out menu. Dialogs are centred
// over a backdrop; menus keep following the pointer / anchor.
function PopupIsDialog(rawopts)
{
  if (rawopts.modal !== undefined) { return !!rawopts.modal; }

  let anchored = rawopts.parent && rawopts.parent !== document.body;

  return !anchored && !rawopts.secondstodisplay
    && rawopts.left === undefined && rawopts.top === undefined
    && rawopts.closeonmouseout !== 1;
}

// Wraps `popup` in a centring backdrop and registers it as a modal. The
// wrapper is removed by CloseModal, and hides itself via :empty if the
// popup is removed some other way.
function OpenDialogPopup(popup, options, dismissable)
{
  let backdrop = document.createElement('div');
  backdrop.className = 'PopupBackdrop';
  backdrop.style.zIndex = options.zIndex;
  backdrop.appendChild(popup);
  document.body.appendChild(backdrop);

  if (dismissable)
  {
    let downonbackdrop = false;
    backdrop.addEventListener('mousedown', function(e) { downonbackdrop = e.target === backdrop; });
    backdrop.addEventListener('click', function(e)
    {
      if (downonbackdrop && e.target === backdrop) { CloseModal(popup); }
      downonbackdrop = false;
    });
  }

  let label = DeriveDialogLabel(popup, options);
  if (label)
  {
    popup.setAttribute('aria-label', label);
  }
  OpenModal(popup, options.onclose);
}

// Pulls a popup's top-left back inside the viewport.
function ClampToViewport(left, top, popuprect, viewportrect)
{
  if (left + popuprect.width > viewportrect.right)
  {
    left  =  viewportrect.right - popuprect.width - 12;
  }

  if (top + popuprect.height > viewportrect.bottom)
  {
    top  =  viewportrect.bottom - popuprect.height;
  }

  return [Math.max(left, viewportrect.left), Math.max(top, viewportrect.top)];
}

// ====================================================================
export function Popup(content, options)
{
  let defaults  =  {
    position:           'absolute',
    left:               '',
    top:                '',
    width:              '16em',
    height:             'auto',
    // color + backgroundColor intentionally left unset so the .Popup
    // CSS class can theme them. Callers can still override via options.
    zIndex:             20000,
    overflowX:           'hidden',
    overflowY:          'auto',
    maxHeight:          '80vh',
    animationtime:      300,
    closeonmouseout:    1,
    extraclasses:       ''
  };

  let rawopts     = options || {};
  let isdialog    = PopupIsDialog(rawopts);
  // Only dialogs that used to vanish on mouse-out are safe to dismiss
  // by clicking the backdrop; the rest may hold unsaved input.
  let dismissable = isdialog && rawopts.closeonmouseout === undefined;

  options  =  Merge(defaults, options);

  if (isdialog)
  {
    options.closeonmouseout  = 0;
    options.position        = 'relative';
    options.parent          = null;
  }

  // Toasts already auto-dismiss via secondstodisplay and typically
  // appear far from the cursor — closing them on mouseout would defeat
  // their purpose, so suppress the default for that case.
  if (options.secondstodisplay)
  {
    options.closeonmouseout  = 0;
  }

  // `options.position` doubles as the CSS `position` value and the
  // placement direction relative to the anchor parent. Pull the
  // directional value out into a separate variable so CopyValues()
  // below doesn't write an invalid CSS value (e.g. `top`) onto
  // popup.style.position, which would silently fall back to `static`
  // and render the popup inline at the bottom of the page.
  let placement  = '';

  if (options.position == 'left'
    || options.position == 'top'
    || options.position == 'right'
    || options.position == 'bottom')
  {
    placement         = options.position;
    options.position  = 'absolute';
  }

  // Generate an ID for this popup
  let popupclass  =  options.popupclass ? options.popupclass : 0;
  
  // Remove leading period from class
  if (popupclass && popupclass[0] == '.')
  {
    popupclass  = popupclass.slice(1);
  }
  
  if (!popupclass)
  {
    for (;;)
    {
      popupclass  =  'Popup' + RandInt(1, 9999);
      
      if (!Q('.' + popupclass).length)
      {
        break;
      }
    }
  }
  
  let popup   = document.createElement('div');
  
  if (options.closeonmouseout)
  {
    setTimeout(
      function()
      {
        // Make sure that the popup doesn't immediately close in the short term
        state.pointerx  =  left + 1;
        state.pointery  =  top + 1;
        ClosePopupOnMouseOut([options.parent, '.' + popupclass], options.closefunc);
      },
      500
    );
  }
  
  if (options.secondstodisplay)
  {
    setTimeout(
      function()
      {
        popup.remove();
      },
      options.secondstodisplay * 1000
    );
  }
 
  popup.className    = "Popup " + popupclass + ' ' + options.extraclasses;
  
  CopyValues(options, popup.style);
  
  if (IsArray(content))
  {
    content = content.join("\n");
  }
  
  popup.innerHTML   = content;

  if (isdialog)
  {
    OpenDialogPopup(popup, options, dismissable);

    return '.' + popupclass;
  }

  document.body.appendChild(popup);
  
  let viewportrect   =  ViewPortRect();
  let popuprect      =  popup.getBoundingClientRect();
  let parentrect     = {};
  
  let left    =  0;
  let top     =  0;

  if (options.parent)
  {
    parentrect  = AbsoluteRect(options.parent);
    
    switch (placement)
    {
      case 'left':
        left  =  parentrect.left - popuprect.width;
        top    =  parentrect.top;
        break;
      case 'top':
        left  =  parentrect.left;
        top    =  parentrect.top - popuprect.height;
        break;
      case 'right':
        left  =  parentrect.right;
        top    =  parentrect.top;
        break;
      case 'bottom':
        left  =  parentrect.left;
        top    =  parentrect.bottom;
        break;
      default:
        // Find the side with the most space and put the popup there
        let leftspace   = Math.abs(parentrect.left - viewportrect.left);
        let rightspace  = Math.abs(viewportrect.right - parentrect.right);
        let topspace    = Math.abs(parentrect.top - viewportrect.top);
        let bottomspace = Math.abs(viewportrect.bottom - parentrect.bottom);
        
        if (leftspace > rightspace && leftspace > topspace && leftspace > bottomspace)
        {
          left  = parentrect.left - popuprect.width;
          top   = parentrect.top;
        } else if (rightspace > leftspace && rightspace > topspace && rightspace > bottomspace)
        {
          left  = parentrect.right;
          top   = parentrect.top;
        } else if (topspace > leftspace && topspace > rightspace && topspace > bottomspace)
        {
          left  = parentrect.left;
          top   = parentrect.top - popuprect.height;
        } else
        {
          left  = parentrect.left;
          top   = parentrect.bottom;
        }
    };
  } else
  {
    parentrect  = {
      left:     0,
      top:      0,
      width:    window.innerWidth,
      height:   window.innerHeight
    };
    
    left  =  options.left
    ? parseInt(options.left)
    : state.pointerx - popuprect.width / 2;
    top    =  options.top
    ? parseInt(options.top)
    : state.pointery - popuprect.height / 2;
  }
  
  [left, top] = ClampToViewport(left, top, popuprect, viewportrect);
  
  CopyValues(
    {
      left:     left + 'px',
      top:      top + 'px'
    },
    popup.style
  );
  
  // Ensure that the bottom of the popup stays within screen
  // boundaries
  setTimeout(
    function()
    {
      let rt  = popup.getBoundingClientRect();

      if (rt.bottom > window.innerHeight)
      {
        // Clamp the popup so its bottom edge sits at the viewport
        // bottom: shrink the height by however far it overflowed.
        // (Previously referenced an undeclared `maxheight`, which threw
        // a ReferenceError and silently skipped the clamp.)
        popup.style.height  = (rt.height - (rt.bottom - window.innerHeight)) + 'px';
      }
    },
    options.animationtime + 200
  );

  // Register modal with the global stack so ESC can close it and the
  // first input/textarea/button gets auto-focus. Skip toasts (they
  // already auto-dismiss via secondstodisplay). Mouseout-close routes
  // through CloseModal, so the stack stays in sync either way.
  if (!options.secondstodisplay)
  {
    let label = DeriveDialogLabel(popup, options);
    if (label)
    {
      popup.setAttribute('aria-label', label);
    }
    OpenModal(popup, options.onclose);
  }

  return '.' + popupclass;
}

// ====================================================================
// DeriveDialogLabel — the aria-dialog-name fallback chain for Popup().
// Without SOME label a screen reader announces a modal as just
// "dialog", which axe flags as aria-dialog-name.
//
// Most dialogs here render their heading as a plain `<div
// class="TitleBar">` rather than an `<h1>`-`<h4>` — eleven of them
// across seven modules — so that class is checked alongside the
// headings, not instead of them. A dialog with neither (the permanent-
// delete confirmation) falls back to its first `<p>`, which is
// whatever the caller wrote to explain what the dialog is asking.
//
// A standalone function, rather than inlined in Popup(), so it can be
// unit-tested against a fake element without a full DOM.
export function DeriveDialogLabel(popup, options)
{
  if (options.title)
  {
    return options.title;
  }

  let heading = popup.querySelector('h1, h2, h3, h4, .TitleBar');
  if (heading && heading.textContent && heading.textContent.trim())
  {
    return heading.textContent.trim();
  }

  let para = popup.querySelector('p');
  if (para && para.textContent && para.textContent.trim())
  {
    return para.textContent.trim();
  }

  return '';
}

// ====================================================================
// RAW-HTML SINK: `content` reaches innerHTML (via Popup) as markup.
//
// Callers may intentionally pass markup — a <br> between error lines,
// for instance — so the argument is NOT escaped here. The safe way to
// call this is now:
//
//   ErrorPopup(html`Could not delete ${name}`)
//
// which escapes `name` and marks the whole result as raw, so this
// function receives exactly what it expects. A caller passing a plain
// string is still responsible for escaping it with EncodeEntities().
//
// HTMLString() accepts either form, so existing plain-string callers
// keep working unchanged.
export function ErrorPopup(content, options = {})
{
  // Neither a heading nor a .TitleBar nor a <p> exists in this markup
  // for DeriveDialogLabel to find, so every error dialog announced as
  // bare "dialog" to a screen reader unless given a title — and this
  // is the single most common Popup() call in the app. A caller's own
  // options.title still wins.
  Popup(
    `<table class="Border0">
      <tr>
        <td class="Size300 Pad50">⚠️</td>
        <td class="ErrorPopupMsg Pad50">${HTMLString(content)}</td>
      </tr>
    </table>
    <br class="Cleared">
    <div class="ButtonBar">
      <button type="button" data-action="popup.close">${T('OK')}</button>
    </div>
    `,
    Merge({ title: T('Error'), modal: true }, options)
  );
  
  CopyValues(
    {
      maxWidth:       '20em',
      maxHeight:      '20em',
      overflow:       'auto',
      overflowWrap:   'break-word',
      wordWrap:       'break-word'
    },
    E('.ErrorPopupMsg').style
  );
}

// ====================================================================
export function Parent(el, searchselector)
{
  let parent  = E(el);
  
  for (;;)
  {
    if (!parent)
      break;
    
    if (IsString(searchselector))
    {
      switch (searchselector[0])
      {
        case '.':
          if (!parent.classList)
          {
            return 0;
          }
          
          if (parent.classList.contains(searchselector.slice(1)))
          {
            return parent;
          }
          
          break;
        case '#':
          if (parent.id == searchselector.slice(1))
          {
            return parent;
          }
          
          break;
        default:
          if (!parent.tagName)
          {
            return 0;
          }
          
          if (parent.tagName.toLowerCase() == searchselector)
          {
            return parent;
          }
      }
    } else if (searchselector && searchselector(parent))
    {
      return parent;
    }
    
    parent   = parent.parentNode;      
  }
  
  return 0;
}

// ====================================================================
export function CloseThisPopup(selector)
{
  let el  =  E(selector);

  if (!el)
  {
    //P.ErrorPopup('Cannot close popup ' + selector + ': no element found.');
    return this;
  }

  let popupel = el.classList.contains('Popup')
    ? el
    : Parent(el, '.Popup');

  if (!popupel)
  {
    return this;
  }

  // Route through CloseModal so the modal stack stays consistent and
  // any registered onclose callback runs. CloseModal also removes the
  // element, so we don't need to call .remove() ourselves.
  CloseModal(popupel);

  return this;
}

// ====================================================================
// The single most common inline handler in the app: every Back / Close /
// Done / Cancel button in every popup was `data-action="popup.close"`.
// Registered here, beside the function it calls, so `data-action="popup.close"`
// works from any module's markup.
//
// `el` is the element carrying the attribute, which is exactly what
// `this` meant inside the attribute — so the body is unchanged.
RegisterAction('popup.close', (e, el) => CloseThisPopup(el));

// ====================================================================
// Gives a `.ContextMenu` the semantics and the keyboard model of a menu.
//
// Every popup menu in this app is a stack of promoted anchors, which
// `PromoteAnchorButtons` has just labelled `role="button"`. To a screen
// reader that is a run of fifteen loose buttons with no statement that
// they belong together or how many there are, and to a keyboard user it
// is fifteen Tab stops — the ☰ menu alone has more than twenty.
//
// Three things, which is what the ARIA menu pattern asks for:
//
//   - `role="menu"` on the container and `role="menuitem"` on each
//     entry, so the group is announced as one thing with a count.
//   - A ROVING tabindex: exactly one entry is in the tab order at a
//     time, so Tab moves past the whole menu rather than through it.
//   - Arrow keys, Home and End move the focus inside it. Enter and
//     Space still activate, through the bridge in `00a_actions.js`,
//     which is why `menuitem` had to be added to the roles it accepts.
//
// Applied at `OpenModal` rather than at each of the dozen call sites
// that build a menu, for the same reason `PromoteAnchorButtons` is: a
// rule applied at the choke point covers the menus that do not exist
// yet.
export function WireMenuSemantics(root)
{
  if (!root || typeof root.querySelectorAll !== 'function')
  {
    return;
  }

  let menus = Array.prototype.slice.call(root.querySelectorAll('.ContextMenu'));

  if (root.classList && root.classList.contains('ContextMenu'))
  {
    menus.push(root);
  }

  for (let menu of menus)
  {
    menu.setAttribute('role', 'menu');

    let items = MenuItemsOf(menu);

    if (!items.length)
    {
      continue;
    }

    for (let i = 0; i < items.length; i++)
    {
      // Overwrites the `button` role promotion just assigned: inside a
      // menu the more specific role is the correct one, and the
      // Enter/Space bridge honours both.
      items[i].setAttribute('role', 'menuitem');
      items[i].setAttribute('tabindex', i === 0 ? '0' : '-1');
    }

    menu.addEventListener('keydown', OnMenuKeydown);
  }
}

// --------------------------------------------------------------------
// The focusable entries of one menu, in visual order.
//
// Anchors and buttons both, because a few menus mix them, and only
// those that are actually rendered — a hidden entry that took a turn in
// the arrow-key rotation would look like a keyboard trap.
function MenuItemsOf(menu)
{
  return Array.prototype.slice
    .call(menu.querySelectorAll('a, button:not([disabled])'))
    .filter(function(el) { return el.offsetParent !== null; });
}

// --------------------------------------------------------------------
function OnMenuKeydown(e)
{
  let keys = ['ArrowDown', 'ArrowUp', 'Home', 'End'];

  if (keys.indexOf(e.key) === -1)
  {
    return;
  }

  let menu  = e.currentTarget;
  let items = MenuItemsOf(menu);

  if (!items.length)
  {
    return;
  }

  let current = items.indexOf(document.activeElement);
  let next    = 0;

  if (e.key === 'End')
  {
    next = items.length - 1;
  } else if (e.key === 'Home')
  {
    next = 0;
  } else if (e.key === 'ArrowDown')
  {
    // Wraps, which is what makes a menu feel like a menu rather than a
    // list you can fall off the end of. `current` is -1 when focus is
    // on the container itself, and -1 + 1 is the first item.
    next = (current + 1) % items.length;
  } else
  {
    next = current <= 0 ? items.length - 1 : current - 1;
  }

  // Arrow keys scroll the page by default, and a menu that scrolls the
  // document behind it while moving its own highlight is worse than one
  // that does neither.
  e.preventDefault();

  for (let item of items)
  {
    item.setAttribute('tabindex', '-1');
  }

  items[next].setAttribute('tabindex', '0');
  items[next].focus();
}

// ====================================================================
// OpenModal — push modal onto the stack, focus first interactive
// element, store onClose for later. Called by Popup() automatically;
// can also be called directly for ad-hoc fullscreen overlays.
// --------------------------------------------------------------------
export function OpenModal(element, onClose, canClose)
{
  if (!element)
  {
    return;
  }

  // Avoid double-registration if the same element is opened twice.
  for (let entry of gModalStack)
  {
    if (entry.element === element)
    {
      return;
    }
  }

  // Popup() assigns innerHTML directly rather than going through
  // HTMLToDOM, so its href-less action anchors have not been promoted
  // yet. Do it before the focus trap below counts focusables — a dialog
  // whose only controls are such anchors used to have zero, and the
  // trap's preventDefault() on Tab then locked the keyboard user in.
  PromoteAnchorButtons(element);

  // …and then re-label whatever is a menu, which needs a different role
  // and a different keyboard model from a dialog full of buttons.
  WireMenuSemantics(element);

  // A menu is not a modal, whatever it is registered in.
  //
  // `WireMenuSemantics` has just given it `role="menu"`, and ARIA's menu
  // pattern says Tab DISMISSES a menu rather than cycling inside it. The
  // trap below made leaving the 20-entry ☰ menu cost 20 Tab presses, and
  // `aria-modal="true"` on a menu is simply untrue to a screen reader.
  // (A non-empty `gModalStack` also suppressed Ctrl+A — see
  // 13_hotkeys_upload.js.)
  let isMenu = element.getAttribute('role') === 'menu';

  if (!isMenu)
  {
    // Mark up for assistive tech: a dialog that owns the screen while open.
    if (!element.getAttribute('role'))
    {
      element.setAttribute('role', 'dialog');
    }
    element.setAttribute('aria-modal', 'true');
  }

  // Remember what had focus so we can restore it on close.
  let previousFocus = document.activeElement;

  // Focus trap: keep Tab / Shift+Tab cycling within this modal so
  // keyboard users can't tab to controls hidden behind the overlay.
  let trapHandler = function(e)
  {
    if (e.key !== 'Tab')
    {
      return;
    }

    // Tab closes a menu instead of cycling it.
    if (isMenu)
    {
      e.preventDefault();
      CloseModal(element);
      return;
    }

    let focusables = Array.prototype.slice.call(element.querySelectorAll(
      'a[href], button:not([disabled]), input:not([disabled]), '
      + 'textarea:not([disabled]), select:not([disabled]), '
      + '[tabindex]:not([tabindex="-1"])'
    )).filter(function(el) { return el.offsetParent !== null; });

    if (!focusables.length)
    {
      e.preventDefault();
      return;
    }

    let first  = focusables[0];
    let last   = focusables[focusables.length - 1];
    let active = document.activeElement;

    if (e.shiftKey)
    {
      if (active === first || !element.contains(active))
      {
        e.preventDefault();
        last.focus();
      }
    }
    else if (active === last || !element.contains(active))
    {
      e.preventDefault();
      first.focus();
    }
  };

  element.addEventListener('keydown', trapHandler);

  gModalStack.push({
    element:        element,
    onClose:        onClose || null,
    canClose:       canClose || null,
    trapHandler:    trapHandler,
    previousFocus:  previousFocus
  });

  // Auto-focus the first input / textarea / button so users can start
  // typing immediately. Defer one tick so any DOM the caller is still
  // wiring up is present.
  setTimeout(
    function()
    {
      let target = element.querySelector(
        'input, textarea, button, a[href], a[tabindex]:not([tabindex="-1"])'
      );
      if (target && typeof target.focus === 'function')
      {
        target.focus();

        // Place the caret at the end if it's a text input.
        if (target.select && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA'))
        {
          let len = target.value ? target.value.length : 0;
          if (target.setSelectionRange)
          {
            try { target.setSelectionRange(len, len); } catch (err) { /* number/email inputs throw */ }
          }
        }
      }
    },
    0
  );
}

// ====================================================================
// CloseModal — splice the entry, remove the element from the DOM,
// run its onClose callback. Safe to call even if the element isn't
// on the stack.
// --------------------------------------------------------------------
export function CloseModal(element)
{
  if (!element)
  {
    return;
  }

  let onClose = null;
  let trapHandler = null;
  let previousFocus = null;

  for (let i = gModalStack.length - 1; i >= 0; i--)
  {
    if (gModalStack[i].element === element)
    {
      // A close GUARD runs before the entry is spliced, so a refusal
      // leaves the modal open and still registered. This is what lets a
      // surface keep its own close precondition — the editor's dirty
      // check — while still being a real modal: Escape reaches it
      // through `CloseTopModal`, which would otherwise remove the
      // overlay unconditionally and silently discard unsaved edits.
      //
      // The guard is expected to raise its own confirmation; it only
      // answers "may I close now?".
      if (typeof gModalStack[i].canClose === 'function'
        && !gModalStack[i].canClose())
      {
        return;
      }

      onClose = gModalStack[i].onClose;
      trapHandler = gModalStack[i].trapHandler;
      previousFocus = gModalStack[i].previousFocus;
      gModalStack.splice(i, 1);

      // A modal opened from inside this one (a menu action) inherits its focus target.
      for (let m of gModalStack)
      {
        if (m.previousFocus && element.contains(m.previousFocus))
        {
          m.previousFocus = previousFocus;
        }
      }
      break;
    }
  }

  // Remove the focus-trap listener so it can't leak or fire after close.
  if (trapHandler)
  {
    element.removeEventListener('keydown', trapHandler);
  }

  let backdrop = element.parentNode;

  // `remove()` is a no-op on a detached node, so calling it
  // unconditionally is safe — and gating it on `parentNode` meant a
  // modal that had already been detached was never marked closed.
  if (typeof element.remove === 'function')
  {
    element.remove();
  }

  if (backdrop && backdrop.classList && backdrop.classList.contains('PopupBackdrop'))
  {
    backdrop.remove();
  }

  // Return focus to whatever the user was on before the modal opened,
  // so keyboard context isn't lost. Skip if that element is gone.
  if (previousFocus && typeof previousFocus.focus === 'function'
    && document.contains(previousFocus))
  {
    try { previousFocus.focus(); } catch (err) { /* element may be unfocusable now */ }
  }

  if (typeof onClose === 'function')
  {
    try { onClose(); } catch (err) { /* swallow — modal is already gone */ }
  }

  // A live-watch refresh held back because a modal was open should not
  // wait out the 1s SyncFolderWatch poll once that modal is gone — the
  // condition just cleared, so apply it now.
  if (typeof FlushPendingWatchRefresh === 'function')
  {
    FlushPendingWatchRefresh();
  }
}

// ====================================================================
// CloseTopModal — pop and close the topmost registered modal.
// --------------------------------------------------------------------
export function CloseTopModal()
{
  if (!gModalStack.length)
  {
    return;
  }

  let top = gModalStack[gModalStack.length - 1];
  CloseModal(top.element);
}

// ====================================================================
// RAW-HTML SINK: `question` reaches innerHTML (via Popup) as markup.
//
// Not escaped here, for the same reason as ErrorPopup: prompts often
// contain deliberate markup. Prefer `InputPopup(html`Rename ${name}`)`,
// which escapes the interpolation and hands this function a raw-marked
// result. (`options.defaulttext` is escaped below regardless.)
// `options.extrahtml` (trusted markup) goes under the input, e.g. the
// deep-search filters.
export function InputPopup(question, onfinished, options)
{
  options = options || {};

  let defaulttext = EncodeEntities(options.defaulttext || '');

  // The prompt text is the input's only label — tie them together with
  // aria-labelledby rather than leaving the input unlabelled for a
  // screen reader (the title bar reads fine visually, but nothing
  // programmatic points from the field to it).
  let titleid = 'InputPopupTitle' + RandInt(1, 999999);

  let inputelement  = options.multiline
    ? `<textarea class="InputPopupInput" aria-labelledby="${titleid}" style="width: 100%; height: 6em;">${defaulttext}</textarea>`
    : `<input type="text" class="InputPopupInput" aria-labelledby="${titleid}" style="width: 100%" value="${defaulttext}">`;


  let popupclass  = Popup(
    `<div class="Pad50 Raised" style="border: 0.1em outset #aaa;">
      <div class="TitleBar" id="${titleid}">${HTMLString(question)}</div>
      <div class="Pad50">
        ${inputelement}
        ${options.extrahtml || ''}
        <div class="ButtonBar">
          <a class="Color3 InputPopupFinishedButton">${T('OK')}</a>
          <button type="button" data-action="popup.close">${T('Cancel')}</button>
        </div>
      </div>
    </div>`,
    { modal: true }
  );
  
  let inputel = E('.InputPopupInput');
  
  inputel.focus();
  
  OnEnter(
    inputel,
    function()
    {
      onfinished(E('.InputPopupInput').value);
      CloseThisPopup(popupclass);
    }
  );

  AddHandler(
    '.InputPopupFinishedButton',
    'click',
    function()
    {
      onfinished(E('.InputPopupInput').value);
      CloseThisPopup(popupclass);
    }
  );
}

// ====================================================================
// Dismiss one full-screen overlay: the caller's, or the topmost.
//
// `element` is optional — the delegated `fullscreen.exit` action passes
// the button that was pressed, and the overlay is that button's
// `.FullScreen` ancestor. With nothing passed, the TOPMOST overlay is
// the one to close.
//
// Topmost means the LAST `.FullScreen` in document order, because
// overlays are appended to <body> as they open. This used to be
// `E('.FullScreen')`, which is the FIRST — so with a rename or
// choose-folder overlay stacked above the slideshow, Escape closed the
// SLIDESHOW UNDERNEATH and left the dialog on screen over an empty
// page, with the user's next Escape closing the dialog they had been
// looking at all along.
export function ExitFullScreen(element)
{
  // Registered modals are a separate stack with its own dismissal
  // (CloseTopModal), and the global Escape handler in 99_main.js
  // consults it FIRST — so this function is only ever reached for the
  // bare overlays, and must not reach across into gModalStack itself.
  let fs = (element && element.closest) ? element.closest('.FullScreen') : null;

  if (!fs)
  {
    let all = Q('.FullScreen');
    fs      = all.length ? all[all.length - 1] : null;
  }

  // Not every caller checks first, and a double Esc used to throw on
  // `null.remove()`.
  if (!fs)
  {
    return;
  }

  // The slideshow leaves two timers running — the toolbar idle-hide and
  // the autoplay interval — and both outlive the overlay they drive.
  // The autoplay one is the dangerous half: a surviving interval keeps
  // calling ChangeImage over a removed DOM, so teardown is one call in
  // 09_slideshow.js rather than a growing list of clearTimeouts here.
  //
  // Gated on this overlay actually BEING the slideshow (it is the one
  // that owns a .FullScreenImage): a dialog stacked on top of a running
  // slideshow must not stop its autoplay on the way out.
  if (fs.querySelector('.FullScreenImage'))
  {
    SlideshowTeardown();
  }

  fs.remove();
}

// ====================================================================
function ShowElement(selector, display)
{
  // Fast path for a single Element — avoids the Q() wrapper + length-1
  // for-loop overhead for the per-element callers.
  if (selector && selector.nodeType)
  {
    selector.style.display  = display;
    return;
  }

  let elements  = Q(selector);

  for (let i = 0, l = elements.length; i < l; i++)
  {
    let item  = elements[i];

    if (!item)
    {
      continue;
    }

    item.style.display  = display;
  }
}

// Shared by the slideshow, the folder picker, the nearby-servers panel and
// every other full-screen overlay — all of which spelled it
// `onclick="ExitFullScreen()"`.
RegisterAction('fullscreen.exit', (e, el) => ExitFullScreen(el));
