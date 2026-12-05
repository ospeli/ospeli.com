// Pilot pack (MODULE-PLAN "First pilots: polyclinics and group practices"): the fictional
// "Example Polyclinic" is a second example site beside Example General Hospital. Two sites under
// one owner; outpatient work only: several specialties sharing consulting rooms, a front desk and a
// waiting area per site, an on-site pharmacy with stock, an ultrasound room with its machine,
// a physiotherapy room. Every module's seed runs on it; nothing on it needs a ward or a bed.
// Synthetic data only. Seeded, no clock.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateHospital, loadSyntheticHospital, HOSPITAL_NAME, POLYCLINIC_NAME, EXAMPLES } from '../../web/app/core/generator.js';
import { validateEntity, validateEvent, ROLES } from '../../web/app/core/model.js';
import { MODULE_PACKS } from '../../web/app/core/modules.js';
import { NOT_AT_EXAMPLE, moduleById } from '../../web/app/modules/registry.js';
import { stockCatalogue, deriveStock } from '../../web/app/core/stock.js';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';

const END = '2026-11-10T14:00:00.000Z'; // a Tuesday, 10:00 at the example site
const g = generateHospital({ end: END, example: 'polyclinic' });
const of = (type) => g.entities.filter((e) => e.type === type);

test('the two examples are listed by name; Example General Hospital stays the default', () => {
  assert.equal(POLYCLINIC_NAME, 'Example Polyclinic');
  assert.deepEqual(Object.keys(EXAMPLES), ['hospital', 'polyclinic']);
  assert.equal(EXAMPLES.hospital.name, HOSPITAL_NAME);
  assert.equal(EXAMPLES.polyclinic.name, POLYCLINIC_NAME);
  const def = generateHospital({ end: END });
  assert.equal(def.meta.hospital, HOSPITAL_NAME);
  assert.deepEqual(generateHospital({ end: END, example: 'hospital' }), def, 'naming the hospital gives exactly the default');
  assert.throws(() => generateHospital({ end: END, example: 'castle' }), /unknown example/);
});

test('Example Polyclinic: two sites under one owner, each with a front desk, a waiting area and consulting rooms', () => {
  const sites = of('site');
  assert.equal(sites.length, 2);
  assert.ok(sites.every((s) => s.hospital === POLYCLINIC_NAME && Number.isFinite(s.utcOffsetMinutes)), 'both sites belong to the one owner');
  assert.equal(g.meta.hospital, POLYCLINIC_NAME);
  assert.equal(g.meta.example, 'polyclinic');
  const siteOf = (id) => { let e = g.entities.find((x) => x.id === id); while (e && e.type !== 'site') e = g.entities.find((x) => x.id === e.parentId); return e?.id; };
  for (const s of sites) {
    const depts = of('department').filter((d) => siteOf(d.id) === s.id);
    for (const kind of ['front-desk', 'waiting-area', 'consulting-rooms']) assert.equal(depts.filter((d) => d.kind === kind).length, 1, `${s.name}: one ${kind}`);
    const rooms = depts.find((d) => d.kind === 'consulting-rooms');
    assert.ok(rooms.rooms >= 2, `${s.name}: consulting rooms shared`);
    assert.ok(rooms.clinicServices.length >= 2, `${s.name}: several specialties share the rooms`);
  }
  const ultrasound = of('department').filter((d) => d.kind === 'ultrasound');
  assert.equal(ultrasound.length, 1, 'one ultrasound room');
  assert.equal(of('asset').filter((a) => a.kind === 'ultrasound' && a.parentId === ultrasound[0].id).length, 1, 'its own machine');
  assert.equal(of('department').filter((d) => d.kind === 'physiotherapy').length, 1, 'one physiotherapy room');
  const stores = of('store');
  assert.equal(stores.length, 1);
  assert.equal(stores[0].kind, 'pharmacy', 'the on-site pharmacy holds the stock');
  assert.equal(of('ward').length, 0, 'no wards');
  assert.equal(of('bed').length, 0, 'no beds');
  assert.equal(of('asset').filter((a) => a.kind === 'vehicle' || a.kind === 'generator').length, 0, 'no vehicles and no standby generator');
  assert.equal(of('role').length, ROLES.length);
  for (const e of g.entities) assert.deepEqual(validateEntity(e), [], e.id);
  for (const e of g.entities) assert.doesNotMatch(JSON.stringify(e), /General Hospital/, 'nothing of the hospital is left in it');
});

