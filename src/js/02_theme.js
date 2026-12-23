import { RegisterAction } from './00a_actions.js';
import { T } from './00b_i18n.js';
import { SaveUIState } from './01_state.js';
import { E } from './03_utils.js';
import { EncodeEntities } from './04_dom.js';
import { Parent, Popup } from './06_popup.js';


// ====================================================================
// Theme system — eight light + eight dark palettes, all defined in
// index.css under [data-theme="..."] selectors. Each entry below
// supplies the swatch colours for the picker's preview tile so the
// JS can render a representative card without parsing CSS at runtime.
// --------------------------------------------------------------------
var THEMES = [
  // Light themes ----------------------------------------------------
  { id: 'light-crimson',   name: 'Crimson',   group: 'light',
    bg: '#fff5f5', accent: '#c8102e', folder: '#f5c517', text: '#1a0808' },
  { id: 'light-tangerine', name: 'Tangerine', group: 'light',
    bg: '#fff8f0', accent: '#e85d04', folder: '#0e7490', text: '#2a1505' },
  { id: 'light-sunflower', name: 'Sunflower', group: 'light',
    bg: '#fffbe6', accent: '#d4a017', folder: '#6b21a8', text: '#2a2300' },
  { id: 'light-emerald',   name: 'Emerald',   group: 'light',
    bg: '#f0fff5', accent: '#008b3a', folder: '#ea580c', text: '#052610' },
  { id: 'light-cyan',      name: 'Cyan',      group: 'light',
    bg: '#ecfeff', accent: '#0891b2', folder: '#f59e0b', text: '#062028' },
  { id: 'light-sapphire',  name: 'Sapphire',  group: 'light',
    bg: '#f0f6ff', accent: '#1e40af', folder: '#f5c517', text: '#061f3a' },
  { id: 'light-violet',    name: 'Violet',    group: 'light',
    bg: '#faf5ff', accent: '#7c3aed', folder: '#f59e0b', text: '#1f0a3a' },
  { id: 'light-magenta',   name: 'Magenta',   group: 'light',
    bg: '#fff0f6', accent: '#c026d3', folder: '#16a34a', text: '#2a0a1e' },
  // Dark themes -----------------------------------------------------
  { id: 'dark-ember',      name: 'Ember',     group: 'dark',
    bg: '#1a0808', accent: '#ef4444', folder: '#f5c517', text: '#ffe5e5' },
  { id: 'dark-amber',      name: 'Amber',     group: 'dark',
    bg: '#1a0f00', accent: '#f97316', folder: '#06b6d4', text: '#ffefdc' },
  { id: 'dark-citrine',    name: 'Citrine',   group: 'dark',
    bg: '#1a1500', accent: '#facc15', folder: '#9333ea', text: '#fff8d8' },
  { id: 'dark-jade',       name: 'Jade',      group: 'dark',
    bg: '#001a08', accent: '#22c55e', folder: '#ea580c', text: '#d4f5e0' },
  { id: 'dark-aqua',       name: 'Aqua',      group: 'dark',
    bg: '#001818', accent: '#06b6d4', folder: '#f59e0b', text: '#cdf3f6' },
  { id: 'dark-cobalt',     name: 'Cobalt',    group: 'dark',
    bg: '#060f24', accent: '#3b82f6', folder: '#f5c517', text: '#e6efff' },
  { id: 'dark-amethyst',   name: 'Amethyst',  group: 'dark',
    bg: '#110522', accent: '#a855f7', folder: '#f59e0b', text: '#e8d8ff' },
  { id: 'dark-rose',       name: 'Rose',      group: 'dark',
    bg: '#1a0816', accent: '#ec4899', folder: '#16a34a', text: '#ffd9ed' }
];

var DEFAULT_THEME = 'dark-cobalt';

// Theme for a visitor who has not chosen one: the OS light/dark setting.
// Matches the pre-paint script in the page <head>.
export function OSThemeId()
{
  let dark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;

  return dark ? DEFAULT_THEME : 'light-sapphire';
}

