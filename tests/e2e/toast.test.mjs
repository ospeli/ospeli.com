// Issue #37: the app's short messages never cover a control a person is about to tap, and no
// message shows when the app first opens. Checked at 360, 390 and 1280 px.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, chooseDepartment } from './helpers.mjs';
import { OFFLINE, QUEUED } from '../../web/app/core/site.js';

// The longest messages the app shows (the offline line is the longest; the rest are the longest
// fixed messages). Each fits in two lines, so it never reaches far below the top bar (issue #37).
const LONGEST = [
  `Not saved. ${OFFLINE}`,
  `Not saved. ${QUEUED}`, // a change kept on the device (#325)
  'This device is not connected any more. Ask for a new code.',
  'Could not copy here. Use Print or Download CSV instead.',
  'Guide off. The queue, timers and records all work the same.',
  'Marked as planned or required. It still counts as waiting.',
  'Not saved. Fix the number marked beside its field.',
  'Wards. Role set to Ward nurse; change it under Me',
];

const ROUTES = ['#/', '#/beds', '#/engineering', '#/process', '#/kpi', '#/agents', '#/data'];
// A change kept to send later is not lost, so the message never says "Not saved" of it (#351 item 4).
const KEPT = 'Not sent yet: kept on this phone until the connection is back.';
const shown = (msg) => (msg === `Not saved. ${QUEUED}` ? KEPT : msg);
let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

// Controls (outside the message itself) that the visible message overlaps.
// barOnly: only the top bar's own controls (navigation v2: the department chip and Search).
const covered = (page, barOnly = false) => page.evaluate((barOnly) => {
  const t = document.querySelector('#toast.show');
  if (!t) return null;
  const a = t.getBoundingClientRect();
  const bar = document.querySelector('.topbar');
  const barBottom = bar.getBoundingClientRect().bottom;
  return [...document.querySelectorAll('button, a, select, input, textarea, summary, [tabindex="0"]')].filter((el) => {
    if (t.contains(el)) return false;
    if (barOnly && !bar.contains(el)) return false;
    const b = el.getBoundingClientRect(); const s = getComputedStyle(el);
    if (!b.width || !b.height || s.visibility === 'hidden') return false;
    // A control scrolled under the sticky top bar is hidden by the bar itself, message or not.
    if (!bar.contains(el) && b.bottom <= barBottom + 0.5) return false;
    return b.left < a.right && b.right > a.left && b.top < a.bottom && b.bottom > a.top;
  }).map((el) => `${el.tagName.toLowerCase()} "${(el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 30)}"`);
}, barOnly);

