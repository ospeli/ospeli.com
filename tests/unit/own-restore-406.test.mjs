// ospeli/ospeli#406: a phone set up with "Set up your own clinic" (P23) can take back its own backup.
// Founder decision, 7 Dec 2026 (ospeli/ospeli docs/decisions/2026-12-07-pilot-founder-decisions.md,
// item 2): "Backup restore: yes, with the name checks on. A phone with the site's own set-up may take
// back its own backup. The personal-detail checks still run on every import."
// So an own set-up export keeps `synthetic: false` and carries its own mark (`ownSetup`: the site key,
// a digest of its places, and the set-up it was made from). The import gate takes such a file only:
// on a phone set up the same way (the same site key), on an empty phone (a reset or new phone being
// restored), or on an example phone when the person chooses to replace the example with it. Every
// other check still runs on every file, and a file not marked synthetic without a valid own mark is
// still refused. Made-up site names, patient codes only, clocks moved by hand. Synthetic data only.
process.env.TZ = 'UTC';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { ownDefaults, writeOwnSetup } from '../../web/app/core/own-setup.js';
import { siteShape } from '../../web/app/core/example-site.js';
import { loadSyntheticHospital } from '../../web/app/core/generator.js';
import { verifyChain } from '../../web/app/core/audit.js';
import { sealChecked, openText } from '../../web/app/core/locked-file.js';
import { OWN_ON_EXAMPLE } from '../../web/app/core/own-backup.js';

const NOT_SYNTHETIC = 'This build accepts synthetic data only, and this file is not marked synthetic.';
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

test('done_when 1: own set-up, Arrived for 3 patients, export, reset, import: accepted; the 3 arrivals and the own clinics are back; not marked synthetic', async () => {
  const p = await phone();
  const ids = await threeArrived(p);
  const ownBefore = await p.core.getMeta('own-site');
  const clinicsBefore = await clinicsOf(p.core);
  const file = await backup(p.core);
  assert.equal(file.synthetic, false, 'the site\'s own data is never marked synthetic');
  assert.equal(typeof file.ownSetup?.key, 'string', 'an own set-up export carries its own mark');
  assert.deepEqual(file.ownSetup.setup.sites, ['Main site', 'Second site']);
  await p.core.reset('outpatient-manager');
  assert.deepEqual(await p.core.listEntities(), []);
  assert.deepEqual(await p.core.validateImport(file), []);
  const res = await p.core.importData(file, 'outpatient-manager');
  assert.equal(res.events, file.events.length);
  assert.deepEqual(await arrivals(p.core), [...ids].sort(), 'the 3 arrivals are back');
  assert.deepEqual(await clinicsOf(p.core), clinicsBefore, 'the own clinics are back');
  assert.deepEqual(await p.core.getMeta('own-site'), ownBefore, 'the own set-up is back');
  assert.notEqual(await p.core.getMeta('synthetic'), true, 'still not marked synthetic after the import');
  assert.equal(await siteShape(p.core), 'polyclinic');
  const q = await p.as('clinic-receptionist')('ospeli_clinics_queue', {});
  assert.ok(q.clinics.some((c) => c.placeId === 'dept-own-1-consulting' && c.service === 'general-medicine'), 'the clinic queue shows the own clinics');
  assert.deepEqual(await verifyChain(await p.core.auditLog()), { ok: true });
  const entry = (await p.core.auditLog()).at(-1);
  assert.equal(entry.action, 'data.imported');
  assert.equal(entry.detail.checks.markedSynthetic, false);
  assert.equal(entry.detail.checks.ownSetup, true);
  // A second backup of the restored phone is taken back the same way.
  const again = await backup(p.core);
  assert.equal(again.ownSetup.key, file.ownSetup.key, 'the same site, the same key');
  assert.deepEqual(await p.core.validateImport(again), []);
});

