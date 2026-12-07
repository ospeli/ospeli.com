// Pilot pack P24 (ospeli/ospeli#361) in the browser: on the Example Polyclinic, one tap on the Data
// page saves the month as a CSV file on the device. done_when: the export opens in a spreadsheet with
// the same totals as P18. The download is caught, read back as a spreadsheet reads it, and its
// figures for each site and both sites are compared with clinicMeasures() worked out here from the
// stored log, with the Clinic day's own catalogue. A walk (from a walks file) and an action are added
// first, so every part of the file has something in it. The button is a 44 px target with 15 px
// text, and nothing runs off the side at 360, 390 or 1280 px. Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { writeFile, readFile, mkdtemp, mkdir } from 'node:fs/promises';
import { startApp, openPage } from './helpers.mjs';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { walkFileFrom } from '../../web/app/core/walk-pool.js';
import { OWNER_CSV_HEAD, MEASURE_ROWS } from '../../web/app/core/owner-export.js';
import { readLikeASpreadsheet } from '../unit/csv-read.mjs';

const SHOTS = process.env.OSPELI_SHOTS || null;
const CLOCK = '2026-11-28T18:00:00Z'; // late November: most of the month's clinics are in the record
const MONTH = '2026-11';

let env; let walkFile;
before(async () => {
  env = await startApp();
  // One synthetic walk in November, on a phone with no screen, saved as a walks file.
  let t = Date.parse('2026-11-12T09:00:00.000Z');
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  const who = { type: 'human', role: 'ops-manager' };
  const tap = (name, input = {}) => runCommand(core, name, input, who);
  await tap('ospeli_walks_start', { title: 'Clinic visit', guidanceSeen: true });
  for (const [i, [wait, work, name, role]] of [[120, 180, 'Checked in at reception', 'Reception'], [900, 240, 'Seen by a doctor', 'Doctor']].entries()) {
    t += wait * 1000; await tap('ospeli_walks_step_start'); t += work * 1000; await tap('ospeli_walks_step_done');
    await tap('ospeli_walks_step_name', { name, role }); void i;
  }
  await tap('ospeli_walks_finish');
  const dir = await mkdtemp(path.join(os.tmpdir(), 'owner-export-'));
  walkFile = path.join(dir, 'walks.json');
  await writeFile(walkFile, JSON.stringify((await walkFileFrom(core, who)).file));
});
after(async () => { await env.close(); });

for (const [width, height] of [[360, 800], [390, 844], [1280, 860]]) {
  test(`done_when (#361) at ${width} px: the month saved from the Data page opens in a spreadsheet with the same totals as P18`, async () => {
    const { context, page, errors } = await openPage(env, { path: '#/data', width, height, touch: width < 1000, clock: CLOCK, example: 'polyclinic', department: 'outpatients', locale: 'en-GB', timezoneId: 'UTC' });
    await page.waitForSelector('[data-test="owner-export"]');
    // A walk and an action in the month.
    await page.setInputFiles('[data-test="walks-file"]', walkFile);
    await page.waitForFunction(() => /new walk/.test(document.querySelector('[data-test="walks-status"]').textContent));
    await page.evaluate(async () => {
      const { runCommand } = await import('/app/core/commands.js');
      await runCommand(window.ospeli.core, 'ospeli_actions_create', { title: 'Open the second check-in window at 08:30, "early"', ownerRole: 'outpatient-manager', source: { kind: 'walk', id: 'map001-1' } }, { type: 'human', role: 'outpatient-manager' });
    });

    const card = page.locator('[data-test="owner-export-card"]');
    assert.equal(await page.locator('[data-test="owner-month"]').inputValue(), MONTH, 'this month is the one tap');
    const btn = card.locator('[data-test="owner-export"]');
    const box = await btn.boundingBox();
    assert.ok(box.height >= 44, `button is ${box.height} px tall`);
    assert.ok(parseFloat(await btn.evaluate((b) => getComputedStyle(b).fontSize)) >= 15, 'text at least 15 px');
    assert.ok((await page.locator('[data-test="owner-month"]').boundingBox()).height >= 44, 'the month list is a 44 px target');
    assert.equal(await card.locator('[data-test="owner-report"]').count(), 0, 'no monthly report step until the report exists (P19)');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth) <= 0, 'no sideways scroll');

    const [dl] = await Promise.all([page.waitForEvent('download'), btn.click()]);
    assert.equal(dl.suggestedFilename(), `ospeli-month-${MONTH}.csv`);
    const text = (await readFile(await dl.path())).toString('utf8');
    const rows = readLikeASpreadsheet(text);
    assert.deepEqual(rows[0], OWNER_CSV_HEAD);
    const col = Object.fromEntries(OWNER_CSV_HEAD.map((h, i) => [h, i]));

    // P18 from the stored log, as the Clinic day works it out.
    const want = await page.evaluate(async (month) => {
      const { clinicMeasures } = await import('/app/core/clinic-measures.js');
      const { slotCatalogue } = await import('/app/core/slots.js');
      const p = await import('/app/modules/clinics/commands.js');
      const { currentWords } = await import('/app/core/model.js');
      const core = window.ospeli.core;
      const [events, ents] = await Promise.all([core.events(), core.listEntities()]);
      const off = ents.find((e) => e.type === 'site' && e.utcOffsetMinutes != null)?.utcOffsetMinutes ?? 0;
      const from = Date.parse(`${month}-01T00:00:00.000Z`) - off * 60e3; const to = Date.parse('2026-12-01T00:00:00.000Z') - off * 60e3;
      const m = clinicMeasures(events, { from, to, entities: ents, offsetMinutes: off, catalogue: slotCatalogue([{ id: p.id, SESSION_TYPES: p.SESSION_TYPES, SLOT_TYPES: p.SLOT_TYPES, NO_SHOW_GRACE_MINUTES: p.NO_SHOW_GRACE_MINUTES }], null) });
      const sites = ents.filter((e) => e.type === 'site');
      return [...sites.map((s) => [currentWords(s.name), m.bySite[s.id]]), ['Both sites', m.both]];
    }, MONTH);
    assert.equal(want.length, 3, 'two sites and both');
    assert.ok(want[2][1].seen > 0 && want[2][1].missed > 0, 'the month has clinic activity');
    for (const [site, m] of want) {
      for (const { field, measure } of MEASURE_ROWS) {
        const r = rows.find((x) => x[col.Part] === 'Clinic measures' && x[col.Site] === site && x[col.Measure] === measure);
        assert.ok(r, `${site}: ${measure}`);
        assert.equal(r[col.Value] === '' ? null : Number(r[col.Value]), m[field], `${site}: ${measure} is the P18 figure`);
      }
    }
    assert.ok(rows.some((r) => r[col.Part] === 'Walk' && r[col.Measure] === 'Waiting' && r[col.Value] === '1020'), 'the November walk: 2 + 15 min waiting');
    assert.ok(rows.some((r) => r[col.Part] === 'Action' && r[col.What].endsWith(': Open the second check-in window at 08:30, "early"') && r[col.Value] === 'Open'), 'the action, quotes and comma intact');
    assert.doesNotMatch(text, /\bpc-\d|\bapt-\d|\bses-\d|P\d{2,} /, 'patients only as counts');
    assert.match(await page.innerText('[data-test="owner-status"]'), /^Saved ospeli-month-2026-11\.csv on this device/);

    if (SHOTS) { await mkdir(SHOTS, { recursive: true }); await card.scrollIntoViewIfNeeded(); await page.screenshot({ path: `${SHOTS}/owner-export-${width}.png` }); }
    assert.deepEqual(errors, []);
    await context.close();
  });
}
