// The Data page's trail mark (ospeli/ospeli#73, hardening plan item 3). A person writes the mark
// down off the device and types it back later. Attack: the newest audit entries are removed from
// the browser's own storage, which the self-check does not catch; the kept mark shows it.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const check = async (page, typed) => {
  await page.fill('[data-test="trail-mark-typed"]', typed);
  await page.evaluate(() => { document.querySelector('[data-test="trail-mark-result"]').textContent = ''; });
  await page.click('[data-test="trail-mark-check"]');
  await page.waitForFunction(() => document.querySelector('[data-test="trail-mark-result"]').textContent !== '');
  return page.textContent('[data-test="trail-mark-result"]');
};

for (const width of [360, 1280]) {
  test(`trail mark at ${width}px: kept, checked, and it shows removed entries the self-check passes`, async () => {
    const { context, page, errors } = await openPage(env, { path: '#/data', width });
    await page.waitForSelector('[data-test="audit-status"]');
    // Some entries to work with (role changes are audited).
    await page.evaluate(async () => { const c = window.ospeli.core; for (let i = 0; i < 4; i += 1) await c.recordAs({ type: 'human', role: 'coo' }, 'role.changed', null, { n: i }); });
    await page.reload();
    await page.waitForSelector('[data-test="audit-status"]');
    await page.click('[data-test="trail-mark-box"] > summary');
    const shown = await page.textContent('[data-test="trail-mark"]');
    const m = /^The mark for now: (\d+ [0-9a-f]{4}(?:-[0-9a-f]{4}){4})$/.exec(shown);
    assert.ok(m, `the mark is shown: "${shown}"`);
    const mark = m[1];
    const n = Number(mark.split(' ')[0]);
    assert.equal(n, await page.evaluate(async () => (await window.ospeli.core.auditLog()).length));

    assert.match(await check(page, mark), new RegExp(`^The same\\. Entries 1 to ${n} are the ones that were there when this mark was taken\\. Nothing added since\\. This says nothing about the event log\\.$`));
    assert.match(await check(page, 'hello'), /^That is not a trail mark\./);

    // No sideways scroll, a 44 px tap and readable text with the box open.
    const fit = await page.evaluate(() => {
      const b = document.querySelector('[data-test="trail-mark-check"]').getBoundingClientRect();
      const i = document.querySelector('[data-test="trail-mark-typed"]').getBoundingClientRect();
      return { wide: document.documentElement.scrollWidth - document.documentElement.clientWidth, button: b.height, input: i.height,
        font: parseFloat(getComputedStyle(document.querySelector('[data-test="trail-mark-result"]')).fontSize) };
    });
    assert.ok(fit.wide <= 0, `no sideways scroll (${fit.wide})`);
    assert.ok(fit.button >= 44 && fit.input >= 44, `44 px to tap (${fit.button}, ${fit.input})`);
    assert.ok(fit.font >= 15, `text 15 px or more (${fit.font})`);

    // Attack: remove the two newest entries straight from the device's storage.
    await page.evaluate(async () => {
      const db = window.ospeli.core.db; const log = await db.getAll('audit');
      await db.clear('audit'); await db.putMany('audit', log.slice(0, -2));
    });
    assert.equal((await page.evaluate(async () => (await window.ospeli.core.auditCheck()).ok)), true, 'the self-check alone still passes');
    assert.match(await check(page, mark), new RegExp(`^Not the same\\. The mark was taken at entry ${n}, and the trail on this device now has ${n - 2} entries: entries were removed`));
    assert.equal(await page.getAttribute('[data-test="trail-mark-result"]', 'data-result'), 'removed');
    assert.deepEqual(errors, []);
    await context.close();
  });
}
