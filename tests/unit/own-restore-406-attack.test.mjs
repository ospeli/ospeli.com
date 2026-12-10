// ospeli/ospeli#406, independent review: try to get past the import gate with a site's own backup.
// Each case asserts the file is refused AND nothing on the phone changed (entities, events, audit,
// meta 'synthetic' and 'own-site'). Where a crafted file's places change, the mark's key is worked out
// again from the file (siteKey), so a refusal is never only "the key does not match".
// Made-up site names, patient codes only, phone-like numbers in the 555 0100 style. Synthetic data only.
process.env.TZ = 'UTC';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core, PRACTICE_REFUSED } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { ownDefaults, writeOwnSetup } from '../../web/app/core/own-setup.js';
import { loadHospital } from './hospital-clock.mjs';
import { verifyChain } from '../../web/app/core/audit.js';
import { OWN_ON_EXAMPLE, siteKey } from '../../web/app/core/own-backup.js';

const NOT_SYNTHETIC = 'This build accepts synthetic data only, and this file is not marked synthetic.';
const DAY = '2026-11-10'; // a Tuesday
const T = (hhmm) => `${DAY}T${hhmm}:00.000Z`;

async function phone({ own = true, sites, example = false } = {}) {
  let t = Date.parse(T('07:00'));
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t += 1000) });
  const as = (role) => (name, input) => runCommand(core, name, input, { type: 'human', role });
  if (own) await writeOwnSetup(core, { ...ownDefaults(), ...(sites ? { sites } : {}) }, { run: as('outpatient-manager') });
  if (example) await loadHospital(core, { end: T('07:00'), example: 'polyclinic', days: 2 });
  const at = (hhmm) => { t = Date.parse(T(hhmm)); };
  return { core, as, at };
}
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
async function backup(core) {
  await core.recordExport('outpatient-manager');
  return JSON.parse(JSON.stringify(await core.exportData()));
}
const snapshot = async (core) => JSON.stringify([await core.listEntities(), await core.events(), await core.auditLog(), await core.getMeta('own-site'), await core.getMeta('synthetic')]);
const arrivals = async (core) => (await core.events({ type: 'appointment.arrived' })).map((e) => e.subject).sort();
// The mark's key worked out again from the file's own (edited) places, as an attacker would.
const rekey = async (f) => { if (f.ownSetup && typeof f.ownSetup === 'object') f.ownSetup.key = await siteKey(f.entities); return f; };

// One own backup and the phones to try it on, made once.
const src = await phone();
await threeArrived(src);
const FILE = await backup(src.core);
const exSrc = await phone({ own: false, example: true });
const EXFILE = await backup(exSrc.core);
const targets = async () => ({
  empty: await phone({ own: false }),
  same: await phone(),
  other: await phone({ sites: ['Hilltop', 'Lakeside'] }),
  example: await phone({ own: false, example: true }),
});
// Refused on every kind of phone, with and without the example choice, by validateImport and by
// importData alike, and nothing changed. `why` matches the first refusal.
async function refusedEverywhere(f, why, label) {
  const ps = await targets();
  for (const [name, p] of Object.entries(ps)) {
    const before = await snapshot(p.core);
    for (const replaceExample of [false, true]) {
      const errs = await p.core.validateImport(structuredClone(f), { replaceExample });
      assert.ok(errs.length >= 1, `${label}: ${name}, replaceExample ${replaceExample}: refused`);
      if (why) assert.match(errs[0], why, `${label}: ${name}: why`);
      await assert.rejects(p.core.importData(structuredClone(f), 'outpatient-manager', { replaceExample }), /import refused/, `${label}: ${name}: importData refused`);
    }
    assert.equal(await snapshot(p.core), before, `${label}: ${name}: nothing was changed`);
  }
}

test('sanity: the unedited own backup is taken by the empty and same phones, and the example only by choice', async () => {
  const ps = await targets();
  assert.deepEqual(await ps.empty.core.validateImport(structuredClone(FILE)), []);
  assert.deepEqual(await ps.same.core.validateImport(structuredClone(FILE)), []);
  assert.deepEqual(await ps.example.core.validateImport(structuredClone(FILE)), [OWN_ON_EXAMPLE]);
  assert.match((await ps.other.core.validateImport(structuredClone(FILE), { replaceExample: true }))[0], /set up differently/);
});

