// Issue #84 item 2 (founder note, 13 Nov): every list has a designed empty state, starting with the
// technician queue. (Item 4, reduce motion, is reduced-motion-84.test.mjs.)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-10T10:00:00Z';
const readable = (page, sel) => page.locator(sel).evaluate((e) => {
  const r = e.getBoundingClientRect(); const cs = getComputedStyle(e);
  return { w: r.width, right: r.right, px: parseFloat(cs.fontSize), seen: r.height > 0 && cs.visibility !== 'hidden' };
});

for (const width of [360, 1280]) {
  test(`engineering: with every job closed, each work-order list says so in words (${width}px)`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: 780, path: '#/engineering', clock: CLOCK, touch: width < 500 });
    await setRole(page, 'estates-tech');
    await page.waitForSelector('[data-test="wo-queue"][data-role="estates-tech"] [data-test="wo-list"] [data-wo]');
    await page.evaluate(async () => {
      const { runCommand } = await import('./core/commands.js');
      const core = window.ospeli.core; const tech = { type: 'human', role: 'estates-tech' };
      const open = await runCommand(core, 'ospeli_workorders_list', { state: 'open', limit: 500 }, tech);
      for (const w of open.workOrders) await runCommand(core, 'ospeli_workorders_complete', { workOrderId: w.id, outcome: 'fixed' }, tech);
    });
    const empty = page.locator('[data-test="wo-list"] [data-test="wo-empty"]');
    await empty.waitFor();
    assert.equal(await empty.textContent(), 'All clear: no open work orders. A new fault shows here as soon as it is reported.');
    const r = await readable(page, '[data-test="wo-empty"]');
    assert.ok(r.seen && r.right <= width && r.px >= 15, JSON.stringify(r));
    for (const [filter, words] of [['overdue', 'Nothing is late: every open work order is within its target.'], ['repeat', 'No repeat faults among the open work orders.']]) {
      await page.locator(`.chip-btn[data-filter="${filter}"]`).click();
      await page.waitForFunction((f) => document.querySelector(`.chip-btn[data-filter="${f}"]`)?.getAttribute('aria-pressed') === 'true', filter);
      assert.equal(await empty.textContent(), words);
    }
    // Closed jobs are listed, so that list is not empty.
    await page.locator('.chip-btn[data-filter="completed"]').click();
    await page.waitForSelector('[data-test="wo-list"] [data-wo]');
    assert.equal(await empty.count(), 0);
    // The suggested-job card says the same thing.
    assert.match(await page.locator('[data-test="next-card"] h3').textContent(), /^No job is waiting for the /);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test('patient feedback: an empty queue view says what is empty, not "Nothing here" (390px)', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, path: '#/feedback', clock: '2026-11-16T15:00:00.000Z', touch: true });
  await setRole(page, 'patient-liaison');
  await page.waitForSelector('.mod-feedback[data-role="patient-liaison"] [data-test="queue-list"]');
  const seen = new Map();
  for (const view of await page.locator('.fb-views [data-view]').evaluateAll((bs) => bs.map((b) => b.dataset.view))) {
    await page.locator(`.fb-views [data-view="${view}"]`).click();
    await page.waitForFunction((v) => document.querySelector(`.fb-views [data-view="${v}"]`)?.getAttribute('aria-pressed') === 'true', view);
    const empty = page.locator('[data-test="queue-list"] [data-test="queue-empty"]');
    if (await empty.count()) seen.set(view, await empty.textContent());
    assert.equal(await page.locator('[data-test="queue-list"]').getByText('Nothing here.', { exact: true }).count(), 0, view);
  }
  // With the example month of feedback some views have records; every empty one said what was empty.
  for (const [view, words] of seen) assert.ok(words.length > 20 && !/^Nothing here/.test(words), `${view}: ${words}`);
  assert.deepEqual(errors, []);
  await context.close();
});

