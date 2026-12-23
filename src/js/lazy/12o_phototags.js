import { RegisterActions } from '../00a_actions.js';
import { PluralWord, T } from '../00b_i18n.js';
import { E, Q } from '../03_utils.js';
import { EncodeEntities } from '../04_dom.js';
import { API } from '../05_api.js';
import { CloseModal, CloseThisPopup, OpenModal } from '../06_popup.js';
import { Toast } from '../07_search.js';
import { RequireAuth } from '../08_sort_view.js';
import { GetSelectedFilePaths } from '../10_fileops.js';
import { RefreshCurrentFolder, RowName } from '../16_panes.js';
import { state } from '../state.js';

// ====================================================================
// Photo tags and star ratings, and filtering a folder by them.
//
// `/_fileapi/photometa` already answers what the camera recorded — when,
// where, on what. This is the other half: what the person looking at the
// photos thinks of them, which is the half that turns a folder of 900
// phone photos from a list into something you can find anything in.
//
// Two surfaces, and the split matters:
//
//   • the editor, which is WRITE-gated and posts to /_fileapi/settags;
//   • the filter, which is READ-gated and reads /_fileapi/phototags.
//
// They are separate endpoints rather than one with an `action` field
// because the route policy table records one access tier per route, and
// a route that is READ for some bodies and WRITE for others cannot be
// stated truthfully in it. See `media::tags::settags`.
// ====================================================================

// The tag filter currently applied to the listing, or '' for none.
// Purely a display filter over what the server already returned — it
// hides rows, it does not change what was fetched, so clearing it is
// instant and cannot lose anything.
let gActiveTagFilter = '';

// The folder tag cache, gFolderTags, is declared in 00_globals.js:
// the slideshow resets it, and it is in index.js while this is not.

// --------------------------------------------------------------------
// Loads every tag record for the current folder.
//
// One request for the whole folder rather than one per photo: the
// gallery wants to draw a badge on every visible row, and a request per
// row is the thing that makes a folder of 900 photos unusable.
async function LoadFolderTags(folder)
{
  let results = await API('/_fileapi/phototags', {
    action: 'folder',
    folder: folder
  });

  state.gFolderTags = {
    folder: folder,
    photos: (results && results.photos) ? results.photos : {}
  };

  return state.gFolderTags.photos;
}

