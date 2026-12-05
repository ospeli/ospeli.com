// Issue ospeli/ospeli#226 (test hardening, Swarm Lane C): the upgrade path for export files, tried
// through the real Data page on a phone (360 and 390 px), not only through Core in Node.
//
// Today the export format is version 1, so the only "older known version" a real build can meet is a
// build that has moved on. These tests make that build for the browser: the page is served a copy of
// core/core.js with EXPORT_VERSION raised and a copy of core/migrate.js with upgrade steps added (the
// files on disk are not changed). The frozen v1 sample (tests/fixtures/export-v1.json) is then an
// older file for that build, and it goes through the same file input, confirm box and storage a
// person's import does.
//
// Covered: an older file is upgraded on import (one step and two steps in a row) and the import is
// recorded with the version it came from; newer, unknown, too-old, cut-short and tampered files are
// refused in plain words and change nothing; the data is still there after an offline reload; Undo
// on the bed board works on upgraded data and only adds events; the KPI tiles equal a count made here
// from the stored event log; importing the same file again, or the build's own export of it, never
// loses or doubles an event. All data is the synthetic sample.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { startApp, openPage, chooseDepartment, setRole, waitUntil } from './helpers.mjs';

const CLOCK = '2026-12-04T09:00:00Z'; // an hour after the sample was made, so its data is current
const SAMPLE_TEXT = readFileSync(new URL('../fixtures/export-v1.json', import.meta.url), 'utf8');
const sample = () => JSON.parse(SAMPLE_TEXT);
const CORE_SRC = readFileSync(new URL('../../web/app/core/core.js', import.meta.url), 'utf8');
const MIGRATE_SRC = readFileSync(new URL('../../web/app/core/migrate.js', import.meta.url), 'utf8');
const NOT_EXPORT = 'Import refused. Nothing was changed. This is not an Ospeli export file.';

// Upgrade steps for the made-up later builds. Each is additive, as core/migrate.js requires.
const STEP_1 = "1: (d) => ({ ...d, version: 2, stepOneRan: true, entities: d.entities.map((e) => ({ ...e, displayOrder: null })) })";
const STEP_2 = "2: (d) => ({ ...d, version: 3, stepTwoRan: true, entities: d.entities.map((e) => ({ ...e, shortCode: e.id.slice(0, 3) })) })";

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

// Serve a later build: EXPORT_VERSION raised to `version`, UPGRADE_STEPS holding `steps` (source text).
async function routeLaterBuild(context, { version, steps }) {
  const core = CORE_SRC.replace('export const EXPORT_VERSION = 1;', `export const EXPORT_VERSION = ${version};`);
  const migrate = MIGRATE_SRC.replace('export const UPGRADE_STEPS = Object.freeze({});', `export const UPGRADE_STEPS = Object.freeze({ ${steps.join(', ')} });`);
  assert.notEqual(core, CORE_SRC, 'the test could not raise EXPORT_VERSION in core.js (the line changed)');
  assert.notEqual(migrate, MIGRATE_SRC, 'the test could not add steps to migrate.js (the line changed)');
  const js = (body) => (route) => route.fulfill({ status: 200, contentType: 'text/javascript; charset=utf-8', headers: { 'Cache-Control': 'no-cache' }, body });
  await context.route('**/app/core/core.js', js(core));
  await context.route('**/app/core/migrate.js', js(migrate));
}

// Open the app on a phone, as openPage does. With `later`, the page is the later build above; with
// serviceWorkers 'allow' the service worker is on, so the later build is what it caches.
async function openPhone(width, { later = null, serviceWorkers = 'allow', path = '#/data' } = {}) {
  if (!later) {
    const opened = await openPage(env, { width, height: 800, path, clock: CLOCK, touch: true, timezoneId: 'UTC' });
    opened.page.on('dialog', (d) => d.accept());
    return opened;
  }
  const context = await env.browser.newContext({ viewport: { width, height: 800 }, acceptDownloads: true, hasTouch: true, isMobile: true, timezoneId: 'UTC', serviceWorkers });
  await context.addInitScript(() => { window.__OSPELI_TEST__ = true; });
  await routeLaterBuild(context, later);
  const page = await context.newPage();
  await page.clock.install({ time: new Date(CLOCK) });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('dialog', (d) => d.accept());
  await page.goto(env.appUrl + path);
  await page.waitForSelector('html[data-ready="true"]');
  await chooseDepartment(page, 'wards');
  return { context, page, errors };
}

