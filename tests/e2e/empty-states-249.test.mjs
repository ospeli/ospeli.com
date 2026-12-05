// Issues ospeli/ospeli#249, #250 and #253 (items 2a, 2b and 2e of #84): the guide's "nothing to
// suggest" line in seven modules, the lab's equipment and released-results lists, and the agents
// list were plain lines. Each now says what empty means on the dashed empty-state card, as the bed
// board does (#252). Example General Hospital with no module history; example data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-10T10:00:00Z';
const NOTHING = 'Nothing to suggest now. A suggestion shows here when a rule finds something to do.';

async function freshSite(page) {
  await page.evaluate(async () => {
    const { loadSyntheticHospital, currentHour } = await import('./core/generator.js');
    const core = window.ospeli.core; await core.reset();
    await loadSyntheticHospital(core, { end: currentHour(Date.parse(core.now())), modules: false });
  });
}

async function assertCard(page, loc, words, width, label) {
  await loc.waitFor();
  assert.equal(await loc.textContent(), words, label);
  const r = await loc.evaluate((e) => {
    const b = e.getBoundingClientRect(); const cs = getComputedStyle(e);
    return { card: e.classList.contains('empty-state'), dashed: cs.borderTopStyle, right: b.right, px: parseFloat(cs.fontSize), seen: b.height > 0 && cs.visibility !== 'hidden' };
  });
  assert.ok(r.card && r.dashed === 'dashed' && r.seen && r.right <= width && r.px >= 15, `${label}: ${JSON.stringify(r)}`);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, label);
}

// Module, its page, and a role that may switch its guide on.
const GUIDES = [
  ['stores', 'supply-manager'],
  ['clinics', 'outpatient-manager'],
  ['facilities', 'facilities-manager'],
  ['support', 'support-supervisor'],
  ['pharmacy', 'pharmacy-manager'],
  ['transfers', 'transport-coordinator'],
  ['diagnostics', 'diagnostics-manager'],
];

for (const width of [360, 390, 1280]) {
  test(`guide: with nothing to suggest, seven modules say so on the empty-state card (${width}px)`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: 844, clock: CLOCK, touch: width < 500 });
    await freshSite(page);
    for (const [mod, role] of GUIDES) {
      await setRole(page, role);
      await page.evaluate((m) => { location.hash = `#/${m}`; }, mod);
      const guide = page.locator(`#main .mod-${mod} [data-test="guide"]`);
      await guide.waitFor();
      if ((await guide.getAttribute('data-on')) !== 'true') {
        await guide.locator('[data-test="guide-switch"]').click();
        await page.waitForSelector(`#main .mod-${mod} [data-test="guide"][data-on="true"]`);
      }
      await assertCard(page, guide.locator('[data-test="no-suggestion"]'), NOTHING, width, mod);
    }
    assert.deepEqual(errors, []);
    await context.close();
  });

  test(`lab: no equipment and no released result say so on the empty-state card (${width}px)`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: 844, clock: CLOCK, touch: width < 500 });
    // Example General Hospital with no module history and no analyser or scanner set up.
    await page.evaluate(async () => {
      const { generateHospital, currentHour } = await import('./core/generator.js');
      const { isEquipment } = await import('./modules/diagnostics/logic.js');
      const core = window.ospeli.core; await core.reset();
      const { entities, events, meta } = generateHospital({ end: currentHour(Date.parse(core.now())), modules: false });
      await core.putEntities(entities.filter((e) => !isEquipment(e)), 'system', 'Example General Hospital, test');
      await core.appendEvents(events, 'system', 'no module history');
      await core.setMeta('synthetic', true); await core.setMeta('generator', meta); await core.setMeta('setup', 'done');
    });
    await setRole(page, 'diagnostics-manager');
    await page.evaluate(() => { location.hash = '#/diagnostics'; });
    await assertCard(page, page.locator('#main .mod-diagnostics [data-test="released-empty"]'),
      'No result released in the period. Times by test group show here once the lab releases a result.', width, 'released');
    await assertCard(page, page.locator('#main .mod-diagnostics [data-test="equipment-empty"]'),
      'No analyser or scanner on this site yet. Each one shows here with its status once it is set up.', width, 'equipment');
    assert.deepEqual(errors, []);
    await context.close();
  });

  test(`agents: with no agent allowed, the list says so on the empty-state card (${width}px)`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: 844, path: '#/agents', clock: CLOCK, touch: width < 500 });
    page.on('dialog', (d) => d.accept());
    await setRole(page, 'coo');
    await page.waitForSelector('[data-dial="advise"]:not([disabled])');
    await page.locator('[data-dial="advise"]').click();
    await page.waitForSelector('[data-test="agents-dial"][data-dial-now="advise"]');
    await assertCard(page, page.locator('#main [data-test="agents-empty"]'),
      'No agents yet. An agent that is not on this list is refused.', width, 'agents');
    assert.deepEqual(errors, []);
    await context.close();
  });
}
