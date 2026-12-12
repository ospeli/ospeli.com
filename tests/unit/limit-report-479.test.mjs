// ospeli/ospeli#479 points 2 and 3 (critic 12 Dec, major, pilot pack): one site, one long-wait limit.
// The lead checks in after 30 min; the desk's phone had the prompt Off. After the lead combines the
// desk's weekly file, the report must not say "waited past the limit; 0 were spoken to" about waits the
// desk took in while its prompt was Off (it was never shown the prompt), and the combine says in one
// line that the two phones differ. Synthetic phones on clocks moved by hand; patient codes only; the
// own setup's made-up default site names.
process.env.TZ = 'UTC';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { ownDefaults, writeOwnSetup } from '../../web/app/core/own-setup.js';
import { longWaitCount, longWaitWords } from '../../web/app/core/clinic-measures.js';
import { weekFileFrom, addWeekFile } from '../../web/app/core/week-pool.js';

const DAY = '2026-11-10';
const T = (hhmm) => `${DAY}T${hhmm}:00.000Z`;
const lead = { type: 'human', role: 'outpatient-manager' };
const RANGE = { from: `${DAY}T00:00:00.000Z`, to: '2026-11-11T00:00:00.000Z', now: T('12:00'), limitStart: null };

async function phone(limit) {
  let t = Date.parse(T('07:00'));
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  const as = (role) => (name, input = {}) => runCommand(core, name, input, { type: 'human', role });
  await writeOwnSetup(core, ownDefaults(), { run: as('outpatient-manager') });
  if (limit != null) await as('outpatient-manager')('ospeli_clinics_wait_limit_set', { minutes: limit });
  const at = (hhmm) => { t = Date.parse(T(hhmm)); };
  const session = async () => (await as('clinic-receptionist')('ospeli_clinics_queue', {})).clinics.find((c) => c.service === 'general-medicine' && c.placeId === 'dept-own-1-consulting').sessionId;
  // A patient booked for 08:15, arrived at 08:10, called in at 08:55: 45 minutes waiting.
  const longWait = async () => {
    at('07:30');
    const { code } = await as('booking-clerk')('ospeli_codes_open', { kind: 'outpatient-referral', service: 'general-medicine', source: 'walk-in' });
    const id = (await as('booking-clerk')('ospeli_slots_book', { sessionId: await session(), slotTime: '08:15', code, slotType: 'new', bookedFrom: 'referral' })).appointmentId;
    at('08:10'); await as('clinic-receptionist')('ospeli_slots_step', { appointmentId: id, step: 'arrived' });
    at('08:55'); await as('clinic-nurse')('ospeli_slots_step', { appointmentId: id, step: 'called' });
    at('12:00');
    return id;
  };
  const save = async () => JSON.stringify((await weekFileFrom(core, lead)).file);
  const entities = () => core.listEntities();
  return { core, as, at, longWait, save, entities };
}

test('#479 done_when 2 (unit): a combined file whose limit was Off adds no "waited past the limit; 0 were spoken to" for its taps', async () => {
  const L = await phone(30); const D = await phone(null);
  await D.longWait();
  const r = await addWeekFile(L.core, await D.save(), lead);
  assert.equal(r.ok, true, r.words);
  const c = longWaitCount(await L.core.events(), { ...RANGE, entities: await L.entities(), limitStart: null });
  assert.equal(c.off, false, 'the lead\'s own phone checks in after 30 min');
  assert.deepEqual(c.both, { pastLimit: 0, spokenTo: 0 }, 'the desk was never shown the prompt: its wait is not counted');
  assert.equal(c.offPart, true, 'said beside the count');
  const words = longWaitWords(c.both, c);
  assert.doesNotMatch(words, /[1-9]\d* waited past the limit; 0 were spoken to/);
  assert.match(words, /Off during some waits/);
});

test('#479: the same wait from a desk that checks in after 30 min is still counted after the combine', async () => {
  const L = await phone(30); const D = await phone(30);
  await D.longWait();
  assert.equal((await addWeekFile(L.core, await D.save(), lead)).ok, true);
  const c = longWaitCount(await L.core.events(), { ...RANGE, entities: await L.entities() });
  assert.deepEqual(c.both, { pastLimit: 1, spokenTo: 0 });
  assert.equal(c.offPart, false);
});

test('#479: only the tap\'s moment counts: a wait taken in after the desk switched its prompt on is counted, one taken in while Off is not', async () => {
  const L = await phone(30); const D = await phone(null);
  await D.longWait(); // Off at 08:10
  D.at('09:00'); await D.as('outpatient-manager')('ospeli_clinics_wait_limit_set', { minutes: 30 });
  // Only the tap's moment counts, not the limit at saving: switch on, then a later arrival is not marked.
  D.at('10:00'); const { code } = await D.as('booking-clerk')('ospeli_codes_open', { kind: 'outpatient-referral', service: 'general-medicine', source: 'walk-in' });
  const ses = (await D.as('clinic-receptionist')('ospeli_clinics_queue', {})).clinics.find((c) => c.service === 'general-medicine' && c.placeId === 'dept-own-1-consulting').sessionId;
  const late = (await D.as('booking-clerk')('ospeli_slots_book', { sessionId: ses, slotTime: '10:30', code, slotType: 'new', bookedFrom: 'referral' })).appointmentId;
  D.at('10:05'); await D.as('clinic-receptionist')('ospeli_slots_step', { appointmentId: late, step: 'arrived' });
  D.at('10:50'); await D.as('clinic-nurse')('ospeli_slots_step', { appointmentId: late, step: 'called' });
  const f2 = JSON.parse(await D.save());
  const a2 = f2.clinic.events.filter((e) => e.type === 'appointment.arrived');
  assert.equal(a2.filter((e) => e.data?.limitOff === true).length, 1, 'the 08:10 Arrived was made while Off');
  assert.equal(a2.filter((e) => !e.data?.limitOff).length, 1, 'the 10:05 Arrived was under 30 min');
  assert.equal((await addWeekFile(L.core, JSON.stringify(f2), lead)).ok, true);
  const c = longWaitCount(await L.core.events(), { ...RANGE, entities: await L.entities() });
  assert.equal(c.both.pastLimit, 1, 'only the wait taken in under a limit');
});

test('#479 point 2: the combine says in one line when the two phones\' limits differ, and changes no limit', async () => {
  const L = await phone(30); const D = await phone(null);
  await D.longWait();
  const before = (await L.core.events()).filter((e) => e.type === 'clinics.wait-limit-set').length;
  const r = await addWeekFile(L.core, await D.save(), lead);
  assert.match(r.words, /This phone checks in after 30 min; the other phone had it Off when it saved this file\./);
  assert.equal((await L.core.events()).filter((e) => e.type === 'clinics.wait-limit-set').length, before);
  // The other way round, and the same limit says nothing.
  const r2 = await addWeekFile(D.core, await L.save(), lead);
  assert.match(r2.words, /This phone has the long-wait check-in Off; the other phone checked in after 30 min/);
  const S = await phone(30);
  const r3 = await addWeekFile(S.core, await L.save(), lead);
  assert.doesNotMatch(r3.words, /This phone (checks in|has the long-wait)/);
});

test('#479: the desk\'s own file read back on the desk adds nothing (the mark does not change a tap\'s pooled id)', async () => {
  const D = await phone(null);
  await D.longWait();
  const taps = async () => (await D.core.events()).filter((e) => e.type.startsWith('appointment.')).length;
  const n = await taps();
  const r = await addWeekFile(D.core, await D.save(), lead);
  assert.equal(r.ok, true, r.words);
  assert.equal(await taps(), n, r.words);
});
