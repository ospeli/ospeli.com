// ospeli/ospeli#435 item 2: "On the way. Saved. Undo" was gone after a reload, though the Undo window
// was still open; the only way back was "Hand back this job", which records something else. The time
// the phone took the job is now kept with the job it holds, so a reload inside the window offers Undo
// again, Undo still undoes, and after the window there is none, as before. Synthetic example data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole, waitUntil } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-10T14:00:00Z';
const onJobs = async (page, role) => {
  await page.waitForFunction((r) => { const x = document.querySelector('.sup'); return x && x.dataset.role === r && x.dataset.screen === 'jobs'; }, role, { timeout: 30e3 });
};
const lastType = (page, id) => page.evaluate(async (t) => (await window.ospeli.core.events({ subject: t })).at(-1).type, id);

test('#435 item 2 at 390 px: the porter takes a job, the page reloads inside the Undo window, Undo is still there and still undoes', { timeout: 120e3 }, async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '#/support' });
  await setRole(page, 'porter');
  await waitUntil(page, async (r) => (await window.ospeli.core.getMeta('role')) === r, 'porter');
  await page.evaluate(() => { location.hash = '#/support/jobs'; });
  await onJobs(page, 'porter');
  const card = page.locator('[data-test="next-job"]');
  await card.waitFor();
  assert.equal(await card.getAttribute('data-mode'), 'next');
  const id = await card.getAttribute('data-task');
  await page.locator('[data-test="main-action"]').tap();
  await page.waitForFunction((t) => { const c = document.querySelector('[data-test="next-job"]'); return c && c.dataset.mode === 'mine' && c.dataset.task === t; }, id);
  await page.locator('[data-test="undo"]').waitFor();

  // Reload about a second later, inside the window.
  await page.clock.fastForward(1000);
  await page.reload();
  await page.waitForSelector('html[data-ready="true"]');
  await onJobs(page, 'porter');
  await page.waitForFunction((t) => { const c = document.querySelector('[data-test="next-job"]'); return c && c.dataset.mode === 'mine' && c.dataset.task === t; }, id);
  assert.equal(await page.locator('[data-test="undo"]').count(), 1, 'Undo is offered again after the reload, inside its window');
  await page.locator('[data-test="undo"]').tap();
  await page.waitForFunction((t) => { const c = document.querySelector('[data-test="next-job"]'); return c && c.dataset.mode === 'next'; }, id);
  assert.notEqual(await lastType(page, id), 'task.started', 'the start was undone');
  assert.deepEqual(errors, []);
  await context.close();
});

test('#435 item 2 at 390 px: after the Undo window a reload offers no Undo, as before', { timeout: 120e3 }, async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '#/support' });
  await setRole(page, 'porter');
  await waitUntil(page, async (r) => (await window.ospeli.core.getMeta('role')) === r, 'porter');
  await page.evaluate(() => { location.hash = '#/support/jobs'; });
  await onJobs(page, 'porter');
  const card = page.locator('[data-test="next-job"]');
  await card.waitFor();
  const id = await card.getAttribute('data-task');
  await page.locator('[data-test="main-action"]').tap();
  await page.waitForFunction((t) => { const c = document.querySelector('[data-test="next-job"]'); return c && c.dataset.mode === 'mine' && c.dataset.task === t; }, id);
  await page.clock.fastForward(15000);
  await page.reload();
  await page.waitForSelector('html[data-ready="true"]');
  await onJobs(page, 'porter');
  await page.waitForFunction((t) => { const c = document.querySelector('[data-test="next-job"]'); return c && c.dataset.mode === 'mine' && c.dataset.task === t; }, id);
  assert.equal(await page.locator('[data-test="undo"]').count(), 0, 'no Undo after the window');
  assert.deepEqual(errors, []);
  await context.close();
});