// Item 2, the other modules: a site whose modules have no history yet (Example General Hospital with
// no module events). Each list below is empty there; each says what that means on the same dashed
// card as the work-order list, at 15 px or more, with no sideways scroll.
const EMPTY_LISTS = [
  ['ward-nurse', '#/pharmacy', 'ward-requests-empty', 'All clear: no medicine request is open. A new request shows here as soon as it is sent to the pharmacy.'],
  ['pharmacy-manager', '#/pharmacy', 'oldest-empty', 'All clear: no medicine request is open on any ward.'],
  ['lab-scientist', '#/diagnostics', 'waiting-empty', 'All clear: no received specimen is waiting for its result.'],
  ['support-supervisor', '#/support/board', 'board-empty', 'All clear: no open job for any team. A new job shows here as soon as it is asked for.'],
  ['transport-coordinator', '#/transfers/board', 'open-empty', 'No journey is with a vehicle now. A journey shows here once a vehicle is given to it.'],
  ['supply-manager', '#/stores/outs', 'outs-none', 'All clear: nothing is out of stock. A stock-out shows here when one is recorded.'],
];
for (const width of [360, 390, 1280]) {
  test(`other modules: each empty list says what empty means, on the empty-state card (${width}px)`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: 800, clock: CLOCK, touch: width < 500 });
    await page.evaluate(async () => {
      const { loadSyntheticHospital, currentHour } = await import('./core/generator.js');
      const core = window.ospeli.core; await core.reset();
      await loadSyntheticHospital(core, { end: currentHour(Date.parse(core.now())), modules: false });
    });
    for (const [role, path, id, words] of EMPTY_LISTS) {
      await setRole(page, role);
      await page.evaluate((p) => { location.hash = p; }, path);
      const empty = page.locator(`#main [data-test="${id}"]`);
      await empty.waitFor();
      assert.equal(await empty.textContent(), words, `${role} ${path}`);
      const r = await empty.evaluate((e) => {
        const b = e.getBoundingClientRect(); const cs = getComputedStyle(e);
        return { card: e.classList.contains('empty-state'), dashed: cs.borderTopStyle, right: b.right, px: parseFloat(cs.fontSize), seen: b.height > 0 && cs.visibility !== 'hidden' };
      });
      assert.ok(r.card && r.dashed === 'dashed' && r.seen && r.right <= width && r.px >= 15, `${id}: ${JSON.stringify(r)}`);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, id);
    }
    assert.deepEqual(errors, []);
    await context.close();
  });
}

// Item 2, the lists the crew left on 28 Nov: each was a bare line in plain or bold text. Each now
// says what the empty list means on the same dashed card. A list that shows once a place is picked
// is checked after picking the first place in that list (an empty site has nothing open anywhere).
const MORE_EMPTY_LISTS = [
  ['pharmacist', '#/pharmacy', null, 'queue-empty', 'All clear: nothing is waiting to be dispensed. A new request shows here as soon as a ward sends it.'],
  ['transport-coordinator', '#/transfers/board', null, 'queue-empty', 'All clear: no journey is waiting for a vehicle. A new booking shows here as soon as it is made.'],
  ['ward-nurse', '#/transfers', '#req-pickup', 'from-here-empty', 'No transfer is open from here. A journey you book shows here until it arrives.'],
  ['lab-reception', '#/diagnostics', null, 'nothing-on-the-way', 'All clear: no specimen is on the way to the lab. A specimen shows here once it is collected on the ward.'],
  ['ward-nurse', '#/diagnostics', '#dx-ward', 'requests-empty', /^No request is open or from the last \d+ hours here\. A request shows here as soon as it is made\.$/],
  ['supply-manager', '#/stores/outs', null, 'outs-ended-none', 'No stock-out has been closed yet. A stock-out moves here once it is closed.'],
  ['supply-manager', '#/stores', null, 'stuck-orders-none', 'All clear: no order is open. An order shows here from its request until it is received.'],
];
for (const width of [360, 390, 1280]) {
  test(`the remaining lists: each empty list says what empty means, on the empty-state card (${width}px)`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: 800, clock: CLOCK, touch: width < 500 });
    await page.evaluate(async () => {
      const { loadSyntheticHospital, currentHour } = await import('./core/generator.js');
      const core = window.ospeli.core; await core.reset();
      await loadSyntheticHospital(core, { end: currentHour(Date.parse(core.now())), modules: false });
    });
    for (const [role, path, pick, id, words] of MORE_EMPTY_LISTS) {
      await setRole(page, role);
      await page.evaluate((p) => { location.hash = p; }, path);
      if (pick) {
        const sel = page.locator(`#main .mod-${path.split('/')[1]} ${pick}`);
        await sel.waitFor();
        const first = await sel.evaluate((s) => [...s.options].find((o) => o.value)?.value);
        await sel.selectOption(first);
      }
      // Scoped to this module, so a list with the same name on the page before is never read.
      const empty = page.locator(`#main .mod-${path.split('/')[1]} [data-test="${id}"]`);
      await empty.waitFor();
      const text = await empty.textContent();
      if (words instanceof RegExp) assert.match(text, words, `${role} ${path}`); else assert.equal(text, words, `${role} ${path}`);
      const r = await empty.evaluate((e) => {
        const b = e.getBoundingClientRect(); const cs = getComputedStyle(e);
        return { card: e.classList.contains('empty-state'), dashed: cs.borderTopStyle, right: b.right, px: parseFloat(cs.fontSize), seen: b.height > 0 && cs.visibility !== 'hidden' };
      });
      assert.ok(r.card && r.dashed === 'dashed' && r.seen && r.right <= width && r.px >= 15, `${id}: ${JSON.stringify(r)}`);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, id);
    }
    assert.deepEqual(errors, []);
    await context.close();
  });
}

