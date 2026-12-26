// ospeli/ospeli#395 (founder decision 6 Dec 2026: a clinic-level count only): the long-wait
// check-in counted. Of the patients who waited past the site's long-wait limit, how many were
// spoken to ("Check in with them" tapped during that wait), per site and for both sites. A count of
// patients, never of taps, and never by a person or a role. With the prompt Off the count is not
// made up: it says "not counted: long-wait prompt is Off". Synthetic data only: two fictional sites,
// patient codes only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { longWaitCount, longWaitWords, LONG_WAIT_OFF_WORDS } from '../../web/app/core/clinic-measures.js';
import { CHECKED_IN, CHECK_IN_UNDONE, WAIT_LIMIT_SET, WAIT_LIMIT_MINUTES } from '../../web/app/modules/clinics/logic.js';

const ENTITIES = [
  { id: 'site-a', type: 'site', name: 'Site A', utcOffsetMinutes: 0 },
  { id: 'room-a', type: 'department', name: 'Room A', parentId: 'site-a' },
  { id: 'site-b', type: 'site', name: 'Site B', utcOffsetMinutes: 0 },
  { id: 'room-b', type: 'department', name: 'Room B', parentId: 'site-b' },
];
const DAY = '2026-11-10';
const T = (hhmm) => `${DAY}T${hhmm}:00.000Z`;
const RANGE = { from: `${DAY}T00:00:00.000Z`, to: '2026-11-11T00:00:00.000Z', now: T('10:00'), entities: ENTITIES };
// Taps by several roles, so a split by role would show if one were made.
const ROLES = ['clinic-receptionist', 'clinic-nurse', 'booking-clerk', 'outpatient-manager'];

function log() {
  const ev = [];
  let n = 0; let apt = 0;
  const e = (type, subject, at, data = {}) => ev.push({ id: `e${++n}`, type, subject, at, actorRole: ROLES[n % ROLES.length], data });
  const session = (id, place) => e('session.planned', id, `${DAY}T07:00:00.000Z`, { sessionType: 'clinic', service: 'general-medicine', placeId: place, date: DAY, start: '09:00', minutes: 180, slotMinutes: 15, runByRole: 'clinic-nurse' });
  const arrive = (ses, at) => { const id = `apt-${String(++apt).padStart(5, '0')}`; e('appointment.booked', id, `${DAY}T07:30:00.000Z`, { sessionId: ses, slotTime: '09:00', code: `pc-${String(apt).padStart(5, '0')}`, slotType: 'new' }); e('appointment.arrived', id, T(at)); return id; };
  const called = (id, at) => e('appointment.called', id, T(at));
  const check = (id, at) => e(CHECKED_IN, id, T(at), { waitMinutes: 30, limitMinutes: 30 });
  const ids = {};
  session('ses-00001', 'room-a');
  ids.a1 = arrive('ses-00001', '08:50'); check(ids.a1, '09:21'); called(ids.a1, '09:30');                  // 40 min, spoken to
  ids.a2 = arrive('ses-00001', '09:00'); check(ids.a2, '09:31'); called(ids.a2, '09:45');                  // 45 min, spoken to
  ids.a3 = arrive('ses-00001', '09:05'); called(ids.a3, '09:40');                                          // 35 min, not spoken to
  ids.a4 = arrive('ses-00001', '09:10'); called(ids.a4, '09:25');                                          // 15 min: under the limit
  ids.a5 = arrive('ses-00001', '09:20'); check(ids.a5, '09:52');
  e('appointment.cancelled', ids.a5, T('10:05'), { by: 'patient', reason: 'Left before being seen' });   // left after 45 min, spoken to
  ids.a6 = arrive('ses-00001', '09:30'); e('appointment.seen-no-times', ids.a6, T('10:30'));              // no call time: wait not known, no check
  ids.a7 = arrive('ses-00001', '09:35'); check(ids.a7, '10:06'); e(CHECK_IN_UNDONE, ids.a7, T('10:07')); called(ids.a7, '10:10'); // 35 min; the check-in undone
  session('ses-00002', 'room-b');
  ids.b1 = arrive('ses-00002', '08:55'); check(ids.b1, '09:30'); called(ids.b1, '09:40');                  // 45 min, spoken to
  ids.b2 = arrive('ses-00002', '09:00'); check(ids.b2, '09:35'); check(ids.b2, '09:48'); called(ids.b2, '09:50'); // two taps, one patient
  ids.b3 = arrive('ses-00002', '09:10'); called(ids.b3, '09:55');                                          // 45 min, not spoken to
  ids.b4 = arrive('ses-00002', '09:15'); check(ids.b4, '09:50');                                          // still waiting at 10:00 (45 min), spoken to
  ids.b5 = arrive('ses-00002', '09:40'); called(ids.b5, '09:55');                                          // 15 min
  ids.b6 = arrive('ses-00002', '09:45');                                                                   // still waiting, 15 min
  return { ev, ids, e };
}

