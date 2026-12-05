// Emergency department flow (area A2): pure functions for the screens, the measures and the guide.
// No screen code, no storage and no clock: the caller passes `now`.
//
// The record. An attendance is a shared patient code (core/codes.js) of the kind "ed-attendance":
// opened at arrival with the stage "Arrived", then one stage per tap (Triaged, Seen, Decision:
// admit or home, Bed asked for, Left the department, or Left before being seen). The stage order
// is the kind's own (CODE_KINDS in commands.js) and the shared code object refuses any other.
// This module adds only what is not a stage: how the patient came (ed.arrival-mode), the ambulance
// handover (ed.handover-done), the area and what the patient is waiting for (ed.area-set,
// ed.waiting-for), the department's escalation level (ed.escalation-set) and the guide switch
// (ed.guide-set).
//
// Operations only: stages and times. No triage category, no clinical sign, no diagnosis, nothing
// that orders patients by clinical need: the board is in order of time in the department only.
// The generator's own ae.* events (the bed board's emergency department stays, enc-… codes) are not
// read here: they belong to the bed board. Measures the department's flow, never a person.

import { deriveCodes } from '../../core/codes.js';

const MIN = 60e3;
const HOUR = 3600e3;

export const CODE_KIND = 'ed-attendance';
export const SERVICE = 'emergency';
export const PLACE = 'dept-emergency';
export const GUIDE_SUBJECT = 'ed-guide';
export const ESCALATION_SUBJECT = 'ed-escalation';

export const S = {
  arrived: 'ed.arrived', triaged: 'ed.triaged', seen: 'ed.seen', admit: 'ed.decision-admit', home: 'ed.decision-home',
  bed: 'ed.bed-asked', departed: 'ed.departed', lbs: 'ed.left-before-seen',
};
// The allowed orders (named, not just "in order"):
//   Arrived → Triaged → Seen → Decision (admit or home) → Left the department
//   Arrived → Seen (taken straight in; triage not recorded) → Decision → …
//   Decision: admit → Bed asked for → Left the department (to the ward)
//   Arrived or Triaged → Left before being seen
//   A decision may be changed (admit to home, home to admit) before the patient leaves.
// A repeated stage answers done and writes nothing; any other order is refused by the shared code object.
export const STAGES = [
  { id: S.arrived, word: 'Arrived', after: [] },
  { id: S.triaged, word: 'Triaged', after: [S.arrived] },
  { id: S.seen, word: 'Seen', after: [S.arrived, S.triaged] },
  { id: S.admit, word: 'Decision: admit', after: [S.seen, S.home] },
  { id: S.home, word: 'Decision: home', after: [S.seen, S.admit, S.bed] },
  { id: S.bed, word: 'Bed asked for', after: [S.admit] },
  { id: S.departed, word: 'Left the department', after: [S.home, S.admit, S.bed] },
  { id: S.lbs, word: 'Left before being seen', after: [S.arrived, S.triaged] },
];
export const STAGE_WORDS = Object.fromEntries(STAGES.map((s) => [s.id, s.word]));
export const FINAL = [S.departed, S.lbs];
// What the board says a patient at each stage is waiting for, before anyone picks a reason.
export const STAGE_STATE = {
  [S.arrived]: 'Waiting for triage', [S.triaged]: 'Waiting to be seen', [S.seen]: 'Waiting for a decision',
  [S.admit]: 'Waiting for a bed', [S.bed]: 'Waiting for a bed', [S.home]: 'Going home',
};

// Pick lists: example sets, named locally. Never typed text.
export const MODES = { 'walk-in': 'Walked in', ambulance: 'Ambulance', other: 'Other' };
export const AREAS = { resus: 'Resuscitation', majors: 'Majors', minors: 'Minors', waiting: 'Waiting room', corridor: 'Corridor' };
export const WAITING_FOR = {
  doctor: 'Doctor', 'test-result': 'Test result', specialist: 'Specialist opinion', bed: 'Bed', transport: 'Transport', other: 'Other',
};
// Four example escalation levels. A site names its own. Always set by a person.
export const LEVELS = { 1: 'Level 1: normal', 2: 'Level 2: busy', 3: 'Level 3: under pressure', 4: 'Level 4: full capacity' };

