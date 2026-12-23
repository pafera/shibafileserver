import { E, IsArray, IsString, Q } from './03_utils.js';

// ====================================================================
// THE HTML escaper. There is deliberately only one.
//
// Keep it the only one: with two escapers a reviewer has to work out
// which one a template uses before they can judge it safe.
//
// It escapes the five characters that are special in HTML text and in
// quoted attribute values, and nothing else. It used to additionally
// numeric-escape every character outside [#-~ !], which meant every
// CJK filename and every emoji became entity soup — several times its
// original length, rebuilt on each repaint, for no safety gained: the
// document is UTF-8, so `文件.txt` is exactly as inert as `&#25991;…`.
//
// `&` must be replaced first or the ampersands introduced by the later
// replacements would be double-escaped.
//
// This is safe for text content and for QUOTED attribute values. It is
// NOT sufficient for an unquoted attribute (a space would end it), nor
// for a `javascript:`/`data:` URL, nor inside a <script> block — none
// of which this codebase generates.
export function EncodeEntities(str)
{
  if (!str)
  {
    return '';
  }

  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/'/g, '&apos;')
    .replace(/"/g, '&quot;');
}

// ====================================================================
// Tagged template that escapes every interpolation by default.
//
// Markup in this codebase is assembled as template strings and assigned
// to innerHTML at ~50 sites. EncodeEntities() is a solid escaper and was
// applied correctly everywhere it was needed — but correctness rested on
// a human remembering it at every one of those sites across 13 000 lines
// of JavaScript, and exactly one miss on a path that touches a filename
// is stored XSS.
//
// This inverts the default. Write:
//
//   el.innerHTML = html`<div class="Name">${entry.filename}</div>`;
//
// and the filename is escaped because that is what interpolation *does*
// here. There is no call to forget. To deliberately embed markup —
// a <br> between error lines, a pre-built row — wrap it:
//
//   html`<div>${raw(buildRowsHTML(entries))}</div>`
//
// which makes the unsafe path a five-character token that `grep -n raw(`
// finds in one pass. That is the real win: not that escaping is
// automatic, but that NOT escaping becomes visible.
//
// Arrays are joined with '' so `${rows.map(r => html`...`)}` works
// without a trailing .join(''), which is the shape most of these
// builders already have.

// ====================================================================
// Marks a string as already-safe markup, exempting it from escaping
// inside an html`` template. Every use is a deliberate assertion that
// the value is either literal or already escaped.
export function raw(markup)
{
  return { __shibaRawHTML: String(markup == null ? '' : markup) };
}

// ====================================================================
// Returns true for values produced by raw() or by a nested html``.
function IsRawMarkup(value)
{
  return value !== null
    && typeof value === 'object'
    && typeof value.__shibaRawHTML === 'string';
}

// ====================================================================
// The tagged template itself. Returns a raw-marked object so that
// nesting one html`` inside another does not double-escape.
export function html(strings, ...values)
{
  let out = strings[0];

  for (let i = 0; i < values.length; i++)
  {
    out += HTMLValue(values[i]) + strings[i + 1];
  }

  return raw(out);
}

// ====================================================================
// Renders one interpolated value: raw markup passes through, arrays are
// joined, everything else is escaped.
function HTMLValue(value)
{
  if (value === null || value === undefined || value === false)
  {
    // Render nothing rather than the literal strings "null"/"undefined",
    // which is what plain interpolation would have produced.
    return '';
  }

  if (IsRawMarkup(value))
  {
    return value.__shibaRawHTML;
  }

  if (IsArray(value))
  {
    return value.map(HTMLValue).join('');
  }

  return EncodeEntities(String(value));
}

// ====================================================================
// Unwraps an html`` result into a plain string for assignment to
// innerHTML or insertAdjacentHTML. Accepts a plain string too, so a
// call site can be converted incrementally.
export function HTMLString(value)
{
  return IsRawMarkup(value) ? value.__shibaRawHTML : String(value == null ? '' : value);
}

// ====================================================================
export function HTMLToDOM(markup)
{
  // Accepts an html`` result, a plain string, or an array of either.
  // The parameter used to be named `html`, which now shadows the tagged
  // template of that name — renamed so a future edit inside this
  // function reaches the template rather than the argument.
  if (IsArray(markup))
  {
    markup = markup.map(HTMLString).join('\n');
  }
  else
  {
    markup = HTMLString(markup);
  }

  let fragment = document.createRange().createContextualFragment(markup);

  PromoteAnchorButtons(fragment);

  return fragment;
}

// ====================================================================
// Give every href-less <a> that is really a button the semantics of one.
//
// This codebase spells most of its controls `<a class="Color3">Save</a>`
// — no href, a click handler bound by class or a `data-action`. To the
// platform that is not a link and not a button: it is unfocusable, so
// Tab skips it and Enter/Space do nothing. The visible consequence was
// in the popups built ONLY from such anchors: OpenModal's focus trap
// found zero focusables, and its `preventDefault()` on Tab then stranded
// the keyboard user inside a dialog they could neither operate nor
// leave.
//
// Rewriting all seventy-odd of them as <button> would mean re-tuning
// every rule that styles them, so instead they are promoted where the
// markup enters the DOM: tabindex makes them reachable, role="button"
// makes assistive tech announce them correctly, and the Enter/Space
// bridge in 00a_actions.js (which handles exactly `role="button"` on a
// non-native element) then activates them. One pass at the choke point
// covers every existing site and every future one.
//
// An anchor that already declares either attribute is left alone — the
// author said what they meant.
export function PromoteAnchorButtons(root)
{
  if (!root || typeof root.querySelectorAll !== 'function')
  {
    return;
  }

  for (let a of root.querySelectorAll('a:not([href])'))
  {
    if (!a.hasAttribute('tabindex'))
    {
      a.setAttribute('tabindex', '0');
    }

    if (!a.hasAttribute('role'))
    {
      a.setAttribute('role', 'button');
    }
  }
}

// ====================================================================
export function AddHTML(selector, html)
{
  return E(selector).appendChild(HTMLToDOM(html));
}

// ====================================================================
export function AddHandler(selector, events, func, options)
{
  let elements  = IsString(selector) ? Q(selector) : [selector];
  
  for (let i = 0, l = elements.length; i < l; i++)
  {
    if (!elements[i])
      continue;
    
    let eventnames  = events.split(' ');
    
    for (let j = 0, m = eventnames.length; j < m; j++)
    {
      elements[i].addEventListener(eventnames[j], func, options);
    }
  }
  
  return this;
}

// ====================================================================
export function CancelBubble(e)
{
  if (!e)
    return;
  
  if (e.stopPropagation) 
  {
    e.preventDefault();
    e.stopPropagation();
  } else 
  {
    e.cancelBubble = true;
  }
  
  return this;
}

// ====================================================================
export function ToParams(data)
{
  let params = [];
  
  for (let p in data)
  {
    if (data.hasOwnProperty(p))
    {
      let k = p, v = data[p];
      
      params.push(typeof v == "object"
      ? ToParams(v, k) :
      encodeURIComponent(k) + "=" + encodeURIComponent(v));
    }
  }
  return params.join("&");
}
