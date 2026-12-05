// Emergency department (ospeli/ospeli#307, for #266): at 390 px on a touch phone, offline, the
// charge nurse marks a patient "Left for the ward" by mistake, waits past the 5 s Undo hold, finds
// the patient under "Left in the last 30 minutes" and puts them back in one tap. The card returns
// at "Bed asked for" with its minutes from the first arrival, the counts come back, and the log
// keeps the "Left", the close and the new reopening. Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-12-04T15:00:00Z';
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

test('390 px touch, offline: "Left for the ward" by mistake, past the hold, "Put back" brings the card back', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, touch: true, clock: CLOCK });
  await setRole(page, 'ae-nic');
  await page.evaluate(() => { location.hash = '#/ed/board'; });
  await page.waitForFunction(() => document.querySelector('.ed')?.dataset.screen === 'board' && document.querySelector('[data-test="counts"]'));
  await context.setOffline(true);
  const count = (k) => page.locator(`[data-count="${k}"] b`).textContent().then(Number);
  const inBefore = await count('in');
  await page.tap('[data-test="new-arrival"]');
  await page.tap('[data-test="arrival"] [data-mode="walk-in"]');
  await page.tap('[data-test="add-arrival"]');
  await page.waitForFunction((n) => Number(document.querySelector('[data-count="in"] b')?.textContent) === n + 1, inBefore);
  const code = await page.evaluate(async () => (await window.ospeli.core.events({ type: 'code.opened' })).at(-1).subject);
  const card = page.locator(`.ed-card[data-code="${code}"]`);
  const tapStage = async (stage) => {
    await card.locator(`[data-stage="${stage}"]`).first().tap();
    await page.clock.runFor(6000);
    await page.waitForFunction(([c, s]) => document.querySelector(`.ed-card[data-code="${c}"]`)?.dataset.stage === s, [code, stage]);
  };
  await tapStage('ed.triaged');
  await tapStage('ed.seen');
  await tapStage('ed.decision-admit');
  await tapStage('ed.bed-asked');
  const bedBefore = await count('bed');
  // The slip: "Left for the ward", and the hold passes.
  await card.locator('[data-stage="ed.departed"]').first().tap();
  await page.clock.runFor(8000);
  await page.waitForFunction((c) => !document.querySelector(`.ed-card[data-code="${c}"]`), code);
  assert.equal(await count('bed'), bedBefore - 1, 'gone from the counts');
  const row = page.locator(`[data-test="recently-left"] li[data-code="${code}"]`);
  await row.waitFor();
  assert.match(await page.locator('[data-test="recently-left"] h2').textContent(), /Left in the last 30 minutes/);
  assert.match(await row.textContent(), /Left for the ward/);
  const put = row.locator('[data-test="put-back"]');
  assert.match(await put.textContent(), /^Put back /, 'plain words');
  const box = await put.boundingBox();
  assert.ok(box.height >= 44, 'a touch target of at least 44 px');
  assert.ok(await noSideways(page) <= 0);
  // One tap puts the patient back.
  await put.scrollIntoViewIfNeeded();
  await put.tap();
  await page.waitForFunction((c) => document.querySelector(`.ed-card[data-code="${c}"]`)?.dataset.stage === 'ed.bed-asked', code);
  assert.equal(await count('bed'), bedBefore, 'back in the counts');
  assert.equal(await page.locator(`[data-test="recently-left"] li[data-code="${code}"]`).count(), 0, 'off the recently left list');
  assert.match(await card.locator('.ed-facts').textContent(), /Waiting for a bed/);
  const log = await page.evaluate(async (c) => (await window.ospeli.core.events({})).filter((e) => e.subject === c).map((e) => [e.type, e.data?.stage || e.data?.reason || null]), code);
  assert.deepEqual(log.slice(-3), [['code.stage', 'ed.departed'], ['code.closed', 'Episode finished'], ['code.reopened', 'Closed by mistake']], 'the Left and the close stay; one new event');
  assert.ok(await noSideways(page) <= 0);
  assert.deepEqual(errors, []);
  await context.close();
});
