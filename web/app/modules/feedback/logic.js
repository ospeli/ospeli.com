// Patient feedback: pure functions. Derive each feedback record from the event log, work out its
// due dates, the four KPIs, the themes board and the guide's fixed rules. No screen code, no
// storage and no clock: every caller passes `now` in.
//
// A record is a complaint, a concern, a compliment or a feedback card. It holds no personal
// details: the person is the record's reference code, the owner is a role, and the optional note
// was checked before it was kept (commands.js). Measures are of the service and the process,
// never of a person.

import { percentOf } from '../../core/durations.js';
import { median, DAY, MIN } from '../../core/kit.js';
import { roleById } from '../../core/model.js';

export const EVENT = {
  logged: 'feedback.logged',
  acknowledged: 'feedback.acknowledged',
  ownerSet: 'feedback.owner-set',
  replied: 'feedback.replied',
  closed: 'feedback.closed',
  clinical: 'feedback.clinical-review',
  clinicalReturned: 'feedback.clinical-review-returned',
  shared: 'feedback.shared',
  actionAgreed: 'feedback.action-agreed',
  actionClosed: 'feedback.action-closed',
  // ospeli/ospeli#221 items 4 and 5. Added 4 Dec 2026; additive only: no earlier event changed shape,
  // and a log without them replays exactly as before.
  replyDateAgreed: 'feedback.reply-date-agreed', // data { date: 'YYYY-MM-DD' site local, dueAt: the end of that day }
  updateGiven: 'feedback.update-given',          // data { date: 'YYYY-MM-DD' site local: the day it was given }
  entryUndone: 'feedback.entry-undone',          // data { entry: 'reply-date' | 'update', date, of: the time the undone entry was made }
  // ospeli/ospeli#340 (pilot pack P10), additive only: feedback.closed may also carry
  // { followUpDate: 'YYYY-MM-DD' site local, followUpRole: a role id } on a complaint, and
  // { onTheSpot: true, whatWasDone: checked short text } on a concern sorted out on the spot.
  // ospeli/ospeli#350, additive only: the follow-up promised at closing, recorded as done. A date and
  // one pick, nothing about what was said. Taken back by entryUndone with entry 'follow-up'.
  followedUp: 'feedback.followed-up', // data { date: 'YYYY-MM-DD' site local: the day it was done, how: a FOLLOW_UP_HOW id }
};
// How a follow-up went (#350): one pick, no words.
export const FOLLOW_UP_HOW = { spoke: 'Spoke with the person', 'not-reached': 'Could not reach them', 'change-checked': 'Checked the agreed change is in place' };
// A complaint closes only with a follow-up date and the role that follows it up (#340). One
// withdrawn by the person has nothing to follow up with them.
export const needsFollowUp = (r, outcome) => r.kind === 'complaint' && outcome !== 'withdrawn';
export const FOLLOW_UP_REFUSAL = 'Add a follow-up date and who follows it up before closing.';
export const WHAT_WAS_DONE_REFUSAL = 'What was done? Add a few words or pick one, about how it was sorted out on the spot, never who.';
// What was done for a concern sorted out on the spot (#340, #382): picks, so the desk taps and types
// nothing. Each theme has its own short list; its first line is the one the example data uses. Plain
// service steps, never a clinical one. An example list, not a standard.
export const SPOT_DONE_PICKS = {
  'explained-wait': 'Explained the wait and gave an expected time', 'checked-queue': 'Checked their place in the queue and told them',
  'next-steps': 'Went through the next steps again', 'wrote-steps': 'Wrote the next steps down for them',
  cleaned: 'Area cleaned and tidied', 'moved-seat': 'Moved them to a quieter or cooler place',
  booked: 'Booked the next appointment at the desk', 'showed-way': 'Showed them the way',
  'fresh-meal': 'A fresh meal was brought', 'other-choice': 'Offered another choice',
  'form-fixed': 'Form checked and corrected at the desk', 'explained-bill': 'Went through the invoice with them',
  apologised: 'Apologised and talked it through', 'told-lead': 'Listened and passed it to the team lead',
  'sorted-there': 'Sorted out with the person there and then',
};
export const SPOT_DONE = {
  waiting: ['explained-wait', 'checked-queue', 'apologised'], communication: ['next-steps', 'wrote-steps', 'apologised'],
  environment: ['cleaned', 'moved-seat', 'apologised'], access: ['booked', 'showed-way', 'apologised'],
  food: ['fresh-meal', 'other-choice', 'apologised'], billing: ['form-fixed', 'explained-bill', 'apologised'],
  attitude: ['apologised', 'told-lead', 'sorted-there'], other: ['sorted-there', 'apologised'],
};
export const spotDoneFor = (theme) => SPOT_DONE[theme] || SPOT_DONE.other;
// "Did they leave satisfied?" (#382), asked when a concern is sorted out on the spot. Yes and Not sure
// close it as sorted; No keeps it open as a concern, so an unhappy person is not lost.
export const LEFT_SATISFIED = { yes: 'Yes', 'not-sure': 'Not sure', no: 'No' };

export const RECORD_ID_PATTERN = '^fb-[0-9]{5}$';
export const ACTION_ID_PATTERN = '^fb-[0-9]{5}-a[0-9]{1,2}$';
export const NOTE_MAX = 140;

