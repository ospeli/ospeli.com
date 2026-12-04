// ospeli/ospeli#150, the Stores screens: an agent's stock count far over the fill-to level already
// carries the person's check on Linen and meals. The Stores screens that list the same proposal
// (Ward stock count, Requests and issues, Order tracker, Supplies overview) now say it too, with
// the same rule and words. A normal count has no check. Nothing new is stored. Synthetic site.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole, waitUntil, queueOld } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

async function propose(page) {
  const r = await page.evaluate(async () => {
    const { runCommand } = await import('./core/commands.js');
    const core = window.ospeli.core;
    const wards = (await core.listEntities('ward')).map((w) => w.id);
    await runCommand(core, 'ospeli_agents_set_access', { allowed: true, wards: Object.fromEntries(wards.map((id) => [id, true])) }, { type: 'human', role: 'coo' });
    await runCommand(core, 'ospeli_agents_add', { name: 'ward-helper', role: 'ward-nurse', wards, days: 30 }, { type: 'human', role: 'ops-manager' });
    const all = (await runCommand(core, 'ospeli_stock_levels', { category: 'supplies', format: 'short', limit: 500 }, { type: 'human', role: 'ops-manager' })).levels.filter((r) => r.level);
    const a = all.find((r) => r.placeId === 'ward-a1');
    const b = all.find((r) => r.placeId !== 'ward-a1' && wards.includes(r.placeId));
    const as = { agent: 'ward-helper', role: 'ward-nurse' };
    // Since #227 a count is people only (a person who was there counts): the agent's call is refused.
    const refused = await window.ospeli.run('ospeli_stock_count', { placeId: a.placeId, lines: [{ itemId: a.itemId, qty: 99999 }] }, as).then(() => 'queued', (e) => e.code);
    return { refused, odd: a, fine: b };
  });
  // Counts queued before the rule still wait on the Stores screens with the person's check.
  const as = { agent: 'ward-helper', role: 'ward-nurse' };
  const odd = await queueOld(page, 'ospeli_stock_count', { placeId: r.odd.placeId, lines: [{ itemId: r.odd.itemId, qty: 99999 }] }, as);
  const fine = await queueOld(page, 'ospeli_stock_count', { placeId: r.fine.placeId, lines: [{ itemId: r.fine.itemId, qty: r.fine.level }] }, as);
  return { refused: r.refused, statuses: [odd.status, fine.status], odd: r.odd, fine: r.fine };
}

const SCREENS = [['ward-nurse', 'count'], ['storekeeper', 'requests'], ['storekeeper', 'orders'], ['supply-manager', 'manage']];

for (const width of [360, 390, 1280]) {
  test(`#150: the Stores screens show the check on an agent's count of 99,999 and none on a normal count (${width}px)`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: 844, touch: width < 500, clock: '2026-11-10T14:00:00Z', path: '#/home' });
    await page.evaluate(() => { try { localStorage.setItem('ospeli-stores-ward', 'ward-a1'); } catch { /* none */ } });
    await setRole(page, 'ward-nurse');
    await waitUntil(page, async () => (await window.ospeli.core.getMeta('role')) === 'ward-nurse');
    const p = await propose(page);
    assert.equal(p.refused, 'forbidden');
    assert.deepEqual(p.statuses, ['proposed', 'proposed']);
    for (const [role, screen] of SCREENS) {
      await setRole(page, role);
      await page.evaluate((s) => { location.hash = `#/stores/${s}`; }, screen);
      await page.waitForFunction((s) => document.querySelector(`.sto[data-screen="${s}"]`) && document.querySelectorAll('[data-test="proposals"] .proposal-item').length === 2, screen, { timeout: 10000 });
      await page.waitForFunction(() => document.querySelectorAll('[data-test="proposal-check"]').length >= 1, undefined, { timeout: 5000 }).catch(() => {});
      const items = await page.locator('[data-test="proposals"] .proposal-item').evaluateAll((li) => li.map((x) => ({
        id: x.dataset.proposal,
        check: x.querySelector('[data-test="proposal-check"]')?.innerText || null,
        describedBy: x.querySelector('[data-cmd="ospeli_proposals_accept"]')?.getAttribute('aria-describedby') || null,
        checkId: x.querySelector('[data-test="proposal-check"]')?.id || null,
      })));
      const checked = items.filter((it) => it.check);
      assert.equal(checked.length, 1, `${role} ${screen}: one check, on the odd count only: ${JSON.stringify(items)}`);
      const re = new RegExp(`^Check before you accept: 99999 of ${p.odd.itemName.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\(fill-to level ${p.odd.level}\\): more than 10 times the level\\. Is that right\\?$`);
      assert.match(checked[0].check, re, `${role} ${screen}`);
      if (checked[0].describedBy) assert.equal(checked[0].describedBy, checked[0].checkId);
      const box = await page.locator('[data-test="proposal-check"]').first().evaluate((el) => ({ size: parseFloat(getComputedStyle(el).fontSize), right: el.getBoundingClientRect().right, vw: document.documentElement.clientWidth, sw: document.documentElement.scrollWidth }));
      assert.ok(box.size >= 15, `${role} ${screen}: text ${box.size}px`);
      assert.ok(box.right <= box.vw && box.sw <= box.vw, `${role} ${screen}: ${JSON.stringify(box)}`);
      if (width === 390 && screen === 'count') await page.screenshot({ path: `${process.env.SHOT_DIR || '/tmp'}/proposal-check-stores-150-${width}.png`, fullPage: false });
    }
    // Nothing new is stored on a proposal.
    const stored = await page.evaluate(async () => { const { runCommand } = await import('./core/commands.js'); return (await runCommand(window.ospeli.core, 'ospeli_proposals_list', { limit: 50 }, { type: 'human', role: 'ops-manager' })).proposals; });
    assert.ok(stored.length >= 2 && stored.every((x) => !('warning' in x) && !('check' in x)), 'no new field on stored proposals');
    assert.deepEqual(errors, []);
    await context.close();
  });
}