for (const width of [360, 390, 1280]) {
  const phone = width < 641;
  test(`a message never covers a control at ${width}px, and none shows on first open (issue #37)`, async () => {
    for (const route of ROUTES) {
      // A real first open: the department sheet is open and no message shows. The person's answer
      // gets a message ("Wards. Role set to Ward nurse; change it under Me": one message since crew
      // night 6, #166 item 4; was "Department: Wards"), which must not cover a control either.
      const { context, page, errors } = await openPage(env, { width, height: phone ? 800 : 860, path: route, clock: '2026-11-10T10:00:00Z', touch: phone, department: null });
      await page.waitForTimeout(300);
      assert.equal(await covered(page), null, `${route}: no message on first open`);
      await chooseDepartment(page, 'wards');
      await page.waitForSelector('#toast.show');
      assert.equal(await page.textContent('#toast'), 'Wards. Role set to Ward nurse; change it under Me');
      assert.deepEqual(await covered(page), [], `${route}: the department message covers a control`);
      // Opened again with the department kept: still no message.
      await page.reload();
      await page.waitForSelector('html[data-ready="true"]');
      await page.waitForTimeout(300);
      assert.equal(await covered(page), null, `${route}: no message when the app opens again`);
      // Navigation v2: the role is chosen on Me, and the person stays there, so the role message
      // shows over Me; then they go back to the page they came from.
      await page.evaluate(() => { location.hash = '#/me'; });
      await page.waitForSelector('#main #role-select');
      await page.selectOption('#role-select', 'coo');
      await page.waitForFunction(() => document.querySelector('#toast.show')?.textContent === 'Role: COO' && document.querySelector('main h1')?.textContent === 'COO');
      assert.deepEqual(await covered(page), [], `${route}: the role message covers a control`);
      const n = await page.evaluate(() => Number(document.documentElement.dataset.drawn));
      await page.goBack();
      await page.waitForFunction((was) => Number(document.documentElement.dataset.drawn) > was && document.documentElement.dataset.route !== '#/me', n);
      // The longest message the app shows, scrolled half way down the page.
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight / 2));
      await page.evaluate(async (m) => (await import('./app.js')).toast(m), LONGEST[0]);
      await page.waitForTimeout(250);
      // A long message may reach a little below the bar for its 3 seconds (two lines on a phone);
      // it never covers the top bar's own controls (the department chip, Search).
      const inBar = await covered(page, true);
      assert.deepEqual(inBar, [], `${route}: a long message covers a control in the top bar`);
      const fs = await page.$eval('#toast', (t) => parseFloat(getComputedStyle(t).fontSize));
      assert.ok(fs >= 15, `message text ${fs}px`);
      assert.equal(await page.getAttribute('#toast', 'role'), 'status');
      assert.deepEqual(errors, []);
      await context.close();
    }
  });

  test(`every long message fits in two lines at ${width}px (issue #37)`, async () => {
    const { context, page, errors } = await openPage(env, { width, height: phone ? 800 : 860, path: '#/', clock: '2026-11-10T10:00:00Z', touch: phone });
    for (const msg of LONGEST) {
      await page.evaluate(async (m) => (await import('./app.js')).toast(m), msg);
      await page.waitForTimeout(250);
      const lines = await page.$eval('#toast', (t) => {
        const s = getComputedStyle(t);
        return Math.round((t.getBoundingClientRect().height - parseFloat(s.paddingTop) - parseFloat(s.paddingBottom)) / parseFloat(s.lineHeight));
      });
      assert.ok(lines <= 2, `"${msg}" takes ${lines} lines`);
    }
    assert.deepEqual(errors, []);
    await context.close();
  });

  test(`"Tried in Proposed" does not cover the map controls at ${width}px (issue #37)`, async () => {
    const { context, page } = await openPage(env, { width, height: phone ? 800 : 860, path: '#/process', clock: '2026-11-10T10:00:00Z', touch: phone });
    await page.click('[data-from="discharge"]');
    await page.waitForSelector('[data-cmd="ospeli_maps_try_suggestion"]');
    await page.click('[data-cmd="ospeli_maps_try_suggestion"] >> nth=0');
    await page.waitForSelector('#toast.show');
    assert.deepEqual(await covered(page), []);
    await context.close();
  });
}

test('a change kept on the phone with no connection is said as kept, never as "Not saved" (#351 item 4)', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 800, path: '#/', clock: '2026-11-10T10:00:00Z', touch: true });
  const say = (m) => page.evaluate(async (x) => { (await import('./app.js')).toast(x); return document.querySelector('#toast').textContent; }, m);
  assert.equal(await say(`Not saved. ${QUEUED}`), KEPT);
  assert.equal(await say(`Not saved. ${OFFLINE}`), `Not saved. ${OFFLINE}`, 'a change that was refused still says so');
  assert.deepEqual(errors, []);
  await context.close();
});