export const KINDS = {
  complaint: { name: 'Complaint', timed: true },
  concern: { name: 'Concern', timed: true },
  compliment: { name: 'Compliment', timed: false },
  card: { name: 'Feedback card', timed: false },
};
// How it reached the service. "card" is only for the hand-over feedback card.
export const CHANNELS = {
  'in-person': 'In person', phone: 'Phone', letter: 'Letter', email: 'Email', 'online-form': 'Online form', card: 'Feedback card', other: 'Other',
};
export const STAFF_CHANNELS = Object.keys(CHANNELS).filter((c) => c !== 'card');
// How the site acknowledged or replied. Ospeli records that it happened; it sends nothing.
export const REPLY_CHANNELS = { letter: 'Letter', email: 'Email', phone: 'Phone call', meeting: 'Meeting in person' };

// Themes describe a service or a process, never a person. "staff attitude" is the attitude met in
// the service as a whole; no member of staff is named, scored or ranked. `card` is the patient's word.
export const THEMES = {
  waiting: { name: 'Waiting', card: 'Waiting' },
  communication: { name: 'Information and communication', card: 'Being kept informed' },
  environment: { name: 'Environment and cleanliness', card: 'Cleanliness and comfort' },
  access: { name: 'Access and booking', card: 'Getting an appointment' },
  food: { name: 'Food and drink', card: 'Food and drink' },
  billing: { name: 'Billing and paperwork', card: 'Bills and forms' },
  attitude: { name: 'Staff attitude (the service, never a person)', card: 'How we treated you' },
  other: { name: 'Other', card: 'Something else' },
};
// #371 (RULES 3): at a small clinic one room or one session is one doctor, so a "Staff attitude" note
// that names a room, a session or a job title may point to one person. It is asked about once before
// it is saved; the person decides (Save anyway, or Change it). Returns the words found, or null.
// A single job title only: "the doctors" or "nurses" is a group, not one person.
export const ONE_PERSON_ASK = 'This may point to one person. Save anyway?';
const TITLES = ['doctor', 'dr', 'physician', 'gp', 'consultant', 'registrar', 'surgeon', 'specialist', 'medical officer', 'nurse', 'matron', 'midwife',
  'receptionist', 'clerk', 'cashier', 'pharmacist', 'dispenser', 'dentist', 'hygienist', 'therapist', 'physio', 'physiotherapist', 'optometrist', 'optician',
  'radiographer', 'sonographer', 'technician', 'lab tech', 'phlebotomist', 'dietitian', 'porter', 'cleaner', 'guard', 'manager', 'supervisor', 'paediatrician',
  'pediatrician', 'gynaecologist', 'gynecologist', 'obstetrician', 'cardiologist', 'dermatologist', 'psychiatrist', 'psychologist', 'counsellor', 'counselor',
  'paramedic', 'attendant', 'orderly', 'intern', 'scheduler'];
const ONE_PERSON_RES = [
  /\b(?:consulting |treatment |exam(?:ination)? |dental )?(?:room|rm|cubicle|booth|office|surgery)\s*(?:no\.?\s*)?(?:\d+|[a-z]\b)/i,
  /\bsessions?\b/i,
  /\b\d{1,2}(?::\d{2})?\s*(?:am|pm)?\s+(?:clinic|list)\b/i,
  new RegExp(`\\b(?:${TITLES.map((t) => t.replace(/ /g, '\\s+')).join('|')})\\b(?!s\\b)`, 'i'),
];
export function onePersonIn(text) {
  if (typeof text !== 'string') return null;
  for (const re of ONE_PERSON_RES) { const m = re.exec(text); if (m) return m[0].trim(); }
  return null;
}
export const FACES = [[1, 'Very poor'], [2, 'Poor'], [3, 'OK'], [4, 'Good'], [5, 'Very good']];

// Stages for a complaint or concern, after the handling steps ISO 10002 describes, in plain words.
// A compliment or card is recorded, and can be shared with the service.
export const STAGES = {
  received: 'Received', acknowledged: 'Acknowledged', replied: 'Replied', closed: 'Closed', recorded: 'Recorded', shared: 'Shared with the service',
};
export const TIMED_STAGES = ['received', 'acknowledged', 'replied', 'closed'];
export const OUTCOMES = { resolved: 'Resolved', 'partly-resolved': 'Partly resolved', 'not-resolved': 'Not resolved', withdrawn: 'Withdrawn by the person' };
export const ACTION_KINDS = {
  'process-change': 'Change how something is done',
  information: 'Improve information or signs',
  environment: 'Fix something in the building or room',
  'team-learning': 'Share the learning with the team',
  review: 'Review it with the service',
  other: 'Other',
};
export const OWNER_ROLES = ['patient-liaison', 'ward-nurse', 'quality-lead', 'ops-manager'];
// In this module the role "ward-nurse" stands for whoever leads the ward or department the
// feedback is about. A display label only: the role id and the core's role name do not change.
const ROLE_LABELS = { 'ward-nurse': 'Ward or department lead' };
export const roleLabel = (id) => ROLE_LABELS[id] || roleById(id)?.name || id;
// Whose a record is: the role, and the service it is about.
export const ownerText = (role, serviceName) => (role ? `${roleLabel(role)} · ${serviceName}` : null);
export const DUE_IN_DAYS = [7, 14, 30, 60, 90];
// ospeli/ospeli#221 items 4 and 5. Example settings, set locally, not a standard.
export const UPDATE_EVERY_DAYS = 14;  // guide: "Is an update due?" this long after the mark or the last update
export const UNDO_MINUTES = 10;       // a person may take back their own entry this long after making it
export const NEW_DATE_MAX_DAYS = 180; // a new reply date further ahead than this is refused as a likely typing slip

