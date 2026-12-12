// ospeli/ospeli#479 done_when 1 in the browser, at 390x844 touch: the lead's phone ran its own set-up
// with "Check in after: 30 min" and saved a weekly file. The desk's phone, fresh, takes its set-up from
// that file: the last step opens with 30 min picked (not Off) and says where it came from; after
// "Finish setup" the desk's clinic queue reads "Long-wait check-in: 30 min". The person may still pick
// another limit before finishing. Phone 1 is built in code; made-up names, no taps needed.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { writeFile, mkdtemp } from 'node:fs/promises';
import { startApp, openPage } from './helpers.mjs';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { ownDefaults, writeOwnSetup } from '../../web/app/core/own-setup.js';
import { weekFileFrom } from '../../web/app/core/week-pool.js';
import { TAP_GUARD_MS } from '../../web/app/modules/ui.js';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-10T13:04:00Z';
const lead = { type: 'human', role: 'outpatient-manager' };
const read = (page) => page.waitForTimeout(TAP_GUARD_MS + 100);

async function leadFile(waitLimit) {
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(Date.parse('2026-11-10T07:00:00Z')) });
  await writeOwnSetup(core, { ...ownDefaults(), sites: ['Hilltop', 'Lakeside'], waitLimit }, { run: (name, input = {}) => runCommand(core, name, input, lead) });
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ospeli-479-'));
  const file = path.join(dir, 'week-lead.json');
  await writeFile(file, JSON.stringify((await weekFileFrom(core, lead)).file));
  return file;
}

async function takeFrom(page, file) {
  await page.evaluate(() => { location.hash = '#/welcome/own/sites'; });
  await page.waitForSelector('#main [data-test="own-step"][data-step="sites"]');
  await read(page);
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('#main [data-test="own-from-pick"]').tap()]);
  await chooser.setFiles(file);
  await page.waitForSelector('#main [data-test="own-step"][data-step="limit"]');
}
const pressed = (page) => page.$$eval('#main [data-test="own-limit"][aria-pressed="true"]', (b) => b.map((x) => x.dataset.minutes));

test('#479 done_when 1: a desk phone set up from the lead\'s file opens its last step with 30 min picked and keeps it', async () => {
  const file = await leadFile(30);
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
  try {
    await takeFrom(page, file);
    assert.deepEqual(await pressed(page), ['30'], 'the lead\'s 30 min is picked, not Off');
    assert.match(await page.textContent('#main [data-test="own-summary-limit"]'), /^30 min$/);
    assert.match(await page.textContent('#main [data-test="own-limit-from-file"]'), /other phone's weekly file: 30 min/);
    await read(page);
    await page.locator('#main [data-test="own-finish"]').tap();
    await page.waitForFunction(() => /^#\/clinics/.test(document.documentElement.dataset.route || '') && document.documentElement.dataset.ready === 'true', null, { timeout: 60000 });
    const limit = await page.evaluate(async () => {
      const { waitLimitOf, WAIT_LIMIT_SET } = await import('./modules/clinics/logic.js');
      return waitLimitOf(await window.ospeli.core.events({ type: WAIT_LIMIT_SET }), null);
    });
    assert.equal(limit, 30, 'the desk phone checks in after 30 min, as the lead\'s does');
    assert.deepEqual(errors.filter((e) => !/favicon/.test(e)), []);
  } finally { await context.close(); }
});

test('#479: the pick from the file is the person\'s to change; a lead\'s Off arrives as Off', async () => {
  const file = await leadFile(null);
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
  try {
    await takeFrom(page, file);
    assert.deepEqual(await pressed(page), ['off']);
    await read(page);
    await page.locator('#main [data-test="own-limit"][data-minutes="45"]').tap();
    assert.deepEqual(await pressed(page), ['45']);
    assert.match(await page.textContent('#main [data-test="own-summary-limit"]'), /^45 min$/);
    assert.deepEqual(errors.filter((e) => !/favicon/.test(e)), []);
  } finally { await context.close(); }
});