// --------------------------------------------------------------------
// The tag/rating editor for the current selection.
async function TagSelectedPhotos()
{
  let files = GetSelectedFilePaths();

  if (!files.length)
  {
    Toast('Select some photos to tag first.');
    return;
  }

  if (!state.canwrite)
  {
    RequireAuth(TagSelectedPhotos);
    return;
  }

  // What they already carry, so the dialog opens showing the truth
  // rather than an empty form that would silently look like "no tags".
  let current = await API('/_fileapi/phototags', {
    action: 'get',
    files:  files
  });

  let existing = (current && current.photos) ? current.photos : {};

  // Tags every selected file already has, versus tags only some have.
  // Showing them differently is the whole of what makes bulk tagging
  // safe: a chip that means "some of these" must not look like one that
  // means "all of these", or removing it removes tags from files the
  // user never looked at.
  let counts = {};
  let selectedcount = files.length;

  for (let path of files)
  {
    let record = existing[path];
    if (!record) continue;

    for (let tag of (record.tags || []))
    {
      counts[tag] = (counts[tag] || 0) + 1;
    }
  }

  let div = document.createElement('div');
  div.className = 'PhotoTagDialog';

  let chips = '';

  for (let tag of Object.keys(counts).sort())
  {
    let everyone = counts[tag] === selectedcount;

    chips +=
      '<span class="PhotoTagChip' + (everyone ? '' : ' Partial') + '" data-tag="' +
        EncodeEntities(tag) + '">' +
        EncodeEntities(tag) +
        (everyone ? '' : ' <span class="PhotoTagPartialCount">(' + counts[tag] + '/' + selectedcount + ')</span>') +
        ' <button class="PhotoTagRemove" title="Remove from all selected">×</button>' +
      '</span>';
  }

  div.innerHTML =
    '<h2>🏷 Tags &amp; Rating — ' + selectedcount + ' file(s)</h2>' +
    '<div class="PhotoTagExisting">' + (chips || '<em>No tags yet</em>') + '</div>' +
    '<label class="PhotoTagAddLabel">Add tags' +
      '<input type="text" class="PhotoTagInput" placeholder="beach, holiday, dog">' +
    '</label>' +
    '<p class="PhotoTagHint">Comma-separated. Case and spacing are normalized, so “Beach Day” and “beach  day” are one tag.</p>' +
    '<div class="PhotoTagRatingRow">' +
      '<span>Rating</span>' +
      '<div class="PhotoTagStars">' +
        '<button data-rating="0" title="Clear the rating">Leave</button>' +
        '<button data-rating="1">★</button>' +
        '<button data-rating="2">★★</button>' +
        '<button data-rating="3">★★★</button>' +
        '<button data-rating="4">★★★★</button>' +
        '<button data-rating="5">★★★★★</button>' +
      '</div>' +
    '</div>' +
    '<div class="PhotoTagActions">' +
      '<button class="BtnPhotoTagApply">Apply</button>' +
      '<button class="BtnPhotoTagCancel">' + T('Cancel') + '</button>' +
    '</div>';

  document.body.appendChild(div);

  let removals = [];
  // `null` means "do not touch the rating", which is NOT the same as 0
  // ("clear it"). Conflating them makes "tag these ten photos" also wipe
  // the stars somebody spent an evening assigning — the server draws the
  // same distinction with an absent `rating` field.
  let rating = null;

  for (let btn of div.querySelectorAll('.PhotoTagRemove'))
  {
    btn.addEventListener('click', function()
    {
      let chip = this.closest('.PhotoTagChip');
      if (!chip) return;

      removals.push(chip.getAttribute('data-tag'));
      chip.classList.add('Removing');
    });
  }

  for (let btn of div.querySelectorAll('.PhotoTagStars button'))
  {
    btn.addEventListener('click', function()
    {
      rating = parseInt(this.getAttribute('data-rating'), 10);

      for (let other of div.querySelectorAll('.PhotoTagStars button'))
      {
        other.classList.remove('Chosen');
      }

      this.classList.add('Chosen');
    });
  }

  div.querySelector('.BtnPhotoTagCancel').addEventListener('click', function()
  {
    CloseModal(div);
  });

  div.querySelector('.BtnPhotoTagApply').addEventListener('click', async function()
  {
    let typed = div.querySelector('.PhotoTagInput').value;

    let additions = typed
      .split(',')
      .map(function(t) { return t.trim(); })
      .filter(function(t) { return t.length > 0; });

    CloseModal(div);

    let payload = {
      action:     'set',
      files:      files,
      addtags:    additions,
      removetags: removals
    };

    if (rating !== null)
    {
      payload.rating = rating;
    }

    let results = await API('/_fileapi/settags', payload);

    if (results)
    {
      // The folder cache is now wrong, and the filter bar reads it.
      state.gFolderTags = { folder: null, photos: {} };
      Toast('Tags updated');

      if (results.skippedtags > 0)
      {
        Toast(
          `${results.skippedtags} ${PluralWord(results.skippedtags, 'tag', 'tags')} ` +
            T('skipped — a file already has the maximum number of tags'),
          5000,
          'error'
        );
      }

      await RefreshCurrentFolder();
    }
  });

  OpenModal(div);
  div.querySelector('.PhotoTagInput').focus();
}

