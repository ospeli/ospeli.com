// ospeli/ospeli#415: the AI helpers switch at a polyclinic. done_when: at Example Polyclinic and after
// own set-up, the Outpatient manager can see and change the AI helpers switch; if any phone changes
// it, Now and the handover show "AI helpers turned on by <role> at <time>". Fails if the switch still
// needs a role outside the polyclinic list, or a change is not shown.
// AI stays off by default: the test checks that first. 360, 390 and 1280 wide; fixed clock, UTC.
// Made-up site names only ("Hilltop", "Lakeside"): synthetic data.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { startApp, openPage, setRole } from './helpers.mjs';
import { TAP_GUARD_MS } from '../../web/app/modules/ui.js';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-10T14:00:00Z'; // a Tuesday, inside clinic hours on a phone set to UTC
const SHOTS = process.env.OSPELI_SHOTS || null;
const ON_LINE = /^AI helpers turned on by Outpatient manager at \d\d:\d\d on Tue 10 Nov\./;
const read = (page) => page.waitForTimeout(TAP_GUARD_MS + 100);
const shot = async (page, name) => { if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }); } };
// 44 px targets, 15 px words, no sideways scroll, inside the given box.
const faults = (page, sel) => page.evaluate((s) => {
  const out = [];
  const over = document.documentElement.scrollWidth - document.documentElement.clientWidth;
  if (over > 0) out.push(`sideways scroll ${over}px`);
  for (const box of document.querySelectorAll(s)) {
    for (const n of box.querySelectorAll('a[href], button')) {
      const r = n.getBoundingClientRect();
      if (r.width < 1) continue;
      if (r.height < 43.5 || r.width < 43.5) out.push(`${n.textContent.trim().slice(0, 30)}: ${Math.round(r.width)}x${Math.round(r.height)}`);
    }
    for (const n of [box, ...box.querySelectorAll('*')]) {
      if ([...n.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim()) && parseFloat(getComputedStyle(n).fontSize) < 14.95) out.push(`small text: ${n.textContent.trim().slice(0, 30)}`);
    }
  }
  return out;
}, sel);

async function go(page, hash, ready) {
  await page.evaluate((x) => { location.hash = x; }, hash);
  await page.waitForFunction((x) => document.documentElement.dataset.route === x, hash);
  await page.waitForSelector(ready, { timeout: 60000 });
}
const openNow = async (page) => { await go(page, '#/agents', '#main [data-test="agents-dial"]'); await go(page, '#/home', '#main [data-test="now-handover-open"]'); };
async function openHandover(page) {
  await openNow(page);
  const was = await page.evaluate(() => Number(document.documentElement.dataset.handover || 0));
  await page.click('#main [data-test="now-handover-open"]');
  await page.waitForFunction((n) => document.documentElement.dataset.route === '#/home/handover' && Number(document.documentElement.dataset.handover || 0) > n, was, { timeout: 60000 });
}
// The Outpatient manager on the AI helpers page: sees the switch, may change it, turns it on.
async function turnOnAsManager(page, touch, name) {
  await go(page, '#/agents', '#main [data-test="agents-dial"]');
  assert.equal(await page.getAttribute('#main [data-test="agents-dial"]', 'data-dial-now'), 'off', 'AI helpers are off by default');
  assert.equal(await page.locator('#main [data-test="agents-readonly"]').count(), 0, 'no "Only the ... can change these settings" for the Outpatient manager');
  assert.equal(await page.isDisabled('#main [data-dial="advise"]'), false, 'Advise is not greyed out');
  await shot(page, `${name}-agents-off`);
  page.once('dialog', (d) => d.accept());
  await read(page);
  const advise = page.locator('#main [data-dial="advise"]');
  if (touch) await advise.tap(); else await advise.click();
  await page.waitForSelector('#main [data-test="agents-dial"][data-dial-now="advise"]');
}
// Another phone changes it: the site's copy of the agents setting arrives as the site server sends
// it (core/site.js SITE_META 'agents'). Here the change is made by the same command, as another role.
const otherPhone = (page, role, allowed) => page.evaluate(async ([r, a]) => {
  const { runCommand } = await import(new URL('core/commands.js', location.href).href);
  await runCommand(window.ospeli.core, 'ospeli_agents_set_access', { allowed: a }, { type: 'human', role: r });
}, [role, allowed]);

