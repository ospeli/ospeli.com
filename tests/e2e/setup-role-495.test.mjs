// ospeli/ospeli#495 done_when, at 390x844 touch: a desk phone takes its set-up from another phone's
// weekly file and keeps "Clinic receptionist, as now" on the last step. Before, its Data and audit
// trail showed the set-up row as "Person · Outpatient manager · setup.finished", though nobody with
// that role touched the phone. Now the setup.finished row is the receptionist's, and says the set-up
// was done with the Outpatient manager's settings (the long-wait setting stays the manager's, #394).
// Phone 1 (the lead) is built in code. Made-up site names only.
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

async function leadFile() {
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(Date.parse('2026-11-10T07:00:00Z')) });
  await writeOwnSetup(core, { ...ownDefaults(), sites: ['Hilltop', 'Lakeside'], waitLimit: 30 }, { run: (name, input = {}) => runCommand(core, name, input, lead) });
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ospeli-495-'));
  const file = path.join(dir, 'week-lead.json');
  await writeFile(file, JSON.stringify((await weekFileFrom(core, lead)).file));
  return file;
}

test('#495 done_when: a desk phone set up from the lead\'s weekly file, as the Clinic receptionist; its setup.finished row is not the Outpatient manager\'s', async () => {
  const file = await leadFile();
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
  try {
    await page.evaluate(() => { location.hash = '#/welcome/own/sites'; });
    await page.waitForSelector('#main [data-test="own-step"][data-step="sites"]');
    await read(page);
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('#main [data-test="own-from-pick"]').tap()]);
    await chooser.setFiles(file);
    await page.waitForSelector('#main [data-test="own-step"][data-step="limit"]');
    // "Clinic receptionist, as now" on the last step.
    await read(page);
    await page.locator('#main [data-test="own-phone-role"][data-role="clinic-receptionist"]').tap();
    assert.equal(await page.getAttribute('#main [data-test="own-phone-role"][data-role="clinic-receptionist"]', 'aria-pressed'), 'true');
    await read(page);
    await page.locator('#main [data-test="own-finish"]').tap();
    await page.waitForFunction(() => /^#\/clinics/.test(document.documentElement.dataset.route || '') && document.documentElement.dataset.ready === 'true', null, { timeout: 60000 });
    assert.equal(await page.evaluate(() => document.documentElement.dataset.role), 'clinic-receptionist');

    const log = await page.evaluate(async () => {
      const c = window.ospeli.core;
      return { setup: (await c.auditLog()).filter((a) => a.action === 'setup.finished').map((a) => [a.actorRole, a.detail?.settingsAs ?? null]),
        limit: (await c.events({ type: 'clinics.wait-limit-set' })).map((e) => e.actorRole) };
    });
    assert.deepEqual(log.setup, [['clinic-receptionist', 'outpatient-manager']], 'the set-up row names the phone\'s own role, and with whose settings it was done');
    assert.deepEqual(log.limit, ['outpatient-manager'], 'the long-wait setting is still the Outpatient manager\'s (#394)');

    // On the Data page the row reads as the receptionist's, never "Outpatient manager · setup.finished".
    await page.evaluate(() => { location.hash = '#/data'; });
    await page.waitForFunction(() => document.documentElement.dataset.route === '#/data' && document.documentElement.dataset.ready === 'true', null, { timeout: 60000 });
    const text = await page.textContent('#main');
    assert.doesNotMatch(text, /Outpatient manager\s*·\s*setup\.finished/, 'no trail row puts the set-up on the Outpatient manager');
    assert.deepEqual(errors.filter((e) => !/favicon/.test(e)), []);
  } finally { await context.close(); }
});