// The due dates, in one place. Example settings, set locally, not a standard: ISO 10002 names the
// handling steps, not the number of days.
export const SETTINGS = {
  ackWorkingDays: 2,
  replyWorkingDays: 10,
  remindDaysBefore: 3,
  followUpDays: 7, // #382: the close step's follow-up date starts this many days on (the person can change it)
  basis: 'Example settings, set locally, not a standard. ISO 10002 names the handling steps, not the number of days.',
};
// The follow-up date a complaint's close step starts with (#382): `today` (site local 'YYYY-MM-DD')
// plus the site's followUpDays.
export const followUpDefault = (today, s = SETTINGS) => new Date(Date.parse(`${today}T00:00:00Z`) + (s.followUpDays ?? SETTINGS.followUpDays) * 864e5).toISOString().slice(0, 10);
export const settingsText = (s = SETTINGS) => `Acknowledge within ${s.ackWorkingDays} working days, reply within ${s.replyWorkingDays} working days (Monday to Friday). ${s.basis}`;

// Add working days (Monday to Friday, site local time), keeping the time of day.
export function addWorkingDays(iso, n, offsetMinutes = 0) {
  let t = Date.parse(iso);
  for (let added = 0; added < n;) {
    t += DAY;
    const wd = new Date(t + offsetMinutes * MIN).getUTCDay();
    if (wd !== 0 && wd !== 6) added += 1;
  }
  return new Date(t).toISOString();
}
const days = (a, b) => (Date.parse(b) - Date.parse(a)) / DAY;
// A day in site local time, 'YYYY-MM-DD', and the moments it starts and ends.
export const localDate = (iso, offsetMinutes = 0) => new Date(Date.parse(iso) + offsetMinutes * MIN).toISOString().slice(0, 10);
export const dayStart = (date, offsetMinutes = 0) => new Date(Date.parse(`${date}T00:00:00.000Z`) - offsetMinutes * MIN).toISOString();
export const dayEnd = (date, offsetMinutes = 0) => new Date(Date.parse(`${date}T00:00:00.000Z`) + DAY - 1 - offsetMinutes * MIN).toISOString();
export const isDate = (s) => {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const t = Date.parse(`${s}T00:00:00.000Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === s;
};
const round1 = (x) => (x == null ? null : Math.round(x * 10) / 10);
export const nextRecordId = (events) => {
  let max = 0;
  for (const e of events) if (e.type === EVENT.logged) { const n = Number(String(e.subject).slice(3)); if (n > max) max = n; }
  return `fb-${String(max + 1).padStart(5, '0')}`;
};

// Every record from the event log. Events for a record that was never logged are ignored.
export function deriveRecords(events, { offsetMinutes = 0, settings = SETTINGS } = {}) {
  const map = new Map();
  for (const e of events) {
    if (!e.type.startsWith('feedback.')) continue;
    if (e.type === EVENT.logged) {
      const d = e.data || {};
      const timed = !!KINDS[d.kind]?.timed;
      const receivedAt = d.receivedAt || e.at;
      map.set(e.subject, {
        id: e.subject, kind: d.kind, channel: d.channel, serviceId: d.serviceId, theme: d.theme ?? null, rating: d.rating ?? null,
        note: d.note ?? null, clinical: false, clinicalAt: null, clinicalPeriods: [], ownerRole: timed ? (d.ownerRole || 'patient-liaison') : null,
        receivedAt, loggedAt: e.at, loggedByRole: e.actorRole,
        acknowledgedAt: null, ackChannel: null, repliedAt: null, replyChannel: null, closedAt: null, outcome: null, sharedAt: null,
        stage: timed ? 'received' : 'recorded',
        ackDueAt: timed ? addWorkingDays(receivedAt, settings.ackWorkingDays, offsetMinutes) : null,
        replyDueAt: timed ? addWorkingDays(receivedAt, settings.replyWorkingDays, offsetMinutes) : null,
        actions: [], timeline: [{ step: 'received', at: receivedAt, role: e.actorRole, channel: d.channel }],
        replyDates: [], updates: [], // #221 items 4 and 5: entries, each { date, at, role, undone }
        // #382: a concern the person left unhappy with ("No") stays open with what was tried; additive only.
        ...(d.leftSatisfied ? { leftSatisfied: d.leftSatisfied } : {}), ...(d.whatWasDone != null ? { whatWasDone: d.whatWasDone } : {}),
        // #350: r.followUps, entries each { date, how, at, role, undone }, is added only when the log has
        // one, so an older log replays to exactly the record it made before. Read it with `|| []`.
      });
      continue;
    }
    const r = map.get(e.subject);
    if (!r) continue;
    const d = e.data || {};
    const line = (step, extra = {}) => r.timeline.push({ step, at: e.at, role: e.actorRole, ...extra });
    if (e.type === EVENT.acknowledged) { r.acknowledgedAt = e.at; r.ackChannel = d.channel ?? null; r.stage = 'acknowledged'; line('acknowledged', { channel: d.channel }); }
    else if (e.type === EVENT.replied) { r.repliedAt = e.at; r.replyChannel = d.channel ?? null; r.stage = 'replied'; line('replied', { channel: d.channel }); }
    else if (e.type === EVENT.closed) {
      r.closedAt = e.at; r.outcome = d.outcome ?? null; r.stage = 'closed';
      // #340 service recovery, additive only: a record gains these fields only when its close carries
      // them, so an older log replays to exactly the record it made before. Read them with `?? null`.
      if (d.onTheSpot) r.onTheSpot = true;
      if (d.whatWasDone != null) r.whatWasDone = d.whatWasDone;
      if (d.leftSatisfied != null) r.leftSatisfied = d.leftSatisfied; // #382
      if (d.followUpDate != null) { r.followUpDate = d.followUpDate; r.followUpRole = d.followUpRole ?? null; }
      line('closed', { outcome: d.outcome });
    }
    else if (e.type === EVENT.ownerSet) { r.ownerRole = d.ownerRole; line('owner-set', { ownerRole: d.ownerRole }); }
    else if (e.type === EVENT.clinical && !r.clinical) {
      // #352 item 2: a mark entered late keeps both times. clinicalAt (the clock: days since marked,
      // "Is an update due?", the list order) is when it happened; the timeline line keeps when it was
      // entered and by which role (clinicalMarkOf). The period the reply measures read stays at the
      // entry, so a late mark cannot take a complaint out of the second figure after the event. A
      // mark with no happenedAt, and an older log, replay exactly as before.
      r.clinical = true; r.clinicalAt = d.happenedAt || e.at;
      r.clinicalPeriods.push({ from: e.at, to: null });
      line('clinical-review', d.happenedAt ? { happenedAt: d.happenedAt } : {});
    }
    else if (e.type === EVENT.clinicalReturned && r.clinical) { r.clinical = false; r.clinicalAt = null; r.clinicalPeriods.at(-1).to = e.at; line('clinical-review-returned'); }
    else if (e.type === EVENT.shared) { r.sharedAt = e.at; r.stage = 'shared'; line('shared'); }
    else if (e.type === EVENT.actionAgreed) {
      r.actions.push({ id: d.actionId, what: d.what, ownerRole: d.ownerRole, dueAt: d.dueAt, note: d.note ?? null, agreedAt: e.at, agreedByRole: e.actorRole, closedAt: null, closedByRole: null });
      line('action-agreed', { actionId: d.actionId });
    } else if (e.type === EVENT.actionClosed) {
      const a = r.actions.find((x) => x.id === d.actionId);
      if (a && !a.closedAt) { a.closedAt = e.at; a.closedByRole = e.actorRole; line('action-closed', { actionId: d.actionId }); }
    } else if (e.type === EVENT.replyDateAgreed) {
      r.replyDates.push({ date: d.date, dueAt: d.dueAt, at: e.at, role: e.actorRole, undone: false });
      line('reply-date-agreed', { date: d.date });
    } else if (e.type === EVENT.updateGiven) {
      r.updates.push({ date: d.date, at: e.at, role: e.actorRole, undone: false });
      line('update-given', { date: d.date });
    } else if (e.type === EVENT.followedUp) {
      (r.followUps ||= []).push({ date: d.date, how: d.how, at: e.at, role: e.actorRole, undone: false });
      line('followed-up', { date: d.date, how: d.how });
    } else if (e.type === EVENT.entryUndone) {
      // A mistaken entry is taken back by a new event, never by changing history: both stay in the log.
      const x = entriesOf(r, d.entry).find((y) => !y.undone && y.at === d.of && y.date === d.date);
      if (x) { x.undone = true; line('entry-undone', { entry: d.entry, date: d.date }); }
    }
  }
  return map;
}

export const isTimed = (r) => !!KINDS[r.kind]?.timed;
// The clinical mark standing now (#352 item 2): when it happened, when it was entered and by which
// role. null when the record is not marked.
export function clinicalMarkOf(r) {
  if (!r.clinical) return null;
  const line = r.timeline.findLast((x) => x.step === 'clinical-review');
  return { happenedAt: r.clinicalAt, enteredAt: line?.at ?? r.clinicalAt, enteredBy: line?.role ?? null };
}
// The new reply date agreed with the person who complained (the latest one standing), and the last
// update given to them. The first reply due date never changes (ospeli/ospeli#221 item 4).
const live = (list) => (list || []).filter((x) => !x.undone);
const entriesOf = (r, entry) => (entry === 'reply-date' ? r.replyDates : entry === 'update' ? r.updates : entry === 'follow-up' ? r.followUps || [] : []);
export const agreedReplyOf = (r) => live(r.replyDates).at(-1) || null;
export const lastUpdateOf = (r) => live(r.updates).map((x) => x.date).sort().at(-1) || null;
export const updatesGivenOf = (r) => live(r.updates).length;
// The entry a role may take back now: the latest one standing, made by that role, within UNDO_MINUTES.
export function undoableEntry(r, entry, role, now) {
  const x = live(entriesOf(r, entry)).sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0)).at(-1);
  if (!x || Date.parse(now) - Date.parse(x.at) > UNDO_MINUTES * MIN) return { entry: null, own: false };
  return { entry: x, own: x.role === role };
}
export const isOpen = (r) => isTimed(r) && r.stage !== 'closed';

// ---- follow-ups (ospeli/ospeli#350) ----
// The follow-up recorded on a closed complaint (the latest standing), or null.
export const followUpDoneOf = (r) => live(r.followUps).at(-1) || null;
// Where a closed complaint's follow-up stands on `today` (site local 'YYYY-MM-DD'): null when it has
// none; 'done' or 'done-late' once recorded; otherwise 'overdue', 'today' or 'coming-up'.
export function followUpState(r, today) {
  if (r.kind !== 'complaint' || r.stage !== 'closed' || !r.followUpDate) return null;
  const done = followUpDoneOf(r);
  if (done) return done.date <= r.followUpDate ? 'done' : 'done-late';
  return r.followUpDate < today ? 'overdue' : r.followUpDate === today ? 'today' : 'coming-up';
}
const FOLLOW_ORDER = { overdue: 0, today: 1, 'coming-up': 2 };
// "Follow-ups due": every closed complaint whose follow-up is not yet recorded. Overdue first (oldest
// date first), then due today, then coming up (nearest first).
export function followUpsDue(records, today) {
  const out = [];
  for (const r of records) {
    const state = followUpState(r, today);
    if (!(state in FOLLOW_ORDER)) continue;
    const late = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${r.followUpDate}T00:00:00Z`)) / DAY);
    const id = r.id.toUpperCase();
    out.push({
      id: `follow-up-${r.id}`, recordId: r.id, date: r.followUpDate, state, followUpRole: r.followUpRole, forRoles: [...new Set([r.followUpRole, 'patient-liaison', 'quality-lead'])],
      daysLate: state === 'overdue' ? late : 0,
      title: state === 'overdue' ? `${id}: follow-up overdue by ${late} day${late === 1 ? '' : 's'}` : state === 'today' ? `${id}: follow-up due today` : `${id}: follow-up due ${r.followUpDate}`,
    });
  }
  return out.sort((a, b) => FOLLOW_ORDER[a.state] - FOLLOW_ORDER[b.state] || (a.date < b.date ? -1 : a.date > b.date ? 1 : a.recordId < b.recordId ? -1 : 1));
}
// The measure (#350 item 3): follow-ups done by their date, out of those that fell due in the period.
// A follow-up falls due once its date has passed, or once it is done. Counts first; a percentage only
// when 10 or more fell due.
export const FOLLOW_UP_DEFINITION = 'Follow-ups done by their date: closed complaints whose follow-up was recorded on or before its date, out of those whose follow-up date is in the period and has passed, or that are already done. A follow-up due today and not yet done is not counted yet. Withdrawn complaints have none.';
export function followUpMeasure(records, { since = null, until = null, today }) {
  const dayIn = (d) => (!since || d >= since) && (!until || d < until);
  let due = 0; let onTime = 0; let done = 0; let overdue = 0;
  for (const r of records) {
    const state = followUpState(r, today);
    if (!state || !dayIn(r.followUpDate)) continue;
    if (state === 'done' || state === 'done-late') { due += 1; done += 1; if (state === 'done') onTime += 1; } else if (state === 'overdue') { due += 1; overdue += 1; }
  }
  return { onTime, due, done, overdue, value: due >= 10 ? percentOf(onTime, due) : null };
}
export const followUpText = ({ onTime, due }) => (!due ? 'No follow-up has fallen due yet'
  : `${onTime} of ${due} follow-up${due === 1 ? '' : 's'} done by their date${due >= 10 ? ` (${percentOf(onTime, due)}%)` : ''}`);