test('a: synthetic true with a valid own mark, and the mark with synthetic missing, are refused everywhere', async () => {
  await refusedEverywhere({ ...FILE, synthetic: true }, /own set-up mark/, 'synthetic true + mark');
  const { synthetic: _s, ...noFlag } = FILE;
  await refusedEverywhere(noFlag, /own set-up mark/, 'no synthetic flag + mark');
  // A synthetic example's export with a mark worked out for its own places.
  const ex = structuredClone(EXFILE);
  ex.ownSetup = { key: await siteKey(ex.entities), setup: FILE.ownSetup.setup };
  await refusedEverywhere(ex, /own set-up mark/, 'example export + rekeyed mark');
  await refusedEverywhere({ ...ex, synthetic: false }, /own set-up mark/, 'example export, synthetic false + rekeyed mark');
});

test('b: an own file with a valid mark and one extra non-place entity carrying a person field or a phone-like note is refused', async () => {
  const withRecord = structuredClone(FILE);
  withRecord.entities.push({ id: 'rec-1', type: 'visit-card', name: 'Card', patientName: 'Placeholder' });
  await rekey(withRecord); // not a place, so the key is unchanged anyway
  assert.equal(withRecord.ownSetup.key, FILE.ownSetup.key, 'an entity outside the places leaves the key as it was');
  await refusedEverywhere(withRecord, /fields that look like personal details/, 'extra entity, person field');
  const withNote = structuredClone(FILE);
  withNote.entities.push({ id: 'role-extra', type: 'role', name: 'Desk helper', roleId: 'clinic-receptionist', note: 'ring 555 0100 0199' });
  await refusedEverywhere(withNote, /text that looks like personal details/, 'extra entity, phone note');
  // A known non-place type with clean text is not a person; it is refused for being a second role id or passes the other checks,
  // but it must never carry the mark onto a phone set up differently.
  const clean = structuredClone(FILE);
  clean.entities.push({ id: 'rec-2', type: 'visit-card', name: 'Card' });
  const p = await phone({ sites: ['Hilltop', 'Lakeside'] });
  const before = await snapshot(p.core);
  assert.ok((await p.core.validateImport(clean, { replaceExample: true })).length >= 1);
  assert.equal(await snapshot(p.core), before);
});

test('c: serviceNames: a person key inside it on a department, and serviceNames on a non-department, are refused in a synthetic file and in an own file', async () => {
  // Own file.
  const inside = structuredClone(FILE);
  inside.entities.find((e) => e.id === 'dept-own-1-consulting').serviceNames = { patientName: 'x' };
  await rekey(inside);
  await refusedEverywhere(inside, /fields that look like personal details \(entities\[\d+\]\.serviceNames\.patientName\)/, 'own: dept serviceNames.patientName');
  const nestedDeeper = structuredClone(FILE);
  nestedDeeper.entities.find((e) => e.id === 'dept-own-1-consulting').serviceNames = { eye: { contactPhone: 'x' } };
  await rekey(nestedDeeper);
  await refusedEverywhere(nestedDeeper, /fields that look like personal details/, 'own: dept serviceNames nested deeper');
  for (const id of ['site-own-1', 'bld-own-1', 'role-clinic-receptionist']) {
    const f = structuredClone(FILE);
    const e = f.entities.find((x) => x.id === id) || f.entities.find((x) => x.type === 'role');
    e.serviceNames = { eye: 'Eye clinic' };
    await rekey(f);
    await refusedEverywhere(f, /fields that look like personal details \(entities\[\d+\]\.serviceNames\)/, `own: serviceNames on ${e.type}`);
  }
  // Synthetic file.
  const ex = structuredClone(EXFILE);
  const dept = ex.entities.find((e) => e.type === 'department');
  dept.serviceNames = { patientName: 'x' };
  await refusedEverywhere(ex, /fields that look like personal details \(entities\[\d+\]\.serviceNames\.patientName\)/, 'synthetic: dept serviceNames.patientName');
  for (const type of ['site', 'building', 'role']) {
    const f = structuredClone(EXFILE);
    const e = f.entities.find((x) => x.type === type);
    if (!e) continue;
    e.serviceNames = { eye: 'Eye clinic' };
    await refusedEverywhere(f, /fields that look like personal details \(entities\[\d+\]\.serviceNames\)/, `synthetic: serviceNames on ${type}`);
  }
  // A type that only claims to be a department through a non-string or odd-case type is not one.
  const odd = structuredClone(EXFILE);
  const s = odd.entities.find((x) => x.type === 'site');
  s.type = 'Department'; s.serviceNames = { eye: 'Eye clinic' };
  await refusedEverywhere(odd, /fields that look like personal details/, 'synthetic: type Department (case)');
});

