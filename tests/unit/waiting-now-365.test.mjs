// Issue ospeli/ospeli#365: one source of truth for "patients waiting to be seen now". waitingNow
// (core/clinic-measures.js, beside the P18 definition) gives, per site and for all sites, each
// appointment arrived and not yet called with its wait in whole seconds from the Arrived tap to now,
// and the longest. P18's finished-visit wait and this live wait share one counting rule (tapSec), so
// a patient called at the moment the live wait is read gets the same seconds from both.
// Synthetic data only: two fictional sites, patient codes only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { waitingNow, waitingNowIn, liveWaitSec, visitWaitSec, waitMinutesOf, clinicMeasures, NO_SITE, SINCE_ARRIVING } from '../../web/app/core/clinic-measures.js';
import { minWords } from '../../web/app/core/durations.js';

const ENTITIES = [
  { id: 'site-a', type: 'site', name: 'Site A', utcOffsetMinutes: 0 },
  { id: 'room-a', type: 'department', name: 'Room A', parentId: 'site-a' },
  { id: 'site-b', type: 'site', name: 'Site B', utcOffsetMinutes: 0 },
  { id: 'room-b', type: 'department', name: 'Room B', parentId: 'site-b' },
  { id: 'room-x', type: 'department', name: 'Room with no site' },
];
const DAY = '2026-11-10';
const T = (hhmmss) => `${DAY}T${hhmmss.length === 5 ? `${hhmmss}:00` : hhmmss}.000Z`;
const NOW = T('10:30');

function log() {
  const ev = [];
  let n = 0; let apt = 0;
  const e = (type, subject, at, data = {}) => ev.push({ id: `e${++n}`, type, subject, at, actorRole: 'clinic-receptionist', data });
  const session = (id, place, start, date = DAY) => e('session.planned', id, `${date}T07:00:00.000Z`,
    { sessionType: 'clinic', service: 'general-medicine', placeId: place, date, start, minutes: 240, slotMinutes: 15, runByRole: 'clinic-nurse' });
  const book = (ses, slotTime) => { const id = `apt-${String(++apt).padStart(5, '0')}`; e('appointment.booked', id, '2026-11-09T07:30:00.000Z', { sessionId: ses, slotTime, code: `pc-${String(apt).padStart(5, '0')}`, slotType: 'new' }); return id; };
  const ids = {};
  session('ses-00001', 'room-a', '09:00');
  session('ses-00002', 'room-b', '09:00');
  session('ses-00003', 'room-x', '09:00');
  // Site A
  ids.early = book('ses-00001', '10:15'); e('appointment.arrived', ids.early, T('08:40'));            // arrived 1 h 35 min before the booked time: 1 h 50 min since arriving
  ids.notYet = book('ses-00001', '10:30');                                                          // not arrived: no wait
  ids.called = book('ses-00001', '09:00'); e('appointment.arrived', ids.called, T('08:55')); e('appointment.called', ids.called, T('09:20')); // with the clinician: not waiting
  ids.undoArr = book('ses-00001', '09:15'); e('appointment.arrived', ids.undoArr, T('09:00')); e('appointment.step-undone', ids.undoArr, T('09:01'), { undo: 'arrived', reason: 'Marked by mistake' }); // undone: not waiting
  ids.undoCall = book('ses-00001', '09:30'); e('appointment.arrived', ids.undoCall, T('09:10:30')); e('appointment.called', ids.undoCall, T('09:40')); e('appointment.step-undone', ids.undoCall, T('09:41'), { undo: 'called', reason: 'Marked by mistake' }); // back to waiting, from the first Arrived tap
  // Site B: a tie at 30 min.
  ids.tie1 = book('ses-00002', '10:00'); e('appointment.arrived', ids.tie1, T('10:00'));
  ids.tie2 = book('ses-00002', '10:15'); e('appointment.arrived', ids.tie2, T('10:00'));
  // A place with no site.
  ids.nosite = book('ses-00003', '10:00'); e('appointment.arrived', ids.nosite, T('10:29:31'));
  return { ev, ids };
}

test('#365: per site, each patient arrived and not yet called with the wait from the Arrived tap, longest first', () => {
  const { ev, ids } = log();
  const w = waitingNow(ev, { now: NOW, entities: ENTITIES });
  const a = w.bySite['site-a'];
  assert.deepEqual(a.waiting.map((r) => [r.appointmentId, r.waitSec]), [[ids.early, 110 * 60], [ids.undoCall, 79 * 60 + 30]]);
  assert.equal(a.longestSec, 110 * 60);
  assert.deepEqual(a.longest, [ids.early]);
  assert.equal(minWords(a.longestSec), '1 h 50 min', 'said by the one rounding rule');
  assert.equal(a.waiting[0].code, 'pc-00001');
  assert.equal(a.waiting[0].sessionId, 'ses-00001');
  assert.equal(w.asOf, NOW);
});

