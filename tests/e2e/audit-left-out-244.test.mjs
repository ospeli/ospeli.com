// Issue #244 (from #209 item 1, the count only): beside the cleaning audit tile on the board, a line
// says how many audits in the period had items left out. An audit saved with 7 of 10 items marked
// adds one to it. Computed from the audits already stored; nothing new is stored.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole, waitUntil } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-10T14:00:00Z';
const LINE = /^(\d+) of (\d+) audits? had items left out$/;
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

async function asRole(page, role, screen) {
  await setRole(page, role);
  await waitUntil(page, async (r) => (await window.ospeli.core.getMeta('role')) === r, role);
  await page.evaluate((s) => { location.hash = `#/support/${s}`; }, screen);
  await page.waitForFunction(([r, s]) => { const x = document.querySelector('.sup'); return x && x.dataset.role === r && x.dataset.screen === s; }, [role, screen]);
}

// Text and size read together from the live line (the board redraws itself, so a held node can go stale).
async function leftOutLine(page) {
  const [text, size] = await (await page.waitForFunction(() => {
    const n = document.querySelector('[data-kpi="cleanliness-audit-score"] [data-test="aud-left-out"]');
    return n && n.isConnected ? [n.textContent.trim(), parseFloat(getComputedStyle(n).fontSize)] : null;
  })).jsonValue();
  const m = LINE.exec(text);
  assert.ok(m, `the line reads "N of M audits had items left out", got "${text}"`);
  assert.ok(size >= 15, `text at least 15 px, got ${size}`);
  return [Number(m[1]), Number(m[2])];
}

for (const [width, height] of [[360, 640], [390, 844], [1280, 860]]) {
  test(`${width} px: the audit tile says how many audits had items left out, and a 7 of 10 audit adds one (#244)`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, touch: width < 500, clock: CLOCK });
    await asRole(page, 'support-supervisor', 'board');
    const [before, of] = await leftOutLine(page);
    assert.ok(of > 0 && before <= of);
    // Record an audit with only 7 of 10 items marked.
    await asRole(page, 'support-supervisor', 'audit');
    await page.selectOption('[data-test="aud-where"]', 'ward-a3');
    await page.waitForFunction(() => document.querySelector('[data-risk="high"]')?.getAttribute('aria-pressed') === 'true');
    for (const el of ['floor', 'bed-frame', 'bedside', 'high-touch', 'hand-wash', 'toilet']) await page.click(`[data-element="${el}"] [data-mark="pass"]`);
    await page.click('[data-element="curtains"] [data-mark="fail"]');
    await page.click('[data-test="aud-save"]');
    await page.waitForFunction(() => /Saved: /.test(document.querySelector('[data-test="aud-result"]')?.textContent));
    await asRole(page, 'support-supervisor', 'board');
    await page.waitForFunction((n) => document.querySelector('[data-kpi="cleanliness-audit-score"]')?.dataset.n === String(n), of + 1);
    assert.deepEqual(await leftOutLine(page), [before + 1, of + 1]);
    assert.ok(await noSideways(page) <= 0);
    assert.deepEqual(errors, []);
    await context.close();
  });
}
