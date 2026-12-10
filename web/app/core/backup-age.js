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

// The line in plain words.
export function backupWords(a) {
  if (a.never) return 'Last backup of this phone: none yet. Export a copy on the Data page today.';
  const when = a.days === 0 ? 'today' : a.days === 1 ? '1 day ago' : `${a.days} days ago`;
  return `Last backup of this phone: ${when}.${a.flagged ? ' Export a copy on the Data page before the day ends.' : ''}`;
}

// Everything a screen needs, read from the core: { flagged, text, never, days }.
export async function readBackupAge(core) {
  const [audit, sites] = await Promise.all([core.auditLog(), core.listEntities('site')]);
  const offsetMinutes = sites.find((s) => s.utcOffsetMinutes != null)?.utcOffsetMinutes ?? 0;
  const a = backupAge({ lastAt: lastExportAt(audit), now: core.now(), offsetMinutes, openDays: openDaysOf(sites) });
  return { ...a, text: backupWords(a) };
}
