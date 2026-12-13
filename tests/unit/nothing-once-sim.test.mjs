// SIM-1 stage 2 finding (docs/pilot/sim/sim-week-3.md, 12 Dec): the lead adds the second site's weekly
// file twice, and the two phones' long-wait limits differ. The combine said "Nothing was changed." twice
// in one message (once inside the clinic part, once at the end). It must be said once, at the end.
// Synthetic phones on clocks moved by hand; patient codes only; the own set-up's made-up default names.
process.env.TZ = 'UTC';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { ownDefaults, writeOwnSetup } from '../../web/app/core/own-setup.js';
import { weekFileFrom, addWeekFile } from '../../web/app/core/week-pool.js';

const DAY = '2026-11-10';
const T = (hhmm) => `${DAY}T${hhmm}:00.000Z`;
const lead = { type: 'human', role: 'outpatient-manager' };
const count = (s) => (String(s).match(/Nothing was changed\./g) || []).length;

async function phone(limit) {
  let t = Date.parse(T('07:00'));
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  const as = (role) => (name, input = {}) => runCommand(core, name, input, { type: 'human', role });
  await writeOwnSetup(core, ownDefaults(), { run: as('outpatient-manager') });
  if (limit != null) await as('outpatient-manager')('ospeli_clinics_wait_limit_set', { minutes: limit });
  const at = (hhmm) => { t = Date.parse(T(hhmm)); };
  const tap = async () => {
    at('07:30');
    const ses = (await as('clinic-receptionist')('ospeli_clinics_queue', {})).clinics.find((c) => c.service === 'general-medicine' && c.placeId === 'dept-own-1-consulting').sessionId;
    const { code } = await as('booking-clerk')('ospeli_codes_open', { kind: 'outpatient-referral', service: 'general-medicine', source: 'walk-in' });
    const id = (await as('booking-clerk')('ospeli_slots_book', { sessionId: ses, slotTime: '08:15', code, slotType: 'new', bookedFrom: 'referral' })).appointmentId;
    at('08:10'); await as('clinic-receptionist')('ospeli_slots_step', { appointmentId: id, step: 'arrived' });
    at('08:40'); await as('clinic-nurse')('ospeli_slots_step', { appointmentId: id, step: 'called' });
    at('12:00');
  };
  const save = async () => JSON.stringify((await weekFileFrom(core, lead)).file);
  return { core, tap, save };
}

test('SIM-1 finding: the same weekly file twice, limits differ: "Nothing was changed." once, at the end', async () => {
  const L = await phone(null); const D = await phone(30);
  await D.tap();
  const file = await D.save();
  const first = await addWeekFile(L.core, file, lead);
  assert.equal(first.ok, true, first.words);
  assert.equal(count(first.words), 0, first.words);
  const again = await addWeekFile(L.core, file, lead);
  assert.equal(again.ok, true, again.words);
  assert.equal(count(again.words), 1, again.words);
  assert.match(again.words, /Nothing was changed\.$/, again.words);
  assert.match(again.words, /the other phone checked in after 30 min when it saved this file\./, 'the limit line is still said');
});

test('SIM-1 finding: same limits, the same file twice still ends "Nothing was changed." once', async () => {
  const L = await phone(30); const D = await phone(30);
  await D.tap();
  const file = await D.save();
  await addWeekFile(L.core, file, lead);
  const again = await addWeekFile(L.core, file, lead);
  assert.equal(count(again.words), 1, again.words);
  assert.match(again.words, /Nothing was changed\.$/);
});
