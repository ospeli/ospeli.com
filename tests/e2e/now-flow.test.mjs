// Now (navigation v2, ospeli/ospeli docs/design/navigation-v2.md "Now"; walk-first week crew plan,
// night 1 part d): the department's flow strip from data already on the device, "Needs you, in flow
// order", "From your walks", and Key numbers only where they describe the department (#166 item 1).
// Synthetic example hospital; made-up requests only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';
import { DEPARTMENTS } from '../../web/app/modules/departments.js';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-17T14:20:00Z';
const route = (page, h) => page.waitForFunction((x) => document.documentElement.dataset.route === x, h);
const go = async (page, h) => { await page.evaluate((x) => { location.hash = x; }, h); await route(page, h); };
const asHuman = (page, name, input, role) => page.evaluate(async ([n, i, r]) => {
  const { runCommand } = await import('./core/commands.js');
  return runCommand(window.ospeli.core, n, i, { type: 'human', role: r });
}, [name, input, role]);

for (const [width, height] of [[360, 640], [390, 844]]) {
  test(`${width} px: Imaging's flow strip has its four stages in order, 44 px tiles, no sideways scroll, and Leave opens Transfers`, async () => {
    const { page, context, errors } = await openPage(env, { width, height, touch: true, department: 'imaging', clock: CLOCK });
    await page.waitForSelector('[data-test="now-flow"]');
    // #183: a tile's accessible name is its own text (no aria-label), so read the text.
    const tiles = await page.locator('.flow-tile').evaluateAll((els) => els.map((e) => ({ stage: e.dataset.stage, name: e.querySelector('.flow-name').textContent, n: e.querySelector('.flow-n').textContent, h: e.getBoundingClientRect().height, w: e.getBoundingClientRect().width, top: e.getBoundingClientRect().top, label: e.textContent.replace(/\s+/g, ' ').trim(), aria: e.getAttribute('aria-label') })));
    assert.deepEqual(tiles.map((t) => t.name), ['Arrive', 'Prep', 'Scan', 'Leave']);
    for (const t of tiles) { assert.ok(t.h >= 44 && t.w >= 44, `${t.name}: a ${t.w} by ${t.h} px tile`); assert.equal(t.top, tiles[0].top, `${t.name} is on the same row`); }
    // Honest counts: Prep and Scan have no source, so a dash and the words "not counted yet", never a number.
    assert.equal(tiles[1].n, '–'); assert.equal(tiles[2].n, '–');
    assert.match(tiles[1].label, /^Prep – not counted yet\. /);
    for (const t of tiles) assert.equal(t.aria, null, `${t.name}: named by its own text`);
    assert.match(await page.textContent('[data-test="flow-key"]'), /Prep and Scan are not counted yet\./);
    assert.match(tiles[0].n, /^\d+$/); assert.match(tiles[3].n, /^\d+$/);
    // #183 item 4: the stages cannot be edited on screen, so nothing says they can.
    assert.equal(await page.locator('.flow-caption').count(), 0);
    assert.doesNotMatch(await page.textContent('[data-test="now-flow"]'), /can edit/);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'no sideways scroll');
    // Imaging does not lead with ward and emergency numbers (#166 item 1); its pages and the footer stay.
    assert.equal(await page.locator('#kpi-h').count(), 0);
    assert.ok(await page.locator('[data-test="role-shortcuts"] a').count() >= 3);
    assert.equal(await page.textContent('[data-test="now-foot"]'), 'Synthetic demo data · no real patients or sites');
    // A stage served by two pages lists them; a stage served by one opens it.
    await page.locator('.flow-tile[data-stage="scan"]').tap();
    assert.deepEqual(await page.locator('[data-test="flow-pick"] a').evaluateAll((as) => as.map((a) => [a.getAttribute('href'), a.textContent])), [['#/engineering', 'Engineering'], ['#/diagnostics', 'Diagnostics']]);
    assert.equal(await page.getAttribute('.flow-tile[data-stage="scan"]', 'aria-expanded'), 'true');
    await page.locator('.flow-tile[data-stage="leave"]').tap();
    await route(page, '#/transfers');
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test('every department has a strip of four stages, numbers only where the data has them, and the mango bar only with a real wait', async () => {
  const { page, context, errors } = await openPage(env, { width: 360, height: 640, touch: true, department: 'wards', clock: CLOCK });
  for (const d of DEPARTMENTS) {
    // Back to Now. Coming from the first open's address ("", no hash) this is a new address, so the
    // page is drawn again. Wait for that draw before choosing a department (#133): on a busy machine
    // it landed between chooseDepartment's key presses: the department stayed "wards" with the
    // sheet closed (drawn 3 against 2), and the helper's wait timed out.
    const was = await page.evaluate(() => ({ hash: location.hash, drawn: Number(document.documentElement.dataset.drawn || 0) }));
    await page.evaluate(() => { location.hash = '#/home'; });
    if (was.hash !== '#/home') await page.waitForFunction((n) => Number(document.documentElement.dataset.drawn || 0) > n, was.drawn);
    const { chooseDepartment } = await import('./helpers.mjs');
    await chooseDepartment(page, d.id);
    // The page is drawn again for the department: wait for its own stages, then check them.
    // Stages counted by a planned module have no tile (#183 item 4); a tile may carry its own words.
    const want = d.stages.filter((s) => !s.planned).map((s) => s.tile || s.name);
    await page.waitForFunction((w) => JSON.stringify([...document.querySelectorAll('.flow-tile .flow-name')].map((e) => e.textContent)) === w, JSON.stringify(want), { timeout: 10000 }).catch(() => {});
    assert.equal(await page.textContent('#main h1'), d.name, `${d.id}: Now is drawn for the department`);
    const names = await page.locator('.flow-tile .flow-name').allTextContents();
    assert.deepEqual(names, want, d.id);
    const bars = await page.locator('[data-test="flow-wait-bar"]').count();
    const line = await page.locator('[data-test="flow-wait"]').count();
    assert.ok(bars <= 1 && bars === line, `${d.id}: one mango bar with its words, or none`);
    // #183 item 1: the wait is named with what it is for and its unit; "Longest wait now" only over every stage.
    if (line) assert.match(await page.textContent('[data-test="flow-wait"]'), /^→(Longest wait now|Longest timed wait|Only timed wait): (\d+ min|\d+ h( \d+ min)?) (for|to) [a-z ]+ \(1 (patient|journey|request)\)$/);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${d.id}: no sideways scroll`);
    assert.equal(await page.locator('#kpi-h').count(), ['wards', 'emergency', 'whole-hospital'].includes(d.id) ? 1 : 0, `${d.id}: Key numbers`);
  }
  // Wards: the counts are the bed board's and the transfers board's own figures.
  await (await import('./helpers.mjs')).chooseDepartment(page, 'wards');
  await page.waitForSelector('[data-test="now-flow"]');
  const board = await asHuman(page, 'ospeli_beds_board', { format: 'short' }, 'ward-nurse');
  const n = (id) => page.textContent(`.flow-tile[data-stage="${id}"] .flow-n`);
  assert.equal(await n('stay'), String(board.wards.reduce((s, w) => s + w.counts.occupied, 0)));
  assert.equal(await n('ready'), String(board.wards.reduce((s, w) => s + w.counts['expected-discharge'], 0)));
  // #183 item 3: Stay + Expected to leave is every occupied bed, and the key says that total.
  const occupied = board.wards.reduce((s, w) => s + w.counts.occupied + w.counts['expected-discharge'], 0);
  assert.equal(Number(await n('stay')) + Number(await n('ready')), occupied);
  assert.match(await page.textContent('[data-test="flow-key"]'), new RegExp(`${occupied} occupied beds;`));
  assert.equal(await n('arrive'), String(board.waiting.length));
  assert.deepEqual(errors, []);
  await context.close();
});

test('Needs you follows the flow: Scan (Engineering) before Leave (Transfers), whatever came first; nothing invented when nothing needs the person', async () => {
  const { page, context, errors } = await openPage(env, { width: 390, height: 844, touch: true, department: 'imaging', clock: CLOCK });
  await page.waitForSelector('[data-test="now-needs"]');
  assert.equal(await page.locator('[data-test="needs-list"]').count(), 0);
  assert.match(await page.textContent('[data-test="needs-none"]'), /^Nothing needs you right now/);
  // A journey out of Imaging first, then a fault on an Imaging X-ray room.
  const trip = await asHuman(page, 'ospeli_transfers_request', { type: 'between-sites', fromPlace: 'dept-imaging', toSite: 'site-north', needed: 'asap', mobility: 'wheelchair', escort: 'none', equipment: ['none'] }, 'ae-nic');
  assert.equal(trip.status, 'done');
  const fault = await asHuman(page, 'ospeli_workorders_report_fault', { assetId: 'asset-xray-1', fault: (await asHuman(page, 'ospeli_assets_list', { locationId: 'dept-imaging' }, 'ward-nurse')).assets.find((a) => a.id === 'asset-xray-1').faults[0], priority: 'urgent' }, 'ward-nurse');
  assert.equal(fault.status, 'done');
  await go(page, '#/journey'); await go(page, '#/home');
  await page.waitForSelector('[data-test="needs-list"]');
  const cards = await page.locator('[data-test="needs-list"] .needs-card').evaluateAll((as) => as.map((a) => ({ where: a.querySelector('[data-test="needs-where"]').textContent, chips: [...a.querySelectorAll('.chip-word')].map((c) => c.textContent), href: a.getAttribute('href'), h: a.getBoundingClientRect().height })));
  assert.deepEqual(cards.map((c) => c.where), ['At Scan · Engineering', 'At Leave · Transfers']);
  assert.match(cards[0].chips[0], /^1 open work order/);
  assert.match(cards[1].chips[0], /^1 waiting for a vehicle/);
  assert.deepEqual(cards.map((c) => c.href), ['#/engineering', '#/transfers']);
  for (const c of cards) assert.ok(c.h >= 44);
  // Status in words, upper case only by style.
  assert.equal(await page.locator('[data-test="needs-where"]').first().evaluate((e) => getComputedStyle(e).textTransform), 'uppercase');
  assert.deepEqual(errors, []);
  await context.close();
});

test('From your walks: nothing before a walk; after a finished walk, its longest wait in one sentence and See map', async () => {
  const { page, context, errors } = await openPage(env, { width: 360, height: 640, touch: true, department: 'imaging', clock: CLOCK });
  await page.waitForSelector('[data-test="now-flow"]');
  assert.equal(await page.locator('[data-test="now-walks"]').count(), 0);
  await go(page, '#/process');
  await page.waitForSelector('[data-test="walk-start"]');
  await page.tap('[data-test="walk-start"]'); await page.tap('[data-test="walk-before-ok"]');
  await page.waitForSelector('[data-test="walk"][data-state="waiting"]');
  // Imaging's "Arrived" is a one-tap moment since 2 Dec 2026 (#199 point 1): the clock starts there, 2 min after "Start the walk".
  await page.clock.fastForward(120 * 1000);
  await page.tap('[data-test="walk-main"]');
  await page.waitForFunction(() => document.querySelector('[data-test="walk-main"]')?.textContent.trim() === 'Registered starts');
  for (const [wait, work] of [[420, 90]]) {
    await page.clock.fastForward(wait * 1000);
    await page.tap('[data-test="walk-main"]'); await page.waitForSelector('[data-test="walk"][data-state="step"]');
    await page.clock.fastForward(work * 1000);
    // Since the step list is on the walk screen (27 Nov) a list step is named as it starts: no naming sheet, one saved line.
    await page.tap('[data-test="walk-main"]'); await page.waitForSelector('[data-test="walk"][data-state="waiting"]');
    await page.waitForSelector('[data-test="walk-flash"]');
    assert.equal(await page.locator('[data-test="walk-sheet"]').count(), 0);
  }
  const second = await page.evaluate(async () => { const { runCommand } = await import('./core/commands.js'); return (await runCommand(window.ospeli.core, 'ospeli_walks_get', {}, { type: 'human', role: 'radiographer' })).walk.steps[1].name; });
  await page.tap('[data-test="walk-finish"]'); await page.tap('[data-test="walk-finish-yes"], [data-test="walk-check-later"]');
  await page.waitForSelector('[data-test="walk-answer"]');
  await go(page, '#/home');
  await page.waitForSelector('[data-test="now-walks"]');
  // #329: Now says the Result headline's own words, so the step name is in quotes as there.
  // ospeli/ospeli#376: a walk with no name makes a map named after what it followed ("Patient visit" at
  // Imaging), never "Walk 1" (was `Walk 1: longest wait ...`).
  assert.equal(await page.textContent('[data-test="now-walk-line"]'), `Patient visit: longest wait 7 min before “${second}”`);
  await page.locator('[data-test="now-walk-map"]').tap();
  await route(page, '#/process/map-001');
  assert.deepEqual(errors, []);
  await context.close();
});
