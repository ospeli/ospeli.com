// Week-4 rehearsal as a script (build panel decision, 26 Dec 2026, item 3 step 4). Evidence level: a
// scripted browser run on the pilot build, NOT people in role. Three phones at 360x640 on touch, each with
// its own browser profile, the clock pinned to Mon 18 to Mon 25 Jan 2027 (phones set to UTC):
// the site lead's phone (the combining phone) and the two desk phones that one person carries to cover both
// sites. It replays the week-3 rehearsal's situations (docs/pilot/sim/week-3.md: the Second site's file
// added twice, the Main site's file late until Monday 09:00) and the six cases of ospeli/ospeli#497, and
// checks what the app shows against what the staff docs (RUNBOOK.md, TRAINING-10-MINUTES.md) say should
// happen. Made-up patients only (codes, no names), the own set-up's default site names. Nothing here
// decides anything clinical; it reads what the screens say.
// The tests share the three phones and run in order (node:test runs one file's tests one after another).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole } from './helpers.mjs';
import { TAP_GUARD_MS } from '../../web/app/modules/ui.js';

const W = 360; const H = 640;
const at = (day, hhmm) => new Date(`2027-01-${day}T${hhmm}:00.000Z`);
const MON = '18'; const FRI = '22'; const NEXT_MON = '25';

let env; let lead; let deskMain; let deskSecond;
const seen = {}; // what the set-up screens showed, read in before() and checked in the tests
const files = {}; // weekly files saved on the desk phones: { path, name, words }

const read = (page) => page.waitForTimeout(TAP_GUARD_MS + 100);
const tap = async (page, loc) => { await read(page); await loc.first().tap(); };
const phone = () => openPage(env, { width: W, height: H, touch: true, clock: at(MON, '07:00'), example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
const onClinics = (page) => page.waitForFunction(() => /^#\/clinics/.test(document.documentElement.dataset.route || '') && document.documentElement.dataset.ready === 'true', null, { timeout: 60000 });
const onQueue = (page) => page.waitForFunction(() => /^#\/clinics(\/queue)?$/.test(document.documentElement.dataset.route || '') && document.documentElement.dataset.ready === 'true'
  && !!document.querySelector('#main .cl[data-screen="queue"] [data-test="clinic"]'), null, { timeout: 60000 });
const go = async (page, hash, sel) => {
  await page.evaluate(() => { location.hash = '#/me'; });
  await page.waitForFunction(() => document.documentElement.dataset.route === '#/me');
  await page.evaluate((x) => { location.hash = x; }, hash);
  await page.waitForFunction((x) => document.documentElement.dataset.route === x.split('?')[0] && document.documentElement.dataset.ready === 'true', hash, { timeout: 60000 });
  if (sel) await page.waitForSelector(sel, { timeout: 30000 });
};
// A new day: the phone's clock moves on and the app is opened again, as staff do each morning.
const dayAt = async (page, when) => {
  await page.clock.setSystemTime(when);
  await page.reload();
  await page.waitForSelector('html[data-ready="true"]');
};
const words = (page, sel) => page.locator(sel).first().innerText().then((x) => x.replace(/\s+/g, ' ').trim());
const eventCount = (page) => page.evaluate(async () => (await window.ospeli.core.events()).length);
const noErrors = (x) => assert.deepEqual(x.errors.filter((e) => !/favicon/.test(e)), []);

async function saveWeekly(page) {
  await go(page, '#/data', '#main [data-test="week-save"]');
  await page.evaluate(() => { const s = document.querySelector('#main [data-test="week-status"]'); s.textContent = ''; delete s.dataset.ok; });
  await read(page);
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), page.locator('#main [data-test="week-save"]').tap()]);
  await page.waitForFunction(() => (document.querySelector('#main [data-test="week-status"]')?.textContent || '').length > 0, null, { timeout: 30000 });
  return { path: await dl.path(), name: dl.suggestedFilename(), words: await words(page, '#main [data-test="week-status"]') };
}
// The lead adds a phone's weekly file on the Data page (Combine the week). Answers what the card says.
async function addWeekly(page, file) {
  await go(page, '#/data', '#main [data-test="week-add"]');
  await page.evaluate(() => { const s = document.querySelector('#main [data-test="week-status"]'); s.textContent = ''; delete s.dataset.ok; });
  await page.setInputFiles('#main [data-test="week-file"]', file);
  await page.waitForFunction(() => (document.querySelector('#main [data-test="week-status"]')?.textContent || '').trim().length > 0, null, { timeout: 30000 });
  const el = page.locator('#main [data-test="week-status"]');
  return { words: (await el.textContent()).trim(), ok: await el.getAttribute('data-ok') };
}
const fileRows = (page) => page.locator('#main [data-test="week-file-row"]').evaluateAll((rs) => rs.map((r) => ({
  text: r.textContent.replace(/\s+/g, ' ').trim(), stale: r.dataset.stale, old: !!r.querySelector('[data-test="week-file-old"]') })));

