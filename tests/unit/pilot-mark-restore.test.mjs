// pilot-1 restore drill (panel gate, 15 and 16 Dec 2026; docs/decisions/2026-12-16-panel-pilot1-gate-calls.md):
// the pilot build (core/own-setup.js OWN_PILOT true, on the pilot-1 tag only) marks a phone's own set-up
// `pilot: true`. That set-up goes into every backup and clinic taps file in the own mark
// (core/own-backup.js), and the import gate refused the whole file: "The own set-up mark in this file is
// not one Ospeli writes". So no pilot phone could take back its own backup, and no lead could add a
// pilot phone's file. The mark now accepts `pilot: true` (and nothing else under that name); the rest
// of the gate is unchanged. Made-up site names, patient codes only, clocks moved by hand. Synthetic data only.
process.env.TZ = 'UTC';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { ownDefaults, writeOwnSetup, OWN_SITE_KEY, OWN_PILOT } from '../../web/app/core/own-setup.js';
import { sitePilot } from '../../web/app/core/example-site.js';

const DAY = '2026-11-10'; // a Tuesday
const T = (hhmm) => `${DAY}T${hhmm}:00.000Z`;

// A phone on its own clock; `own` sets it up with the site's own set-up (made-up names).
async function phone({ own = true, sites } = {}) {
  let t = Date.parse(T('07:00'));
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t += 1000) });
  const as = (role) => (name, input) => runCommand(core, name, input, { type: 'human', role });
  if (own) await writeOwnSetup(core, { ...ownDefaults(), ...(sites ? { sites } : {}) }, { run: as('outpatient-manager') });
  const at = (hhmm) => { t = Date.parse(T(hhmm)); };
  return { core, as, at };
}
// Book 3 patients (codes only) into today's general medicine clinic at the first site and tap Arrived for each.
async function threeArrived(p) {
  const ses = (await p.as('clinic-receptionist')('ospeli_clinics_queue', {})).clinics.find((c) => c.service === 'general-medicine' && c.placeId === 'dept-own-1-consulting').sessionId;
  const out = [];
  for (let i = 0; i < 3; i++) {
    const { code } = await p.as('booking-clerk')('ospeli_codes_open', { kind: 'outpatient-referral', service: 'general-medicine', source: 'walk-in', ...(i ? { again: true } : {}) });
    const { appointmentId } = await p.as('booking-clerk')('ospeli_slots_book', { sessionId: ses, slotTime: `08:${String(i * 15).padStart(2, '0')}`, code, slotType: 'new', bookedFrom: 'referral' });
    out.push(appointmentId);
  }
  p.at('08:05');
  for (const id of out) await p.as('clinic-receptionist')('ospeli_slots_step', { appointmentId: id, step: 'arrived' });
  return out;
}
// The export as a person makes it on the Data page: the export entry first, then the file.
async function backup(core) {
  await core.recordExport('outpatient-manager');
  return JSON.parse(JSON.stringify(await core.exportData()));
}
const arrivals = async (core) => (await core.events({ type: 'appointment.arrived' })).map((e) => e.subject).sort();
const clinicsOf = async (core) => (await core.listEntities('department')).filter((d) => d.clinicServices).map((d) => [d.id, d.serviceNames]);
const snapshot = async (core) => JSON.stringify([await core.listEntities(), await core.events(), await core.auditLog(), await core.getMeta('own-site'), await core.getMeta('synthetic')]);

// A pilot phone: the own set-up as the pilot-1 build writes it (pilot: true in its meta).
async function pilotPhone() {
  const p = await phone();
  const own = await p.core.getMeta(OWN_SITE_KEY);
  if (own.pilot !== true) await p.core.setMeta(OWN_SITE_KEY, { ...own, pilot: true });
  return p;
}

test('pilot-1 restore drill: a pilot phone backs up, is reset and takes its own backup back; still the pilot after', async () => {
  const p = await pilotPhone();
  const ids = await threeArrived(p);
  const file = await backup(p.core);
  assert.equal(file.ownSetup.setup.pilot, true, 'the backup carries the pilot mark');
  await p.core.reset('outpatient-manager');
  assert.deepEqual(await p.core.validateImport(file), [], 'the gate takes the pilot phone\'s own backup');
  await p.core.importData(file, 'outpatient-manager');
  assert.deepEqual(await arrivals(p.core), [...ids].sort(), 'the 3 arrivals are back');
  assert.equal((await p.core.getMeta(OWN_SITE_KEY)).pilot, true, 'still the pilot set-up');
  assert.equal(await sitePilot(p.core), true, 'the phone still offers the pilot pages and roles only');
});

test('pilot-1: a new phone takes a pilot phone\'s backup (the lost phone), and a second pilot phone set up the same way takes it too', async () => {
  const p = await pilotPhone();
  await threeArrived(p);
  const file = await backup(p.core);
  const fresh = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(T('12:00')) });
  assert.deepEqual(await fresh.validateImport(file), [], 'an empty phone');
  const twin = await pilotPhone();
  assert.deepEqual(await twin.core.validateImport(file), [], 'a phone set up the same way');
});

test('the pilot mark takes true only: any other value under that name is refused and nothing changes', async () => {
  const p = await pilotPhone();
  await threeArrived(p);
  const file = await backup(p.core);
  await p.core.reset('outpatient-manager');
  for (const bad of [false, 'yes', 1, null, {}]) {
    const f = structuredClone(file);
    f.ownSetup.setup.pilot = bad;
    const errs = await p.core.validateImport(f);
    assert.ok(errs.some((e) => /own set-up mark in this file is not one Ospeli writes/.test(e)), `pilot: ${JSON.stringify(bad)} refused`);
  }
  const extra = structuredClone(file);
  extra.ownSetup.setup.pilotX = true;
  assert.ok((await p.core.validateImport(extra)).length, 'an unknown key is still refused');
});

test('a full-build phone\'s backup (no pilot mark) is taken back as before', { skip: OWN_PILOT && 'the pilot build marks every own set-up' }, async () => {
  const p = await phone();
  const file = await backup(p.core);
  assert.equal(Object.hasOwn(file.ownSetup.setup, 'pilot'), false);
  await p.core.reset('outpatient-manager');
  assert.deepEqual(await p.core.validateImport(file), []);
});