// Issue #250 (split from #84 item 2): the diagnostics manager's released-results list (turnaround
// by test group) and the equipment list were bare bold lines. A site with no module history and no
// analyser or scanner in its places: both lists are empty, and each says what that means and when
// something will show, on the same dashed card.
const DX_EMPTY_LISTS = [
  ['tat-empty', /^No result released in the last \d+ days\. A test group shows here with its times once a result is released\.$/],
  ['equipment-empty', 'No analyser or scanner on this site yet. Each one shows here, with whether it is working, once it is added to the site.'],
];
for (const width of [360, 390, 1280]) {
  test(`diagnostics: released results and equipment, empty, say what empty means on the empty-state card (${width}px)`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: 800, clock: CLOCK, touch: width < 500 });
    await page.evaluate(async () => {
      const { generateHospital, currentHour } = await import('./core/generator.js');
      const { isEquipment } = await import('./modules/diagnostics/logic.js');
      const core = window.ospeli.core; await core.reset();
      const { entities, events } = generateHospital({ end: currentHour(Date.parse(core.now())), modules: false });
      const gone = new Set(entities.filter(isEquipment).map((e) => e.id));
      await core.putEntities(entities.filter((e) => !gone.has(e.id)), 'system', 'example site, no analyser or scanner');
      await core.appendEvents(events.filter((ev) => !gone.has(ev.subject) && !gone.has(ev.data?.assetId)), 'system', 'example events');
      await core.setMeta('synthetic', true); await core.setMeta('setup', 'done');
    });
    await setRole(page, 'diagnostics-manager');
    await page.evaluate(() => { location.hash = '#/diagnostics'; });
    for (const [id, words] of DX_EMPTY_LISTS) {
      const empty = page.locator(`#main .mod-diagnostics [data-test="${id}"]`);
      await empty.waitFor();
      const text = await empty.textContent();
      if (words instanceof RegExp) assert.match(text, words, id); else assert.equal(text, words, id);
      const r = await empty.evaluate((e) => {
        const b = e.getBoundingClientRect(); const cs = getComputedStyle(e);
        return { card: e.classList.contains('empty-state'), dashed: cs.borderTopStyle, right: b.right, px: parseFloat(cs.fontSize), seen: b.height > 0 && cs.visibility !== 'hidden' };
      });
      assert.ok(r.card && r.dashed === 'dashed' && r.seen && r.right <= width && r.px >= 15, `${id}: ${JSON.stringify(r)}`);
    }
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
    assert.deepEqual(errors, []);
    await context.close();
  });
}