// The desk's own taps, on its own screen (as tests/e2e/sim-screen-taps-488).
const rowCodes = (page) => page.locator('#main .cl-row[data-code]').evaluateAll((rs) => rs.map((r) => r.dataset.code));
async function walkIn(page, site, label) {
  const before = new Set(await rowCodes(page));
  await tap(page, page.locator('#main [data-test="add-here"]'));
  await page.waitForSelector('#main [data-test="add-panel"]');
  const clinic = page.locator('#main [data-test="add-clinic"][data-service="general-medicine"]', { hasText: site });
  assert.equal(await clinic.count(), 1, `${label}: one General medicine clinic at the ${site} site`);
  await tap(page, clinic);
  await tap(page, page.locator('#main [data-test="add-walk-in"]'));
  let fresh = [];
  for (let i = 0; i < 50 && !fresh.length; i++) { fresh = (await rowCodes(page)).filter((c) => !before.has(c)); if (!fresh.length) await page.waitForTimeout(200); }
  assert.equal(fresh.length, 1, `${label}: one new row on the queue`);
  const appointment = await page.locator(`#main .cl-row[data-code="${fresh[0]}"]`).getAttribute('data-appointment');
  return { code: fresh[0], appointment };
}
const row = (page, p) => page.locator(`#main .cl-row[data-code="${p.code}"]`);
const stateIs = (page, p, s) => page.waitForFunction(([c, st]) => document.querySelector(`#main .cl-row[data-code="${c}"]`)?.dataset.state === st, [p.code, s], { timeout: 15000 });
async function callIn(page, p) { await tap(page, row(page, p).locator('[data-test="main-action"]')); await stateIs(page, p, 'called'); }
async function leftUnseen(page, p) {
  await tap(page, row(page, p).locator('[data-test="left"] > summary'));
  await tap(page, row(page, p).getByRole('button', { name: 'Yes, left before being seen' }));
  await page.waitForFunction((c) => { const r = document.querySelector(`#main .cl-row[data-code="${c}"]`); return !r || r.dataset.state === 'cancelled'; }, p.code, { timeout: 15000 });
}
const at2 = async (page, day, hhmm) => { await page.clock.setSystemTime(at(day, hhmm)); await read(page); };

before(async () => {
  env = await startApp();
  [lead, deskMain, deskSecond] = [await phone(), await phone(), await phone()];

  // Mon 18 Jan, before clinic. The site lead's phone is set up by hand (the defaults), then saves its
  // set-up-only weekly file (RUNBOOK 2.1, #462).
  const lp = lead.page;
  await lp.evaluate(() => { location.hash = '#/welcome/own/sites'; });
  for (const step of ['sites', 'hours', 'clinics']) {
    await lp.waitForSelector(`#main [data-test="own-step"][data-step="${step}"]`);
    await tap(lp, lp.locator('#main [data-test="own-next"]'));
  }
  await lp.waitForSelector('#main [data-test="own-step"][data-step="limit"]');
  await tap(lp, lp.locator('#main [data-test="own-finish"]'));
  await onClinics(lp);
  await setRole(lp, 'outpatient-manager');
  files.leadSetup = await saveWeekly(lp);

  // Each desk phone: Set up your own clinic > Take the set-up from a weekly file > the lead's file.
  // The last step (long-wait check-in) is read as it opens, then Finish setup.
  for (const [key, d] of [['main', deskMain], ['second', deskSecond]]) {
    const p = d.page;
    await p.evaluate(() => { location.hash = '#/welcome/own/sites'; });
    await p.waitForSelector('#main [data-test="own-step"][data-step="sites"]');
    await read(p);
    const [chooser] = await Promise.all([p.waitForEvent('filechooser'), p.locator('#main [data-test="own-from-pick"]').tap()]);
    await chooser.setFiles(files.leadSetup.path);
    await p.waitForSelector('#main [data-test="own-step"][data-step="limit"]');
    seen[key] = {
      pressed: await p.$$eval('#main [data-test="own-limit"][aria-pressed="true"]', (b) => b.map((x) => x.dataset.minutes)),
      summary: (await p.textContent('#main [data-test="own-summary-limit"]')).trim(),
      fromFile: await p.locator('#main [data-test="own-limit-from-file"]').count() ? await words(p, '#main [data-test="own-limit-from-file"]') : null,
    };
    await tap(p, p.locator('#main [data-test="own-finish"]'));
    await onClinics(p);
    await setRole(p, 'clinic-receptionist');
  }
});
after(async () => {
  for (const x of [lead, deskMain, deskSecond]) await x?.context.close().catch(() => {});
  await env?.close();
});