const buildVersion = (page) => page.evaluate(async () => (await import('./core/core.js')).EXPORT_VERSION);

// Choose a file on the Data page, as a person does, and return what the page says.
async function importThrough(page, body, name = 'ospeli-export.json') {
  if (!/#\/data/.test(page.url())) {
    await page.evaluate(() => { location.hash = '#/data'; });
  }
  await page.waitForSelector('[data-test="audit-status"]');
  await page.evaluate(() => { document.querySelector('[data-test="import-status"]').textContent = ''; });
  await page.setInputFiles('#import-file', { name, mimeType: 'application/json', buffer: Buffer.from(body) });
  await page.waitForFunction(() => /^(Imported|Import refused)/.test(document.querySelector('[data-test="import-status"]')?.textContent || ''));
  return page.textContent('[data-test="import-status"]');
}

const stored = (page) => page.evaluate(async () => {
  const db = window.ospeli.core.db;
  return { entities: await db.getAll('entities'), events: await db.getAll('events'), audit: await db.getAll('audit') };
});
// A short print of the store, to show that a refused file changed nothing.
const fingerprint = (page) => page.evaluate(async () => {
  const db = window.ospeli.core.db;
  const [entities, events, audit] = [await db.getAll('entities'), await db.getAll('events'), await db.getAll('audit')];
  return { entities: entities.length, events: events.length, lastEvent: JSON.stringify(events.at(-1)), audit: audit.length, lastHash: audit.at(-1)?.hash ?? null };
});

const noSidewaysScroll = async (page) => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, 'no sideways scroll');

// Every event in the file is stored once, unchanged, in order, and nothing else is in the log.
function sameEventsAsSample(events, why) {
  const want = sample().events;
  assert.equal(events.length, want.length, `${why}: ${events.length} events stored, the file has ${want.length}`);
  assert.deepEqual(events.map((e) => e.seq), want.map((_, i) => i + 1), `${why}: sequence numbers 1 to ${want.length}, none missing or twice`);
  assert.deepEqual(events, want, `${why}: the events are stored exactly as they are in the file`);
}

// ---- An independent count of the bed board's KPI tiles, from the event log and the written ----
// definitions in core/kpi.js, without the app's own code.
const H = 3600e3;
const fmt = (v, decimals, unit) => (v == null ? 'No data' : `${v.toFixed(decimals)}${unit}`);
const mid = (xs) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
function recountBoardTiles(events, bedCount, nowMs) {
  const until = nowMs; const since = nowMs - 7 * 24 * H;
  const log = events.map((e) => ({ ...e, t: Date.parse(e.at) })).filter((e) => e.t < until).sort((a, b) => a.t - b.t || a.seq - b.seq);
  // Occupancy: beds with an admitted patient not yet discharged, out of all beds.
  const inBed = new Set();
  for (const e of log) { if (e.type === 'patient.admitted') inBed.add(e.data?.bedId); if (e.type === 'patient.discharged') inBed.delete(e.data?.bedId); }
  // Turnaround: vacated to cleaned, for beds cleaned in the last 7 days, median in minutes.
  const vacated = new Map(); const turns = [];
  for (const e of log) {
    if (e.type === 'bed.vacated') vacated.set(e.subject, e.t);
    if (e.type === 'bed.cleaned' && vacated.has(e.subject)) { if (e.t >= since) turns.push((e.t - vacated.get(e.subject)) / 60e3); vacated.delete(e.subject); }
  }
  // Waits for a ward bed: the first decision to admit, to a ward bed or leaving the ED.
  const waits = new Map();
  for (const e of log) {
    if (e.type === 'ae.decision-to-admit') { if (!waits.has(e.subject)) waits.set(e.subject, { from: e.t, to: null, how: null }); continue; }
    const w = waits.get(e.subject);
    if (!w || w.to != null) continue;
    if (e.type === 'patient.admitted') { w.to = e.t; w.how = 'bed'; } else if (e.type === 'ae.departed') { w.to = e.t; w.how = 'left'; }
  }
  let hours = 0; const toBed = [];
  for (const w of waits.values()) {
    const end = w.to ?? until;
    hours += Math.max(0, Math.min(end, until) - Math.max(w.from, since)) / H;
    if (w.how === 'bed' && w.to >= since) toBed.push((w.to - w.from) / H);
  }
  return {
    occupancy: fmt(bedCount ? (100 * inBed.size) / bedCount : null, 0, '%'),
    'bed-turnaround': fmt(mid(turns), 0, ' min'),
    'decision-to-bed': fmt(mid(toBed), 1, ' h'),
    'patient-hours-waiting-bed': fmt(waits.size ? hours : null, 0, ' h'),
  };
}

