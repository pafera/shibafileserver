import { AppURL } from '../00_globals.js';
import { RegisterActions } from '../00a_actions.js';
import { T } from '../00b_i18n.js';
import { HumanBytes, Q, SplitFileName, StrCmp } from '../03_utils.js';
import { EncodeEntities, PromoteAnchorButtons } from '../04_dom.js';
import { API } from '../05_api.js';
import { CloseThisPopup, ErrorPopup, Parent, Popup } from '../06_popup.js';
import { SlideshowListingFor } from '../09_slideshow.js';
import { EntryPath, RowName } from '../16_panes.js';
import { DeCompressFile } from './12b_archive.js';
import { state } from '../state.js';

// ====================================================================
// An archive as a virtual folder.
//
// `/_fileapi/archivelist` names every entry; the server refuses an
// archive holding a link, device or unsafe name, as extraction would.
// Folders are derived from the names, since a zip need not list them.
// A text or image entry previews through `/_fileapi/archiveentry`
// (text is fetched and set as textContent, never markup); Extract hands
// the archive to the ordinary decompress job.

// The open archive: { href, name, entries, dir, popup }.
var gArchiveBrowse = null;

var ARCHIVE_PREVIEW_IMAGES = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'avif', 'bmp']);

// An entry name as a path: no leading `./`, no trailing `/`.
function ArchivePathOf(name)
{
  return String(name || '').replace(/^(\.\/)+/, '').replace(/\/+$/, '');
}

// The folders and files directly inside `dir` ('' is the top).
function ArchiveChildren(entries, dir)
{
  let prefix = dir ? dir + '/' : '';
  let dirs   = new Set();
  let files  = [];

  for (let entry of entries)
  {
    let path = ArchivePathOf(entry.name);

    if (!path || !path.startsWith(prefix)) { continue; }

    let rest  = path.substring(prefix.length);
    let slash = rest.indexOf('/');

    if (slash !== -1)        { dirs.add(rest.substring(0, slash)); }
    else if (entry.dir)      { dirs.add(rest); }
    else if (rest)           { files.push({ label: rest, name: entry.name, size: entry.size }); }
  }

  return {
    dirs:  Array.from(dirs).sort((a, b) => StrCmp(a, b, 1)),
    files: files.sort((a, b) => StrCmp(a.label, b.label, 1))
  };
}

function ArchiveEntryURL(href, entry)
{
  return AppURL('/_fileapi/archiveentry?path=' + encodeURIComponent(href)
    + '&entry=' + encodeURIComponent(entry));
}

export async function OpenArchiveBrowser(href, name)
{
  let info = await API('/_fileapi/archivelist', { filepath: href },
    { operationLabel: T('Opening the archive') });

  if (!info || !info.entries) { return; }

  let popup = Popup(
    '<div class="ArchiveBrowser Pad50" style="min-width:20em; max-width:90vw;"></div>',
    { closeonmouseout: 0, width: 'auto', extraclasses: 'ArchiveBrowserPopup' }
  );

  gArchiveBrowse = { href: href, name: name, entries: info.entries, dir: '', popup: popup };

  RenderArchiveBrowser();
}