test('done_when 1: the personal-detail checks still run on an own backup: a phone number in a note, a name in a site, a person field are each refused', async () => {
  const p = await phone();
  await threeArrived(p);
  const file = await backup(p.core);
  await p.core.reset('outpatient-manager');
  const before = await snapshot(p.core);
  // A phone number in a note on an Arrived tap.
  const noted = structuredClone(file);
  const k = noted.events.findIndex((e) => e.type === 'appointment.arrived');
  noted.events[k].data = { ...(noted.events[k].data || {}), note: 'rang back on 07700 900123' };
  const e1 = await p.core.validateImport(noted);
  assert.equal(e1.length, 1);
  assert.match(e1[0], /looks like personal details/);
  await assert.rejects(p.core.importData(noted, 'outpatient-manager'), /import refused: .*personal details/);
  // A field that names a person on an event.
  const field = structuredClone(file);
  field.events[k].data = { ...(field.events[k].data || {}), patientName: 'X' };
  assert.match((await p.core.validateImport(field))[0], /fields that look like personal details/);
  // A titled name in a site's name, in the places and in the mark alike.
  const named = structuredClone(file);
  named.entities.find((e) => e.id === 'site-own-1').name = 'Dr Example Person';
  named.ownSetup.setup.sites[0] = 'Dr Example Person';
  assert.match((await p.core.validateImport(named))[0], /personal details/);
  // A clinic place's serviceNames is the one key let through, on a department only: a key inside it
  // that names a person, the key on any other place, and a phone number as a clinic's name are refused.
  const inside = structuredClone(file);
  inside.entities.find((e) => e.id === 'dept-own-1-consulting').serviceNames.patientName = 'X';
  assert.match((await p.core.validateImport(inside))[0], /fields that look like personal details \(entities\[\d+\]\.serviceNames\.patientName\)/);
  const onSite = structuredClone(file);
  onSite.entities.find((e) => e.id === 'site-own-1').serviceNames = { eye: 'Eye clinic' };
  assert.match((await p.core.validateImport(onSite))[0], /fields that look like personal details \(entities\[\d+\]\.serviceNames\)/);
  const numbered = structuredClone(file);
  const dept = numbered.entities.find((e) => e.id === 'dept-own-1-consulting');
  dept.serviceNames[Object.keys(dept.serviceNames)[0]] = 'Call 07700 900123';
  assert.match((await p.core.validateImport(numbered))[0], /text that looks like personal details/);
  // A phone number only in the mark's own set-up (where the entity checks do not read).
  const inMark = structuredClone(file);
  inMark.ownSetup.setup.clinics[0] = 'Call 07700 900123';
  assert.match((await p.core.validateImport(inMark))[0], /personal details|phone/i);
  assert.equal(await snapshot(p.core), before, 'nothing was changed');
});

test('done_when 2: a file not marked synthetic without a valid own mark is still refused, on every kind of phone', async () => {
  const src = await phone();
  await threeArrived(src);
  const file = await backup(src.core);
  const { ownSetup: _drop, ...bare } = file;
  const fresh = await phone({ own: false });
  const example = await phone({ own: false });
  await loadSyntheticHospital(example.core, { end: T('07:00'), example: 'polyclinic', days: 2 });
  const same = await phone();
  for (const [name, target] of [['an empty phone', fresh], ['an example phone', example], ['a phone set up the same way', same], ['the phone it came from', src]]) {
    const before = await snapshot(target.core);
    assert.deepEqual(await target.core.validateImport(bare), [NOT_SYNTHETIC], name);
    assert.deepEqual(await target.core.validateImport({ ...bare, synthetic: 'true' }), [NOT_SYNTHETIC], `${name}: only true is synthetic`);
    assert.deepEqual(await target.core.validateImport(bare, { replaceExample: true }), [NOT_SYNTHETIC], `${name}: the example choice does not open the gate for an unmarked file`);
    await assert.rejects(target.core.importData(bare, 'outpatient-manager', { replaceExample: true }), /not marked synthetic/);
    assert.equal(await snapshot(target.core), before, `${name}: nothing was changed`);
  }
});

