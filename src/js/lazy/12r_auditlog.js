import { RegisterAction } from '../00a_actions.js';
import { TimeDiffString } from '../03_utils.js';
import { EncodeEntities } from '../04_dom.js';
import { API } from '../05_api.js';
import { Popup } from '../06_popup.js';
import { RequireAuth } from '../08_sort_view.js';
import { state } from '../state.js';

// ====================================================================
// Activity log panel — who changed what, and when.
//
// Named accounts exist so a mutation can be attributed to a person, and
// the server has recorded that attribution for a while: into
// `shibafileserver.log`, interleaved with thumbnail failures and mDNS
// chatter, on a filesystem the person asking usually cannot reach. An
// attribution nobody can query is a smaller thing than it looks.
//
// The store and the scoping rules live in `src/features/audit.shiba`; this reads
// `/_fileapi/auditlog` and draws it. Two things it does NOT do, both
// deliberate:
//
//   * It does not poll. The trail is read after the fact — "who deleted
//     the quarterly folder" — not watched. A panel that refreshed on a
//     timer would be a second live-update mechanism next to
//     `/_fileapi/watch`, doing much less.
//   * It does not link the paths. They are root-relative strings
//     recorded at the time of the mutation, and most of them name
//     something that no longer exists — a link to a deleted file is a
//     404 dressed up as an affordance.
//
// This module owns: ShowAuditLog, AuditActorLabel, AuditPathSummary
// ====================================================================

// How many entries to ask for. The server clamps to its own ceiling and
// says how many it retains in total, so the panel can be honest about
// showing a window rather than everything.
const AUDIT_PAGE_SIZE = 200;

// ====================================================================
// Renders one entry's actor.
//
// The server writes `<shared:write>` for a caller using one of the three
// shared passwords and `token:<name>` for an API token; both are honest
// and both read badly in a table. Neither is rewritten into a name — an
// invented name would make the trail worse than an admitted gap — they
// are just given a shape a reader can scan.
function AuditActorLabel(who)
{
  who = String(who || '');

  if (who.startsWith('<shared:'))
  {
    return '🔑 ' + who.slice(8).replace('>', '') + ' password';
  }

  if (who.startsWith('token:'))
  {
    return '🤖 ' + who.slice(6);
  }

  if (who === '<anonymous>')
  {
    return '👤 anonymous';
  }

  return '👤 ' + who;
}

// ====================================================================
// Renders an entry's paths.
//
// The server keeps at most eight per entry plus the true total, so a
// ten-thousand-file delete is one row rather than ten thousand. Saying
// "and N more" is what stops that truncation from reading as the whole
// operation.
function AuditPathSummary(entry)
{
  let paths = Array.isArray(entry.paths) ? entry.paths : [];
  let total = entry.total || paths.length;

  if (!paths.length)
  {
    return '';
  }

  let shown = paths.map(EncodeEntities).join(', ');

  if (total > paths.length)
  {
    return `${shown} <span class="Dim">… and ${total - paths.length} more</span>`;
  }

  return shown;
}

// ====================================================================
export async function ShowAuditLog()
{
  if (!state.canwrite)
  {
    RequireAuth(function() { ShowAuditLog(); });
    return;
  }

  let response = await API('/_fileapi/auditlog', { limit: AUDIT_PAGE_SIZE });

  if (!response)
  {
    return;
  }

  let entries = response.entries || [];

  if (!entries.length)
  {
    Popup(
      `<div class="Pad50 whiteb Bordered Raised">
        <h2>Activity log</h2>
        <p>Nothing has been changed yet.</p>
      </div>`
    );
    return;
  }

  let rows = entries.map(function(entry)
  {
    return `<tr>
      <td class="AuditWhen">${EncodeEntities(TimeDiffString(entry.when))}</td>
      <td class="AuditWho">${EncodeEntities(AuditActorLabel(entry.who))}</td>
      <td class="AuditAction">${EncodeEntities(entry.action || '')}</td>
      <td class="AuditPaths">${AuditPathSummary(entry)}</td>
    </tr>`;
  });

  // "200 of 4 812" rather than a bare list, so the window is visible as
  // a window. A panel that silently showed the most recent 200 of
  // thousands would answer "it is not in the log" for something that is.
  let retained = response.retained || entries.length;
  let footer = (retained > entries.length)
    ? `Showing the ${entries.length} most recent of ${retained} recorded changes.`
    : `${entries.length} recorded change(s).`;

  Popup(
    `<div class="Pad50 whiteb Bordered Raised AuditPanel">
      <h2>Activity log</h2>
      <table class="Pad50 AuditTable">${rows.join('')}</table>
      <p class="Dim Pad50">${EncodeEntities(footer)}</p>
    </div>`
  );
}

RegisterAction('act.auditlog', () => ShowAuditLog());
