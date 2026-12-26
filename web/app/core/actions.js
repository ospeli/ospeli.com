// The shared action object: who does what by when, and did it work. An incident review, an audit,
// a process walk, the monthly one-page report and patient feedback all end in the same kind of
// record: a short action with an owner, a due date and, later, a check that it made a difference.
// Each module points its actions here instead of keeping its own list (see ACTION_SOURCES in
// core/modules.js).
//
// Derived only from the event log, like the bed board and the task queue: nothing about an action
// is stored except events, so the list, the KPIs and an auditor all read the same record.
// Pure: no clock and no storage. The caller passes `now` (and the site's date) in.
//
// Measure flows, never people: the owner is a ROLE (the job that does it), never a person. The
// title is the only typed text and is checked for personal details before it is kept.
//
// Events (subject: the action's id, act-00001):
//   action.created        { title, ownerRole, sourceKind, sourceId, dueDate?, placeId?, checkBy? }
//   action.updated        { title?, ownerRole?, placeId?, checkBy? }   only the fields that changed
//   action.status         { status: open | in-progress | done | dropped, reason? }  (dropped needs a reason)
//   action.due-set        { dueDate }   YYYY-MM-DD, or null to clear it
//   action.source-linked  { kind, id }  one more record this action answers (an audit and an incident)
//   action.checked        { result: worked | partly | did-not }   only on a done action, by a person
//   action.check-corrected { result, from }  a wrong "did it work" answer put right, by a person. Both
//                         the first answer and the correction stay in the log; the latest one counts.

import { percentOf } from './durations.js';
import { roleById } from './model.js';

export const ACTION_STATES = {
  open: { name: 'Open' },
  'in-progress': { name: 'In progress' },
  done: { name: 'Done' },
  dropped: { name: 'Dropped' },
};
export const OPEN_STATES = ['open', 'in-progress'];
// Where an action came from. A module says which of these it raises actions from (ACTION_SOURCES).
export const SOURCE_KINDS = {
  incident: 'Incident',
  audit: 'Audit',
  walk: 'Process walk',
  report: 'Monthly report',
  feedback: 'Feedback',
  other: 'Other',
};
// No free text for why an action was dropped: a reason is picked from a list.
export const DROP_REASONS = ['No longer needed', 'Done another way', 'Merged with another action', 'Not possible now', 'Raised by mistake'];
// "Did it work?", recorded by a person after the action is done.
export const CHECK_RESULTS = { worked: 'Worked', partly: 'Partly worked', 'did-not': 'Did not work' };

export const ACTION_ID_PATTERN = '^act-[0-9]{5,}$';
export const DATE_PATTERN = '^[0-9]{4}-[0-9]{2}-[0-9]{2}$';
// A source record's id when the module gives no pattern of its own: a short prefix and digits,
// for example inc-00012 or walk-3. Never words, so no name can ride in it.
export const DEFAULT_SOURCE_ID_PATTERN = '^[a-z][a-z0-9]{0,15}-[0-9]{1,8}$';
export const MAX_SOURCES = 5;
export const TITLE_MAX = 80;
export const ACTION_EVENT_TYPES = ['action.created', 'action.updated', 'action.status', 'action.due-set', 'action.source-linked', 'action.checked', 'action.check-corrected'];

const ACTION_ID = new RegExp(ACTION_ID_PATTERN);
const DATE = new RegExp(DATE_PATTERN);
const PLAIN_ID = /^[a-z0-9][a-z0-9-]*$/;
// The owner is a role on this build's list, never a person (an edited file may say otherwise).
const roleOrNull = (r) => (typeof r === 'string' && roleById(r) ? r : null);
const isPlainId = (x) => typeof x === 'string' && x.length <= 64 && PLAIN_ID.test(x);
const DAY_MS = 864e5;