// Was the record with clinical review at this moment?
export const withClinicalAt = (r, iso) => r.clinicalPeriods.some((p) => p.from <= iso && (!p.to || p.to > iso));

// Where a record stands against its due dates at `now`. Clinical review does not take a complaint
// out of the complaints process, and the reply clock never stops for it (ospeli/ospeli#221, decision
// record 2 Dec): a record marked for clinical review and past its reply due date is late, and the
// guide chases it like any other.
export function timing(r, now, settings = SETTINGS) {
  if (!isTimed(r)) return { timed: false, overdue: false, ackOverdue: false, replyOverdue: false, dueSoon: false, daysToReplyDue: null, ackLate: false, replyLate: false };
  const ackLate = r.acknowledgedAt ? r.acknowledgedAt > r.ackDueAt : now > r.ackDueAt;
  const replyLate = r.repliedAt ? r.repliedAt > r.replyDueAt : now > r.replyDueAt;
  const open = r.stage !== 'closed';
  const toDue = days(now, r.replyDueAt);
  const waitingReply = open && !r.repliedAt && r.outcome !== 'withdrawn';
  const ackOverdue = open && !r.acknowledgedAt && now > r.ackDueAt;
  const replyOverdue = waitingReply && now > r.replyDueAt;
  const overdue = ackOverdue || replyOverdue;
  return {
    timed: true, overdue, ackOverdue, replyOverdue, ackLate, replyLate,
    dueSoon: waitingReply && !overdue && toDue <= settings.remindDaysBefore,
    daysToReplyDue: waitingReply ? round1(toDue) : null,
  };
}

