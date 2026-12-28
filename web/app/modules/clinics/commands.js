// Outpatient clinics (area A1): the module's pack (see core/modules.js for the contract).
// Plain data and pure functions; no screen code, so the same file runs in the browser, in tests
// and on a site's own server.
//
// Sessions, slots and appointments are the shared slot object's (core/slots.js, ospeli_slots_*);
// patient codes are the shared patient code object's (core/codes.js, ospeli_codes_*). This module
// writes no booking or code event of its own: "Add a patient here now" (#419) runs the two shared
// commands as one change, so a phone with no signal keeps it as one tap. Its clinics.* events are the
// guide switch, and the long-wait check-in (#339: a person's tap, its undo, and the site's wait limit).
// Its own commands are two reads (the queue, the day summary), the guide switch, the add here now,
// the check-in and the wait limit.
//
// Operations only: no clinical record, no reason for the visit, no urgency or priority of a
// referral, no advice on treatment. A clinic is a service at a place, never a person: no figure
// names, times or ranks a clinician. A patient is a code ("Patient P12"); two codes are never
// matched as one person. Nothing here calls a model. Every event records the role, never a person.

import {
  CommandError, ALL_ROLES, ID, TIME, SYNTHETIC, LIMIT, TOTAL, TRUNCATED, FORMAT, page, WRITE_STATUS, EVENT_SEQS, isSynthetic, MIN, HOUR, DAY, everyWardOrOutside,
} from '../../core/kit.js';
import { currentWords } from '../../core/model.js';
import { WAIT_TO_BE_SEEN } from '../../core/visit-words.js';
import { siteOffsetMinutes } from '../../core/site-clock.js';
import { clockJumpsIn } from '../../core/clock-jump.js';
import { clinicMeasures, clinicWeeks, LATE_TAP_WORDS, LATE_START_MARGIN_MINUTES, waitingNowIn, visitWaitSec, waitMinutesOf, inTimeOrder, LATE_STARTS_SET, LATE_STARTS_OFF, lateStartsOf, lateStartsDefault, longWaitCount, longWaitWords } from '../../core/clinic-measures.js';
import { monthBounds } from '../../core/month-report-actions.js';
import {
  SLOT_EVENT_TYPES, SESSION_STATES, APPOINTMENT_STATES, LEFT_REASON, NO_TIMES_NAME, UNDO_REASONS, UNDO_CLOSES, closedAs, DATE_PATTERN, SESSION_ID_PATTERN, APPOINTMENT_ID_PATTERN, slotCatalogue, deriveSlots, validDate, localDate, addDays,
  slotGrid, localInstant, weekdayOf, nextSessionId, nextAppointmentId, waitMinutes, noShowFromMs, templateOn, dueMs,
} from '../../core/slots.js';
import { CODE_EVENT_TYPES, deriveCodes, appointmentsByCode, codeLabel } from '../../core/codes.js';
import { changeAt as monthChangeAt, WEEK, MONTH_WEEKS } from '../../core/example-month.js';
import {
  SESSION_TYPE, CODE_KIND, GUIDE_SUBJECT, ON_TIME_MINUTES, MIN_GROUP, GUIDE_RULES, guideOn, clinicView, missedRate, slotUtilisation, usedSlots, missedAddedOnTheDay, usedSlotsAddedOnTheDay, referralToFirst, clinicWait, clinicWaitPastBooked,
  startPunctuality, queueOf, dayOf, moveTargets, sessionsFromDerived, waitingReferrals, MOVE_NOTICE_HOURS, LATE_MINUTES, pastBookedMinutes, arrivedAfterBookedMinutes, ruleMissedHigh, ruleEmptySoon, ruleArrivalsBunched,
  WAIT_LIMIT_MINUTES, WAIT_LIMIT_PICKS, CHECK_IN_WORDS, CHECKED_IN, CHECK_IN_UNDONE, WAIT_LIMIT_SET, waitLimitOf, defaultWaitLimit, isOwnSite, waitLimitWords, checksByAppointment, checkInPrompt,
} from './logic.js';

export const id = 'clinics';
export const PREFIX = 'ospeli_clinics_';
export const EVENT_PREFIX = 'clinics.';

// Example services: a pick list, not a standard. A clinic is a service at a place, never a person.
export const SERVICES = {
  'general-medicine': 'General medicine clinic',
  diabetes: 'Diabetes clinic',
  eye: 'Eye clinic',
  antenatal: 'Pregnancy care clinic',
};
// A site's own clinics (pilot pack P23, #360: named on this phone in its own setup). The ids a
// session or a referral may name; the words are the names the site typed, kept on each clinic place
// (serviceNames), and these placeholders only where a place holds none.
export const OWN_SERVICES = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`own-${i + 1}`, `Own clinic ${i + 1}`]));
const ALL_SERVICES = { ...SERVICES, ...OWN_SERVICES };

export const SESSION_TYPES = [
  { id: SESSION_TYPE, word: 'Clinic', timed: true, placeTypes: ['department'], services: ALL_SERVICES,
    runByRoles: ['clinic-nurse'], planRoles: ['outpatient-manager'], bookRoles: ['booking-clerk', 'outpatient-manager'], stepRoles: ['clinic-receptionist', 'clinic-nurse', 'outpatient-manager'] }, // the manager closes out a day's last open steps
];
export const SLOT_TYPES = { new: 'New', 'follow-up': 'Follow-up' };
// Minutes after the booked time before a missed appointment may be recorded. Example setting, not a standard.
export const NO_SHOW_GRACE_MINUTES = 15;

export const CODE_KINDS = [
  { id: CODE_KIND, word: 'Outpatient referral', services: ALL_SERVICES, sources: ['referral', 'walk-in'], placeTypes: ['department'],
    // #400, #402: the front desk opens a new code only for a patient here now (Add a patient here now, on the queue).
    openRoles: ['booking-clerk', 'outpatient-manager'], deskRoles: ['clinic-receptionist'], stageRoles: ['booking-clerk', 'outpatient-manager'], closeRoles: ['booking-clerk', 'outpatient-manager'],
    stages: [{ id: 'referral.accepted', word: 'Referral accepted', after: [] }],
    openStage: 'referral.accepted' },
];

// Every number has a definition and a source. No target is set: where a window or a level is
// used, it is an example setting, not a standard.
const NO_TARGET = 'No target set: track the trend.';
// #146: a held clinic reads "Clinic finished" ("Held" read as delayed or stopped); the state id stays "held".
export const CLINIC_STATE_NAMES = { ...Object.fromEntries(Object.entries(SESSION_STATES).map(([k, v]) => [k, v.name])), held: 'Clinic finished' };
const RUNNING_NOW = 'Running now'; // #195: shown in place of "Planned" while the clinic is on and someone has arrived
export const KPIS = [
  { id: 'missed-appointment-rate', name: 'Missed appointment rate', unit: '%',
    definition: 'Clinic appointments marked "Missed appointment", divided by clinic appointments due in the period. Clinic sessions only: a home visit or outreach day is never counted here. The follow-up after a missed appointment is measured elsewhere.',
    counts: 'Clinic appointments marked missed (the patient never arrived; recorded only after the booked time plus the grace, an example setting of 15 minutes).',
    outOf: 'Clinic appointments whose booked time is in the period.',
    leavesOut: 'Appointments cancelled before the day of the appointment (site date). A patient who arrived and then left is not missed.',
    source: 'local definition (shared helper noShowRate, core/slots.js)', target: null, targetText: NO_TARGET },
  { id: 'slot-utilisation', name: 'Slot utilisation', unit: '%',
    definition: 'Clinic slots used, divided by clinic slots released, for clinic sessions held in the period, after any reduction. A missed appointment counts as used: the slot could not be given to anyone else. Not the same as theatre session utilisation.',
    counts: 'Slots with a booking that kept its place (attended, missed, or arrived and left).',
    outOf: 'Released slots of clinic sessions marked "Clinic finished", after reductions.',
    leavesOut: 'Cancelled sessions, sessions not yet marked "Clinic finished", and sessions not released for booking.',
    source: 'local definition (shared helper utilisation, core/slots.js)', target: null, targetText: NO_TARGET },
  { id: 'referral-to-first-appointment', name: 'Referral to first appointment', unit: 'days',
    definition: 'Days between "Referral accepted" and the first finished clinic visit of the same patient code, median, in all and by service, for codes whose first visit finished in the period. Shown with the number still waiting.',
    counts: 'Codes whose first finished visit after the referral was accepted falls in the period.',
    outOf: 'None (a median).',
    leavesOut: `Referrals with no finished visit yet: they are counted as "still waiting" beside the median, never hidden. A service with fewer than ${MIN_GROUP} codes shows no median (small-number rule, an example setting).`,
    source: 'local definition (shared helpers firstAttendedAfter and stageToFirstAttended, core/codes.js)', target: null, targetText: NO_TARGET },
  { id: 'clinic-wait', name: WAIT_TO_BE_SEEN, unit: 'minutes', // core/visit-words.js: the same words as a walk's Result
    definition: `Minutes between "Arrived" and "Called in", median, in all and by clinic, for patients called in the period. This is the headline: the time patients spend in the clinic. Beside it, the wait past the booked time: minutes from the later of "Arrived" and the booked time to "Called in", median, for the same patients, so an early arrival does not count as the clinic running late. ${LATE_TAP_WORDS} Beside the median, how many waits were under 1 minute (both taps within 60 seconds), a likely late Arrived tap.`,
    counts: 'Clinic appointments called in the period that were marked arrived first.',
    outOf: 'None (a median).', leavesOut: `Patients not called yet (shown live on the queue), and patients closed as "Seen, no times" with no call time (their number is shown beside it). A clinic with fewer than ${MIN_GROUP} patients called shows no median (small-number rule, an example setting).`,
    source: 'local definition (shared helper waitInClinic, core/slots.js)', target: null, targetText: NO_TARGET },
  { id: 'clinic-start-punctuality', name: 'Clinic start punctuality', unit: '%',
    definition: `Clinic sessions held in the period whose first patient was called no later than ${ON_TIME_MINUTES} minutes after the planned start (earlier counts as on time), divided by clinic sessions held in which anyone was called. The ${ON_TIME_MINUTES}-minute window is an example setting, not a standard.`,
    counts: `Sessions held whose first "Called in" came within ${ON_TIME_MINUTES} minutes of the planned start, or before it.`,
    outOf: 'Clinic sessions marked "Clinic finished" in the period with at least one patient called.',
    leavesOut: 'Sessions held in which nobody was called, and sessions held whose patients were all closed as "Seen, no times" with no call time (each number is shown beside it), cancelled sessions and sessions not yet marked "Clinic finished". A session counted late on its first recorded call, where a patient seen with no times arrived before that call, may have started on time: their number is shown beside it.',
    source: 'local definition (shared helper firstCalledVsStart, core/slots.js, also used for theatre sessions)', target: null, targetText: NO_TARGET },
];
const PLANNED = [
  { id: 'template-edit', name: 'Changing clinic templates', status: 'planned', note: 'Planned, not built yet. Templates are shown read-only.' },
  { id: 'reminders', name: 'Recording reminder replies', status: 'planned', note: 'Planned, not built yet.' },
];
const NOT_FOR = 'Not for clinical decisions: Ospeli does not judge how urgent a referral is or who needs follow-up; the waiting list is in order of wait only. Holds no names, dates of birth, contact details or reasons for the visit: a patient is a code, and Ospeli cannot know whether two codes are the same person. Measures clinics and waits, never an individual clinician.';
// A phone linked to its site keeps each tap with its time and sends it when the signal is back (#362, #349).
const OFFLINE = 'No connection: your taps are kept on this phone, with the time you tapped, and sent when the signal is back.';

