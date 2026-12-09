// ospeli/ospeli#423: the monthly report's Part 5 ("What we will do next") is a real action.
// Seen in review: an 83-character sentence was cut to 80 on save and print, and its action had an
// owner role but no due date and no walk-again date, so it never reached anyone's Now.
// done_when:
//   1. Saving the sentence fills in (editable) a due date and a walk-again date; the CSV row has both.
//   2. Typing past 80 characters shows "N characters too long" and does not save a cut sentence.
//   3. The action shows on its owner role's Now on its due date (as #385 does for walk actions).
// The default dates are the walk action form's (#326: result-action.js DUE_DAYS, AGAIN_DAYS), one rule.
// Example Polyclinic's month of example data (synthetic data only); the page's clock is pinned.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp, openPage, setRole } from './helpers.mjs';
import { walkIt, WALK1 } from './result-seed.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-12-08T14:20:00Z'; // Tuesday 8 December, 10:20 at the example site (UTC-4)
const TODAY = '2026-12-08';
const SHOTS = process.env.SHOTS_DIR || null;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const LONG = 'Open the second desk window at 08:15 on clinic mornings; walk again in mid January.';
const SHORT = 'Open the second desk window at 08:15 on clinic mornings';
const flat = (s) => (s || '').replace(/\s+/g, ' ').trim();
const addDays = (ymd, n) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);

