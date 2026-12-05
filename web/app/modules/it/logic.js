// IT, digital and cyber operations (area D3): pure functions. No screen code, no storage, no clock
// (`now` is passed in). Derived only from the event log.
//
// An IT problem report is a task of the shared task object (core/tasks.js), one kind per "what"
// (login, printer, network, device, app), done by the IT service desk team. A security check is this
// module's own small record (it.check-recorded); its follow-up actions ("patch the ward PCs") are
// actions of the shared action object (core/actions.js) with the check as their source.
//
// Operations only: no clinical content, no patient, no person. A check records an area and a result
// picked from lists; the basis named for each area (NIST CSF 2.0 function, ISO/IEC 27001:2022 Annex A
// control) is the basis for an operational check only, never a claim of compliance or certification.

import { deriveTasks } from '../../core/tasks.js';
import { deriveActions, isOpen } from '../../core/actions.js';

const MIN = 60e3;
const HOUR = 3600e3;

export const TEAM = 'it-desk';
// What is wrong: the first tap. Ids are task kinds of the shared task object.
export const PROBLEMS = [
  { id: 'it-login', word: 'Cannot log in', hint: 'Password, account locked, card reader', repeatable: true },
  { id: 'it-printer', word: 'Printer', hint: 'Not printing, jammed, labels', repeatable: false },
  { id: 'it-network', word: 'Network or Wi-Fi', hint: 'No connection, very slow', repeatable: false },
  { id: 'it-device', word: 'Computer or device', hint: 'Will not start, screen, keyboard, scanner', repeatable: true },
  { id: 'it-app', word: 'App or system', hint: 'An app will not open, an error, frozen', repeatable: true },
  // A suspected attack is the first cyber report staff must be able to make in seconds (#299 panel
  // blocker 2). It always goes to the front of the desk's queue, whatever the urgency for work.
  { id: 'it-suspicious', word: 'Suspicious email, link or message', hint: 'A strange email, a link clicked by mistake, a message asking for a password', repeatable: true, urgent: true },
];
export const PROBLEM_IDS = PROBLEMS.map((p) => p.id);
// How urgent it is for work: the third tap. Stored as the task's detail (a pick, never free text).
// The first one also puts the report at the front of the desk's queue (priority urgent).
export const URGENCY = ['Cannot work at all', 'Can work, but slowly', 'Can wait'];
export const URGENT_DETAIL = URGENCY[0];
// What the person sees after sending, for the kinds that need a word of advice. Plain words, no blame.
export const PASSWORD_LINE = 'Never type or tell anyone a password here. The IT desk will never ask for it.';
export const AFTER_SENT = {
  'it-suspicious': 'Do not forward it, and do not click it again. Leave the computer on and do not switch it off. The IT desk will call or come.',
  'it-login': PASSWORD_LINE,
};

// Security check areas. Each names its basis; picks only, nothing typed.
const CSF = 'NIST Cybersecurity Framework (CSF) 2.0, 2024';
const ISO = 'ISO/IEC 27001:2022 Annex A';
export const CHECK_AREAS = [
  { id: 'patching', word: 'Updates and patches on computers', suggest: 'Patch the computers that missed updates', basis: `${CSF}, function Protect; ${ISO} 8.8 Management of technical vulnerabilities` },
  { id: 'unsupported', word: 'Computers on a system no longer supported', suggest: 'Replace or isolate the unsupported computers', basis: `${CSF}, function Identify; ${ISO} 8.8 Management of technical vulnerabilities` },
  { id: 'malware', word: 'Anti-malware running and up to date', suggest: 'Fix anti-malware on the computers that failed', basis: `${CSF}, function Protect; ${ISO} 8.7 Protection against malware` },
  { id: 'backups', word: 'Backups made and a test restore done', suggest: 'Run a test restore of the backups', basis: `${CSF}, function Recover; ${ISO} 8.13 Information backup` },
  { id: 'leavers', word: 'Accounts of staff who left switched off', suggest: 'Switch off the accounts of staff who left', basis: `${CSF}, function Protect; ${ISO} 5.18 Access rights` },
  { id: 'shared-logins', word: 'Shared or generic logins in use', suggest: 'Replace the shared logins with personal ones', basis: `${CSF}, function Protect; ${ISO} 5.16 Identity management` },
  { id: 'screen-lock', word: 'Screens lock when left unattended', suggest: 'Set screens to lock when left', basis: `${CSF}, function Protect; ${ISO} 7.7 Clear desk and clear screen` },
  { id: 'downtime', word: 'Downtime forms and steps ready for a system outage', suggest: 'Put the downtime forms back where staff can find them', basis: `${CSF}, function Recover; ${ISO} 5.30 ICT readiness for business continuity` },
];
export const CHECK_AREA_IDS = CHECK_AREAS.map((a) => a.id);
export const CHECK_RESULTS = { ok: 'No gaps found', gaps: 'Gaps found' };
export const CHECK_ID_PATTERN = '^itc-[0-9]{5,}$';
const CHECK_ID = new RegExp(CHECK_ID_PATTERN);

