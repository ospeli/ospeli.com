// ospeli/ospeli#463 (design audit 10 Dec 2026, imaging, outpatient CT), in the browser on a phone.
// At Example Polyclinic, Imaging walks an outpatient CT visit. During the wait before "Scan" the
// scanner is held up: "Mark a moment" opens the same reason chips as "What stopped it?", and one tap
// on "Room or equipment" keeps it. The Result, Copy as text and the CSV carry the reason beside the
// wait. Journey for Imaging says where a scanner hold-up goes, and Engineering lets imaging staff
// report a fault. Synthetic walk only; the page's clock is pinned and moved by the test.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { startApp, openPage, setRole, assertFitsFirstScreen, placesOf, inViewWhy, assertShownInView } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const ME = { type: 'human', role: 'radiographer' };
const run = (page, name, input = {}) => page.evaluate(async ([n, i, me]) => {
  const { runCommand } = await import('./core/commands.js');
  return runCommand(window.ospeli.core, n, i, me);
}, [name, input, ME]);
const flat = (s) => (s || '').replace(/\s+/g, ' ').trim();
const shot = async (page, name) => { if (process.env.OSPELI_SHOTS) await page.screenshot({ path: `${process.env.OSPELI_SHOTS}/${name}.png` }); };
// This test's walk: the one titled "Outpatient CT" (the example site may hold walks of its own).
const stored = (page) => page.evaluate(async () => ((await window.ospeli.core.getMeta('process-walks'))?.walks || []).filter((x) => x.title === 'Outpatient CT').slice(-1));
const routed = (page, hash) => page.waitForFunction((h) => document.documentElement.dataset.route === h, hash);
const tick = (page, s) => page.clock.fastForward(s * 1000);
const open = (o = {}) => openPage(env, { width: 390, height: 844, touch: true, path: '#/process', locale: 'en-GB', timezoneId: 'UTC', clock: '2026-12-10T14:00:00Z', example: 'polyclinic', department: 'imaging', ...o });

// The imaging list up to the wait before "Scan" (list step 6): "Arrived" is one tap, then four steps.
async function upToScan(page) {
  await run(page, 'ospeli_walks_start', { title: 'Outpatient CT', guidanceSeen: true, department: 'imaging' });
  await tick(page, 20); await run(page, 'ospeli_walks_step_start', { listStep: 1 });
  for (const n of [2, 3, 4, 5]) { await tick(page, 40); await run(page, 'ospeli_walks_step_start', { listStep: n }); await tick(page, 60); await run(page, 'ospeli_walks_step_done'); }
}
// What is on the screen of the walk: the main button and the reason row, inside the window.
const placed = (page) => page.evaluate(() => {
  const chips = [...document.querySelectorAll('[data-test="walk-reason"] button')].map((b) => { const x = b.getBoundingClientRect(); return [b.textContent.trim(), Math.round(x.height), Math.round(x.width)]; });
  const texts = [...document.querySelectorAll('[data-test="walk-bar"] *')].filter((e) => e.children.length === 0 && e.textContent.trim() && e.getClientRects().length).map((e) => parseFloat(getComputedStyle(e).fontSize));
  return { chips, minText: Math.min(...texts), sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth };
});