// Read the four tiles on the bed board and compare them with the count above, made from the event
// log as it is stored. The page works its tiles out at its own "now", so the count is made for the
// page's time just before and just after the tiles are read, and the tile must equal one of them.
async function tilesEqualRecount(page, why) {
  await page.evaluate(() => { location.hash = '#/beds'; });
  await page.waitForSelector('[data-kpi="occupancy"] .kpi-value');
  const t0 = await page.evaluate(() => Date.now());
  const shown = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('[data-kpi]')].map((b) => [b.dataset.kpi, b.querySelector('.kpi-value').textContent])));
  const t1 = await page.evaluate(() => Date.now());
  const { entities, events } = await stored(page);
  const beds = entities.filter((e) => e.type === 'bed').length;
  const [a, b] = [recountBoardTiles(events, beds, t0), recountBoardTiles(events, beds, t1)];
  for (const id of ['occupancy', 'bed-turnaround', 'decision-to-bed', 'patient-hours-waiting-bed']) {
    assert.ok(id in shown, `${why}: the ${id} tile is on the bed board`);
    assert.ok(shown[id] === a[id] || shown[id] === b[id], `${why}: the ${id} tile shows ${shown[id]}, a count from the event log gives ${a[id]}`);
  }
  return shown;
}

// =============================================================================================

