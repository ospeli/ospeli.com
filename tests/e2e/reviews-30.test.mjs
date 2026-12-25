// 25 Dec 2026, 30 reviews of the site and the app: what the walk and its result must do now.
//   - a dialog that closes hands the focus to the page's heading, never to the top of the document
//   - a walk's times are on the clock the top bar shows, whatever time zone the phone is in
//   - "Undo tap" stays until the next tap
//   - on a short screen (a phone sideways, a page at 400%) the walk's main button is always in reach
//   - the example's results agree with themselves, and say when there are too few walks to compare
// Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const open = (o) => openPage(env, { width: 390, height: 844, touch: true, example: null, department: null, locale: 'en-GB', timezoneId: 'UTC', ...o });

test('closing "Where do you work?" on a new phone puts the focus on the page, not on the body', async () => {
  const { context, page, errors } = await open({ ask: true });
  await page.waitForSelector('#dept-sheet[open]');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('#dept-sheet[open]') && document.activeElement !== document.body);
  const on = await page.evaluate(() => { const a = document.activeElement; return { heading: a.tagName === 'H1' && a.getClientRects().length > 0, main: a.id === 'main', text: a.textContent.slice(0, 40) }; });
  assert.ok(on.heading || on.main, `focus is on "${on.text}"`);
  // Opened from its button, it goes back to the button, as before.
  await page.locator('#dept-btn').tap(); await page.waitForSelector('#dept-sheet[open]');
  await page.locator('#dept-sheet [data-test="dept-close"]').tap();
  await page.waitForFunction(() => document.activeElement?.id === 'dept-btn');
  assert.deepEqual(errors, []);
  await context.close();
});

test('the example result: site time, the answer first with its limit in the same card, and every open action has not had its effect', async () => {
  const { context, page, errors } = await open({ path: '#/process/map-002' });
  await page.waitForSelector('[data-test="walk-answer"]');
  assert.match(await page.textContent('[data-test="walk-few"]'), /^Too few walks to compare yet\.$/);
  // 12 fresh checkers: opening on "Too few walks" read as broken. The answer comes first, its before next, its limit right under.
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('[data-test="walk-answer"] > *')].slice(0, 3).map((e) => e.dataset.test)), ['walk-longest', 'walk-before-change', 'walk-few']);
  const top = await page.textContent('#top-time .top-clock');
  assert.equal(await page.evaluate(() => { const d = new Date(Date.now() - 4 * 3600e3); return d.toISOString().slice(11, 13); }), top.slice(0, 2), 'the top bar is on the site clock');
  // The clinic's walks start in its opening hours; on the phone's own zone (UTC) they read four hours later.
  const text = await page.evaluate(() => document.querySelector('#main').textContent);
  const starts = [...text.matchAll(/Walk \d+ · [^·]*?(\d\d):\d\d/g)].map((m) => Number(m[1]));
  assert.ok(starts.length >= 6, `the bars name their start (${starts})`);
  assert.ok(starts.every((x) => x >= 8 && x <= 15), `site hours: ${starts}`);
  assert.match(text, /Give each patient their own arrival time at Riverside too/);
  assert.doesNotMatch(text, /No after yet/, 'the action behind the change is done, with its after');
  assert.equal((await page.textContent('[data-test="synthetic-badge"]')).trim(), 'Made-up data');
  await page.evaluate(() => { location.hash = '#/process/map-001'; });
  await page.waitForFunction(() => /Clinic visit \(Central\)/.test(document.querySelector('#main').textContent) && document.querySelector('[data-test="walk-answer"]'));
  assert.equal(await page.locator('[data-test="walk-few"]').count(), 0, 'Central has enough walks on each side');
  assert.deepEqual(errors, []);
  await context.close();
});