test('390x844, Imaging at Example Polyclinic: a wait carries "Room or equipment" in two taps, and the Result, Copy as text and the CSV say it beside the wait', async () => {
  const { context, page, errors } = await open();
  await upToScan(page);
  await page.goto(`${env.appUrl}#/process/walk`);
  await routed(page, '#/process/walk');
  await page.waitForFunction(() => document.querySelector('[data-test="walk-main"]')?.textContent.trim() === 'Scan starts');
  await tick(page, 70);
  let taps = 0;
  assert.equal(await page.locator('[data-test="walk-reason"]').count(), 0, 'no reason row before the note: the wait is shorter than two minutes');
  await page.tap('[data-test="walk-wait-note"]'); taps += 1;
  await page.waitForSelector('[data-test="walk-reason"][data-of="open"]');
  // Noting the time alone still works as before: the count, still waiting, nothing to name.
  assert.equal(flat(await page.textContent('[data-test="walk-wait-noted"]')), '1 moment marked');
  assert.equal(await page.getAttribute('[data-test="walk"]', 'data-state'), 'waiting');
  // The same chips as "What stopped it?": the one list of operations reasons.
  const chips = await page.locator('[data-test="walk-reason"][data-of="open"] [data-reason]').evaluateAll((bs) => bs.map((b) => b.dataset.reason));
  assert.deepEqual(chips, ['others-ahead', 'staff-busy', 'room-equipment', 'information', 'approval', 'transport', 'could-not-tell']);
  const l = await placed(page);
  await assertShownInView(page.locator('[data-test="walk-main"]'), 'the main button stays on the screen');
  assert.ok(l.chips.every(([, h, w]) => h >= 44 && w >= 44), `every chip is 44 px or more (${JSON.stringify(l.chips)})`);
  assert.ok(l.minText >= 15, `text in the bar is 15 px or more (${l.minText})`);
  assert.ok(l.sideways <= 0, 'no sideways scroll');
  await shot(page, 'wait-reason-463-chips-390');
  await page.tap('[data-test="walk-reason"][data-of="open"] [data-reason="room-equipment"]'); taps += 1;
  await page.waitForSelector('[data-test="walk-reason-line"]');
  assert.ok(taps <= 2, `at most two taps (${taps})`);
  assert.equal(flat(await page.innerText('[data-test="walk-reason-line"]')), 'Seemed to wait for: Room or equipment Change reason');
  let [w] = await stored(page);
  assert.equal(w.waitReason, 'room-equipment', 'kept with the wait that is under way');
  assert.equal(w.waitNotes.length, 1);
  // The scan starts: the reason goes with the step the wait was before, and no second question is put.
  await tick(page, 87);
  await page.tap('[data-test="walk-main"]');
  await page.waitForFunction(() => document.querySelector('[data-test="walk-main"]')?.textContent.trim() === 'Scan done');
  assert.equal(await page.locator('[data-test="walk-reason"]').count(), 0, 'the wait already has its reason: not asked again');
  [w] = await stored(page);
  assert.equal(w.current.waitReason, 'room-equipment');
  assert.equal(w.waitReason, undefined);
  await tick(page, 300); await run(page, 'ospeli_walks_step_done');
  await tick(page, 30); await run(page, 'ospeli_walks_step_start', { listStep: 7 }); await tick(page, 60); await run(page, 'ospeli_walks_step_done');
  await tick(page, 20); await run(page, 'ospeli_walks_step_start', { listStep: 8 });
  const out = await run(page, 'ospeli_walks_finish', { namesConfirmed: true });
  const mapId = out.mapId || out.map?.id;
  assert.ok(mapId, `the walk made a map (${JSON.stringify(Object.keys(out))})`);

  await page.goto(`${env.appUrl}#/process/${mapId}`);
  await page.waitForSelector('[data-test="result-table"]', { state: 'attached' });
  const result = flat(await page.innerText('[data-test="result-panel"]'));
  assert.match(result, /2 min 3\d s before “Scan”[^.]*\.? ?[^.]*Room or equipment/i, `the Result names the reason beside the wait: ${result.slice(0, 400)}`);
  await page.evaluate(() => { window.__copied = null; navigator.clipboard.writeText = async (t) => { window.__copied = t; }; });
  await page.tap('[data-test="result-copy"]');
  const copied = await page.waitForFunction(() => window.__copied).then((x) => x.jsonValue());
  assert.match(copied, /\n6\. Scan \(Imaging staff\): wait 2 min 3\d s [^\n]*room or equipment/i, `Copy as text says the reason on the Scan row: ${copied}`);
  const [dl] = await Promise.all([page.waitForEvent('download'), page.tap('[data-test="result-csv"]')]);
  const csv = (await readFile(await dl.path(), 'utf8')).replace(/^﻿/, '');
  const [head, ...rows] = csv.trimEnd().split('\r\n');
  const col = head.split('","').findIndex((c) => /wait reason/.test(c));
  const scan = rows.find((r) => r.includes('"Scan"'));
  assert.ok(col > 0 && scan, 'a wait reason column and a Scan row');
  assert.equal(scan.split('","')[col], 'Room or equipment', 'the CSV carries the reason on the Scan row');
  assert.deepEqual(errors, []);
  await context.close();
});