// Example settings, not standards. A site sets its own.
export const SETTINGS = {
  inDepartmentHours: 4,       // KPI 1: time in department limit
  admitWaitHours: 12,         // KPI 3: decisions to admit counted over this
  handoverMinutes: 30,        // KPI 4 and guide rule 3: ambulance handover limit
  guideAdmitWaitHours: 4,     // guide rule 1
  triggers: { inDepartment: 30, admitWaiting: 6, ambulancesWaiting: 2 }, // guide rule 2 and the escalation screen
};
export const HOLD_SECONDS = 5; // the screen holds a stage tap this long, with Undo, before it is saved
// After the hold, a "Left" saved by mistake can still be put back by the charge nurse for this long
// (ospeli_codes_reopen, people only; ospeli/ospeli#307). Example setting, set locally.
export const PUT_BACK_MINUTES = 30;

const WELCH = 'Welch SJ et al. Emergency department operational metrics, measures and definitions. Ann Emerg Med 2011;58(1):33-40, PMID 21067846, doi:10.1016/j.annemergmed.2010.08.040';
const ASPLIN = 'Asplin BR et al. A conceptual model of emergency department crowding. Ann Emerg Med 2003;42(2):173-80, PMID 12883504, doi:10.1067/mem.2003.302';
export const GUIDE_RULES = [
  { id: 'admit-waits', name: 'Long waits after a decision to admit',
    basis: `Example setting, not a standard: ${SETTINGS.guideAdmitWaitHours} hours from the decision to admit, set locally. The interval is named as in ${WELCH}. A bed is the whole hospital's to find; this is a list for the bed meeting, advice only.` },
  { id: 'crowding', name: 'Crowding triggers met',
    basis: `Example setting, not a standard: the triggers (patients in the department over ${SETTINGS.triggers.inDepartment}, decisions to admit waiting over ${SETTINGS.triggers.admitWaiting}, ambulances waiting over ${SETTINGS.triggers.ambulancesWaiting}) are set locally. Arrivals, flow inside and leaving are grouped as in ${ASPLIN}. A person sets the level; the guide never does.` },
  { id: 'handover-late', name: 'Ambulance waiting past the handover limit',
    basis: `Example setting, not a standard: ${SETTINGS.handoverMinutes} minutes from arrival, set locally. No published standard was found for the limit.` },
];

const KIND_STUB = [{ id: 'ed', CODE_KINDS: [{ id: CODE_KIND, word: 'Emergency attendance', services: { [SERVICE]: 'Emergency department' }, sources: ['walk-in', 'referral', 'transfer-in'], placeTypes: ['department'],
  openRoles: ['ae-nic'], stageRoles: ['ae-nic'], closeRoles: ['ae-nic'], stages: STAGES, openStage: S.arrived, reopenMinutes: PUT_BACK_MINUTES }] }];

export const MODULE_EVENT_TYPES = ['ed.arrival-mode', 'ed.handover-done', 'ed.area-set', 'ed.waiting-for', 'ed.escalation-set', 'ed.guide-set'];