test('done_when (#395): 9 waited past the limit and 6 were spoken to, per site and for both sites', () => {
  const c = longWaitCount(log().ev, RANGE);
  assert.equal(c.off, false);
  assert.equal(c.limitMinutes, WAIT_LIMIT_MINUTES, 'the example site\'s limit (30 min, an example setting)');
  assert.deepEqual(c.bySite['site-a'], { pastLimit: 5, spokenTo: 3 });
  assert.deepEqual(c.bySite['site-b'], { pastLimit: 4, spokenTo: 3 });
  assert.deepEqual(c.both, { pastLimit: 9, spokenTo: 6 });
  assert.equal(longWaitWords(c.both, c), '9 waited past the limit; 6 were spoken to');
  assert.equal(longWaitWords(c.bySite['site-a'], c), '5 waited past the limit; 3 were spoken to');
  assert.equal(longWaitWords({ pastLimit: 1, spokenTo: 1 }, c), '1 waited past the limit; 1 was spoken to');
  assert.equal(longWaitWords({ pastLimit: 0, spokenTo: 0 }, c), '0 waited past the limit; none recorded as spoken to');
});

test('done_when (#395): no figure names, ranks or splits by a person or a role', () => {
  const c = longWaitCount(log().ev, RANGE);
  const keys = [];
  const walk = (o) => { if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) { keys.push(k); walk(v); } };
  walk(c);
  assert.deepEqual(keys.filter((k) => /role|person|people|staff|actor|who|name|nurse|clinician|receptionist|clerk|manager|rank|^by$/i.test(k)), [], 'no key by a person or a role');
  const text = JSON.stringify(c) + longWaitWords(c.both, c);
  for (const r of ROLES) assert.ok(!text.includes(r), `no ${r} in the count`);
  assert.deepEqual(Object.keys(c).sort(), ['both', 'bySite', 'limitMinutes', 'off', 'offPart']);
  assert.deepEqual(Object.keys(c.both).sort(), ['pastLimit', 'spokenTo'], 'two numbers: patients, never taps or tappers');
  for (const s of Object.values(c.bySite)) assert.deepEqual(Object.keys(s).sort(), ['pastLimit', 'spokenTo']);
});

test('done_when (#395): with the long-wait prompt Off the count is not made: "not counted: long-wait prompt is Off"', () => {
  const { ev } = log();
  // A site set up as its own starts Off (#394): no limit ever in force.
  const own = longWaitCount(ev, { ...RANGE, limitStart: null });
  assert.equal(own.off, true);
  assert.equal(own.limitMinutes, null);
  assert.deepEqual(own.both, { pastLimit: 0, spokenTo: 0 });
  assert.equal(longWaitWords(own.both, own), LONG_WAIT_OFF_WORDS);
  assert.equal(LONG_WAIT_OFF_WORDS, 'not counted: long-wait prompt is Off');
  assert.equal(longWaitWords(own.bySite['site-a'] || own.both, own), 'not counted: long-wait prompt is Off');
  // An example site switched Off before the day starts.
  const off = longWaitCount([{ id: 'x0', type: WAIT_LIMIT_SET, subject: 'clinics-guide', at: '2026-11-09T18:00:00.000Z', actorRole: 'outpatient-manager', data: { off: true } }, ...ev], RANGE);
  assert.equal(off.off, true);
  assert.equal(longWaitWords(off.both, off), LONG_WAIT_OFF_WORDS);
});

test('the limit in force during each wait: a later or longer limit, Off part of the day', () => {
  const set = (at, data) => ({ id: `s${at}`, type: WAIT_LIMIT_SET, subject: 'clinics-guide', at: T(at), actorRole: 'outpatient-manager', data });
  const { ev } = log();
  // Off from 09:30: waits that reached 30 min before 09:30 still count (a1 at 09:20, b1 at 09:25); the rest do not,
  // except a patient spoken to (the tap shows the prompt was there).
  const part = longWaitCount([...ev.slice(0, 0), set('09:30', { off: true }), ...ev], RANGE);
  assert.equal(part.off, false);
  assert.equal(part.offPart, true, 'Off during some waits: said beside the count');
  // Off only before anyone waited (a site that switched the prompt on before its clinics opened): not said.
  const early = longWaitCount([set('06:00', { off: true }), set('07:00', { minutes: 30 }), ...ev], RANGE);
  assert.equal(early.offPart, false);
  assert.equal(longWaitWords(early.both, early), '9 waited past the limit; 6 were spoken to');
  assert.match(longWaitWords(part.both, part), /^\d+ waited past the limit; \d+ (were|was) spoken to; the prompt was Off during some waits$/);
  // A 60 minute limit from the start of the day: nobody waited 60 min; nobody's tap is undone, so the
  // patients spoken to still count (a tap is only taken while the prompt shows).
  const long = longWaitCount([set('06:00', { minutes: 60 }), ...ev], RANGE);
  assert.equal(long.limitMinutes, 60);
  assert.deepEqual(long.both, { pastLimit: 6, spokenTo: 6 });
  // A day before the period, and clinics that are not clinic sessions, are left out.
  assert.deepEqual(longWaitCount(ev, { ...RANGE, from: '2026-11-11T00:00:00.000Z', to: '2026-11-12T00:00:00.000Z' }).both, { pastLimit: 0, spokenTo: 0 });
  // Still waiting with no `now`: the wait runs to the end of the period.
  assert.deepEqual(longWaitCount(ev, { ...RANGE, now: null }).bySite['site-b'], { pastLimit: 5, spokenTo: 3 });
});
