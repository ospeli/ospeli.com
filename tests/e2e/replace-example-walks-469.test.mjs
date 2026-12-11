// ospeli/ospeli#469 done_when 3 in the browser (pilot blocker; lean and hospitality re-reviews r11,
// 11 Dec 2026). The lost-desk route: a new phone opens on the made-up example (which holds the
// example's walks), takes the lost desk's backup with "Replace the example with this backup", then
// taps "Save weekly file". Before the fix that file carried the example's 22 walks, and the combining
// phone added them ("22 new walks … 2 maps added"), so its Monthly report showed a made-up before and
// after as the site's own. Now the file holds 0 walks and the combining phone adds no walk and no map.
// The desk's backup is made in Node from a made-up own set-up with one walk-in (patient codes only,
// made-up site names, clocks moved by hand). Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { writeFile, mkdtemp, readFile } from 'node:fs/promises';
import { startApp, openPage } from './helpers.mjs';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { ownDefaults, writeOwnSetup } from '../../web/app/core/own-setup.js';
import { TAP_GUARD_MS } from '../../web/app/modules/ui.js';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const DAY = '2026-11-10'; // a Tuesday
const T = (hhmm) => `${DAY}T${hhmm}:00.000Z`;
const read = (page) => page.waitForTimeout(TAP_GUARD_MS + 100);

// The lost desk: own set-up, one walk-in arrived at 09:00, then its backup (the Data page's export).
async function deskBackup(dir) {
  let t = Date.parse(T('07:00'));
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  const as = (role) => (n, input = {}) => runCommand(core, n, input, { type: 'human', role });
  await writeOwnSetup(core, ownDefaults(), { run: as('outpatient-manager') });
  const sessionId = (await as('clinic-receptionist')('ospeli_clinics_queue', {})).clinics.find((c) => c.service === 'general-medicine' && c.placeId === 'dept-own-1-consulting').sessionId;
  t = Date.parse(T('09:00'));
  await as('clinic-receptionist')('ospeli_clinics_add_here', { sessionId });
  t = Date.parse(T('09:30'));
  await core.recordExport('outpatient-manager');
  const file = path.join(dir, 'desk-backup.json');
  await writeFile(file, JSON.stringify(await core.exportData()));
  return file;
}

test('#469 done_when 3 at 390x844: backup over the example, Save weekly file: 0 walks; the combining phone adds no walk and no map', { timeout: 180000 }, async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ospeli-469-'));
  const backup = await deskBackup(dir);

  // R2: a new phone on the example.
  const r2 = await openPage(env, { path: '#/data', width: 390, height: 844, touch: true, clock: T('10:00'), example: 'polyclinic', locale: 'en-GB', timezoneId: 'UTC' });
  let weekFile;
  try {
    const { page } = r2;
    await page.waitForSelector('[data-test="audit-status"]');
    const exampleWalks = await page.evaluate(async () => ((await window.ospeli.core.getMeta('process-walks', null))?.walks || []).length);
    assert.ok(exampleWalks > 0, `the example phone holds the example's walks (${exampleWalks})`);
    await page.setInputFiles('#import-file', backup);
    await page.waitForSelector('[data-test="import-replace-box"]:not([hidden])');
    assert.match(await page.textContent('[data-test="import-replace-box"]'), /The example's made-up data is removed from this phone\./);
    await read(page);
    await page.locator('[data-test="import-replace-example"]').tap();
    await page.waitForFunction(() => /^Imported /.test(document.querySelector('[data-test="import-status"]').textContent));
    // done_when 2: the words are true of walks, maps and change marks too.
    assert.equal(await page.evaluate(async () => await window.ospeli.core.getMeta('process-walks', null)), null);
    assert.equal(await page.evaluate(async () => await window.ospeli.core.getMeta('process-maps', null)), null);

    // done_when 1: Save weekly file saves 0 walks (the backup's clinic taps still go).
    await page.evaluate(() => { location.hash = '#/me'; });
    await page.waitForFunction(() => document.documentElement.dataset.route === '#/me');
    await page.evaluate(() => { location.hash = '#/data'; });
    await page.waitForSelector('#main [data-test="week-save"]', { timeout: 30000 });
    await read(page);
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), page.locator('#main [data-test="week-save"]').tap()]);
    await page.waitForSelector('#main [data-test="week-status"][data-ok="true"]');
    const said = (await page.textContent('#main [data-test="week-status"]')).trim();
    assert.match(said, /^Saved 0 walks and [1-9]\d* clinic taps?\./, said);
    weekFile = path.join(dir, 'week-r2.json');
    const saved = JSON.parse(await readFile(await dl.path(), 'utf8'));
    assert.deepEqual(saved.walks?.maps ?? [], [], 'no map in the weekly file');
    await writeFile(weekFile, JSON.stringify(saved));
    assert.deepEqual(r2.errors, []);
  } finally { await r2.context.close(); }

  // M: the combining phone, set up as the site's own clinic, adds R2's weekly file.
  const m = await openPage(env, { width: 390, height: 844, touch: true, clock: T('08:20'), example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
  try {
    const { page } = m;
    await page.evaluate(() => { location.hash = '#/welcome/own'; });
    for (const step of ['sites', 'hours', 'clinics']) {
      await page.waitForSelector(`#main [data-test="own-step"][data-step="${step}"]`);
      await read(page); await page.locator('#main [data-test="own-next"]').tap();
    }
    await page.waitForSelector('#main [data-test="own-step"][data-step="limit"]');
    await read(page); await page.locator('#main [data-test="own-finish"]').tap();
    await page.waitForFunction(() => /^#\/clinics/.test(document.documentElement.dataset.route || '') && document.documentElement.dataset.ready === 'true', null, { timeout: 60000 });
    await page.clock.setFixedTime(new Date(T('11:00')));
    await page.evaluate(() => { location.hash = '#/data'; });
    await page.waitForSelector('#main [data-test="week-pool"]', { timeout: 30000 });
    await page.setInputFiles('[data-test="week-file"]', weekFile);
    await page.waitForFunction(() => (document.querySelector('[data-test="week-status"]')?.textContent || '').length > 0);
    const added = (await page.textContent('[data-test="week-status"]')).trim();
    assert.match(added, /Clinic taps: [1-9]\d* new clinic taps?/, added);
    assert.doesNotMatch(added, /[1-9]\d* new walks?|maps? added/, `no walk and no map added: ${added}`);
    const walked = await page.evaluate(async () => ((await window.ospeli.core.getMeta('process-maps', null))?.maps || []).filter((x) => /Clinic visit \((Central|Riverside)\)/.test(x.name || '')).length);
    assert.equal(walked, 0, 'no example map on the combining phone');
    assert.deepEqual(m.errors, []);
  } finally { await m.context.close(); }
});