export function validDate(date) {
  if (typeof date !== 'string' || !DATE.test(date)) return false;
  const t = Date.parse(`${date}T00:00:00.000Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === date;
}
// The site's own date at a moment.
export const localDate = (iso, offsetMinutes = 0) => new Date(Date.parse(iso) + offsetMinutes * 60e3).toISOString().slice(0, 10);
// The dates a form offers for a new action (#421), one rule for every form that raises one (the
// walk's, modules/result-action.js, and the monthly report's sentence, #423). An offer a person can
// change. The pilot plan raises the action in week 2 and walks again in week 4 of four, so the walk
// again and "Did it work?" come inside the pilot; the pilot's PILOT_DAYS run from its first walk
// (week 1 is the baseline walks). Walk again in AGAIN_DAYS, or on the pilot's last day when that
// comes first and is still ahead; due DUE_DAYS on, and before the walk-again date. today and
// firstWalk (the pilot's first walk day, or null) as YYYY-MM-DD. afterPilot: the offered walk-again
// date is after the pilot ends (raised on its last day or later). Pure. Example settings, not a standard.
export const DUE_DAYS = 7;
export const AGAIN_DAYS = 14;
export const PILOT_DAYS = 28;
const plusDays = (ymd, n) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
// openDays (#423 r5): the site's open weekdays (1 = Monday) from its own set-up, or null (the
// examples, every day). When known, both offered dates fall on open days: the walk again is the last
// open day within AGAIN_DAYS, or the pilot's last open day when that comes first and is at least
// DUE_DAYS away (a walk again sooner leaves no week for the action to work; then the offer is after
// the pilot, and says so); due is the last open day within DUE_DAYS and before the walk again, never
// before today. With openDays null the rule above is unchanged.
const weekdayOf = (ymd) => new Date(`${ymd}T00:00:00Z`).getUTCDay() || 7;
export function actionDates({ today, firstWalk = null, openDays = null }) {
  const open = Array.isArray(openDays) ? openDays.filter((d) => Number.isInteger(d) && d >= 1 && d <= 7) : [];
  if (open.length && open.length < 7) return openDayDates({ today, firstWalk, open });
  const pilotEnd = firstWalk ? plusDays(firstWalk, PILOT_DAYS - 1) : null;
  let again = plusDays(today, AGAIN_DAYS);
  if (pilotEnd && pilotEnd > today && pilotEnd < again) again = pilotEnd;
  const weekOn = plusDays(today, DUE_DAYS);
  const due = weekOn < again ? weekOn : plusDays(again, -1);
  return { due, again, pilotEnd, afterPilot: !!pilotEnd && again > pilotEnd };
}
// The last open day on or before ymd (open is never empty, so a week back always finds one).
const openOnOrBefore = (ymd, open) => { let d = ymd; for (let i = 0; i < 7 && !open.includes(weekdayOf(d)); i++) d = plusDays(d, -1); return d; };
function openDayDates({ today, firstWalk, open }) {
  const pilotEnd = firstWalk ? plusDays(firstWalk, PILOT_DAYS - 1) : null;
  let again = openOnOrBefore(plusDays(today, AGAIN_DAYS), open);
  const pilotLast = pilotEnd ? openOnOrBefore(pilotEnd, open) : null;
  if (pilotLast && pilotLast >= plusDays(today, DUE_DAYS) && pilotLast < again) again = pilotLast;
  let due = openOnOrBefore(plusDays(today, DUE_DAYS) < again ? plusDays(today, DUE_DAYS) : plusDays(again, -1), open);
  if (due < today) due = today;
  return { due, again, pilotEnd, afterPilot: !!pilotEnd && again > pilotEnd };
}

// Put the modules' sources together. A source is refused (throws at load, so a test catches it)
// when it names a kind not in SOURCE_KINDS, a role that does not exist, or a bad id pattern.
// packs: [{ id, ACTION_SOURCES?: [{ kind, roles, checkRoles?, idPattern? }] }]. Two modules may
// raise actions from the same kind of source: their roles are joined.
export function actionCatalogue(packs = [], roleIds = []) {
  const sources = new Map();
  for (const p of packs) {
    for (const s of p.ACTION_SOURCES || []) {
      const bad = (why) => { throw new Error(`module ${p.id}: action source ${s?.kind}: ${why}`); };
      if (!s || !Object.hasOwn(SOURCE_KINDS, s.kind)) bad(`kind must be one of ${Object.keys(SOURCE_KINDS).join(', ')}`);
      for (const list of ['roles', 'checkRoles']) {
        if (list === 'checkRoles' && s.checkRoles == null) continue;
        if (!Array.isArray(s[list]) || !s[list].length) bad(`${list} is required`);
        for (const r of s[list]) if (!roleIds.includes(r)) bad(`unknown role ${r} in ${list}`);
      }
      let pattern = DEFAULT_SOURCE_ID_PATTERN;
      if (s.idPattern != null) {
        if (typeof s.idPattern !== 'string' || !s.idPattern.startsWith('^') || !s.idPattern.endsWith('$') || s.idPattern.length > 80) bad('idPattern is an anchored pattern (^...$)');
        try { new RegExp(s.idPattern); } catch { bad('idPattern is not a valid pattern'); }
        pattern = s.idPattern;
      }
      const was = sources.get(s.kind);
      const roles = [...new Set([...(was?.roles || []), ...s.roles])];
      const checkRoles = [...new Set([...(was?.checkRoles || []), ...(s.checkRoles || s.roles)])];
      const patterns = [...new Set([...(was?.patterns || []), pattern])];
      sources.set(s.kind, { kind: s.kind, name: SOURCE_KINDS[s.kind], roles, checkRoles, patterns, modules: [...(was?.modules || []), p.id] });
    }
  }
  return { sources };
}
export const sourceIdOk = (src, id) => typeof id === 'string' && id.length <= 64 && src.patterns.some((p) => new RegExp(p).test(id));

// Replay the event log. Returns { all: [action], byId: Map }, oldest first. An action is
// { id, title, ownerRole, status, dropReason, dueDate, placeId, checkBy, sources: [{ kind, id }],
//   createdAt, createdByRole, startedAt, doneAt, doneByRole, droppedAt, updatedAt,
//   checkResult, checkedAt, checkedByRole }.
// Readers are strict: a field that is not the right shape (an edited import) is left out.
export function deriveActions(events) {
  const all = [];
  const byId = new Map();
  for (const e of events) {
    if (typeof e?.type !== 'string' || !e.type.startsWith('action.')) continue;
    const d = e.data || {};
    if (e.type === 'action.created') {
      if (!ACTION_ID.test(e.subject) || byId.has(e.subject)) continue;
      const a = {
        id: e.subject, title: typeof d.title === 'string' ? d.title.slice(0, TITLE_MAX) : '', ownerRole: roleOrNull(d.ownerRole),
        status: 'open', dropReason: null, dueDate: validDate(d.dueDate) ? d.dueDate : null, placeId: isPlainId(d.placeId) ? d.placeId : null,
        checkBy: validDate(d.checkBy) ? d.checkBy : null,
        sources: Object.hasOwn(SOURCE_KINDS, d.sourceKind) && isPlainId(d.sourceId) ? [{ kind: d.sourceKind, id: d.sourceId }] : [],
        createdAt: e.at, createdByRole: e.actorRole, startedAt: null, doneAt: null, doneByRole: null, droppedAt: null, updatedAt: e.at,
        checkResult: null, checkedAt: null, checkedByRole: null,
      };
      all.push(a); byId.set(a.id, a);
      continue;
    }
    const a = byId.get(e.subject);
    if (!a) continue;
    switch (e.type) {
      case 'action.updated':
        if (!OPEN_STATES.includes(a.status)) break; // the commands change only an open action
        if (typeof d.title === 'string' && d.title.trim()) a.title = d.title.slice(0, TITLE_MAX);
        if (roleOrNull(d.ownerRole)) a.ownerRole = d.ownerRole;
        if ('placeId' in d && (d.placeId === null || isPlainId(d.placeId))) a.placeId = d.placeId;
        if ('checkBy' in d && (d.checkBy === null || validDate(d.checkBy))) a.checkBy = d.checkBy;
        a.updatedAt = e.at;
        break;
      case 'action.status': {
        if (!Object.hasOwn(ACTION_STATES, d.status)) break;
        const to = d.status;
        // Only the steps the commands allow (a merged copy or an edited file may hold others): the
        // same status again, leaving done or dropped other than by reopening, reopening a checked
        // action, and a drop without a listed reason are left out.
        if (to === a.status || ((a.status === 'done' || a.status === 'dropped') && to !== 'open') || (a.status === 'done' && a.checkResult)
          || (to === 'dropped' && !DROP_REASONS.includes(d.reason))) break;
        a.status = to; a.updatedAt = e.at;
        if (to === 'in-progress' && !a.startedAt) a.startedAt = e.at;
        if (to === 'done') Object.assign(a, { doneAt: e.at, doneByRole: e.actorRole, dropReason: null, droppedAt: null });
        if (to === 'dropped') Object.assign(a, { droppedAt: e.at, dropReason: d.reason, doneAt: null, doneByRole: null });
        if (to === 'open') Object.assign(a, { doneAt: null, doneByRole: null, droppedAt: null, dropReason: null });
        break;
      }
      case 'action.due-set':
        if (OPEN_STATES.includes(a.status) && (d.dueDate === null || validDate(d.dueDate))) { a.dueDate = d.dueDate; a.updatedAt = e.at; }
        break;
      case 'action.source-linked':
        if (Object.hasOwn(SOURCE_KINDS, d.kind) && isPlainId(d.id) && !a.sources.some((s) => s.kind === d.kind && s.id === d.id) && a.sources.length < MAX_SOURCES) {
          a.sources.push({ kind: d.kind, id: d.id }); a.updatedAt = e.at;
        }
        break;
      case 'action.checked':
        if (a.status === 'done' && Object.hasOwn(CHECK_RESULTS, d.result)) Object.assign(a, { checkResult: d.result, checkedAt: e.at, checkedByRole: e.actorRole, updatedAt: e.at });
        break;
      case 'action.check-corrected':
        // Only a done action that has a check, and only to a different listed result (as the command allows).
        if (a.status === 'done' && a.checkResult && Object.hasOwn(CHECK_RESULTS, d.result) && d.result !== a.checkResult) {
          Object.assign(a, { checkResult: d.result, checkedAt: e.at, checkedByRole: e.actorRole, updatedAt: e.at });
        }
        break;
      default: break;
    }
  }
  return { all, byId };
}

export function nextActionId(events) {
  let max = 0;
  for (const e of events) {
    const m = e.type === 'action.created' ? /^act-(\d{5,})$/.exec(e.subject) : null;
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `act-${String(max + 1).padStart(5, '0')}`;
}

export const isOpen = (a) => OPEN_STATES.includes(a.status);
// Open, with a due date before today on the site's own calendar. Worked out from today; never stored.
export const isOverdue = (a, today) => isOpen(a) && a.dueDate != null && a.dueDate < today;
// A done action whose "check it worked" date has come and has no result yet.
export const checkDue = (a, today) => a.status === 'done' && !a.checkResult && a.checkBy != null && a.checkBy <= today;
export const daysOpen = (a, now) => Math.max(0, (Date.parse(a.doneAt || a.droppedAt || now) - Date.parse(a.createdAt)) / DAY_MS);

const median = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((x, y) => x - y);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const round1 = (x) => (x == null ? null : Math.round(x * 10) / 10);

// The KPIs of the action object, each with a written definition and its source. No standard sets
// these, so each is a local definition; the "did it work" check follows the "study" step of the
// plan-do-study-act cycle (IHI Model for Improvement), named as context, not as a standard.
export const ACTION_KPIS = [
  { id: 'actions-open', name: 'Open actions', unit: 'actions',
    definition: 'Actions whose status is open or in progress at the moment of reading. Done and dropped actions are not counted.',
    source: 'local definition' },
  { id: 'actions-overdue', name: 'Overdue actions', unit: 'actions',
    definition: 'Open or in-progress actions with a due date before today on the site\'s own calendar. An action with no due date is never overdue. Due today is not overdue.',
    source: 'local definition' },
  { id: 'actions-median-days-to-done', name: 'Median days from raised to done', unit: 'days',
    definition: 'For actions whose status is done (marked done in the period, when a period is given), the median of the days from the moment the action was created to the moment it was last marked done, to one decimal place. Dropped and open actions are left out. Null when none is done.',
    source: 'local definition' },
  { id: 'actions-done-worked-share', name: 'Done actions checked as worked', unit: '%',
    definition: 'Of the actions whose status is done (in the period, when given), the share a person has checked as "worked", in whole per cent. "Partly worked", "did not work" and not yet checked all count in the denominator and not in the numerator. Null when none is done.',
    source: 'local definition (the "study" step of plan-do-study-act, IHI Model for Improvement, as context)' },
];

// All four KPIs from the derived list. `today` is the site's date (YYYY-MM-DD); since/until
// (ISO times) limit the done-based two to actions marked done in [since, until).
// `pick` keeps a subset (one ward, one source kind) before counting.
export function actionKpis(all, { today, since = null, until = null, pick = () => true }) {
  if (!today) throw new Error('today is required');
  const mine = all.filter(pick);
  const done = mine.filter((a) => a.status === 'done' && a.doneAt && (since == null || a.doneAt >= since) && (until == null || a.doneAt < until));
  const worked = done.filter((a) => a.checkResult === 'worked').length;
  return {
    'actions-open': mine.filter(isOpen).length,
    'actions-overdue': mine.filter((a) => isOverdue(a, today)).length,
    'actions-median-days-to-done': round1(median(done.map((a) => Math.max(0, Date.parse(a.doneAt) - Date.parse(a.createdAt)) / DAY_MS))),
    'actions-done-worked-share': percentOf(worked, done.length),
    counts: { done: done.length, checked: done.filter((a) => a.checkResult).length, worked },
  };
}
