// ====================================================================
// The First Setup category of the settings dialog: a checklist that
// opens one step at a time.
//
// Its fields are MIRRORS. The real inputs are the catalogue rows'
// `[data-key]` elements, which Save and the diff read; a second element
// with the same `data-key` would overwrite the first one's value with
// its own. So a field here carries `data-setup-key`, and the shell
// copies what is typed in one to the other.
// ====================================================================

import { T } from '../00b_i18n.js';
import { Q } from '../03_utils.js';
import { EncodeEntities } from '../04_dom.js';
import { FolderFieldHTML } from './12x_folder_picker.js';

export const SETTINGS_MIN_PASSWORD = 8;

// 24-unit line icons, drawn in the text colour.
const ICONS = {
  setup:        'M4 6.500l1.500 1.500L8.500 5M4 13l1.500 1.500l3-3M4 19.500L5.500 21l3-3M12 7h8M12 13.500h8M12 20h8',
  health:       'M3 12h4l3-7l4 14l3-7h4',
  all:          'M4 6h16M4 12h16M4 18h16',
  server:       'M4 5h16v6H4zM4 13h16v6H4zM7.500 8h.01M7.500 16h.01',
  passwords:    'M6 11h12v9H6zM8.500 11V8a3.500 3.500 0 0 1 7 0v3',
  capabilities: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4',
  search:       'M11 5a6 6 0 1 0 0 12a6 6 0 0 0 0-12M15.500 15.500L20 20',
  accounts:     'M12 4.500a3.500 3.500 0 1 0 0 7a3.500 3.500 0 0 0 0-7M5 20c.5-4 3-6 7-6s6.500 2 7 6',
  tokens:       'M8 11a4 4 0 1 0 0 8a4 4 0 0 0 0-8M11 12.500L19 4.500M16 7.500l3 3',
  fileonly:     'M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6',
  close:        'M6 6l12 12M18 6L6 18',
  check:        'M5 12.500l4.500 4.500L19 7.500',
  down:         'M7 10l5 5l5-5',
  eye:          'M2.500 12C5 7.500 8 6 12 6s7 1.500 9.500 6C19 16.500 16 18 12 18s-7-1.500-9.500-6M12 9.500a2.500 2.500 0 1 0 0 5a2.500 2.500 0 0 0 0-5',
};

export function SettingsIcon(name)
{
  return '<svg class="SettingsIcon" viewBox="0 0 24 24" aria-hidden="true"><path d="'
    + (ICONS[name] || '') + '"/></svg>';
}

// --------------------------------------------------------------------
/// Wraps a password input with its show/hide button.
export function SettingsSecretHTML(input)
{
  return '<span class="SettingsSecret">' + input
    + '<button type="button" class="SettingsReveal" aria-pressed="false" aria-label="'
    + EncodeEntities(T('Show password')) + '">' + SettingsIcon('eye') + '</button></span>';
}

// --------------------------------------------------------------------
/// How good a typed password is, as 0..4 bars and a sentence. Length
/// counts most; mixing kinds of characters adds one bar.
export function SettingsPasswordStrength(value)
{
  let length = [...value].length;

  if (!length) { return { bars: 0, text: T('Use at least 8 characters.') }; }

  if (length < SETTINGS_MIN_PASSWORD)
  {
    return { bars: 1, text: T('Too short. Use at least 8 characters.') };
  }

  let kinds = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter(function(re) { return re.test(value); }).length;
  let bars  = 1 + (length >= 12 ? 1 : 0) + (length >= 16 ? 1 : 0) + (kinds >= 3 ? 1 : 0);

  // One character repeated is long and still worthless.
  if (new Set(value).size < 5) { bars = 1; }

  return { bars: bars, text: [T('Weak'), T('Weak'), T('Fair'), T('Good'), T('Strong')][bars] };
}

// --------------------------------------------------------------------
// The steps. `core` ones make up the progress count; the others are
// choices, and leaving them alone is a finished setup too.
function SetupSteps(extra)
{
  return [
    { key: 'writepassword', core: 1, need: T('Required'), title: T('Set a write password'),
      text: T('Lets you upload, rename and delete files. Once any password is saved, everyone has to log in to see files.') },
    { key: 'shellpassword', core: 1, need: T('Recommended'), title: T('Set a shell password'),
      text: T('Opens these settings again after setup, and unlocks shell features.') },
    { key: 'readpassword', need: T('Optional'), title: T('Add a view-only password'),
      text: T('The read password. Share it with people who may see and download files but not change them.') },
    { key: 'serverroot', need: T('Optional'), title: T('Choose the shared folder'),
      text: T('The folder this server shows. A change applies after a restart.'), folder: 1,
      ph: extra.servedroot || '/path/to/files' },
  ];
}