// ====================================================================
// ApplyTheme — set <html data-theme="..."> and persist the choice.
// Called eagerly on page load and again from the picker on click.
// Real-time: because every visual property in index.css resolves
// through CSS custom properties, swapping the attribute repaints the
// whole UI without needing to re-render any DOM.
// --------------------------------------------------------------------
export function ApplyTheme(themeId, persist)
{
  // Validate against the registry; fall back to default if unknown.
  let found = false;
  for (let t of THEMES)
  {
    if (t.id === themeId)
    {
      found = true;
      break;
    }
  }
  if (!found)
  {
    themeId = DEFAULT_THEME;
  }

  document.documentElement.setAttribute('data-theme', themeId);

  if (persist !== false)
  {
    SaveUIState('theme', themeId);
  }
}

// ====================================================================
function CurrentThemeId()
{
  let t = document.documentElement.getAttribute('data-theme');
  return t || DEFAULT_THEME;
}

// ====================================================================
// ShowThemePicker — modal grid of all 16 swatches. Clicking a swatch
// applies the theme instantly (no reload, no close) so the user can
// audition each one. The active swatch gets a highlight ring; the
// modal stays open until Done is pressed.
// --------------------------------------------------------------------
export function ShowThemePicker()
{
  let lights = '';
  let darks  = '';

  for (let t of THEMES)
  {
    let card = `
<button type="button" class="LinkButton ThemeSwatch" data-themeid="${t.id}" data-action="theme.swatch">
  <div class="ThemeSwatchPreview" style="background-color: ${t.bg}">
    <div class="SwFolder" style="background-color: ${t.folder}"></div>
    <div class="SwFile"></div>
    <div class="SwAccent" style="background-color: ${t.accent}"></div>
  </div>
  <div class="ThemeSwatchLabel">${EncodeEntities(t.name)}</div>
</button>`;

    if (t.group === 'light')
    {
      lights += card;
    } else
    {
      darks += card;
    }
  }

  let popupclass = Popup(
    `<div class="ThemePicker Pad50">
      <div class="ThemePickerHeader">
        <h2>🎨 Choose a theme</h2>
        <button type="button" class="LinkButton" data-action="popup.close">${T('Done')}</button>
      </div>
      <div class="ThemePickerSection">
        <h3>Light themes</h3>
        <div class="ThemeSwatchGrid">${lights}</div>
      </div>
      <div class="ThemePickerSection">
        <h3>Dark themes</h3>
        <div class="ThemeSwatchGrid">${darks}</div>
      </div>
    </div>`,
    {
      width:      '46em',
      maxHeight:  '90vh'
    }
  );

  HighlightActiveThemeSwatch(popupclass);
}

// ====================================================================
function OnThemeSwatchClick(el)
{
  let id = el.getAttribute('data-themeid');
  if (!id)
  {
    return;
  }

  ApplyTheme(id, true);

  // Toggle .Active on swatches inside the picker modal so the
  // selection ring tracks the click. Walk the modal scope rather than
  // the whole document — the swatches in the slideshow help screen
  // (if any) shouldn't be affected.
  let modal = Parent(el, '.ThemePicker');
  if (modal)
  {
    HighlightActiveThemeSwatch(null, modal);
  }
}

// ====================================================================
function HighlightActiveThemeSwatch(popupclass, scopeEl)
{
  let scope = scopeEl;

  if (!scope && popupclass)
  {
    // Popup() already returns the selector with its leading '.'.
    scope = E(popupclass + ' .ThemePicker') || E(popupclass);
  }
  if (!scope)
  {
    scope = E('.ThemePicker');
  }
  if (!scope)
  {
    return;
  }

  let active = CurrentThemeId();
  let swatches = scope.querySelectorAll('.ThemeSwatch');
  for (let s of swatches)
  {
    if (s.getAttribute('data-themeid') === active)
    {
      s.classList.add('Active');
    } else
    {
      s.classList.remove('Active');
    }
  }
}

// ====================================================================
// Delegated actions for the markup above (see 00a_actions.js).
RegisterAction('theme.swatch', (e, el) => OnThemeSwatchClick(el));
