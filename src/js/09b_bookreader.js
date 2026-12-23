import { AppURL } from './00_globals.js';
import { RegisterActions } from './00a_actions.js';
import { T } from './00b_i18n.js';
import { E, SplitFileName } from './03_utils.js';
import { EncodeEntities, HTMLToDOM } from './04_dom.js';
import { API } from './05_api.js';
import { CloseThisPopup, Parent } from './06_popup.js';
import { SlideshowListingFor, StartSlideShow } from './09_slideshow.js';
import { EntryPath, RowName } from './16_panes.js';
import { state } from './state.js';

// ====================================================================
// CBZ / EPUB reader.
//
// A CBZ opens as an image sequence in the slideshow: its pages (natural
// order, from `/_fileapi/bookinfo`) become the slideshow's hrefs, each a
// `/_fileapi/bookentry` URL. `window.slideshowbook` marks that mode, so
// the per-file controls (rate, delete, edit, favorite, save rotation)
// stand down — a page is not a file.
//
// An EPUB opens in a reader overlay of its own. Each spine chapter is
// fetched as TEXT and rebuilt node by node from a strict allowlist —
// the Markdown preview's rule: build nodes, never insert markup. No
// script, style, form, frame or media survives; no attribute is copied
// except an image's source, which is resolved inside the book and
// pointed at the entry route, and table spans. DOMParser documents are
// inert, so nothing in the chapter runs or loads while it is parsed.

var BOOK_EXTENSIONS = new Set(['cbz', 'epub']);

// The open EPUB: { href, title, chapters, index }.
var gEpub = null;

// Guards against a slow chapter painting over the one the user moved to.
var gEpubSeq = 0;

export function IsBookName(name)
{
  return BOOK_EXTENSIONS.has(SplitFileName(String(name || ''))[1].toLowerCase());
}

// Archives `/_fileapi/archivelist` can open without extracting.
export function IsBrowsableArchiveName(name)
{
  return /\.(zip|tar|tar\.gz|tgz)$/i.test(String(name || ''));
}

// The entry route for one entry of the book at `bookhref` (an encoded
// path, as the slideshow keeps them). AppURL is applied on display.
export function BookEntryURL(bookhref, entry)
{
  return '/_fileapi/bookentry?path=' + encodeURIComponent(bookhref)
    + '&entry=' + encodeURIComponent(entry);
}

export async function OpenBook(bookhref)
{
  let info = await API('/_fileapi/bookinfo', { filepath: bookhref }, { operationLabel: T('Opening the book') });

  if (!info)
  {
    return;
  }

  if (info.kind === 'cbz')
  {
    state.slideshowhrefs    = info.pages.map(p => BookEntryURL(bookhref, p));
    state.slideshowposition = 0;
    state.slideshowbook     = 1;
    StartSlideShow();
    return;
  }

  OpenEpub(bookhref, info);
}

// Keys the slideshow must not act on for a comic page.
export function SlideshowBookKeyBlocked(key)
{
  return !!state.slideshowbook && ['ArrowUp', 'f', 'e', '1', '2', '3', '4', '5'].includes(key);
}

// ====================================================================
// EPUB reader.
function OpenEpub(bookhref, info)
{
  gEpub = { href: bookhref, title: info.title || '', chapters: info.chapters || [], index: 0 };

  document.body.appendChild(
    HTMLToDOM(
      `<div class="FullScreen EpubReader">
        <div class="EpubBar">
          <a class="EpubNav" data-action="epub.prev" title="${EncodeEntities(T('Previous chapter'))}">‹</a>
          <span class="EpubTitle"></span>
          <span class="EpubPosition"></span>
          <a class="EpubNav" data-action="epub.next" title="${EncodeEntities(T('Next chapter'))}">›</a>
          <a class="EpubNav" data-action="fullscreen.exit" title="${EncodeEntities(T('Close'))}">✕</a>
        </div>
        <div class="EpubPage" role="document" tabindex="0"></div>
      </div>`
    )
  );

  E('.EpubTitle').textContent = gEpub.title;

  EpubShowChapter(0);
}