test('every module seed runs on it: events valid, sorted, within the window; clinics run at both sites; stock with no problem', () => {
  assert.ok(g.events.length > 1000);
  let prev = '';
  for (const ev of g.events) {
    assert.deepEqual(validateEvent(ev), [], ev.type);
    assert.ok(ev.at >= prev && ev.at <= END);
    prev = ev.at;
  }
  const types = new Set(g.events.map((e) => e.type));
  for (const t of ['patient.admitted', 'bed.allocated', 'ae.arrived', 'pharmacy.request-raised', 'transfers.vehicle-checked']) assert.ok(!types.has(t), `no ${t} at a polyclinic`);
  // Clinics: sessions planned at both sites' consulting rooms, patients arrived, called and finished.
  const places = new Set(g.events.filter((e) => e.type === 'session.planned').map((e) => e.data.placeId));
  assert.deepEqual([...places].sort(), of('department').filter((d) => d.kind === 'consulting-rooms').map((d) => d.id).sort());
  for (const t of ['appointment.arrived', 'appointment.called', 'appointment.finished', 'code.opened']) assert.ok(types.has(t), t);
  const ids = g.events.filter((e) => e.type === 'session.planned').map((e) => e.subject);
  assert.equal(new Set(ids).size, ids.length, 'no session id is used twice across the two sites');
  const codes = g.events.filter((e) => e.type === 'code.opened').map((e) => e.subject);
  assert.equal(new Set(codes).size, codes.length, 'no patient code is used twice');
  // Feedback and equipment faults land on the polyclinic's own places.
  const known = new Set(g.entities.map((e) => e.id));
  for (const e of g.events.filter((x) => x.type === 'feedback.logged' && x.data?.serviceId)) assert.ok(known.has(e.data.serviceId), e.data.serviceId);
  const faults = g.events.filter((e) => e.type === 'asset.fault-reported');
  assert.ok(faults.length > 10 && faults.every((e) => known.has(e.subject)));
  // Stock: the pharmacy supplies the rooms; every movement fits, with every module's catalogue.
  const stock = g.events.filter((e) => e.type.startsWith('stock.')).map((e, i) => ({ ...e, seq: i + 1 }));
  assert.ok(stock.length > 50, 'the pharmacy holds stock');
  const everyone = stockCatalogue(MODULE_PACKS, ROLES.map((r) => r.id));
  assert.equal(deriveStock(stock, { items: everyone.items, categories: everyone.categories }).problems, 0);
  assert.ok(stock.every((e) => known.has(e.subject) || /^(req|so|trf)-/.test(e.subject)));
});

test('deterministic: the same seed and end give the same polyclinic; another seed other events', () => {
  assert.deepEqual(generateHospital({ end: END, example: 'polyclinic' }), g);
  const other = generateHospital({ end: END, example: 'polyclinic', seed: 7 });
  assert.deepEqual(other.entities, g.entities);
  assert.notDeepEqual(other.events, g.events);
});

test('loading it stores the polyclinic and says which example it is', async () => {
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(END) });
  const res = await loadSyntheticHospital(core, { end: END, example: 'polyclinic' });
  assert.equal(res.meta.hospital, POLYCLINIC_NAME);
  assert.equal((await core.listEntities('site')).length, 2);
  assert.equal((await core.getMeta('generator')).example, 'polyclinic');
  assert.equal(await core.getMeta('synthetic'), true);
});

// Merge with main of 4 Dec (ospeli/ospeli#271): Maternity and Critical care arrived on main after the
// polyclinic was built. A module whose seed writes its own history for the hospital but none for the
// polyclinic has nothing to show there, so its page must say why (registry.js NOT_AT_EXAMPLE) instead
// of an empty board that reads as a hospital's. The one exception is a page that is still useful empty
// at the polyclinic: Cleaning and transport, where its front desk asks for a room clean.
test('every module with no history at the polyclinic says on its page that the polyclinic does not use it', () => {
  const USED_EMPTY = ['support'];
  const hospital = generateHospital({ end: END, days: 7 });
  const own = (gen, p) => gen.events.filter((e) => e.type.startsWith(p.EVENT_PREFIX)).length;
  const missing = MODULE_PACKS.filter((p) => own(hospital, p) > 0 && own(g, p) === 0 && !USED_EMPTY.includes(p.id) && !NOT_AT_EXAMPLE.polyclinic[p.id]).map((p) => p.id);
  assert.deepEqual(missing, [], 'pages that would show an empty hospital board on Example Polyclinic');
  for (const [id, why] of Object.entries(NOT_AT_EXAMPLE.polyclinic)) {
    assert.ok(moduleById(id), `${id} is a page`);
    assert.match(why, /^It(s)? /, `${id}: a plain sentence about the polyclinic`);
  }
});