// ---- the record, read once per call ----
let catalogueCache = null;
const catalogue = () => (catalogueCache ||= slotCatalogue([{ id, SESSION_TYPES, SLOT_TYPES, NO_SHOW_GRACE_MINUTES }], null));
const READ_TYPES = [...new Set([...SLOT_EVENT_TYPES, ...CODE_EVENT_TYPES, 'clinics.guide-set', CHECKED_IN, CHECK_IN_UNDONE, WAIT_LIMIT_SET, LATE_STARTS_SET])];
const WAIT_LIMIT_NOTE = `"${CHECK_IN_WORDS}" shows on a patient waiting this long since arriving, or since the last check-in. ${WAIT_LIMIT_MINUTES} minutes is an example setting, not a standard: a site sets its own. A courtesy check-in, not triage.`;
// #394: with the prompt Off, the note says so in words (never a 0 or a blank limit).
const WAIT_OFF_NOTE = `No patient shows "${CHECK_IN_WORDS}", at any wait. Choose a limit to switch it on (${WAIT_LIMIT_MINUTES} minutes is an example setting, not a standard).`;
// #371: the late-start setting in words, for the Outpatient manager's card.
const LATE_ON_NOTE = 'Clinic day counts a clinic as starting late when its first patient is called after the planned start. At a small clinic one session or room is often one doctor, so this can point to one person. Switch it off if it does here.';
const LATE_OFF_NOTE = 'Nothing is counted or shown here about when clinics start: at a small clinic one session or room is often one doctor. Switch it on to see the first patient called against the planned start.';
const waitNote = (limit) => (limit == null ? WAIT_OFF_NOTE : WAIT_LIMIT_NOTE);
// #394: the limit before any entry in the log. An example site: the 30 minute example; a site set up
// as its own (the P23 marker in the phone's meta): Off.
const metaOf = (core, key) => Promise.resolve(core.getMeta?.(key, null)).catch(() => null);
async function limitStart(core) {
  const [generator, ownSite] = await Promise.all([metaOf(core, 'generator'), metaOf(core, 'own-site')]);
  return defaultWaitLimit({ ownSite: isOwnSite({ generator, ownSite }) });
}
// #371: whether late starts are counted here before any entry in the log: Off at Example Polyclinic
// and at a site set up as its own (one session or room is often one doctor), on at the example hospital.
async function lateStart(core) {
  const [generator, ownSite] = await Promise.all([metaOf(core, 'generator'), metaOf(core, 'own-site')]);
  return lateStartsDefault({ generator, ownSite });
}
async function state(core) {
  const [events, ents, start, lateStartOn] = await Promise.all([core.events({ type: READ_TYPES }), core.listEntities(), limitStart(core), lateStart(core)]);
  const offsetMinutes = siteOffsetMinutes(ents) ?? 0; // the one site clock (core/site-clock.js, #370)
  const now = core.now();
  // #426: a log with taps added from other phones is read in the order things happened, as the measures read it.
  const d = deriveSlots(inTimeOrder(events), { catalogue: catalogue(), offsetMinutes });
  const codesD = deriveCodes(events, { packs: [{ id, CODE_KINDS }] });
  const places = new Map(ents.map((e) => [e.id, e]));
  // #365: every patient waiting now, from the one shared function (Arrived tap to now, whole seconds).
  const live = new Map(waitingNowIn(d, { now, entities: ents }).all.waiting.map((r) => [r.appointmentId, r]));
  // #456: a visit added on another phone and brought here by its weekly file (its booking carries the
  // pooled id it came with, core/clinic-pool.js). Only the phone that added it closes it: a close here and
  // a different close on that phone would both stand and the combine would keep one with no word.
  const elsewhere = new Set(events.filter((e) => e.type === 'appointment.booked' && typeof e.data?.pool === 'string').map((e) => e.subject));
  return { live, events, ents, now, offsetMinutes, elsewhere, today: localDate(now, offsetMinutes), d, codesD, index: appointmentsByCode(d), places, siteCount: ents.filter((e) => e.type === 'site').length,
    lateStarts: lateStartsOf(events, lateStartOn), lateStartsStart: lateStartOn,
    waitLimit: waitLimitOf(events, start), waitLimitStart: start, checks: checksByAppointment(events), words: serviceWordsOf(ents) };
}
// The clinics' names: a site's own setup (P23, #360), kept on its clinic places as serviceNames, in
// place of the example list; the example list everywhere else.
export function serviceWordsOf(ents) {
  const own = Object.assign({}, ...ents.filter((e) => e.type === 'department' && e.serviceNames && typeof e.serviceNames === 'object').map((e) => e.serviceNames));
  return Object.keys(own).length ? own : SERVICES;
}
const placeName = (s, id_) => { const p = id_ ? s.places.get(id_) : null; return p ? currentWords(p.name) : null; };
// The site a place sits in, named only when the record holds more than one site (the Example
// Polyclinic runs the same clinic at two sites at once; a one-site hospital names none). Critic, #271.
const siteName = (st, id_) => {
  if (st.siteCount < 2) return null;
  for (let p = id_ ? st.places.get(id_) : null, n = 0; p && n < 12; p = p.parentId ? st.places.get(p.parentId) : null, n++) if (p.type === 'site') return currentWords(p.name);
  return null;
};
const clinicName = (st, s) => `${st.words[s.service] || 'Clinic'}${placeName(st, s.placeId) ? `, ${placeName(st, s.placeId)}` : ''}`;
const hhmmAt = (ms, offsetMinutes) => new Date(ms + offsetMinutes * MIN).toISOString().slice(11, 16);
// Minutes past the booked slot time now (0 before it). Not arrived: from the booked time. Arrived: from the later
// of arrival and the booked time (#193), so neither an early nor a late arrival reads as the clinic running late.
const arrivedMs = (a) => (a.arrivedAt ? Date.parse(a.arrivedAt) : null);
const pastBooked = (st, a) => pastBookedMinutes(Date.parse(st.now), dueMs(st.d, a), a.state === 'booked' ? null : arrivedMs(a));
const siteClock = (st, iso) => (iso ? hhmmAt(Date.parse(iso), st.offsetMinutes) : null);
const clinicsOn = (st, date) => [...clinicView(st.d).sessions.values()].filter((s) => s.date === date).sort((a, b) => a.startMs - b.startMs || (a.id < b.id ? -1 : 1));
const noShowPicks = () => catalogue().reasons.noShow.filter((r) => r !== 'No answer at the door'); // a round's reason, never a clinic's

const DIGITS = '^[0-9]{1,6}$';
const SESSION = { type: 'string', pattern: SESSION_ID_PATTERN, maxLength: 20, description: 'A clinic session id, for example ses-00001. ospeli_clinics_queue lists today\'s clinics with their ids.' };
const DATE = (what) => ({ type: 'string', pattern: DATE_PATTERN, maxLength: 10, description: `${what} As YYYY-MM-DD on the site's own calendar.` });
const NULLABLE = (t) => ({ type: [t, 'null'] });
const KPI_OUT = { type: 'object', required: ['id', 'name', 'unit', 'value'], properties: {
  id: { type: 'string' }, name: { type: 'string' }, unit: { type: 'string' }, value: { type: ['number', 'null'], description: 'null when nothing was counted in the period, or the group is too small to show.' },
  numerator: NULLABLE('number'), denominator: NULLABLE('number'), n: NULLABLE('integer'), waiting: { type: ['integer', 'null'], description: 'Referral to first appointment only: open referrals with no finished visit yet, shown beside the median.' },
  byService: { type: 'array', description: 'The same figure for each clinic (service at a place). A clinic with too few cases shows null (small-number rule).' },
  leftOut: { type: 'integer', description: 'Wait to be seen only: patients closed as "Seen, no times" with no call time, left out of the median.' },
  underMinute: { type: 'integer', description: `Wait to be seen only: of the n waits, those under 1 minute (Arrived and Called in within 60 seconds). ${LATE_TAP_WORDS} Quote it with the median.` },
  offline: { type: 'integer', description: 'Wait to be seen only: of the n waits, those whose Arrived or Call in was tapped with no connection and sent later (#349).' },
  offlineUnsure: { type: 'integer', description: 'Wait to be seen only: of offline, those whose tap time could not be trusted (timed when they reached the site).' },
  pastBooked: { type: 'object', required: ['n', 'medianMinutes'], properties: { n: { type: 'integer' }, medianMinutes: NULLABLE('number') },
    description: 'Wait to be seen only: the wait past the booked time (from the later of arrival and the booked time to called), median minutes, for the same patients. Shown beside the headline, never instead of it.' },
  nobodyCalled: { type: 'integer', description: 'Start punctuality only: sessions held in which nobody was called.' },
  noCallTimes: { type: 'integer', description: 'Start punctuality only: sessions held whose patients were seen but closed with no call time ("Seen, no times"); left out.' },
  attended: { type: 'integer', description: 'Slot utilisation only: of the used slots, those whose patient arrived.' },
  missed: { type: 'integer', description: 'Slot utilisation only: of the used slots, those marked "Missed appointment" (a missed appointment counts as a used slot).' },
  addedOnTheDay: { type: 'integer', description: 'Missed appointment rate and slot utilisation only (#144): of the appointments due (missed rate) or of the slots used (utilisation), those booked on the clinic\'s own day (the site\'s calendar), walk-ins included. Shown beside the figure; the figure keeps them.' },
  lateMaybe: { type: 'integer', description: 'Start punctuality only: sessions counted late on the first recorded call that may have started on time, because a patient seen with no times arrived before that call.' },
  definition: { type: 'string' }, counts: { type: 'string' }, outOf: { type: 'string' }, leavesOut: { type: 'string' }, source: { type: 'string' }, targetText: { type: 'string' } } };
const SUGGESTION = { type: 'object', required: ['rule', 'id', 'text', 'why', 'basis'], properties: {
  rule: { type: 'string' }, id: { type: 'string' }, text: { type: 'string' }, why: { type: 'string' }, basis: { type: 'string' },
  action: { type: ['object', 'null'], description: 'The first command a person may tap to follow it (a prefilled booking); null: advice only. The guide never runs it.' }, actions: { type: 'array' } } };
const PATIENT_OUT = { type: 'object', required: ['appointmentId', 'code', 'label', 'slotTime', 'state'], properties: {
  appointmentId: { type: 'string' }, code: { type: 'string' }, label: { type: 'string', description: 'What to call the patient on screen, for example "Patient P12". Never a name.' },
  slotTime: { type: ['string', 'null'], description: 'The booked time; null for a walk-in added here now, which has no slot (#402).' }, slotType: { type: 'string' }, slotTypeWord: { type: 'string' }, state: { type: 'string' }, stateName: { type: 'string' },
  arrivedAt: NULLABLE('string'), calledAt: NULLABLE('string'), finishedAt: NULLABLE('string'),
  waitSec: { type: ['integer', 'null'], description: 'The wait to be seen in whole seconds, from the Arrived tap (never the booked time) to the first call, or to now while still waiting: the same definition as the clinic measures (core/clinic-measures.js). null before arrival.' },
  waitMinutes: { type: ['integer', 'null'], description: 'waitSec in whole minutes (0 under a minute); minutes from arrived to called, or to now while still waiting.' },
  pastBookedMinutes: { type: ['integer', 'null'], description: 'Minutes past the booked time now (0 before it); null once called. Not arrived (booked): from the booked time to now. Arrived: from the later of arrival and the booked time to now, as in the waiting time measure, so a patient who arrives late has waited 0 minutes past the booked time on arrival.' },
  arrivedAfterBookedMinutes: { type: ['integer', 'null'], description: 'Arrived, called or finished: minutes the patient arrived after the booked time (0 when early or on time); null before arrival. About the patient\'s arrival, not the clinic running late.' },
  arrivedEarlierMin: { type: ['integer', 'null'], description: '#490: minutes a person at the desk said the patient came before the Arrived tap (5, 10 or 15); arrivedAt and the wait already use the earlier time. null when not said.' },
  recordedOffline: { type: ['object', 'null'], description: '#349: the steps (arrived, called, finished) tapped on a linked phone with no connection and sent later. "tapped": the time is the tap\'s own. "time-unsure": the phone\'s time could not be trusted, so the time is when it reached the site. null: none.' },
  undone: { type: 'array', description: 'Each step a person undid as marked by mistake, oldest first: the step (arrived, called, no-show, or #144 a close: left or seen-no-times), its time and the undo\'s time at the site (HH:MM), the role that undid it, and the reason picked. The wrong step and the undo both stay in the log.',
    items: { type: 'object', required: ['step', 'clock', 'byRole'], properties: { step: { type: 'string' }, stepClock: NULLABLE('string'), clock: NULLABLE('string'), byRole: NULLABLE('string'), reason: { type: 'string' } } } },
  noTimes: { type: 'boolean', description: 'true: closed as "Seen, no times": seen, not every step tapped, so there is no finish time.' },
  mayUndo: { type: 'boolean', description: 'true: the last step (arrived, called, or a missed appointment) may be undone with ospeli_slots_step_correct while the clinic is not yet finished (session state held). #144: also a close ("Left before being seen", "Seen, no times") tapped today on this phone (undo left or seen-no-times).' },
  late: { type: 'boolean', description: 'pastBookedMinutes is 15 or more (an example setting, not a standard): not arrived 15 minutes past the booked time, or waiting 15 minutes past the later of arrival and the booked time.' },
  mayMarkMissed: { type: 'boolean', description: 'true: still booked after the booked time plus the grace, so "Missed appointment" may be recorded.' },
  elsewhere: { type: 'boolean', description: 'Queue and day summary close-out (#456): true when the visit was added on another phone and brought here by its weekly file. Only that phone closes it: ospeli_slots_cancel and ospeli_slots_step seen-no-times or no-show refuse it here (Arrived, Call in and Finished stay allowed, #426).' },
  clocks: { type: 'object', description: 'The site\'s own clock (HH:MM) for arrived, called and finished; null until then.' },
  missedFrom: NULLABLE('string'), rebook: { type: 'boolean', description: 'This booking replaces a cancelled or missed one.' }, 
  checkIn: { type: 'object', required: ['due', 'lastCheckedMinutes', 'mayUndo'], description: 'The long-wait prompt (#339): due is true while the patient is waiting and the wait since arriving, or since the last check-in, has reached the site\'s limit (waitLimitMinutes); then "Check in with them" is shown. A courtesy check-in, not triage.',
    properties: { due: { type: 'boolean' }, lastCheckedMinutes: { type: ['integer', 'null'], description: 'Minutes since the last check-in in this wait; null: none yet.' }, mayUndo: { type: 'boolean', description: 'true: the last check-in may be undone (ospeli_clinics_check_in with undo).' } } } } };
