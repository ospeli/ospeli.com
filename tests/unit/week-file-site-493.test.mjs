// ospeli/ospeli#493 (SIM-1 layer 2 week 3): one front desk covered both sites' desk phones. Each
// phone's Save weekly file gave ospeli-week-<date>-clinic-receptionist.json, so on one USB stick the
// Second site's file overwrote the Main site's. done_when: two phones set up the same way, one the Main
// site front desk and one the Second site front desk, each save a weekly file on the same day; the two
// file names differ and each names its own site. Synthetic phones, patient codes only, the own set-up's
// made-up site names.
process.env.TZ = 'UTC';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { ownDefaults, writeOwnSetup } from '../../web/app/core/own-setup.js';
import { weekFileFrom, weekFileName, addWeekFile } from '../../web/app/core/week-pool.js';

const DAY = '2027-01-18'; // a Monday
const T = (hhmm) => `${DAY}T${hhmm}:00.000Z`;
const desk = { type: 'human', role: 'clinic-receptionist' };
const lead = { type: 'human', role: 'outpatient-manager' };

// A phone set up from the own set-up defaults (Main site and Second site), on its own clock.
async function phone() {
  let t = Date.parse(T('07:30'));
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  const as = (role) => (name, input = {}) => runCommand(core, name, input, { type: 'human', role });
  await writeOwnSetup(core, ownDefaults(), { run: as('outpatient-manager') });
  // One patient booked at this site's general medicine clinic, then Arrived at the desk.
  const arrive = async (siteNo) => {
    const queue = await as('clinic-receptionist')('ospeli_clinics_queue', {});
    const sessionId = queue.clinics.find((c) => c.service === 'general-medicine' && c.placeId === `dept-own-${siteNo}-consulting`).sessionId;
    const { code } = await as('booking-clerk')('ospeli_codes_open', { kind: 'outpatient-referral', service: 'general-medicine', source: 'walk-in' });
    const { appointmentId } = await as('booking-clerk')('ospeli_slots_book', { sessionId, slotTime: '08:15', code, slotType: 'new', bookedFrom: 'referral' });
    t = Date.parse(T('08:10'));
    await as('clinic-receptionist')('ospeli_slots_step', { appointmentId, step: 'arrived' });
  };
  const save = async (actor) => {
    t = Date.parse(T('16:05'));
    const res = await weekFileFrom(core, actor);
    return { res, name: weekFileName({ exportedAt: res.file.exportedAt, role: actor.role, sites: res.sites }) };
  };
  return { core, arrive, save };
}

test('done_when (#493): the Main site and Second site desk phones save weekly files of different names, each naming its site', async () => {
  const main = await phone(); const second = await phone();
  await main.arrive(1); await second.arrive(2);
  const a = await main.save(desk); const b = await second.save(desk);
  assert.equal(a.name, 'ospeli-week-2027-01-18-main-site-clinic-receptionist.json');
  assert.equal(b.name, 'ospeli-week-2027-01-18-second-site-clinic-receptionist.json');
  assert.notEqual(a.name, b.name);
});

test('#493: the lead\'s phone after adding both desk files has no own taps, so its name carries no site and differs from both', async () => {
  const main = await phone(); const second = await phone(); const L = await phone();
  await main.arrive(1); await second.arrive(2);
  for (const p of [main, second]) {
    const r = await addWeekFile(L.core, JSON.stringify((await p.save(desk)).res.file), lead);
    assert.equal(r.ok, true, r.words);
  }
  const l = await L.save(lead);
  assert.deepEqual(l.res.sites, [], 'taps added from other phones are not this phone\'s own');
  assert.equal(l.name, 'ospeli-week-2027-01-18-outpatient-manager.json');
});

test('#493: a phone with its own taps from both sites, or none, keeps the #481 name (day and role only)', async () => {
  const both = await phone();
  await both.arrive(1); await both.arrive(2);
  assert.equal((await both.save(desk)).name, 'ospeli-week-2027-01-18-clinic-receptionist.json');
  const none = await phone();
  assert.equal((await none.save(desk)).name, 'ospeli-week-2027-01-18-clinic-receptionist.json');
});

test('#493: a site name is written with letters, digits and hyphens only', () => {
  assert.equal(weekFileName({ exportedAt: `${DAY}T16:05:00.000Z`, role: 'clinic-receptionist', sites: ['  St. Example’s  Annex #2 '] }),
    'ospeli-week-2027-01-18-st-example-s-annex-2-clinic-receptionist.json');
  assert.equal(weekFileName({ exportedAt: `${DAY}T16:05:00.000Z`, role: null, sites: [] }), 'ospeli-week-2027-01-18-phone.json');
});

test('#500 item 1: the day in the name is the site\'s day, not UTC\'s', () => {
  const at = '2027-01-16T00:30:00.000Z'; // Friday 15 Jan, 20:30 at a site four hours behind UTC
  assert.equal(weekFileName({ exportedAt: at, role: 'clinic-receptionist', sites: ['Main site'], offsetMinutes: -240 }), 'ospeli-week-2027-01-15-main-site-clinic-receptionist.json');
  assert.equal(weekFileName({ exportedAt: at, role: 'clinic-receptionist', sites: ['Main site'] }), 'ospeli-week-2027-01-16-main-site-clinic-receptionist.json', 'no offset: as before');
  assert.equal(weekFileName({ exportedAt: '2027-01-17T22:00:00.000Z', role: 'site-lead', sites: [], offsetMinutes: 600 }), 'ospeli-week-2027-01-18-site-lead.json', 'ten hours ahead: Monday 08:00');
  assert.equal(weekFileName({ exportedAt: 'nonsense', role: null }), 'ospeli-week-nonsense-phone.json');
});