// Issue #229 (six-person audit, 2 Dec 2026): the "Synthetic data" badge is the one sign that the
// figures are example data, so no message ever covers it. While a message shows, the badge's box
// and the message's box do not meet, and the point at the badge's centre is the badge itself.
// Fixed in the message component, so every message is checked: the role message, the first-open
// department message and the longest messages the app shows.
const badgeClear = (page) => page.evaluate(() => {
  const t = document.querySelector('#toast.show'); const b = document.querySelector('#synthetic-badge');
  if (!t) return 'no message showing';
  const a = t.getBoundingClientRect(); const r = b.getBoundingClientRect();
  if (!r.width || !r.height) return 'the badge is not on screen';
  const meet = a.left < r.right && a.right > r.left && a.top < r.bottom && a.bottom > r.top;
  const at = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2);
  const box = (x) => [x.left, x.top, x.right, x.bottom].map(Math.round).join(',');
  return { meet, onTop: !!at && (at === b || b.contains(at)), text: b.textContent, where: `message ${box(a)}, badge ${box(r)}` };
});
for (const width of [360, 390, 1280]) {
  const phone = width < 641;
  test(`a message never covers the "Synthetic data" badge at ${width}px (issue #229)`, async () => {
    // A role changed under Me.
    let { context, page, errors } = await openPage(env, { width, height: phone ? 800 : 860, path: '#/me', clock: '2026-11-10T10:00:00Z', touch: phone });
    await page.waitForSelector('#main #role-select');
    await page.selectOption('#role-select', 'coo');
    await page.waitForFunction(() => document.querySelector('#toast.show')?.textContent === 'Role: COO');
    let seen = await badgeClear(page);
    assert.equal(seen.text, 'Synthetic data');
    assert.deepEqual([seen.meet, seen.onTop], [false, true], `the role message: ${seen.where}`);
    if (process.env.OSPELI_SHOTS && width !== 390) await page.screenshot({ path: `${process.env.OSPELI_SHOTS}/toast-${width}.png` });
    // The longest messages the app shows, through the same component.
    for (const msg of LONGEST) {
      await page.evaluate(async (m) => (await import('./app.js')).toast(m), msg);
      await page.waitForFunction((m) => document.querySelector('#toast.show')?.textContent === m, shown(msg));
      seen = await badgeClear(page);
      assert.deepEqual([seen.meet, seen.onTop], [false, true], `"${msg}": ${seen.where}`);
    }
    assert.deepEqual(errors, []);
    await context.close();
    // A first open: the department message says the role was set.
    ({ context, page, errors } = await openPage(env, { width, height: phone ? 800 : 860, path: '#/', clock: '2026-11-10T10:00:00Z', touch: phone, department: null }));
    await chooseDepartment(page, 'wards');
    await page.waitForFunction(() => /Role set to/.test(document.querySelector('#toast.show')?.textContent || ''));
    seen = await badgeClear(page);
    assert.deepEqual([seen.meet, seen.onTop], [false, true], `the first-open message: ${seen.where}`);
    assert.deepEqual(errors, []);
    await context.close();
  });
}

// Issue #37, design audit 28 Nov: on a wide screen the first-open message ("Emergency. Role set to
// …; change it under Me") dropped below the top bar for its few seconds and covered the top of Now
// (its "Now" line and heading). The row beside the data badge has room, so on a wide screen the
// message stays inside the top bar and covers nothing in the page. (On a phone the row has no room
// beside the badge; that case is left to a decision on the message itself.)
const inPage = (page) => page.evaluate(() => {
  const t = document.querySelector('#toast.show');
  if (!t) return 'no message showing';
  const a = t.getBoundingClientRect();
  return [...document.querySelectorAll('#main *')].filter((el) => {
    const b = el.getBoundingClientRect();
    return b.width && b.height && !el.children.length && b.left < a.right && b.right > a.left && b.top < a.bottom && b.bottom > a.top;
  }).map((el) => `${el.tagName.toLowerCase()} "${el.textContent.trim().slice(0, 30)}"`);
});
for (const width of [1024, 1280]) {
  test(`the first-open message stays in the top bar and covers nothing on Now at ${width}px (issue #37)`, async () => {
    for (const dept of ['wards', 'emergency', 'imaging']) {
      const { context, page, errors } = await openPage(env, { width, height: 860, path: '#/', clock: '2026-11-10T10:00:00Z', department: null });
      await chooseDepartment(page, dept);
      await page.waitForFunction(() => /Role set to/.test(document.querySelector('#toast.show')?.textContent || ''));
      await page.waitForTimeout(250);
      const text = await page.textContent('#toast');
      assert.deepEqual(await inPage(page), [], `${dept}: "${text}" covers the top of Now`);
      assert.deepEqual(await covered(page), [], `${dept}: the message covers a control`);
      const seen = await badgeClear(page);
      assert.deepEqual([seen.meet, seen.onTop], [false, true], `${dept}: ${seen.where}`);
      assert.deepEqual(errors, []);
      await context.close();
    }
  });
}