const CLINIC_OUT = { type: 'object', required: ['sessionId', 'service', 'name', 'start', 'state'], properties: {
  sessionId: { type: 'string' }, service: { type: 'string' }, serviceWord: { type: 'string' }, name: { type: 'string', description: 'The clinic: a service at a place, never a person.' },
  placeId: NULLABLE('string'), siteName: { ...NULLABLE('string'), description: 'The site the clinic runs at, when the record holds more than one site; null otherwise.' }, date: { type: 'string' }, start: { type: 'string' }, end: { type: 'string' }, state: { type: 'string' }, stateName: { type: 'string' }, reason: NULLABLE('string'),
  runningNow: { type: 'boolean' }, counts: { type: 'object', description: 'toCome, waiting, withClinician, finished, missed, empty, longestWaitMinutes and longestWaitSec (the longest wait to be seen now, from the Arrived tap to now, as waitSec) and longestPastBookedMinutes: of the patients waiting, the most minutes past the later of arrival and the booked time (null: nobody waiting).' },
  undoCloses: { type: 'array', items: { type: 'string' }, description: 'Day summary (#144): the visits of this clinic closed today on this phone as "Left before being seen" or "Seen, no times" that may still be undone (ospeli_slots_step_correct, undo left or seen-no-times) before the clinic is finished.' },
  elsewhereCount: { type: 'integer', description: 'Day summary (#456): of the visits still open (openCount), those added on another phone and brought here by its weekly file. Only that phone closes them; this one says "ask that desk".' },
  twoCloses: { type: 'array', description: 'Day summary (#475): visits closed one way on this phone and another way on another phone (a found phone and its restored replacement). The earliest close is kept and counted; the other is shown, never counted.',
    items: { type: 'object', required: ['appointmentId', 'label', 'kept', 'other'], properties: { appointmentId: { type: 'string' }, label: { type: 'string' }, kept: { type: 'string' }, keptClock: NULLABLE('string'), keptDate: NULLABLE('string'), other: { type: 'string' }, otherClock: NULLABLE('string'), otherDate: NULLABLE('string') } } },
  elsewhereNeverCount: { type: 'integer', description: 'Day summary (#456): of elsewhereCount, those never called in.' },
  neverCalledCount: { type: 'integer', description: 'Day summary (#455): of the visits still open (openCount), those that arrived and were never called in. On a clinic that has ended this is the same rule as the monthly report\'s "Never closed"; a patient called in and not finished keeps their wait and is not counted here.' },
  noTimes: { type: 'integer', description: 'Day summary: patients closed as "Seen, no times" (seen, not every step tapped). They are left out of the start, wait and overrun figures.' },
  nobodyHereAtStart: { type: 'boolean', description: 'Day summary: true when no patient had arrived by the planned start (the first booked patients missed or came late), so the start figure alone would blame the clinic. Read firstCalledFromArrivalMinutes beside it.' },
  firstCalledFromArrivalMinutes: { type: ['number', 'null'], description: 'Day summary: minutes from the later of the planned start and the first patient\'s arrival to the first patient called in; null: nobody called yet. Shown beside the start figure, never instead of it.' },
  firstCalledAtMost: { type: 'boolean', description: 'Day summary: true when a patient seen with no times arrived before the first recorded call, so the first call may have been sooner than shown.' },
  overrunAtLeast: { type: 'boolean', description: 'Day summary: true when some patients have no finish time, so the last recorded finish is only the earliest the clinic can have ended.' },
  corrections: { type: 'integer', description: 'Day summary: steps undone in this clinic (marked by mistake). The wrong step and the undo both stay in the log.' },
  otherService: { type: 'integer', description: 'Day summary (#144 point 5): bookings on this clinic\'s list whose patient code was added to another clinic\'s list (another service), booked here on purpose (serviceMismatch "on-purpose"). A count for the day, never a person.' },
  cancelledOnTheDay: { type: 'object', required: ['total', 'bySite', 'byPatient'], description: 'Day summary: short-notice cancellations. Bookings cancelled on the clinic\'s own date (the site\'s clock) before the patient arrived, by the site or by the patient (both are in total, split beside it). Bookings cancelled as made in error are left out. Also inside cancelled.',
    properties: { total: { type: 'integer' }, bySite: { type: 'integer' }, byPatient: { type: 'integer' } } } } };

function clinicOut(st, s) {
  const day = dayOf(st.d, s, st.now);
  const nowMs = Date.parse(st.now);
  const past = (s.appointments || []).map((id) => st.d.appointments.get(id)).filter((a) => a?.state === 'arrived').map((a) => pastBooked(st, a));
  const waits = (s.appointments || []).map((id) => st.live.get(id)?.waitSec).filter((x) => x != null);
  const longestWaitSec = waits.length ? Math.max(...waits) : null;
  return { sessionId: s.id, service: s.service, serviceWord: st.words[s.service] || s.service, name: clinicName(st, s), placeId: s.placeId, siteName: siteName(st, s.placeId), date: s.date, start: s.start,
    // #195: a planned clinic between its start and end with anyone arrived reads what is happening, not the booking state.
    end: hhmmAt(s.endMs, st.offsetMinutes), state: s.state, reason: s.reason,
    stateName: s.state === 'planned' && nowMs >= s.startMs && nowMs < s.endMs && day.attended > 0 ? RUNNING_NOW : CLINIC_STATE_NAMES[s.state],
    runningNow: s.state !== 'cancelled' && nowMs >= s.startMs - 30 * MIN && nowMs <= s.endMs + 60 * MIN,
    counts: { toCome: day.toCome, waiting: day.waitingNow, withClinician: day.withClinician, finished: day.finished, missed: day.missed, empty: day.empty, longestWaitMinutes: waitMinutesOf(longestWaitSec), longestWaitSec,
      longestPastBookedMinutes: past.length ? Math.max(...past) : null } };
}
// #144: a close tapped here today by mistake ("left", "seen-no-times"), still undoable: the same rules as
// ospeli_slots_step_correct (this phone added it, the close's site day is today, the clinic not finished).
function undoCloseOf(st, a) {
  const undo = Object.keys(UNDO_CLOSES).find((u) => closedAs(a, u));
  const s = st.d.sessions.get(a.sessionId);
  return undo && !st.elsewhere.has(a.id) && !a.rebookedBy && localDate(a.closedAt, st.offsetMinutes) === st.today && (s?.state === 'planned' || s?.state === 'reduced') ? undo : null;
}
function patientOut(st, { a }) {
  const from = noShowFromMs(st.d, a);
  const ci = checkInPrompt({ state: a.state, arrivedMs: arrivedMs(a), nowMs: Date.parse(st.now), limit: st.waitLimit, checks: st.checks.get(a.id) || [] });
  const past = ['booked', 'arrived'].includes(a.state) ? pastBooked(st, a) : null;
  // #365: the wait to be seen as P18 counts it; while waiting, from the shared waitingNowIn.
  const waitSec = a.state === 'arrived' ? st.live.get(a.id)?.waitSec ?? null : visitWaitSec(a);
  return { appointmentId: a.id, code: a.code, label: codeLabel(a.code), slotTime: a.slotTime, slotType: a.slotType, slotTypeWord: SLOT_TYPES[a.slotType] || a.slotType,
    state: a.state, stateName: a.state === 'cancelled' ? (a.arrivedAt ? LEFT_REASON : `${APPOINTMENT_STATES.cancelled.name}: ${a.cancelReason || 'no reason given'}`) : a.noTimes ? NO_TIMES_NAME : APPOINTMENT_STATES[a.state].name, noTimes: Boolean(a.noTimes),
    mayUndo: a.state === 'arrived' || a.state === 'called' || (a.state === 'no-show' && !a.rebookedBy) || Boolean(undoCloseOf(st, a)), arrivedAt: a.arrivedAt, arrivedEarlierMin: a.arrivedEarlierMin ?? null, recordedOffline: a.recordedOffline, calledAt: a.calledAt, finishedAt: a.finishedAt,
    clocks: { arrived: siteClock(st, a.arrivedAt), called: siteClock(st, a.calledAt), finished: siteClock(st, a.finishedAt) },
    // #146: each step a person undid, from the corrections the appointment already keeps (display only).
    undone: (a.corrections || []).map((x) => ({ step: x.undo, stepClock: siteClock(st, x.stepAt), clock: siteClock(st, x.at), byRole: x.byRole ?? null, reason: x.reason })),
    waitSec, waitMinutes: waitSec != null ? waitMinutesOf(waitSec) : waitMinutes(a, st.now), pastBookedMinutes: past, arrivedAfterBookedMinutes: arrivedAfterBookedMinutes(dueMs(st.d, a), arrivedMs(a)), late: past != null && past >= LATE_MINUTES, mayMarkMissed: a.state === 'booked' && from != null && Date.parse(st.now) >= from, missedFrom: from == null ? null : new Date(from).toISOString(), rebook: Boolean(a.rebookOf), elsewhere: st.elsewhere.has(a.id),
    checkIn: { due: ci.due, lastCheckedMinutes: ci.lastCheckedMinutes, mayUndo: ci.lastCheckedMinutes != null } };
}

// ---- the queue ----
async function queue(core, input) {
  const st = await state(core);
  const date = input.date ?? st.today;
  if (!validDate(date)) throw new CommandError('invalid-input', 'date is not a real date. Use YYYY-MM-DD, for example "2026-11-09".');
  const clinics = clinicsOn(st, date);
  let chosen = null;
  if (input.sessionId) {
    chosen = clinicView(st.d).sessions.get(input.sessionId) || null;
    if (!chosen) throw new CommandError('not-found', 'No clinic session with that id. Leave sessionId out to see today\'s clinics with their ids.');
  } else {
    const nowMs = Date.parse(st.now);
    const live = clinics.filter((s) => s.state !== 'cancelled');
    chosen = live.find((s) => nowMs >= s.startMs - 30 * MIN && nowMs <= s.endMs + 60 * MIN) || live.find((s) => s.startMs > nowMs) || live[0] || clinics[0] || null;
  }
  // Issue #163: a day with no clinic says when the last one ran and the next one runs, and whether
  // this site has clinics at all (only then is an older example hospital the reason).
  let around = {};
  if (!chosen) {
    const nowMs = Date.parse(st.now);
    const all = [...clinicView(st.d).sessions.values()].filter((s) => s.state !== 'cancelled').sort((a, b) => a.startMs - b.startMs || (a.id < b.id ? -1 : 1));
    const short = (s) => (s ? { sessionId: s.id, date: s.date, start: s.start, serviceWord: st.words[s.service] || s.service, name: clinicName(st, s) } : null);
    around = { nextClinic: short(all.find((s) => s.date > date && s.startMs > nowMs)), lastClinic: short(all.filter((s) => s.date < date && s.startMs < nowMs).at(-1)),
      hasClinics: all.length > 0 || [...st.d.templates.values()].some((t) => t.sessionType === SESSION_TYPE) };
  }
  let patients = chosen ? queueOf(st.d, chosen.id, st.now) : [];
  if (input.find) patients = patients.filter(({ a }) => codeLabel(a.code) === `Patient P${Number(input.find)}`);
  const cut = page(patients, input.limit, 100);
  return {
    asOf: st.now, synthetic: await isSynthetic(core), date, clinics: clinics.map((s) => clinicOut(st, s)),
    sessionId: chosen?.id ?? null, clinic: chosen ? clinicOut(st, chosen) : null,
    patients: cut.items.map((p) => patientOut(st, p)), total: cut.total, truncated: cut.truncated,
    graceMinutes: NO_SHOW_GRACE_MINUTES, waitLimitMinutes: st.waitLimit, waitLimitOff: st.waitLimit == null, waitLimitWords: waitLimitWords(st.waitLimit), checkInWords: CHECK_IN_WORDS, waitLimitNote: waitNote(st.waitLimit), picks: { missedReasons: noShowPicks(), leftReason: LEFT_REASON, noTimesName: NO_TIMES_NAME, undoReasons: [...UNDO_REASONS] },
    ...around, offlineNote: OFFLINE, note: NOT_FOR,
  };
}

