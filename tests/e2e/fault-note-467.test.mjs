// The fault note on Diagnostics is true for the role reading it (ospeli/ospeli#467 point 3). A role
// that the Engineering page refuses (laboratory reception, ward or unit clerk) is never told to use
// it: it reads who can report, by name, from the report command's roles and the equipment's own
// roles. A role that may report (imaging staff, a ward nurse) still sees the Engineering route.
// 360x740 and 390x844 touch phones. Fictional data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole, waitUntil } from './helpers.mjs';
import { roleById } from '../../web/app/core/model.js';
import { commandByName } from '../../web/app/core/commands.js';
import { mayReportOn } from '../../web/app/core/workorders.js';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-19T14:00:00Z';
const ROUTE = 'To report a fault, use the Engineering page, or ask a facilities technician or the operations manager.';
async function asRole(page, role) {
  await setRole(page, role);
  await waitUntil(page, async (r) => (await window.ospeli.core.getMeta('role')) === r, role);
  await page.evaluate(() => {
    const x = document.querySelector('.dx');
    if (location.hash === '#/diagnostics') return;
    if (x) x.dataset.stale = 'true';
    location.hash = '#/diagnostics';
  });
  await page.waitForFunction((r) => { const x = document.querySelector('.dx'); return x && !x.dataset.stale && x.dataset.role === r && x.querySelector('.page-head'); }, role, { timeout: 20000 });
}

for (const [width, height] of [[360, 740], [390, 844]]) {
  test(`fault note at ${width}px: a refused role is told who can, an allowed role keeps the Engineering route`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, touch: true, clock: CLOCK, path: '#/diagnostics' });
    const reporters = commandByName('ospeli_workorders_report_fault').roles;
    for (const role of ['lab-reception', 'unit-clerk']) {
      assert.ok(!reporters.includes(role), `${role} is refused by Engineering (the rule this test relies on)`);
      await asRole(page, role);
      const note = (await page.locator('[data-test="fault-note"]').textContent()).trim();
      assert.doesNotMatch(note, /use the Engineering page/, `${role} is never told to use a page that refuses it`);
      assert.match(note, /^Tell .+: they report it on Engineering\.$/, `${role}: ${note}`);
      // Every role named may report on equipment shown here, and the names come from the role settings.
      for (const id of ['lab-scientist', 'radiographer', 'diagnostics-manager']) assert.ok(note.includes(roleById(id).name), `${role} note names ${roleById(id).name}`);
      assert.ok(!note.includes(roleById(role).name), 'the reader is not told to tell itself');
      const size = await page.locator('[data-test="fault-note"]').evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
      assert.ok(size >= 15, `note text ${size}px`);
    }
    for (const role of ['radiographer', 'ward-nurse']) {
      assert.ok(reporters.includes(role) && (mayReportOn(role, 'imaging') || mayReportOn(role, 'lab')));
      await asRole(page, role);
      assert.equal((await page.locator('[data-test="fault-note"]').textContent()).trim(), ROUTE, `${role} still sees the Engineering route`);
    }
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), 0);
    assert.deepEqual(errors, []);
    await context.close();
  });
}
