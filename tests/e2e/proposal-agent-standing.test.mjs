// Security and audit, 3 Dec (night 10). A proposal whose agent has since lost the ward it is about
// (or was removed, or switched off) says so on the card, under "Check before you accept", before
// the person taps Accept. The words are fixed and come from ospeli_proposals_list (agentCheck).
// A proposal whose agent still stands carries no such line. Phone and desktop. Synthetic site.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole, waitUntil, queueOld } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

for (const width of [360, 1280]) {
  test(`a ward taken away from an agent: its waiting proposal for that ward says so beside Accept (${width}px)`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: 844, touch: width < 500, clock: '2026-11-10T14:00:00Z', path: '#/home' });
    await setRole(page, 'ward-nurse');
    await waitUntil(page, async () => (await window.ospeli.core.getMeta('role')) === 'ward-nurse');
    await page.evaluate(async () => {
      const { runCommand } = await import('./core/commands.js');
      const core = window.ospeli.core;
      const coo = { type: 'human', role: 'coo' };
      await runCommand(core, 'ospeli_agents_set_access', { allowed: true, wards: { 'ward-a1': true, 'ward-a2': true } }, coo);
      await runCommand(core, 'ospeli_agents_add', { name: 'ward-helper', role: 'ward-nurse', wards: ['ward-a1', 'ward-a2'], days: 30 }, coo);
    });
    // Meal counts queued by the agent before #227 made them people only (a person who was there counts);
    // they still wait on the Linen and meals card.
    const made = [];
    for (const wardId of ['ward-a1', 'ward-a2']) made.push((await queueOld(page, 'ospeli_support_meals_record', { wardId, date: '2026-11-10', meal: 'midday', ordered: 20, delivered: 19, returned: 2 }, { agent: 'ward-helper', role: 'ward-nurse' })).status);
    // The person in charge takes ward-a1 away from the agent; its proposal for ward-a1 still waits.
    await page.evaluate(async () => {
      const { runCommand } = await import('./core/commands.js');
      await runCommand(window.ospeli.core, 'ospeli_agents_add', { name: 'ward-helper', role: 'ward-nurse', wards: ['ward-a2'], days: 30 }, { type: 'human', role: 'coo' });
    });
    assert.deepEqual(made, ['proposed', 'proposed']);
    await page.evaluate(() => { location.hash = '#/support/linen'; });
    await page.waitForFunction(() => document.querySelectorAll('[data-test="proposals"] .proposal-item').length === 2, undefined, { timeout: 10000 });
    const items = await page.locator('[data-test="proposals"] .proposal-item').evaluateAll((li) => li.map((x) => ({
      text: x.querySelector('b').innerText,
      check: x.querySelector('[data-test="proposal-check"]')?.innerText || null,
      describedBy: x.querySelector('[data-cmd="ospeli_proposals_accept"]')?.getAttribute('aria-describedby') || null,
      checkId: x.querySelector('[data-test="proposal-check"]')?.id || null,
    })));
    const marked = items.filter((it) => it.check);
    assert.equal(marked.length, 1, JSON.stringify(items));
    assert.equal(marked[0].check, 'Check before you accept: The agent that suggested this is no longer allowed on a ward this touches.');
    assert.equal(marked[0].describedBy, marked[0].checkId, 'a screen reader hears it with Accept');
    const box = await page.locator('[data-test="proposal-check"]').first().evaluate((el) => ({ size: parseFloat(getComputedStyle(el).fontSize), right: el.getBoundingClientRect().right, vw: document.documentElement.clientWidth, sw: document.documentElement.scrollWidth }));
    assert.ok(box.size >= 15, `text ${box.size}px`);
    assert.ok(box.right <= box.vw && box.sw <= box.vw, JSON.stringify(box));
    assert.deepEqual(errors, []);
    await context.close();
  });
}
