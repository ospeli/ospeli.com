// Pilot pack P11, ospeli/ospeli#341: "Received". On the ward's count screen a stores issue still on
// its way after the site's set time is flagged "Not received after 2 h", and the tap that closes it
// says "Received" (44 px or more); on the transport board a journey at its destination with no
// Received after the set time is flagged. 360, 390 and 1280 px, no sideways scroll, no console
// error. Fictional data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole, waitUntil } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-10T14:00:00Z';
const MIN = 60e3;
const cmd = (page, name, input, role) => page.evaluate(async ([n, i, r]) => {
  const { runCommand } = await import('/app/core/commands.js');
  return runCommand(window.ospeli.core, n, i, { type: 'human', role: r });
}, [name, input, role]);
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
const smallText = (page, root) => page.evaluate((sel) => {
  const out = [];
  for (const el of document.querySelectorAll(`${sel} *`)) {
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    const size = parseFloat(getComputedStyle(el).fontSize);
    if (own && el.getClientRects().length && !el.closest('.sr-only') && size < 15) out.push(`"${el.textContent.trim().slice(0, 30)}" is ${size} px`);
  }
  return out;
}, root);
async function open(page, role, hash, root) {
  await setRole(page, role);
  await waitUntil(page, async (r) => (await window.ospeli.core.getMeta('role')) === r, role);
  await page.evaluate(([target, sel]) => { if (location.hash === target) return; const x = document.querySelector(sel); if (x) x.dataset.stale = 'true'; location.hash = target; }, [hash, root]);
  await page.waitForFunction(([r, sel]) => { const x = document.querySelector(sel); return x && !x.dataset.stale && x.dataset.role === r && x.childElementCount > 1; }, [role, root]);
}

for (const width of [360, 390, 1280]) {
  test(`${width} px: a stores issue with no Received after the set time is flagged on the ward; one tap on "Received" closes it`, async () => {
    const { context, page, errors } = await openPage(env, { width, touch: width < 500, clock: CLOCK, path: '#/stores' });
    for (const q of (await cmd(page, 'ospeli_stock_requests', { placeId: 'ward-b1' }, 'ward-nurse')).requests) {
      await cmd(page, 'ospeli_stock_request_cancel', { requestId: q.id, reason: 'Supplied another way' }, 'ward-nurse');
    }
    const lv = await cmd(page, 'ospeli_stock_levels', { placeId: 'ward-b1', itemId: 'gloves-m' }, 'ward-nurse');
    const c = await cmd(page, 'ospeli_stock_count', { placeId: 'ward-b1', lines: [{ itemId: 'gloves-m', qty: 0 }], seenSeq: lv.asOfSeq }, 'ward-nurse');
    assert.ok(c.requestId, 'the count asks the store');
    await cmd(page, 'ospeli_stock_issue', { requestId: c.requestId }, 'storekeeper');
    const req = c.requestId;
    // Two hours and a minute later, still not received.
    await page.clock.setSystemTime(new Date(Date.parse(CLOCK) + 121 * MIN));
    await open(page, 'ward-nurse', '#/stores/count', '.sto');
    await page.selectOption('[data-test="count-ward"]', 'ward-b1');
    const li = page.locator(`[data-test="arrivals"] [data-request="${req}"]`);
    await li.waitFor();
    assert.equal(await li.locator('[data-test="not-received"]').textContent(), 'Not received after 2 h');
    const btn = li.locator('[data-test="arrived"]');
    assert.equal(await btn.textContent(), 'Received');
    await btn.scrollIntoViewIfNeeded();
    assert.ok((await btn.boundingBox()).height >= 44, 'the Received button is at least 44 px tall');
    assert.deepEqual(await smallText(page, '[data-test="arrivals"]'), [], 'no text under 15 px');
    assert.ok(await noSideways(page) <= 0, 'no sideways scroll');
    await btn.click();
    await page.waitForFunction((r) => document.querySelector(`[data-test="ward-requests"] [data-request="${r}"]`)?.dataset.state === 'arrived', req);
    assert.equal(await page.locator('[data-test="not-received"]').count(), 0, 'received: no longer flagged');
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test('390 px: a journey at its destination with no Received after the set time is flagged on the transport board', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, touch: true, clock: CLOCK, path: '#/transfers' });
  const ask = { type: 'discharge', fromPlace: 'ward-b1', toOutside: 'home', needed: 'asap', mobility: 'walks', escort: 'none', equipment: ['none'], again: true };
  const { transferId: id } = await cmd(page, 'ospeli_transfers_request', ask, 'ward-nurse');
  await cmd(page, 'ospeli_transfers_assign', { transferId: id, vehicleId: 'asset-vehicle-1' }, 'transport-coordinator');
  for (const step of ['arrived-pickup', 'departed', 'arrived-destination']) await cmd(page, 'ospeli_transfers_step', { transferId: id, step }, 'driver');
  await page.clock.setSystemTime(new Date(Date.parse(CLOCK) + 31 * MIN));
  await open(page, 'transport-coordinator', '#/transfers', '.trf');
  const row = page.locator(`[data-transfer="${id}"]`).first();
  await row.waitFor();
  assert.equal(await row.locator('[data-test="not-received"]').textContent(), 'Not received after 30 min');
  assert.match(await page.locator('[data-test="board-counts"] [data-count="road"]').textContent(), /1 not received/);
  assert.deepEqual(await smallText(page, '.trf'), [], 'no text under 15 px');
  assert.ok(await noSideways(page) <= 0, 'no sideways scroll');
  assert.deepEqual(errors, []);
  await context.close();
});