// ---- practice patients (ospeli/ospeli#381) ----
// Practice mode only: three practice patients on today's clinic, so a new person has someone to mark.
// Codes only (P901 style, never names): one waiting past the long-wait limit (to check in with), two
// booked for now and the next slot (to mark arrived and undo). They go on the clinic the queue shows
// by itself; with no clinic today, a practice clinic shaped like the site's last one starts an hour
// ago. Returns the events to add to the practice log, or [] when this site has no clinics. Never
// called with practice off: the caller (modules/practice.js) adds them to practice's own storage,
// which is thrown away when practice ends, so nothing here reaches the record or its measures.
export async function practicePatients(core) {
  const st = await state(core);
  const nowMs = Date.parse(st.now);
  const live = clinicsOn(st, st.today).filter((s) => s.state === 'planned' || s.state === 'reduced');
  let s = live.find((x) => nowMs >= x.startMs - 30 * MIN && nowMs <= x.endMs + 60 * MIN) || live.find((x) => x.startMs > nowMs) || null;
  const events = [];
  const at = (ms) => new Date(ms).toISOString();
  let slots; let sessionId; let sessionType;
  if (s) {
    ({ id: sessionId, sessionType } = s);
    slots = slotGrid(s.start, s.minutes, s.slotMinutes).filter((t) => !s.removed.includes(t));
  } else {
    const last = st.events.filter((e) => e.type === 'session.planned' && e.data?.sessionType === SESSION_TYPE && e.data?.slotMinutes).at(-1);
    if (!last) return [];
    const local = Math.floor(((nowMs + st.offsetMinutes * MIN) % DAY) / MIN);
    const startMin = Math.max(0, local - 60 - (local % 5));
    const start = `${String(Math.floor(startMin / 60)).padStart(2, '0')}:${String(startMin % 60).padStart(2, '0')}`;
    const { templateId: _t, ...shape } = last.data;
    const data = { ...shape, date: st.today, start, minutes: Math.min(180, 24 * 60 - startMin), released: true };
    sessionId = nextSessionId(st.events);
    sessionType = SESSION_TYPE;
    events.push({ type: 'session.planned', subject: sessionId, actorRole: 'system', at: at(nowMs - 2 * HOUR), data });
    s = { date: st.today, start, minutes: data.minutes };
    slots = slotGrid(start, data.minutes, data.slotMinutes);
  }
  if (!slots.length) return [];
  const slotMs = (t) => localInstant(s.date, t, st.offsetMinutes);
  const nowIdx = Math.max(0, slots.findIndex((t) => slotMs(t) >= nowMs));
  const pick = (i) => slots[Math.min(slots.length - 1, Math.max(0, i))];
  const arrivedAt = nowMs - (st.waitLimit + 10) * MIN;
  const waitIdx = slots.findIndex((t) => slotMs(t) > arrivedAt);
  // A code not used yet: P901 to P903, else P9901 to P9903, and so on.
  const used = new Set(st.events.filter((e) => e.data?.code).map((e) => e.data.code).concat([...st.d.codes.keys()]));
  const base = [901, 9901, 99901, 999901].find((b) => [0, 1, 2].every((k) => !used.has(`pc-${String(b + k).padStart(5, '0')}`))) ?? 999901;
  const code = (k) => `pc-${String(base + k).padStart(5, '0')}`;
  let apt = Number(nextAppointmentId(st.events).slice(4));
  const book = (k, slotTime, slotType) => {
    const id = `apt-${String(apt++).padStart(5, '0')}`;
    events.push({ type: 'appointment.booked', subject: id, actorRole: 'system', at: at(nowMs - DAY), data: { sessionId, sessionType, slotTime, code: code(k), slotType, bookedFrom: 'referral' } });
    return id;
  };
  const w = book(0, pick(waitIdx < 0 ? 0 : waitIdx), 'follow-up');
  events.push({ type: 'appointment.arrived', subject: w, actorRole: 'clinic-receptionist', at: at(arrivedAt), data: null });
  // #381 (B37): one patient booked at least the grace before now who has not come, so "Did not come?"
  // can be tried at once; with no slot that far back (a clinic not started yet), booked now as before.
  const waitSlot = pick(waitIdx < 0 ? 0 : waitIdx);
  // A slot of its own where there is one; else it shares the waiting patient's slot (two booked at one time).
  const past = slots.map((t, i) => [t, i]).filter(([t]) => slotMs(t) + NO_SHOW_GRACE_MINUTES * MIN <= nowMs);
  const missIdx = (past.filter(([t]) => t !== waitSlot).at(-1) || past.at(-1))?.[1];
  book(1, missIdx != null ? slots[missIdx] : pick(nowIdx), 'new');
  book(2, pick(missIdx != null ? nowIdx : nowIdx + 1), 'follow-up');
  return events;
}

// ---- the day summary: each clinic's day, the measures, the guide, the templates ----
function kpisOut(st, { since, until }, short) {
  const services = Object.keys(st.words);
  const small = (r) => (r.denominator != null && r.denominator < MIN_GROUP ? { ...r, value: null, tooFew: true } : r);
  const ratio = (fn) => {
    const all = fn({ since, until });
    return { value: all.value, numerator: all.numerator, denominator: all.denominator, n: all.denominator,
      byService: services.map((s) => ({ service: s, name: st.words[s], ...small(fn({ since, until, service: s })) })) };
  };
  const ref = referralToFirst(st.codesD, st.index, { since, until });
  const wait = clinicWait(st.d, { since, until });
  const values = {
    'missed-appointment-rate': { ...ratio((o) => missedRate(st.d, o)), addedOnTheDay: missedAddedOnTheDay(st.d, { since, until }) },
    'slot-utilisation': (() => { const u = usedSlots(st.d, { since, until }); return { ...ratio((o) => slotUtilisation(st.d, o)), attended: u.attended, missed: u.missed, addedOnTheDay: usedSlotsAddedOnTheDay(st.d, { since, until }) }; })(),
    'referral-to-first-appointment': { value: ref.medianDays, n: ref.n, waiting: ref.waiting, numerator: null, denominator: null,
      byService: services.map((s) => ({ service: s, name: st.words[s], value: ref.byService[s]?.medianDays ?? null, n: ref.byService[s]?.n ?? 0,
        waiting: referralToFirst({ ...st.codesD, codes: new Map([...st.codesD.codes].filter(([, c]) => c.service === s)) }, st.index, { since, until }).waiting })) },
    'clinic-wait': { value: wait.medianMinutes, n: wait.n, leftOut: wait.leftOut, underMinute: wait.underMinute, offline: wait.offline, offlineUnsure: wait.offlineUnsure, pastBooked: clinicWaitPastBooked(st.d, { since, until }), numerator: null, denominator: null,
      byService: services.map((s) => { const w = clinicWait(st.d, { since, until, service: s }); return { service: s, name: st.words[s], value: w.n >= MIN_GROUP ? w.medianMinutes : null, n: w.n, tooFew: w.n < MIN_GROUP }; }) },
    'clinic-start-punctuality': !st.lateStarts ? null : (() => { const r = ratio((o) => startPunctuality(st.d, o)); const all = startPunctuality(st.d, { since, until }); return { ...r, nobodyCalled: all.nobodyCalled, noCallTimes: all.noCallTimes, lateMaybe: all.lateMaybe }; })(),
  };
  // #371: with late starts off, the start punctuality measure is left out.
  return KPIS.filter((k) => st.lateStarts || k.id !== 'clinic-start-punctuality').map((k) => {
    const v = values[k.id];
    const base = { id: k.id, name: k.name, unit: k.unit, value: v.value, numerator: v.numerator, denominator: v.denominator, n: v.n, waiting: v.waiting ?? null, targetText: k.targetText };
    if (short) return base;
    return { ...base, byService: v.byService, ...(v.nobodyCalled != null ? { nobodyCalled: v.nobodyCalled, noCallTimes: v.noCallTimes, lateMaybe: v.lateMaybe } : {}),
      ...(v.leftOut != null ? { leftOut: v.leftOut } : {}), ...(v.underMinute != null ? { underMinute: v.underMinute, offline: v.offline, offlineUnsure: v.offlineUnsure } : {}), ...(v.pastBooked ? { pastBooked: v.pastBooked } : {}), ...(v.attended != null ? { attended: v.attended, missed: v.missed } : {}), ...(v.addedOnTheDay != null ? { addedOnTheDay: v.addedOnTheDay } : {}), definition: k.definition, counts: k.counts, outOf: k.outOf, leavesOut: k.leavesOut, source: k.source };
  });
}
function templatesOut(st) {
  return [...st.d.templates.values()].filter((t) => t.sessionType === SESSION_TYPE)
    .map((t) => {
      const v = templateOn(t, st.today) || t.versions[0];
      return { templateId: t.id, service: t.service, serviceWord: st.words[t.service] || t.service, name: `${st.words[t.service] || 'Clinic'}${placeName(st, t.placeId) ? `, ${placeName(st, t.placeId)}` : ''}`,
        weekday: t.weekday, start: v.start, minutes: v.minutes, slotMinutes: v.slotMinutes, slots: slotGrid(v.start, v.minutes, v.slotMinutes).length,
        slotTypes: v.slotTypes.map((x) => SLOT_TYPES[x] || x), released: v.released, from: v.from };
    })
    .sort((a, b) => a.weekday - b.weekday || (a.start < b.start ? -1 : 1) || (a.service < b.service ? -1 : 1));
}
// #454: the visits still open on each of the last `days` clinic days before today, from ONE read of the
// clinic state (the same rules as ospeli_clinics_day_summary's openCount on a clinic that has ended and
// is planned or reduced). Now's and the queue's "still open from earlier clinic days" line used to ask
// for 28 day summaries one by one, each rebuilding the whole state, which doubled a first open on a
// slow phone (first-open-6x). Reads only; the line's roles are checked by its caller.
export async function openPastDays(core, days = 28) {
  const st = await state(core);
  const nowMs = Date.parse(st.now);
  const out = [];
  let d = st.today;
  for (let i = 0; i < days; i += 1) {
    d = new Date(Date.parse(`${d}T00:00:00Z`) - DAY).toISOString().slice(0, 10);
    const ended = clinicsOn(st, d).filter((s) => nowMs >= s.endMs && (s.state === 'planned' || s.state === 'reduced')).map((s) => dayOf(st.d, s, st.now));
    // #455: of those, the ones never called in (Arrived only): the same rule as the report's "Never closed".
    const all = ended.flatMap((x) => x.open);
    // #456: of those, the ones added on another phone (that phone closes them, never this one).
    out.push({ date: d, n: all.length, never: all.filter((a) => a.state === 'arrived').length,
      elsewhere: all.filter((a) => st.elsewhere.has(a.id)).length, elsewhereNever: all.filter((a) => st.elsewhere.has(a.id) && a.state === 'arrived').length });
  }
  return { today: st.today, days: out };
}
async function daySummary(core, input) {
  const st = await state(core);
  const date = input.date ?? st.today;
  if (!validDate(date)) throw new CommandError('invalid-input', 'date is not a real date. Use YYYY-MM-DD, for example "2026-11-09".');
  if (input.month != null && !monthBounds(input.month)) throw new CommandError('invalid-input', 'month is not a month. Use YYYY-MM, for example "2026-12".');
  const days = input.days ?? 28;
  const since = new Date(Date.parse(st.now) - days * DAY).toISOString();
  const short = input.format === 'short';
  const nowMs = Date.parse(st.now);
  const all = sessionsFromDerived(st.d);
  const clinics = clinicsOn(st, date).map((s) => {
    const day = dayOf(st.d, s, st.now);
    const base = { ...clinicOut(st, s), templateSlots: day.templateSlots, capacity: day.capacity, used: day.used, empty: day.empty, cancelled: day.cancelled, cancelledOnTheDay: day.cancelledOnTheDay, missed: day.missed,
      attended: day.attended, leftBeforeSeen: day.leftBeforeSeen, firstCalledMinutes: day.firstCalledMinutes, firstCalledFromArrivalMinutes: day.firstCalledFromArrivalMinutes, nobodyHereAtStart: day.nobodyHereAtStart, overrunMinutes: day.overrunMinutes,
      noTimes: day.noTimes, firstCalledAtMost: day.firstCalledAtMost, overrunAtLeast: day.overrunAtLeast, corrections: day.corrections, otherService: day.otherService,
      ended: nowMs >= s.endMs, openCount: day.open.length, neverCalledCount: day.open.filter((a) => a.state === 'arrived').length,
      // #475: visits closed one way here and another way on another phone (kept: the earliest close).
      twoCloses: s.appointments.map((id) => st.d.appointments.get(id)).filter((a) => a?.otherCloses?.length)
        .map((a) => ({ appointmentId: a.id, label: codeLabel(a.code), kept: a.otherCloses[0].kept, keptClock: siteClock(st, a.otherCloses[0].keptAt), keptDate: (a.otherCloses[0].keptAt ? localDate(a.otherCloses[0].keptAt, st.offsetMinutes) : null),
          other: a.otherCloses[0].other, otherClock: siteClock(st, a.otherCloses[0].at), otherDate: (a.otherCloses[0].at ? localDate(a.otherCloses[0].at, st.offsetMinutes) : null) })),
      elsewhereCount: day.open.filter((a) => st.elsewhere.has(a.id)).length, elsewhereNeverCount: day.open.filter((a) => st.elsewhere.has(a.id) && a.state === 'arrived').length,
      // Held only once nobody is still booked, waiting or in: each open one is closed first.
      // #496 item 4: not on a clinic this phone holds only from other phones' weekly files (every visit
      // came with a pooled id): the phone that added the visits finishes it (RUNBOOK 4.3), not the lead's.
      mayMarkHeld: (s.state === 'planned' || s.state === 'reduced') && st.today >= s.date && nowMs >= s.startMs && !day.open.length
        && !(s.appointments.length && s.appointments.every((id) => st.elsewhere.has(id))) };
    // #371: with late starts off, nothing about the start against the planned start.
    if (!st.lateStarts) for (const k of ['firstCalledMinutes', 'firstCalledFromArrivalMinutes', 'nobodyHereAtStart', 'firstCalledAtMost']) delete base[k];
    if (short) return base;
    const open = day.open.map((a) => ({ appointmentId: a.id, code: a.code, label: codeLabel(a.code), slotTime: a.slotTime, state: a.state, stateName: APPOINTMENT_STATES[a.state].name, elsewhere: st.elsewhere.has(a.id),
      mayMarkMissed: a.state === 'booked' && nowMs >= noShowFromMs(st.d, a),
      // #144: "Seen, no times" is taken from the visit's booked time on (ospeli_slots_step), so offered only then.
      mayNoTimes: nowMs >= dueMs(st.d, a) })).sort((x, y) => (x.slotTime < y.slotTime ? -1 : x.slotTime > y.slotTime ? 1 : 0));
    // The Move-or-Cancel list: each open booking, in booked-time order, with its own free slot of the
    // same service, never sooner than the notice and on or after the booking's own date.
    const moves = moveTargets(all, { service: s.service, exceptSessionId: s.id, bookings: open.filter((a) => a.state === 'booked'), nowMs, fromDate: s.date })
      .map((b) => ({ ...b, moveTo: b.moveTo ? { sessionId: b.moveTo.sessionId, slotTime: b.moveTo.slotTime, date: b.moveTo.date } : null }));
    return { ...base, open, moves, undoCloses: s.appointments.filter((id) => undoCloseOf(st, st.d.appointments.get(id))) };
  });
  const on = guideOn(st.events);
  const words = { serviceWords: st.words, offsetMinutes: st.offsetMinutes };
  const suggestions = on ? [
    ...ruleEmptySoon(st.d, st.codesD, st.index, { now: st.now, ...words, siteOf: (placeId) => siteName(st, placeId) }),
    ...ruleMissedHigh(st.d, { now: st.now, ...words }),
    ...ruleArrivalsBunched(st.d, { now: st.now, ...words }),
  ] : [];
  const waiting = waitingReferrals(st.codesD, st.index, { now: st.now });
  const cut = page(clinics, input.limit, 50);
  return {
    asOf: st.now, synthetic: await isSynthetic(core), date, period: { since, until: st.now, days },
    lateStartsOn: st.lateStarts, lateStartsWords: st.lateStarts ? 'Late starts: on at this site' : LATE_STARTS_OFF,
    clinics: cut.items, total: cut.total, truncated: cut.truncated,
    counts: { clinics: clinics.length, cancelled: clinics.filter((c) => c.state === 'cancelled').length, reduced: clinics.filter((c) => c.state === 'reduced').length,
      cancelledOnTheDay: clinics.reduce((n, c) => n + c.cancelledOnTheDay.total, 0),
      waitingNow: clinics.reduce((n, c) => n + c.counts.waiting, 0), emptySlots: clinics.reduce((n, c) => n + c.empty, 0), referralsWaiting: waiting.length,
      longestReferralWaitDays: waiting.length ? waiting[0].waitingDays : null },
    kpis: kpisOut(st, { since, until: st.now }, short),
    guide: { on, rules: GUIDE_RULES.map((r) => ({ ...r })), suggestions },
    ...(short ? {} : { siteMeasures: siteMeasuresOut(st, date, input.month, clockJumpsIn(await core.auditLog().catch(() => []))), siteWeeks: siteWeeksOut(st, (await core.getMeta('process-maps', null))?.maps), templates: templatesOut(st), planned: PLANNED.map((x) => ({ ...x })),
      picks: { sessionChange: [...catalogue().reasons.sessionChange], cancelForSession: 'Session cancelled or reduced', bookedInError: 'Booked in error', openedInError: 'Opened in error',
        missedReasons: noShowPicks(), leftReason: LEFT_REASON, noTimesName: NO_TIMES_NAME, moveNoticeHours: MOVE_NOTICE_HOURS, lateMinutes: LATE_MINUTES, onTimeMinutes: ON_TIME_MINUTES, minGroup: MIN_GROUP,
        waitLimitMinutes: st.waitLimit, waitLimitOff: st.waitLimit == null, waitLimitWords: waitLimitWords(st.waitLimit), waitLimitPicks: [...WAIT_LIMIT_PICKS], waitLimitNote: waitNote(st.waitLimit), checkInWords: CHECK_IN_WORDS,
        lateStartsOn: st.lateStarts, lateStartsNote: st.lateStarts ? LATE_ON_NOTE : LATE_OFF_NOTE } }),
    note: NOT_FOR,
  };
}

