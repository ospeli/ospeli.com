// ospeli/ospeli#437: "ready" and "drawn" mean settled. Now fills its lower cards after the first
// frame (#427) and Both sites now draws again half a second after a batch of events; a page that
// says it is ready, or drawn, has finished both and reads nothing more by itself.
// Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, chooseDepartment } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const state = (page) => page.evaluate(() => {
  const r = window.ospeli.core.db.reads;
  return { reads: r.kept + r.storage, counting: [...document.querySelectorAll('[data-counting]')].map((e) => e.dataset.counting) };
});
const quiet = async (page, why) => {
  const at = await state(page);
  assert.deepEqual(at.counting, [], `${why}: no card still says it is counting`);
  await page.waitForTimeout(900);
  assert.equal((await state(page)).reads, at.reads, `${why}: no read of the log or the places in the next 900 ms`);
};

for (const width of [360, 1280]) {
  test(`${width} px, first open: once ready, Now reads nothing more by itself`, async () => {
    const { context, page, errors } = await openPage(env, { width, department: null });
    await quiet(page, 'ready on a first open');
    assert.deepEqual(errors, []);
    await context.close();
  });

  test(`${width} px, a department chosen: once Now is drawn again its cards are filled and it reads nothing more`, async () => {
    const { context, page, errors } = await openPage(env, { width, department: null });
    await page.waitForTimeout(900);
    await chooseDepartment(page, 'wards');
    await quiet(page, 'drawn again for Wards');
    await chooseDepartment(page, 'outpatients');
    await quiet(page, 'drawn again for Outpatients');
    assert.deepEqual(errors, []);
    await context.close();
  });

  test(`${width} px, Now opened from another page: drawn means its cards are filled`, async () => {
    const { context, page, errors } = await openPage(env, { width });
    await page.waitForTimeout(900);
    const n = await page.evaluate(() => Number(document.documentElement.dataset.drawn));
    await page.evaluate(() => { location.hash = '#/journey'; });
    await page.waitForFunction((was) => Number(document.documentElement.dataset.drawn) > was, n);
    await page.evaluate(() => { location.hash = '#/home'; });
    await page.waitForFunction((was) => Number(document.documentElement.dataset.drawn) > was + 1, n);
    assert.ok(await page.locator('[data-test="now-needs"]').count(), 'Now is on screen');
    await quiet(page, 'Now opened again');
    assert.deepEqual(errors, []);
    await context.close();
  });
}