test('done_when 2: a tampered or wrong own mark is refused in plain words, and nothing is changed', async () => {
  const src = await phone();
  await threeArrived(src);
  const file = await backup(src.core);
  const fresh = await phone({ own: false });
  const before = await snapshot(fresh.core);
  const refused = async (f, why) => {
    const errs = await fresh.core.validateImport(f, { replaceExample: true });
    assert.equal(errs.length >= 1, true, `${why}: refused`);
    return errs[0];
  };
  // A key that is not this file's places (the mark copied onto other data, or the places edited).
  assert.match(await refused({ ...file, ownSetup: { ...file.ownSetup, key: '0'.repeat(64) } }, 'wrong key'), /own set-up mark .*does not match/);
  const moved = structuredClone(file);
  moved.entities.find((e) => e.id === 'site-own-2').closes = '20:00';
  assert.match(await refused(moved, 'places edited'), /own set-up mark .*does not match/);
  // Not a key at all, a field the mark does not have, a set-up that is not one.
  assert.match(await refused({ ...file, ownSetup: { ...file.ownSetup, key: 'own' } }, 'bad key'), /own set-up mark/);
  assert.match(await refused({ ...file, ownSetup: { ...file.ownSetup, extra: 1 } }, 'extra field'), /own set-up mark/);
  assert.match(await refused({ ...file, ownSetup: { ...file.ownSetup, setup: { ...file.ownSetup.setup, note: 'x' } } }, 'extra setup field'), /own set-up mark/);
  assert.match(await refused({ ...file, ownSetup: { ...file.ownSetup, setup: { ...file.ownSetup.setup, sites: [] } } }, 'empty setup'), /own set-up mark/);
  assert.match(await refused({ ...file, ownSetup: 'yes' }, 'not an object'), /own set-up mark/);
  // The mark's sites must be the file's sites.
  const other = structuredClone(file);
  other.ownSetup.setup.sites = ['Hilltop', 'Lakeside']; other.ownSetup.setup.name = 'Hilltop and Lakeside';
  assert.match(await refused(other, 'other sites in the mark'), /own set-up mark/);
  // Both marks at once: a file is the example's or the site's own, never both.
  assert.match(await refused({ ...file, synthetic: true }, 'both marks'), /own set-up mark/);
  // An own mark on a synthetic example's export, with its places: refused (no own places in it).
  const ex = await phone({ own: false });
  await loadSyntheticHospital(ex.core, { end: T('07:00'), example: 'polyclinic', days: 2 });
  const exFile = await backup(ex.core);
  assert.match(await refused({ ...exFile, synthetic: false, ownSetup: file.ownSetup }, 'mark on example data'), /own set-up mark/);
  assert.equal(await snapshot(fresh.core), before, 'nothing was changed');
});

test('done_when 2: which phone may take an own backup: the same set-up yes; a site set up differently no; an example phone only by choice', async () => {
  const src = await phone();
  const ids = await threeArrived(src);
  const file = await backup(src.core);
  // The phone it came from, without a reset: yes (a person taking back the morning's backup).
  assert.deepEqual(await src.core.validateImport(file), []);
  // A replacement phone set up the same way, before or after it was used: yes.
  const twin = await phone();
  assert.deepEqual(await twin.core.validateImport(file), []);
  await twin.core.importData(file, 'outpatient-manager');
  assert.deepEqual(await arrivals(twin.core), [...ids].sort());
  // A phone set up as another site: no, in plain words, and nothing is changed.
  const other = await phone({ sites: ['Hilltop', 'Lakeside'] });
  const before = await snapshot(other.core);
  const [said] = await other.core.validateImport(file, { replaceExample: true });
  assert.match(said, /^This backup is from a site set up differently/);
  await assert.rejects(other.core.importData(file, 'outpatient-manager', { replaceExample: true }), /set up differently/);
  assert.equal(await snapshot(other.core), before);
  // An example (synthetic) phone mid-use: no, unless the person chooses to replace the example.
  const ex = await phone({ own: false });
  await loadSyntheticHospital(ex.core, { end: T('07:00'), example: 'polyclinic', days: 2 });
  const exBefore = await snapshot(ex.core);
  assert.deepEqual(await ex.core.validateImport(file), [OWN_ON_EXAMPLE]);
  await assert.rejects(ex.core.importData(file, 'outpatient-manager'), /import refused/);
  assert.equal(await snapshot(ex.core), exBefore, 'the example is left as it was');
  assert.deepEqual(await ex.core.validateImport(file, { replaceExample: true }), []);
  await ex.core.importData(file, 'outpatient-manager', { replaceExample: true });
  assert.deepEqual(await arrivals(ex.core), [...ids].sort());
  assert.equal(await ex.core.getMeta('synthetic'), null, 'no longer marked synthetic');
  assert.equal(await ex.core.getMeta('generator'), null, 'the example\'s note is gone with it');
  assert.deepEqual((await ex.core.getMeta('own-site')).sites, ['Main site', 'Second site']);
  assert.equal((await ex.core.auditLog()).at(-1).detail.checks.replacedExample, true);
  // A synthetic export still goes onto any phone as before, and puts the mark back.
  const ex2 = await phone({ own: false });
  await loadSyntheticHospital(ex2.core, { end: T('07:00'), example: 'polyclinic', days: 2 });
  const exFile = await backup(ex2.core);
  assert.equal(exFile.synthetic, true);
  assert.equal('ownSetup' in exFile, false, 'an example\'s export carries no own mark');
  assert.deepEqual(await other.core.validateImport(exFile), []);
});