function SetupStepHTML(step, last)
{
  let id    = 'SettingsSetup-' + step.key;
  let input = '<input id="' + id + '" type="' + (step.folder ? 'text' : 'password') + '"'
    + ' data-setup-key="' + step.key + '" autocomplete="' + (step.folder ? 'off' : 'new-password') + '"'
    + ' placeholder="' + EncodeEntities(step.ph || '') + '" aria-label="' + EncodeEntities(step.title) + '">';

  return '<li class="SettingsStep" data-step="' + step.key + '">'
    + '<button type="button" class="SettingsStepHead" aria-expanded="false" aria-controls="' + id + '-body">'
    + '<span class="SettingsStepMark">' + SettingsIcon('check') + '</span>'
    + '<span class="SettingsStepTitle">' + EncodeEntities(step.title) + '</span>'
    + '<span class="SettingsStepState" data-need="' + EncodeEntities(step.need) + '"></span>'
    + SettingsIcon('down')
    + '</button>'
    + '<div class="SettingsStepBody" id="' + id + '-body" hidden>'
    + '<p>' + EncodeEntities(step.text) + '</p>'
    + (step.folder ? FolderFieldHTML(input, step.key) : SettingsSecretHTML(input)
      + '<div class="SettingsStrength" aria-hidden="true"><i></i><i></i><i></i><i></i></div>'
      + '<div class="SettingsStrengthText" aria-live="polite"></div>')
    + '<button type="button" class="SettingsButton" data-setup-next="' + step.key + '">'
    + EncodeEntities(last ? T('Review changes') : T('Continue')) + '</button>'
    + '</div>'
    + '</li>';
}

export function SettingsSetupHTML(extra)
{
  let steps = SetupSteps(extra);

  return '<section class="SettingsSetup" data-group="setup">'
    + '<h3>' + EncodeEntities(T('First Setup')) + '</h3>'
    + '<p class="SettingsSetupSummary"></p>'
    + '<div class="SettingsProgress" aria-hidden="true"><i></i><i></i><i></i></div>'
    + '<ol>'
    + '<li class="SettingsStep done"><div class="SettingsStepHead">'
    + '<span class="SettingsStepMark">' + SettingsIcon('check') + '</span>'
    + '<span class="SettingsStepTitle">' + EncodeEntities(T('Server is running')) + '</span>'
    + '<span class="SettingsStepState">' + EncodeEntities(location.host) + '</span>'
    + '</div></li>'
    + steps.map(function(step, i) { return SetupStepHTML(step, i === steps.length - 1); }).join('')
    + '</ol>'
    + '</section>';
}

// --------------------------------------------------------------------
/// Opens one step and closes the rest; an empty key closes them all.
export function OpenSetupStep(key, focus)
{
  for (let li of Q('.SettingsStep[data-step]'))
  {
    let open = li.getAttribute('data-step') === key;

    li.classList.toggle('open', open);
    li.querySelector('.SettingsStepHead').setAttribute('aria-expanded', String(open));
    li.querySelector('.SettingsStepBody').hidden = !open;

    if (open && focus) { li.querySelector('input').focus(); }
  }
}

/// The step after `key`, or '' at the end.
export function NextSetupStep(key)
{
  let keys = Array.from(Q('.SettingsStep[data-step]'), function(li) { return li.getAttribute('data-step'); });

  return keys[keys.indexOf(key) + 1] || '';
}

// --------------------------------------------------------------------
/// Redraws the checklist from the real fields. `values` maps a key to
/// what its field holds now, `secretsset` lists the secrets the server
/// already has, `config` is the document as loaded.
export function RefreshSettingsSetup(values, secretsset, config)
{
  let complete = 1;
  let unsaved  = false;

  for (let li of Q('.SettingsStep[data-step]'))
  {
    let key    = li.getAttribute('data-step');
    let value  = values[key] || '';
    let input  = li.querySelector('input');
    let secret = key !== 'serverroot';
    let saved  = secret ? secretsset.indexOf(key) !== -1 : !!config[key];
    let typed  = secret ? !!value : value !== (config[key] || '');
    let done   = typed ? (!secret || [...value].length >= SETTINGS_MIN_PASSWORD) : saved;
    let state  = li.querySelector('.SettingsStepState');

    if (input.value !== value) { input.value = value; }
    if (secret) { input.placeholder = saved ? T('Set. Type a new one to replace it.') : ''; }

    li.classList.toggle('done', done);
    state.textContent = typed && done ? T('Ready to save') : (saved ? T('Set') : state.getAttribute('data-need'));

    if (done && (key === 'writepassword' || key === 'shellpassword')) { complete++; }
    if (typed) { unsaved = true; }

    if (secret)
    {
      let strength = SettingsPasswordStrength(value);

      li.querySelectorAll('.SettingsStrength i').forEach(function(bar, i)
      {
        bar.classList.toggle('on', i < strength.bars);
      });
      li.querySelector('.SettingsStrength').classList.toggle('weak', strength.bars === 1);
      li.querySelector('.SettingsStrengthText').textContent = value || !saved ? strength.text : '';
    }
  }

  Q('.SettingsProgress')[0].querySelectorAll('i').forEach(function(bar, i)
  {
    bar.classList.toggle('on', i < complete);
  });

  Q('.SettingsSetupSummary')[0].textContent = complete < 3
    ? T('Work through these steps, then save. You can leave the optional ones.')
    : (unsaved ? T('Ready. Save changes to finish.') : T('Setup is complete.'));

  let badge = Q('.SettingsRail a[data-group="setup"] span')[0];

  if (badge) { badge.textContent = complete + '/3'; }
}