// P18 (#355): the four clinic measures for one day, per site and for all sites together (core/clinic-measures.js,
// the one calculation the monthly report and the export read too). Sites in the record's own order.
// With a month (#403): the same four measures for that calendar month on the site's clock, the dates
// the monthly report and the owner's CSV use (core/month-report-actions.js monthBounds), so the screen
// and the file can be checked row for row.
function siteMeasuresOut(st, date, month = null, clockJumps = []) {
  const on = st.lateStarts;
  const b = month ? monthBounds(month, st.offsetMinutes) : null;
  const from = b ? b.from : localInstant(date, '00:00', st.offsetMinutes); const to = b ? b.to : localInstant(addDays(date, 1), '00:00', st.offsetMinutes);
  const m = clinicMeasures(st.events, { from, to, entities: st.ents, offsetMinutes: st.offsetMinutes, catalogue: catalogue(), lateStarts: on, clockJumps });
  const sites = st.ents.filter((e) => e.type === 'site');
  const margin = (s) => (on ? { lateMarginMinutes: Number.isFinite(s.lateStartMarginMinutes) ? s.lateStartMarginMinutes : LATE_START_MARGIN_MINUTES } : {});
  // #395: the long-wait check-in counted for the clinic (patients past the limit, and of those spoken
  // to), never by a person or a role; "not counted" with the prompt Off.
  const lw = longWaitCount(st.events, { from, to, now: st.now, entities: st.ents, offsetMinutes: st.offsetMinutes, catalogue: catalogue(), limitStart: st.waitLimitStart });
  const longWait = (c) => ({ longWait: { ...(c || { pastLimit: 0, spokenTo: 0 }), words: longWaitWords(c, lw) } });
  return { date, ...(b ? { month: b.month, label: b.label } : {}), ...(on ? { lateMarginMinutes: LATE_START_MARGIN_MINUTES } : { lateStartsOff: true }), longWaitOff: lw.off, longWaitOffPart: lw.offPart,
    sites: sites.map((s) => ({ id: s.id, name: currentWords(s.name), ...margin(s), ...(m.bySite[s.id] || clinicMeasures([], { lateStarts: on }).both), ...longWait(lw.bySite[s.id]) })),
    both: sites.length > 1 ? { ...m.both, ...longWait(lw.both) } : null };
}

// #411: the same four measures for each of the last 4 clinic weeks (from Monday; the latest to now, #486), per site and for all
// sites together, each week with the changes marked on walk maps in it (core/clinic-measures.js clinicWeeks).
function siteWeeksOut(st, maps) {
  const sites = st.ents.filter((e) => e.type === 'site');
  const blank = clinicMeasures([], { lateStarts: st.lateStarts }).both;
  const day = (ms) => localDate(new Date(ms).toISOString(), st.offsetMinutes);
  const weeks = clinicWeeks(st.events, { end: st.now, maps, entities: st.ents, offsetMinutes: st.offsetMinutes, catalogue: catalogue(), lateStarts: st.lateStarts });
  return { asOf: st.now, sites: sites.map((s) => ({ id: s.id, name: currentWords(s.name) })),
    weeks: weeks.map((w) => ({ n: w.n, from: new Date(w.from).toISOString(), to: new Date(w.to).toISOString(), fromDay: day(w.from), toDay: day(w.to - 1),
      bySite: Object.fromEntries(sites.map((s) => [s.id, w.bySite[s.id] || blank])), both: sites.length > 1 ? w.both : null,
      changes: w.changes.map((c) => ({ title: c.title, at: new Date(c.at).toISOString(), day: day(c.at) })) })) };
}

const everyWard = everyWardOrOutside; // appointments are site-wide, as in the slot object
const ev = (type, subject, actor, core, data) => ({ type, subject, actorRole: actor.role, at: core.now(), data });

function lateConflict(on, input) {
  if (typeof input.on !== 'boolean') throw new CommandError('invalid-input', 'on is true or false.');
  if (on === input.on) throw new CommandError('conflict', `Late starts are already ${on ? 'on' : 'off'} at this site.`);
}
// #339: the waiting patient a check-in (or its undo) is about, refused in plain words otherwise.
function checkInTarget(events, input, now, offsetMinutes, start) {
  const d = deriveSlots(inTimeOrder(events), { catalogue: catalogue(), offsetMinutes });
  const a = d.appointments.get(input.appointmentId);
  const s = a ? d.sessions.get(a.sessionId) : null;
  if (!a || !s || s.sessionType !== SESSION_TYPE) throw new CommandError('not-found', 'No clinic appointment with that id. ospeli_clinics_queue lists them.');
  if (a.state !== 'arrived') throw new CommandError('conflict', `${codeLabel(a.code)} is not waiting now (${APPOINTMENT_STATES[a.state]?.name || a.state}).`);
  const limit = waitLimitOf(events, start);
  // #394: with the prompt Off there is no limit to check in against, so a new check-in is refused; the
  // undo of an earlier one (from before Off) stays allowed.
  if (!input.undo && limit == null) throw new CommandError('conflict', `The long-wait check-in is Off at this site, so there is no check-in to record. The Outpatient manager can choose a limit on Clinic day.`);
  const ci = checkInPrompt({ state: a.state, arrivedMs: arrivedMs(a), nowMs: Date.parse(now), limit, checks: checksByAppointment(events).get(a.id) || [] });
  if (input.undo && ci.lastCheckedMinutes == null) throw new CommandError('conflict', `No check-in to undo for ${codeLabel(a.code)} in this wait.`);
  return { a, ci, limit };
}

// #419: the clinic session a patient here now is added to, refused in plain words before any code is made.
const MISSED_HERE_REASON = 'Did not arrive';
async function addHereSession(core, input) {
  if (input.didNotCome === true && !input.slotTime) throw new CommandError('invalid-input', 'A booked patient who did not come needs slotTime: the time on the site\'s own list.');
  const st = await state(core);
  const s = st.d.sessions.get(input.sessionId);
  if (!s || s.sessionType !== SESSION_TYPE) throw new CommandError('not-found', 'No clinic session with that id. ospeli_clinics_queue lists today\'s clinics.');
  if (s.date !== st.today) throw new CommandError('conflict', `This clinic is on ${s.date} and today is ${st.today}. A patient here now is added on the clinic's own day only.`, { date: s.date, today: st.today });
  return s;
}

// #394: exactly one of minutes or off; what is stored is { minutes } or { off: true }, nothing else.
function limitInput(input) {
  const hasM = Object.hasOwn(input, 'minutes'); const hasOff = Object.hasOwn(input, 'off');
  if (hasM === hasOff) throw new CommandError('invalid-input', 'Give minutes (5 to 240) or off: true, not both and not neither.');
  return hasOff ? { off: true } : { minutes: input.minutes };
}
function limitConflict(now, input) {
  if (input.off === true && now == null) throw new CommandError('conflict', 'The long-wait check-in is already Off.');
  if (Number.isInteger(input.minutes) && now === input.minutes) throw new CommandError('conflict', `The limit is already ${input.minutes} minutes.`);
}