// The queue order: overdue first, then the nearest reply due date. A record with clinical review
// keeps its place by its due date.
export function sortQueue(list, now) {
  const key = (r) => {
    const t = timing(r, now);
    return [t.overdue ? 0 : 1, r.repliedAt ? Infinity : Date.parse(r.replyDueAt), Date.parse(r.receivedAt)];
  };
  return [...list].sort((a, b) => {
    const ka = key(a); const kb = key(b);
    for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return ka[i] < kb[i] ? -1 : 1;
    return a.id < b.id ? -1 : 1;
  });
}

// ---- KPIs ----
// Each is (events, { since, until, now, offsetMinutes }) -> { value, numerator, denominator }.
// For a median, numerator is null and denominator is how many complaints the median is of.
// leftOut counts what the definition leaves out, by reason, so the screen can say it beside the number.
//
// Clinical review and the reply measures (ospeli/ospeli#221, decision record 2 Dec): every complaint
// counts in both reply measures, marked for clinical review or not. A second figure beside each leaves
// out the complaints that were with clinical review at their deciding moment (when the reply was sent,
// if that was by the reply due date; otherwise at the reply due date), and says how many, so the mark's
// effect is in sight but never replaces the headline. Nothing changes in a past period.
export const replyDecidedAt = (r) => (r.repliedAt && r.repliedAt <= r.replyDueAt ? r.repliedAt : r.replyDueAt);
const CLINICAL_RULE = 'Complaints marked as passed to clinical review count like every other complaint: the reply clock does not stop for clinical review. A second figure beside it leaves out the complaints that were with clinical review at their deciding moment (when the reply was sent, if that was by the reply due date; otherwise at the reply due date) and says how many; never quote one figure without the other.';
const NOT_COMPLAINTS = 'Concerns, compliments and cards are left out.';
// Half a line on the tile itself (#210): the due dates and the figure count days differently.
const DAY_NOTE = 'Due dates count working days; this figure counts every day.';
export const KPIS = [
  {
    id: 'feedback-ack-time', name: 'Acknowledgement time', unit: 'calendar days', decimals: 1, dayNote: DAY_NOTE,
    definition: 'Median calendar days from a complaint being received to the site acknowledging it, for complaints acknowledged in the period. Complaints with clinical review count as usual.',
    counts: 'Calendar days from received to acknowledged, for each complaint acknowledged in the period.', outOf: 'Complaints acknowledged in the period.',
    leavesOut: NOT_COMPLAINTS, source: 'local definition', target: null,
    targetText: `No target. The acknowledgement due date (${SETTINGS.ackWorkingDays} working days) is an example setting, not a standard.`,
  },
  {
    id: 'feedback-response-time', name: 'Response time', unit: 'calendar days', decimals: 1, dayNote: DAY_NOTE,
    definition: `Median calendar days from a complaint being received to the full reply being sent, for complaints replied to in the period. ${CLINICAL_RULE}`,
    counts: 'Calendar days from received to replied, for each complaint replied to in the period.', outOf: 'Complaints replied to in the period.',
    leavesOut: NOT_COMPLAINTS, source: 'local definition', target: null,
    targetText: `No target. The reply due date (${SETTINGS.replyWorkingDays} working days) is an example setting, not a standard.`,
  },
  {
    id: 'feedback-responses-on-time', name: 'Responses on time', unit: '%', decimals: 0,
    definition: `Complaints replied to by their reply due date, out of complaints whose reply fell due in the period (up to now). ${CLINICAL_RULE}`,
    counts: 'Complaints replied to on or before the reply due date.', outOf: 'Complaints whose reply due date is in the period and has passed.',
    leavesOut: `Complaints withdrawn before a reply. ${NOT_COMPLAINTS}`, source: 'local definition', target: null,
    targetText: `No target. The due date (${SETTINGS.replyWorkingDays} working days) is an example setting, not a standard.`,
  },
  {
    id: 'feedback-actions-closed', name: 'Actions closed on time', unit: '%', decimals: 0,
    definition: 'Actions agreed on a complaint or concern and closed by their due date, out of those actions that fell due in the period (up to now).',
    counts: 'Actions closed on or before their due date.', outOf: 'Actions on complaints and concerns whose due date is in the period and has passed.',
    leavesOut: 'Actions not yet due. The due date of each action is the one the person agreeing it chose.', source: 'local definition', target: null,
    targetText: 'No target set. A site may set one locally.',
  },
];
export const kpiById = (id) => KPIS.find((k) => k.id === id) || null;