test('#497 item 6 (set-up\'s last step): a desk phone set up from the lead\'s file opens the long-wait step on Off, as the lead\'s file says, and keeps it', async () => {
  // TRAINING / RUNBOOK 2.1: "check the long-wait step says Off", leave it as the lead's file says.
  for (const key of ['main', 'second']) {
    assert.deepEqual(seen[key].pressed, ['off'], `${key} desk: Off is picked`);
    assert.equal(seen[key].summary, 'Off', `${key} desk: the summary says Off`);
    assert.match(seen[key].fromFile || '', /weekly file: Off\./, `${key} desk: the step says Off came from the lead's file`);
  }
  for (const d of [deskMain, deskSecond]) {
    const limit = await d.page.evaluate(async () => {
      const { waitLimitOf, WAIT_LIMIT_SET } = await import('./modules/clinics/logic.js');
      return waitLimitOf(await window.ospeli.core.events({ type: WAIT_LIMIT_SET }), null);
    });
    assert.equal(limit, null, 'after Finish setup the desk phone has the long-wait check-in Off');
  }
});

test('#497 item 3 (set-up check route): each desk saves a set-up-only file; the lead\'s phone says each set-up matches and adds nothing', async () => {
  // RUNBOOK 2.6: each phone taps Save weekly file with nothing tapped; the site lead adds every file on
  // the combining phone; each must say "… Its set-up matches this phone's set-up. Nothing was changed."
  // Where each phone puts its file (the "set-up check" folder on the site's stick) is paper, not a screen.
  assert.match(files.leadSetup.words, /^Saved the set-up only: no walks and no clinic taps yet\. Send it to the other phones/);
  await lead.page.clock.setSystemTime(at(MON, '07:30'));
  for (const [key, d] of [['main', deskMain], ['second', deskSecond]]) {
    await d.page.clock.setSystemTime(at(MON, '07:30'));
    files[`${key}Setup`] = await saveWeekly(d.page);
    assert.match(files[`${key}Setup`].words, /^Saved the set-up only: no walks and no clinic taps yet\./, `${key} desk: ${files[`${key}Setup`].words}`);
  }
  const n = await eventCount(lead.page);
  for (const key of ['main', 'second']) {
    const r = await addWeekly(lead.page, files[`${key}Setup`].path);
    assert.equal(r.ok, 'true', r.words);
    assert.equal(r.words, 'No walks and no clinic taps in this file. Its set-up matches this phone\'s set-up. Nothing was changed.', `${key} desk's set-up check`);
  }
  assert.equal(await eventCount(lead.page), n, 'the set-up check adds nothing to the lead\'s phone');
  for (const x of [lead, deskMain, deskSecond]) noErrors(x);
});

test('#497 item 3, the desk\'s words: a desk phone\'s set-up-only save tells the desk to give the file to the site lead', { skip: 'ospeli/ospeli#512: on the pilot build a Clinic receptionist phone says "Send it to the other phones…", the lead\'s words, where RUNBOOK 2.6 sends the file to the site lead' }, () => {
  for (const key of ['main', 'second']) assert.match(files[`${key}Setup`].words, /Give it to the site lead for the set-up check\.$/);
});

// The Friday clinic. P numbers here are the app's own codes; MAIN and SECOND hold what the desk tapped.
const MAIN = {}; const SECOND = {};

