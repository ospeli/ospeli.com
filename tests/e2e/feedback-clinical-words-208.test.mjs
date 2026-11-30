// Issue #208 item 1 (Expert panel, 29 Nov): the log form said "It is passed to clinical review"
// when Ospeli passes nothing to anyone. The tick box, the record page's button and its question,
// and the words agents read now say it is only marked, and that Ospeli tells no one. Item 3: the themes
// board says feedback cards are not a survey.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { startApp, openPage, setRole } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-16T15:00:00.000Z';
const TELLS = /Ospeli tells no one/;

for (const width of [360, 390, 1280]) {
  test(`${width} px: the clinical care tick says it is a mark and that Ospeli tells no one (#208)`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: width < 500 ? 844 : 900, touch: width < 500, clock: CLOCK, path: '#/feedback' });
    await setRole(page, 'receptionist');
    await page.waitForSelector('.mod-feedback[data-role="receptionist"] [data-test="log-form"]');
    await page.locator('.fb-pick', { hasText: 'Complaint' }).click();
    const tick = page.locator('label.fb-check[for="fb-clinical"]');
    const words = await tick.textContent();
    assert.match(words, TELLS);
    assert.match(words, /pass it to clinical review the way your site does/);
    assert.doesNotMatch(words, /It is passed to clinical review/);
    assert.ok((await tick.boundingBox()).height >= 44);
    assert.ok(parseFloat(await tick.evaluate((n) => getComputedStyle(n.querySelector('span')).fontSize)) >= 15);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0);
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test('the record page button reads "Mark as passed to clinical review" and its question says Ospeli tells no one (#208)', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '#/feedback/queue' });
  await setRole(page, 'patient-liaison');
  await page.waitForSelector('[data-test="queue-list"] [data-record]');
  const id = await page.locator('[data-test="queue-list"] .fb-row:not(.is-clinical):not(.is-over)').first().getAttribute('data-record');
  await page.locator(`[data-record="${id}"]`).tap();
  await page.waitForSelector('[data-test="record"]');
  const ask = page.locator('[data-step-ask="clinical-review"]');
  assert.equal((await ask.textContent()).trim(), 'Mark as passed to clinical review');
  await ask.tap();
  assert.match(await page.locator('.fb-confirm').textContent(), TELLS);
  assert.deepEqual(errors, []);
  await context.close();
});

test('the words agents read say the clinical mark tells no one (#208)', () => {
  const cmds = JSON.parse(readFileSync(new URL('../../web/app/api/commands.json', import.meta.url), 'utf8'));
  const list = Array.isArray(cmds) ? cmds : cmds.commands;
  const log = list.find((c) => c.name === 'ospeli_experience_complaint_log');
  assert.match(JSON.stringify(log), TELLS);
});

for (const width of [360, 1280]) {
  test(`${width} px: the themes board says feedback cards are not a survey (#208 item 3)`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: width < 500 ? 844 : 900, touch: width < 500, clock: CLOCK, path: '#/feedback/themes' });
    await setRole(page, 'quality-lead');
    await page.waitForSelector('[data-test="ratings"]');
    const line = page.locator('[data-test="cards-not-survey"]');
    assert.match(await line.textContent(), /offered one and chose to answer, on a staff device\. Not a survey: do not compare services or months on this alone\./);
    if (width < 500) assert.ok(parseFloat(await line.evaluate((n) => getComputedStyle(n).fontSize)) >= 15);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0);
    assert.deepEqual(errors, []);
    await context.close();
  });
}

// Item 4: there is no clinical theme, so the board gives one count of the complaints and concerns
// marked for clinical review, worked out from the stored events. A count only, no detail.
for (const width of [360, 390, 1280]) {
  test(`${width} px: the themes board counts the complaints and concerns marked for clinical review (#208 item 4)`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: width < 500 ? 844 : 900, touch: width < 500, clock: CLOCK, path: '#/feedback/themes' });
    await setRole(page, 'quality-lead');
    await page.waitForSelector('[data-test="totals"]');
    const expected = await page.evaluate(async () => {
      const events = await window.ospeli.core.events();
      const now = Date.now();
      const since = now - 30 * 864e5;
      const received = new Map();
      for (const e of events) if (e.type === 'feedback.logged') received.set(e.subject, Date.parse(e.data?.receivedAt || e.at));
      const marked = new Set(events.filter((e) => e.type === 'feedback.clinical-review').map((e) => e.subject));
      return [...marked].filter((id) => received.has(id) && received.get(id) >= since && received.get(id) < now).length;
    });
    const line = page.locator('[data-test="clinical-marked"]');
    const words = (await line.textContent()).trim();
    assert.equal(words, `Of the complaints and concerns, ${expected} marked for clinical review.`);
    if (width < 500) assert.ok(parseFloat(await line.evaluate((n) => getComputedStyle(n).fontSize)) >= 15);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0);
    assert.deepEqual(errors, []);
    await context.close();
  });
}
