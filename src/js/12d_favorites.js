import { T } from './00b_i18n.js';
import { StrCmp } from './03_utils.js';
import { CancelBubble, EncodeEntities } from './04_dom.js';
import { API } from './05_api.js';
import { CloseThisPopup, Popup } from './06_popup.js';
import { Toast } from './07_search.js';
import { LoadActivePane, PaneNavigate } from './16_panes.js';
import { state } from './state.js';

// ====================================================================
// Favourites — the two separate features that share a word.
//
// `AddFavoriteFile` copies an actual file into the `/Favorites`
// subfolder (the slideshow's heart button). Everything else manages
// *folder bookmarks* in `shibafileserverfavorites.cfg`, shown in the
// toolbar star menu. They are unrelated mechanisms with confusable
// names, so they are documented together rather than found separately
// by whoever assumes one is the other.
// ====================================================================
// ====================================================================
export async function AddFavoriteFile()
{
  if (state.slideshowbook)
  {
    return;
  }

  let results = await API(
    '/_fileapi/addfavoritefile',
    {
      files:    [state.slideshowhrefs[state.slideshowposition]]
    }
  );

  if (results.errors)
  {
    Toast('Problem adding file to Favorites: ' + results.errors.toString());
  } else
  {
    Toast("Added file to Favorites!");
  }
}

// ====================================================================
// Folder bookmark menu — distinct from AddFavoriteFile() above, which
// copies a single file into a /Favorites subfolder. The Favorites
// toolbar button opens a menu with: an "+ Add current folder" entry,
// each saved folder (clicking navigates the active pane), and a 🗑
// delete chip on the right of each entry. State is persisted server-
// side via /_fileapi/favoritefolders.
export async function ShowFavoriteFoldersMenu(e, anchor, position)
{
  let resp = await API('/_fileapi/favoritefolders', { command: 'list' });

  let folders = (resp && Array.isArray(resp.favorites)) ? resp.favorites.slice() : [];
  folders.sort((a, b) => StrCmp(a, b, 1));

  // currentpath always holds the ACTIVE pane (see SwapPanes); gOtherPath is
  // the inactive pane. The active folder is currentpath regardless of side.
  let activepath = state.currentpath || '/';

  let alreadyfav = folders.indexOf(activepath) >= 0;

  let ls = ['<div class="ContextMenu FavoriteFoldersMenu">'];

  if (state.canwrite)
  {
    if (alreadyfav)
    {
      ls.push(`<a class="FavoriteFoldersAddRow Disabled">⭐ Current folder is already favorited</a>`);
    } else
    {
      ls.push(`<a class="FavoriteFoldersAddRow" data-action="favorites.addcurrent">➕ Add <span class="FavoriteFoldersAddPath">${EncodeEntities(activepath)}</span></a>`);
    }
  }

  if (folders.length == 0)
  {
    ls.push(`<a class="FavoriteFoldersEmpty Disabled">No favorite folders yet${state.canwrite ? '' : ' — login to add'}</a>`);
  } else
  {
    for (let p of folders)
    {
      let safe = EncodeEntities(p);
      let label = (p == '/') ? '🏠 /' : '📁 ' + safe;
      ls.push(
        `<a class="FavoriteFoldersRow" data-path="${safe}" data-action="favorites.go">`
          + `<span class="FavoriteFoldersRowLabel">${label}</span>`
          + (state.canwrite
              ? `<span class="FavoriteFoldersDelete" aria-label="Remove from favorites" title="Remove from favorites" data-action="favorites.remove" role="button">🗑</span>`
              : '')
        + `</a>`
      );
    }
  }

  ls.push('</div>');

  Popup(
    ls.join('\n'),
    {
      // Named, or a screen reader announces "dialog" and nothing else:
      // this menu carries no heading and no .TitleBar for Popup's
      // fallback to find.
      title:            T('Favorite folders'),
      parent:           anchor,
      position:         position || 'absolute',
      closeonmouseout:  1,
      // Size to the widest row rather than a fixed 20em, so a short
      // list is not padded with dead space and a long path is not
      // ellipsised to fit an arbitrary width. maxWidth keeps the popup
      // on screen: Popup() clamps `left` to `viewport.right - width -
      // 12`, so the 24px budget leaves a 12px margin each side — which
      // is also where the label's ellipsis takes over.
      width:            "max-content",
      maxWidth:         "calc(100vw - 24px)"
    }
  );

  CancelBubble(e);
}

// ====================================================================
export async function AddCurrentFolderToFavorites(path)
{
  // When called from the ChooseFolder picker with an explicit path,
  // use that; otherwise fall back to the active pane's currentpath.
  let activepath = (typeof path == 'string' && path)
    ? path
    : (state.currentpath || '/');

  let resp = await API('/_fileapi/favoritefolders', {
    command:  'add',
    path:     activepath
  });

  if (resp && resp.errors)
  {
    Toast('Could not add favorite: ' + resp.errors.toString());
  } else
  {
    Toast('Added ' + activepath + ' to favorites');
  }
}

// ====================================================================
export async function RemoveFavoriteFolder(deletechip, e)
{
  // The chip lives inside the parent .FavoriteFoldersRow whose click
  // handler navigates — stop the event so removing doesn't also load
  // the folder we're trying to forget.
  if (e)
  {
    e.stopPropagation();
    e.preventDefault();
  }

  let row  = deletechip.closest('.FavoriteFoldersRow');
  if (!row) return;

  let path = row.dataset.path;
  if (!path) return;

  let resp = await API('/_fileapi/favoritefolders', {
    command:  'remove',
    path:     path
  });

  if (resp && resp.errors)
  {
    Toast('Could not remove favorite: ' + resp.errors.toString());
    return;
  }

  // Drop the row in place so the open menu reflects the new state
  // without a flicker. If the list is now empty, swap in the placeholder.
  let menu = row.parentElement;
  row.remove();

  if (menu && !menu.querySelector('.FavoriteFoldersRow'))
  {
    let placeholder = document.createElement('a');
    placeholder.className = 'FavoriteFoldersEmpty Disabled';
    placeholder.textContent = 'No favorite folders yet';
    menu.appendChild(placeholder);
  }

  Toast('Removed ' + path + ' from favorites');
}

// ====================================================================
export function NavigateToFavoriteFolder(row, e)
{
  let path = row.dataset.path;
  if (!path) return;

  CloseThisPopup(row);

  if (state.gDualPane)
  {
    // Load into whichever pane is currently active.
    PaneNavigate(state.gActiveSide, path);
  } else
  {
    // Single-pane: navigate in place without a full reload.
    LoadActivePane(path);
  }

  if (e)
  {
    e.preventDefault();
    e.stopPropagation();
  }
}