test('#497 items 4 and 5 (someone else takes the patient in; one desk covering two sites): Friday tapped on two desk phones', { timeout: 10 * 60e3 }, async () => {
  const m = deskMain.page; const s = deskSecond.page;
  for (const p of [m, s]) { await dayAt(p, at(FRI, '08:00')); await go(p, '#/clinics/queue'); await onQueue(p); }

  // One person carries both desk phones (RUNBOOK 4.2, #497 item 5): each site's patients on that site's own phone.
  await at2(m, FRI, '08:05'); MAIN.p1 = await walkIn(m, 'Main', 'Main P1');
  await at2(s, FRI, '08:06'); SECOND.p1 = await walkIn(s, 'Second', 'Second P1');
  assert.match(await words(m, '#main [data-test="clinic"] h2'), /Main site/, 'the Main site phone shows the Main site clinic');
  assert.match(await words(s, '#main [data-test="clinic"] h2'), /Second site/, 'the Second site phone shows the Second site clinic');
  await at2(m, FRI, '08:10'); MAIN.p2 = await walkIn(m, 'Main', 'Main P2');
  await at2(m, FRI, '08:15'); MAIN.p3 = await walkIn(m, 'Main', 'Main P3');
  await at2(m, FRI, '08:20'); await callIn(m, MAIN.p1);
  await at2(s, FRI, '08:25'); await callIn(s, SECOND.p1);
  // #497 item 4: the nurse fetched Main P2 at 08:30 while the desk was busy and told the desk at once;
  // the desk taps Call in then, 2 min late (RUNBOOK 4.2, nurses and doctors). The wait runs to that tap.
  await at2(m, FRI, '08:32'); await callIn(m, MAIN.p2);
  assert.equal(await words(m, `#main .cl-row[data-code="${MAIN.p2.code}"] .cl-st`), 'With the clinician since 08:32 (waited 22 min)');
  await at2(s, FRI, '08:40'); SECOND.p2 = await walkIn(s, 'Second', 'Second P2');
  await at2(s, FRI, '08:50'); await callIn(s, SECOND.p2);
  await at2(s, FRI, '09:00'); SECOND.p3 = await walkIn(s, 'Second', 'Second P3');
  await at2(s, FRI, '09:30'); await leftUnseen(s, SECOND.p3);
  // Main P3: a doctor saw the patient and nobody tapped Call in.

  // At close (after the clinic's 16:00 end) the desk closes every open row on Clinic day as "Seen, no
  // times" (RUNBOOK 4.3): called-in rows keep their call time, so their wait still counts; Main P3
  // (#497 item 4, nobody tapped Call in) has no call time, so that wait is not known and is left out.
  const closeAll = async (page, rows) => {
    await go(page, '#/clinics/summary', '[data-test="close-out"]');
    assert.match(await words(page, '[data-test="close-out"]'), new RegExp(`Still open \\(${rows.length}\\)`));
    for (const p of rows) {
      await tap(page, page.locator(`[data-test="close-out"] li[data-appointment="${p.appointment}"] [data-test="seen-no-times"]`));
      await page.waitForSelector(`[data-test="close-out"] li[data-appointment="${p.appointment}"][data-state="closed"]`, { timeout: 30000 });
    }
    await page.waitForFunction(() => /All closed/.test(document.querySelector('[data-test="close-out"]')?.textContent || ''), null, { timeout: 30000 });
  };
  await m.clock.setSystemTime(at(FRI, '16:05'));
  await closeAll(m, [MAIN.p1, MAIN.p2, MAIN.p3]);
  await go(m, '#/clinics/summary', '#main .cl-sm-col[data-site="site-own-1"] [data-measure="wait"]');
  const col = '#main .cl-sm-col[data-site="site-own-1"]';
  assert.match(await words(m, `${col} [data-measure="wait"] [data-test="sm-sub"]`), /^Median of 2 patients called in\./);
  assert.equal(await words(m, `${col} [data-test="sm-no-times"]`), '1 seen with no times, left out of the wait.');
  // The Second site's phone: its two called-in rows; P3 left before being seen is already closed.
  await s.clock.setSystemTime(at(FRI, '16:05'));
  await closeAll(s, [SECOND.p1, SECOND.p2]);
  for (const x of [deskMain, deskSecond]) noErrors(x);
});

test('#497 item 5 (#493): at close the two desk phones save weekly files of different names, each naming its site', async () => {
  for (const [key, d] of [['main', deskMain], ['second', deskSecond]]) {
    await d.page.clock.setSystemTime(at(FRI, '16:10'));
    files[key] = await saveWeekly(d.page);
    assert.match(files[key].words, /^Saved 0 walks and \d+ clinic taps\. Send the file to the phone that combines the week\.$/, `${key}: ${files[key].words}`);
  }
  assert.equal(files.main.name, 'ospeli-week-2027-01-22-main-site-clinic-receptionist.json');
  assert.equal(files.second.name, 'ospeli-week-2027-01-22-second-site-clinic-receptionist.json');
});

