import { AppURL } from './00_globals.js';
import { T } from './00b_i18n.js';
import { ViewModeById } from './16a_viewmodes.js';
import { state } from './state.js';


// ====================================================================
// Persist transient UI state under the shiba.ui.* namespace.
// Tolerates missing/corrupt values and private-browsing localStorage
// throws by always falling back to the supplied default.
export function LoadUIState(key, defaultVal)
{
  try
  {
    let raw = window.localStorage.getItem('shiba.ui.' + key);

    if (raw === null || raw === undefined)
    {
      return defaultVal;
    }

    return JSON.parse(raw);
  } catch (e)
  {
    return defaultVal;
  }
}

// ====================================================================
export function SaveUIState(key, val)
{
  try
  {
    window.localStorage.setItem('shiba.ui.' + key, JSON.stringify(val));
  } catch (e)
  {
    // localStorage may be unavailable (private browsing, quota, etc.)
  }
}

// ====================================================================
// Dual-pane state lives in the URL so that a page refresh — or a copy-
// pasted link — reproduces exactly what was on screen: the URL pathname
// is the active pane's path, and the query string carries the rest
// (dual on/off, inactive path, which side is active, per-pane view
// modes). Only fields that diverge from the single-pane default are
// emitted so single-pane URLs stay clean.

// ====================================================================
// Encode a decoded path like '/Foo/My Folder' into a URL-safe pathname
// '/Foo/My%20Folder' by encoding each segment so '/' stays literal.
// currentpath is the decoded form (see 00_globals.js), so we must
// re-encode before round-tripping through history.replaceState.
function EncodePathForURL(path)
{
  if (!path || path === '/')
  {
    return '/';
  }
  return '/' + path.split('/').filter(s => s.length).map(encodeURIComponent).join('/');
}

// ====================================================================
export function BuildPaneQueryString()
{
  if (!state.gDualPane)
  {
    return '';
  }

  let params = ['dual=1'];
  params.push('other=' + encodeURIComponent(state.gOtherPath || '/'));

  if (state.gActiveSide === 'right')
  {
    params.push('active=right');
  }

  // Any mode other than the default is carried, not just 'icon' — a
  // refresh in Ledger or Chronicle would otherwise silently drop the
  // pane back to 'list', which reads as the view having been reset.
  if (state.filedisplaymode !== 'list')
  {
    params.push('view=' + encodeURIComponent(state.filedisplaymode));
  }

  if (state.gOtherDisplayMode !== 'list')
  {
    params.push('otherview=' + encodeURIComponent(state.gOtherDisplayMode));
  }

  return '?' + params.join('&');
}

// ====================================================================
// Keeps <title> in step with the active pane's folder. The initial page
// load gets its title from the server (page.shiba, same "{folder} —
// {hostname}" format), but folder navigation after that is client-side
// (LoadActivePane intercepts the click and pushes history rather than
// letting the browser re-request the page) — so without this, every tab
// was stuck on whatever folder was open when the page first loaded.
export function UpdateDocumentTitle(path)
{
  let trimmed = (path || '/').replace(/\/+$/, '');
  let parts   = trimmed.split('/');
  let folder  = parts[parts.length - 1] || T('Home');

  document.title = state.hostname ? `${folder} — ${state.hostname}` : folder;
}

// ====================================================================
// Rewrite the browser URL to reflect current pane state without
// triggering a navigation. Called after every dual-pane mutation
// (path change in either pane, swap, view toggle, enable/disable).
export function ApplyPaneStateToURL(pushHistory)
{
  try
  {
    let pathname = AppURL(EncodePathForURL(state.currentpath));
    let query    = BuildPaneQueryString();
    let url      = pathname + query + (window.location.hash || '');
    // No suppression flag here: pushState/replaceState never fire
    // popstate. A flag armed on every push was therefore only ever
    // consumed by the user's next REAL Back press, which it swallowed.
    if (pushHistory)
    {
      window.history.pushState(null, '', url);
    } else
    {
      window.history.replaceState(null, '', url);
    }
  } catch (e)
  {
    // replaceState/pushState can throw in sandboxed iframes; tolerate silently.
  }
}

// ====================================================================
// Pull dual-pane state out of window.location.search. Returns defaults
// when nothing is set so single-pane URLs read as { dual: 0, ... }.
export function ReadPaneStateFromURL()
{
  let out = { dual: 0, other: '/', active: 'left', view: 'list', otherview: 'list' };

  try
  {
    let params = new URLSearchParams(window.location.search);

    if (params.get('dual') === '1')
    {
      out.dual = 1;
    }

    let other = params.get('other');
    if (other !== null && other.length)
    {
      out.other = other;
    }

    if (params.get('active') === 'right')
    {
      out.active = 'right';
    }

    // Validated against the mode table rather than accepted as given:
    // an unknown ?view= from an older or newer build would otherwise
    // select a renderer that does not exist and paint an empty pane.
    let view = params.get('view');
    if (view && ViewModeById(view))
    {
      out.view = view;
    }

    let otherview = params.get('otherview');
    if (otherview && ViewModeById(otherview))
    {
      out.otherview = otherview;
    }
  } catch (e)
  {
  }

  return out;
}