export const COMMANDS = [
  {
    name: 'ospeli_clinics_queue',
    summary: 'Today\'s queue for one clinic, in booked-time order: each patient by code ("Patient P12", never a name), booked time, new or follow-up, state (booked, arrived, called, finished, missed) and minutes waited since arriving; whether a missed appointment may be recorded yet. Also today\'s clinics with their counts. Leave sessionId out for the clinic running now. Steps are marked with ospeli_slots_step. Read-only.',
    kind: 'read', roles: ALL_ROLES, approval: false,
    input: { type: 'object', additionalProperties: false, properties: {
      sessionId: { ...SESSION, description: 'The clinic session to show. Leave out for the one running now (or the next today).' },
      date: DATE('The day to list clinics for. Default: today.'),
      find: { type: 'string', pattern: DIGITS, maxLength: 6, description: 'Only the patient with this number: "12" finds Patient P12. Digits only; a filter on what is shown, never a way to open a code.' },
      limit: LIMIT(100, 300, 'patients') } },
    output: { type: 'object', required: ['asOf', 'synthetic', 'date', 'clinics', 'sessionId', 'patients', 'total', 'truncated'], properties: {
      asOf: TIME, synthetic: SYNTHETIC, date: { type: 'string' }, clinics: { type: 'array', items: CLINIC_OUT }, sessionId: NULLABLE('string'), clinic: { type: ['object', 'null'] },
      patients: { type: 'array', items: PATIENT_OUT }, total: TOTAL, truncated: TRUNCATED, graceMinutes: { type: 'integer', description: 'Example setting, not a standard.' },
      waitLimitMinutes: { type: ['integer', 'null'], description: 'The site\'s long-wait limit (#339): a patient waiting this long since arriving, or since the last check-in, shows checkInWords. Default 30 at the example sites, an example setting, not a standard. null: the prompt is Off for this site (#394), the default for a site set up as its own.' },
      waitLimitOff: { type: 'boolean', description: 'true: the long-wait prompt is Off (#394): no patient is due at any wait.' },
      waitLimitWords: { type: 'string', description: 'The setting in words, e.g. "Long-wait check-in: Off" or "Long-wait check-in: 30 min".' },
      checkInWords: { type: 'string' }, waitLimitNote: { type: 'string' },
      picks: { type: 'object' }, offlineNote: { type: 'string' }, note: { type: 'string' },
      nextClinic: { type: ['object', 'null'], description: 'Only when no clinic is chosen (none on this day): the next clinic after this day, with sessionId, date, start and name; null if none is planned.' },
      lastClinic: { type: ['object', 'null'], description: 'Only when no clinic is chosen: the last clinic before this day that has started; null if none.' },
      hasClinics: { type: 'boolean', description: 'Only when no clinic is chosen: false when this site has no clinic templates or sessions at all (an example hospital loaded before clinics were added).' } } },
    wardOf: everyWard,
    async run(core, input) { return queue(core, input); },
    example: { input: {} },
  },
  {
    name: 'ospeli_clinics_day_summary',
    summary: 'Each clinic\'s day in numbers: slots in the template, used, empty, cancelled (and of those, cancelled on the clinic\'s own day, by the site and by the patient) and missed; patients waiting now; first patient called against the planned start; overrun past the planned end (each saying how many patients were closed as "Seen, no times" and which way that leans the figure); steps undone; sessions cancelled or reduced with the reason; and for a session that still has bookings, each one with the next free slots of the same service (Move or Cancel). Also the five measures with definitions and sources, the guide\'s suggestions with their basis (empty while the guide is off), and the templates (read-only). Clinics and waits, never a clinician. Read-only.',
    kind: 'read', roles: ALL_ROLES, approval: false,
    input: { type: 'object', additionalProperties: false, properties: {
      date: DATE('The day to summarise. Default: today.'),
      days: { type: 'integer', minimum: 1, maximum: 30, description: 'The period for the measures: the last this many days. Default 28.' },
      month: { type: 'string', pattern: '^[0-9]{4}-(0[1-9]|1[0-2])$', maxLength: 7, description: 'Full format only: siteMeasures for this calendar month (YYYY-MM, on the site\'s own calendar; the monthly report\'s and the owner\'s CSV dates) instead of the day. Default: the day.' },
      format: FORMAT('counts and measure values only', 'with each booking still open, move options, measure definitions by clinic, templates and pick lists'),
      limit: LIMIT(50, 200, 'clinics') } },
    output: { type: 'object', required: ['asOf', 'synthetic', 'date', 'clinics', 'counts', 'kpis', 'guide', 'total', 'truncated'], properties: {
      asOf: TIME, synthetic: SYNTHETIC, date: { type: 'string' }, period: { type: 'object' }, clinics: { type: 'array', items: CLINIC_OUT }, counts: { type: 'object' },
      kpis: { type: 'array', items: KPI_OUT }, guide: { type: 'object', required: ['on', 'rules', 'suggestions'], properties: { on: { type: 'boolean' }, rules: { type: 'array' }, suggestions: { type: 'array', items: SUGGESTION } } },
      siteMeasures: { type: 'object', description: 'Full format only (P18): for the day asked (or the month asked: month, label), per site and for all sites together (both; null with one site): waitToBeSeenMedianSec (median, Arrived tap to first call, seconds; null: not enough data yet), seen, noTimes, missed, leftUnseen, lateStarts (sessions whose first call came more than the site\'s margin after the planned start; never a person), lateStartsNobodyHere (#144: of lateStarts, those whose first patient arrived after the planned start, shown beside it); longWait (#395): { pastLimit, spokenTo, words }, patients who waited past the long-wait limit and of those how many were checked in with, a clinic count, never by a person or a role (longWaitOff: the prompt was Off all day, words "not counted: long-wait prompt is Off").' },
      siteWeeks: { type: 'object', description: 'Full format only (#411): the same four measures for each of the last 4 clinic weeks (each from Monday 00:00 on the site calendar; the latest to now), leaving out weeks that end before the first clinic on this device (weeks, oldest first: n, from, to, fromDay, toDay, bySite, both, changes: the changes a person marked on a walk map in that week). Counts clinics, never a person.' },
      templates: { type: 'array' }, planned: { type: 'array' }, picks: { type: 'object' }, total: TOTAL, truncated: TRUNCATED, note: { type: 'string' } } },
    wardOf: everyWard,
    async run(core, input) { return daySummary(core, input); },
    example: { input: { format: 'short' } },
  },
  {
    name: 'ospeli_clinics_guide_set',
    summary: 'Switch the clinics guide on or off for this site. The guide is three fixed rules (missed appointments above the usual level, empty slots within two days, patients arriving at the start instead of their slot) that suggest; a person decides, and a suggested booking is a button a person taps. With it off everything else works the same. People only.',
    kind: 'write', roles: ['outpatient-manager'], approval: true, agents: false,
    input: { type: 'object', additionalProperties: false, required: ['on'], properties: { on: { type: 'boolean', description: 'true: show the guide\'s suggestions. false: none.' } } },
    output: { type: 'object', required: ['status', 'on'], properties: { status: WRITE_STATUS, on: { type: 'boolean' }, events: EVENT_SEQS } },
    async precheck(core, input) { if (guideOn(await core.events({ type: 'clinics.guide-set' })) === input.on) throw new CommandError('conflict', `The guide is already ${input.on ? 'on' : 'off'}.`); },
    async run(core, input, { actor }) {
      const recs = await core.appendChecked(async (events) => {
        if (guideOn(events.filter((e) => e.type === 'clinics.guide-set')) === input.on) throw new CommandError('conflict', `The guide is already ${input.on ? 'on' : 'off'}.`);
        return [ev('clinics.guide-set', GUIDE_SUBJECT, actor, core, { on: input.on })];
      });
      await core.recordAs(actor, 'clinics.guide-set', GUIDE_SUBJECT, { on: input.on });
      return { status: 'done', on: input.on, events: recs.map((r) => r.seq) };
    },
    example: { input: { on: false } },
  },
  {
    name: 'ospeli_clinics_check_in',
    summary: 'Record that someone at the clinic checked in with a patient who has waited past the site\'s limit (the queue shows "Check in with them"). A courtesy check-in, not triage: it records the role, the time and the wait so far, never a person\'s name or anything said. With undo: true, takes back the last check-in for that patient (both entries stay in the log). Refused while the site\'s long-wait check-in is Off (#394), except the undo. People only: it records something a person did.',
    kind: 'write', roles: SESSION_TYPES[0].stepRoles, approval: true, agents: false,
    input: { type: 'object', additionalProperties: false, required: ['appointmentId'], properties: {
      appointmentId: { type: 'string', pattern: APPOINTMENT_ID_PATTERN, maxLength: 20, description: 'The waiting patient\'s appointment id, from ospeli_clinics_queue.' },
      undo: { type: 'boolean', description: 'true: take back the last check-in for this patient, tapped by mistake.' } } },
    output: { type: 'object', required: ['status', 'appointmentId'], properties: { status: WRITE_STATUS, appointmentId: { type: 'string' }, waitMinutes: { type: ['integer', 'null'] }, events: EVENT_SEQS } },
    wardOf: everyWard,
    async precheck(core, input) {
      const ents = await core.listEntities();
      checkInTarget(await core.events({ type: READ_TYPES }), input, core.now(), siteOffsetMinutes(ents) ?? 0, await limitStart(core));
    },
    async run(core, input, { actor }) {
      const st = await state(core);
      let rec = null;
      const recs = await core.appendChecked(async (events) => {
        const { a, ci, limit } = checkInTarget(events, input, core.now(), st.offsetMinutes, st.waitLimitStart);
        rec = input.undo
          ? { type: CHECK_IN_UNDONE, data: { sessionId: a.sessionId, reason: 'Marked by mistake' }, wait: ci.waitMinutes }
          : { type: CHECKED_IN, data: { sessionId: a.sessionId, waitMinutes: ci.waitMinutes, limitMinutes: limit }, wait: ci.waitMinutes };
        return [ev(rec.type, a.id, actor, core, rec.data)];
      });
      await core.recordAs(actor, rec.type, input.appointmentId, rec.data);
      return { status: 'done', appointmentId: input.appointmentId, waitMinutes: rec.wait, events: recs.map((r) => r.seq) };
    },
    example: { input: { appointmentId: 'apt-00001' }, needs: 'A patient waiting in a clinic today (marked Arrived). apt-00001 is an example id: ospeli_clinics_queue lists the waiting patients with their appointment ids.' },
  },
  {
    // #419: "Add a patient here now" as one change, so a linked phone with no signal keeps it in its
    // outbox (#362) as one tap and the site gives the new code when it arrives: two phones adding at
    // the same time with no signal can never be given the same code.
    name: 'ospeli_clinics_add_here',
    summary: 'Put a patient who is at the desk now on a clinic\'s list for today, marked Arrived at the tap: Ospeli opens a new patient code (ospeli_codes_open, hereNow) and books it (ospeli_slots_book, arrivedNow) in one go. With slotTime, the time the patient was booked for on the site\'s own list; without it, a walk-in, given no slot time. With slotTime and didNotCome, a patient booked for that time who did not come: the missed appointment is recorded at the tap instead (once the booked time plus the grace has passed). No name is kept. If the booking is refused after the code was made, the code stays on the waiting list and the answer says so. People only: a person at the desk records it.',
    kind: 'write', roles: ['booking-clerk', 'outpatient-manager', 'clinic-receptionist'], approval: true, agents: false,
    input: { type: 'object', additionalProperties: false, required: ['sessionId'], properties: {
      sessionId: { ...SESSION, description: 'Today\'s clinic session the patient is here for. ospeli_clinics_queue lists today\'s clinics with their ids.' },
      slotTime: { type: 'string', pattern: '^([01][0-9]|2[0-3]):[0-5][0-9]$', maxLength: 5, description: 'The time the patient was booked for, from the site\'s own list for the day, for example "09:00". Leave out for a walk-in.' },
      didNotCome: { type: 'boolean', enum: [true], description: 'SIM-1: the patient booked for slotTime on the site\'s own list did not come. Ospeli gives a new code and records the missed appointment ("Did not arrive") at the tap, once the booked time plus the grace has passed. Needs slotTime.' } } },
    output: { type: 'object', required: ['status', 'code', 'label', 'appointmentId', 'sessionId'], properties: { status: WRITE_STATUS, code: { type: 'string' }, label: { type: 'string', description: 'The code as the desk writes it, for example "Patient P12".' },
      appointmentId: { type: 'string' }, sessionId: { type: 'string' }, slotTime: NULLABLE('string'), didNotCome: { type: 'boolean' } } },
    wardOf: everyWard,
    async precheck(core, input) { await addHereSession(core, input); },
    // `run` from the command layer runs a shared command as this same person (core/commands.js).
    async run(core, input, { run }) {
      const s = await addHereSession(core, input);
      const from = input.slotTime ? 'referral' : 'walk-in';
      const missed = input.didNotCome === true;
      const open = await run('ospeli_codes_open', { kind: CODE_KIND, service: s.service, source: from, hereNow: true });
      try {
        const b = await run('ospeli_slots_book', { sessionId: s.id, code: open.code, slotType: 'new', bookedFrom: from, ...(input.slotTime ? { slotTime: input.slotTime } : {}),
          ...(missed ? { missedNow: true, missedReason: MISSED_HERE_REASON } : { arrivedNow: true }) });
        return { status: 'done', code: open.code, label: open.label, appointmentId: b.appointmentId, sessionId: s.id, slotTime: input.slotTime ?? null, ...(missed ? { didNotCome: true } : {}) };
      } catch (err) {
        if (!(err instanceof CommandError)) throw err;
        throw new CommandError(err.code, `Not added to the queue: ${err.message} ${open.label} was made and is on the waiting list.`, { ...(err.detail && typeof err.detail === 'object' ? err.detail : {}), code: open.code, label: open.label });
      }
    },
    example: { input: { sessionId: 'ses-00001' }, needs: 'A clinic session on today\'s date, open for booking. ses-00001 is an example id: ospeli_clinics_queue lists today\'s clinics with their ids.' },
  },
  {
    name: 'ospeli_clinics_late_starts_set',
    summary: 'Switch late clinic starts on or off for this site (#371). On: Clinic day shows the first patient called against the planned start, the late clinic starts in the clinic measures and the start punctuality measure, and the month\'s CSV has them. Off: none of these is counted or shown; the screens say "Late starts: off at this site". At a small clinic one session or room is often one doctor, so a late start can point to one person. Off by default at Example Polyclinic and at a site set up as its own; on at the example hospital. People only.',
    kind: 'write', roles: ['outpatient-manager'], approval: true, agents: false,
    input: { type: 'object', additionalProperties: false, required: ['on'], properties: {
      on: { type: 'boolean', description: 'true: count and show late starts at this site. false: switch them off.' } } },
    output: { type: 'object', required: ['status', 'on'], properties: { status: WRITE_STATUS, on: { type: 'boolean' }, events: EVENT_SEQS } },
    async precheck(core, input) { lateConflict(lateStartsOf(await core.events({ type: LATE_STARTS_SET }), await lateStart(core)), input); },
    async run(core, input, { actor }) {
      const start = await lateStart(core);
      const data = { on: input.on };
      const recs = await core.appendChecked(async (events) => {
        lateConflict(lateStartsOf(events, start), input);
        return [ev(LATE_STARTS_SET, GUIDE_SUBJECT, actor, core, data)];
      });
      await core.recordAs(actor, LATE_STARTS_SET, GUIDE_SUBJECT, data);
      return { status: 'done', on: input.on, events: recs.map((r) => r.seq) };
    },
    example: { input: { on: false } },
  },
  {
    name: 'ospeli_clinics_wait_limit_set',
    summary: 'Set this site\'s long-wait limit: a patient waiting this many minutes since arriving, or since the last check-in, shows "Check in with them" on the clinic queue. Or switch the prompt Off for the site with { off: true } (#394): then no patient shows it at any wait. Give minutes or off, not both. The example sites start at 30 minutes, an example setting, not a standard; a site set up as its own starts Off. People only.',
    kind: 'write', roles: ['outpatient-manager'], approval: true, agents: false,
    input: { type: 'object', additionalProperties: false, properties: {
      minutes: { type: 'integer', minimum: 5, maximum: 240, description: 'Minutes, 5 to 240. The screen offers 15, 20, 30, 45, 60 and 90. Leave out with off.' },
      off: { type: 'boolean', const: true, description: 'true: switch the long-wait prompt Off for this site. Leave out with minutes.' } } },
    output: { type: 'object', required: ['status', 'minutes', 'off'], properties: { status: WRITE_STATUS, minutes: { type: ['integer', 'null'], description: 'null: Off.' }, off: { type: 'boolean' }, events: EVENT_SEQS } },
    async precheck(core, input) { limitInput(input); limitConflict(waitLimitOf(await core.events({ type: WAIT_LIMIT_SET }), await limitStart(core)), input); },
    async run(core, input, { actor }) {
      const data = limitInput(input);
      const start = await limitStart(core);
      const recs = await core.appendChecked(async (events) => {
        limitConflict(waitLimitOf(events, start), input);
        return [ev(WAIT_LIMIT_SET, GUIDE_SUBJECT, actor, core, data)];
      });
      await core.recordAs(actor, WAIT_LIMIT_SET, GUIDE_SUBJECT, data);
      return { status: 'done', minutes: data.off ? null : data.minutes, off: Boolean(data.off), events: recs.map((r) => r.seq) };
    },
    example: { input: { minutes: 45 } },
  },
];

