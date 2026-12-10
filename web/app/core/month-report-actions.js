// The one-page monthly report as a source of actions (pilot pack P19, ospeli/ospeli#356). The
// report's fifth part is one action sentence a person types: it is kept as an action on the shared
// action object (core/actions.js, source kind "report", "Monthly report"), so it is saved in the
// event log, exported, audited and followed up like every other action, and the report reads it
// back from there. No report-specific action command: the ospeli_actions_* commands are the core's.
//
// Declared here in the shape a pack's ACTION_SOURCES takes (core/modules.js), as the process walk
// is (core/walk-actions.js); commands.js passes it to actionCommands beside the modules' packs.
// The source record is the month: November 2026 is "month-202611" (a short prefix and digits).

// The roles that read the report for the owner and type its sentence (example setting a site changes).
export const REPORT_ROLES = ['outpatient-manager', 'ops-manager', 'coo'];
export const REPORT_SOURCE_PATTERN = '^month-[0-9]{6}$';
export const MONTH_REPORT_ACTIONS = { id: 'month-report', ACTION_SOURCES: [{ kind: 'report', roles: REPORT_ROLES, idPattern: REPORT_SOURCE_PATTERN }] };

const MONTH = /^([0-9]{4})-(0[1-9]|1[0-2])$/;
// The action source id of a month ("2026-11" -> "month-202611"), or null.
export function reportSourceId(month) {
  const m = MONTH.exec(String(month ?? ''));
  return m ? `month-${m[1]}${m[2]}` : null;
}

// The month, one definition for the report (modules/monthly-report.js) and the owner's CSV
// (core/owner-export.js): a calendar month on the site's own clock.
const MIN = 60e3;
export const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const pad = (n) => String(n).padStart(2, '0');
const siteDate = (t, offset) => new Date((typeof t === 'number' ? t : Date.parse(t)) + offset * MIN);
// The month on the site's calendar: { month, from, to (ISO, to not included), label }, or null.
export function monthBounds(month, offsetMinutes = 0) {
  const m = MONTH.exec(String(month ?? ''));
  if (!m) return null;
  const y = Number(m[1]); const mo = Number(m[2]) - 1;
  const at = (yy, mm) => new Date(Date.UTC(yy, mm, 1) - offsetMinutes * MIN).toISOString();
  return { month: `${m[1]}-${m[2]}`, from: at(y, mo), to: at(mo === 11 ? y + 1 : y, (mo + 1) % 12), label: `${MONTH_NAMES[mo]} ${y}` };
}
// The month a report opens on: this month so far; in its first 7 days, the month just ended.
export function defaultMonth(nowIso, offsetMinutes = 0) {
  const d = siteDate(nowIso, offsetMinutes);
  const y = d.getUTCFullYear(); const mo = d.getUTCMonth();
  if (d.getUTCDate() > 7) return `${y}-${pad(mo + 1)}`;
  return mo === 0 ? `${y - 1}-12` : `${y}-${pad(mo)}`;
}
export function shiftMonth(month, by) {
  const m = MONTH.exec(String(month ?? ''));
  if (!m) return null;
  const k = Number(m[1]) * 12 + Number(m[2]) - 1 + by;
  return `${Math.floor(k / 12)}-${pad((k % 12) + 1)}`;
}
// The months a person can choose (#403: the owner's CSV on the Data page and Clinic day's measures),
// newest first: this month on the site's calendar and the `count - 1` before it, as { month, label }.
// The report's default month (defaultMonth) is always among them.
export function monthChoices(nowIso, offsetMinutes = 0, count = 12) {
  const d = siteDate(nowIso, offsetMinutes);
  const here = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
  return Array.from({ length: Math.max(1, count) }, (_, i) => { const m = shiftMonth(here, -i); return { month: m, label: monthBounds(m).label }; });
}