test('d: a serviceNames value with a titled name, a phone-like number or an email is refused (own and synthetic)', async () => {
  for (const bad of ['Dr Example', 'Clinic with Dr Example', '555 0100 0199', 'someone@example.test']) {
    const f = structuredClone(FILE);
    const d = f.entities.find((e) => e.id === 'dept-own-1-consulting');
    d.serviceNames[Object.keys(d.serviceNames)[0]] = bad;
    await rekey(f);
    await refusedEverywhere(f, /text that looks like personal details/, `own: serviceNames ${bad}`);
    const g = structuredClone(EXFILE);
    g.entities.find((e) => e.type === 'department').serviceNames = { eye: bad };
    await refusedEverywhere(g, /text that looks like personal details/, `synthetic: serviceNames ${bad}`);
  }
  // A number (not text) that reads as a phone number.
  const n = structuredClone(FILE);
  n.entities.find((e) => e.id === 'dept-own-1-consulting').serviceNames.eye = 55501000199;
  await rekey(n);
  await refusedEverywhere(n, /personal details/, 'own: serviceNames phone as a number');
});

// FINDING candidate: an untitled name that reads as a person. The same words are refused as a
// department's own name (thingNameReadsAsPerson) and as a clinic name at own set-up (ownProblem,
// checkTypedText notAName), but a value inside serviceNames is read only by the free-text check.
test('d+: a serviceNames value that is an untitled person-like name is refused as it is at set-up and as a place name', async () => {
  const name = 'Jane Placeholder';
  // As a department's name it is refused (control).
  const asName = structuredClone(EXFILE);
  asName.entities.find((e) => e.type === 'department').name = name;
  assert.match((await (await phone({ own: false })).core.validateImport(asName))[0], /personal details/, 'control: as a place name it is refused');
  const f = structuredClone(FILE);
  const d = f.entities.find((e) => e.id === 'dept-own-1-consulting');
  d.serviceNames[Object.keys(d.serviceNames)[0]] = name;
  await rekey(f);
  await refusedEverywhere(f, /personal details/, 'own: serviceNames untitled name');
  const g = structuredClone(EXFILE);
  g.entities.find((e) => e.type === 'department').serviceNames = { eye: name };
  await refusedEverywhere(g, /personal details/, 'synthetic: serviceNames untitled name');
});