// Every example runs as written on a fresh example hospital, except the check-in, which needs a
// patient waiting today: a person plans a clinic today, books a referral into it and marks Arrived.
export async function prepareExample(core, command, { run }) {
  if (command.name !== 'ospeli_clinics_check_in' && command.name !== 'ospeli_clinics_add_here') return {};
  const st = await state(core);
  const local = Date.parse(st.now) + st.offsetMinutes * MIN;
  const start = new Date(Math.max(Math.floor(local / DAY) * DAY, local - HOUR)).toISOString().slice(11, 16);
  const { sessionId } = await run('ospeli_slots_session_plan', { sessionType: SESSION_TYPE, service: 'general-medicine', placeId: PLACE, date: st.today, start, minutes: 120, slotMinutes: 20, runByRole: 'clinic-nurse' }, 'outpatient-manager');
  if (command.name === 'ospeli_clinics_add_here') return { sessionId }; // #419: a walk-in into today's clinic
  const { code } = await run('ospeli_codes_open', { kind: CODE_KIND, service: 'general-medicine', source: 'referral', again: true }, 'booking-clerk');
  const { appointmentId } = await run('ospeli_slots_book', { sessionId, slotTime: start, code, slotType: 'new', bookedFrom: 'referral' }, 'booking-clerk');
  await run('ospeli_slots_step', { appointmentId, step: 'arrived' }, 'clinic-receptionist');
  return { appointmentId };
}

