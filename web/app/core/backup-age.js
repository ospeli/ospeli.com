// How old this phone's last backup is (ospeli/ospeli#399). On a phone on its own the only copy of the
// walks and taps is the browser's storage on that phone; an export (Data page) is its backup. This
// reads the same last-export entry the Data page uses (the audit trail's last "data.exported") and
// says, in days at the site, how long ago it was. It is flagged once a whole clinic day has gone by
// with no export: a day the site opens, after the export's day and before today. With no open days
// known (the examples) every day counts, so it is never flagged later than it should be.
const DAY_MS = 864e5;
const localDate = (iso, offsetMinutes = 0) => new Date(Date.parse(iso) + offsetMinutes * 60e3).toISOString().slice(0, 10);
const weekdayOf = (date) => new Date(`${date}T00:00:00.000Z`).getUTCDay() || 7; // 1 = Monday
const addDays = (date, n) => new Date(Date.parse(`${date}T00:00:00.000Z`) + n * DAY_MS).toISOString().slice(0, 10);

// The last export in an audit trail, or null.
export const lastExportAt = (audit) => (Array.isArray(audit) ? audit.filter((e) => e?.action === 'data.exported').at(-1)?.at : null) || null;

// #399 r5: a weekly file (its walks part and its clinic taps part each record their own save) is a
// backup of this phone's walks and taps too. The last backup of either kind: { at, kind } or null.
// kind 'export': the full export, which restores the whole phone; 'week': the weekly file (or a walks
// or clinic taps file), which puts this phone's walks and clinic taps back.
const BACKUP_ACTIONS = { 'data.exported': 'export', 'walks.exported': 'week', 'clinic.taps-saved': 'week' };
export function lastBackupOf(audit) {
  const e = Array.isArray(audit) ? audit.filter((x) => BACKUP_ACTIONS[x?.action] && x.at).at(-1) : null;
  return e ? { at: e.at, kind: BACKUP_ACTIONS[e.action] } : null;
}

// The sites' open weekdays (1 = Monday), from a clinic's own setup; null when none are known.
export function openDaysOf(sites) {
  const days = new Set((sites || []).flatMap((s) => (Array.isArray(s.openDays) ? s.openDays : [])));
  return days.size ? [...days] : null;
}

// { never, days, missed, flagged }. days: whole days at the site from the export's date to today.
// missed: clinic days in between with no export (counted to 1; that is all the flag needs).
export function backupAge({ lastAt, now, offsetMinutes = 0, openDays = null }) {
  if (!lastAt) return { never: true, days: null, missed: null, flagged: true };
  const from = localDate(lastAt, offsetMinutes);
  const today = localDate(now, offsetMinutes);
  const days = Math.max(0, Math.round((Date.parse(today) - Date.parse(from)) / DAY_MS));
  let missed = 0;
  for (let d = addDays(from, 1); d < today && !missed; d = addDays(d, 1)) {
    if (!openDays || openDays.includes(weekdayOf(d))) missed += 1;
    if (d >= addDays(from, 8)) { missed = missed || 1; break; } // a week with no open day: still flag
  }
  return { never: false, days, missed, flagged: missed > 0 };
}

// Which file puts this phone back (#399 r5), when the kind of the last backup is known.
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dayOf = (date) => `${Number(date.slice(8, 10))} ${MONTHS[Number(date.slice(5, 7)) - 1]}`;
export function restoreWords(a) {
  if (!a?.kind || !a.on) return '';
  return a.kind === 'export' ? ` The full export of ${dayOf(a.on)} restores this phone.`
    : ` The weekly file of ${dayOf(a.on)} puts back this phone's walks and clinic taps.`;
}