for (const width of [360, 390]) {
  test(`the frozen v1 export imports through the Data page and is all still there after an offline reload (${width}px)`, async () => {
    const { context, page, errors } = await openPhone(width);
    await page.evaluate(async () => { await navigator.serviceWorker.ready; });
    await page.reload();
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    await page.waitForSelector('html[data-ready="true"]');
    const said = await importThrough(page, SAMPLE_TEXT);
    assert.equal(said, 'Imported 60 records and 65 events.');
    await noSidewaysScroll(page);
    const before = await stored(page);
    sameEventsAsSample(before.events, 'after the import');
    assert.deepEqual(before.entities.map((e) => e.id).sort(), sample().entities.map((e) => e.id).sort());
    const imported = before.audit.filter((e) => e.action === 'data.imported');
    assert.equal(imported.length, 1);
    assert.equal('upgradedFrom' in imported[0].detail, false, 'a file at the current version is not marked as upgraded');
    const tilesBefore = await tilesEqualRecount(page, 'after the import');
    // Offline, open the app again: the data comes from this device, unchanged.
    await context.setOffline(true);
    await page.goto(`${env.appUrl}#/data`);
    await page.waitForSelector('html[data-ready="true"]');
    const afterReload = await stored(page);
    assert.deepEqual(afterReload, before, 'the entities, events and audit trail are the same after the offline reload');
    assert.equal((await page.evaluate(() => window.ospeli.core.verifyAudit())).ok, true, 'the trail passes its check offline');
    assert.deepEqual(await tilesEqualRecount(page, 'after the offline reload'), tilesBefore, 'the tiles show the same numbers offline');
    await noSidewaysScroll(page);
    assert.deepEqual(errors, []);
    await context.close();
  });

  test(`a later build upgrades the v1 file in two steps on import, says where it came from, and keeps it after an offline reload (${width}px)`, async () => {
    const { context, page, errors } = await openPhone(width, { later: { version: 3, steps: [STEP_1, STEP_2] } });
    assert.equal(await buildVersion(page), 3, 'the page is the later build');
    await page.evaluate(async () => { await navigator.serviceWorker.ready; });
    await page.reload();
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    await page.waitForSelector('html[data-ready="true"]');
    const said = await importThrough(page, SAMPLE_TEXT);
    assert.equal(said, 'Imported 60 records and 65 events.');
    await noSidewaysScroll(page);
    const got = await stored(page);
    sameEventsAsSample(got.events, 'after the upgraded import');
    // Both steps ran, once each, in order: every entity gained both fields and kept its own.
    const byId = new Map(sample().entities.map((e) => [e.id, e]));
    assert.equal(got.entities.length, byId.size);
    for (const e of got.entities) {
      assert.deepEqual(e, { ...byId.get(e.id), displayOrder: null, shortCode: e.id.slice(0, 3) }, `entity ${e.id} after the upgrade`);
    }
    // The file's own audit trail is kept as it was, and the import entry says it was upgraded from 1.
    assert.deepEqual(got.audit.slice(0, sample().audit.length), sample().audit, 'the file\'s audit entries are kept unchanged');
    const imported = got.audit.filter((e) => e.action === 'data.imported');
    assert.equal(imported.length, 1);
    assert.equal(imported[0].detail.upgradedFrom, 1, 'the import entry records the version the file came from');
    assert.equal((await page.evaluate(() => window.ospeli.core.verifyAudit())).ok, true);
    // The Data page itself has not broken on the upgraded data.
    assert.match(await page.textContent('[data-test="audit-status"]'), /History replaced/);
    const tiles = await tilesEqualRecount(page, 'after the upgraded import');
    await context.setOffline(true);
    await page.goto(`${env.appUrl}#/data`);
    await page.waitForSelector('html[data-ready="true"]');
    assert.equal(await buildVersion(page), 3, 'offline, the page is still the later build (from its cache)');
    assert.deepEqual(await stored(page), got, 'the upgraded data is the same after the offline reload');
    assert.deepEqual(await tilesEqualRecount(page, 'after the offline reload'), tiles);
    assert.deepEqual(errors, []);
    await context.close();
  });

  test(`files the Data page must refuse are refused in plain words and change nothing (${width}px)`, async () => {
    const { context, page, errors } = await openPhone(width);
    await page.waitForSelector('[data-test="audit-status"]');
    const start = await fingerprint(page);
    const v = (version) => { const f = sample(); if (version === undefined) delete f.version; else f.version = version; return JSON.stringify(f); };
    const edit = (fn) => { const f = sample(); fn(f); return JSON.stringify(f); };
    const NO_VERSION = 'Import refused. Nothing was changed. This file has no export version this app can read.';
    const NEWER = /^Import refused\. Nothing was changed\. This file was made by a newer version of Ospeli \(export version [^)]+\); this app reads up to version 1\. Update Ospeli on this device, then import the file again\.$/;
    const cases = [
      ['a file from the next version (2)', v(2), NEWER],
      ['a file from a far later version (999)', v(999), NEWER],
      ['a later version that is also not marked synthetic', edit((f) => { f.version = 2; f.synthetic = false; }), NEWER],
      ['version 0, older than any known one', v(0), /^Import refused\. Nothing was changed\. This file's export version \(0\) is older than this app can read \(the oldest is version 1\)\.$/],
      ['a negative version', v(-3), /older than this app can read/],
      ['the version as text "1"', v('1'), NO_VERSION],
      ['the version as 1.5', v(1.5), NO_VERSION],
      ['the version as null', v(null), NO_VERSION],
      ['no version at all', v(undefined), NO_VERSION],
      ['the file cut in half', SAMPLE_TEXT.slice(0, Math.floor(SAMPLE_TEXT.length / 2)), NOT_EXPORT],
      ['the file missing its last character', SAMPLE_TEXT.trimEnd().slice(0, -1), NOT_EXPORT],
      ['an empty file', '', NOT_EXPORT],
      ['the format name changed', edit((f) => { f.format = 'other-export'; }), /^Import refused\. Nothing was changed\. not an Ospeli export file$/],
      ['an audit entry\'s check code changed', edit((f) => { f.audit[0].hash = f.audit[0].hash.replace(/^./, (c) => (c === '0' ? '1' : '0')); }), /audit trail broken at entry \d/],
      ['an audit entry rewritten', edit((f) => { f.audit[1].detail.count = 64; }), /audit trail broken at entry 2/],
      ['two events swapped', edit((f) => { [f.events[3], f.events[4]] = [f.events[4], f.events[3]]; }), /sequence broken/],
      ['an event taken out', edit((f) => { f.events.splice(10, 1); }), /sequence broken/],
      ['an event in twice', edit((f) => { f.events.splice(10, 0, structuredClone(f.events[10])); }), /sequence broken/],
      ['an event given a field Ospeli does not write', edit((f) => { f.events[0].note = 'added'; }), /has a field Ospeli does not write/],
      ['the synthetic mark taken off', edit((f) => { f.synthetic = false; }), /accepts synthetic data only/],
    ];
    for (const [why, body, want] of cases) {
      const said = await importThrough(page, body, `${why.replace(/\W+/g, '-')}.json`);
      if (typeof want === 'string') assert.equal(said, want, `${why}: ${said}`);
      else assert.match(said, want, `${why}: ${said}`);
      assert.match(said, /^Import refused\. Nothing was changed\./, `${why}: says nothing was changed`);
      assert.deepEqual(await fingerprint(page), start, `${why}: nothing on the device changed`);
    }
    await noSidewaysScroll(page);
    assert.equal((await page.evaluate(() => window.ospeli.core.verifyAudit())).ok, true);
    assert.deepEqual(errors, []);
    await context.close();
  });

  test(`Undo on the bed board after an upgraded import only adds events, and the tiles still match the log (${width}px)`, async () => {
    const { context, page, errors } = await openPhone(width, { later: { version: 2, steps: [STEP_1] }, serviceWorkers: 'block' });
    assert.equal(await importThrough(page, SAMPLE_TEXT), 'Imported 60 records and 65 events.');
    const afterImport = await stored(page);
    sameEventsAsSample(afterImport.events, 'after the upgraded import');
    await setRole(page, 'bed-manager');
    await waitUntil(page, async () => (await window.ospeli.core.getMeta('role')) === 'bed-manager');
    // In the sample, the patient waiting for a ward bed already has Ward A2 Bed 13 held. Free it
    // (as the bed manager would) so there is a choice to make on the board.
    await page.evaluate(async () => {
      const { runCommand } = await import('./core/commands.js');
      await runCommand(window.ospeli.core, 'ospeli_beds_cancel_allocation', { bedId: 'ward-a2-bed-13', expectedState: 'allocated' }, { type: 'human', role: 'bed-manager' });
    });
    await page.evaluate(() => { location.hash = '#/beds/ward-a2'; });
    await page.waitForSelector('[data-find]');
    const enc = await page.locator('[data-find]').first().getAttribute('data-find');
    assert.equal(enc, 'enc-000039', 'the patient from the sample is on the waiting list');
    await page.locator('[data-find]').first().tap();
    await page.waitForSelector('.bed.match');
    const bed = await page.locator('.bed.match').first().getAttribute('data-bed');
    await page.waitForTimeout(700); // past the double-tap guard
    await page.locator(`.bed[data-bed="${bed}"]`).tap();
    const held = page.locator('[data-test="held"]');
    await held.waitFor();
    const undo = held.getByRole('button', { name: /^Undo/ });
    const ub = await undo.boundingBox();
    assert.ok(ub.x >= 0 && ub.x + ub.width <= width, 'Undo fits the screen');
    await undo.tap();
    await page.waitForFunction((b) => document.querySelector(`.bed[data-bed="${b}"]`)?.classList.contains('st-available'), bed);
    assert.equal(await page.locator('[data-test="held"]').count(), 0, 'the held notice is gone');
    await noSidewaysScroll(page);
    // The imported history is untouched; the three new events follow it, numbered on from 65.
    const { events } = await stored(page);
    assert.deepEqual(events.slice(0, 65), afterImport.events, 'the 65 imported events are unchanged');
    assert.deepEqual(events.slice(65).map((e) => [e.seq, e.type, e.subject]), [
      [66, 'bed.allocation-cancelled', 'ward-a2-bed-13'],
      [67, 'bed.allocated', bed],
      [68, 'bed.allocation-cancelled', bed],
    ], 'Undo is a new event; nothing was erased or written twice');
    await tilesEqualRecount(page, 'after Undo on the upgraded data');
    // And it all comes back after a reload.
    await page.reload();
    await page.waitForSelector('html[data-ready="true"]');
    assert.deepEqual((await stored(page)).events, events, 'the same events after a reload');
    assert.equal((await page.evaluate(() => window.ospeli.core.verifyAudit())).ok, true);
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test('a later build: importing the old file twice, then its own export, never loses or doubles an event (390px)', async () => {
  const { context, page, errors } = await openPhone(390, { later: { version: 2, steps: [STEP_1] }, serviceWorkers: 'block' });
  // The upgrade itself gives the same answer every time and never changes the file it is given.
  const twice = await page.evaluate(async (text) => {
    const { upgradeExport } = await import('./core/migrate.js');
    const file = JSON.parse(text);
    const a = upgradeExport(file, 2); const b = upgradeExport(file, 2);
    const again = upgradeExport(a.data, 2);
    return { same: JSON.stringify(a.data) === JSON.stringify(b.data), from: a.from, untouched: JSON.stringify(file) === text.trim() || JSON.stringify(file) === JSON.stringify(JSON.parse(text)), againIsSame: again.data === a.data, againFrom: again.from };
  }, SAMPLE_TEXT);
  assert.deepEqual(twice, { same: true, from: 1, untouched: true, againIsSame: true, againFrom: 2 }, 'the upgrade is the same each time, leaves the file alone, and does nothing to an upgraded copy');
  for (const round of [1, 2]) {
    assert.equal(await importThrough(page, SAMPLE_TEXT), 'Imported 60 records and 65 events.', `round ${round}`);
    const got = await stored(page);
    sameEventsAsSample(got.events, `import ${round} of the old file`);
    assert.equal(got.audit.filter((e) => e.action === 'data.imported').length, 1, `round ${round}: one import entry; the trail was replaced, not added to`);
  }
  // The build's own export of the upgraded data is version 2, holds the same events, and imports
  // again without another upgrade.
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('text=Export JSON')]);
  const exported = JSON.parse(readFileSync(await download.path(), 'utf8'));
  assert.equal(exported.version, 2, 'the later build writes its own version');
  assert.deepEqual(exported.events, sample().events, 'the export holds the same events');
  assert.equal(exported.entities.length, 60);
  assert.ok(exported.entities.every((e) => e.displayOrder === null), 'the export carries the upgraded entities');
  assert.equal(await importThrough(page, JSON.stringify(exported)), 'Imported 60 records and 65 events.');
  const last = await stored(page);
  sameEventsAsSample(last.events, 'import of the build\'s own export');
  // The exported trail (with its earlier import entry, the upgraded one) is kept as it was, and the
  // new import entry after it does not say "upgraded": the file was already at this version.
  assert.deepEqual(last.audit.slice(0, exported.audit.length), exported.audit, 'the exported trail is kept unchanged');
  const entries = last.audit.filter((e) => e.action === 'data.imported');
  assert.equal(entries.length, 2, 'the import inside the exported trail, and this one');
  assert.equal(entries[0].detail.upgradedFrom, 1, 'the earlier import, from the v1 file, says it was upgraded');
  assert.equal('upgradedFrom' in entries[1].detail, false, 'a file already at this version is not upgraded again');
  assert.deepEqual(last.entities.map((e) => e.displayOrder), Array(60).fill(null), 'no field was added twice or lost');
  assert.equal((await page.evaluate(() => window.ospeli.core.verifyAudit())).ok, true);
  await tilesEqualRecount(page, 'after the round trip');
  assert.deepEqual(errors, []);
  await context.close();
});

test('a later build refuses a newer file, a too-old file, and a broken upgrade step, in plain words, and changes nothing (360px)', async () => {
  // The build reads up to version 2.
  {
    const { context, page, errors } = await openPhone(360, { later: { version: 2, steps: [STEP_1] }, serviceWorkers: 'block' });
    await page.waitForSelector('[data-test="audit-status"]');
    const start = await fingerprint(page);
    const v3 = sample(); v3.version = 3;
    assert.equal(await importThrough(page, JSON.stringify(v3)), 'Import refused. Nothing was changed. This file was made by a newer version of Ospeli (export version 3); this app reads up to version 2. Update Ospeli on this device, then import the file again.');
    const v0 = sample(); v0.version = 0;
    assert.equal(await importThrough(page, JSON.stringify(v0)), 'Import refused. Nothing was changed. This file\'s export version (0) is older than this app can read (the oldest is version 1).');
    // A v1 file that was tampered with is still caught after the upgrade, by the usual checks.
    const bad = sample(); bad.audit[1].detail.count = 1;
    assert.match(await importThrough(page, JSON.stringify(bad)), /^Import refused\. Nothing was changed\. audit trail broken at entry 2/);
    const cut = sample(); cut.events.pop(); cut.events.splice(5, 1);
    assert.match(await importThrough(page, JSON.stringify(cut)), /sequence broken/);
    assert.deepEqual(await fingerprint(page), start, 'nothing on the device changed');
    await noSidewaysScroll(page);
    assert.deepEqual(errors, []);
    await context.close();
  }
  // A step that drops an event is not additive: the file is not read and the page says to report it.
  {
    const { context, page, errors } = await openPhone(360, { later: { version: 2, steps: ['1: (d) => ({ ...d, version: 2, events: d.events.slice(1) })'] }, serviceWorkers: 'block' });
    await page.waitForSelector('[data-test="audit-status"]');
    const start = await fingerprint(page);
    assert.equal(await importThrough(page, SAMPLE_TEXT), 'Import refused. Nothing was changed. The upgrade from version 1 is not additive, so the file was not read. Please report this.');
    assert.deepEqual(await fingerprint(page), start, 'nothing on the device changed');
    assert.deepEqual(errors, []);
    await context.close();
  }
  // A step that fails part way: the import is refused and the device keeps its data.
  {
    const { context, page, errors } = await openPhone(360, { later: { version: 2, steps: ["1: () => { throw new Error('the step could not read this file'); }"] }, serviceWorkers: 'block' });
    await page.waitForSelector('[data-test="audit-status"]');
    const start = await fingerprint(page);
    assert.match(await importThrough(page, SAMPLE_TEXT), /^Import refused\. Nothing was changed\./);
    assert.deepEqual(await fingerprint(page), start, 'nothing on the device changed');
    assert.deepEqual(errors, []);
    await context.close();
  }
});