for (const [width, height] of [[360, 640], [390, 844], [1280, 860]]) {
  test(`done_when (#415) at ${width}, Example Polyclinic: the Outpatient manager changes the switch; Now and the handover show who and when, from any phone`, { timeout: 180000 }, async () => {
    const touch = width < 800;
    const { context, page, errors } = await openPage(env, { width, height, touch, clock: CLOCK, example: 'polyclinic', department: 'outpatients', locale: 'en-GB', timezoneId: 'UTC' });
    await setRole(page, 'outpatient-manager');
    // The role list here is the polyclinic's; the Outpatient manager is on it.
    await go(page, '#/me', '#main #role-select');
    assert.ok((await page.$$eval('#role-select option', (os) => os.map((o) => o.value))).includes('outpatient-manager'));
    // Nobody changed it: nothing is said on Now.
    await openNow(page);
    assert.equal(await page.locator('#main [data-test="ai-switch-line"]').count(), 0, 'off by default, nothing to say');

    await turnOnAsManager(page, touch, `poly-${width}`);
    await openNow(page);
    const now = (await page.innerText('#main [data-test="now-handover"] [data-test="ai-switch-line"]')).trim();
    assert.match(now, ON_LINE, `Now: ${now}`);
    assert.deepEqual(await faults(page, '#main [data-test="now-handover"]'), []);
    await shot(page, `poly-${width}-now-on`);
    await openHandover(page);
    const ho = (await page.innerText('#main [data-test="handover-ai"] [data-test="ai-switch-line"]')).trim();
    assert.match(ho, ON_LINE, `handover: ${ho}`);
    assert.deepEqual(await faults(page, '#main [data-test="handover-ai"]'), []);
    await shot(page, `poly-${width}-handover-on`);

    // Another phone turns it off, then on: this phone says so, with that phone's role.
    await otherPhone(page, 'ops-manager', false);
    await openNow(page);
    assert.match(await page.innerText('#main [data-test="ai-switch-line"]'), /^AI helpers turned off by Operations manager at \d\d:\d\d/);
    await otherPhone(page, 'outpatient-manager', true);
    await openHandover(page);
    assert.match((await page.innerText('#main [data-test="handover-ai"]')).trim(), ON_LINE);
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test('done_when (#415) at 390, after own set-up: the Outpatient manager can see and change the switch; Now and the handover show it', { timeout: 180000 }, async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, example: null, department: null, locale: 'en-GB', timezoneId: 'UTC' });
  const tap = async (sel) => { await read(page); await page.locator(sel).first().tap(); };
  await page.waitForSelector('#main .cl[data-screen="queue"]');
  await tap('#dock [data-dock="me"]');
  await tap('#main [data-test="me-own-setup"]');
  await page.locator('#main [data-test="own-site-name"]').nth(0).fill('Hilltop');
  await page.locator('#main [data-test="own-site-name"]').nth(1).fill('Lakeside');
  for (const s of ['hours', 'clinics', 'limit']) { await tap('#main [data-test="own-next"]'); await page.waitForSelector(`#main [data-test="own-step"][data-step="${s}"]`); }
  await tap('#main [data-test="own-finish"]');
  await page.waitForFunction(() => /^#\/clinics/.test(document.documentElement.dataset.route || '') && !!document.querySelector('#main .cl[data-screen="queue"]'), null, { timeout: 60000 });
  assert.ok(await page.evaluate(async () => !!(await window.ospeli.core.getMeta('own-site', null))), 'the own set-up is stored');

  await setRole(page, 'outpatient-manager');
  await turnOnAsManager(page, true, 'own-390');
  await openNow(page);
  assert.match((await page.innerText('#main [data-test="ai-switch-line"]')).trim(), ON_LINE);
  await openHandover(page);
  assert.match((await page.innerText('#main [data-test="handover-ai"]')).trim(), ON_LINE);
  await shot(page, 'own-390-handover-on');
  assert.deepEqual(errors, []);
  await context.close();
});
