// Critical care (ospeli/ospeli#265): Undo shows only to a role that may undo that step. The persona
// test (critical-care-personas, test 7) covers the patient flow coordinator undoing their own
// "left the unit"; this covers the other side: a read-only role (Operations manager) sees no Undo,
// and the coordinator sees no Undo for a step only the charge nurse may take ("ready").
// Waits are asked from the test, not inside the page, so they work while the page's clock is held.
// Fixed clock; fictional data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole, waitUntil } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-20T18:00:00Z';
async function go(page, role, screen) {
  await setRole(page, role);
  await waitUntil(page, async (r) => (await window.ospeli.core.getMeta('role')) === r, role);
  // Already there (a role change keeps the address): go by another screen so it is drawn afresh.
  if (screen !== 'planned' && await page.evaluate((s) => location.hash === `#/critical-care/${s}`, screen)) await go(page, role, 'planned');
  await page.evaluate((s) => { const x = document.querySelector('.mod-critical-care'); if (x) x.dataset.stale = 'true'; location.hash = `#/critical-care/${s}`; }, screen);
  await waitUntil(page, ([r, s]) => { const x = document.querySelector('.mod-critical-care'); return !!(x && !x.dataset.stale && x.dataset.role === r && x.dataset.screen === s && Number(x.dataset.drawn || 0) > 0); }, [role, screen]);
}
const cmd = (page, name, input, role) => page.evaluate(async ([n, i, r]) => {
  const { runCommand } = await import('/app/core/commands.js');
  return runCommand(window.ospeli.core, n, i, { type: 'human', role: r });
}, [name, input, role]);

test('Undo is not shown to a role that cannot undo that step', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, clock: CLOCK, touch: true });
  await go(page, 'cc-nic', 'unit');
  const b = await cmd(page, 'ospeli_critcare_board', {}, 'cc-nic');
  const [one, two] = b.beds.filter((x) => x.code && !x.readyAt);
  await cmd(page, 'ospeli_critcare_record_left', { code: one.code, destination: 'other' }, 'cc-nic');
  await cmd(page, 'ospeli_critcare_mark_ready', { code: two.code }, 'cc-nic');
  // The charge nurse sees both Undos.
  await go(page, 'cc-nic', 'stepdown'); await go(page, 'cc-nic', 'unit');
  assert.equal(await page.locator('[data-test="recent"] [data-test="undo"]').count(), 1, 'charge nurse: Undo under Just saved');
  assert.equal(await page.locator(`[data-bed="${two.id}"] [data-test="undo"]`).count(), 1, 'charge nurse: Undo on the bed');
  // Operations manager: read only, so no Undo anywhere.
  await go(page, 'ops-manager', 'unit');
  assert.equal(await page.locator('.mod-critical-care [data-test="undo"]').count(), 0, 'a read-only role sees no Undo');
  // Patient flow coordinator: may undo "left the unit" (their command too), not "ready" (the charge nurse's only).
  await go(page, 'bed-manager', 'unit');
  assert.equal(await page.locator('[data-test="recent"] [data-test="undo"]').count(), 1, 'coordinator: Undo for left the unit');
  assert.equal(await page.locator(`[data-bed="${two.id}"] [data-test="undo"]`).count(), 0, 'coordinator: no Undo for ready');
  assert.deepEqual(errors, []);
  await context.close();
});

// The step-down tracker's "Over 4 h" pill was white on coral, 3.7:1 (Critic, run 6). Text this size
// needs 4.5:1. Worked out here from the computed colours, so it runs without axe installed.
const contrast = (page, sel) => page.evaluate((s) => {
  const el = document.querySelector(s);
  if (!el) return null;
  const rgb = (c) => c.match(/\d+(\.\d+)?/g).slice(0, 3).map(Number);
  const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const cs = getComputedStyle(el);
  const [a, b] = [lum(rgb(cs.color)), lum(rgb(cs.backgroundColor))].sort((x, y) => y - x);
  return { ratio: (a + 0.05) / (b + 0.05), px: parseFloat(cs.fontSize) };
}, sel);

for (const width of [360, 390]) {
  test(`the "Over 4 h" pill on the step-down tracker passes contrast at ${width} px`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: 780, clock: CLOCK, touch: true });
    await go(page, 'cc-nic', 'unit');
    const b = await cmd(page, 'ospeli_critcare_board', {}, 'cc-nic');
    const x = b.beds.find((y) => y.code && !y.readyAt);
    await cmd(page, 'ospeli_critcare_mark_ready', { code: x.code }, 'cc-nic');
    await page.clock.setFixedTime(new Date(Date.parse(CLOCK) + 5 * 3600e3 + 10 * 60e3));
    await go(page, 'cc-nic', 'stepdown');
    const c = await contrast(page, `[data-test="stepdown"] [data-code="${x.code}"] .cc-over-pill`);
    assert.ok(c, 'the patient is marked over the limit');
    assert.ok(c.ratio >= 4.5, `contrast ${c.ratio.toFixed(2)}:1, needs 4.5:1`);
    assert.ok(c.px >= 15, `text ${c.px} px`);
    assert.deepEqual(errors, []);
    await context.close();
  });
}
