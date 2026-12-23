import { AppURL } from './00_globals.js';
import { T } from './00b_i18n.js';
import { HumanBytes } from './03_utils.js';
import { UpdateFolderStats } from './16_panes.js';
import { state } from './state.js';

// ====================================================================
// Per-account storage quota: "1.2 GB / 5.0 GB used" in the
// folder-stats line, from GET /_fileapi/quota.
//
// A background poll, so a plain fetch rather than API(): a refusal
// (signed out on a secured server) is not worth a toast, it just hides
// the line. Throttled, because it rides every listing load.
//
// This module owns:  gQuota, gQuotaFetchedAt, QUOTA_REFRESH_MS,
//                      RefreshQuota, QuotaStatsText
// ====================================================================

let gQuotaFetchedAt = 0;

const QUOTA_REFRESH_MS = 15000;

// --------------------------------------------------------------------
// Re-reads the quota at most every QUOTA_REFRESH_MS unless `force`,
// then redraws the stats line.
export async function RefreshQuota(force)
{
  if (!force && Date.now() - gQuotaFetchedAt < QUOTA_REFRESH_MS) { return; }

  gQuotaFetchedAt = Date.now();

  try
  {
    let response = await fetch(AppURL('/_fileapi/quota'), { cache: 'no-cache' });
    let json     = response.ok ? await response.json() : null;

    state.gQuota = (json && json.quota) ? json.quota : null;
  }
  catch (e)
  {
    state.gQuota = null;
  }

  if (typeof state.currentfiles !== 'undefined' && state.currentfiles)
  {
    let totalSize = state.currentfiles.reduce(function(sum, f) { return sum + (f.size || 0); }, 0);
    UpdateFolderStats(state.currentdirs.length, state.currentfiles.length, totalSize);
  }
}

// --------------------------------------------------------------------
// The suffix UpdateFolderStats appends, or '' with no quota.
export function QuotaStatsText()
{
  if (!state.gQuota || !(state.gQuota.limit > 0)) { return ''; }

  return ' · ' + HumanBytes(state.gQuota.used) + ' / ' + HumanBytes(state.gQuota.limit) + ' ' + T('used');
}
