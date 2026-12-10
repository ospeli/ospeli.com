// ospeli/ospeli#443, the concern half (hospitality re-review r8, 10 Dec): on a phone with the site's own
// set-up and no site link, a complaint, concern or compliment logged under Quick feedback stays on this
// phone (the weekly file carries walks and clinic taps only), so the lead's phone never gets it.
// done_when: on an own-set-up phone with no site link, after logging a concern, the confirmation says it
// stays on this phone and to tell the site lead in person. Fails if no such words show.
// The example site (no own set-up) keeps today's words. 390x844, made-up sites, no people.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-10T14:00:00Z'; // a Tuesday, inside the own set-up's default hours
const ONLY_HERE = /this phone only/i;
const TELL = /tell the site lead in person/i;

async function phone(own) {
  const p = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, example: 'polyclinic', department: null, locale: 'en-GB', timezoneId: 'UTC' });
  await p.page.evaluate(async (isOwn) => {
    const core = window.ospeli.core;
    if (isOwn) {
      const { runCommand } = await import('/app/core/commands.js');
      const own = await import('/app/core/own-setup.js');
      await core.reset('outpatient-manager');
      await own.writeOwnSetup(core, own.ownDefaults(), { offsetMinutes: 0, run: (n, i) => runCommand(core, n, i, { type: 'human', role: 'outpatient-manager' }) });
    }
    await core.setMeta('role', 'clinic-receptionist');
    await core.setMeta('department', 'outpatients');
  }, own);
  await p.page.reload();
  await p.page.waitForSelector('html[data-ready="true"]');
  return p;
}
async function logConcern(page) {
  await page.evaluate(() => { location.hash = '#/feedback'; });
  await page.waitForSelector('[data-test="log-form"]', { timeout: 30000 });
  await page.locator('.fb-pick', { hasText: 'Concern' }).tap();
  await page.locator('.fb-pick', { hasText: 'Waiting' }).first().tap();
  await page.locator('[data-cmd="ospeli_experience_complaint_log"]').tap();
  await page.waitForFunction(() => /^Saved: FB-\d{5}/.test(document.querySelector('[data-test="log-status"]').textContent), null, { timeout: 30000 });
  return (await page.locator('[data-test="log-status"]').innerText()).replace(/\s+/g, ' ');
}

test('#443 done_when (concern half) at 390x844: an own-set-up phone says the concern stays on this phone and to tell the site lead in person', { timeout: 120000 }, async () => {
  const { context, page, errors } = await phone(true);
  try {
    const said = await logConcern(page);
    assert.match(said, ONLY_HERE, said);
    assert.match(said, TELL, said);
    const line = page.locator('[data-test="log-own-phone"]');
    assert.equal(await line.count(), 1);
    const font = await line.evaluate((n) => parseFloat(getComputedStyle(n).fontSize));
    assert.ok(font >= 15, `body-size words (${font} px)`);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0, 'no sideways scroll');
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test('#443 the example site (no own set-up) keeps today\'s words', { timeout: 120000 }, async () => {
  const { context, page, errors } = await phone(false);
  try {
    const said = await logConcern(page);
    assert.doesNotMatch(said, ONLY_HERE, said);
    assert.equal(await page.locator('[data-test="log-own-phone"]').count(), 0);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});
