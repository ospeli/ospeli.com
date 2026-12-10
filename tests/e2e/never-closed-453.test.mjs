// ospeli/ospeli#453 in the browser (lean re-review r7, 9 Dec): "Left before being seen" counts only a
// close someone tapped, so a 0 can mean "nobody left" or "nobody closed the visits". The monthly report
// part 4 and the owner CSV (site rows and week rows) now say "Never closed: N" beside it: visits still
// Arrived at a clinic that has ended, never called in or closed. Words and counts only; Ospeli closes
// nothing for anyone, and no stored data changes.
// A Clinic receptionist adds 1 walk-in on Monday 9 Nov and nothing else is tapped.
// (1) Tuesday 08:30: the November report's part 4 says "Never closed: 1" and the line "1 visit was
//     never closed, so Left before being seen may be too low."; the owner CSV has a "Never closed"
//     column with 1 in that site's row and in its week row.
// (2) The manager closes it as Left before being seen on Clinic day for Monday: the report says Left
//     before being seen 1 and Never closed: 0, and the line is gone; the CSV row says 0.
// 390x844, the own setup's made-up site names, patient codes only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp, openPage, setRole } from './helpers.mjs';
import { TAP_GUARD_MS } from '../../web/app/modules/ui.js';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const MON = '2026-11-09';
const TUE = '2026-11-10';
const MONTH = '2026-11';
const at = (d, hhmm) => new Date(`${d}T${hhmm}:00.000Z`);

// RFC 4180, as in export-month-403 (not imported: importing a test file would run its tests too).
function parseCsv(text) {
  const rows = []; let row = []; let f = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"' && f === '') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\r' && text[i + 1] === '\n') { /* the \n ends the record */ }
    else if (c === '\n') { row.push(f); rows.push(row); row = []; f = ''; }
    else f += c;
  }
  if (f !== '' || row.length) { row.push(f); rows.push(row); }
  return rows;
}
function sections(rows) {
  const out = {}; let cur = null;
  for (const r of rows) {
    if (r.length === 1 && r[0] === '') { cur = null; continue; }
    if (!cur) { cur = { header: null, rows: [] }; out[r[0]] = cur; continue; }
    if (!cur.header) cur.header = r; else cur.rows.push(Object.fromEntries(cur.header.map((k, i) => [k, r[i]])));
  }
  return out;
}

const go = async (page, hash, sel) => {
  await page.evaluate(() => { location.hash = '#/me'; });
  await page.waitForFunction(() => document.documentElement.dataset.route === '#/me');
  await page.evaluate((x) => { location.hash = x; }, hash);
  await page.waitForFunction((x) => document.documentElement.dataset.route === x.split('?')[0] && document.documentElement.dataset.ready === 'true', hash);
  if (sel) await page.waitForSelector(sel, { timeout: 30000 });
};
const reloadAt = async (page, when) => {
  await page.clock.setSystemTime(when);
  await page.reload();
  await page.waitForSelector('html[data-ready="true"]');
};
async function saveCsv(page) {
  await go(page, '#/data');
  await page.waitForSelector('[data-test="month-pick"] option', { state: 'attached', timeout: 30000 });
  await page.selectOption('[data-test="month-pick"]', MONTH);
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), page.click('[data-test="month-csv"]')]);
  const file = join(tmpdir(), `never-closed-453-${process.pid}-${Date.now()}.csv`);
  await download.saveAs(file);
  return sections(parseCsv(readFileSync(file, 'utf8').slice(1)));
}
const partFour = async (page) => {
  await go(page, `#/month-report?month=${MONTH}`, '[data-test="month-report"] [data-part="left"] [data-site="both"] dd');
  return (await page.innerText('[data-test="month-report"] [data-part="left"]')).replace(/\s+/g, ' ');
};