// Critic of 4 Dec (ospeli/ospeli#271, problem 1): two sites run the same clinic at the same time, so a
// clinic chip and a guide card must name the site, or "General medicine 08:30" reads twice and
// an empty-slot card cannot be told from its twin. A record with one site names none.
test('Example Polyclinic: each clinic names its site, and each empty-slot guide card names the site of its session', async () => {
  const { runCommand } = await import('../../web/app/core/commands.js');
  const at = '2026-11-10T15:00:00.000Z';
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(at) });
  await loadSyntheticHospital(core, { end: at, example: 'polyclinic' });
  const q = await runCommand(core, 'ospeli_clinics_queue', {}, { type: 'human', role: 'clinic-receptionist' });
  const gm = q.clinics.filter((c) => c.service === q.clinics.find((x) => x.sessionId === 'ses-50930').service && c.start === '08:30');
  assert.deepEqual(gm.map((c) => c.siteName).sort(), ['Central site', 'Riverside site']);
  const s = await runCommand(core, 'ospeli_clinics_day_summary', { date: '2026-11-11' }, { type: 'human', role: 'outpatient-manager' });
  const empty = s.guide.suggestions.filter((x) => x.rule === 'empty-soon');
  assert.ok(empty.length >= 2);
  for (const x of empty) assert.match(x.text, / at (Central|Riverside) site on /, x.text);
  assert.equal(new Set(empty.map((x) => x.text)).size, empty.length, 'no two guide cards read the same');

  const h = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(at) });
  await loadSyntheticHospital(h, { end: at });
  const hq = await runCommand(h, 'ospeli_clinics_queue', {}, { type: 'human', role: 'clinic-receptionist' });
  const sites = (await h.listEntities('site')).map((x) => x.name);
  for (const c of hq.clinics) assert.ok(sites.length < 2 ? c.siteName === null : sites.includes(c.siteName), `${c.name}: names one of the hospital's own sites`);
});

// Critic review of #271, problem 2: on a clinic visit's Result the two visit words name figures, not
// only a glossary. A walk that starts at Arrived, has a step where the clinician sees the patient and
// ends at Left gives "Wait to be seen" (arrived to the start of that step) and "Door to door"
// (arrived to leaving). Any other walk gives nothing, and the Result shows what it showed before.
test('visit times from one walk: wait to be seen and door to door, only on an arrived-seen-left visit', async () => {
  const { visitTimes } = await import('../../web/app/core/visit-words.js');
  const visit = [
    { name: 'Arrived', waitSec: 0, workSec: 0 },
    { name: 'Checked in at front desk', waitSec: 120, workSec: 180 },
    { name: 'Waited in waiting area', waitSec: 60, workSec: 600 },
    { name: 'Seen by clinician', waitSec: 300, workSec: 600 },
    { name: 'Left', waitSec: 360, workSec: 0 },
    { name: 'Pharmacy collection', waitSec: 900, workSec: 120, afterVisit: true },
  ];
  // 120 + 180 + 60 + 600 + 300 = 1260 s to the clinician; + 600 + 360 = 2220 s to leaving.
  assert.equal(typeof visitTimes, 'function', 'core/visit-words.js exports visitTimes');
  assert.deepEqual(visitTimes(visit), { waitToBeSeenSec: 1260, doorToDoorSec: 2220 });
  assert.equal(visitTimes(visit.slice(1)), null, 'not started at Arrived');
  assert.equal(visitTimes(visit.slice(0, 4)), null, 'not ended at Left');
  assert.equal(visitTimes([visit[0], visit[1], visit[4]]), null, 'no step where the clinician sees the patient');
  assert.equal(visitTimes([]), null);
});

// Critic review of #271, problem 3: the polyclinic's own page list leaves out community care, which
// it does not use (no home-visit rounds), as it does wards and beds.
test('Example Polyclinic: community care says the polyclinic does not use it', () => {
  assert.match(NOT_AT_EXAMPLE.polyclinic.community || '', /home-visit rounds/);
  assert.ok(NOT_AT_EXAMPLE.polyclinic.beds, 'beds is a page it does not use');
});