test('week-3 situation "a file added twice" and #497 item 1 (doubled-file words): Friday 16:30, the Second site file added twice adds nothing the second time', async () => {
  assert.ok(files.second?.path, 'needs the Second site\'s weekly file from the test before');
  const lp = lead.page;
  await dayAt(lp, at(FRI, '16:30'));
  const first = await addWeekly(lp, files.second.path);
  assert.equal(first.ok, 'true', first.words);
  const added = /Clinic taps: (\d+) new clinic taps?, 0 already here\./.exec(first.words);
  assert.ok(added && Number(added[1]) > 0, `the first add: ${first.words}`);
  assert.equal(Number(added[1]), Number(/and (\d+) clinic taps/.exec(files.second.words)[1]), 'the lead adds every tap the desk saved');
  const n = await eventCount(lp);
  // RUNBOOK 4.5 "No doubles": "… 0 new clinic taps, N already here. Nothing was changed."
  const again = await addWeekly(lp, files.second.path);
  assert.equal(again.ok, 'true', again.words);
  assert.match(again.words, new RegExp(`Clinic taps: 0 new clinic taps, ${added[1]} already here\\. Nothing was changed\\.$`));
  assert.equal(await eventCount(lp), n, 'the same file twice adds nothing');
  // The Main site's file is not in yet: the card lists only the Second site's phone (RUNBOOK 4.5).
  const rows = await fileRows(lp);
  assert.equal(rows.length, 1, JSON.stringify(rows));
  assert.match(rows[0].text, /^Second site/);
  assert.match(await words(lp, '#main [data-test="week-files"]'), /A phone that tapped this week and is not listed is not counted\./);
  noErrors(lead);
});

test('week-3 situation "late combine" and #497 item 2 (late file, no change marked): the Main site\'s Friday file added Monday 09:00 adds cleanly and is not called old', async () => {
  assert.ok(files.main?.path, 'needs the Main site\'s weekly file from the earlier test');
  const lp = lead.page;
  await dayAt(lp, at(NEXT_MON, '09:00'));
  // No change is marked on any walk (RUNBOOK 4.5: a late file may be added Monday when no change was marked).
  await go(lp, '#/month-report?month=2027-01', '#main [data-part="before-after"]');
  assert.match(await words(lp, '#main [data-part="before-after"]'), /No change marked on a walk map yet\./);
  const late = await addWeekly(lp, files.main.path);
  assert.equal(late.ok, 'true', late.words);
  assert.match(late.words, /Clinic taps: \d+ new clinic taps?, 0 already here\.$/);
  assert.doesNotMatch(late.words, /Nothing was changed/);
  // #494: a Friday file added on Monday morning is the right one; the card must not say to ask for a newer one.
  const rows = await fileRows(lp);
  const main = rows.find((r) => /^Main site/.test(r.text));
  assert.ok(main, `the Main site's file is listed: ${JSON.stringify(rows)}`);
  assert.equal(main.stale, 'false', main.text);
  assert.equal(main.old, false, main.text);
  assert.doesNotMatch(main.text, /Ask that phone for a newer file/);

  // The month, both sites, after the late file (one desk, two phones, each numbering from P1: #493).
  // Main: P1, P2 called in, P3 seen with no times = 3 seen. Second: P1, P2 called in = 2 seen, P3 left.
  await go(lp, '#/month-report?month=2027-01', '#main [data-part="seen"]');
  const fig = (part, site) => words(lp, `#main [data-part="${part}"] [data-site="${site}"] dd`);
  assert.deepEqual([await fig('seen', 'site-own-1'), await fig('seen', 'site-own-2'), await fig('seen', 'both')], ['3', '2', '5'], 'Patients seen: Main / Second / Both');
  assert.deepEqual([await fig('left', 'site-own-1'), await fig('left', 'site-own-2'), await fig('left', 'both')], ['0', '1', '1'], 'Left before being seen: Main / Second / Both');
  assert.match(await words(lp, '#main [data-test="mr-never-closed"]'), /Main site: Never closed: 0; Second site: Never closed: 0/);
  noErrors(lead);
});

test('#497 item 4, a patient nobody tapped and with no row: no screen in the pilot build', { skip: 'RUNBOOK 4.2: with no row, nothing is added late; the desk writes the P number on the paper list and the lead writes it in the pilot log. Paper only, nothing to tap.' }, () => {});
