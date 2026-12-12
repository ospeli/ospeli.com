// ospeli/ospeli#333 (from #172 item 3): the walk screen's foot read "Time the steps, never the people."
// The approved words (18 Nov) are "not the people". done_when: a test finds "Time the steps, not the
// people." on the running walk and on the paused walk, and no "never the people" anywhere in web/.
// Example General Hospital, synthetic data, 390x844 touch.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startApp, openPage } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const WEB = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../web');
const FOOT = 'Time the steps, not the people. People decide; Ospeli suggests.';
// The foot line itself (the walk also has other small .walk-foot lines, such as "Rename this walk").
const foot = async (page) => (await page.locator('[data-test="walk"] .walk-foot').allTextContents()).map((t) => t.trim()).filter((t) => t.startsWith('Time the steps'));

test('390x844: the running and the paused walk say "Time the steps, not the people."', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, path: '#/process/walk', touch: true, department: 'laboratory', clock: '2026-11-19T09:00:00' });
  await page.waitForSelector('[data-test="walk-before"]');
  await page.tap('[data-test="walk-before-ok"]');
  await page.waitForSelector('[data-test="walk"]');
  assert.deepEqual(await foot(page), [FOOT], 'running');
  await page.tap('[data-test="walk-pause"]');
  await page.waitForSelector('[data-test="walk"][data-state="paused"]');
  assert.deepEqual(await foot(page), [FOOT], 'paused');
  assert.deepEqual(errors, []);
  await context.close();
});

test('no page, script or text under web/ says "never the people"', async () => {
  const found = [];
  async function scan(dir) {
    for (const e of await readdir(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) await scan(p);
      else if (/\.(js|mjs|html|md|txt|json)$/.test(e.name) && /never the people/i.test(await readFile(p, 'utf8'))) found.push(path.relative(WEB, p));
    }
  }
  await scan(WEB);
  assert.deepEqual(found, []);
});
