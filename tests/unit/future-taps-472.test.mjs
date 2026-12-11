// ospeli/ospeli#472 item 4: a clinic taps file (alone or inside a weekly file) from a phone whose clock
// ran fast was added whole with no remark, so taps dated after "now" on the combining phone went into the
// week unnoticed. Nothing is refused; the result says how many added taps are dated after now on this
// phone (more than 12 hours: a clock a day or more fast) and asks to check the other phone's clock. A
// file from a phone on the right clock says nothing more. Synthetic phones on clocks moved by hand; patient codes only; made-up site names.
process.env.TZ = 'UTC';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { ownDefaults, writeOwnSetup } from '../../web/app/core/own-setup.js';
import { clinicFileFrom, addClinicFile } from '../../web/app/core/clinic-pool.js';
import { weekFileFrom, addWeekFile } from '../../web/app/core/week-pool.js';

const LEAD = { type: 'human', role: 'outpatient-manager' };
async function phone(iso) {
  let t = Date.parse(iso);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  const as = (role) => (name, input) => runCommand(core, name, input, { type: 'human', role });
  await writeOwnSetup(core, ownDefaults(), { run: as('outpatient-manager') });
  const at = (x) => { t = Date.parse(x); };
  const arrive = async (n, day, hh) => {
    const ses = (await as('clinic-receptionist')('ospeli_clinics_queue', {})).clinics.find((c) => c.service === 'general-medicine' && c.placeId === 'dept-own-1-consulting').sessionId;
    for (let i = 0; i < n; i++) {
      const { code } = await as('booking-clerk')('ospeli_codes_open', { kind: 'outpatient-referral', service: 'general-medicine', source: 'walk-in', ...(i ? { again: true } : {}) });
      const { appointmentId } = await as('booking-clerk')('ospeli_slots_book', { sessionId: ses, slotTime: `08:${String(i * 15).padStart(2, '0')}`, code, slotType: 'new', bookedFrom: 'referral' });
      at(`${day}T${hh}:${String(10 + i).padStart(2, '0')}:00.000Z`);
      await as('clinic-receptionist')('ospeli_slots_step', { appointmentId, step: 'arrived' });
    }
  };
  return { core, at, arrive };
}

const FUTURE = /(\d+) taps? in this file (?:is|are) dated more than 12 hours after now on this phone\. Check the clock on the phone that saved it\./;

test('#472 item 4: a clinic taps file from a phone two days fast is added, and the result says how many taps are dated after now', async () => {
  const fast = await phone('2026-11-12T07:00:00.000Z'); // its clock reads Thursday
  await fast.arrive(3, '2026-11-12', '08');
  const text = JSON.stringify((await clinicFileFrom(fast.core, LEAD)).file);
  const lead = await phone('2026-11-10T07:00:00.000Z'); // the real day: Tuesday
  lead.at('2026-11-10T17:00:00.000Z');
  const r = await addClinicFile(lead.core, text, LEAD);
  assert.equal(r.ok, true, r.words);
  assert.ok(r.added >= 3, r.words);
  const m = FUTURE.exec(r.words);
  assert.ok(m, `says the taps are dated after now: ${r.words}`);
  assert.ok(Number(m[1]) >= 3, r.words);
});

test('#472 item 4: inside a weekly file the line reaches the weekly result too', async () => {
  const fast = await phone('2026-11-12T07:00:00.000Z');
  await fast.arrive(1, '2026-11-12', '08');
  const text = JSON.stringify((await weekFileFrom(fast.core, LEAD)).file);
  const lead = await phone('2026-11-10T07:00:00.000Z');
  lead.at('2026-11-10T17:00:00.000Z');
  const r = await addWeekFile(lead.core, text, LEAD);
  assert.equal(r.ok, true, r.words);
  assert.match(r.words, FUTURE);
});

test('#472 item 4: a file from a phone on the right clock says nothing about the clock', async () => {
  const same = await phone('2026-11-10T07:00:00.000Z');
  await same.arrive(2, '2026-11-10', '08');
  const text = JSON.stringify((await clinicFileFrom(same.core, LEAD)).file);
  const lead = await phone('2026-11-10T07:00:00.000Z');
  lead.at('2026-11-10T17:00:00.000Z');
  const r = await addClinicFile(lead.core, text, LEAD);
  assert.equal(r.ok, true, r.words);
  assert.doesNotMatch(r.words, /dated after now|Check the clock/);
});
