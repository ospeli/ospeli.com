// Main red, 5 Dec (scheduled run 47537963685): the pre-merge checklist at 360 px found
// "#/welcome axe: color-contrast: div.toast". The toast faded out over 0.2 s when its timer ran
// out; when that fade fell inside the accessibility check, the half-clear navy box read as white
// text on a pale ground. A toast that goes must go at once: no fade out, so it is never seen
// half-clear. It still fades in. Nothing about the toast's colours or timing changed.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

test('a toast that goes is gone at once, never half-clear (main red 5 Dec, premerge contrast on div.toast)', async () => {
  const context = await env.browser.newContext({ viewport: { width: 360, height: 640 }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  await page.goto(env.appUrl);
  await page.waitForSelector('html[data-ready="true"]');
  const shown = await page.evaluate(async () => {
    const t = document.querySelector('#toast');
    t.textContent = 'Test message';
    t.classList.add('show');
    await new Promise((r) => setTimeout(r, 400));
    return getComputedStyle(t).opacity;
  });
  assert.equal(shown, '1', 'the toast is shown in full');
  const after = await page.evaluate(() => {
    const t = document.querySelector('#toast');
    t.classList.remove('show');
    return { opacity: getComputedStyle(t).opacity, running: t.getAnimations().length };
  });
  assert.equal(after.opacity, '0', 'the toast is clear the moment it goes');
  assert.equal(after.running, 0, 'no fade is left running');
  await context.close();
});