async function EpubShowChapter(index)
{
  let page = E('.EpubPage');

  if (!gEpub || !page || index < 0 || index >= gEpub.chapters.length)
  {
    return;
  }

  let seq     = ++gEpubSeq;
  let chapter = gEpub.chapters[index];
  let href    = gEpub.href;

  gEpub.index = index;
  E('.EpubPosition').textContent = (index + 1) + ' / ' + gEpub.chapters.length;

  let text = '';

  try
  {
    let response = await fetch(AppURL(BookEntryURL(href, chapter)), { credentials: 'same-origin' });

    if (!response.ok)
    {
      throw new Error('HTTP ' + response.status);
    }

    text = await response.text();
  }
  catch (err)
  {
    if (seq === gEpubSeq)
    {
      page.textContent = T('Could not read this chapter') + ': ' + err.message;
    }
    return;
  }

  if (seq !== gEpubSeq)
  {
    return;
  }

  let parser = new DOMParser();
  let parsed = parser.parseFromString(text, 'application/xhtml+xml');

  // Tag soup is common in real EPUBs; the HTML parser is just as inert.
  if (parsed.getElementsByTagName('parsererror').length)
  {
    parsed = parser.parseFromString(text, 'text/html');
  }

  let source = parsed.body || parsed.documentElement;

  page.textContent = '';
  page.appendChild(
    EpubSanitize(source, document, {
      chapter:  chapter,
      imageURL: entry => AppURL(BookEntryURL(href, entry)),
    })
  );
  page.scrollTop = 0;
}

export function EpubHotkey(e)
{
  if (!gEpub)
  {
    return;
  }

  if (e.key === 'ArrowRight')
  {
    EpubShowChapter(gEpub.index + 1);
  }
  else if (e.key === 'ArrowLeft')
  {
    EpubShowChapter(gEpub.index - 1);
  }
}

// ====================================================================
// The sanitizer. Pure over a node-like source tree and a document-like
// factory, so the unit test can drive it without a browser.

// Kept as themselves.
var EPUB_KEEP = new Set([
  'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'em', 'strong', 'b', 'i', 'u', 's',
  'sub', 'sup', 'small', 'br', 'hr', 'blockquote', 'pre', 'code', 'ul', 'ol', 'li',
  'dl', 'dt', 'dd', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'caption',
  'figure', 'figcaption', 'span', 'div',
]);

// Sectioning, kept as a plain block.
var EPUB_AS_DIV = new Set(['section', 'article', 'aside', 'header', 'footer', 'main', 'nav', 'body', 'center']);

// Dropped with everything inside them.
var EPUB_DROP = new Set([
  'script', 'style', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet', 'link',
  'meta', 'base', 'head', 'title', 'form', 'input', 'button', 'select', 'textarea',
  'option', 'video', 'audio', 'source', 'track', 'canvas', 'noscript', 'template',
  'math', 'portal', 'foreignobject',
]);

// Deepest nesting rebuilt; below it content is dropped.
var EPUB_MAX_DEPTH = 64;

var XLINK_NS = 'http://www.w3.org/1999/xlink';

// An image or link target inside the book, resolved against the chapter's
// entry name — the server's `resolve_book_href` rule. Null for anything
// absolute, with a scheme, or above the archive root.
export function ResolveBookHref(base, href)
{
  let raw = String(href || '').split('#')[0];

  try
  {
    raw = decodeURIComponent(raw);
  }
  catch (e)
  {
    return null;
  }

  if (!raw || raw[0] === '/' || raw[0] === '\\' || raw.split('/')[0].includes(':'))
  {
    return null;
  }

  let parts = String(base || '').split('/');

  parts.pop();

  for (let part of raw.split('/'))
  {
    if (part === '' || part === '.')
    {
      continue;
    }

    if (part === '..')
    {
      if (!parts.length)
      {
        return null;
      }

      parts.pop();
      continue;
    }

    parts.push(part);
  }

  let joined = parts.filter(p => p).join('/');

  return joined || null;
}