// Replay the log: Map code -> attendance, in the order opened.
//   { code, state, closeReason, stage, arrivedAt, triagedAt, seenAt, admitAt, decision, bedAt, endedAt, endStage,
//     mode, handoverAt, area, waitingFor, error, closedAt }
// A "Left" stage taken back by a person (code.reopened, ospeli/ospeli#307) is not in c.stages, so the
// attendance is in the department again and is not counted as left by any measure.
// Times are the stage's own event time (`at`): only a person's tap writes a stage.
export function deriveEd(events, { packs = KIND_STUB } = {}) {
  const { codes } = deriveCodes(events, { packs });
  const out = new Map();
  for (const c of codes.values()) {
    if (c.kind !== CODE_KIND) continue;
    const first = (id) => c.stages.find((s) => s.stage === id)?.at ?? null;
    const ended = c.stages.find((s) => FINAL.includes(s.stage)) || null;
    const decisions = c.stages.filter((s) => s.stage === S.admit || s.stage === S.home);
    out.set(c.code, {
      code: c.code, state: c.state, closeReason: c.closeReason, error: c.closeReason === 'Opened in error', closedAt: c.closedAt,
      stage: c.stage, arrivedAt: first(S.arrived) ?? c.openedAt, triagedAt: first(S.triaged), seenAt: first(S.seen), admitAt: first(S.admit),
      decision: decisions.length ? decisions.at(-1).stage : null, bedAt: first(S.bed), endedAt: ended?.at ?? null, endStage: ended?.stage ?? null,
      mode: null, handoverAt: null, area: null, waitingFor: null,
    });
  }
  for (const e of events) {
    const a = out.get(e.subject);
    if (!a || !MODULE_EVENT_TYPES.includes(e.type)) continue;
    const d = e.data || {};
    if (e.type === 'ed.arrival-mode' && MODES[d.mode]) a.mode = d.mode;
    else if (e.type === 'ed.handover-done' && a.mode === 'ambulance' && !a.handoverAt) a.handoverAt = e.at;
    else if (e.type === 'ed.area-set' && (d.area === null || AREAS[d.area])) a.area = d.area;
    else if (e.type === 'ed.waiting-for' && (d.reason === null || WAITING_FOR[d.reason])) a.waitingFor = d.reason;
  }
  return out;
}

// Attendances that count: a code opened in error is left out of every list and measure.
const real = (m) => [...m.values()].filter((a) => !a.error);
const inPeriod = (iso, since, until) => iso != null && iso >= since && iso < until;
const mins = (a, b) => (Date.parse(b) - Date.parse(a)) / MIN;
export function median(xs) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
// In the department now: arrived, not left, not opened in error, not closed.
export const isIn = (a) => !a.error && a.state === 'open' && !a.endStage;
export const ambulanceWaiting = (a) => isIn(a) && a.mode === 'ambulance' && !a.handoverAt;
// Left and closed in the last PUT_BACK_MINUTES: the list a "Left" tapped by mistake is put back from.
export const recentlyLeft = (a, now, minutes = PUT_BACK_MINUTES) => !a.error && a.state === 'closed' && a.endStage && a.stage === a.endStage && a.closedAt
  && Date.parse(now) - Date.parse(a.closedAt) <= minutes * MIN;
export const leftWord = (a) => (a.endStage === S.lbs ? 'Left before being seen' : a.decision === S.home ? 'Left the department' : 'Left for the ward');
export const waitingBed = (a) => isIn(a) && (a.stage === S.admit || a.stage === S.bed);

// ---- the five measures, each (events | derived, { since, until }) -> { value, numerator, denominator, … } ----
const derivedOf = (x) => (x instanceof Map ? x : deriveEd(x));