const dir = mkdtempSync(join(tmpdir(), 'ospeli-own-restore-406-'));
after(() => rmSync(dir, { recursive: true, force: true }));
// Test only. An obviously made-up passphrase; never use it for real data.
const TEST_PASSPHRASE = 'test only paper lantern otter gravel';

test('done_when 3: the phone restore drill (RUNBOOK 6.2, P16) completes for an own set-up: locked export, a brand-new phone, passphrase, Import', async () => {
  const lost = await phone();
  const ids = await threeArrived(lost);
  await lost.core.recordExport('outpatient-manager', { locked: true });
  const data = await lost.core.exportData();
  const sealed = await sealChecked(JSON.stringify(data), TEST_PASSPHRASE);
  // The phone is lost. A brand-new phone, empty: the locked file opens with its passphrase and is imported.
  const fresh = await phone({ own: false });
  const file = JSON.parse(await openText(sealed, TEST_PASSPHRASE));
  assert.deepEqual(await fresh.core.validateImport(file), []);
  await fresh.core.importData(file, 'outpatient-manager');
  assert.deepEqual(await arrivals(fresh.core), [...ids].sort());
  assert.deepEqual(await fresh.core.getMeta('own-site'), await lost.core.getMeta('own-site'));
  assert.deepEqual(await verifyChain(await fresh.core.auditLog()), { ok: true });
  assert.equal((await fresh.core.events()).length, data.events.length);
  // A brand-new phone opens on the example (app.js first run): the drill completes with the plain choice.
  const opened = await phone({ own: false });
  await loadSyntheticHospital(opened.core, { end: T('07:00'), example: 'polyclinic', days: 2 });
  const file2 = JSON.parse(await openText(sealed, TEST_PASSPHRASE));
  assert.deepEqual(await opened.core.validateImport(file2), [OWN_ON_EXAMPLE]);
  await opened.core.importData(file2, 'outpatient-manager', { replaceExample: true });
  assert.deepEqual(await arrivals(opened.core), [...ids].sort());
  assert.equal(await siteShape(opened.core), 'polyclinic');
});

test('done_when 3: the server restore drill (P16) completes on an own set-up site: locked backup, restore, the restored server is the own set-up', async () => {
  const emit = process.emitWarning;
  process.emitWarning = (w, ...rest) => (/SQLite/i.test(String(w?.message || w)) ? undefined : emit.call(process, w, ...rest));
  const { startServer } = await import('../../tools/ospeli-server/site-server.mjs');
  const { SqliteAdapter } = await import('../../tools/ospeli-server/store.mjs');
  const { restoreCopy, DATA_NAME } = await import('../../tools/ospeli-server/restore.mjs');
  const file = join(dir, 'source', DATA_NAME);
  mkdirSync(dirname(file), { recursive: true });
  let t = Date.parse(T('07:00'));
  const adapter = SqliteAdapter.open(file);
  const core = await Core.open({ adapter, clock: () => new Date(t += 1000) });
  const p = { core, as: (role) => (name, input) => runCommand(core, name, input, { type: 'human', role }), at: (hhmm) => { t = Date.parse(T(hhmm)); } };
  await writeOwnSetup(core, ownDefaults(), { run: p.as('outpatient-manager') });
  const ids = await threeArrived(p);
  const own = await core.getMeta('own-site');
  const count = (await core.events()).length;
  await adapter.close();
  const clock = { now: Date.parse(T('12:00')) };
  const site = await startServer({ file, port: 0, end: T('12:00'), clock: () => new Date(clock.now += 1000), consoleMode: 'none' });
  const locked = join(dir, 'own.locked');
  assert.match(await site.consoleLine(`locked backup ${locked}`), /^1 of 2\./);
  assert.match(await site.consoleLine(TEST_PASSPHRASE), /^2 of 2/);
  assert.match(await site.consoleLine(TEST_PASSPHRASE), /^Saved a locked copy/);
  await site.close();
  const out = await restoreCopy({ from: locked, folder: join(dir, 'restored'), passphrase: TEST_PASSPHRASE });
  assert.match(out.text, /Restored\./);
  const again = await startServer({ file: out.file, port: 0, end: T('12:00'), clock: () => new Date(clock.now += 1000), consoleMode: 'none' });
  try {
    assert.deepEqual(await again.core.getMeta('own-site'), own, 'the restored server is the site\'s own set-up');
    assert.notEqual(await again.core.getMeta('synthetic'), true);
    assert.equal((await again.core.events()).length, count);
    assert.deepEqual(await arrivals(again.core), [...ids].sort());
    assert.deepEqual(await verifyChain(await again.core.auditLog()), { ok: true });
  } finally { await again.close(); }
});