test('360x740: with the reason chips open after "Mark a moment", the main button and "carries on" stay on the screen; noting alone keeps no reason', async () => {
  const { context, page, errors } = await open({ width: 360, height: 740 });
  await upToScan(page);
  await page.goto(`${env.appUrl}#/process/walk`);
  await routed(page, '#/process/walk');
  await page.waitForFunction(() => document.querySelector('[data-test="walk-main"]')?.textContent.trim() === 'Scan starts');
  await tick(page, 30);
  await page.tap('[data-test="walk-wait-note"]');
  await page.waitForSelector('[data-test="walk-reason"][data-of="open"]');
  const l = await placed(page);
  await assertShownInView(page.locator('[data-test="walk-main"]'), 'the main button is on the screen');
  await assertShownInView(page.locator('[data-test="walk-wait-note"]'), '"Mark a moment" is still on the screen');
  for (const c of await placesOf(page.locator('[data-test="walk-reason"] button'))) assert.equal(inViewWhy(c), '', `every chip is on the screen: "${c.what}" (${JSON.stringify(l.chips)})`);
  assert.ok(l.sideways <= 0, 'no sideways scroll');
  assert.match(await page.getAttribute('[data-test="walk-wait-note"]', 'aria-label'), /The wait carries on\./);
  assert.equal(flat(await page.textContent('[data-test="walk-status"]')), 'Moment marked. The wait carries on.', 'the screen reader is told the wait carries on');
  await shot(page, 'wait-reason-463-chips-360');
  // Skipped: "Not now" closes the reasons, and the scan starts with no reason kept, as before.
  await page.tap('[data-test="walk-reason-skip"]');
  await page.waitForFunction(() => !document.querySelector('[data-test="walk-reason"]'));
  assert.equal(flat(await page.textContent('[data-test="walk-status"]')), 'No reason kept. The wait carries on.');
  await tick(page, 40);
  await page.tap('[data-test="walk-main"]');
  await page.waitForFunction(() => document.querySelector('[data-test="walk-main"]')?.textContent.trim() === 'Scan done');
  const [w] = await stored(page);
  assert.equal(w.current.waitReason, undefined, 'no tap keeps nothing');
  assert.equal(w.current.waitNotes.length, 1, 'the note is kept as before');
  assert.deepEqual(errors, []);
  await context.close();
});

test('390x844, Imaging at Example Polyclinic: Journey says where a scanner hold-up goes; Engineering lets imaging staff report a fault', async () => {
  const { context, page, errors } = await open({ path: '#/journey' });
  await routed(page, '#/journey');
  await page.waitForSelector('[data-test="journey"]');
  const chip = await page.locator('[data-test="journey-spine"] .j-chip[data-module="diagnostics"]').count();
  const note = await page.locator('[data-test="journey-dept-note"]').count() ? flat(await page.textContent('[data-test="journey-dept-note"]')) : '';
  assert.ok(chip > 0 || note === 'Imaging at Example Polyclinic: walks only. Imaging equipment faults go to Engineering.', `an imaging chip or the one-line note (${note || 'none'})`);
  if (note) {
    const box = await page.locator('[data-test="journey-dept-note"]').boundingBox();
    assertFitsFirstScreen(box, 844, 'the line is on the first screen');
    assert.equal(await page.getAttribute('[data-test="journey-dept-note"] a', 'href'), '#/engineering');
  }
  await shot(page, 'wait-reason-463-journey-390');
  await setRole(page, 'radiographer');
  await page.goto(`${env.appUrl}#/engineering`);
  await routed(page, '#/engineering');
  await page.waitForSelector('[data-test="wo-queue"]');
  assert.equal(await page.locator('text=can see the queue but not report faults').count(), 0, 'imaging staff are not told they cannot report');
  const faults = () => page.evaluate(async () => (await window.ospeli.core.events()).filter((e) => e.type === 'asset.fault-reported' && e.subject === 'asset-ultrasound-1'));
  const was = (await faults()).length;
  await page.selectOption('#f-loc', 'dept-central-ultrasound');
  await page.waitForFunction(() => [...document.querySelectorAll('#f-asset option')].some((o) => o.value === 'asset-ultrasound-1'));
  await page.selectOption('#f-asset', 'asset-ultrasound-1');
  // Night 26 attack pass: imaging staff are offered their own equipment only, never the consulting rooms' sinks, lights or AC.
  const offered = await page.evaluate(() => [...document.querySelectorAll('#f-loc option')].map((o) => o.value));
  assert.deepEqual(offered, ['dept-central-ultrasound'], 'only places that hold imaging equipment are offered');
  // #434: Fault starts on "Choose…"; the radiographer picks one, as a person must before Report fault is live.
  await page.selectOption('#f-fault', { index: 1 });
  await page.tap('[data-cmd="ospeli_workorders_report_fault"]');
  await page.waitForFunction(() => /WO-|reported|Reported/i.test(document.querySelector('[data-test="report-status"]')?.textContent || ''));
  const made = await faults();
  assert.equal(made.length, was + 1, 'one more work order for the ultrasound machine');
  assert.equal(made.at(-1).actorRole, 'radiographer');
  await shot(page, 'wait-reason-463-engineering-390');
  assert.deepEqual(errors, []);
  await context.close();
});