async function open(width, height) {
  const o = await openPage(env, { width, height, touch: width < 1000, clock: CLOCK, example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
  await setRole(o.page, 'outpatient-manager');
  await o.page.evaluate(() => { location.hash = '#/month-report?month=2026-11'; });
  await o.page.waitForSelector('[data-test="month-report"] [data-part="action"] #mr-sentence');
  return o;
}
const reportActions = (page) => page.evaluate(async () => {
  const { runCommand } = await import('/app/core/commands.js');
  return (await runCommand(window.ospeli.core, 'ospeli_actions_list', { sourceKind: 'report', sourceId: 'month-202611', format: 'detailed' }, { type: 'human', role: 'outpatient-manager' })).actions;
});
// RFC 4180, as the owner export's test reads it (owner-export-361.test.mjs; not imported, so its tests do not run twice).
function parseCsv(text) {
  const rows = []; let row = []; let f = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c;
    } else if (c === '"' && f === '') q = true;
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

test('done_when 2 (#423): past 80 characters says "N characters too long" and saves nothing cut', async () => {
  assert.equal(LONG.length, 83);
  const { context, page, errors } = await open(390, 844);
  await page.locator('#mr-sentence').pressSequentially(LONG);
  // Nothing typed is cut off in the box.
  assert.equal(await page.inputValue('#mr-sentence'), LONG, 'the box keeps all 83 characters');
  await page.waitForFunction(() => /3 characters too long/.test(document.querySelector('[data-test="mr-count"]')?.textContent || ''));
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/next-action-too-long-390.png`, fullPage: true });
  await page.click('[data-test="mr-save"]');
  await page.waitForFunction(() => /3 characters too long/.test(document.querySelector('[data-part="action"] [role="alert"]')?.textContent || ''));
  assert.deepEqual(await reportActions(page), [], 'no cut sentence saved');
  assert.equal(await page.locator('[data-test="mr-saved"]').count(), 0);
  // One character too long is said in the singular.
  await page.fill('#mr-sentence', 'x'.repeat(81));
  await page.waitForFunction(() => /^1 character too long/.test(document.querySelector('[data-test="mr-count"]')?.textContent || ''));
  // At 80 or fewer the warning goes and the sentence saves whole.
  await page.fill('#mr-sentence', SHORT);
  await page.waitForFunction(() => !/too long/.test(document.querySelector('[data-test="mr-count"]')?.textContent || ''));
  await page.click('[data-test="mr-save"]');
  await page.waitForSelector('[data-test="mr-saved"]');
  assert.equal((await page.innerText('[data-test="mr-saved"]')).trim(), SHORT);
  assert.deepEqual(errors, []);
  await context.close();
});

test('done_when 1 (#423): saving fills in a due date and a walk-again date a person can change; the CSV row has both', async () => {
  const { context, page, errors } = await open(1280, 900);
  // The walk action form's own dates rule (#421, core/actions.js actionDates), not a second one, with
  // the pilot window of a map walked this month (none still running on 8 Dec: the seed's pilot began 5 Nov).
  const want = await page.evaluate(async (today) => {
    const { actionDates } = await import('/app/core/actions.js');
    const { pilotFirstWalk, monthBounds } = await import('/app/modules/monthly-report.js');
    const core = window.ospeli.core;
    const [ents, maps] = await Promise.all([core.listEntities(), core.getMeta('process-maps', null)]);
    const off = ents.find((e) => e.type === 'site').utcOffsetMinutes;
    const b = monthBounds('2026-11', off);
    const firstWalk = pilotFirstWalk(maps?.maps || [], { from: b.from, to: b.to, today, offsetMinutes: off });
    return { firstWalk, ...actionDates({ today, firstWalk }) };
  }, TODAY);
  const { DUE_DAYS, AGAIN_DAYS } = await page.evaluate(async () => { const m = await import('/app/modules/result-action.js'); return { DUE_DAYS: m.DUE_DAYS, AGAIN_DAYS: m.AGAIN_DAYS }; });
  assert.equal(want.firstWalk, null, 'no pilot still running on 8 Dec');
  assert.equal(want.due, addDays(TODAY, DUE_DAYS));
  assert.equal(want.again, addDays(TODAY, AGAIN_DAYS));
  assert.equal(await page.inputValue('[data-test="mr-due"]'), want.due, 'due date filled in');
  assert.equal(await page.inputValue('[data-test="mr-again"]'), want.again, 'walk-again date filled in');
  // Labelled, so a person knows what each date is.
  assert.match(flat(await page.innerText('[data-part="action"] .mr-form')), /Due by.*Walk again by/);
  // A walk-again date before the due date is refused, in plain words, and nothing is saved.
  await page.fill('#mr-sentence', SHORT);
  await page.fill('[data-test="mr-due"]', '2026-12-15');
  await page.fill('[data-test="mr-again"]', '2026-12-14');
  await page.click('[data-test="mr-save"]');
  await page.waitForFunction(() => /walk-again date is before the due date/i.test(document.querySelector('[data-part="action"] [role="alert"]')?.textContent || ''));
  assert.deepEqual(await reportActions(page), []);
  // A person changes the dates; they are kept.
  await page.fill('[data-test="mr-again"]', '2027-01-12');
  await page.click('[data-test="mr-save"]');
  await page.waitForSelector('[data-test="mr-saved"]');
  const [a] = await reportActions(page);
  assert.equal(a.title, SHORT);
  assert.equal(a.ownerRole, 'outpatient-manager');
  assert.equal(a.dueDate, '2026-12-15');
  assert.equal(a.checkBy, '2027-01-12');
  assert.match(flat(await page.innerText('[data-part="action"]')), /Due 15 Dec 2026.*walk again by 12 Jan 2027/i);
  // Changing the sentence later keeps and can move the dates.
  await page.click('[data-test="mr-change"]');
  assert.equal(await page.inputValue('[data-test="mr-due"]'), '2026-12-15');
  assert.equal(await page.inputValue('[data-test="mr-again"]'), '2027-01-12');
  await page.fill('[data-test="mr-due"]', '2027-01-20');
  await page.fill('[data-test="mr-again"]', '2027-02-03');
  await page.click('[data-test="mr-save"]');
  await page.waitForSelector('[data-test="mr-saved"]');
  const [b] = await reportActions(page);
  assert.equal(b.id, a.id, 'the same action');
  assert.equal(b.dueDate, '2027-01-20');
  assert.equal(b.checkBy, '2027-02-03');

  // The owner's CSV: the Actions row has both dates.
  await page.evaluate(() => { location.hash = '#/data'; });
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), page.click('[data-test="month-csv"]')]);
  const file = join(tmpdir(), `next-action-423-${process.pid}.csv`);
  await download.saveAs(file);
  const s = sections(parseCsv(readFileSync(file).toString('utf8').slice(1)));
  const row = s.Actions.rows.find((r) => r.Action === a.id);
  assert.ok(row, `the action is in the CSV: ${JSON.stringify(s.Actions.rows.map((r) => r.Action))}`);
  assert.equal(row.What, SHORT);
  assert.equal(row['Owner (role)'], 'Outpatient manager');
  assert.equal(row.Due, '2027-01-20');
  assert.equal(row['Walk again by'], '2027-02-03');
  assert.deepEqual(errors, []);
  await context.close();
});

test('with #421: inside a running pilot the sentence\'s walk-again date is on or before the pilot\'s last day', async () => {
  // A map first walked on 10 Nov (day 1 of its pilot; last day 7 Dec), the sentence typed on 25 Nov.
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, path: '#/process', locale: 'en-GB', timezoneId: 'UTC', clock: '2026-11-10T09:00:00Z', department: 'imaging' });
  await walkIt(page, WALK1);
  await page.clock.setSystemTime(new Date('2026-11-25T09:00:00Z'));
  await setRole(page, 'ops-manager');
  await page.evaluate(() => { location.hash = '#/month-report?month=2026-11'; });
  await page.waitForSelector('[data-part="action"] #mr-sentence');
  const want = await page.evaluate(async () => {
    const { actionDates, localDate } = await import('/app/core/actions.js');
    const { pilotFirstWalk, monthBounds } = await import('/app/modules/monthly-report.js');
    const core = window.ospeli.core;
    const [ents, maps] = await Promise.all([core.listEntities(), core.getMeta('process-maps', null)]);
    const off = ents.find((e) => e.type === 'site').utcOffsetMinutes;
    const today = localDate(core.now(), off);
    const b = monthBounds('2026-11', off);
    const firstWalk = pilotFirstWalk(maps?.maps || [], { from: b.from, to: b.to, today, offsetMinutes: off });
    return { today, firstWalk, ...actionDates({ today, firstWalk }) };
  });
  assert.equal(want.firstWalk, '2026-11-10', `a pilot is running on ${want.today}`);
  assert.equal(want.again, '2026-12-07', 'the pilot\'s last day, before 14 days on (9 Dec)');
  assert.ok(want.again <= want.pilotEnd, `walk again ${want.again} on or before the pilot's last day ${want.pilotEnd}`);
  assert.ok(want.due < want.again && want.due >= want.today);
  assert.equal(await page.inputValue('[data-test="mr-due"]'), want.due);
  assert.equal(await page.inputValue('[data-test="mr-again"]'), want.again);
  assert.deepEqual(errors, []);
  await context.close();
});

test('done_when 3 (#423): on its due date the action is on its owner role\'s Now, and not on another role\'s', async () => {
  const { context, page, errors } = await open(390, 844);
  await page.fill('#mr-sentence', SHORT);
  await page.fill('[data-test="mr-due"]', '2026-12-15');
  await page.click('[data-test="mr-save"]');
  await page.waitForSelector('[data-test="mr-saved"]');
  const [a] = await reportActions(page);
  // 15 December, 10:20 at the site: the due date.
  await page.clock.setSystemTime(new Date('2026-12-15T14:20:00Z'));
  const goNow = async () => {
    await page.evaluate(() => { location.hash = '#/process'; });
    await page.evaluate(() => { location.hash = '#/home'; });
    await page.waitForSelector('[data-test="now-needs"]');
    await page.waitForFunction(() => !document.querySelector('[data-counting]'));
  };
  await goNow();
  const item = page.locator(`[data-test="my-action"][data-action="${a.id}"]`);
  await item.waitFor({ timeout: 5000 }).catch(() => {});
  assert.equal(await item.count(), 1, 'the action is on the owner role\'s Now');
  assert.match(flat(await item.textContent()), /Due today/);
  assert.match(flat(await item.textContent()), new RegExp(SHORT));
  const done = item.locator('[data-test="my-action-done"]');
  assert.equal(await done.count(), 1, 'Done is one tap away');
  assert.ok((await done.boundingBox()).height >= 44);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/next-action-now-390.png` });
  // Another role's Now does not show it.
  await setRole(page, 'clinic-receptionist');
  await goNow();
  assert.equal(await page.locator(`[data-test="my-action"][data-action="${a.id}"]`).count(), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

for (const [width, height] of [[360, 800], [390, 844], [1280, 900]]) {
  test(`${width} px (#423): the Part 5 form fits, 44 px targets, text at least 15 px`, async () => {
    const { context, page, errors } = await open(width, height);
    await page.locator('#mr-sentence').fill(LONG);
    await page.waitForFunction(() => /too long/.test(document.querySelector('[data-test="mr-count"]')?.textContent || ''));
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0, 'no sideways scroll');
    const form = await page.evaluate(() => {
      const f = document.querySelector('[data-part="action"] .mr-form');
      const els = [...f.querySelectorAll('*')].filter((e) => e.getClientRects().length);
      return {
        small: els.filter((e) => ['INPUT', 'BUTTON', 'SELECT', 'A'].includes(e.tagName) && e.getBoundingClientRect().height < 44).map((e) => e.outerHTML.slice(0, 80)),
        tiny: els.filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && parseFloat(getComputedStyle(e).fontSize) < 15).map((e) => e.outerHTML.slice(0, 80)),
        wide: els.filter((e) => e.getBoundingClientRect().right > window.innerWidth + 0.5).map((e) => e.outerHTML.slice(0, 80)),
      };
    });
    assert.deepEqual(form, { small: [], tiny: [], wide: [] });
    if (SHOTS) await page.locator('[data-part="action"]').screenshot({ path: `${SHOTS}/next-action-form-${width}.png` });
    assert.deepEqual(errors, []);
    await context.close();
  });
}