// A check recorded by mistake is withdrawn with a picked reason; the check stays in the log, and the
// measures and the guide leave it out. The way to correct one is to withdraw it and record it again.
export const WITHDRAW_REASONS = ['Recorded by mistake', 'Wrong result picked', 'Wrong area or place'];

export const GUIDE_SUBJECT = 'it-guide';
export const READ_TYPES = ['it.check-recorded', 'it.check-withdrawn', 'it.guide-set'];

// Example settings, not standards. A site sets its own.
export const PICKUP_MINUTES = 30;       // an "Cannot work at all" report should be picked up within this
export const REPEAT_COUNT = 3;          // this many open reports of one kind at one place ...
export const REPEAT_HOURS = 24;         // ... within this many hours may be one fault

const ms = (iso) => Date.parse(iso);
const median = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const round1 = (x) => (x == null ? null : Math.round(x * 10) / 10);
const inPeriod = (iso, since, until) => !!iso && (since == null || iso >= since) && (until == null || iso < until);

// ---- the records ----
export function itReports(events) {
  return deriveTasks(events).all.filter((t) => PROBLEM_IDS.includes(t.kind));
}
// Security checks: { id, area, result, placeId, at, byRole }, oldest first. A malformed event is left out,
// and so is a check withdrawn as recorded by mistake (unless withWithdrawn: then it carries withdrawnAt).
export function deriveChecks(events, { withWithdrawn = false } = {}) {
  const out = [];
  const seen = new Set();
  const gone = new Map();
  for (const e of events) if (e?.type === 'it.check-withdrawn' && WITHDRAW_REASONS.includes(e.data?.reason) && !gone.has(e.subject)) gone.set(e.subject, e);
  for (const e of events) {
    if (e?.type !== 'it.check-recorded' || !CHECK_ID.test(e.subject) || seen.has(e.subject)) continue;
    if (gone.has(e.subject) && !withWithdrawn) { seen.add(e.subject); continue; }
    const d = e.data || {};
    if (!CHECK_AREA_IDS.includes(d.area) || !Object.hasOwn(CHECK_RESULTS, d.result)) continue;
    seen.add(e.subject);
    out.push({ id: e.subject, area: d.area, result: d.result, placeId: typeof d.placeId === 'string' ? d.placeId : null, at: e.at, byRole: e.actorRole,
      ...(gone.has(e.subject) ? { withdrawnAt: gone.get(e.subject).at, withdrawnReason: gone.get(e.subject).data.reason } : {}) });
  }
  return out;
}
export function nextCheckId(events) {
  let max = 0;
  for (const e of events) {
    const m = e.type === 'it.check-recorded' ? /^itc-(\d{5,})$/.exec(e.subject) : null;
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `itc-${String(max + 1).padStart(5, '0')}`;
}
// Actions raised from one check (the shared action object, source kind "audit").
export const actionsFor = (actions, checkId) => actions.filter((a) => a.sources.some((s) => s.kind === 'audit' && s.id === checkId));

export function guideOn(events) {
  let on = true;
  for (const e of events) if (e.type === 'it.guide-set' && typeof e.data?.on === 'boolean') on = e.data.on;
  return on;
}

// ---- KPIs: (events, { since, until, now }) -> { value, numerator, denominator } ----
// Open IT problem reports at `now`.
export function kpiOpenReports(events) {
  const open = itReports(events).filter((t) => t.state === 'requested' || t.state === 'started');
  return { value: open.length, numerator: open.length, denominator: null };
}
// Median minutes from reported to picked up, for reports picked up in [since, until).
// A report handed back and picked up again counts from the report to its last pick-up.
export function kpiMinutesToPickup(events, { since = null, until = null } = {}) {
  const xs = itReports(events).filter((t) => t.startedAt && inPeriod(t.startedAt, since, until)).map((t) => (ms(t.startedAt) - ms(t.requestedAt)) / MIN);
  return { value: xs.length ? Math.round(median(xs)) : null, numerator: null, denominator: xs.length };
}
// Median hours from reported to fixed, for reports marked fixed in [since, until).
export function kpiHoursToFix(events, { since = null, until = null } = {}) {
  const xs = itReports(events).filter((t) => t.state === 'completed' && inPeriod(t.completedAt, since, until)).map((t) => (ms(t.completedAt) - ms(t.requestedAt)) / HOUR);
  return { value: round1(median(xs)), numerator: null, denominator: xs.length };
}
// Of the "Cannot work at all" reports made in [since, until) and picked up or still waiting past the
// window, the share picked up within PICKUP_MINUTES (a report handed back counts from its pick-up that
// stands). A report still waiting but younger than the
// window at `now` is left out (it may still make it); a cancelled one before pick-up is left out.
export function kpiUrgentPickedUpInTime(events, { since = null, until = null, now }) {
  const nowMs = ms(now);
  let num = 0; let den = 0;
  for (const t of itReports(events)) {
    if (t.detail !== URGENT_DETAIL || !inPeriod(t.requestedAt, since, until)) continue;
    const limit = ms(t.requestedAt) + PICKUP_MINUTES * MIN;
    if (t.startedAt) { den += 1; if (ms(t.startedAt) <= limit) num += 1; continue; }
    if (t.state === 'cancelled') continue;
    if (nowMs > limit) den += 1;
  }
  return { value: den ? Math.round((100 * num) / den) : null, numerator: num, denominator: den };
}
// Of the security checks with gaps recorded in [since, until), the share with at least one
// follow-up action raised (open, in progress or done; a dropped action does not count).
export function kpiGapsWithAction(events, { since = null, until = null } = {}) {
  const actions = deriveActions(events).all;
  const gaps = deriveChecks(events).filter((c) => c.result === 'gaps' && inPeriod(c.at, since, until));
  const num = gaps.filter((c) => actionsFor(actions, c.id).some((a) => a.status !== 'dropped')).length;
  return { value: gaps.length ? Math.round((100 * num) / gaps.length) : null, numerator: num, denominator: gaps.length };
}
export const KPI_FUNCTIONS = {
  'it-open-reports': kpiOpenReports,
  'it-minutes-to-pickup': kpiMinutesToPickup,
  'it-hours-to-fix': kpiHoursToFix,
  'it-urgent-picked-up': kpiUrgentPickedUpInTime,
  'it-gaps-with-action': kpiGapsWithAction,
};

// ---- guide rules: fixed, checkable rules. They suggest; a person decides. ----
export const GUIDE_RULES = [
  { id: 'urgent-waiting', words: `A "${URGENT_DETAIL}" report has waited more than ${PICKUP_MINUTES} minutes: pick it up next.`, basis: 'example setting, not a standard' },
  { id: 'repeat-place', words: `${REPEAT_COUNT} or more open reports of the same problem at one place in ${REPEAT_HOURS} hours: it may be one fault. Look at them together.`, basis: 'example setting, not a standard' },
  { id: 'gaps-no-action', words: 'A security check found gaps and no follow-up action is open or done: raise one.', basis: 'example setting, not a standard (follows the Respond and Improvement ideas of NIST CSF 2.0, named as context)' },
];
// Suggestions now. Each: { rule, words, basis, refs: [ids] }. Empty when the guide is off.
export function guideSuggestions(events, { now }) {
  if (!guideOn(events)) return [];
  const nowMs = ms(now);
  const out = [];
  const rule = (id) => GUIDE_RULES.find((r) => r.id === id);
  const open = itReports(events).filter((t) => t.state === 'requested' || t.state === 'started');
  const late = open.filter((t) => t.state === 'requested' && t.detail === URGENT_DETAIL && nowMs - ms(t.requestedAt) > PICKUP_MINUTES * MIN);
  if (late.length) out.push({ rule: 'urgent-waiting', words: rule('urgent-waiting').words, basis: rule('urgent-waiting').basis, refs: late.map((t) => t.id) });
  const groups = new Map();
  for (const t of open) {
    if (nowMs - ms(t.requestedAt) > REPEAT_HOURS * HOUR) continue;
    const key = `${t.kind}|${t.locationId}`;
    groups.set(key, [...(groups.get(key) || []), t.id]);
  }
  for (const ids of groups.values()) if (ids.length >= REPEAT_COUNT) out.push({ rule: 'repeat-place', words: rule('repeat-place').words, basis: rule('repeat-place').basis, refs: ids });
  const actions = deriveActions(events).all;
  const bare = deriveChecks(events).filter((c) => c.result === 'gaps' && !actionsFor(actions, c.id).some((a) => isOpen(a) || a.status === 'done'));
  if (bare.length) out.push({ rule: 'gaps-no-action', words: rule('gaps-no-action').words, basis: rule('gaps-no-action').basis, refs: bare.map((c) => c.id) });
  return out;
}