const SETUP_TYPES = new Set(['slot.template-set', 'session.planned']);
// Whether this phone has its own set-up and holds walks or clinic taps (#399 r5): such a phone shows
// its last backup on Now, whatever its role, because its storage is the only copy until a backup.
export async function holdsOwnData(core, tapTypes) {
  const own = await Promise.resolve(core.getMeta('own-site', null)).catch(() => null);
  if (!own?.sites?.length) return false;
  const maps = (await core.getMeta('process-maps', null))?.maps || [];
  if (maps.some((m) => (m.walks || []).length || m.walk)) return true;
  // The set-up's own planning (templates, planned sessions) is not a tap, and taps added from other
  // phones' files are copies held elsewhere too: only this phone's own taps count.
  const taps = await core.events({ type: [...tapTypes].filter((t) => !SETUP_TYPES.has(t)) });
  return taps.some((e) => typeof e.data?.pool !== 'string');
}

// The line in plain words.
export function backupWords(a) {
  if (a.never) return 'Last backup of this phone: none yet. Export a copy on the Data page today.';
  const when = a.days === 0 ? 'today' : a.days === 1 ? '1 day ago' : `${a.days} days ago`;
  return `Last backup of this phone: ${when}.${restoreWords(a)}${a.flagged ? ' Export a copy on the Data page before the day ends.' : ''}`;
}

// Everything a screen needs, read from the core: { flagged, text, never, days }.
export async function readBackupAge(core) {
  const [audit, sites] = await Promise.all([core.auditLog(), core.listEntities('site')]);
  const offsetMinutes = sites.find((s) => s.utcOffsetMinutes != null)?.utcOffsetMinutes ?? 0;
  const last = lastBackupOf(audit);
  const a = { ...backupAge({ lastAt: last?.at || null, now: core.now(), offsetMinutes, openDays: openDaysOf(sites) }),
    ...(last ? { kind: last.kind, on: localDate(last.at, offsetMinutes) } : {}) };
  return { ...a, text: backupWords(a) };
}

// The backup reminder (panel call, 16 Dec 2026: docs/decisions/2026-12-16-panel-pilot1-gate-calls.md
// item 1). A phone with no site server needs a tap to save a file, so it is a reminder, never an
// automatic backup: on by default once the site's own set-up has finished, it shows "Last backup of
// this phone" from then on and offers "Save today's backup" when a clinic is finished. The Data page
// switches it off or on; each switch is kept in the audit trail with the role and the time, as other
// set-up choices are, and the last switch is the setting (so a backup of the phone carries it too).
export const REMINDER_ACTION = 'backup.reminder-set';
// { own, on, changed }: own: the phone has its own set-up (the reminder applies only there); on: the
// reminder is on (the default once own set-up is done); changed: the last switch { on, at, byRole }, or null.
export function reminderOf(audit, ownSetup) {
  const own = !!ownSetup?.sites?.length;
  const e = Array.isArray(audit) ? audit.filter((x) => x?.action === REMINDER_ACTION && typeof x.detail?.on === 'boolean').at(-1) : null;
  const changed = e ? { on: e.detail.on, at: e.at, byRole: e.actorRole } : null;
  return { own, on: own && (changed ? changed.on : true), changed };
}
export async function readReminder(core) {
  const [audit, own, synthetic] = await Promise.all([core.auditLog(), Promise.resolve(core.getMeta('own-site', null)).catch(() => null),
    Promise.resolve(core.getMeta('synthetic', false)).catch(() => false)]);
  return reminderOf(audit, synthetic === true ? null : own);
}
// Switch it, as a person in `role`: one audit entry, nothing else changes.
export const setReminder = (core, role, on) => core.record(role, REMINDER_ACTION, null, { on: !!on });
// "Backup reminder turned off by Outpatient manager at 16:05." (the date added when not today).
export function reminderChangeWords(c, roleName, now = Date.now()) {
  if (!c) return '';
  const hhmm = new Date(c.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const sameDay = new Date(c.at).toDateString() === new Date(now).toDateString();
  const day = new Date(c.at).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
  return `Backup reminder turned ${c.on ? 'on' : 'off'} by ${roleName} at ${hhmm}${sameDay ? '' : `, ${day}`}.`;
}