// 1. Time in department, share within the local limit: attendances that left in the period within
//    the limit from arrival / all attendances that left in the period (left before being seen included).
export function timeInDepartment(x, { since, until, hours = SETTINGS.inDepartmentHours }) {
  const ended = real(derivedOf(x)).filter((a) => inPeriod(a.endedAt, since, until));
  const times = ended.map((a) => mins(a.arrivedAt, a.endedAt));
  const within = times.filter((m) => m <= hours * 60).length;
  return { value: ended.length ? within / ended.length : null, numerator: within, denominator: ended.length, n: ended.length, medianMinutes: median(times) };
}
// 2. ED time to triage: arrival to triage recorded, median minutes, for attendances triaged in the period.
//    Left out: attendances that left in the period with no triage recorded (their number is shown).
export function timeToTriage(x, { since, until }) {
  const all = real(derivedOf(x));
  const done = all.filter((a) => inPeriod(a.triagedAt, since, until));
  const leftOut = all.filter((a) => inPeriod(a.endedAt, since, until) && !a.triagedAt).length;
  const m = median(done.map((a) => mins(a.arrivedAt, a.triagedAt)));
  return { value: m, numerator: null, denominator: null, n: done.length, leftOut };
}
// 3. Decision to admit to departure: the first decision to admit to leaving the department, median
//    hours, and how many over the local limit, for admitted attendances that left in the period.
export function decisionToDeparture(x, { since, until, hours = SETTINGS.admitWaitHours }) {
  const left = real(derivedOf(x)).filter((a) => a.admitAt && a.decision === S.admit && a.endStage === S.departed && inPeriod(a.endedAt, since, until));
  const h = left.map((a) => mins(a.admitAt, a.endedAt) / 60);
  return { value: median(h), numerator: h.filter((v) => v > hours).length, denominator: left.length, n: left.length, over: h.filter((v) => v > hours).length };
}
// 4. Ambulance handover time: ambulance arrival to handover done, median minutes, and how many over
//    the local limit, for handovers done in the period.
export function handoverTime(x, { since, until, minutes = SETTINGS.handoverMinutes }) {
  const done = real(derivedOf(x)).filter((a) => a.mode === 'ambulance' && inPeriod(a.handoverAt, since, until));
  const m = done.map((a) => mins(a.arrivedAt, a.handoverAt));
  return { value: median(m), numerator: m.filter((v) => v > minutes).length, denominator: done.length, n: done.length, over: m.filter((v) => v > minutes).length };
}
// 5. Left before being seen: attendances that left before being seen / all attendances that left, in the period.
export function leftBeforeSeen(x, { since, until }) {
  const ended = real(derivedOf(x)).filter((a) => inPeriod(a.endedAt, since, until));
  const lbs = ended.filter((a) => a.endStage === S.lbs).length;
  return { value: ended.length ? lbs / ended.length : null, numerator: lbs, denominator: ended.length, n: ended.length };
}

// ---- the board ----
export function counts(d) {
  const ins = real(d).filter(isIn);
  return {
    inDepartment: ins.length,
    waitingTriage: ins.filter((a) => a.stage === S.arrived).length,
    waitingSeen: ins.filter((a) => a.stage === S.arrived || a.stage === S.triaged).length,
    waitingBed: ins.filter(waitingBed).length,
    ambulancesWaiting: ins.filter(ambulanceWaiting).length,
  };
}
// The escalation level: the last one a person set. Level 1 until anyone sets one.
export function escalationOf(events) {
  const sets = events.filter((e) => e.type === 'ed.escalation-set' && e.subject === ESCALATION_SUBJECT && LEVELS[e.data?.level]);
  const last = sets.at(-1);
  return { level: last ? last.data.level : 1, setAt: last?.at ?? null, byRole: last?.actorRole ?? null,
    history: sets.slice(-10).reverse().map((e) => ({ level: e.data.level, at: e.at, byRole: e.actorRole })) };
}
// The triggers, counted from the board. Example settings, not standards.
export function triggersOf(n) {
  const t = SETTINGS.triggers;
  return [
    { id: 'in-department', word: `Patients in the department over ${t.inDepartment}`, value: n.inDepartment, limit: t.inDepartment, met: n.inDepartment > t.inDepartment },
    { id: 'admit-waiting', word: `Decisions to admit waiting for a bed over ${t.admitWaiting}`, value: n.waitingBed, limit: t.admitWaiting, met: n.waitingBed > t.admitWaiting },
    { id: 'ambulances-waiting', word: `Ambulances waiting to hand over over ${t.ambulancesWaiting}`, value: n.ambulancesWaiting, limit: t.ambulancesWaiting, met: n.ambulancesWaiting > t.ambulancesWaiting },
  ];
}
export const suggestedLevel = (triggers) => Math.min(4, 1 + triggers.filter((t) => t.met).length);
export function guideOn(events) {
  const last = events.filter((e) => e.type === 'ed.guide-set' && e.subject === GUIDE_SUBJECT).at(-1);
  return last ? last.data?.on !== false : true;
}