function EpubTagName(node)
{
  return String(node.localName || node.nodeName || '').toLowerCase();
}

// Returns a new <div> holding the rebuilt children of `source`.
export function EpubSanitize(source, doc, ctx)
{
  let out = doc.createElement('div');

  out.className = 'EpubChapter';
  EpubAppendChildren(source, out, doc, ctx, 0);

  return out;
}

function EpubAppendChildren(source, out, doc, ctx, depth)
{
  if (depth > EPUB_MAX_DEPTH)
  {
    return;
  }

  for (let child of Array.from(source.childNodes || []))
  {
    // Text and CDATA, as text.
    if (child.nodeType === 3 || child.nodeType === 4)
    {
      out.appendChild(doc.createTextNode(child.nodeValue || ''));
      continue;
    }

    // Comments, processing instructions and the rest carry nothing.
    if (child.nodeType !== 1)
    {
      continue;
    }

    let tag = EpubTagName(child);

    if (EPUB_DROP.has(tag))
    {
      continue;
    }

    if (tag === 'img' || tag === 'image')
    {
      EpubAppendImage(child, out, doc, ctx);
      continue;
    }

    // Vector markup: only the raster images it places (a cover wrapper).
    if (tag === 'svg')
    {
      EpubAppendSvgImages(child, out, doc, ctx, depth + 1);
      continue;
    }

    let el;

    if (EPUB_KEEP.has(tag))
    {
      el = doc.createElement(tag);

      if (tag === 'td' || tag === 'th')
      {
        for (let span of ['colspan', 'rowspan'])
        {
          let v = child.getAttribute && child.getAttribute(span);

          if (v && /^\d{1,3}$/.test(v))
          {
            el.setAttribute(span, v);
          }
        }
      }
    }
    else if (EPUB_AS_DIV.has(tag))
    {
      el = doc.createElement('div');
    }
    else if (tag === 'a')
    {
      // The text of a link, never the link.
      el = doc.createElement('span');
    }
    else
    {
      // Unknown element: keep its content, lose the element.
      EpubAppendChildren(child, out, doc, ctx, depth + 1);
      continue;
    }

    EpubAppendChildren(child, el, doc, ctx, depth + 1);
    out.appendChild(el);
  }
}

function EpubAppendSvgImages(source, out, doc, ctx, depth)
{
  if (depth > EPUB_MAX_DEPTH)
  {
    return;
  }

  for (let child of Array.from(source.childNodes || []))
  {
    if (child.nodeType !== 1)
    {
      continue;
    }

    if (EpubTagName(child) === 'image')
    {
      EpubAppendImage(child, out, doc, ctx);
    }
    else
    {
      EpubAppendSvgImages(child, out, doc, ctx, depth + 1);
    }
  }
}

function EpubAppendImage(node, out, doc, ctx)
{
  let get = name => (node.getAttribute ? node.getAttribute(name) : null);
  let src = get('src') || get('href') || get('xlink:href')
    || (node.getAttributeNS ? node.getAttributeNS(XLINK_NS, 'href') : null);
  let entry = ResolveBookHref(ctx.chapter, src);

  if (!entry)
  {
    return;
  }

  let img = doc.createElement('img');

  img.className = 'EpubImage';
  img.setAttribute('src', ctx.imageURL(entry));
  img.setAttribute('alt', String(get('alt') || ''));

  out.appendChild(img);
}

RegisterActions({
  'epub.prev':     () => gEpub && EpubShowChapter(gEpub.index - 1),
  'epub.next':     () => gEpub && EpubShowChapter(gEpub.index + 1),
  'menu.readbook': (e, el) => { ReadBookFromRow(); CloseThisPopup(el); },
});

// The row menu's "Read": the book the menu was raised over.
function ReadBookFromRow()
{
  let row = Parent(state.currentelement, '.FileEntry');

  if (!row)
  {
    return;
  }

  let listing = SlideshowListingFor(row);

  OpenBook(EntryPath(listing.basepath, RowName(row)));
}