const complaints = (events, opts) => [...deriveRecords(events, opts).values()].filter((r) => r.kind === 'complaint');
const inPeriod = (iso, since, until) => !!iso && (!since || iso >= since) && (!until || iso < until);
const atClinical = (r) => withClinicalAt(r, replyDecidedAt(r));

export function kpiAckTime(events, { since, until, offsetMinutes } = {}) {
  const xs = complaints(events, { offsetMinutes }).filter((r) => inPeriod(r.acknowledgedAt, since, until)).map((r) => days(r.receivedAt, r.acknowledgedAt));
  return { value: round1(median(xs)), numerator: null, denominator: xs.length, leftOut: {} };
}
export function kpiResponseTime(events, { since, until, offsetMinutes } = {}) {
  const replied = complaints(events, { offsetMinutes }).filter((r) => inPeriod(r.repliedAt, since, until));
  const took = (list) => list.map((r) => days(r.receivedAt, r.repliedAt));
  const rest = replied.filter((r) => !atClinical(r));
  return { value: round1(median(took(replied))), numerator: null, denominator: replied.length, leftOut: {},
    withoutClinical: { marked: replied.length - rest.length, value: round1(median(took(rest))), numerator: null, denominator: rest.length } };
}
const upTo = (until, now) => (until && now ? (until < now ? until : now) : until || now);
export function kpiResponsesOnTime(events, { since, until, now, offsetMinutes } = {}) {
  const end = upTo(until, now);
  const fell = complaints(events, { offsetMinutes }).filter((r) => inPeriod(r.replyDueAt, since, end));
  const withdrawn = fell.filter((r) => r.outcome === 'withdrawn' && !r.repliedAt);
  const due = fell.filter((r) => !withdrawn.includes(r));
  const onTime = (list) => list.filter((r) => r.repliedAt && r.repliedAt <= r.replyDueAt).length;
  const share = (list) => percentOf(onTime(list), list.length);
  const rest = due.filter((r) => !atClinical(r));
  const out = { value: share(due), numerator: onTime(due), denominator: due.length, leftOut: { withdrawn: withdrawn.length },
    withoutClinical: { marked: due.length - rest.length, value: share(rest), numerator: onTime(rest), denominator: rest.length } };
  // ospeli/ospeli#221 item 4: beside the headline (which stays against the first date), how many had
  // a new date agreed with the person who complained, and how many of those were met. Only when one
  // was agreed, so a log without the new event gives exactly the result it gave before.
  const agreed = due.filter((r) => agreedReplyOf(r));
  if (agreed.length) out.newDate = { agreed: agreed.length, met: agreed.filter((r) => r.repliedAt && r.repliedAt <= agreedReplyOf(r).dueAt).length };
  return out;
}
export function kpiActionsClosed(events, { since, until, now, offsetMinutes } = {}) {
  const end = upTo(until, now);
  const acts = [...deriveRecords(events, { offsetMinutes }).values()].filter(isTimed).flatMap((r) => r.actions).filter((a) => inPeriod(a.dueAt, since, end));
  const ok = acts.filter((a) => a.closedAt && a.closedAt <= a.dueAt).length;
  return { value: percentOf(ok, acts.length), numerator: ok, denominator: acts.length, leftOut: {} };
}
// What the screen says beside a number about what was left out.
export function leftOutText(leftOut = {}) {
  const parts = [];
  if (leftOut.clinical) parts.push(`${leftOut.clinical} with clinical review`);
  if (leftOut.withdrawn) parts.push(`${leftOut.withdrawn} withdrawn before a reply`);
  const n = (leftOut.clinical || 0) + (leftOut.withdrawn || 0);
  return n ? `${n} left out: ${parts.join('; ')}` : null;
}
// The second figure beside a reply measure (ospeli/ospeli#221): the same measure without the
// complaints marked for clinical review, and how many. null when none was marked.
export function withoutClinicalText(k) {
  const w = k.withoutClinical;
  if (!w || !w.marked) return null;
  const v = w.value == null ? 'none left' : k.unit === '%' ? `${w.value}% (${w.numerator} of ${w.denominator})` : `${w.value} ${k.unit} (median of ${w.denominator})`;
  return `Without the ${w.marked} marked for clinical review: ${v}`;
}
// The line beside "Responses on time" (ospeli/ospeli#221 item 4). null when no new date was agreed.
export function newDateText(k) {
  const n = k?.newDate;
  if (!n || !n.agreed) return null;
  return `${n.agreed} had a new date agreed; ${n.met} of those ${n.met === 1 ? 'was' : 'were'} met`;
}
export const KPI_FUNCTIONS = {
  'feedback-ack-time': kpiAckTime, 'feedback-response-time': kpiResponseTime,
  'feedback-responses-on-time': kpiResponsesOnTime, 'feedback-actions-closed': kpiActionsClosed,
};

