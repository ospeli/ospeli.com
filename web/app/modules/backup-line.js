// The backup line (ospeli/ospeli#399): on a phone on its own, this browser's storage is the only
// copy of what was entered here, and an export is the only backup. The role's first screen says so
// in one plain line when there is something entered on this phone and no export from the last
// NUDGE_DAYS days, with a link to Me, Data and audit. People decide: nothing is exported for them,
// and nothing is sent or notified. Never on a phone linked to its site's server (backups are made
// there), and never for the example site's own data.
import { h } from './ui.js';

export const NUDGE_DAYS = 7; // the Data page's own nudge (modules/data.js)

// Trail entries a person makes that set the phone up or save a copy, and enter no data.
const NOT_ENTERED = new Set(['role.changed', 'department.changed', 'data.synthetic-loaded', 'data.reset', 'data.exported', 'month.exported', 'walks.exported']);

// Whether anything on this phone was entered here: an event the example site (or an import) did not
// bring, or a person's entry in the trail other than a setting or an export. The trail is read in
// order: a reset or an import starts again, and the example's events come in bulk with one
// "events.loaded" entry each time, so any event beyond those counts was entered on this phone.
export function enteredHere(trail, eventCount) {
  let brought = 0;
  let entered = false;
  for (const a of trail) {
    if (a.action === 'data.reset') { brought = 0; entered = false; } else if (a.action === 'data.imported') { brought = Number(a.detail?.events) || 0; entered = false; } else if (a.action === 'events.loaded' && a.actorRole === 'system') brought += Number(a.detail?.count) || 0;
    else if (a.actorType === 'human' && !NOT_ENTERED.has(a.action) && !(a.action === 'setup.finished' && a.detail?.own !== true)) entered = true;
  }
  return entered || eventCount > brought;
}

// The words for the line, or null when no line is due. `now` and the export's time are ISO strings.
export function backupWords(trail, eventCount, now) {
  if (!enteredHere(trail, eventCount)) return null;
  const exported = trail.filter((e) => e.action === 'data.exported').at(-1);
  if (!exported) return 'No backup of this phone yet.';
  const days = Math.floor((Date.parse(now) - Date.parse(exported.at)) / 864e5);
  if (days < NUDGE_DAYS) return null;
  return `Last backup ${days} days ago.`;
}

// The line itself, or null. Read once the event log is in (a first visit stores it after the screen).
export async function backupLine(ctx) {
  const { core } = ctx;
  if (ctx.storage === 'site' || ctx.site || core.practice) return null;
  await ctx.historyDone;
  await core.historyStored?.();
  const [trail, count] = await Promise.all([core.auditLog(), core.eventCount()]);
  const words = backupWords(trail, count, core.now());
  if (!words) return null;
  return h('p', { class: 'backup-due', 'data-test': 'backup-due' },
    `${words} `, h('a', { href: '#/data', class: 'backup-due-link' }, 'Export under Me, Data and audit'), '.');
}
