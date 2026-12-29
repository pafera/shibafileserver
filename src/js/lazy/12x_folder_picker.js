// ====================================================================
// The folder picker behind the settings dialog's Browse buttons.
//
// It walks the SERVER's file system, not this computer's: the shared
// folder is a path on the machine the server runs on, and a browser's
// own file dialog can neither see that nor give out a full path.
// ====================================================================

import { T } from '../00b_i18n.js';
import { Q } from '../03_utils.js';
import { AddHandler, EncodeEntities } from '../04_dom.js';
import { API } from '../05_api.js';
import { CloseThisPopup, Popup } from '../06_popup.js';
import { state } from '../state.js';

const FOLDER_ICON = '<svg class="SettingsIcon" viewBox="0 0 24 24" aria-hidden="true">'
  + '<path d="M3 6h6l2 2.500h10V19H3z"/></svg>';

/// An input with a Browse button beside it. `target` is the `data-key`
/// of the setting the chosen folder goes to.
export function FolderFieldHTML(input, target)
{
  // The server lists folders only for whoever may change this setting.
  if (!state.canshell && !(state.firstrun && state.localsetup)) { return input; }

  return '<span class="SettingsFolderField">' + input
    + '<button type="button" class="SettingsButton" data-browse-key="' + EncodeEntities(target) + '">'
    + EncodeEntities(T('Browse…')) + '</button></span>';
}

// --------------------------------------------------------------------
/// Opens the picker at `start`, or at the served folder when `start` is
/// empty or cannot be opened, and calls `onchoose` with the full path.
export function ChooseServerFolder(start, onchoose)
{
  let here   = null;
  let asked  = 0;
  let popupclass = Popup(
    '<div class="SettingsShell FolderPicker">'
    + '<header class="SettingsHeader"><h2>' + EncodeEntities(T('Choose the shared folder')) + '</h2></header>'
    + '<div class="FolderPickerBar">'
    + '<button type="button" class="SettingsButton FolderPickerUp">' + EncodeEntities(T('Up')) + '</button>'
    + '<button type="button" class="SettingsButton FolderPickerHome">' + EncodeEntities(T('Home')) + '</button>'
    + '<input type="text" class="FolderPickerPath" spellcheck="false" autocomplete="off" aria-label="'
    + EncodeEntities(T('Folder path')) + '">'
    + '</div>'
    + '<div class="FolderPickerError" role="alert" hidden></div>'
    + '<div class="FolderPickerList" aria-label="' + EncodeEntities(T('Folders')) + '"></div>'
    + '<footer class="SettingsSaveBar">'
    + '<label class="FolderPickerHidden"><input type="checkbox"> ' + EncodeEntities(T('Show hidden folders')) + '</label>'
    + '<button type="button" class="SettingsButton" data-action="popup.close">' + EncodeEntities(T('Cancel')) + '</button>'
    + '<button type="button" class="SettingsButton primary FolderPickerChoose" disabled>'
    + EncodeEntities(T('Use this folder')) + '</button>'
    + '</footer>'
    + '</div>',
    {
      extraclasses:    'SettingsEditorPopup',
      closeonmouseout: 0,
      width:           'min(calc(100vw - 2em), 40em)',
      height:          'min(86vh, 36em)',
      maxHeight:       '86vh',
      overflowY:       'hidden'
    }
  );

  let Find = function(selector) { return Q(popupclass + ' ' + selector)[0]; };

  let path   = Find('.FolderPickerPath');
  let list   = Find('.FolderPickerList');
  let error  = Find('.FolderPickerError');
  let hidden = Find('.FolderPickerHidden input');
  let choose = Find('.FolderPickerChoose');
  let up     = Find('.FolderPickerUp');

  function Draw()
  {
    let names = here.folders.filter(function(name) { return hidden.checked || name[0] !== '.'; });

    list.innerHTML = names.map(function(name)
    {
      return '<button type="button" data-folder="' + EncodeEntities(name) + '">' + FOLDER_ICON
        + '<span>' + EncodeEntities(name) + '</span></button>';
    }).join('')
      + (names.length ? '' : '<p>' + EncodeEntities(T('No folders in here.')) + '</p>')
      + (here.truncated ? '<p>' + EncodeEntities(T('Too many folders to list. Type the path above instead.')) + '</p>' : '');
  }

  // Moves to `to`. A folder that cannot be opened says so and leaves the
  // list where it was.
  async function Go(to, fallback)
  {
    let mine   = ++asked;
    let answer = await API('/_fileapi/browsefolders', { path: to }, { quiet: 1 });

    // Closed, or a later click has overtaken this answer.
    if (mine !== asked || !list.isConnected) { return; }

    if (!answer)
    {
      if (fallback) { Go('', false); return; }

      error.textContent = state.gLastErrorMessage || T('Could not open that folder.');
      error.hidden      = false;
      return;
    }

    here            = answer;
    path.value      = answer.path;
    error.hidden    = true;
    up.disabled     = !answer.parent;
    choose.disabled = false;
    list.scrollTop  = 0;
    // The end of a long path is the part that says where this is.
    path.scrollLeft = path.scrollWidth;
    Draw();
  }

  AddHandler(list, 'click', function(e)
  {
    let button = e.target.closest('[data-folder]');

    if (button) { Go(here.path.replace(/\/$/, '') + '/' + button.getAttribute('data-folder')); }
  });

  AddHandler(up, 'click', function() { Go(here.parent); });
  AddHandler(Find('.FolderPickerHome'), 'click', function() { Go('~'); });
  AddHandler(hidden, 'change', function() { if (here) { Draw(); } });

  // A typed path has to be opened before it can be used, so what is
  // chosen is always a folder the server has just read.
  AddHandler(path, 'input', function() { choose.disabled = !here || path.value !== here.path; });
  AddHandler(path, 'keydown', function(e)
  {
    if (e.key !== 'Enter') { return; }

    e.preventDefault();
    Go(path.value);
  });

  AddHandler(choose, 'click', function()
  {
    onchoose(here.path);
    CloseThisPopup(popupclass);
  });

  Go(start, !!start);
}