test('#453: a visit never closed after its clinic ended is counted beside Left before being seen in the report and the owner CSV', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: at(MON, '07:00'), example: 'polyclinic', department: null, locale: 'en-GB', timezoneId: 'UTC' });
  try {
    // The clinic's own setup (as Welcome's "Finish setup"), then the desk's Monday: 1 walk-in, never called or closed.
    await page.evaluate(async () => {
      const core = window.ospeli.core;
      const { runCommand } = await import('/app/core/commands.js');
      const own = await import('/app/core/own-setup.js');
      await core.reset('outpatient-manager');
      await own.writeOwnSetup(core, own.ownDefaults(), { offsetMinutes: 0, run: (n, i) => runCommand(core, n, i, { type: 'human', role: 'outpatient-manager' }) });
      await core.setMeta('role', 'clinic-receptionist');
      await core.setMeta('department', 'outpatients');
    });
    await reloadAt(page, at(MON, '09:00'));
    const desk = (name, input) => page.evaluate(async ([n, i]) => {
      const { runCommand } = await import('/app/core/commands.js');
      return runCommand(window.ospeli.core, n, i, { type: 'human', role: 'clinic-receptionist' });
    }, [name, input]);
    const PLACE = 'dept-own-1-consulting';
    const sessionId = (await desk('ospeli_clinics_queue', {})).clinics.find((c) => c.service === 'general-medicine' && c.placeId === PLACE).sessionId;
    const a = await desk('ospeli_clinics_add_here', { sessionId });
    const site = await page.evaluate(async (pid) => {
      const ents = await window.ospeli.core.listEntities();
      const byId = new Map(ents.map((e) => [e.id, e]));
      let e = byId.get(pid);
      while (e && e.type !== 'site') e = byId.get(e.parentId);
      return { id: e.id, name: e.name };
    }, PLACE);

    // (1) Tuesday morning: Monday's clinic has ended and the walk-in was never closed.
    await reloadAt(page, at(TUE, '08:30'));
    await setRole(page, 'outpatient-manager');
    const p4 = await partFour(page);
    assert.match(p4, /Never closed: 1/, `part 4: ${p4}`);
    assert.match(await page.innerText(`[data-test="mr-never-closed"] [data-site="${site.id}"]`), /Never closed: 1/);
    assert.equal((await page.innerText('[data-test="mr-never-line"]')).trim(), '1 visit was never closed, so Left before being seen may be too low.');
    assert.equal((await page.innerText(`[data-part="left"] [data-site="${site.id}"] dd`)).trim(), '0', 'Left before being seen is still 0: nothing was closed for anyone');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0, 'no sideways scroll (report)');

    let s = await saveCsv(page);
    const cm = s['Clinic measures'];
    assert.ok(cm.header.includes('Never closed'), `site rows header: ${cm.header.join(', ')}`);
    assert.equal(cm.header.indexOf('Never closed'), cm.header.length - 1, 'the new column is at the row\'s end');
    const row = cm.rows.find((r) => r.Site === site.name);
    assert.ok(row, `a row for ${site.name}`);
    assert.equal(row['Never closed'], '1');
    assert.equal(row['Left before being seen'], '0');
    const wk = s['Clinic measures by week'];
    assert.ok(wk.header.includes('Never closed'), `week rows header: ${wk.header.join(', ')}`);
    const monWeek = wk.rows.find((r) => r.Site === site.name && r.From <= MON && r.To >= MON);
    assert.ok(monWeek, 'a week row holding Monday');
    assert.equal(monWeek['Never closed'], '1');

    // (2) The manager closes it as Left before being seen on Clinic day for Monday.
    await go(page, `#/clinics/summary/${MON}`, '[data-test="close-out"]');
    await page.waitForTimeout(TAP_GUARD_MS + 100);
    await page.locator(`[data-test="close-out"] li[data-appointment="${a.appointmentId}"]`).getByRole('button', { name: 'Left before being seen' }).click();
    await page.waitForSelector(`[data-test="close-out"] li[data-appointment="${a.appointmentId}"][data-state="closed"]`, { timeout: 30000 });

    const p4b = await partFour(page);
    assert.equal((await page.innerText(`[data-part="left"] [data-site="${site.id}"] dd`)).trim(), '1', 'Left before being seen 1');
    assert.match(p4b, /Never closed: 0/, `part 4 after closing: ${p4b}`);
    assert.doesNotMatch(p4b, /Never closed: [1-9]/);
    assert.equal(await page.locator('[data-test="mr-never-line"]').count(), 0, 'no "never closed" line once it is closed');

    s = await saveCsv(page);
    const row2 = s['Clinic measures'].rows.find((r) => r.Site === site.name);
    assert.equal(row2['Never closed'], '0');
    assert.equal(row2['Left before being seen'], '1');
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});