test('#365: an early arrival is counted from the Arrived tap, as P18 counts a finished visit, never from the booked time', () => {
  const { ev, ids } = log();
  // P18 itself: call the early patient at NOW; the finished-visit wait equals the live wait just before.
  const live = waitingNow(ev, { now: NOW, entities: ENTITIES }).bySite['site-a'].waiting.find((r) => r.appointmentId === ids.early).waitSec;
  const called = [...ev, { id: 'eX', type: 'appointment.called', subject: ids.early, at: NOW, actorRole: 'clinic-nurse', data: {} }];
  const m = clinicMeasures(called.filter((x) => x.subject !== ids.undoCall && x.subject !== ids.called), { from: T('00:00'), to: '2026-11-11T00:00:00.000Z', entities: ENTITIES });
  assert.equal(m.bySite['site-a'].waitToBeSeenMedianSec, live, 'P18 wait to be seen = the live wait at the moment of the call');
  assert.equal(live, 110 * 60, 'not 15 min (the time past the 10:15 booked time)');
});

test('#365: not arrived, called and an undone Arrived are not waiting; an undone Call in waits again from the first tap', () => {
  const { ev, ids } = log();
  const all = waitingNow(ev, { now: NOW, entities: ENTITIES }).all.waiting.map((r) => r.appointmentId);
  for (const k of ['notYet', 'called', 'undoArr']) assert.ok(!all.includes(ids[k]), `${k} is not waiting`);
  assert.ok(all.includes(ids.undoCall), 'back to waiting after Call in is undone');
  // Arrived again after the undo: counts from the new tap.
  const again = [...ev, { id: 'eY', type: 'appointment.arrived', subject: ids.undoArr, at: T('10:20'), actorRole: 'clinic-receptionist', data: {} }];
  const r = waitingNow(again, { now: NOW, entities: ENTITIES }).all.waiting.find((x) => x.appointmentId === ids.undoArr);
  assert.equal(r.waitSec, 600);
});

test('#365: two sites and a tie: each site has its own longest; tied patients are all named, by appointment id', () => {
  const { ev, ids } = log();
  const w = waitingNow(ev, { now: NOW, entities: ENTITIES });
  const b = w.bySite['site-b'];
  assert.equal(b.longestSec, 30 * 60);
  assert.deepEqual(b.longest, [ids.tie1, ids.tie2]);
  assert.deepEqual(b.waiting.map((r) => r.appointmentId), [ids.tie1, ids.tie2]);
  assert.equal(w.all.longestSec, 110 * 60);
  assert.deepEqual(w.all.longest, [ids.early]);
  assert.deepEqual(Object.keys(w.bySite).sort(), [NO_SITE, 'site-a', 'site-b']);
  assert.equal(w.bySite[NO_SITE].longestSec, 29, 'whole seconds');
  assert.equal(minWords(29), 'under 1 min');
  assert.equal(waitMinutesOf(29), 0, 'minutes field agrees with the words: under 1 min is 0');
  assert.equal(waitMinutesOf(30 * 60 + 29), 30);
  assert.equal(waitMinutesOf(null), null);
});

test('#365: a date keeps only that day\'s clinics; a cancelled clinic is left out; a bad time or nothing gives nothing, never a throw', () => {
  const { ev } = log();
  assert.equal(waitingNow(ev, { now: NOW, entities: ENTITIES, date: '2026-11-11' }).all.waiting.length, 0);
  assert.equal(waitingNow(ev, { now: NOW, entities: ENTITIES, date: DAY }).all.waiting.length, 5);
  const cancelled = [...ev, { id: 'eC', type: 'session.cancelled', subject: 'ses-00002', at: T('10:10'), actorRole: 'outpatient-manager', data: { reason: 'Clinician unwell' } }];
  const c = waitingNow(cancelled, { now: NOW, entities: ENTITIES });
  assert.equal(c.bySite['site-b'], undefined, 'a cancelled session is not counted');
  assert.deepEqual(waitingNow([], { now: NOW }).all, { waiting: [], longestSec: null, longest: [] });
  assert.equal(waitingNow(ev, { now: 'not a time', entities: ENTITIES }).all.waiting.length, 0);
  assert.equal(liveWaitSec(null, NOW), null);
  assert.equal(visitWaitSec({ arrivedAt: T('09:00'), calledAt: T('09:12:45') }), 765);
  assert.equal(SINCE_ARRIVING, 'since arriving');
});

test('#365: waitingNowIn takes the derived slots the clinic commands already hold, with a time in ms', () => {
  const { ev, ids } = log();
  const fromLog = waitingNow(ev, { now: NOW, entities: ENTITIES });
  assert.equal(waitingNowIn({ sessions: new Map(), appointments: new Map() }, { now: Date.parse(NOW) }).all.longestSec, null);
  assert.equal(fromLog.bySite['site-a'].waiting[0].appointmentId, ids.early);
});