function RenderArchiveBrowser()
{
  let browse = gArchiveBrowse;
  let box   = browse ? Q(browse.popup + ' .ArchiveBrowser')[0] : null;

  if (!box) { return; }

  let kids  = ArchiveChildren(browse.entries, browse.dir);
  let crumbs = ['<a data-action="archive.cd" data-dir="">🗂 ' + EncodeEntities(browse.name) + '</a>'];
  let walked = '';

  for (let part of (browse.dir ? browse.dir.split('/') : []))
  {
    walked = walked ? walked + '/' + part : part;
    crumbs.push('<a data-action="archive.cd" data-dir="' + EncodeEntities(walked) + '">'
      + EncodeEntities(part) + '</a>');
  }

  let rows = kids.dirs.map(function(d)
  {
    let target = browse.dir ? browse.dir + '/' + d : d;

    return '<a class="ArchiveRow ArchiveDir" data-action="archive.cd" data-dir="'
      + EncodeEntities(target) + '">📁 ' + EncodeEntities(d) + '</a>';
  }).concat(kids.files.map(function(f)
  {
    return '<a class="ArchiveRow ArchiveFile" data-action="archive.preview" data-entry="'
      + EncodeEntities(f.name) + '">📄 ' + EncodeEntities(f.label)
      + ' <span class="FloatRight Dim">' + EncodeEntities(HumanBytes(f.size)) + '</span></a>';
  })).join('');

  box.innerHTML =
    '<div class="TitleBar">' + crumbs.join(' / ') + '</div>'
    + '<div class="ArchiveRows" style="display:flex; flex-direction:column; max-height:55vh; overflow-y:auto;">'
    + (rows || '<div class="Pad50 Dim">' + EncodeEntities(T('Empty folder')) + '</div>')
    + '</div>'
    + '<div class="Pad50 Dim">' + browse.entries.length + ' ' + EncodeEntities(T('entries')) + '</div>'
    + '<div class="ButtonBar">'
    + (state.canwrite ? '<a class="Color3" data-action="archive.extract">📂 ' + EncodeEntities(T('Extract')) + '</a>' : '')
    + '<button type="button" data-action="popup.close">' + EncodeEntities(T('Close')) + '</button>'
    + '</div>';

  PromoteAnchorButtons(box);
}

async function PreviewArchiveEntry(entry)
{
  let browse = gArchiveBrowse;

  if (!browse) { return; }

  let url   = ArchiveEntryURL(browse.href, entry);
  let ext   = SplitFileName(ArchivePathOf(entry))[1].toLowerCase();
  let title = EncodeEntities(ArchivePathOf(entry));

  if (ARCHIVE_PREVIEW_IMAGES.has(ext))
  {
    Popup('<div class="Pad50"><div class="TitleBar">' + title + '</div>'
      + '<img class="ArchivePreviewImage" style="max-width:85vw; max-height:70vh;" src="' + EncodeEntities(url) + '">'
      + '<div class="ButtonBar"><button type="button" data-action="popup.close">' + EncodeEntities(T('Close')) + '</button></div></div>',
      { closeonmouseout: 0, width: 'auto' });
    return;
  }

  let resp;

  try
  {
    resp = await fetch(url);
  }
  catch (e)
  {
    ErrorPopup(EncodeEntities(e.message || String(e)));
    return;
  }

  if (!resp.ok)
  {
    let body = await resp.json().catch(() => null);

    ErrorPopup(EncodeEntities(body && body.errors ? body.errors.join(' · ') : 'HTTP ' + resp.status));
    return;
  }

  let text  = await resp.text();
  let popup = Popup('<div class="Pad50"><div class="TitleBar">' + title + '</div>'
    + '<pre class="ArchivePreviewText" style="max-width:85vw; max-height:65vh; overflow:auto; white-space:pre-wrap;"></pre>'
    + '<div class="ButtonBar"><button type="button" data-action="popup.close">' + EncodeEntities(T('Close')) + '</button></div></div>',
    { closeonmouseout: 0, width: 'auto' });
  let pre = Q(popup + ' .ArchivePreviewText')[0];

  if (pre) { pre.textContent = text; }
}

RegisterActions({
  'archive.cd': function(e, el)
  {
    if (!gArchiveBrowse) { return; }

    gArchiveBrowse.dir = el.getAttribute('data-dir') || '';
    RenderArchiveBrowser();
  },

  'archive.preview': function(e, el)
  {
    PreviewArchiveEntry(el.getAttribute('data-entry') || '');
  },

  'archive.extract': function(e, el)
  {
    let browse = gArchiveBrowse;

    if (!browse) { return; }

    CloseThisPopup(el);
    DeCompressFile([decodeURIComponent(browse.href)]);
  },

  // The row menu's "Browse": the archive the menu was raised over.
  'menu.browsearchive': function(e, el)
  {
    let row = Parent(state.currentelement, '.FileEntry');

    CloseThisPopup(el);

    if (!row) { return; }

    let listing = SlideshowListingFor(row);
    let name    = RowName(row);

    OpenArchiveBrowser(EntryPath(listing.basepath, name), name);
  }
});