// ---- synthetic history: thirty days of Example General Hospital's outpatient clinics ----
// Entirely fictional, generic patterns only: weekly templates for four example services in the
// outpatients department; referrals opened by the booking clerk and booked by wait into the first
// free slot of the same service; patients who arrive bunched at the start of the general medicine
// clinic; a missed appointment share that varies by clinic (higher in the diabetes clinic); some
// short-notice cancellations by patients, with rebooks; one session reduced and one cancelled for
// staff short (its bookings moved first); sessions marked held at the end of each day; some codes
// closed when the episode ends. At the end time: today's clinics running with a live queue,
// sessions planned for the coming week, and referrals still waiting.
const TEMPLATES = [
  // service, weekdays (1 = Monday), start, minutes, slot minutes
  ['general-medicine', [1, 2, 3, 4, 5], '08:30', 240, 20],
  ['diabetes', [1, 3, 5], '13:00', 180, 20],
  ['eye', [2, 4], '09:00', 180, 15],
  ['antenatal', [1, 4], '13:30', 150, 15],
];
// A place that opens at weekends (weekendClinics, the Example Polyclinic's Central site, #324) also
// runs these services on Saturday and Sunday mornings. The example hospital has none.
const WEEKEND_TEMPLATES = [
  ['general-medicine', [6, 7], '09:00', 210, 20],
];
const REFERRALS_PER_WEEK = { 'general-medicine': 48, diabetes: 20, eye: 20, antenatal: 13 };
const MISSED_SHARE = { 'general-medicine': 0.07, diabetes: 0.2, eye: 0.06, antenatal: 0.04 };
const BUNCHED = { 'general-medicine': 0.75, diabetes: 0.25, eye: 0.2, antenatal: 0.15 };
// Today's clinics (#378): minutes before the booked time a patient comes ([from, to], weight; below
// 0 is late), and how many minutes behind its bookings each of today's clinics runs (it starts that
// late and does not catch up). Example settings, not a standard.
const LIVE_NEAR = [[[-12, -1], 13], [[0, 15], 68], [[16, 30], 16], [[31, 45], 3]];
const LIVE_BEHIND = [15, 30];
const PLACE = 'dept-outpatients';
// A site whose places list the services they hold (clinicServices, the Example Polyclinic's
// consulting rooms at each of its sites) gets the same history at each such place, with its own
// ids; the example hospital keeps its one outpatients department, exactly as before.
export function seed(ctx) {
  const places = ctx.entities.filter((e) => e.type === 'department' && Array.isArray(e.clinicServices));
  if (!places.length) return seedPlace(ctx);
  return places.flatMap((p, i) => seedPlace(ctx, { place: p.id, services: p.clinicServices, weekend: p.weekendClinics || [], base: i * 50000, guide: i === 0, month: true })).sort((x, y) => x.t - y.t);
}
// month (Example Polyclinic, pilot pack P21, ospeli/ospeli#358; core/example-month.js tells the
// story): from the start of week 3 (the change) patients are given their own arrival time and come
// near it, a few late and few more than half an hour early (#378), where before most general
// medicine patients came at the clinic start; every week at each place one clinic starts late and
// one patient who waited leaves before being seen (besides the odd one who leaves after a long wait)
// and one appointment is missed (besides the usual share).
// The example hospital (no month) keeps exactly the history it had.
function seedPlace({ r, fork = null, startMs, endMs, entities }, { place = PLACE, services = null, weekend = [], base = 0, guide = true, month = false } = {}) {
  const PLACE = place; // this place, in place of the outpatients department
  const SERVICE_IDS = Object.keys(SERVICES).filter((x) => !services || services.includes(x));
  const site = entities.find((e) => e.type === 'site' && e.utcOffsetMinutes != null);
  if (!entities.some((e) => e.id === PLACE) || !site) return []; // an older example hospital: no history
  const off = site.utcOffsetMinutes;
  const out = [];
  const push = (t, type, subject, actorRole, data = null) => { out.push({ t: Math.round(t), type, subject, actorRole, data }); };
  const dateOf = (t) => localDate(new Date(t).toISOString(), off);
  const at = (date, hhmm) => localInstant(date, hhmm, off);
  const pad = (n) => String(n).padStart(5, '0');
  // Seeded records are numbered from 901 (appointments from 9001), so the ids the shared objects'
  // own examples and tests name (pc-00001, ses-00001, apt-00001) are never taken by the history.
  let nTpl = 900 + base; let nSes = 900 + base; let nApt = 9000 + base; let nCode = 900 + base;
  const first = dateOf(startMs); const last = addDays(dateOf(endMs), 21);

  if (guide) push(startMs + 10 * MIN, 'clinics.guide-set', GUIDE_SUBJECT, 'outpatient-manager', { on: true });
  // Templates, set when the history begins.
  const templates = [];
  let k = 0;
  for (const [service, weekdays, start, minutes, slotMinutes] of [...TEMPLATES.filter(([x]) => SERVICE_IDS.includes(x)), ...WEEKEND_TEMPLATES.filter(([x]) => weekend.includes(x))]) {
    for (const weekday of weekdays) {
      const id_ = `tpl-${pad(++nTpl)}`;
      templates.push({ id: id_, service, weekday, start, minutes, slotMinutes });
      push(startMs + (20 + k++) * MIN, 'slot.template-set', id_, 'outpatient-manager',
        { templateId: id_, sessionType: SESSION_TYPE, service, placeId: PLACE, weekday, start, minutes, slotMinutes, slotTypes: ['new', 'follow-up'], released: true, from: first });
    }
  }
  // Sessions from each template, planned three weeks ahead (or when the history begins).
  const sessions = [];
  for (let date = first; date <= last; date = addDays(date, 1)) {
    for (const t of templates.filter((x) => x.weekday === weekdayOf(date))) {
      const s = { ...t, id: `ses-${pad(++nSes)}`, templateId: t.id, date, startMs: at(date, t.start), slots: slotGrid(t.start, t.minutes, t.slotMinutes), taken: new Map(), state: 'planned', removed: [] };
      s.endMs = s.startMs + t.minutes * MIN;
      s.plannedAt = Math.max(startMs + 2 * HOUR + (nSes - 900 - base) * MIN, s.startMs - 21 * DAY);
      if (s.plannedAt >= endMs || s.startMs < startMs + DAY) { nSes--; continue; }
      sessions.push(s);
      push(s.plannedAt, 'session.planned', s.id, 'outpatient-manager', { sessionType: SESSION_TYPE, service: t.service, placeId: PLACE, date, runByRole: 'clinic-nurse',
        start: t.start, minutes: t.minutes, slotMinutes: t.slotMinutes, slotTypes: ['new', 'follow-up'], released: true, templateId: s.templateId });
    }
  }
  // One general medicine session reduced (staff short) as soon as it was planned: its last three slots taken out.
  const midDate = dateOf(startMs + 12 * DAY);
  const reduced = sessions.find((s) => s.service === 'general-medicine' && s.date >= midDate);
  if (reduced) {
    reduced.removed = reduced.slots.slice(-3);
    reduced.slots = reduced.slots.slice(0, -3);
    reduced.state = 'reduced';
    push(reduced.plannedAt + 30 * MIN, 'session.reduced', reduced.id, 'outpatient-manager', { reason: 'Staff short', removeSlotTimes: reduced.removed });
  }
  const free = (s, after) => (s.state === 'cancelled' ? [] : s.slots.filter((x) => !s.taken.has(x) && at(s.date, x) > after));
  // The first free slot of the same service on or after a date, in a session already planned at `t`.
  function findSlot(service, fromDate, t, except = null) {
    for (const s of sessions) {
      if (s.service !== service || s.date < fromDate || s.plannedAt >= t || s === except || s.state === 'cancelled') continue;
      const f = free(s, t);
      if (f.length) return { s, slot: f[0] };
    }
    return null;
  }
  const codes = [];
  const book = (code, t, fromDate, { slotType = 'new', bookedFrom = 'referral', rebookOf = null } = {}) => {
    const hit = findSlot(code.service, fromDate, t);
    if (!hit) return null;
    const a = { id: `apt-${pad(++nApt)}`, code, s: hit.s, slot: hit.slot, slotType, bookedAt: t, rebookOf };
    hit.s.taken.set(hit.slot, a);
    code.appts.push(a);
    push(t, 'appointment.booked', a.id, 'booking-clerk', { sessionId: hit.s.id, sessionType: SESSION_TYPE, slotTime: hit.slot, code: code.code, slotType, bookedFrom, ...(rebookOf ? { rebookOf } : {}) });
    return a;
  };
  // Referrals: opened on weekdays in office hours, about as many as the clinics can take. The
  // first morning, the waiting list already held moves onto Ospeli.
  const open = (t, service) => {
    const code = { code: `pc-${pad(++nCode)}`, service, openedAt: t, appts: [] };
    codes.push(code);
    push(t, 'code.opened', code.code, 'booking-clerk', { kind: CODE_KIND, service, source: r.chance(0.9) ? 'referral' : 'walk-in', placeId: PLACE });
    push(t + 1000, 'code.stage', code.code, 'booking-clerk', { stage: 'referral.accepted', placeId: PLACE });
    return code;
  };
  const refs = [];
  for (const service of SERVICE_IDS) for (let i = 0; i < Math.round(REFERRALS_PER_WEEK[service] * 0.9); i++) refs.push({ t: startMs + 3 * HOUR + r.int(0, 180) * MIN, service, backlog: true });
  for (let day = first; day <= dateOf(endMs); day = addDays(day, 1)) {
    if (weekdayOf(day) > 5) continue;
    for (const service of SERVICE_IDS) {
      const n = Math.round(REFERRALS_PER_WEEK[service] / 5 + (r.next() - 0.5) * 3);
      for (let i = 0; i < n; i++) refs.push({ t: at(day, '08:00') + r.int(0, 540) * MIN, service, backlog: false });
    }
  }
  refs.sort((a, b) => a.t - b.t);
  for (const x of refs) {
    if (x.t < startMs + 3 * HOUR || x.t >= endMs) continue;
    const code = open(x.t, x.service);
    // Booked by wait: the booking clerk works the list within a day or two; the first slot at least a week out (two days for the list moved over).
    const bookAt = x.t + r.int(30, x.backlog ? 240 : 2400) * MIN;
    if (bookAt >= endMs - 2 * HOUR && r.chance(0.5)) continue; // a few of the newest are not booked yet
    book(code, bookAt, addDays(dateOf(x.t), x.backlog ? 1 + r.int(0, 9) : 7 + r.int(0, 7)));
  }
  // One diabetes session cancelled two days ahead (staff short): each booking moved to the next free slot first, or cancelled by the site and rebooked.
  const cancelled = sessions.find((s) => s.service === 'diabetes' && s.date >= dateOf(startMs + 16 * DAY) && s.startMs < endMs);
  if (cancelled) {
    let t = Math.max(cancelled.startMs - 2 * DAY, cancelled.plannedAt + HOUR);
    for (const a of [...cancelled.taken.values()].filter((x) => x.bookedAt < t)) {
      t += 2 * MIN;
      const hit = findSlot(a.code.service, cancelled.date, t, cancelled);
      cancelled.taken.delete(a.slot);
      if (hit) { hit.s.taken.set(hit.slot, a); a.s = hit.s; a.slot = hit.slot; push(t, 'appointment.moved', a.id, 'booking-clerk', { sessionId: hit.s.id, slotTime: hit.slot }); }
      else { a.cancelledAt = t; push(t, 'appointment.cancelled', a.id, 'booking-clerk', { by: 'site', reason: 'Session cancelled or reduced' }); }
    }
    // A booking made after the cancel would be refused: drop any that came later.
    for (const a of [...cancelled.taken.values()]) { a.dropped = true; cancelled.taken.delete(a.slot); }
    cancelled.state = 'cancelled';
    push(t + 5 * MIN, 'session.cancelled', cancelled.id, 'outpatient-manager', { reason: 'Staff short' });
  }
  const dropped = new Set(codes.flatMap((c) => c.appts.filter((a) => a.dropped).map((a) => a.id)));
  if (dropped.size) for (let i = out.length - 1; i >= 0; i--) if (out[i].type === 'appointment.booked' && dropped.has(out[i].subject)) out.splice(i, 1);

  // A few patients cancel ahead (short notice for some), and are rebooked.
  for (const c of codes) {
    const a = c.appts[0];
    if (!a || a.dropped || a.cancelledAt || !r.chance(0.06)) continue;
    const t = Math.min(at(a.s.date, a.slot) - r.int(6, 70) * HOUR, endMs - HOUR);
    if (t <= a.bookedAt + HOUR) continue;
    a.cancelledAt = t; // its slot stays empty: a short-notice cancel is a slot nobody else gets
    push(t, 'appointment.cancelled', a.id, 'booking-clerk', { by: 'patient', reason: 'Patient asked to cancel' });
    book(c, t + 20 * MIN, addDays(dateOf(t), 3), { bookedFrom: 'rebook', rebookOf: a.id });
  }

  // Two short-notice cancellations by patients in the day before the end, for clinics in the next
  // two days: their slots stay empty unless someone books them.
  const soon = sessions.filter((s) => s.state !== 'cancelled' && s.startMs > endMs && s.startMs <= endMs + 2 * DAY)
    .flatMap((s) => [...s.taken.values()].filter((a) => !a.cancelledAt && !a.dropped && a.bookedAt < endMs - DAY && a.code.appts.at(-1) === a));
  for (let i = 0; i < 2 && soon.length; i++) {
    const a = soon.splice(r.int(0, soon.length - 1), 1)[0];
    a.cancelledAt = endMs - r.int(60, 1200) * MIN;
    push(a.cancelledAt, 'appointment.cancelled', a.id, 'booking-clerk', { by: 'patient', reason: 'Patient asked to cancel' });
  }

  // The clinic days, in time order: arrivals, calls and finishes, one clinician working through in
  // booked order. After each day: some are given a follow-up (a recall), half of those who missed
  // are rebooked, and most other episodes are closed.
  const held = sessions.filter((x) => x.state !== 'cancelled' && x.startMs < endMs).sort((a, b) => a.startMs - b.startMs);
  // month: in each of the four weeks, one clinic that starts late and one where a patient leaves.
  const lateStart = new Set(); const leaves = new Set(); const misses = new Set();
  const changeMs = month ? monthChangeAt(endMs) : null;
  if (month) {
    for (let w = 0; w < MONTH_WEEKS; w++) {
      const from = endMs - (MONTH_WEEKS - w) * WEEK;
      const these = held.filter((x) => x.startMs >= from && x.endMs + HOUR < Math.min(from + WEEK, endMs) && x.taken.size >= 4);
      if (!these.length) continue;
      lateStart.add(r.pick(these).id);
      leaves.add(r.pick(these).id);
      misses.add(r.pick(these).id);
    }
  }
  // #378: today's clinics, the live day a new phone opens on. Each clinic is made as before with this
  // module's own stream (so every earlier day, and the other site after this one, stay exactly as
  // they were), but for today that pass only uses up its numbers; today's clinics are then made from
  // a stream of their own: patients come near their own booked time (most within 15 minutes before
  // it, a few late, a few very early) and the clinic runs a little behind, so in mid-morning a few
  // have waited past the long-wait limit and most have not.
  const today = month && fork ? dateOf(endMs) : null;
  const liveR = today ? fork(`clinics-today|${PLACE}|${today}`) : null;
  for (const s of held) {
    if (today && s.date === today) { clinicDay(s, r, { shadow: true }); clinicDay(s, liveR, { live: true }); }
    else clinicDay(s, r);
  }
  function clinicDay(s, r, { shadow = false, live = false } = {}) {
    const put = shadow ? () => {} : push;
    const rebook = shadow ? () => null : book;
    const kept = new Map(); // a shadow pass keeps what happened to each patient here, not on the patient
    const of = (a) => (shadow ? kept.get(a) || kept.set(a, {}).get(a) : a);
    const appts = [...s.taken.values()].filter((a) => !a.cancelledAt && !a.dropped).sort((a, b) => (a.slot < b.slot ? -1 : 1));
    const behind = live ? r.int(LIVE_BEHIND[0], LIVE_BEHIND[1]) : 0;
    let veryEarly = 0;
    let freeAt = s.startMs + (live ? behind : Math.min(45, Math.max(0, r.lognormal(8, 0.9) - 4))) * MIN; // the clinic starts a little late, some days more
    if (lateStart.has(s.id)) freeAt = Math.max(freeAt, s.startMs + r.int(20, 40) * MIN);
    const after = month && s.startMs >= changeMs;
    let leaver = leaves.has(s.id) ? Math.floor(appts.length * 0.6) : -1;
    const misser = misses.has(s.id) ? Math.floor(appts.length * 0.3) : -1;
    // A clinic on at the end time has someone in the queue now: the next patient due has just arrived
    // (today: the next one due at or after the end time, a little ahead of it).
    const on = month && s.startMs <= endMs && endMs < s.endMs;
    const now = !on ? null : appts.find((a) => at(s.date, a.slot) >= (live ? endMs : endMs - 15 * MIN));
    for (const [i, a] of appts.entries()) {
      const due = at(s.date, a.slot);
      if (a !== now && (i === misser || r.chance(MISSED_SHARE[s.service]))) {
        of(a).missed = true;
        if (i === leaver) leaver += 1;
        put(due + (NO_SHOW_GRACE_MINUTES + r.int(5, 50)) * MIN, 'appointment.no-show', a.id, 'clinic-receptionist', { reason: 'Did not arrive' });
        continue;
      }
      // After the change: near the patient's own time; a few late, few more than 30 minutes early.
      // Today, one very early patient at most in each clinic (another comes 16 to 30 minutes early).
      const near = () => {
        let [lo, hi] = r.weighted(live ? LIVE_NEAR : [[[-15, -1], 12], [[0, 15], 55], [[16, 30], 25], [[31, 45], 8]]);
        if (live && lo > 30 && veryEarly++) [lo, hi] = [16, 30];
        return due - r.int(lo, hi) * MIN;
      };
      const arrived = a === now ? endMs - MIN : Math.max(after ? near() : r.chance(BUNCHED[s.service]) ? s.startMs + r.int(-15, 10) * MIN : due - r.int(-5, 20) * MIN, a.bookedAt + MIN);
      const called = Math.max(freeAt, arrived + 2 * MIN, live ? due + (behind + r.int(-5, 5)) * MIN : 0);
      // A patient who waited and left before being seen: the desk records it; the clinician is not held up.
      if (month && a !== now && (i === leaver || (called - arrived > 60 * MIN && r.chance(0.06)))) {
        of(a).left = true;
        put(arrived, 'appointment.arrived', a.id, 'clinic-receptionist');
        put(arrived + Math.max(MIN, Math.min(called - arrived - MIN, r.int(20, 50) * MIN)), 'appointment.cancelled', a.id, 'clinic-receptionist', { by: 'patient', reason: LEFT_REASON });
        continue;
      }
      const finished = called + Math.max(6, Math.round(r.lognormal(a.slotType === 'new' ? 17 : 12, 0.35))) * MIN;
      freeAt = finished + MIN;
      put(arrived, 'appointment.arrived', a.id, 'clinic-receptionist');
      put(called, 'appointment.called', a.id, 'clinic-nurse');
      put(finished, 'appointment.finished', a.id, 'clinic-nurse');
      of(a).finishedAt = finished;
    }
    const heldAt = Math.max(s.endMs + 70 * MIN, freeAt + 30 * MIN);
    if (heldAt < endMs) put(heldAt, 'session.held', s.id, 'outpatient-manager');
    for (const a of appts) {
      const c = a.code;
      if (c.appts.at(-1) !== a) continue;
      const x = of(a);
      const t = (x.finishedAt || at(a.s.date, a.slot) + 2 * HOUR) + r.int(5, 60) * MIN;
      if (t >= endMs) continue;
      if (x.missed || x.left) { if (r.chance(0.5)) rebook(c, t + DAY, addDays(dateOf(t), 2), { bookedFrom: 'rebook', rebookOf: a.id }); continue; }
      if (a.slotType === 'new' && r.chance(0.3)) { rebook(c, t, addDays(dateOf(t), 14), { slotType: 'follow-up', bookedFrom: 'recall' }); continue; }
      if (r.chance(0.85)) put(t, 'code.closed', c.code, 'booking-clerk', { reason: 'Episode finished' });
    }
  }
  return out.filter((e) => e.t >= startMs && e.t <= endMs).sort((x, y) => x.t - y.t);
}