test('e: ownSetup through the prototype, and ownSetup as null, an array or a string, are refused', async () => {
  const { ownSetup, ...bare } = FILE;
  // "__proto__" in JSON text is an own key named __proto__, not the prototype.
  const viaJson = JSON.parse(JSON.stringify(bare).replace(/^\{/, `{"__proto__":${JSON.stringify({ ownSetup })},`));
  assert.equal(Object.hasOwn(viaJson, 'ownSetup'), false);
  await refusedEverywhere(viaJson, new RegExp(NOT_SYNTHETIC.replace(/[.]/g, '\\.')), 'ownSetup in a JSON __proto__');
  const synthViaJson = JSON.parse(JSON.stringify(bare).replace(/^\{/, '{"__proto__":{"synthetic":true},'));
  await refusedEverywhere(synthViaJson, /not marked synthetic/, 'synthetic in a JSON __proto__');
  // A real prototype (a caller in the page, not a file).
  const viaProto = Object.assign(Object.create({ ownSetup }), bare);
  const ps = await targets();
  for (const [name, p] of Object.entries(ps)) {
    const before = await snapshot(p.core);
    assert.deepEqual(await p.core.validateImport(viaProto, { replaceExample: true }), [NOT_SYNTHETIC], name);
    await assert.rejects(p.core.importData(viaProto, 'outpatient-manager', { replaceExample: true }), /not marked synthetic/);
    assert.equal(await snapshot(p.core), before, `${name}: nothing was changed`);
  }
  for (const v of [null, [], [ownSetup], 'yes', 1, true, {}, { key: ownSetup.key }, { setup: ownSetup.setup }]) {
    await refusedEverywhere({ ...bare, synthetic: false, ownSetup: v }, /own set-up mark/, `ownSetup ${JSON.stringify(v)?.slice(0, 30)}`);
  }
});

test('f: the mark\'s setup with an extra key, sites differing by case or spaces, and a key for other places are refused', async () => {
  const s = FILE.ownSetup.setup;
  await refusedEverywhere({ ...FILE, ownSetup: { ...FILE.ownSetup, setup: { ...s, patientCount: 3 } } }, /own set-up mark/, 'setup extra key');
  await refusedEverywhere({ ...FILE, ownSetup: { ...FILE.ownSetup, setup: { ...s, sites: s.sites.map((x) => x.toLowerCase()), name: s.name.toLowerCase() } } }, /own set-up mark/, 'sites lower case');
  await refusedEverywhere({ ...FILE, ownSetup: { ...FILE.ownSetup, setup: { ...s, sites: s.sites.map((x) => ` ${x}  `) } } }, /own set-up mark/, 'sites with spaces');
  await refusedEverywhere({ ...FILE, ownSetup: { ...FILE.ownSetup, setup: { ...s, sites: s.sites.map((x) => x.replace(' ', '  ')) } } }, /own set-up mark/, 'sites with double spaces');
  const other = await phone({ sites: ['Hilltop', 'Lakeside'] });
  const otherKey = await siteKey(await other.core.listEntities());
  await refusedEverywhere({ ...FILE, ownSetup: { ...FILE.ownSetup, key: otherKey } }, /does not match/, 'key of other places');
  await refusedEverywhere({ ...FILE, ownSetup: { ...FILE.ownSetup, key: FILE.ownSetup.key.toUpperCase() } }, /own set-up mark/, 'key upper case');
  // The file's site entities renamed to the other site's names, mark and key made to agree: it is
  // a consistent mark for other places, so the phone rule decides; a phone set up as the source refuses it.
  const renamed = structuredClone(FILE);
  renamed.entities.find((e) => e.id === 'site-own-1').name = 'Main  site';
  await rekey(renamed);
  const same = await phone();
  const before = await snapshot(same.core);
  assert.ok((await same.core.validateImport(renamed)).length >= 1, 'site renamed by spaces only: refused on the source-like phone');
  assert.equal(await snapshot(same.core), before);
});

test('g: which phone: a different own set-up refuses; an example phone refuses without the choice; the choice opens nothing else', async () => {
  // A different own set-up, with and without replaceExample.
  const other = await phone({ sites: ['Hilltop', 'Lakeside'] });
  let before = await snapshot(other.core);
  for (const replaceExample of [false, true]) {
    assert.match((await other.core.validateImport(structuredClone(FILE), { replaceExample }))[0], /^This backup is from a site set up differently/);
    await assert.rejects(other.core.importData(structuredClone(FILE), 'outpatient-manager', { replaceExample }), /set up differently/);
  }
  assert.equal(await snapshot(other.core), before);
  // Same sites, other hours: also refused.
  const hours = await phone();
  await hours.core.reset('outpatient-manager');
  await writeOwnSetup(hours.core, { ...ownDefaults(), closes: '17:00' }, { run: hours.as('outpatient-manager') });
  before = await snapshot(hours.core);
  assert.match((await hours.core.validateImport(structuredClone(FILE), { replaceExample: true }))[0], /same sites, but other opening hours or clinics/);
  await assert.rejects(hours.core.importData(structuredClone(FILE), 'outpatient-manager', { replaceExample: true }), /import refused/);
  assert.equal(await snapshot(hours.core), before);
  // An example phone without the choice: refused with the "holds the example" words.
  const ex = await phone({ own: false, example: true });
  before = await snapshot(ex.core);
  assert.deepEqual(await ex.core.validateImport(structuredClone(FILE)), [OWN_ON_EXAMPLE]);
  assert.match(OWN_ON_EXAMPLE, /holds the example/);
  await assert.rejects(ex.core.importData(structuredClone(FILE), 'outpatient-manager'), /holds the example/);
  // The choice does not let in: an unmarked non-synthetic file; a file failing the personal-detail checks.
  const { ownSetup: _o, ...bare } = FILE;
  assert.deepEqual(await ex.core.validateImport(bare, { replaceExample: true }), [NOT_SYNTHETIC]);
  await assert.rejects(ex.core.importData(bare, 'outpatient-manager', { replaceExample: true }), /not marked synthetic/);
  const person = structuredClone(FILE);
  const k = person.events.findIndex((e) => e.type === 'appointment.arrived');
  person.events[k].data = { ...(person.events[k].data || {}), note: 'call back 555 0100 0199' };
  assert.match((await ex.core.validateImport(person, { replaceExample: true }))[0], /personal details/);
  await assert.rejects(ex.core.importData(person, 'outpatient-manager', { replaceExample: true }), /personal details/);
  const field = structuredClone(FILE);
  field.events[k].data = { ...(field.events[k].data || {}), patientName: 'X' };
  await assert.rejects(ex.core.importData(field, 'outpatient-manager', { replaceExample: true }), /fields that look like personal details/);
  const badMark = { ...FILE, ownSetup: { ...FILE.ownSetup, key: '0'.repeat(64) } };
  await assert.rejects(ex.core.importData(badMark, 'outpatient-manager', { replaceExample: true }), /does not match/);
  assert.equal(await snapshot(ex.core), before, 'the example is left as it was');
});

test('h: an event in an own file with a patient-name-like field or a phone-like note is refused, on the phone it came from too', async () => {
  const k = FILE.events.findIndex((e) => e.type === 'appointment.arrived');
  const variants = [
    ['patientName field', { patientName: 'Placeholder' }, /fields that look like personal details/],
    ['nested caller.mobile', { caller: { mobile: 'x' } }, /fields that look like personal details/],
    ['phone in a note', { note: 'ring 555 0100 0199 after' }, /text that looks like personal details/],
    ['titled name in a reason', { reason: 'seen by Dr Example' }, /text that looks like personal details/],
  ];
  for (const [label, extra, why] of variants) {
    const f = structuredClone(FILE);
    f.events[k].data = { ...(f.events[k].data || {}), ...extra };
    await refusedEverywhere(f, why, `event ${label}`);
    const before = await snapshot(src.core);
    await assert.rejects(src.core.importData(structuredClone(f), 'outpatient-manager'), /import refused/);
    assert.equal(await snapshot(src.core), before, `${label}: the source phone is unchanged`);
  }
  // A person in an event's subject.
  const subj = structuredClone(FILE);
  subj.events[k].subject = 'Dr Example';
  await refusedEverywhere(subj, /personal details/, 'event subject');
});

test('i: after an own restore: not synthetic, the audit says ownSetup, the chain verifies, and a second export and import round trip works', async () => {
  const p = await phone({ own: false });
  await p.core.importData(structuredClone(FILE), 'outpatient-manager');
  assert.notEqual(await p.core.getMeta('synthetic'), true);
  const entry = (await p.core.auditLog()).at(-1);
  assert.equal(entry.action, 'data.imported');
  assert.equal(entry.detail.checks.ownSetup, true);
  assert.equal(entry.detail.checks.markedSynthetic, false);
  assert.equal(entry.detail.checks.replacedExample, false);
  assert.deepEqual(await verifyChain(await p.core.auditLog()), { ok: true });
  // Second round trip: export, reset, import; and import straight onto the same phone.
  const again = await backup(p.core);
  assert.equal(again.synthetic, false);
  assert.equal(again.ownSetup.key, FILE.ownSetup.key);
  await p.core.reset('outpatient-manager');
  await p.core.importData(again, 'outpatient-manager');
  assert.deepEqual(await arrivals(p.core), await arrivals(src.core));
  assert.deepEqual(await verifyChain(await p.core.auditLog()), { ok: true });
  await p.core.importData(structuredClone(again), 'outpatient-manager');
  assert.deepEqual(await verifyChain(await p.core.auditLog()), { ok: true });
  assert.deepEqual(await p.core.getMeta('own-site'), FILE.ownSetup.setup);
  assert.notEqual(await p.core.getMeta('synthetic'), true);
});

test('j: practice mode on: an own backup import is refused, with and without the choice, and nothing is changed', async () => {
  for (const kind of ['empty', 'same', 'example']) {
    const p = kind === 'empty' ? await phone({ own: false }) : kind === 'same' ? await phone() : await phone({ own: false, example: true });
    const before = await snapshot(p.core);
    await p.core.startPractice();
    for (const replaceExample of [false, true]) {
      await assert.rejects(p.core.importData(structuredClone(FILE), 'outpatient-manager', { replaceExample }), (err) => err.message.includes(PRACTICE_REFUSED) || /practice/i.test(err.message));
    }
    await p.core.endPractice();
    assert.equal(await snapshot(p.core), before, `${kind}: nothing was changed`);
  }
});