// ---- the themes board ----
// Counts only. A "higher than usual" flag needs a named method (for example a c-chart) and many
// months of history; the example site holds about one month, so no flag is shown (guide rule 2 is left out).
export const monthOf = (iso, offsetMinutes = 0) => new Date(Date.parse(iso) + offsetMinutes * MIN).toISOString().slice(0, 7);
export function monthBounds(month, offsetMinutes = 0) {
  const [y, m] = month.split('-').map(Number);
  const start = Date.UTC(y, m - 1, 1) - offsetMinutes * MIN;
  const end = Date.UTC(y, m, 1) - offsetMinutes * MIN;
  return { since: new Date(start).toISOString(), until: new Date(end).toISOString() };
}
const blankCounts = () => ({ complaints: 0, concerns: 0, compliments: 0, cards: 0, cardsGood: 0, cardsPoor: 0, actionsAgreed: 0, actionsClosed: 0 });
function add(c, r) {
  if (r.kind === 'complaint') c.complaints += 1;
  else if (r.kind === 'concern') c.concerns += 1;
  else if (r.kind === 'compliment') c.compliments += 1;
  else if (r.kind === 'card') { c.cards += 1; if (r.rating >= 4) c.cardsGood += 1; if (r.rating <= 2) c.cardsPoor += 1; }
  c.actionsAgreed += r.actions.length;
  c.actionsClosed += r.actions.filter((a) => a.closedAt).length;
}
export function themesBoard(records, { since, until, offsetMinutes = 0 } = {}) {
  const list = records.filter((r) => inPeriod(r.receivedAt, since, until));
  const byTheme = new Map(Object.keys(THEMES).map((t) => [t, blankCounts()]));
  const unsaid = blankCounts(); // cards where the person did not pick what it was about
  const byService = new Map();
  const ratings = [0, 0, 0, 0, 0];
  const totals = blankCounts();
  for (const r of list) {
    add(totals, r);
    add(r.theme && byTheme.has(r.theme) ? byTheme.get(r.theme) : unsaid, r);
    if (!byService.has(r.serviceId)) byService.set(r.serviceId, blankCounts());
    add(byService.get(r.serviceId), r);
    if (r.kind === 'card' && r.rating >= 1 && r.rating <= 5) ratings[r.rating - 1] += 1;
  }
  const months = [...new Set(records.map((r) => monthOf(r.receivedAt, offsetMinutes)))].sort().reverse();
  // #208 item 4: there is no clinical theme, so one count says how many complaints and concerns were
  // marked as passed to clinical review (now or earlier). A count only: not by theme or service.
  const clinicalMarked = list.filter((r) => isTimed(r) && r.clinicalPeriods.length > 0).length;
  return {
    records: list.length, totals, ratings, months, clinicalMarked,
    byTheme: [...byTheme.entries()].map(([theme, c]) => ({ theme, ...c })),
    themeNotGiven: unsaid,
    byService: [...byService.entries()].map(([serviceId, c]) => ({ serviceId, ...c })).sort((a, b) => (b.complaints + b.concerns) - (a.complaints + a.concerns) || (b.cards - a.cards)),
  };
}