const label = (code) => { const m = /^pc-0*(\d+)$/.exec(code); return m ? `Patient P${m[1]}` : code; };

// ---- the three guide rules: each returns suggestions; none acts ----
export function ruleAdmitWaits(d, { now, hours = SETTINGS.guideAdmitWaitHours }) {
  const long = real(d).filter((a) => waitingBed(a) && a.admitAt && mins(a.admitAt, now) > hours * 60)
    .map((a) => ({ code: a.code, label: label(a.code), hours: Math.floor(mins(a.admitAt, now) / 60) }))
    .sort((a, b) => b.hours - a.hours);
  if (!long.length) return [];
  return [{ rule: 'admit-waits', id: 'admit-waits', text: `${long.length} ${long.length === 1 ? 'patient has' : 'patients have'} waited over ${hours} hours since the decision to admit.`,
    why: `For the bed meeting: ${long.slice(0, 5).map((x) => `${x.label} ${x.hours} h`).join(', ')}${long.length > 5 ? ', …' : ''}. Advice only.`,
    basis: GUIDE_RULES[0].basis, patients: long, action: null, actions: [] }];
}
export function ruleCrowding(d, events) {
  const tr = triggersOf(counts(d));
  const met = tr.filter((t) => t.met);
  const cur = escalationOf(events).level;
  const want = suggestedLevel(tr);
  if (!met.length || want <= cur) return [];
  const action = { command: 'ospeli_ed_escalation_set', input: { level: want, expectedLevel: cur }, label: `Set ${LEVELS[want].toLowerCase()}` };
  return [{ rule: 'crowding', id: 'crowding', text: `${met.length} crowding ${met.length === 1 ? 'trigger is' : 'triggers are'} met: consider ${LEVELS[want].toLowerCase()}.`,
    why: `${met.map((t) => `${t.word} (now ${t.value})`).join('; ')}. The level is ${LEVELS[cur].toLowerCase()} now. The charge nurse or the operations manager decides.`,
    basis: GUIDE_RULES[1].basis, action, actions: [action] }];
}
export function ruleHandoverLate(d, { now, minutes = SETTINGS.handoverMinutes }) {
  const late = real(d).filter((a) => ambulanceWaiting(a) && mins(a.arrivedAt, now) > minutes);
  if (!late.length) return [];
  const corridor = real(d).filter((a) => isIn(a) && a.area === 'corridor').length;
  const byArea = Object.entries(AREAS).map(([k, w]) => [w, real(d).filter((a) => isIn(a) && a.area === k).length]).filter(([, n]) => n);
  return [{ rule: 'handover-late', id: 'handover-late', text: `${late.length} ${late.length === 1 ? 'ambulance has' : 'ambulances have'} waited over ${minutes} minutes to hand over.`,
    why: `For the operations manager. Longest: ${Math.floor(Math.max(...late.map((a) => mins(a.arrivedAt, now))))} min. In the department by area: ${byArea.length ? byArea.map(([w, n]) => `${w} ${n}`).join(', ') : 'no areas set'}; corridor ${corridor}.`,
    basis: GUIDE_RULES[2].basis, action: null, actions: [] }];
}
export function suggestions(d, events, { now }) {
  if (!guideOn(events)) return [];
  return [...ruleAdmitWaits(d, { now }), ...ruleCrowding(d, events), ...ruleHandoverLate(d, { now })];
}