// --------------------------------------------------------------------
// The tag filter: every tag in use under this folder, with counts.
async function ShowTagFilter()
{
  let folder = state.currentpath.replace(/\/+$/, '') || '/';

  let results = await API('/_fileapi/phototags', {
    action: 'alltags',
    folder: folder
  });

  let tags = (results && results.tags) ? results.tags : {};
  let names = Object.keys(tags).sort();

  let div = document.createElement('div');
  div.className = 'PhotoTagFilterDialog';

  let rows = '';

  for (let tag of names)
  {
    rows +=
      '<a class="PhotoTagFilterRow' + (tag === gActiveTagFilter ? ' Active' : '') + '"' +
        ' data-tag="' + EncodeEntities(tag) + '">' +
        '<span class="PhotoTagFilterName">' + EncodeEntities(tag) + '</span>' +
        '<span class="PhotoTagFilterCount">' + tags[tag] + '</span>' +
      '</a>';
  }

  div.innerHTML =
    '<h2>🏷 Filter by tag</h2>' +
    (names.length
      ? '<div class="PhotoTagFilterList">' + rows + '</div>'
      : '<p><em>Nothing under this folder is tagged yet.</em></p>') +
    '<div class="PhotoTagActions">' +
      '<button class="BtnPhotoTagClear">Show everything</button>' +
      '<button class="BtnPhotoTagCancel">' + T('Close') + '</button>' +
    '</div>';

  document.body.appendChild(div);

  for (let row of div.querySelectorAll('.PhotoTagFilterRow'))
  {
    row.addEventListener('click', async function()
    {
      gActiveTagFilter = this.getAttribute('data-tag');
      CloseModal(div);
      await ApplyTagFilter();
    });
  }

  div.querySelector('.BtnPhotoTagClear').addEventListener('click', async function()
  {
    gActiveTagFilter = '';
    CloseModal(div);
    await ApplyTagFilter();
  });

  div.querySelector('.BtnPhotoTagCancel').addEventListener('click', function()
  {
    CloseModal(div);
  });

  OpenModal(div);
}

// --------------------------------------------------------------------
// Hides rows that do not carry the active tag.
//
// A display filter over the rows already rendered, not a re-fetch. That
// keeps it instant, keeps `gSelection` and the virtualizer untouched,
// and means clearing the filter cannot fail — which matters, because a
// filter that can get stuck looks exactly like files having gone
// missing.
async function ApplyTagFilter()
{
  let folder = state.currentpath.replace(/\/+$/, '') || '/';
  let banner = E('.TagFilterBanner');

  if (!gActiveTagFilter)
  {
    for (let row of Q('.FileList .FileEntry'))
    {
      row.classList.remove('TagFiltered');
    }

    if (banner)
    {
      banner.remove();
    }

    return;
  }

  let photos = (state.gFolderTags.folder === folder)
    ? state.gFolderTags.photos
    : await LoadFolderTags(folder);

  let shown = 0;

  for (let row of Q('.FileList .FileEntry'))
  {
    let name = RowName(row);
    let record = photos[name];
    let matches = record && (record.tags || []).indexOf(gActiveTagFilter) >= 0;

    row.classList.toggle('TagFiltered', !matches);

    if (matches)
    {
      shown++;
    }
  }

  // Say what is being hidden, and offer the way out in the same place.
  // A filter with no visible indicator is indistinguishable from files
  // having disappeared, which is the single worst thing a file listing
  // can look like.
  if (!banner)
  {
    banner = document.createElement('div');
    banner.className = 'TagFilterBanner';

    let list = E('.FileList');

    if (list && list.parentNode)
    {
      list.parentNode.insertBefore(banner, list);
    }
  }

  banner.innerHTML =
    '🏷 Showing ' + shown + ' file(s) tagged “' + EncodeEntities(gActiveTagFilter) + '” ' +
    '<button data-action="tags.clearfilter">Show everything</button>';
}

RegisterActions({
  'menu.tagphotos':   function(e, el) { TagSelectedPhotos(); CloseThisPopup(el); },
  'menu.filtertags':  function(e, el) { ShowTagFilter(); CloseThisPopup(el); },
  'tags.clearfilter': function() { gActiveTagFilter = ''; ApplyTagFilter(); },
});