// ---- the guide: fixed rules, each with its basis; one switch for all ----
export const GUIDE_RULES = [
  {
    id: 'reply-due-soon',
    words: `A complaint or concern is within ${SETTINGS.remindDaysBefore} days of its reply due date, or past it, and no reply is recorded: shown to the owner role and the patient relations lead. A complaint or concern marked for clinical review is chased the same way: the reply clock does not stop for it.`,
    basis: `Fixed rule. The ${SETTINGS.remindDaysBefore} days and the due dates are example settings, not a standard.`,
  },
  {
    id: 'reply-template',
    words: 'A template reply filled from the record\'s picks (type, service, theme, actions agreed), for the owner to edit outside Ospeli. It stores nothing and sends nothing.',
    basis: 'Fixed template, not a model and not a standard. The owner writes the reply.',
  },
  {
    id: 'update-due',
    words: `A complaint or concern marked as passed to clinical review, with no update to the person who complained recorded for ${UPDATE_EVERY_DAYS} days since the mark or the last update: "Is an update due?", shown to the owner role, the Patient relations lead and the Quality lead. It asks about the update only; the clinical review is the site's own.`,
    basis: `Fixed rule. The ${UPDATE_EVERY_DAYS} days are an example setting, not a standard.`,
  },
];
export const GUIDE_LEFT_OUT = 'Not in this version: a "theme higher than usual" flag. It needs a named method such as a c-chart and many months of history; this example site holds about one month.';

export function guideReplyDue(records, now, settings = SETTINGS) {
  const out = [];
  for (const r of records) {
    if (!isOpen(r) || r.repliedAt || r.outcome === 'withdrawn') continue;
    const left = days(now, r.replyDueAt);
    if (left > settings.remindDaysBefore) continue;
    const d = Math.abs(Math.round(left));
    out.push({
      id: `reply-due-${r.id}`, rule: 'reply-due-soon', recordId: r.id, ownerRole: r.ownerRole, forRoles: [...new Set([r.ownerRole, 'patient-liaison'])],
      overdue: left < 0, daysLeft: round1(left),
      title: left < 0 ? `${r.id.toUpperCase()}: reply ${d === 0 ? 'less than a day' : `${d} day${d === 1 ? '' : 's'}`} late` : `${r.id.toUpperCase()}: reply due in ${d === 0 ? 'less than a day' : `${d} day${d === 1 ? '' : 's'}`}`,
      why: GUIDE_RULES[0].basis,
    });
  }
  return out.sort((a, b) => a.daysLeft - b.daysLeft);
}

// Guide rule update-due (ospeli/ospeli#221 item 5): for a record marked for clinical review, "Is an
// update due?" when no update to the person who complained is recorded for UPDATE_EVERY_DAYS since the
// mark or the last update. It never asks whether the review is finished.
export function guideUpdateDue(records, now, { offsetMinutes = 0, every = UPDATE_EVERY_DAYS } = {}) {
  const out = [];
  for (const r of records) {
    if (!isOpen(r) || !r.clinical || r.outcome === 'withdrawn') continue;
    const last = lastUpdateOf(r);
    const from = last && dayStart(last, offsetMinutes) > r.clinicalAt ? dayStart(last, offsetMinutes) : r.clinicalAt;
    if (days(from, now) < every) continue;
    const since = Math.max(0, Math.floor(days(r.clinicalAt, now)));
    out.push({
      id: `update-due-${r.id}`, rule: 'update-due', recordId: r.id, ownerRole: r.ownerRole, forRoles: [...new Set([r.ownerRole, 'patient-liaison', 'quality-lead'])],
      daysSinceMark: since, lastUpdateOn: last,
      title: `${r.id.toUpperCase()}: Is an update due?`,
      line: `Marked as passed to clinical review ${since} day${since === 1 ? '' : 's'} ago; last update to the person who complained: ${last || 'none recorded'}.`,
      why: GUIDE_RULES[2].basis,
    });
  }
  return out.sort((a, b) => b.daysSinceMark - a.daysSinceMark || (a.recordId < b.recordId ? -1 : 1));
}

// Guide rule 3: a fixed template filled from the record's picks. Words in [brackets] are for the
// owner to fill in. No model writes it; nothing is stored or sent.
export function replyTemplate(r, { serviceName, actionName = (k) => ACTION_KINDS[k] || k, dateText = (iso) => iso.slice(0, 10) } = {}) {
  if (!isTimed(r)) return null;
  const theme = (THEMES[r.theme]?.name || 'your experience').replace(/ \(.*\)$/, '').toLowerCase();
  const lines = [
    `Reference ${r.id.toUpperCase()}`,
    '',
    `Thank you for telling us about ${theme} at ${serviceName || 'our service'}.`,
    'What we looked at: [what was checked, in plain words]',
    'What we found: [what happened, about the service and the process]',
  ];
  if (r.actions.length) {
    lines.push('What we have agreed to do:');
    for (const a of r.actions) lines.push(`- ${actionName(a.what)}, by ${dateText(a.dueAt)}`);
  } else lines.push('What we will do: [the change agreed, and by when]');
  if (r.clinical || r.clinicalPeriods.length) lines.push('The part about clinical care has been passed to clinical review, who will reply on that part. [how and when]');
  lines.push('If you are not happy with this reply: [how to take it further at your organisation]');
  return lines.join('\n');
}

// #352 (from #221): who may open the Clinical review list. The mark says a complaint is about
// someone's care, so the list is for the Patient relations lead and the Quality lead.
export const CLINICAL_VIEW_ROLES = ['patient-liaison', 'quality-lead'];