test('Undo stays until the next tap, minutes later too', async () => {
  const { context, page, errors } = await open({ path: '#/process/walk', clock: '2026-12-01T13:00:00Z' });
  await page.locator('[data-test="walk-before-ok"]').tap();
  await page.locator('[data-test="walk-main"]').tap();
  await page.waitForSelector('[data-test="walk-undo"]');
  await page.clock.runFor(5 * 60 * 1000);
  assert.equal(await page.locator('[data-test="walk-undo"]').count(), 1);
  await page.locator('[data-test="walk-undo"]').tap();
  await page.waitForFunction(() => /arrived/i.test(document.querySelector('[data-test="walk-main"]').textContent));
  assert.equal(await page.locator('[data-test="walk-undo"]').count(), 0, 'the tap is taken back once');
  assert.deepEqual(errors, []);
  await context.close();
});

for (const [width, height] of [[844, 390], [320, 256]]) {
  test(`${width}x${height}: the walk's main button is on the screen at every step, and the page reaches the rest`, async () => {
    const { context, page, errors } = await open({ width, height, path: '#/process/walk', clock: '2026-12-01T13:00:00Z' });
    await page.locator('[data-test="walk-before-ok"]').tap();
    const main = page.locator('[data-test="walk-main"]');
    for (let i = 0; i < 6; i += 1) {
      await main.waitFor();
      const r = await main.evaluate((m) => { const b = m.getBoundingClientRect(); const at = document.elementFromPoint((b.left + b.right) / 2, (b.top + b.bottom) / 2); return { top: b.top, bottom: b.bottom, hit: m.contains(at), high: innerHeight }; });
      assert.ok(r.hit && r.top >= 0 && r.bottom <= r.high, `tap ${i + 1}: ${JSON.stringify(r)}`);
      assert.ok(r.bottom - r.top >= 44, 'a 44 px target');
      if (i === 5) break;
      await main.tap(); await page.clock.runFor(20000);
    }
    // Finish walk, Pause and Undo are reached by scrolling, clear of the pinned button.
    for (const id of ['walk-finish', 'walk-pause', 'walk-undo']) {
      const hit = await page.evaluate((x) => { const e = document.querySelector(`[data-test="${x}"]`); if (!e) return null; e.scrollIntoView({ block: 'center' }); const b = e.getBoundingClientRect(); return e.contains(document.elementFromPoint((b.left + b.right) / 2, (b.top + b.bottom) / 2)); }, id);
      assert.notEqual(hit, false, `${id} is under something`);
    }
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth) <= 0, 'no sideways scroll');
    assert.deepEqual(errors, []);
    await context.close();
  });
}

test('Undo of a pause goes after 10 seconds, so time stepped out is never counted as work by a late tap', async () => {
  const { context, page, errors } = await open({ path: '#/process/walk', clock: '2026-12-01T13:00:00Z' });
  await page.locator('[data-test="walk-before-ok"]').tap();
  await page.locator('[data-test="walk-main"]').tap();
  await page.clock.runFor(5000);
  await page.locator('[data-test="walk-pause"]').tap();
  await page.waitForSelector('[data-state="paused"]');
  assert.equal(await page.locator('[data-test="walk-undo"]').count(), 1, 'a wrong tap can be taken back at once');
  await page.clock.runFor(11000);
  assert.equal(await page.locator('[data-test="walk-undo"]').count(), 0, 'not later');
  assert.equal(await page.locator('[data-test="walk-main"]').count(), 1, 'I am back stays');
  assert.deepEqual(errors, []);
  await context.close();
});

test('Reset also forgets an unsaved step name and the last picks', async () => {
  const { context, page, errors } = await open({ path: '#/data' });
  await page.evaluate(() => { localStorage.setItem('ospeli-walk-draft', '{"name":"typed"}'); localStorage.setItem('other-site', 'kept'); });
  page.on('dialog', (d) => d.accept());
  await page.getByRole('button', { name: 'Reset device data' }).tap();
  await page.waitForFunction(() => /Device data cleared/.test(document.body.textContent));
  assert.deepEqual(await page.evaluate(() => [localStorage.getItem('ospeli-walk-draft'), localStorage.getItem('other-site')]), [null, 'kept']);
  assert.deepEqual(errors, []);
  await context.close();
});
