// The waste log lists today's records (ospeli/ospeli#232, item 11 of #155, second half): after
// "Saved", the facilities assistant sees what was recorded today on the waste screen itself, not
// only in the manager's figures. At 360, 390 and 1280 px: two collections recorded, both on a
// "Recorded today" list (place, which waste, time), newest first; read from the log the app already
// keeps (no new stored field or event); 44 px taps, 15 px text, no sideways scroll. Fictional data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole, waitUntil } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-19T14:00:00Z';
async function go(page, role, hash) {
  await setRole(page, role);
  await waitUntil(page, async (r) => (await window.ospeli.core.getMeta('role')) === r, role);
  await page.evaluate((h) => {
    const x = document.querySelector('.fac');
    if (x) x.dataset.stale = 'true';
    if (location.hash === h) location.hash = '#/today';
    setTimeout(() => { location.hash = h; }, 0);
  }, hash);
  await page.waitForFunction((r) => {
    const x = document.querySelector('.fac');
    return x && !x.dataset.stale && x.dataset.role === r && x.dataset.screen === 'waste' && x.querySelector('.page-head');
  }, role);
}
const pick = async (page, sel, phone) => { const l = page.locator(sel).first(); await l.scrollIntoViewIfNeeded(); if (phone) await l.tap(); else await l.click(); };
const waitSaved = async (page, re) => {
  await page.waitForFunction((src) => new RegExp(src).test(document.querySelector('[data-test="saved"]')?.textContent || ''), re.source);
  await page.waitForTimeout(400);
};
const phoneProblems = (page, scope) => page.evaluate((s) => {
  const out = [];
  for (const el of document.querySelectorAll(`${s} button, ${s} a, ${s} select, ${s} summary`)) {
    const r = el.getBoundingClientRect();
    if (r.height && r.height < 44) out.push(`${el.tagName} "${el.textContent.trim().slice(0, 30)}" is ${Math.round(r.height)} px tall`);
  }
  for (const el of document.querySelectorAll(`${s}, ${s} *`)) {
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    const size = parseFloat(getComputedStyle(el).fontSize);
    if (own && el.getClientRects().length && !el.closest('.sr-only') && size < 15) out.push(`"${el.textContent.trim().slice(0, 30)}" is ${size} px`);
  }
  return out;
}, scope);

for (const width of [360, 390, 1280]) {
  const phone = width < 1000;
  test(`at ${width} px the waste log shows "Recorded today" with both new collections, newest first, with place, waste and time; nothing new is stored`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: 844, touch: phone, clock: CLOCK, path: '#/facilities' });
    await go(page, 'facilities-assistant', '#/facilities/waste');
    const kinds = () => page.evaluate(async () => (await window.ospeli.core.events()).map((e) => e.type));
    const before = await kinds();

    const record = async (place, stream, containers) => {
      await pick(page, '[data-tile="waste-collected"]', phone);
      await page.locator('[data-test="waste-place"]').selectOption(place);
      await pick(page, `[data-test="stream"] [data-value="${stream}"]`, phone);
      await pick(page, `[data-test="containers"] [data-value="${containers}"]`, phone);
      await pick(page, '[data-test="waste-save"]', phone);
    };
    await record('bld-main-b', 'sharps', 2);
    await waitSaved(page, /Saved: Sharps, Building B/);
    await page.clock.runFor(60_000); // a minute later
    await record('dept-emergency', 'infectious', 3);
    await waitSaved(page, /Saved: Infectious/);

    const list = page.locator('[data-test="waste-today"]');
    assert.equal(await list.count(), 1, 'a "Recorded today" list on the waste screen');
    assert.match(await list.locator('h2').textContent(), /^Recorded today/);
    const rows = await list.locator('li').evaluateAll((xs) => xs.map((x) => ({ place: x.dataset.place, stream: x.dataset.stream, text: x.textContent, time: x.querySelector('time')?.textContent || '' })));
    assert.ok(rows.length >= 2, `both collections are listed (saw ${rows.length})`);
    assert.equal(rows[0].place, 'dept-emergency', 'newest first');
    assert.equal(rows[0].stream, 'infectious');
    assert.match(rows[0].text, /Infectious/);
    assert.match(rows[0].text, /3 containers collected/);
    assert.match(rows[0].time, /^\d{2}:\d{2}$/, 'the time it was recorded');
    assert.equal(rows[1].place, 'bld-main-b');
    assert.equal(rows[1].stream, 'sharps');
    assert.match(rows[1].text, /Sharps/);
    assert.match(rows[1].text, /Building B/);
    assert.match(rows[1].time, /^\d{2}:\d{2}$/);
    assert.ok(rows[0].time >= rows[1].time, 'the newer one has the later time');

    // Only the two waste records (and their audit lines) were stored: no new kind of event.
    const added = (await kinds()).slice(before.length);
    assert.equal(added.filter((t) => t === 'facilities.waste-recorded').length, 2);
    assert.deepEqual([...new Set(added)].filter((t) => !before.includes(t) && t !== 'facilities.waste-recorded'), [], 'no new kind of stored event');

    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), 0, 'no sideways scroll');
    if (phone) assert.deepEqual(await phoneProblems(page, '[data-test="waste-today"]'), []);
    assert.deepEqual(errors, []);
    await context.close();
  });
}
