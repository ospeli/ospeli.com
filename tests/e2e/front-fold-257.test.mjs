// Issue ospeli/ospeli#257 (from #216 point 7): on a phone the front page's first screen ended in
// about 200 px of empty sand and the visit bar started on screen two, so a visitor could not see
// there was more. The founder's 28 Nov layout stays: the headline, the one filled button and the
// line under it are wholly on the first screen; now the top of the next section (the "Longest
// wait" chip, or the visit bar's top edge) also shows, as a sign that the page goes on. No
// sideways scroll. On a desktop the visit bar still starts below the first screen (home-v2).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

async function measure(width, height, phone) {
  const context = await env.browser.newContext({ viewport: { width, height }, isMobile: phone, hasTouch: phone });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(`${env.base}/`);
  await page.waitForLoadState('networkidle');
  const m = await page.evaluate(() => {
    const r = (s) => { const b = document.querySelector(s).getBoundingClientRect(); return { top: b.top, bottom: b.bottom }; };
    return {
      h: innerHeight,
      h1: r('h1'), btn: r('.act .btn'), note: r('.act .note'),
      chip: r('.visit .chip'), bar: r('.visit .bar'),
      wide: document.documentElement.scrollWidth > innerWidth,
      scrolled: scrollY,
    };
  });
  await context.close();
  return { m, errors };
}

for (const [width, height] of [[360, 780], [390, 844]]) {
  test(`phone ${width} by ${height}: headline, button and line wholly on the first screen, and the top of the visit (chip or bar) shows below them`, async () => {
    const { m, errors } = await measure(width, height, true);
    const info = JSON.stringify(m);
    assert.equal(m.scrolled, 0);
    for (const k of ['h1', 'btn', 'note']) assert.ok(m[k].top >= 0 && m[k].bottom <= m.h, `${k} not wholly on the first screen: ${info}`);
    const nextTop = Math.min(m.chip.top, m.bar.top);
    assert.ok(nextTop < m.h, `next section starts at ${nextTop} px, below the ${m.h} px screen: ${info}`);
    assert.ok(nextTop > m.note.bottom, `next section overlaps the line: ${info}`);
    assert.equal(m.wide, false, 'no sideways scroll');
    assert.deepEqual(errors, []);
  });
}

test('desktop 1280 by 800: unchanged, the first screen is headline, button and line, the visit bar below it', async () => {
  const { m, errors } = await measure(1280, 800, false);
  const info = JSON.stringify(m);
  for (const k of ['h1', 'btn', 'note']) assert.ok(m[k].top >= 0 && m[k].bottom <= m.h, `${k}: ${info}`);
  assert.ok(Math.min(m.chip.top, m.bar.top) >= m.h, `visit starts inside the first screen: ${info}`);
  assert.equal(m.wide, false);
  assert.deepEqual(errors, []);
});
